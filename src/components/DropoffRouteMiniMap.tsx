import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Compass,
  Copy,
  Crosshair,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import {
  buildGeodesicCurvePath,
  buildNearbyHubFallback,
  computeLiveCourierProgress,
  formatDistanceLabel,
  haversineMeters,
  samplePathAtFraction,
  type LatLngPoint,
} from '../utils/courierTelemetry';

export interface MiniMapTelemetry {
  position: LatLngPoint;
  heading: number;
  progressPct: number;
  remainingDistanceLabel: string;
  etaClockTime: string;
}

interface DropoffRouteMiniMapProps {
  orderNumber: string;
  statusStep: 1 | 2 | 3 | 4;
  origin: LatLngPoint | null;
  destination: LatLngPoint | null;
  routePath: LatLngPoint[];
  liveTelemetry: MiniMapTelemetry | null;
  isLivePaused: boolean;
  courierName: string;
  pinnedDropoff?: LatLngPoint | null;
  onPinnedDropoffChange?: (pin: LatLngPoint | null) => void;
  isPinningMode?: boolean;
  onExitPinningMode?: () => void;
  onInsertCoordinates?: (coordsNote: string) => void;
}

const VIEW_W = 220;
const VIEW_H = 148;
const PAD = 22;

function formatSignedCoord(lat: number, lng: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lngDir = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(4)}° ${latDir}, ${Math.abs(lng).toFixed(4)}° ${lngDir}`;
}

function buildFallbackDestination(orderNumber: string): LatLngPoint {
  let hash = 0;
  for (let i = 0; i < orderNumber.length; i += 1) {
    hash = (hash * 31 + orderNumber.charCodeAt(i)) >>> 0;
  }
  const latOffset = ((hash % 40) - 20) * 0.0012;
  const lngOffset = (((hash >> 6) % 40) - 20) * 0.0012;
  return {
    lat: 37.7749 + latOffset,
    lng: -122.4194 + lngOffset,
  };
}

export function DropoffRouteMiniMap({
  orderNumber,
  statusStep,
  origin,
  destination,
  routePath,
  liveTelemetry,
  isLivePaused,
  courierName,
  pinnedDropoff: controlledPinnedDropoff,
  onPinnedDropoffChange,
  isPinningMode = false,
  onExitPinningMode,
  onInsertCoordinates,
}: DropoffRouteMiniMapProps) {
  const [zoomLevel, setZoomLevel] = useState<number>(1);
  const [focusTarget, setFocusTarget] = useState<'route' | 'courier' | 'dropoff'>(
    'route'
  );
  const [internalPinnedDropoff, setInternalPinnedDropoff] =
    useState<LatLngPoint | null>(null);
  const [copiedCoords, setCopiedCoords] = useState<boolean>(false);
  const [fallbackTick, setFallbackTick] = useState<number>(0);
  const copyTimerRef = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const isControlledPin = onPinnedDropoffChange !== undefined;
  const pinnedDropoff = isControlledPin
    ? (controlledPinnedDropoff ?? null)
    : internalPinnedDropoff;

  const updatePinnedDropoff = (next: LatLngPoint | null) => {
    if (isControlledPin) {
      onPinnedDropoffChange?.(next);
    } else {
      setInternalPinnedDropoff(next);
    }
  };

  // Reset custom drop-off pin and zoom when switching orders
  useEffect(() => {
    setInternalPinnedDropoff(null);
    setZoomLevel(1);
    setFocusTarget('route');
    setCopiedCoords(false);
  }, [orderNumber]);

  // Automatically zoom & focus on the drop-off area when Entrance Pinning Mode activates
  useEffect(() => {
    if (!isPinningMode) return;
    setFocusTarget('dropoff');
    setZoomLevel((z) => Math.max(1.8, z));
  }, [isPinningMode]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Fallback animation ticker when Google Maps live telemetry isn't active yet
  const needsLocalTicker = !liveTelemetry && statusStep < 4 && !isLivePaused;
  useEffect(() => {
    if (!needsLocalTicker) return;
    const timer = window.setInterval(() => {
      setFallbackTick((t) => t + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [needsLocalTicker]);

  const effectiveDestination = useMemo<LatLngPoint>(
    () => destination ?? buildFallbackDestination(orderNumber),
    [destination, orderNumber]
  );

  const effectiveOrigin = useMemo<LatLngPoint>(
    () => origin ?? buildNearbyHubFallback(effectiveDestination, orderNumber),
    [origin, effectiveDestination, orderNumber]
  );

  const activeDropoffPoint = pinnedDropoff ?? effectiveDestination;

  const basePath = useMemo<LatLngPoint[]>(() => {
    if (routePath.length >= 2) {
      if (!pinnedDropoff) return routePath;
      // Smoothly connect last segment to user-refined drop-off pin
      return [...routePath.slice(0, -1), pinnedDropoff];
    }
    return buildGeodesicCurvePath(effectiveOrigin, activeDropoffPoint, 32);
  }, [routePath, pinnedDropoff, effectiveOrigin, activeDropoffPoint]);

  const sampled = useMemo(() => {
    const progress =
      liveTelemetry && statusStep < 4
        ? Math.min(0.99, Math.max(0.01, liveTelemetry.progressPct / 100))
        : computeLiveCourierProgress(orderNumber, statusStep, fallbackTick);
    return samplePathAtFraction(basePath, progress);
  }, [basePath, liveTelemetry, orderNumber, statusStep, fallbackTick]);

  const courierPoint =
    liveTelemetry?.position ?? sampled?.position ?? effectiveOrigin;
  const courierHeading = liveTelemetry?.heading ?? sampled?.heading ?? 0;

  const remainingMeters = useMemo(() => {
    if (statusStep === 4) return 0;
    if (pinnedDropoff) {
      return haversineMeters(courierPoint, pinnedDropoff);
    }
    return (
      sampled?.remainingDistanceMeters ??
      haversineMeters(courierPoint, activeDropoffPoint)
    );
  }, [statusStep, pinnedDropoff, courierPoint, sampled, activeDropoffPoint]);

  // Compute aspect-preserving equirectangular projection with zoom & focus center
  const projection = useMemo(() => {
    const allPoints = [
      ...basePath,
      effectiveOrigin,
      courierPoint,
      activeDropoffPoint,
    ];
    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLng = Infinity;
    let maxLng = -Infinity;

    for (const pt of allPoints) {
      if (pt.lat < minLat) minLat = pt.lat;
      if (pt.lat > maxLat) maxLat = pt.lat;
      if (pt.lng < minLng) minLng = pt.lng;
      if (pt.lng > maxLng) maxLng = pt.lng;
    }

    const midLat = (minLat + maxLat) / 2;
    const cosLat = Math.max(0.25, Math.cos((midLat * Math.PI) / 180));

    const spanLat = Math.max(0.008, maxLat - minLat);
    const spanLng = Math.max(0.008 / cosLat, maxLng - minLng);

    const anchorPoint =
      focusTarget === 'courier'
        ? courierPoint
        : focusTarget === 'dropoff'
          ? activeDropoffPoint
          : { lat: (minLat + maxLat) / 2, lng: (minLng + maxLng) / 2 };

    const usableW = VIEW_W - PAD * 2;
    const usableH = VIEW_H - PAD * 2;
    const baseScale = Math.min(usableW / (spanLng * cosLat), usableH / spanLat);
    const scale = baseScale * zoomLevel;

    const project = (pt: LatLngPoint) => ({
      x: VIEW_W / 2 + (pt.lng - anchorPoint.lng) * cosLat * scale,
      y: VIEW_H / 2 - (pt.lat - anchorPoint.lat) * scale,
    });

    const unproject = (x: number, y: number): LatLngPoint => ({
      lat: anchorPoint.lat - (y - VIEW_H / 2) / scale,
      lng: anchorPoint.lng + (x - VIEW_W / 2) / (cosLat * scale),
    });

    return { project, unproject };
  }, [basePath, effectiveOrigin, courierPoint, activeDropoffPoint, focusTarget, zoomLevel]);

  const toPolylinePoints = (pts: LatLngPoint[]) =>
    pts
      .map((pt) => {
        const { x, y } = projection.project(pt);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const completedPointsStr = useMemo(
    () => toPolylinePoints(sampled?.completedPath ?? [effectiveOrigin, courierPoint]),
    [sampled, effectiveOrigin, courierPoint, projection]
  );

  const remainingPointsStr = useMemo(
    () =>
      statusStep === 4
        ? ''
        : toPolylinePoints(sampled?.remainingPath ?? [courierPoint, activeDropoffPoint]),
    [statusStep, sampled, courierPoint, activeDropoffPoint, projection]
  );

  const hubXY = projection.project(effectiveOrigin);
  const courierXY = projection.project(courierPoint);
  const dropoffXY = projection.project(activeDropoffPoint);

  const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * VIEW_W;
    const svgY = ((e.clientY - rect.top) / rect.height) * VIEW_H;
    const picked = projection.unproject(svgX, svgY);
    updatePinnedDropoff({
      lat: Number(picked.lat.toFixed(6)),
      lng: Number(picked.lng.toFixed(6)),
    });
    onExitPinningMode?.();
  };

  const handleCopyCoords = async () => {
    const raw = `${activeDropoffPoint.lat.toFixed(5)}, ${activeDropoffPoint.lng.toFixed(5)}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(raw);
      }
      setCopiedCoords(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedCoords(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleInsertIntoNotes = () => {
    if (!onInsertCoordinates) return;
    const raw = `Drop-off pin: ${activeDropoffPoint.lat.toFixed(5)}, ${activeDropoffPoint.lng.toFixed(5)}`;
    onInsertCoordinates(raw);
  };

  const distanceText =
    statusStep === 4
      ? 'Arrived'
      : pinnedDropoff
        ? `${formatDistanceLabel(remainingMeters)} to pin`
        : liveTelemetry?.remainingDistanceLabel
          ? `${liveTelemetry.remainingDistanceLabel} left`
          : `${formatDistanceLabel(remainingMeters)} left`;

  const isRouteLive = statusStep < 4 && !isLivePaused;

  return (
    <div
      className={`order-dropoff-minimap-card${isRouteLive ? ' is-live' : ''}${statusStep === 4 ? ' is-arrived' : ''}${isPinningMode ? ' is-pinning-mode' : ''}`}
      aria-label="Interactive courier route mini-map and estimated drop-off coordinates"
      data-testid="order-dropoff-minimap"
    >
      <div className="order-minimap-head">
        <span className="order-minimap-title">
          <Compass size={12} aria-hidden="true" />
          <span>Route Mini-Map</span>
        </span>
        <span
          className={`order-minimap-dist tabular-nums${statusStep === 4 ? ' is-arrived' : isRouteLive ? ' is-live' : ' is-paused'}`}
        >
          <span className="order-minimap-status-dot" aria-hidden="true" />
          <span>{distanceText}</span>
        </span>
      </div>

      <div
        className={`order-minimap-viewport${isPinningMode ? ' is-pinning-mode' : ''}`}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className="order-minimap-svg"
          role="img"
          aria-label={`Live route for ${courierName}. Click to refine drop-off pin coordinates.`}
          onClick={handleSvgClick}
        >
          <defs>
            <pattern
              id={`minimap-grid-${orderNumber}`}
              width="22"
              height="22"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 22 0 L 0 0 0 22"
                fill="none"
                className="order-minimap-grid-line"
                strokeWidth="0.7"
              />
            </pattern>
            <linearGradient
              id={`minimap-route-grad-${orderNumber}`}
              x1="0%"
              y1="0%"
              x2="100%"
              y2="0%"
            >
              <stop offset="0%" stopColor="#0ea5e9" />
              <stop offset="100%" stopColor="#0284c7" />
            </linearGradient>
          </defs>

          {/* Subtle Cartographic Grid */}
          <rect
            x="0"
            y="0"
            width={VIEW_W}
            height={VIEW_H}
            fill={`url(#minimap-grid-${orderNumber})`}
          />

          {/* Remaining Route Segment (Animated Flowing Dashes) */}
          {remainingPointsStr && (
            <polyline
              points={remainingPointsStr}
              fill="none"
              className={`order-minimap-route-remaining${isRouteLive ? ' is-flowing' : ''}`}
              strokeWidth="2.4"
              strokeDasharray="4 4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}

          {/* Completed Route Segment (Glowing Live Cyan) */}
          {completedPointsStr && (
            <>
              {isRouteLive && (
                <polyline
                  points={completedPointsStr}
                  fill="none"
                  className="order-minimap-route-glow"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              )}
              <polyline
                points={completedPointsStr}
                fill="none"
                stroke={`url(#minimap-route-grad-${orderNumber})`}
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {/* Dispatch Hub Marker */}
          <g
            transform={`translate(${hubXY.x.toFixed(1)}, ${hubXY.y.toFixed(1)})`}
            className="order-minimap-pin"
            onClick={(e) => {
              e.stopPropagation();
              setFocusTarget('route');
              setZoomLevel(1);
            }}
          >
            <title>Dispatch Hub</title>
            <circle r="4.5" fill="#1e293b" stroke="#ffffff" strokeWidth="1.5" />
          </g>

          {/* Estimated Drop-Off Pin */}
          <g
            transform={`translate(${dropoffXY.x.toFixed(1)}, ${dropoffXY.y.toFixed(1)})`}
            className="order-minimap-pin"
            onClick={(e) => {
              e.stopPropagation();
              setFocusTarget('dropoff');
              setZoomLevel((z) => (z < 1.5 ? 1.6 : z));
            }}
          >
            <title>
              {pinnedDropoff
                ? 'Custom drop-off pin'
                : 'Estimated drop-off location'}
            </title>
            {(isRouteLive || statusStep === 4) && (
              <circle
                r="11"
                className={`order-minimap-dropoff-pulse${pinnedDropoff || statusStep === 4 ? ' is-confirmed' : ''}`}
              />
            )}
            <circle
              r="11"
              fill={pinnedDropoff ? 'rgba(5, 150, 105, 0.16)' : 'rgba(2, 132, 199, 0.14)'}
              stroke={pinnedDropoff ? '#059669' : '#0284c7'}
              strokeWidth="1"
              strokeDasharray="2 2"
            />
            <circle
              r="5"
              fill={pinnedDropoff || statusStep === 4 ? '#059669' : '#0f172a'}
              stroke="#ffffff"
              strokeWidth="1.8"
            />
          </g>

          {/* Live Courier Beacon & Directional Heading Arrow */}
          {statusStep < 4 && (
            <g
              transform={`translate(${courierXY.x.toFixed(1)}, ${courierXY.y.toFixed(1)})`}
              className="order-minimap-pin"
              onClick={(e) => {
                e.stopPropagation();
                setFocusTarget('courier');
                setZoomLevel((z) => (z < 1.5 ? 1.6 : z));
              }}
            >
              <title>{courierName} (Live Courier)</title>
              {!isLivePaused && (
                <>
                  <circle r="10" className="order-minimap-courier-pulse" />
                  <circle
                    r="10"
                    className="order-minimap-courier-pulse is-secondary"
                  />
                </>
              )}
              <g transform={`rotate(${Math.round(courierHeading)})`}>
                <polygon
                  points="0,-10 3.6,-4.5 -3.6,-4.5"
                  fill="#0284c7"
                />
              </g>
              <circle
                r="5.5"
                fill="#0284c7"
                stroke="#ffffff"
                strokeWidth="1.8"
              />
            </g>
          )}
        </svg>

        {/* Mini-Map Zoom & Focus Controls */}
        <div className="order-minimap-controls" aria-label="Mini-map controls">
          <button
            type="button"
            className="order-minimap-ctrl-btn"
            aria-label="Zoom in mini-map"
            title="Zoom in"
            onClick={() => setZoomLevel((z) => Math.min(2.6, Number((z + 0.5).toFixed(1))))}
          >
            <Plus size={11} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="order-minimap-ctrl-btn"
            aria-label="Zoom out mini-map"
            title="Zoom out"
            onClick={() => setZoomLevel((z) => Math.max(1, Number((z - 0.5).toFixed(1))))}
          >
            <Minus size={11} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`order-minimap-ctrl-btn${focusTarget === 'dropoff' ? ' is-active' : ''}`}
            aria-label="Center on drop-off pin"
            title="Focus drop-off pin"
            onClick={() => {
              setFocusTarget((prev) => (prev === 'dropoff' ? 'route' : 'dropoff'));
              setZoomLevel((z) => (focusTarget === 'dropoff' ? 1 : Math.max(1.6, z)));
            }}
          >
            <Crosshair size={11} aria-hidden="true" />
          </button>
        </div>

        <span
          className={`order-minimap-tip-badge${isPinningMode ? ' is-pinning' : pinnedDropoff ? ' is-pinned' : ''}`}
        >
          <span className="order-minimap-tip-dot" aria-hidden="true" />
          <span>
            {isPinningMode
              ? 'Tap anywhere to pin exact entrance'
              : pinnedDropoff
                ? 'Exact entrance pin set'
                : 'Click map to pin drop-off'}
          </span>
        </span>
      </div>

      {/* Estimated Drop-off Coordinates & Quick Actions */}
      <div className="order-minimap-coords-box">
        <div className="order-minimap-coords-row">
          <span className="order-minimap-coords-label">
            <MapPin size={11} aria-hidden="true" />
            {pinnedDropoff ? 'Exact Entrance Pin' : 'Est. Drop-Off'}
          </span>
          {pinnedDropoff && (
            <button
              type="button"
              className="order-minimap-reset-link"
              onClick={() => updatePinnedDropoff(null)}
              title="Reset to address coordinates"
            >
              <RotateCcw size={10} aria-hidden="true" />
              Reset
            </button>
          )}
        </div>
        <code
          className="order-minimap-coords-val tabular-nums"
          data-testid="order-dropoff-coordinates"
        >
          {formatSignedCoord(activeDropoffPoint.lat, activeDropoffPoint.lng)}
        </code>

        <div className="order-minimap-actions">
          <button
            type="button"
            className="order-minimap-action-btn"
            onClick={() => void handleCopyCoords()}
            title="Copy drop-off coordinates"
          >
            {copiedCoords ? (
              <>
                <Check size={11} aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy size={11} aria-hidden="true" />
                Copy
              </>
            )}
          </button>
          {onInsertCoordinates && (
            <button
              type="button"
              className="order-minimap-action-btn is-accent"
              onClick={handleInsertIntoNotes}
              title="Insert coordinates into delivery notes"
            >
              <MapPin size={11} aria-hidden="true" />
              Add to Note
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
