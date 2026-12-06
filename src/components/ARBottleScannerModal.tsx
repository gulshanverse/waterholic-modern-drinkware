import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowUpRight,
  Box,
  Camera,
  Check,
  Crosshair,
  Download,
  Grid2x2,
  ImagePlus,
  Layers,
  Loader2,
  Move,
  RefreshCw,
  RotateCcw,
  Ruler,
  ScanLine,
  ShoppingBag,
  Sparkles,
  Sun,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { CATEGORY_MAP, type Product } from '../data/products';
import type { AddToBagPayload } from './CatalogSection';
import { BottleColorImage } from './BottleColorImage';
import {
  ARVirtualBottleOverlay,
  getVesselArchetype,
} from './ARVirtualBottleOverlay';
import { ARShadowCatcherCanvas } from './ARShadowCatcherCanvas';
import {
  analyzeGroundPlaneFromMedia,
  createStudioGroundPlane,
  smoothGroundPlaneEstimate,
  type GroundPlaneEstimate,
} from '../utils/groundPlaneDetector';
import {
  estimateVesselDimensionsFromMl,
  matchScannedBottleToCatalog,
  parseCapacityToMl,
  type BottleMatchSuggestion,
  type BottleScanResult,
} from '../utils/bottleMatchEngine';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  triggerAddToBagHaptic,
  triggerFinishHaptic,
  triggerFlyToBagAnimation,
  triggerMicroHapticTick,
  triggerSizeHaptic,
} from '../utils/hapticFeedback';

interface ARBottleScannerModalProps {
  open: boolean;
  previewProduct?: Product | null;
  previewFinishId?: string | null;
  previewSizeLabel?: string | null;
  previewEngravingText?: string | null;
  previewEngravingFont?: 'sans' | 'serif' | 'mono';
  previewEngravingOrientation?: 'vertical' | 'horizontal';
  previewShowBoot?: boolean;
  previewBootHex?: string | null;
  isStudioBuild?: boolean;
  onClose: () => void;
  onQuickViewProduct: (product: Product, finishId?: string) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
  onShowToast: (msg: string) => void;
}

type ARModalMode = 'place' | 'scan';
type CameraState = 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable';
type VirtualDeskTheme = 'oak' | 'slate';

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

function getDefaultSizeIndex(product: Product): number {
  const idx = product.sizes.findIndex((s) => s.priceDelta === 0);
  if (idx >= 0) return idx;
  return Math.max(0, Math.floor(product.sizes.length / 2));
}

export function ARBottleScannerModal({
  open,
  previewProduct = null,
  previewFinishId = null,
  previewSizeLabel = null,
  previewEngravingText = null,
  previewEngravingFont = 'serif',
  previewEngravingOrientation = 'vertical',
  previewShowBoot = false,
  previewBootHex = null,
  isStudioBuild = false,
  onClose,
  onQuickViewProduct,
  onAddToBag,
  onShowToast,
}: ARBottleScannerModalProps) {
  const { formatPrice } = useCurrency();

  // Dual-mode state: 'place' (Virtual AR Desk Preview) vs 'scan' (Bottle Matcher)
  const [arMode, setArMode] = useState<ARModalMode>(
    previewProduct ? 'place' : 'scan'
  );
  const [placedProduct, setPlacedProduct] = useState<Product | null>(
    previewProduct
  );
  const [placedFinishIdx, setPlacedFinishIdx] = useState<number>(0);
  const [placedSizeIdx, setPlacedSizeIdx] = useState<number>(0);
  const [placedEngravingText, setPlacedEngravingText] = useState<string>(
    previewEngravingText?.trim() ?? ''
  );
  const [placedIsStudioBuild, setPlacedIsStudioBuild] = useState<boolean>(
    isStudioBuild
  );

  // Interactive AR desk placement transforms
  const [posX, setPosX] = useState<number>(50); // % across viewport
  const [posY, setPosY] = useState<number>(64); // % down viewport (base contact point)
  const [bottleScale, setBottleScale] = useState<number>(1);
  const [lightAngleDeg, setLightAngleDeg] = useState<number>(18);
  const [tiltDeg, setTiltDeg] = useState<number>(8);
  const [showDimensions, setShowDimensions] = useState<boolean>(true);
  const [showSurfaceGrid, setShowSurfaceGrid] = useState<boolean>(true);
  const [shadowCatcherEnabled, setShadowCatcherEnabled] = useState<boolean>(true);
  const [shadowWebGlReady, setShadowWebGlReady] = useState<boolean>(true);
  const [autoMatchLight, setAutoMatchLight] = useState<boolean>(true);
  const [deskTheme, setDeskTheme] = useState<VirtualDeskTheme>('oak');
  const [groundPlane, setGroundPlane] = useState<GroundPlaneEstimate>(() =>
    createStudioGroundPlane('oak')
  );
  const [planePulseKey, setPlanePulseKey] = useState<number>(0);
  const [isDraggingBottle, setIsDraggingBottle] = useState<boolean>(false);
  const [dropBounceKey, setDropBounceKey] = useState<number>(0);
  const [deskPhotoUrl, setDeskPhotoUrl] = useState<string | null>(null);
  const [addedPlacedBag, setAddedPlacedBag] = useState<boolean>(false);
  const [snappingPhoto, setSnappingPhoto] = useState<boolean>(false);

  // Camera & Scan Mode state
  const [cameraState, setCameraState] = useState<CameraState>('idle');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>(
    'environment'
  );
  const [autoScan, setAutoScan] = useState<boolean>(false);
  const [scanning, setScanning] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<BottleScanResult | null>(null);
  const [capturedFrameUrl, setCapturedFrameUrl] = useState<string | null>(null);
  const [capturedAspect, setCapturedAspect] = useState<number>(4 / 3);
  const [uploadedPhotoUrl, setUploadedPhotoUrl] = useState<string | null>(null);
  const [addedMatchId, setAddedMatchId] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const shadowCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const deskImgRef = useRef<HTMLImageElement | null>(null);
  const uploadImgRef = useRef<HTMLImageElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const deskPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanInFlightRef = useRef<boolean>(false);
  const addedTimerRef = useRef<number | null>(null);
  const placedAddedTimerRef = useRef<number | null>(null);
  const deviceOrientationRef = useRef<{
    pitchDeg: number | null;
    rollDeg: number | null;
  }>({ pitchDeg: null, rollDeg: null });
  const hasAutoAnchoredRef = useRef<boolean>(false);
  const anchorCoordsRef = useRef<{ x: number; y: number }>({ x: 50, y: 64 });
  anchorCoordsRef.current = { x: posX, y: posY };
  const autoMatchLightRef = useRef<boolean>(autoMatchLight);
  autoMatchLightRef.current = autoMatchLight;
  const dragMetaRef = useRef<{
    active: boolean;
    pointerId: number | null;
    moved: boolean;
  }>({
    active: false,
    pointerId: null,
    moved: false,
  });

  // Sync mode & target product whenever modal opens or previewProduct changes
  useEffect(() => {
    if (!open) return;
    if (previewProduct) {
      setPlacedProduct(previewProduct);
      const finIdx = previewFinishId
        ? previewProduct.finishes.findIndex((f) => f.id === previewFinishId)
        : 0;
      setPlacedFinishIdx(finIdx >= 0 ? finIdx : 0);
      const szIdx = previewSizeLabel
        ? previewProduct.sizes.findIndex(
            (s) => s.label.toLowerCase() === previewSizeLabel.toLowerCase()
          )
        : -1;
      setPlacedSizeIdx(
        szIdx >= 0 ? szIdx : getDefaultSizeIndex(previewProduct)
      );
      setPlacedEngravingText(previewEngravingText?.trim() ?? '');
      setPlacedIsStudioBuild(Boolean(isStudioBuild));
      setArMode('place');
      setPosX(50);
      setPosY(65);
      setBottleScale(1);
      setDropBounceKey((k) => k + 1);
    } else {
      setPlacedProduct(null);
      setPlacedEngravingText('');
      setPlacedIsStudioBuild(false);
      setArMode('scan');
    }
  }, [
    open,
    previewProduct,
    previewFinishId,
    previewSizeLabel,
    previewEngravingText,
    isStudioBuild,
  ]);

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

  // Manage camera stream lifecycle
  const needsLiveCamera =
    open &&
    (arMode === 'place'
      ? !deskPhotoUrl
      : !uploadedPhotoUrl && !capturedFrameUrl);

  useEffect(() => {
    if (!open) {
      stopCamera();
      setAutoScan(false);
      setCameraState('idle');
      return;
    }
    if (needsLiveCamera) {
      void startCamera(facingMode);
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [open, needsLiveCamera, facingMode, startCamera, stopCamera]);

  // Clean up object URLs & timers
  useEffect(() => {
    return () => {
      if (uploadedPhotoUrl) URL.revokeObjectURL(uploadedPhotoUrl);
      if (deskPhotoUrl) URL.revokeObjectURL(deskPhotoUrl);
      if (addedTimerRef.current !== null) {
        window.clearTimeout(addedTimerRef.current);
      }
      if (placedAddedTimerRef.current !== null) {
        window.clearTimeout(placedAddedTimerRef.current);
      }
    };
  }, [uploadedPhotoUrl, deskPhotoUrl]);

  // Close on Escape
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  // Passive device orientation hints for pitch & roll stabilization on handhelds
  useEffect(() => {
    if (!open || arMode !== 'place') return;
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return;
    }
    const handleOrientation = (ev: DeviceOrientationEvent) => {
      if (typeof ev.beta === 'number' && Number.isFinite(ev.beta)) {
        // Upright-to-downward viewing angle (beta ~ 50..82 deg) maps to desk pitch 8..28 deg
        const estimatedPitch = Math.max(8, Math.min(28, 90 - ev.beta));
        deviceOrientationRef.current.pitchDeg = estimatedPitch;
      }
      if (typeof ev.gamma === 'number' && Number.isFinite(ev.gamma)) {
        deviceOrientationRef.current.rollDeg = Math.max(
          -6,
          Math.min(6, ev.gamma * 0.25)
        );
      }
    };
    window.addEventListener('deviceorientation', handleOrientation, {
      passive: true,
    });
    return () => {
      window.removeEventListener('deviceorientation', handleOrientation);
    };
  }, [open, arMode]);

  const runSingleGroundPlaneScan = useCallback(
    (snapBottleToSurface: boolean) => {
      const { x, y } = anchorCoordsRef.current;
      const { pitchDeg, rollDeg } = deviceOrientationRef.current;

      if (deskPhotoUrl && deskImgRef.current && deskImgRef.current.complete) {
        const est = analyzeGroundPlaneFromMedia(
          deskImgRef.current,
          x,
          y,
          'photo',
          null,
          null
        );
        if (est) {
          setGroundPlane(est);
          if (autoMatchLightRef.current) {
            setLightAngleDeg(est.lightAngleDeg);
          }
          if (snapBottleToSurface) {
            setPosY(est.anchorYPercent);
            setTiltDeg(Math.round(Math.max(4, Math.min(20, est.surfacePitchDeg * 0.55))));
            setPlanePulseKey((k) => k + 1);
          }
        }
        return;
      }

      if (
        !deskPhotoUrl &&
        cameraState === 'active' &&
        videoRef.current &&
        videoRef.current.videoWidth > 0
      ) {
        const est = analyzeGroundPlaneFromMedia(
          videoRef.current,
          x,
          y,
          'camera',
          pitchDeg,
          rollDeg
        );
        if (est) {
          setGroundPlane((prev) =>
            snapBottleToSurface ? est : smoothGroundPlaneEstimate(prev, est, 0.24)
          );
          if (autoMatchLightRef.current) {
            setLightAngleDeg((prev) =>
              snapBottleToSurface
                ? est.lightAngleDeg
                : Math.round(prev + (est.lightAngleDeg - prev) * 0.25)
            );
          }
          if (snapBottleToSurface || (est.locked && !hasAutoAnchoredRef.current)) {
            hasAutoAnchoredRef.current = true;
            setPosY(est.anchorYPercent);
            setTiltDeg(Math.round(Math.max(4, Math.min(20, est.surfacePitchDeg * 0.55))));
            setPlanePulseKey((k) => k + 1);
          }
        }
        return;
      }

      const studioEst = createStudioGroundPlane(deskTheme);
      setGroundPlane(studioEst);
      if (snapBottleToSurface) {
        setPosY(studioEst.anchorYPercent);
        setTiltDeg(8);
        setPlanePulseKey((k) => k + 1);
      }
    },
    [deskPhotoUrl, cameraState, deskTheme]
  );

  // Continuous real-time ground-plane detection loop for Live Camera / Photo / Studio Desk
  useEffect(() => {
    if (!open || arMode !== 'place') return;
    hasAutoAnchoredRef.current = false;

    if (deskPhotoUrl) {
      if (deskImgRef.current?.complete) {
        runSingleGroundPlaneScan(true);
      }
      return;
    }

    if (cameraState === 'denied' || cameraState === 'unavailable') {
      setGroundPlane(createStudioGroundPlane(deskTheme));
      return;
    }

    if (cameraState !== 'active') return;

    // Initial scan right as camera frames begin arriving
    const warmupId = window.setTimeout(() => {
      runSingleGroundPlaneScan(false);
    }, 240);

    const intervalId = window.setInterval(() => {
      runSingleGroundPlaneScan(false);
    }, 180);

    return () => {
      window.clearTimeout(warmupId);
      window.clearInterval(intervalId);
    };
  }, [open, arMode, deskPhotoUrl, cameraState, deskTheme, runSingleGroundPlaneScan]);

  // Active placed product derived specs
  const activePlacedFinish = placedProduct
    ? placedProduct.finishes[placedFinishIdx] ?? placedProduct.finishes[0]
    : null;
  const activePlacedSize = placedProduct
    ? placedProduct.sizes[placedSizeIdx] ?? placedProduct.sizes[0]
    : null;
  const studioFinishPriceDelta =
    placedIsStudioBuild && activePlacedFinish?.id === 'pink' ? 6 : 0;
  const activePlacedUnitPrice = placedProduct
    ? Math.max(
        1,
        placedProduct.price +
          (activePlacedSize?.priceDelta ?? 0) +
          studioFinishPriceDelta
      )
    : 0;

  const placedDimensions = useMemo(() => {
    if (!placedProduct) {
      return { heightCm: 24.8, diameterCm: 7.6, ml: 750, relativeScale: 1 };
    }
    const sizeMl =
      (activePlacedSize ? parseCapacityToMl(activePlacedSize.label) : null) ??
      parseCapacityToMl(placedProduct.capacity) ??
      750;
    const dims = estimateVesselDimensionsFromMl(sizeMl, placedProduct.category);
    // Normalize visual scale relative to a standard 25 cm bottle
    const relativeScale = Math.max(0.76, Math.min(1.24, dims.heightCm / 25));
    return {
      heightCm: dims.heightCm,
      diameterCm: dims.diameterCm,
      ml: sizeMl,
      relativeScale,
    };
  }, [placedProduct, activePlacedSize]);

  // Perspective depth factor: moving further back on the desk shrinks bottle naturally
  const perspectiveDepthScale = 0.72 + (Math.max(28, Math.min(92, posY)) - 28) / 64 * 0.44;
  const effectiveVisualScale =
    bottleScale * placedDimensions.relativeScale * perspectiveDepthScale;

  // Drag & Tap-to-Place handlers on the AR Desk Stage
  const clampStageCoords = (clientX: number, clientY: number) => {
    const stage = stageRef.current;
    if (!stage) return null;
    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = ((clientX - rect.left) / rect.width) * 100;
    const ny = ((clientY - rect.top) / rect.height) * 100;
    return {
      x: Math.max(14, Math.min(86, nx)),
      y: Math.max(36, Math.min(89, ny)),
    };
  };

  const handleStageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (arMode !== 'place') return;
    if (dragMetaRef.current.moved) {
      dragMetaRef.current.moved = false;
      return;
    }
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    const coords = clampStageCoords(e.clientX, e.clientY);
    if (!coords) return;
    setPosX(coords.x);
    setPosY(coords.y);
    setDropBounceKey((k) => k + 1);
    setPlanePulseKey((k) => k + 1);
    triggerMicroHapticTick();
    if (deskPhotoUrl) {
      window.requestAnimationFrame(() => runSingleGroundPlaneScan(false));
    }
  };

  const handleBottlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (arMode !== 'place' || e.button !== 0) return;
    e.stopPropagation();
    dragMetaRef.current = {
      active: true,
      pointerId: e.pointerId,
      moved: false,
    };
    setIsDraggingBottle(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic capture failures
    }
  };

  const handleBottlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragMetaRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const coords = clampStageCoords(e.clientX, e.clientY);
    if (!coords) return;
    drag.moved = true;
    setPosX(coords.x);
    setPosY(coords.y);
  };

  const handleBottlePointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragMetaRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId) return;
    e.stopPropagation();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors
      }
    }
    dragMetaRef.current.active = false;
    dragMetaRef.current.pointerId = null;
    setIsDraggingBottle(false);
    setPlanePulseKey((k) => k + 1);
    if (deskPhotoUrl) {
      window.requestAnimationFrame(() => runSingleGroundPlaneScan(false));
    }
  };

  const handleSnapToGroundPlane = () => {
    runSingleGroundPlaneScan(true);
    setDropBounceKey((k) => k + 1);
    triggerMicroHapticTick();
  };

  const handleResetPlacement = () => {
    setPosX(50);
    setPosY(groundPlane.locked ? groundPlane.anchorYPercent : 65);
    setBottleScale(1);
    setAutoMatchLight(true);
    setLightAngleDeg(groundPlane.lightAngleDeg);
    setTiltDeg(8);
    setDropBounceKey((k) => k + 1);
    setPlanePulseKey((k) => k + 1);
    triggerMicroHapticTick();
  };

  const handleDeskPhotoUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (deskPhotoUrl) URL.revokeObjectURL(deskPhotoUrl);
    const nextUrl = URL.createObjectURL(file);
    setDeskPhotoUrl(nextUrl);
    e.target.value = '';
    onShowToast('Desk photo loaded. Surface plane locked for shadow casting.');
  };

  const handleSnapDeskPhoto = async () => {
    if (!placedProduct || !activePlacedFinish || !stageRef.current || snappingPhoto) {
      return;
    }
    setSnappingPhoto(true);
    try {
      const stageRect = stageRef.current.getBoundingClientRect();
      const outW = 1080;
      const outH = Math.max(720, Math.round(outW * (stageRect.height / Math.max(1, stageRect.width))));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // 1. Draw backdrop: uploaded desk photo, live camera frame, or studio desk surface
      if (deskPhotoUrl && deskImgRef.current && deskImgRef.current.complete) {
        const img = deskImgRef.current;
        const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
        const boxRatio = outW / outH;
        const drawW = imgRatio > boxRatio ? outH * imgRatio : outW;
        const drawH = imgRatio > boxRatio ? outH : outW / imgRatio;
        ctx.drawImage(img, (outW - drawW) / 2, (outH - drawH) / 2, drawW, drawH);
      } else if (
        cameraState === 'active' &&
        videoRef.current &&
        videoRef.current.videoWidth > 0
      ) {
        const vid = videoRef.current;
        const vidRatio = vid.videoWidth / Math.max(1, vid.videoHeight);
        const boxRatio = outW / outH;
        const drawW = vidRatio > boxRatio ? outH * vidRatio : outW;
        const drawH = vidRatio > boxRatio ? outH : outW / vidRatio;
        ctx.drawImage(vid, (outW - drawW) / 2, (outH - drawH) / 2, drawW, drawH);
      } else {
        // Studio desk gradient fallback
        const wallGrad = ctx.createLinearGradient(0, 0, 0, outH * 0.56);
        if (deskTheme === 'oak') {
          wallGrad.addColorStop(0, '#e6eef5');
          wallGrad.addColorStop(1, '#cfdce8');
        } else {
          wallGrad.addColorStop(0, '#102132');
          wallGrad.addColorStop(1, '#1b3248');
        }
        ctx.fillStyle = wallGrad;
        ctx.fillRect(0, 0, outW, outH * 0.56);

        const tableGrad = ctx.createLinearGradient(0, outH * 0.52, 0, outH);
        if (deskTheme === 'oak') {
          tableGrad.addColorStop(0, '#d8c2a5');
          tableGrad.addColorStop(1, '#b89b74');
        } else {
          tableGrad.addColorStop(0, '#23384d');
          tableGrad.addColorStop(1, '#11202f');
        }
        ctx.fillStyle = tableGrad;
        ctx.fillRect(0, outH * 0.52, outW, outH * 0.48);
      }

      // 2. Render WebGL Shadow Catcher layer (or fallback radial shadow) & serialized SVG vessel
      const cx = (posX / 100) * outW;
      const baseY = (posY / 100) * outH;
      const vesselH = Math.round(outH * 0.44 * effectiveVisualScale);
      const vesselW = Math.round(vesselH * (180 / 340));

      if (
        shadowCatcherEnabled &&
        shadowWebGlReady &&
        shadowCanvasRef.current &&
        shadowCanvasRef.current.width > 0
      ) {
        try {
          ctx.drawImage(shadowCanvasRef.current, 0, 0, outW, outH);
        } catch {
          // Fallback silently if WebGL buffer cannot be read
        }
      } else {
        ctx.save();
        const normLight = Math.max(-1, Math.min(1, lightAngleDeg / 45));
        const shadowGrad = ctx.createRadialGradient(
          cx - normLight * 28,
          baseY,
          4,
          cx - normLight * 28,
          baseY,
          vesselW * 0.65
        );
        shadowGrad.addColorStop(0, 'rgba(6, 18, 32, 0.52)');
        shadowGrad.addColorStop(1, 'rgba(6, 18, 32, 0)');
        ctx.fillStyle = shadowGrad;
        ctx.beginPath();
        ctx.ellipse(
          cx - normLight * 28,
          baseY,
          vesselW * 0.62,
          vesselW * 0.16,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.restore();
      }

      const svgEl = stageRef.current.querySelector('.ar-vessel-svg') as SVGSVGElement | null;
      if (svgEl) {
        const xml = new XMLSerializer().serializeToString(svgEl);
        const svgBlob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
        const svgUrl = URL.createObjectURL(svgBlob);
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            ctx.drawImage(img, cx - vesselW / 2, baseY - vesselH, vesselW, vesselH);
            URL.revokeObjectURL(svgUrl);
            resolve();
          };
          img.onerror = () => {
            URL.revokeObjectURL(svgUrl);
            resolve();
          };
          img.src = svgUrl;
        });
      }

      // 3. Subtle Waterholic AR label in bottom-left
      ctx.save();
      const engLabel = placedEngravingText.trim()
        ? ` · "${placedEngravingText.trim().toUpperCase()}"`
        : '';
      const watermarkText = `WATERHOLIC AR  ·  ${placedProduct.name} (${activePlacedFinish.name}${engLabel})`;
      ctx.font = '600 19px "Plus Jakarta Sans", -apple-system, sans-serif';
      const labelW = Math.min(
        outW - 56,
        Math.max(460, Math.ceil(ctx.measureText(watermarkText).width) + 40)
      );
      ctx.fillStyle = 'rgba(7, 17, 28, 0.74)';
      ctx.fillRect(28, outH - 76, labelW, 48);
      ctx.fillStyle = '#f0f9ff';
      ctx.textBaseline = 'middle';
      ctx.fillText(watermarkText, 46, outH - 52);
      ctx.restore();

      const dataUrl = canvas.toDataURL('image/png');
      const link = document.createElement('a');
      link.href = dataUrl;
      link.download = `waterholic-ar-${placedProduct.sku.toLowerCase()}.png`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      onShowToast('Saved AR desk preview snapshot.');
    } finally {
      setSnappingPhoto(false);
    }
  };

  const handleAddPlacedToBag = (btnEl: HTMLButtonElement) => {
    if (!placedProduct || !activePlacedFinish || !activePlacedSize) return;
    triggerAddToBagHaptic(btnEl);
    triggerFlyToBagAnimation(btnEl);
    onAddToBag({
      product: placedProduct,
      finish: activePlacedFinish,
      sizeLabel: activePlacedSize.label,
      unitPrice: activePlacedUnitPrice,
      qty: 1,
      engravingText: placedEngravingText.trim() || undefined,
    });
    setAddedPlacedBag(true);
    if (placedAddedTimerRef.current !== null) {
      window.clearTimeout(placedAddedTimerRef.current);
    }
    placedAddedTimerRef.current = window.setTimeout(() => {
      setAddedPlacedBag(false);
    }, 1800);
  };

  // --- Scan Existing Bottle mode logic ---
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

  // Optional live Auto-Scan interval while in Scan Mode
  useEffect(() => {
    if (
      !open ||
      arMode !== 'scan' ||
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
  }, [
    open,
    arMode,
    autoScan,
    cameraState,
    capturedFrameUrl,
    uploadedPhotoUrl,
    runBottleScan,
  ]);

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
    if (arMode === 'place') {
      if (deskPhotoUrl) {
        URL.revokeObjectURL(deskPhotoUrl);
        setDeskPhotoUrl(null);
      }
      void startCamera(facingMode);
      return;
    }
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

  const handlePlaceMatchedProductOnDesk = (match: BottleMatchSuggestion) => {
    setPlacedProduct(match.product);
    const finIdx = match.product.finishes.findIndex(
      (f) => f.id === match.recommendedFinish.id
    );
    const szIdx = match.product.sizes.findIndex(
      (s) => s.label === match.recommendedSize.label
    );
    setPlacedFinishIdx(finIdx >= 0 ? finIdx : 0);
    setPlacedSizeIdx(szIdx >= 0 ? szIdx : getDefaultSizeIndex(match.product));
    setPlacedEngravingText('');
    setPlacedIsStudioBuild(false);
    setPosX(50);
    setPosY(65);
    setBottleScale(1);
    setDropBounceKey((k) => k + 1);
    setArMode('place');
    triggerMicroHapticTick();
  };

  if (!open) return null;

  const showLockedBox =
    arMode === 'scan' && Boolean(scanResult?.bottleDetected && capturedFrameUrl);
  const bbox = scanResult?.boundingBox;
  const usingVirtualDeskStage =
    arMode === 'place' &&
    !deskPhotoUrl &&
    (cameraState === 'denied' || cameraState === 'unavailable');

  return (
    <div
      className="ar-scanner-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={
        arMode === 'place' && placedProduct
          ? `AR Desk Preview for ${placedProduct.name}`
          : 'AR Camera Bottle Scanner and Matcher'
      }
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ar-scanner-shell">
        {/* Header */}
        <header className="ar-scanner-head">
          <div className="ar-scanner-title-group">
            <span className="ar-scanner-kicker">
              {arMode === 'place'
                ? placedIsStudioBuild
                  ? '3D Studio · AR Preview'
                  : 'AR Desk Preview'
                : 'AR Vision Bottle Matcher'}
            </span>
            <h3 className="ar-scanner-title">
              {arMode === 'place' && placedProduct
                ? placedIsStudioBuild
                  ? `Preview Your Custom ${placedProduct.name} in AR`
                  : `Place ${placedProduct.name} on Your Desk`
                : 'Scan Your Existing Bottle for a Waterholic Match'}
            </h3>
          </div>

          <div className="ar-scanner-head-actions">
            {placedProduct && (
              <div
                className="ar-mode-switch"
                role="tablist"
                aria-label="AR mode selector"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={arMode === 'place'}
                  className={`ar-mode-tab${arMode === 'place' ? ' is-active' : ''}`}
                  onClick={() => setArMode('place')}
                >
                  <Box size={13} aria-hidden="true" />
                  <span>Desk AR</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={arMode === 'scan'}
                  className={`ar-mode-tab${arMode === 'scan' ? ' is-active' : ''}`}
                  onClick={() => setArMode('scan')}
                >
                  <ScanLine size={13} aria-hidden="true" />
                  <span>Scan Bottle</span>
                </button>
              </div>
            )}
            <button
              type="button"
              className="ar-scanner-close"
              onClick={onClose}
              aria-label="Close AR modal"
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
        <input
          ref={deskPhotoInputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          onChange={handleDeskPhotoUpload}
        />

        <div className="ar-scanner-body">
          {/* Left: AR Camera / Virtual Desk Viewfinder */}
          <div className="ar-scanner-viewport">
            {arMode === 'place' && placedProduct && activePlacedFinish ? (
              <>
                <div
                  ref={stageRef}
                  className={`ar-desk-stage${
                    usingVirtualDeskStage ? ` is-virtual-desk is-${deskTheme}` : ''
                  }`}
                  onClick={handleStageClick}
                  data-testid="ar-desk-stage"
                >
                  {deskPhotoUrl ? (
                    <img
                      ref={deskImgRef}
                      src={deskPhotoUrl}
                      alt="Your desk photo backdrop for AR bottle placement"
                      className="ar-scanner-frame-img"
                      onLoad={() => runSingleGroundPlaneScan(true)}
                    />
                  ) : !usingVirtualDeskStage ? (
                    <video
                      ref={videoRef}
                      className="ar-scanner-video"
                      playsInline
                      muted
                      autoPlay
                    />
                  ) : (
                    <div className="ar-virtual-desk-scene" aria-hidden="true">
                      <div className="ar-virtual-desk-wall" />
                      <div className="ar-virtual-desk-surface">
                        <div className="ar-virtual-desk-grid" />
                      </div>
                    </div>
                  )}

                  {/* Subtle Detected Ground-Plane Horizon Reference Line */}
                  {shadowCatcherEnabled && showSurfaceGrid && groundPlane.locked && (
                    <div
                      className="ar-ground-plane-horizon"
                      style={{
                        top: `${Math.round(groundPlane.horizonNormY * 100)}%`,
                        transform: `rotate(${(
                          groundPlane.surfaceRollDeg * 0.55
                        ).toFixed(2)}deg)`,
                      }}
                      aria-hidden="true"
                    >
                      <span className="ar-ground-plane-horizon-tag">
                        SURFACE PLANE
                      </span>
                    </div>
                  )}

                  {/* Real-Time Three.js WebGL Shadow Catcher & Ground-Plane Mesh */}
                  {shadowCatcherEnabled && (
                    <ARShadowCatcherCanvas
                      posX={posX}
                      posY={posY}
                      visualScale={effectiveVisualScale}
                      archetype={getVesselArchetype(placedProduct)}
                      heightCm={placedDimensions.heightCm}
                      diameterCm={placedDimensions.diameterCm}
                      lightAngleDeg={lightAngleDeg}
                      tiltDeg={tiltDeg}
                      groundPlane={groundPlane}
                      showSurfaceGrid={showSurfaceGrid}
                      isDragging={isDraggingBottle}
                      lockPulseKey={planePulseKey}
                      canvasRef={shadowCanvasRef}
                      onWebGlStateChange={setShadowWebGlReady}
                    />
                  )}

                  {/* Draggable Virtual Waterholic Bottle Placed on Surface */}
                  <div
                    key={dropBounceKey}
                    className={`ar-placed-bottle-anchor${
                      isDraggingBottle ? ' is-dragging' : ' is-dropped'
                    }`}
                    style={{
                      left: `${posX}%`,
                      top: `${posY}%`,
                      transform: `translate(-50%, -100%) scale(${effectiveVisualScale.toFixed(3)})`,
                    }}
                    onPointerDown={handleBottlePointerDown}
                    onPointerMove={handleBottlePointerMove}
                    onPointerUp={handleBottlePointerEnd}
                    onPointerCancel={handleBottlePointerEnd}
                    role="slider"
                    aria-label={`Drag to reposition ${placedProduct.name} on your desk`}
                    aria-valuetext={`${Math.round(posX)}% across, ${Math.round(bottleScale * 100)}% scale`}
                    tabIndex={0}
                  >
                    <ARVirtualBottleOverlay
                      product={placedProduct}
                      finish={activePlacedFinish}
                      heightCm={placedDimensions.heightCm}
                      diameterCm={placedDimensions.diameterCm}
                      lightAngleDeg={lightAngleDeg}
                      tiltDeg={tiltDeg}
                      showDimensions={showDimensions}
                      showSurfaceGrid={showSurfaceGrid}
                      isDragging={isDraggingBottle}
                      engravingText={placedEngravingText}
                      engravingFont={previewEngravingFont}
                      engravingOrientation={previewEngravingOrientation}
                      showBoot={placedIsStudioBuild && previewShowBoot}
                      bootHex={previewBootHex ?? undefined}
                      useWebGlShadowCatcher={shadowCatcherEnabled && shadowWebGlReady}
                      surfaceRollDeg={
                        shadowCatcherEnabled ? groundPlane.surfaceRollDeg : 0
                      }
                    />
                  </div>
                </div>

                {/* Camera initializing indicator */}
                {!deskPhotoUrl && cameraState === 'requesting' && (
                  <div className="ar-scanner-status-overlay">
                    <Loader2
                      size={20}
                      className="studio3d-spin"
                      aria-hidden="true"
                    />
                    <span>Starting live AR camera...</span>
                  </div>
                )}

                {/* Top HUD Strip for AR Desk Mode */}
                <div className="ar-scanner-hud-top">
                  <div className="ar-scanner-hud-pills">
                    <span className="ar-scanner-pill">
                      <Move size={13} aria-hidden="true" />
                      <span>
                        {usingVirtualDeskStage
                          ? 'Studio Desk · Drag bottle'
                          : 'Live AR · Tap surface to anchor'}
                      </span>
                    </span>
                    {shadowCatcherEnabled && (
                      <span
                        className={`ar-plane-lock-pill${
                          groundPlane.locked ? ' is-locked' : ' is-searching'
                        }`}
                        data-testid="ar-plane-lock-pill"
                      >
                        <span className="ar-plane-lock-dot" aria-hidden="true" />
                        <span>
                          {groundPlane.locked
                            ? `Plane Locked · ${Math.round(groundPlane.confidence * 100)}%`
                            : 'Detecting Surface...'}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="ar-scanner-hud-btns">
                    {usingVirtualDeskStage && (
                      <>
                        <button
                          type="button"
                          className={`ar-scanner-mini-btn${
                            deskTheme === 'oak' ? ' is-active' : ''
                          }`}
                          onClick={() =>
                            setDeskTheme((t) => (t === 'oak' ? 'slate' : 'oak'))
                          }
                          title="Switch virtual studio desk surface"
                        >
                          <span>{deskTheme === 'oak' ? 'Oak Desk' : 'Slate Desk'}</span>
                        </button>
                        <button
                          type="button"
                          className="ar-scanner-mini-btn"
                          onClick={() => void startCamera(facingMode)}
                        >
                          <Video size={13} aria-hidden="true" />
                          <span>Camera</span>
                        </button>
                      </>
                    )}
                    {!deskPhotoUrl && cameraState === 'active' && (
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
                    )}
                    <button
                      type="button"
                      className="ar-scanner-mini-btn"
                      onClick={() => deskPhotoInputRef.current?.click()}
                      title="Upload a photo of your desk"
                    >
                      <ImagePlus size={13} aria-hidden="true" />
                      <span>Desk Photo</span>
                    </button>
                    {deskPhotoUrl && (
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

                {/* Bottom Quick Controls Strip */}
                <div className="ar-scanner-hud-bottom ar-desk-hud-bottom">
                  <button
                    type="button"
                    className={`ar-scanner-mini-btn${
                      shadowCatcherEnabled ? ' is-active' : ''
                    }`}
                    onClick={() => setShadowCatcherEnabled((v) => !v)}
                    aria-pressed={shadowCatcherEnabled}
                    title="Toggle real-time 3D WebGL Shadow Catcher"
                    data-testid="ar-shadow-catcher-toggle"
                  >
                    <Layers size={13} aria-hidden="true" />
                    <span>Shadow</span>
                  </button>
                  <button
                    type="button"
                    className="ar-scanner-mini-btn"
                    onClick={handleSnapToGroundPlane}
                    title="Re-detect physical surface and anchor bottle"
                    data-testid="ar-snap-plane-btn"
                  >
                    <Crosshair size={13} aria-hidden="true" />
                    <span>Anchor</span>
                  </button>
                  <button
                    type="button"
                    className={`ar-scanner-mini-btn${showSurfaceGrid ? ' is-active' : ''}`}
                    onClick={() => setShowSurfaceGrid((v) => !v)}
                    aria-pressed={showSurfaceGrid}
                  >
                    <Grid2x2 size={13} aria-hidden="true" />
                    <span>Plane</span>
                  </button>
                  <button
                    type="button"
                    className={`ar-scanner-mini-btn${showDimensions ? ' is-active' : ''}`}
                    onClick={() => setShowDimensions((v) => !v)}
                    aria-pressed={showDimensions}
                  >
                    <Ruler size={13} aria-hidden="true" />
                    <span>Size cm</span>
                  </button>
                  <button
                    type="button"
                    className="ar-scanner-mini-btn"
                    onClick={handleResetPlacement}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    <span>Reset</span>
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary ar-desk-snap-btn"
                    disabled={snappingPhoto}
                    onClick={() => void handleSnapDeskPhoto()}
                  >
                    <Download size={14} aria-hidden="true" />
                    <span>{snappingPhoto ? 'Saving...' : 'Snap AR Photo'}</span>
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* SCAN EXISTING BOTTLE VIEWPORT */}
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
              </>
            )}
          </div>

          {/* Right Panel: Either AR Desk Placement Controls OR Scan Matches */}
          <div className="ar-scanner-panel">
            {arMode === 'place' && placedProduct && activePlacedFinish && activePlacedSize ? (
              <div className="ar-place-panel">
                {/* Product Studio Summary Header */}
                <div className="ar-place-product-card">
                  <div className="ar-place-thumb-wrap">
                    <BottleColorImage
                      src={placedProduct.image}
                      alt={`${placedProduct.name} in ${activePlacedFinish.name}`}
                      finish={activePlacedFinish}
                      maxDimension={220}
                      className="ar-place-thumb"
                    />
                  </div>
                  <div className="ar-place-product-meta">
                    <span className="ar-detected-eyebrow">
                      {CATEGORY_MAP[placedProduct.category].shortName} ·{' '}
                      {placedProduct.variety}
                    </span>
                    <h4>{placedProduct.name}</h4>
                    <div className="ar-place-price-row tabular-nums">
                      <strong>{formatPrice(activePlacedUnitPrice)}</strong>
                      <span>·</span>
                      <span>{placedProduct.highlightSpec}</span>
                    </div>
                  </div>
                </div>

                {/* Real-World Desk Footprint Telemetry */}
                <div className="ar-detected-metrics">
                  <div className="ar-metric-box">
                    <span>Real Height</span>
                    <strong className="tabular-nums">
                      ~{placedDimensions.heightCm.toFixed(1)} cm
                    </strong>
                  </div>
                  <div className="ar-metric-box">
                    <span>Desk Footprint</span>
                    <strong className="tabular-nums">
                      Ø {placedDimensions.diameterCm.toFixed(1)} cm
                    </strong>
                  </div>
                </div>

                {/* Live Finish Swatches */}
                <div className="ar-place-group">
                  <div className="ar-place-label-row">
                    <span>Finish</span>
                    <strong>{activePlacedFinish.name}</strong>
                  </div>
                  <div
                    className="ar-place-swatches"
                    role="radiogroup"
                    aria-label="Choose virtual bottle finish"
                  >
                    {placedProduct.finishes.map((fin, idx) => (
                      <button
                        key={fin.id}
                        type="button"
                        role="radio"
                        aria-checked={idx === placedFinishIdx}
                        aria-label={fin.name}
                        title={fin.name}
                        className={`card-swatch-dot${
                          idx === placedFinishIdx ? ' is-active' : ''
                        }`}
                        onClick={(e) => {
                          triggerFinishHaptic(fin.id, e.currentTarget, {
                            isAlreadySelected: idx === placedFinishIdx,
                          });
                          setPlacedFinishIdx(idx);
                        }}
                      >
                        <span
                          className={`card-swatch-fill${
                            fin.isTransparent ? ' swatch-transparent' : ''
                          }`}
                          style={
                            fin.isTransparent
                              ? undefined
                              : { backgroundColor: fin.hex }
                          }
                        />
                      </button>
                    ))}
                  </div>
                </div>

                {/* Live Size / Capacity Selector */}
                <div className="ar-place-group">
                  <div className="ar-place-label-row">
                    <span>Capacity Size</span>
                    <strong className="tabular-nums">{activePlacedSize.label}</strong>
                  </div>
                  <div
                    className="ar-place-sizes"
                    role="radiogroup"
                    aria-label="Choose bottle capacity"
                  >
                    {placedProduct.sizes.map((sz, idx) => (
                      <button
                        key={sz.label}
                        type="button"
                        role="radio"
                        aria-checked={idx === placedSizeIdx}
                        className={`ar-size-chip tabular-nums${
                          idx === placedSizeIdx ? ' is-active' : ''
                        }`}
                        onClick={(e) => {
                          triggerSizeHaptic(sz.label, e.currentTarget, {
                            isAlreadySelected: idx === placedSizeIdx,
                          });
                          setPlacedSizeIdx(idx);
                          setDropBounceKey((k) => k + 1);
                        }}
                      >
                        {sz.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Custom Laser Engraving Readout & Live Editor (shown for 3D Studio builds) */}
                {(placedIsStudioBuild || placedEngravingText.length > 0) && (
                  <div className="ar-place-group ar-place-engraving-box">
                    <div className="ar-place-label-row">
                      <span>Laser Engraving</span>
                      <strong>
                        {placedEngravingText.trim()
                          ? `"${placedEngravingText.trim().toUpperCase()}" · ${previewEngravingFont}`
                          : 'None'}
                      </strong>
                    </div>
                    <input
                      type="text"
                      maxLength={12}
                      value={placedEngravingText}
                      placeholder="Add monogram (up to 12 chars)"
                      aria-label="Custom laser engraving text in AR preview"
                      className="ar-place-engraving-input"
                      onChange={(e) => setPlacedEngravingText(e.target.value)}
                    />
                  </div>
                )}

                {/* AR Desk Calibration Sliders */}
                <div className="ar-place-sliders">
                  <label className="ar-slider-row">
                    <div className="ar-place-label-row">
                      <span>Scale Calibration</span>
                      <strong className="tabular-nums">
                        {Math.round(bottleScale * 100)}%
                      </strong>
                    </div>
                    <input
                      type="range"
                      min={0.55}
                      max={1.65}
                      step={0.05}
                      value={bottleScale}
                      onChange={(e) => setBottleScale(parseFloat(e.target.value))}
                      className="ar-range-input"
                    />
                  </label>

                  <label className="ar-slider-row">
                    <div className="ar-place-label-row">
                      <span className="ar-slider-icon-lbl">
                        <Sun size={12} aria-hidden="true" />
                        <span>Desk Light & Shadow</span>
                      </span>
                      <div className="ar-light-controls-meta">
                        <button
                          type="button"
                          className={`ar-auto-light-btn${
                            autoMatchLight ? ' is-active' : ''
                          }`}
                          onClick={(e) => {
                            e.preventDefault();
                            const next = !autoMatchLight;
                            setAutoMatchLight(next);
                            if (next) {
                              setLightAngleDeg(groundPlane.lightAngleDeg);
                            }
                          }}
                          aria-pressed={autoMatchLight}
                          title="Match directional cast shadow to ambient room lighting"
                        >
                          Auto
                        </button>
                        <strong className="tabular-nums">
                          {lightAngleDeg > 0 ? `+${lightAngleDeg}°` : `${lightAngleDeg}°`}
                        </strong>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={-45}
                      max={45}
                      step={3}
                      value={lightAngleDeg}
                      onChange={(e) => {
                        setAutoMatchLight(false);
                        setLightAngleDeg(parseInt(e.target.value, 10));
                      }}
                      className="ar-range-input"
                    />
                  </label>

                  <label className="ar-slider-row">
                    <div className="ar-place-label-row">
                      <span>Camera Tilt Angle</span>
                      <strong className="tabular-nums">{tiltDeg}°</strong>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={22}
                      step={1}
                      value={tiltDeg}
                      onChange={(e) => setTiltDeg(parseInt(e.target.value, 10))}
                      className="ar-range-input"
                    />
                  </label>
                </div>

                {shadowCatcherEnabled && (
                  <div className="ar-plane-telemetry-strip tabular-nums">
                    <span
                      className={`ar-plane-lock-dot${
                        groundPlane.locked ? ' is-locked' : ' is-searching'
                      }`}
                      aria-hidden="true"
                    />
                    <span>
                      Shadow Catcher · Pitch {groundPlane.surfacePitchDeg.toFixed(0)}° ·
                      Surface {Math.round(groundPlane.surfaceLuminance * 100)}% lum
                    </span>
                  </div>
                )}

                <p className="ar-place-hint">
                  Tap anywhere on your desk feed or drag the virtual bottle to anchor
                  its real-time ground-plane shadow beside your laptop or mug.
                </p>

                {/* Primary Purchase & Details Actions */}
                <div className="ar-place-cta-row">
                  <button
                    type="button"
                    className={`btn btn-primary ar-place-add-btn${
                      addedPlacedBag ? ' is-added' : ''
                    }`}
                    onClick={(e) => handleAddPlacedToBag(e.currentTarget)}
                  >
                    {addedPlacedBag ? (
                      <>
                        <Check size={15} aria-hidden="true" />
                        <span>Added to Bag</span>
                      </>
                    ) : (
                      <>
                        <ShoppingBag size={15} aria-hidden="true" />
                        <span>
                          Add {activePlacedSize.label} · {formatPrice(activePlacedUnitPrice)}
                        </span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost ar-place-details-btn"
                    onClick={() => {
                      onClose();
                      onQuickViewProduct(placedProduct, activePlacedFinish.id);
                    }}
                  >
                    <span>Details</span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
            ) : (
              <>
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
                        <span>Compare and preview top 3 Waterholic vessels on your desk</span>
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
                                      <span>Add</span>
                                    </>
                                  )}
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-ghost ar-match-view-btn"
                                  onClick={() => handlePlaceMatchedProductOnDesk(match)}
                                >
                                  <Box size={13} aria-hidden="true" />
                                  <span>AR Desk</span>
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
                                  <ArrowUpRight size={13} aria-hidden="true" />
                                </button>
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
