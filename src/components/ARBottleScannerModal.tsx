import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import {
  ArrowUpRight,
  Camera,
  Check,
  ImagePlus,
  Loader2,
  RefreshCw,
  Ruler,
  ScanLine,
  ShoppingBag,
  Sparkles,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { CATEGORY_MAP, type Product } from '../data/products';
import type { AddToBagPayload } from './CatalogSection';
import {
  matchScannedBottleToCatalog,
  type BottleMatchSuggestion,
  type BottleScanResult,
} from '../utils/bottleMatchEngine';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  triggerAddToBagHaptic,
  triggerFlyToBagAnimation,
  triggerMicroHapticTick,
} from '../utils/hapticFeedback';

interface ARBottleScannerModalProps {
  open: boolean;
  onClose: () => void;
  onQuickViewProduct: (product: Product, finishId?: string) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
  onShowToast: (msg: string) => void;
}

type CameraState = 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable';

const MATERIAL_LABELS: Record<BottleScanResult['detectedMaterial'], string> = {
  stainless: 'Stainless Steel',
  glass: 'Glass',
  plastic: 'Polymer / Tritan',
  titanium: 'Titanium',
  ceramic: 'Ceramic',
  silicone: 'Silicone / Soft',
  unknown: 'Mixed Material',
};

function captureSourceToJpeg(
  source: HTMLVideoElement | HTMLImageElement,
  srcW: number,
  srcH: number
): { base64: string; dataUrl: string; aspect: number } | null {
  if (srcW <= 0 || srcH <= 0) return null;
  const maxDim = 920;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const w = Math.max(160, Math.round(srcW * scale));
  const h = Math.max(160, Math.round(srcH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, w, h);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return null;
  return {
    base64: dataUrl.slice(commaIdx + 1),
    dataUrl,
    aspect: w / h,
  };
}

export function ARBottleScannerModal({
  open,
  onClose,
  onQuickViewProduct,
  onAddToBag,
  onShowToast,
}: ARBottleScannerModalProps) {
  const { formatPrice } = useCurrency();

  const [cameraState, setCameraState] = useState<CameraState>('idle');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [autoScan, setAutoScan] = useState<boolean>(false);
  const [scanning, setScanning] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<BottleScanResult | null>(null);
  const [capturedFrameUrl, setCapturedFrameUrl] = useState<string | null>(null);
  const [capturedAspect, setCapturedAspect] = useState<number>(4 / 3);
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);
  const [addedMatchId, setAddedMatchId] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const uploadImgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanInFlightRef = useRef<boolean>(false);
  const addedTimerRef = useRef<number | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCamera = useCallback(
    async (preferred: 'environment' | 'user') => {
      stopCamera();
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraState('unavailable');
        return;
      }

      setCameraState('requesting');
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: preferred },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        setCameraState('active');
      } catch {
        setCameraState('denied');
      }
    },
    [stopCamera]
  );

  // Manage camera stream lifecycle when modal opens/closes or mode changes
  useEffect(() => {
    if (!open) {
      stopCamera();
      setAutoScan(false);
      setCameraState('idle');
      return;
    }
    if (!uploadedPhotoUrl && !capturedFrameUrl) {
      void startCamera(facingMode);
    }
    return () => {
      stopCamera();
    };
  }, [open, facingMode, uploadedPhotoUrl, capturedFrameUrl, startCamera, stopCamera]);

  // Clean up object URLs & timers
  useEffect(() => {
    return () => {
      if (uploadedPhotoUrl) URL.revokeObjectURL(uploadedPhotoUrl);
      if (addedTimerRef.current !== null) {
        window.clearTimeout(addedTimerRef.current);
      }
    };
  }, [uploadedPhotoUrl]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const runBottleScan = useCallback(
    async (overrideCapture?: { base64: string; dataUrl: string; aspect: number }) => {
      if (scanInFlightRef.current) return;

      let frame = overrideCapture ?? null;
      if (!frame) {
        if (uploadedPhotoUrl && uploadImgRef.current && uploadImgRef.current.complete) {
          frame = captureSourceToJpeg(
            uploadImgRef.current,
            uploadImgRef.current.naturalWidth,
            uploadImgRef.current.naturalHeight
          );
        } else if (
          videoRef.current &&
          videoRef.current.videoWidth > 0 &&
          videoRef.current.videoHeight > 0
        ) {
          frame = captureSourceToJpeg(
            videoRef.current,
            videoRef.current.videoWidth,
            videoRef.current.videoHeight
          );
        }
      }

      if (!frame) {
        setScanError('Waiting for camera frame. Try again or upload a bottle photo.');
        return;
      }

      scanInFlightRef.current = true;
      setScanning(true);
      setScanError(null);
      triggerMicroHapticTick();

      try {
        const res = await fetch('/api/ar-scan-bottle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageBase64: frame.base64,
            mimeType: 'image/jpeg',
          }),
        });

        const data = (await res.json()) as BottleScanResult & { error?: string };
        if (!res.ok) {
          throw new Error(
            data.error || 'Could not analyze camera frame right now.'
          );
        }

        setScanResult(data);
        if (data.bottleDetected) {
          setCapturedFrameUrl(frame.dataUrl);
          setCapturedAspect(frame.aspect);
          setAutoScan(false);
          onShowToast(
            `Detected ${data.vesselName} (~${data.estimatedCapacityMl} ml)`
          );
        } else {
          setCapturedFrameUrl(null);
        }
      } catch (err) {
        setScanError(
          err instanceof Error
            ? err.message
            : 'Bottle detection failed. Please try again.'
        );
      } finally {
        scanInFlightRef.current = false;
        setScanning(false);
      }
    },
    [uploadedPhotoUrl, onShowToast]
  );

  // Optional live Auto-Scan interval while camera is active and no bottle locked yet
  useEffect(() => {
    if (
      !open ||
      !autoScan ||
      cameraState !== 'active' ||
      Boolean(capturedFrameUrl) ||
      Boolean(uploadedPhotoUrl)
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      if (!scanInFlightRef.current) {
        void runBottleScan();
      }
    }, 5200);

    return () => window.clearInterval(timer);
  }, [open, autoScan, cameraState, capturedFrameUrl, uploadedPhotoUrl, runBottleScan]);

  const handlePhotoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopCamera();
    if (uploadedPhotoUrl) URL.revokeObjectURL(uploadedPhotoUrl);
    const nextUrl = URL.createObjectURL(file);
    setUploadedPhotoUrl(nextUrl);
    setCapturedFrameUrl(null);
    setScanResult(null);
    setScanError(null);
    setAutoScan(false);
    e.target.value = '';
  };

  const handleResumeLiveCamera = () => {
    if (uploadedPhotoUrl) {
      URL.revokeObjectURL(uploadedPhotoUrl);
      setUploadedPhotoUrl(null);
    }
    setCapturedFrameUrl(null);
    setScanResult(null);
    setScanError(null);
  };

  const matches: BottleMatchSuggestion[] = useMemo(() => {
    if (!scanResult?.bottleDetected) return [];
    return matchScannedBottleToCatalog(scanResult, 3);
  }, [scanResult]);

  const handleQuickAddMatch = (
    match: BottleMatchSuggestion,
    btnEl: HTMLButtonElement
  ) => {
    triggerAddToBagHaptic(btnEl);
    triggerFlyToBagAnimation(btnEl);
    onAddToBag({
      product: match.product,
      finish: match.recommendedFinish,
      sizeLabel: match.recommendedSize.label,
      unitPrice: match.unitPrice,
      qty: 1,
    });
    setAddedMatchId(match.product.id);
    if (addedTimerRef.current !== null) {
      window.clearTimeout(addedTimerRef.current);
    }
    addedTimerRef.current = window.setTimeout(() => {
      setAddedMatchId(null);
    }, 1800);
  };

  if (!open) return null;

  const showLockedBox = Boolean(scanResult?.bottleDetected && capturedFrameUrl);
  const bbox = scanResult?.boundingBox;

  return (
    <div
      className="ar-scanner-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="AR Camera Bottle Scanner and Matcher"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ar-scanner-shell">
        {/* Header */}
        <header className="ar-scanner-head">
          <div className="ar-scanner-title-group">
            <span className="ar-scanner-kicker">AR Vision Bottle Matcher</span>
            <h3 className="ar-scanner-title">
              Scan Your Existing Bottle for a Waterholic Match
            </h3>
          </div>
          <div className="ar-scanner-head-actions">
            <button
              type="button"
              className="ar-scanner-close"
              onClick={onClose}
              aria-label="Close AR Bottle Scanner"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        </header>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={handlePhotoUpload}
        />

        <div className="ar-scanner-body">
          {/* Left: AR Camera Viewfinder */}
          <div className="ar-scanner-viewport">
            <div
              className={`ar-scanner-media-stage${
                showLockedBox ? ' is-locked' : ''
              }`}
              style={
                showLockedBox
                  ? { aspectRatio: String(capturedAspect) }
                  : undefined
              }
            >
              {capturedFrameUrl ? (
                <img
                  src={capturedFrameUrl}
                  alt="Scanned bottle frame"
                  className="ar-scanner-frame-img"
                />
              ) : uploadedPhotoUrl ? (
                <img
                  ref={uploadImgRef}
                  src={uploadedPhotoUrl}
                  alt="Uploaded bottle for AR dimension scan"
                  className="ar-scanner-frame-img"
                  onLoad={() => {
                    if (
                      uploadImgRef.current &&
                      uploadImgRef.current.naturalWidth > 0
                    ) {
                      const captured = captureSourceToJpeg(
                        uploadImgRef.current,
                        uploadImgRef.current.naturalWidth,
                        uploadImgRef.current.naturalHeight
                      );
                      if (captured) {
                        void runBottleScan(captured);
                      }
                    }
                  }}
                />
              ) : (
                <video
                  ref={videoRef}
                  className="ar-scanner-video"
                  playsInline
                  muted
                  autoPlay
                />
              )}

              {/* Live AR Corner Reticle & Sweep Beam */}
              {!showLockedBox && (
                <div
                  className={`ar-scanner-reticle${scanning ? ' is-scanning' : ''}`}
                  aria-hidden="true"
                >
                  <span className="ar-reticle-corner is-tl" />
                  <span className="ar-reticle-corner is-tr" />
                  <span className="ar-reticle-corner is-bl" />
                  <span className="ar-reticle-corner is-br" />
                  {scanning && <span className="ar-scanner-beam" />}
                </div>
              )}

              {/* Locked AR Detection Bounding Box + Live Dimension Calipers */}
              {showLockedBox && bbox && scanResult && (
                <div
                  className="ar-detected-box"
                  style={{
                    top: `${(bbox.ymin / 1000) * 100}%`,
                    left: `${(bbox.xmin / 1000) * 100}%`,
                    width: `${Math.max(8, ((bbox.xmax - bbox.xmin) / 1000) * 100)}%`,
                    height: `${Math.max(10, ((bbox.ymax - bbox.ymin) / 1000) * 100)}%`,
                  }}
                  aria-label={`Detected ${scanResult.vesselName}`}
                >
                  <span className="ar-detected-tag">
                    {scanResult.vesselName} · {scanResult.confidence}%
                  </span>
                  <span className="ar-detected-dim-h tabular-nums">
                    ~{scanResult.estimatedHeightCm} cm
                  </span>
                  <span className="ar-detected-dim-w tabular-nums">
                    Ø {scanResult.estimatedDiameterCm} cm · ~
                    {scanResult.estimatedCapacityMl} ml
                  </span>
                </div>
              )}
            </div>

            {/* Camera status overlays */}
            {!uploadedPhotoUrl &&
              !capturedFrameUrl &&
              cameraState === 'requesting' && (
                <div className="ar-scanner-status-overlay">
                  <Loader2
                    size={20}
                    className="studio3d-spin"
                    aria-hidden="true"
                  />
                  <span>Starting device camera...</span>
                </div>
              )}

            {!uploadedPhotoUrl &&
              !capturedFrameUrl &&
              (cameraState === 'denied' || cameraState === 'unavailable') && (
                <div className="ar-scanner-fallback">
                  <VideoOff size={24} aria-hidden="true" />
                  <strong>
                    {cameraState === 'unavailable'
                      ? 'Camera unavailable on this device'
                      : 'Camera permission was blocked'}
                  </strong>
                  <p>
                    Upload a quick photo of your current water bottle to detect
                    its dimensions and find your closest Waterholic upgrade.
                  </p>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus size={15} aria-hidden="true" />
                    Upload Bottle Photo
                  </button>
                </div>
              )}

            {/* Top HUD strip */}
            <div className="ar-scanner-hud-top">
              <span className="ar-scanner-pill">
                <ScanLine size={13} aria-hidden="true" />
                <span>
                  {scanning
                    ? 'Measuring bottle geometry...'
                    : showLockedBox
                      ? 'Bottle locked'
                      : autoScan
                        ? 'Auto-Scan active'
                        : 'Align bottle inside frame'}
                </span>
              </span>
              <div className="ar-scanner-hud-btns">
                {!uploadedPhotoUrl &&
                  !capturedFrameUrl &&
                  cameraState === 'active' && (
                    <>
                      <button
                        type="button"
                        className={`ar-scanner-mini-btn${
                          autoScan ? ' is-active' : ''
                        }`}
                        onClick={() => setAutoScan((v) => !v)}
                        aria-pressed={autoScan}
                      >
                        <Sparkles size={13} aria-hidden="true" />
                        <span>{autoScan ? 'Auto On' : 'Auto Scan'}</span>
                      </button>
                      <button
                        type="button"
                        className="ar-scanner-mini-btn"
                        onClick={() =>
                          setFacingMode((f) =>
                            f === 'environment' ? 'user' : 'environment'
                          )
                        }
                        title="Switch front or rear camera"
                      >
                        <RefreshCw size={13} aria-hidden="true" />
                        <span>Flip</span>
                      </button>
                    </>
                  )}
                <button
                  type="button"
                  className="ar-scanner-mini-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus size={13} aria-hidden="true" />
                  <span>Photo</span>
                </button>
                {(capturedFrameUrl || uploadedPhotoUrl) && (
                  <button
                    type="button"
                    className="ar-scanner-mini-btn"
                    onClick={handleResumeLiveCamera}
                  >
                    <Video size={13} aria-hidden="true" />
                    <span>Live Cam</span>
                  </button>
                )}
              </div>
            </div>

            {/* Bottom Shutter Bar */}
            <div className="ar-scanner-hud-bottom">
              <button
                type="button"
                className="btn btn-primary ar-scanner-capture-btn"
                data-testid="ar-scanner-capture-btn"
                disabled={
                  scanning ||
                  (!uploadedPhotoUrl &&
                    !capturedFrameUrl &&
                    cameraState !== 'active')
                }
                onClick={() => {
                  if (capturedFrameUrl) {
                    handleResumeLiveCamera();
                  } else {
                    void runBottleScan();
                  }
                }}
              >
                {scanning ? (
                  <>
                    <Loader2
                      size={16}
                      className="studio3d-spin"
                      aria-hidden="true"
                    />
                    <span>Analyzing Bottle...</span>
                  </>
                ) : capturedFrameUrl ? (
                  <>
                    <RefreshCw size={16} aria-hidden="true" />
                    <span>Scan Another Bottle</span>
                  </>
                ) : (
                  <>
                    <Camera size={16} aria-hidden="true" />
                    <span>Scan Bottle</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Right: Detection Telemetry & Matched Waterholic Recommendations */}
          <div className="ar-scanner-panel">
            {scanError && (
              <div className="ar-scanner-alert" role="alert">
                <span>{scanError}</span>
              </div>
            )}

            {scanResult && !scanResult.bottleDetected && (
              <div className="ar-scanner-empty-state">
                <div className="ar-scanner-empty-icon">
                  <ScanLine size={22} aria-hidden="true" />
                </div>
                <h4>No Bottle Detected in Frame</h4>
                <p>{scanResult.noBottleHint}</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void runBottleScan()}
                  disabled={scanning}
                >
                  <Camera size={15} aria-hidden="true" />
                  Try Scanning Again
                </button>
              </div>
            )}

            {!scanResult && !scanError && (
              <div className="ar-scanner-empty-state">
                <div className="ar-scanner-empty-icon">
                  <Ruler size={22} aria-hidden="true" />
                </div>
                <h4>Point at Your Current Bottle</h4>
                <p>
                  Hold your bottle upright inside the viewfinder and tap{' '}
                  <strong>Scan Bottle</strong> (or upload a photo). We estimate
                  its height, base diameter, capacity, material, and lid style to
                  recommend matching Waterholic essentials.
                </p>
                <div className="ar-scanner-steps">
                  <div>
                    <span className="ar-step-num">1</span>
                    <span>Frame your bottle clearly in good light</span>
                  </div>
                  <div>
                    <span className="ar-step-num">2</span>
                    <span>AR vision measures dimensions and lid features</span>
                  </div>
                  <div>
                    <span className="ar-step-num">3</span>
                    <span>Compare top 3 matched Waterholic vessels</span>
                  </div>
                </div>
              </div>
            )}

            {scanResult?.bottleDetected && (
              <div className="ar-scanner-results">
                {/* Detected Bottle Profile */}
                <div className="ar-detected-summary">
                  <div className="ar-detected-summary-head">
                    <span className="ar-detected-eyebrow">Detected Vessel</span>
                    <span className="ar-detected-conf tabular-nums">
                      {scanResult.confidence}% confidence
                    </span>
                  </div>
                  <h4>{scanResult.vesselName}</h4>
                  <p>{scanResult.upgradeSummary}</p>

                  <div className="ar-detected-metrics">
                    <div className="ar-metric-box">
                      <span>Est. Height</span>
                      <strong className="tabular-nums">
                        {scanResult.estimatedHeightCm} cm
                      </strong>
                    </div>
                    <div className="ar-metric-box">
                      <span>Est. Base</span>
                      <strong className="tabular-nums">
                        {scanResult.estimatedDiameterCm} cm
                      </strong>
                    </div>
                    <div className="ar-metric-box">
                      <span>Est. Volume</span>
                      <strong className="tabular-nums">
                        {scanResult.estimatedCapacityMl} ml
                      </strong>
                    </div>
                    <div className="ar-metric-box">
                      <span>Material</span>
                      <strong>
                        {MATERIAL_LABELS[scanResult.detectedMaterial]}
                      </strong>
                    </div>
                  </div>

                  <div className="ar-detected-tags">
                    <span className="ar-detected-feature-tag">
                      {scanResult.detectedLidType}
                    </span>
                    {scanResult.detectedFeatures.map((feat) => (
                      <span key={feat} className="ar-detected-feature-tag">
                        {feat}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Top 3 Matched Waterholic Products */}
                <div className="ar-match-list-head">
                  <span>Recommended Waterholic Matches</span>
                  <span className="tabular-nums">{matches.length} matches</span>
                </div>

                <div className="ar-match-list">
                  {matches.map((match, idx) => {
                    const isAdded = addedMatchId === match.product.id;
                    return (
                      <article
                        key={match.product.id}
                        className={`ar-match-card${idx === 0 ? ' is-best' : ''}`}
                      >
                        <img
                          src={match.product.image}
                          alt={match.product.name}
                          referrerPolicy="no-referrer"
                          className="ar-match-thumb"
                        />
                        <div className="ar-match-info">
                          <div className="ar-match-top">
                            <span className="ar-match-score tabular-nums">
                              {idx === 0 ? 'Best Match · ' : ''}
                              {match.matchScore}%
                            </span>
                            <span className="ar-match-price tabular-nums">
                              {formatPrice(match.unitPrice)}
                            </span>
                          </div>
                          <h5>{match.product.name}</h5>
                          <div className="ar-match-meta tabular-nums">
                            <span
                              className={`ar-match-swatch${
                                match.recommendedFinish.isTransparent
                                  ? ' swatch-transparent'
                                  : ''
                              }`}
                              style={
                                match.recommendedFinish.isTransparent
                                  ? undefined
                                  : { background: match.recommendedFinish.hex }
                              }
                              aria-hidden="true"
                            />
                            <span>
                              {match.recommendedFinish.name} ·{' '}
                              {match.recommendedSize.label} · ~
                              {match.estimatedWaterholicHeightCm} cm H
                            </span>
                          </div>
                          <div className="ar-match-cat">
                            {CATEGORY_MAP[match.product.category].shortName}
                            {match.matchedTraits.length > 0
                              ? ` · ${match.matchedTraits.join(' · ')}`
                              : ''}
                          </div>
                          <div className="ar-match-actions">
                            <button
                              type="button"
                              className={`btn btn-primary ar-match-add-btn${
                                isAdded ? ' is-added' : ''
                              }`}
                              onClick={(e) =>
                                handleQuickAddMatch(match, e.currentTarget)
                              }
                            >
                              {isAdded ? (
                                <>
                                  <Check size={14} aria-hidden="true" />
                                  <span>Added</span>
                                </>
                              ) : (
                                <>
                                  <ShoppingBag size={14} aria-hidden="true" />
                                  <span>Add to Bag</span>
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              className="btn btn-ghost ar-match-view-btn"
                              onClick={() => {
                                onClose();
                                onQuickViewProduct(
                                  match.product,
                                  match.recommendedFinish.id
                                );
                              }}
                            >
                              <span>Inspect</span>
                              <ArrowUpRight size={14} aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
