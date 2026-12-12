import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  BellRing,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Crosshair,
  Gauge,
  ImagePlus,
  KeyRound,
  MapPin,
  Maximize2,
  MessageSquareText,
  Navigation,
  Package,
  PackageCheck,
  Pause,
  PhoneCall,
  Play,
  Radio,
  RotateCcw,
  Send,
  Star,
  Timer,
  Trash2,
  Truck,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import type { OrderRecord } from '../types/profile';
import { getPaymentMethodLabel } from '../utils/paymentHelpers';
import {
  buildGeodesicCurvePath,
  buildNearbyHubFallback,
  computeLiveCourierProgress,
  computeLiveSpeedKmh,
  formatCoordinates,
  formatDistanceLabel,
  formatDurationLabel,
  formatEtaArrivalTime,
  getCourierProfile,
  haversineKm,
  samplePathAtFraction,
  type CourierProfile,
  type LatLngPoint,
} from '../utils/courierTelemetry';
import { DropoffRouteMiniMap } from './DropoffRouteMiniMap';

export const ORDER_TRACKING_STAGES = [
  {
    step: 1 as const,
    label: 'Processing',
    headline: 'Order processing & courier assigned',
    detail: 'Thermal seal inspected — courier staging at regional fulfillment hub.',
  },
  {
    step: 2 as const,
    label: 'Shipped',
    headline: 'In transit from regional hub',
    detail: 'Courier vehicle is actively moving along the express delivery corridor.',
  },
  {
    step: 3 as const,
    label: 'Out for Delivery',
    headline: 'Courier on final approach',
    detail: 'Live GPS tracking active as your local delivery courier nears drop-off.',
  },
  {
    step: 4 as const,
    label: 'Delivered',
    headline: 'Delivered to destination',
    detail: 'Package dropped off at your shipping address.',
  },
] as const;

type TrackingStep = 1 | 2 | 3 | 4;
type ActiveMarkerInfo = 'courier' | 'hub' | 'destination' | null;

interface GeocodeResult {
  location: LatLngPoint;
  formattedAddress: string;
  locality: string;
  administrativeArea: string;
  regionCode: string;
}

interface RouteMetrics {
  distanceMeters: number;
  durationMillis: number;
  distanceLabel: string;
  durationLabel: string;
  source: 'routes' | 'directions' | 'geodesic';
}

interface LiveCourierTelemetry {
  position: LatLngPoint;
  heading: number;
  progressPct: number;
  remainingDistanceLabel: string;
  remainingDurationLabel: string;
  remainingSeconds: number;
  etaClockTime: string;
  speedKmh: number;
  secondsSincePing: number;
}

function estimateFallbackArrivalSeconds(
  orderNumber: string,
  step: TrackingStep,
  deliverySpeed?: 'standard' | 'priority'
): number {
  let hash = 0;
  for (let i = 0; i < orderNumber.length; i += 1) {
    hash = (hash * 31 + orderNumber.charCodeAt(i)) >>> 0;
  }
  const jitterSecs = (hash % 300) + 15; // 15s – 5m15s deterministic variance
  const speedFactor = deliverySpeed === 'priority' ? 0.78 : 1;
  const baseMinutes = step === 1 ? 34 : step === 2 ? 20 : step === 3 ? 8 : 0;
  if (baseMinutes === 0) return 0;
  return Math.max(60, Math.round((baseMinutes * 60 + jitterSecs) * speedFactor));
}

function formatCountdownClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

const GATE_ENTRY_PRESETS = [
  { label: '#1234', value: 'Gate code #1234', kind: 'code' as const },
  { label: '*4821', value: 'Intercom *4821', kind: 'code' as const },
  { label: 'Dial 001', value: 'Intercom: Dial 001', kind: 'code' as const },
  { label: 'Call on arrival', value: 'Call on arrival', kind: 'call' as const },
  { label: 'Buzz concierge', value: 'Buzz concierge for entry', kind: 'code' as const },
] as const;

const QUICK_DELIVERY_NOTES = [
  'Leave at front door',
  'Leave with reception',
  "Don't ring bell",
] as const;

interface OrderTrackingPanelProps {
  orders: OrderRecord[];
  formatPrice: (usdAmount: number) => string;
  focusedOrderNumber?: string | null;
  isVisible?: boolean;
  defaultPhone?: string;
  onUpdateDeliveryNotes?: (
    orderNumber: string,
    notes: string,
    phone?: string,
    photoConfirmationRequested?: boolean,
    deliveryPhotoDataUrl?: string,
    ringDoorbellOnArrival?: boolean
  ) => Promise<void> | void;
}

const MAX_DOOR_PHOTO_FILE_BYTES = 10 * 1024 * 1024;
const MAX_DOOR_PHOTO_DATA_URL_LEN = 235_000;

async function compressDoorPhotoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a JPG, PNG, or WebP photo.');
  }
  if (file.size > MAX_DOOR_PHOTO_FILE_BYTES) {
    throw new Error('Image must be 10 MB or smaller.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected photo.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected photo.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
    el.src = rawDataUrl;
  });

  const maxDim = 640;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const targetW = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale));
  const targetH = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Image processing is unavailable in this browser.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  let compressed = canvas.toDataURL('image/jpeg', 0.78);
  if (compressed.length > MAX_DOOR_PHOTO_DATA_URL_LEN) {
    compressed = canvas.toDataURL('image/jpeg', 0.6);
  }
  if (compressed.length > MAX_DOOR_PHOTO_DATA_URL_LEN) {
    const smaller = document.createElement('canvas');
    smaller.width = Math.max(1, Math.round(targetW * 0.7));
    smaller.height = Math.max(1, Math.round(targetH * 0.7));
    const sCtx = smaller.getContext('2d');
    if (sCtx) {
      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, smaller.width, smaller.height);
      sCtx.drawImage(img, 0, 0, smaller.width, smaller.height);
      compressed = smaller.toDataURL('image/jpeg', 0.56);
    }
  }
  if (compressed.length > MAX_DOOR_PHOTO_DATA_URL_LEN) {
    throw new Error('Photo is still too large after compression. Try a simpler image.');
  }
  return compressed;
}

function toLatLngPoint(raw: unknown): LatLngPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as {
    lat?: number | (() => number);
    lng?: number | (() => number);
  };
  const lat =
    typeof candidate.lat === 'function' ? candidate.lat() : candidate.lat;
  const lng =
    typeof candidate.lng === 'function' ? candidate.lng() : candidate.lng;
  if (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng)
  ) {
    return { lat, lng };
  }
  return null;
}

function notifyQuotaIfDetected(text: string): boolean {
  if (/OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED|QuotaExceeded|429/i.test(text)) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    return true;
  }
  return false;
}

async function fetchGeocodeAddress(
  address: string,
  signal: AbortSignal
): Promise<{ data: GeocodeResult | null; quotaExceeded?: boolean }> {
  const res = await fetch(
    `/api/maps/geocode?address=${encodeURIComponent(address)}`,
    { signal }
  );

  if (res.status === 429) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    return { data: null, quotaExceeded: true };
  }

  const json = (await res.json().catch(() => null)) as
    | (GeocodeResult & { error?: string; quotaExceeded?: boolean })
    | null;

  if (json?.quotaExceeded) {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    return { data: null, quotaExceeded: true };
  }

  if (!res.ok || !json?.location) {
    return { data: null };
  }

  return { data: json };
}

function pickDefaultOrderNumber(orders: OrderRecord[]): string {
  const active = orders.find(
    (o) => o.orderState !== 'cancelled' && o.statusStep < 4
  );
  return active?.orderNumber ?? orders[0]?.orderNumber ?? '';
}

interface MapsGoogleNamespace {
  LatLngBounds?: new () => { extend: (pt: LatLngPoint) => void };
  Polyline?: new (opts: Record<string, unknown>) => {
    setMap: (m: unknown) => void;
    setPath: (path: LatLngPoint[]) => void;
    setOptions: (opts: Record<string, unknown>) => void;
  };
  DirectionsService?: new () => {
    route: (
      req: Record<string, unknown>
    ) => Promise<{
      routes?: Array<{
        overview_path?: unknown[];
        bounds?: unknown;
        legs?: Array<{
          distance?: { value?: number };
          duration?: { value?: number };
        }>;
      }>;
    }>;
  };
  Geocoder?: new () => {
    geocode: (req: { address: string }) => Promise<{
      results?: Array<{
        formatted_address?: string;
        geometry?: { location?: unknown };
        address_components?: Array<{
          long_name?: string;
          short_name?: string;
          types?: string[];
        }>;
      }>;
    }>;
  };
}

function getGoogleMapsNs(): MapsGoogleNamespace | undefined {
  return (
    window as Window & {
      google?: { maps?: MapsGoogleNamespace };
    }
  ).google?.maps;
}

interface ClientGeocodeFallbackProps {
  address: string;
  orderNumber: string;
  onResolved: (dest: GeocodeResult, origin: GeocodeResult) => void;
  onFailed: (reason: string) => void;
}

/**
 * Fallback geocoder inside APIProvider when server-side Geocoding proxy cannot
 * resolve an address (e.g. referrer-restricted browser VITE_GOOGLE_MAPS_API_KEY).
 */
function ClientGeocodeFallback({
  address,
  orderNumber,
  onResolved,
  onFailed,
}: ClientGeocodeFallbackProps) {
  const geocodingLib = useMapsLibrary('geocoding');

  useEffect(() => {
    if (!geocodingLib || !address.trim()) return;
    let cancelled = false;

    const run = async () => {
      try {
        const GeocoderCtor =
          (geocodingLib as unknown as { Geocoder?: MapsGoogleNamespace['Geocoder'] })
            .Geocoder ?? getGoogleMapsNs()?.Geocoder;
        if (!GeocoderCtor) {
          if (!cancelled) onFailed('Google Maps Geocoder is unavailable.');
          return;
        }
        const geocoder = new GeocoderCtor();
        const resp = await geocoder.geocode({ address });
        if (cancelled) return;
        const first = resp?.results?.[0];
        const loc = toLatLngPoint(first?.geometry?.location);
        if (!loc) {
          onFailed('Unable to pin this shipping address on Google Maps.');
          return;
        }
        const comps = first?.address_components ?? [];
        const pick = (type: string, short = false) => {
          const found = comps.find((c) => c.types?.includes(type));
          return (short ? found?.short_name : found?.long_name) || '';
        };
        const dest: GeocodeResult = {
          location: loc,
          formattedAddress: first?.formatted_address || address,
          locality: pick('locality') || pick('sublocality'),
          administrativeArea: pick('administrative_area_level_1'),
          regionCode: pick('country', true),
        };
        const hubLoc = buildNearbyHubFallback(loc, orderNumber);
        const origin: GeocodeResult = {
          location: hubLoc,
          formattedAddress: dest.locality
            ? `Waterholic ${dest.locality} Dispatch Hub`
            : 'Waterholic Regional Fulfillment Hub',
          locality: dest.locality,
          administrativeArea: dest.administrativeArea,
          regionCode: dest.regionCode,
        };
        onResolved(dest, origin);
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err ?? '');
        if (notifyQuotaIfDetected(msg)) {
          onFailed('Live map tracking is paused due to Maps quota limits.');
        } else {
          onFailed('Unable to pin this shipping address on Google Maps.');
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [geocodingLib, address, orderNumber, onResolved, onFailed]);

  return null;
}

interface OrderRouteLayerProps {
  orderNumber: string;
  origin: LatLngPoint;
  destination: LatLngPoint;
  statusStep: TrackingStep;
  originLabel: string;
  destinationLabel: string;
  courierProfile: CourierProfile;
  deliveryNotes?: string;
  deliveryPhone?: string;
  photoConfirmationRequested?: boolean;
  ringDoorbellOnArrival?: boolean;
  deliveryPhotoDataUrl?: string;
  isLiveActive: boolean;
  isLivePaused: boolean;
  followCourier: boolean;
  fitTrigger: number;
  onRouteMetrics: (metrics: RouteMetrics | null) => void;
  onTelemetryUpdate: (telemetry: LiveCourierTelemetry | null) => void;
  onRoutePathChange?: (path: LatLngPoint[]) => void;
}

function OrderRouteLayer({
  orderNumber,
  origin,
  destination,
  statusStep,
  originLabel,
  destinationLabel,
  courierProfile,
  deliveryNotes,
  deliveryPhone,
  photoConfirmationRequested,
  ringDoorbellOnArrival,
  deliveryPhotoDataUrl,
  isLiveActive,
  isLivePaused,
  followCourier,
  fitTrigger,
  onRouteMetrics,
  onTelemetryUpdate,
  onRoutePathChange,
}: OrderRouteLayerProps) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const [routePath, setRoutePath] = useState<LatLngPoint[]>(() =>
    buildGeodesicCurvePath(origin, destination)
  );
  const [routeDurationMs, setRouteDurationMs] = useState<number>(22 * 60_000);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [secondsSincePing, setSecondsSincePing] = useState<number>(0);
  const [selectedMarker, setSelectedMarker] = useState<ActiveMarkerInfo>(null);

  const completedLineRef = useRef<{
    setMap: (m: unknown) => void;
    setPath: (path: LatLngPoint[]) => void;
  } | null>(null);
  const remainingLineRef = useRef<{
    setMap: (m: unknown) => void;
    setPath: (path: LatLngPoint[]) => void;
    setOptions: (opts: Record<string, unknown>) => void;
  } | null>(null);

  // Reset elapsed timer & info window when switching orders or stage
  useEffect(() => {
    setElapsedSeconds(0);
    setSecondsSincePing(0);
    setSelectedMarker(null);
  }, [orderNumber, statusStep]);

  // Share computed route polyline with the drop-off mini-map
  useEffect(() => {
    onRoutePathChange?.(routePath);
  }, [routePath, onRoutePathChange]);

  // Real-time courier GPS tick loop (1s cadence for active orders)
  useEffect(() => {
    if (!isLiveActive || isLivePaused) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
      setSecondsSincePing(0);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLiveActive, isLivePaused]);

  // Track age of last GPS ping when paused
  useEffect(() => {
    if (!isLiveActive || !isLivePaused) return;
    const timer = window.setInterval(() => {
      setSecondsSincePing((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isLiveActive, isLivePaused]);

  // Fit bounds helper
  const fitFullRoute = useCallback(
    (points: LatLngPoint[]) => {
      if (!map) return;
      const mapsNs = getGoogleMapsNs();
      if (!mapsNs?.LatLngBounds) return;
      const bounds = new mapsNs.LatLngBounds();
      points.forEach((pt) => bounds.extend(pt));
      (map as unknown as { fitBounds: (b: unknown, pad?: number) => void }).fitBounds(
        bounds,
        44
      );
    },
    [map]
  );

  // Compute driving route (Routes API -> DirectionsService -> Geodesic Curve)
  useEffect(() => {
    if (!map) return;
    let cancelled = false;

    const applyFallbackCurve = () => {
      const curve = buildGeodesicCurvePath(origin, destination, 40);
      const sampled = samplePathAtFraction(curve, 1);
      const distMeters = sampled?.totalDistanceMeters ?? haversineKm(origin, destination) * 1000;
      const estDurationMs = Math.max(8 * 60_000, Math.round((distMeters / 1000 / 28) * 3_600_000));
      setRoutePath(curve);
      setRouteDurationMs(estDurationMs);
      onRouteMetrics({
        distanceMeters: distMeters,
        durationMillis: estDurationMs,
        distanceLabel: formatDistanceLabel(distMeters),
        durationLabel: formatDurationLabel(estDurationMs),
        source: 'geodesic',
      });
      fitFullRoute([origin, destination]);
    };

    const computeDeliveryRoute = async () => {
      // Tier 1: Google Maps Routes API (new)
      try {
        const RouteClass = (
          routesLib as unknown as {
            Route?: {
              computeRoutes: (req: Record<string, unknown>) => Promise<{
                routes?: Array<{
                  path?: unknown[];
                  distanceMeters?: number;
                  durationMillis?: number;
                  viewport?: unknown;
                }>;
              }>;
            };
          } | null
        )?.Route;

        if (RouteClass?.computeRoutes) {
          const response = await RouteClass.computeRoutes({
            origin,
            destination,
            travelMode: 'DRIVING',
            fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
          });
          if (cancelled) return;
          const primaryRoute = response?.routes?.[0];
          const parsedPath = (primaryRoute?.path ?? [])
            .map(toLatLngPoint)
            .filter((pt): pt is LatLngPoint => pt !== null);

          if (primaryRoute && parsedPath.length >= 2) {
            const distMeters =
              typeof primaryRoute.distanceMeters === 'number'
                ? primaryRoute.distanceMeters
                : haversineKm(origin, destination) * 1000;
            const durMs =
              typeof primaryRoute.durationMillis === 'number'
                ? primaryRoute.durationMillis
                : Math.max(8 * 60_000, Math.round((distMeters / 1000 / 32) * 3_600_000));

            setRoutePath(parsedPath);
            setRouteDurationMs(durMs);
            onRouteMetrics({
              distanceMeters: distMeters,
              durationMillis: durMs,
              distanceLabel: formatDistanceLabel(distMeters),
              durationLabel: formatDurationLabel(durMs),
              source: 'routes',
            });

            if (primaryRoute.viewport) {
              (map as unknown as { fitBounds: (b: unknown, pad?: number) => void }).fitBounds(
                primaryRoute.viewport,
                44
              );
            } else {
              fitFullRoute(parsedPath);
            }
            return;
          }
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err ?? '');
        notifyQuotaIfDetected(msg);
      }

      // Tier 2: Google Maps DirectionsService fallback
      try {
        const DirectionsCtor =
          (routesLib as unknown as { DirectionsService?: MapsGoogleNamespace['DirectionsService'] } | null)
            ?.DirectionsService ?? getGoogleMapsNs()?.DirectionsService;

        if (DirectionsCtor) {
          const directionsService = new DirectionsCtor();
          const dirResp = await directionsService.route({
            origin,
            destination,
            travelMode: 'DRIVING',
          });
          if (cancelled) return;
          const firstRoute = dirResp?.routes?.[0];
          const parsedPath = (firstRoute?.overview_path ?? [])
            .map(toLatLngPoint)
            .filter((pt): pt is LatLngPoint => pt !== null);
          if (firstRoute && parsedPath.length >= 2) {
            const leg = firstRoute.legs?.[0];
            const distMeters =
              leg?.distance?.value ?? haversineKm(origin, destination) * 1000;
            const durMs =
              typeof leg?.duration?.value === 'number'
                ? leg.duration.value * 1000
                : Math.max(8 * 60_000, Math.round((distMeters / 1000 / 32) * 3_600_000));

            setRoutePath(parsedPath);
            setRouteDurationMs(durMs);
            onRouteMetrics({
              distanceMeters: distMeters,
              durationMillis: durMs,
              distanceLabel: formatDistanceLabel(distMeters),
              durationLabel: formatDurationLabel(durMs),
              source: 'directions',
            });

            if (firstRoute.bounds) {
              (map as unknown as { fitBounds: (b: unknown, pad?: number) => void }).fitBounds(
                firstRoute.bounds,
                44
              );
            } else {
              fitFullRoute(parsedPath);
            }
            return;
          }
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err ?? '');
        notifyQuotaIfDetected(msg);
      }

      // Tier 3: Smooth geodesic route fallback
      if (!cancelled) {
        applyFallbackCurve();
      }
    };

    void computeDeliveryRoute();

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, origin, destination, onRouteMetrics, fitFullRoute]);

  // Sample real-time courier position, heading, completed & remaining path
  const sampled = useMemo(() => {
    const progress = computeLiveCourierProgress(
      orderNumber,
      statusStep,
      elapsedSeconds
    );
    const sample = samplePathAtFraction(routePath, progress);
    return { progress, sample };
  }, [orderNumber, statusStep, elapsedSeconds, routePath]);

  // Draw & live-update dual-tone Google Maps Polylines (completed solid cyan + remaining dashed slate)
  useEffect(() => {
    if (!map) return;
    const mapsNs = getGoogleMapsNs();
    if (!mapsNs?.Polyline) return;

    if (!completedLineRef.current) {
      completedLineRef.current = new mapsNs.Polyline({
        map,
        strokeColor: statusStep === 4 ? '#059669' : '#0284C7',
        strokeOpacity: 0.95,
        strokeWeight: 4.5,
        zIndex: 2,
      });
    }

    if (!remainingLineRef.current) {
      remainingLineRef.current = new mapsNs.Polyline({
        map,
        strokeColor: '#64748B',
        strokeOpacity: 0,
        strokeWeight: 3.5,
        zIndex: 1,
        icons: [
          {
            icon: {
              path: 'M 0,-1 0,1',
              strokeOpacity: 0.72,
              strokeColor: '#475569',
              scale: 3,
            },
            offset: '0',
            repeat: '12px',
          },
        ],
      });
    }

    return () => {
      completedLineRef.current?.setMap(null);
      completedLineRef.current = null;
      remainingLineRef.current?.setMap(null);
      remainingLineRef.current = null;
    };
  }, [map, statusStep]);

  useEffect(() => {
    if (!sampled.sample) return;
    completedLineRef.current?.setPath(sampled.sample.completedPath);
    remainingLineRef.current?.setPath(
      statusStep === 4 ? [] : sampled.sample.remainingPath
    );
  }, [sampled.sample, statusStep]);

  // Smooth marching-dash animation along remaining live courier route polyline
  useEffect(() => {
    if (!isLiveActive || isLivePaused || statusStep === 4) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    let dashOffset = 0;
    const timer = window.setInterval(() => {
      if (!remainingLineRef.current) return;
      dashOffset = (dashOffset + 2) % 24;
      remainingLineRef.current.setOptions({
        icons: [
          {
            icon: {
              path: 'M 0,-1 0,1',
              strokeOpacity: 0.78,
              strokeColor: '#0284C7',
              scale: 3,
            },
            offset: `${dashOffset}px`,
            repeat: '12px',
          },
        ],
      });
    }, 120);
    return () => window.clearInterval(timer);
  }, [isLiveActive, isLivePaused, statusStep]);

  // Fit bounds when user clicks "Fit Route"
  useEffect(() => {
    if (fitTrigger === 0) return;
    const pts = sampled.sample
      ? [origin, sampled.sample.position, destination]
      : [origin, destination];
    fitFullRoute(pts);
  }, [fitTrigger, fitFullRoute, origin, destination, sampled.sample]);

  // Smoothly pan camera to follow live courier when Follow mode is enabled
  useEffect(() => {
    if (!map || !followCourier || !sampled.sample || !isLiveActive) return;
    map.panTo(sampled.sample.position);
    const currentZoom = map.getZoom?.() ?? 12;
    if (currentZoom < 13) {
      map.setZoom(13);
    }
  }, [map, followCourier, sampled.sample, isLiveActive]);

  // Publish live telemetry up to parent card
  useEffect(() => {
    if (!sampled.sample || !isLiveActive) {
      onTelemetryUpdate(null);
      return;
    }

    const remainingFraction = Math.max(0.02, 1 - sampled.progress);
    const remainingMs = Math.max(60_000, Math.round(routeDurationMs * remainingFraction));
    const remainingSeconds = Math.max(15, Math.round(remainingMs / 1000));
    const remainingMins = Math.max(1, Math.ceil(remainingSeconds / 60));
    const speedKmh = computeLiveSpeedKmh(statusStep, elapsedSeconds);

    onTelemetryUpdate({
      position: sampled.sample.position,
      heading: sampled.sample.heading,
      progressPct: Math.min(99, Math.max(1, Math.round(sampled.progress * 100))),
      remainingDistanceLabel: formatDistanceLabel(
        sampled.sample.remainingDistanceMeters
      ),
      remainingDurationLabel: formatDurationLabel(remainingMs),
      remainingSeconds,
      etaClockTime: formatEtaArrivalTime(remainingMins),
      speedKmh,
      secondsSincePing,
    });
  }, [
    sampled,
    isLiveActive,
    routeDurationMs,
    statusStep,
    elapsedSeconds,
    secondsSincePing,
    onTelemetryUpdate,
  ]);

  const courierPosition = sampled.sample?.position ?? origin;
  const courierHeading = sampled.sample?.heading ?? 0;

  return (
    <>
      {/* Regional Dispatch Hub Marker */}
      <AdvancedMarker
        position={origin}
        title={`Dispatch Hub: ${originLabel}`}
        onClick={() => setSelectedMarker((prev) => (prev === 'hub' ? null : 'hub'))}
      >
        <Pin
          background="#1E293B"
          borderColor="#FFFFFF"
          glyphColor="#FFFFFF"
          scale={0.85}
        />
      </AdvancedMarker>

      {/* Delivery Destination Marker */}
      <AdvancedMarker
        position={destination}
        title={`Delivery Destination: ${destinationLabel}`}
        onClick={() =>
          setSelectedMarker((prev) => (prev === 'destination' ? null : 'destination'))
        }
      >
        <Pin
          background={statusStep === 4 ? '#059669' : '#0F172A'}
          borderColor="#FFFFFF"
          glyphColor="#FFFFFF"
          scale={0.95}
        />
      </AdvancedMarker>

      {/* Real-Time Animated Courier Marker (Active Orders) */}
      {isLiveActive && (
        <AdvancedMarker
          position={courierPosition}
          zIndex={10}
          title={`${courierProfile.name} · ${courierProfile.vehicleType}`}
          onClick={() =>
            setSelectedMarker((prev) => (prev === 'courier' ? null : 'courier'))
          }
        >
          <div
            className={`courier-live-marker${isLivePaused ? ' is-paused' : ' is-active'}`}
            role="button"
            aria-label={`Live courier ${courierProfile.name}`}
          >
            {!isLivePaused && (
              <>
                <span className="courier-live-pulse" aria-hidden="true" />
                <span
                  className="courier-live-pulse is-secondary"
                  aria-hidden="true"
                />
              </>
            )}
            <span
              className="courier-live-heading-ring"
              style={{ transform: `rotate(${Math.round(courierHeading)}deg)` }}
              aria-hidden="true"
            >
              <span className="courier-live-heading-tip" />
            </span>
            <span className="courier-live-badge">
              <Truck size={14} aria-hidden="true" />
            </span>
          </div>
        </AdvancedMarker>
      )}

      {/* Interactive Google Maps InfoWindows */}
      {selectedMarker === 'courier' && isLiveActive && (
        <InfoWindow
          position={courierPosition}
          pixelOffset={[0, -24]}
          onCloseClick={() => setSelectedMarker(null)}
        >
          <div className="order-map-infowindow">
            <strong>{courierProfile.name}</strong>
            <span>
              {courierProfile.vehicleType} · {courierProfile.vehiclePlate}
            </span>
            <span className="tabular-nums">
              GPS: {formatCoordinates(courierPosition)}
            </span>
            {deliveryNotes?.trim() && (
              <span className="order-map-infowindow-note">
                Drop-off note: “{deliveryNotes.trim()}”
              </span>
            )}
            {deliveryPhone?.trim() && (
              <span className="order-map-infowindow-note tabular-nums">
                Call on arrival: {deliveryPhone.trim()}
              </span>
            )}
            {photoConfirmationRequested && (
              <span className="order-map-infowindow-note">
                Photo confirmation drop-off requested
              </span>
            )}
            {ringDoorbellOnArrival && (
              <span className="order-map-infowindow-note">
                Ring doorbell upon arrival
              </span>
            )}
            {deliveryPhotoDataUrl && (
              <div className="order-map-infowindow-photo">
                <img
                  src={deliveryPhotoDataUrl}
                  alt="Attached front door or gate reference"
                />
                <span>Door / gate photo attached</span>
              </div>
            )}
          </div>
        </InfoWindow>
      )}

      {selectedMarker === 'hub' && (
        <InfoWindow
          position={origin}
          pixelOffset={[0, -28]}
          onCloseClick={() => setSelectedMarker(null)}
        >
          <div className="order-map-infowindow">
            <strong>Regional Dispatch Hub</strong>
            <span>{originLabel}</span>
          </div>
        </InfoWindow>
      )}

      {selectedMarker === 'destination' && (
        <InfoWindow
          position={destination}
          pixelOffset={[0, -30]}
          onCloseClick={() => setSelectedMarker(null)}
        >
          <div className="order-map-infowindow">
            <strong>
              {statusStep === 4 ? 'Delivered Destination' : 'Delivery Address'}
            </strong>
            <span>{destinationLabel}</span>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

export function OrderTrackingPanel({
  orders,
  formatPrice,
  focusedOrderNumber,
  isVisible = true,
  defaultPhone,
  onUpdateDeliveryNotes,
}: OrderTrackingPanelProps) {
  const [selectedOrderNumber, setSelectedOrderNumber] = useState<string>(() =>
    focusedOrderNumber || pickDefaultOrderNumber(orders)
  );
  const [previewStep, setPreviewStep] = useState<TrackingStep | null>(null);

  const [mapsApiKey, setMapsApiKey] = useState<string>(
    () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || ''
  );
  const [mapsConfigLoaded, setMapsConfigLoaded] = useState<boolean>(
    () => Boolean((import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim())
  );

  const [destinationGeo, setDestinationGeo] = useState<GeocodeResult | null>(null);
  const [originGeo, setOriginGeo] = useState<GeocodeResult | null>(null);
  const [needsClientGeocode, setNeedsClientGeocode] = useState<boolean>(false);
  const [geoLoading, setGeoLoading] = useState<boolean>(false);
  const [geoUnavailableReason, setGeoUnavailableReason] = useState<string | null>(
    null
  );
  const [routeMetrics, setRouteMetrics] = useState<RouteMetrics | null>(null);
  const [liveRoutePath, setLiveRoutePath] = useState<LatLngPoint[]>([]);
  const [liveTelemetry, setLiveTelemetry] = useState<LiveCourierTelemetry | null>(
    null
  );
  const [followCourier, setFollowCourier] = useState<boolean>(false);
  const [isLivePaused, setIsLivePaused] = useState<boolean>(false);
  const [fitTrigger, setFitTrigger] = useState<number>(0);
  const [deliveryNotesDraft, setDeliveryNotesDraft] = useState<string>('');
  const [deliveryPhoneDraft, setDeliveryPhoneDraft] = useState<string>('');
  const [photoConfirmationDraft, setPhotoConfirmationDraft] =
    useState<boolean>(false);
  const [ringDoorbellDraft, setRingDoorbellDraft] = useState<boolean>(false);
  const [deliveryPhotoDraft, setDeliveryPhotoDraft] = useState<string>('');
  const [doorPhotoUploading, setDoorPhotoUploading] = useState<boolean>(false);
  const [doorPhotoError, setDoorPhotoError] = useState<string | null>(null);
  const [isDoorPhotoDragOver, setIsDoorPhotoDragOver] = useState<boolean>(false);
  const [isDoorPhotoExpanded, setIsDoorPhotoExpanded] = useState<boolean>(false);
  const doorPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [savingNotes, setSavingNotes] = useState<boolean>(false);
  const [notesJustSaved, setNotesJustSaved] = useState<boolean>(false);
  const notesSavedTimerRef = useRef<number | null>(null);
  const [cloudUpdatedStep, setCloudUpdatedStep] =
    useState<TrackingStep | null>(null);
  const prevCloudStepRef = useRef<{ orderNumber: string; step: TrackingStep } | null>(
    null
  );
  const [countdownSeconds, setCountdownSeconds] = useState<number>(0);
  const syncedRouteSignatureRef = useRef<string>('');

  // Sync external focusedOrderNumber when user clicks "Live Map" on a specific order card
  useEffect(() => {
    if (!focusedOrderNumber) return;
    if (orders.some((o) => o.orderNumber === focusedOrderNumber)) {
      setSelectedOrderNumber(focusedOrderNumber);
      setPreviewStep(null);
      setFollowCourier(false);
    }
  }, [focusedOrderNumber, orders]);

  // Keep a valid order selected when orders list updates
  useEffect(() => {
    if (orders.length === 0) return;
    const stillExists = orders.some(
      (o) => o.orderNumber === selectedOrderNumber
    );
    if (!stillExists) {
      setSelectedOrderNumber(pickDefaultOrderNumber(orders));
      setPreviewStep(null);
    }
  }, [orders, selectedOrderNumber]);

  const activeOrder = useMemo(() => {
    if (orders.length === 0) return null;
    return (
      orders.find((o) => o.orderNumber === selectedOrderNumber) ?? orders[0]
    );
  }, [orders, selectedOrderNumber]);

  const isCancelledOrder = activeOrder?.orderState === 'cancelled';

  // Detect live cloud status changes for the selected order and animate the timeline
  useEffect(() => {
    if (!activeOrder) return;
    const prev = prevCloudStepRef.current;
    if (
      prev &&
      prev.orderNumber === activeOrder.orderNumber &&
      prev.step !== activeOrder.statusStep
    ) {
      setPreviewStep(null);
      setCloudUpdatedStep(activeOrder.statusStep);
      prevCloudStepRef.current = {
        orderNumber: activeOrder.orderNumber,
        step: activeOrder.statusStep,
      };
      const timer = window.setTimeout(() => {
        setCloudUpdatedStep(null);
      }, 2400);
      return () => window.clearTimeout(timer);
    }
    prevCloudStepRef.current = {
      orderNumber: activeOrder.orderNumber,
      step: activeOrder.statusStep,
    };
    return undefined;
  }, [activeOrder?.orderNumber, activeOrder?.statusStep]);

  // Keep delivery notes, phone, photo confirmation & door photo synced with the selected order
  useEffect(() => {
    setDeliveryNotesDraft(activeOrder?.deliveryNotes ?? '');
    setDeliveryPhoneDraft(activeOrder?.deliveryPhone ?? '');
    setPhotoConfirmationDraft(Boolean(activeOrder?.photoConfirmationRequested));
    setRingDoorbellDraft(Boolean(activeOrder?.ringDoorbellOnArrival));
    setDeliveryPhotoDraft(activeOrder?.deliveryPhotoDataUrl ?? '');
    setDoorPhotoError(null);
    setIsDoorPhotoExpanded(false);
    setNotesJustSaved(false);
  }, [
    activeOrder?.orderNumber,
    activeOrder?.deliveryNotes,
    activeOrder?.deliveryPhone,
    activeOrder?.photoConfirmationRequested,
    activeOrder?.ringDoorbellOnArrival,
    activeOrder?.deliveryPhotoDataUrl,
  ]);

  useEffect(() => {
    return () => {
      if (notesSavedTimerRef.current !== null) {
        window.clearTimeout(notesSavedTimerRef.current);
      }
    };
  }, []);

  // Resolve Maps API key from server config if not injected into Vite env
  useEffect(() => {
    if (mapsApiKey) {
      setMapsConfigLoaded(true);
      return;
    }
    const controller = new AbortController();
    fetch('/api/maps/config', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { apiKey?: string } | null) => {
        if (data?.apiKey) {
          setMapsApiKey(data.apiKey.trim());
        }
      })
      .catch(() => {
        // Fallback handled gracefully in UI
      })
      .finally(() => {
        setMapsConfigLoaded(true);
      });

    return () => controller.abort();
  }, [mapsApiKey]);

  // Geocode active order shipping address and regional fulfillment dispatch hub
  useEffect(() => {
    if (!activeOrder || !mapsConfigLoaded || isCancelledOrder) return;
    if (!mapsApiKey) {
      setDestinationGeo(null);
      setOriginGeo(null);
      setNeedsClientGeocode(false);
      setRouteMetrics(null);
      setLiveTelemetry(null);
      setGeoUnavailableReason(
        'Configure VITE_GOOGLE_MAPS_API_KEY to enable live Google Maps courier tracking.'
      );
      return;
    }

    const address = activeOrder.address?.trim();
    if (!address) {
      setDestinationGeo(null);
      setOriginGeo(null);
      setNeedsClientGeocode(false);
      setRouteMetrics(null);
      setLiveTelemetry(null);
      setGeoUnavailableReason('No shipping address on file for map tracking.');
      return;
    }

    const controller = new AbortController();
    setGeoLoading(true);
    setGeoUnavailableReason(null);
    setNeedsClientGeocode(false);
    setRouteMetrics(null);
    setLiveTelemetry(null);

    const resolveLocations = async () => {
      try {
        const destResp = await fetchGeocodeAddress(address, controller.signal);
        if (controller.signal.aborted) return;

        if (destResp.quotaExceeded) {
          setDestinationGeo(null);
          setOriginGeo(null);
          setGeoUnavailableReason(
            'Live map tracking is paused due to Google Maps quota limits.'
          );
          return;
        }

        if (!destResp.data) {
          // Trigger browser-side Google Maps Geocoder fallback using VITE_GOOGLE_MAPS_API_KEY
          setDestinationGeo(null);
          setOriginGeo(null);
          setNeedsClientGeocode(true);
          return;
        }

        const dest = destResp.data;
        setDestinationGeo(dest);

        // Resolve a real regional dispatch hub in the same metro/state
        const hubQueries: string[] = [];
        if (dest.locality && dest.administrativeArea) {
          hubQueries.push(
            `Downtown ${dest.locality}, ${dest.administrativeArea}`
          );
          hubQueries.push(`${dest.administrativeArea} International Airport`);
          hubQueries.push(`${dest.administrativeArea}`);
        } else if (dest.administrativeArea) {
          hubQueries.push(`${dest.administrativeArea}`);
        }

        let resolvedOrigin: GeocodeResult | null = null;
        for (const query of hubQueries) {
          const hubResp = await fetchGeocodeAddress(query, controller.signal);
          if (controller.signal.aborted) return;
          if (hubResp.quotaExceeded) break;
          if (
            hubResp.data &&
            haversineKm(hubResp.data.location, dest.location) >= 1.2
          ) {
            resolvedOrigin = hubResp.data;
            break;
          }
        }

        if (!controller.signal.aborted) {
          if (resolvedOrigin) {
            setOriginGeo(resolvedOrigin);
          } else {
            // Ensure active orders always have a realistic regional dispatch hub nearby
            setOriginGeo({
              location: buildNearbyHubFallback(
                dest.location,
                activeOrder.orderNumber
              ),
              formattedAddress: dest.locality
                ? `Waterholic ${dest.locality} Dispatch Hub`
                : 'Waterholic Regional Fulfillment Hub',
              locality: dest.locality,
              administrativeArea: dest.administrativeArea,
              regionCode: dest.regionCode,
            });
          }
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        setDestinationGeo(null);
        setOriginGeo(null);
        setNeedsClientGeocode(true);
      } finally {
        if (!controller.signal.aborted) {
          setGeoLoading(false);
        }
      }
    };

    void resolveLocations();
    return () => controller.abort();
  }, [activeOrder, mapsApiKey, mapsConfigLoaded, isCancelledOrder]);

  const handleClientGeocodeResolved = useCallback(
    (dest: GeocodeResult, origin: GeocodeResult) => {
      setDestinationGeo(dest);
      setOriginGeo(origin);
      setNeedsClientGeocode(false);
      setGeoUnavailableReason(null);
    },
    []
  );

  const handleClientGeocodeFailed = useCallback((reason: string) => {
    setNeedsClientGeocode(false);
    setGeoUnavailableReason(reason);
  }, []);

  const courierProfile = useMemo(
    () =>
      getCourierProfile(
        activeOrder?.orderNumber ?? 'WH-0001',
        activeOrder?.deliverySpeed
      ),
    [activeOrder?.orderNumber, activeOrder?.deliverySpeed]
  );

  const activeOrderCount = useMemo(
    () => orders.filter((o) => o.orderState !== 'cancelled' && o.statusStep < 4).length,
    [orders]
  );

  const resolvedOriginPoint = useMemo<LatLngPoint | null>(() => {
    if (originGeo?.location) return originGeo.location;
    if (destinationGeo?.location && activeOrder) {
      return buildNearbyHubFallback(
        destinationGeo.location,
        activeOrder.orderNumber
      );
    }
    return null;
  }, [originGeo, destinationGeo, activeOrder]);

  const activeStepForTimer: TrackingStep =
    previewStep ?? activeOrder?.statusStep ?? 1;
  const isTimerOrderActive =
    Boolean(activeOrder) &&
    activeOrder?.orderState !== 'cancelled' &&
    activeStepForTimer < 4;

  // Reset countdown baseline when switching orders or tracking stages
  useEffect(() => {
    if (!activeOrder || !isTimerOrderActive) {
      setCountdownSeconds(0);
      syncedRouteSignatureRef.current = '';
      return;
    }
    const baseline = estimateFallbackArrivalSeconds(
      activeOrder.orderNumber,
      activeStepForTimer,
      activeOrder.deliverySpeed
    );
    setCountdownSeconds(baseline);
    syncedRouteSignatureRef.current = '';
  }, [
    activeOrder?.orderNumber,
    activeOrder?.deliverySpeed,
    activeStepForTimer,
    isTimerOrderActive,
  ]);

  // Lock countdown onto live Google Maps route duration once telemetry resolves
  useEffect(() => {
    if (!activeOrder || !isTimerOrderActive || !liveTelemetry) return;
    const signature = `${activeOrder.orderNumber}:${activeStepForTimer}:${routeMetrics?.durationMillis ?? 'fallback'}`;
    if (syncedRouteSignatureRef.current !== signature) {
      syncedRouteSignatureRef.current = signature;
      setCountdownSeconds(liveTelemetry.remainingSeconds);
    }
  }, [
    activeOrder,
    activeStepForTimer,
    isTimerOrderActive,
    liveTelemetry,
    routeMetrics?.durationMillis,
  ]);

  // 1-second live arrival countdown ticker
  useEffect(() => {
    if (!isTimerOrderActive || isLivePaused) return;
    const timer = window.setInterval(() => {
      setCountdownSeconds((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isTimerOrderActive, isLivePaused]);

  if (!activeOrder) return null;

  const effectiveStep: TrackingStep = previewStep ?? activeOrder.statusStep;
  const activeStage =
    ORDER_TRACKING_STAGES.find((s) => s.step === effectiveStep) ??
    ORDER_TRACKING_STAGES[0];
  const progressPct =
    ((effectiveStep - 1) / (ORDER_TRACKING_STAGES.length - 1)) * 100;
  const isLatestOrder = activeOrder.orderNumber === orders[0]?.orderNumber;
  const isLiveCourierActive = !isCancelledOrder && effectiveStep < 4;
  const countdownMinutesLeft =
    countdownSeconds > 0 ? Math.ceil(countdownSeconds / 60) : 0;
  const countdownClockText = formatCountdownClock(countdownSeconds);
  const countdownEtaClock =
    countdownSeconds > 0
      ? formatEtaArrivalTime(Math.max(1, Math.ceil(countdownSeconds / 60)))
      : 'Now';
  const countdownBarPct = liveTelemetry
    ? liveTelemetry.progressPct
    : Math.min(96, Math.max(14, Math.round(progressPct + 22)));

  const renderStageIcon = (step: TrackingStep, done: boolean, active: boolean) => {
    if (done && !active) return <Check size={13} aria-hidden="true" />;
    switch (step) {
      case 1:
        return <Clock size={13} aria-hidden="true" />;
      case 2:
        return <Package size={13} aria-hidden="true" />;
      case 3:
        return <Truck size={13} aria-hidden="true" />;
      case 4:
        return <PackageCheck size={13} aria-hidden="true" />;
    }
  };

  const savedDeliveryNotes = (activeOrder.deliveryNotes ?? '').trim();
  const savedDeliveryPhone = (activeOrder.deliveryPhone ?? '').trim();
  const savedPhotoConfirmation = Boolean(activeOrder.photoConfirmationRequested);
  const savedRingDoorbell = Boolean(activeOrder.ringDoorbellOnArrival);
  const savedDeliveryPhoto = (activeOrder.deliveryPhotoDataUrl ?? '').trim();
  const normalizedDraftNotes = deliveryNotesDraft.trim();
  const normalizedDraftPhone = deliveryPhoneDraft.trim();
  const normalizedDraftDoorPhoto = deliveryPhotoDraft.trim();
  const hasSavedDeliveryDetails = Boolean(
    savedDeliveryNotes ||
      savedDeliveryPhone ||
      savedPhotoConfirmation ||
      savedRingDoorbell ||
      savedDeliveryPhoto
  );
  const isDeliveryNotesDirty =
    normalizedDraftNotes !== savedDeliveryNotes ||
    normalizedDraftPhone !== savedDeliveryPhone ||
    photoConfirmationDraft !== savedPhotoConfirmation ||
    ringDoorbellDraft !== savedRingDoorbell ||
    normalizedDraftDoorPhoto !== savedDeliveryPhoto;
  const canEditDeliveryNotes =
    !isCancelledOrder && activeOrder.statusStep < 4 && Boolean(onUpdateDeliveryNotes);
  const fallbackProfilePhone = (defaultPhone ?? '').trim();

  const handleDoorPhotoFile = async (file: File | null | undefined) => {
    if (!file) return;
    setDoorPhotoError(null);
    setDoorPhotoUploading(true);
    try {
      const compressedDataUrl = await compressDoorPhotoFile(file);
      setDeliveryPhotoDraft(compressedDataUrl);
      setIsDoorPhotoExpanded(false);
    } catch (err) {
      setDoorPhotoError(
        err instanceof Error ? err.message : 'Unable to attach that photo.'
      );
    } finally {
      setDoorPhotoUploading(false);
      if (doorPhotoInputRef.current) {
        doorPhotoInputRef.current.value = '';
      }
    }
  };

  const handleSaveDeliveryNotes = async (
    nextNotes: string,
    nextPhone: string,
    nextPhotoConfirmation: boolean,
    nextDoorPhoto: string,
    nextRingDoorbell: boolean
  ) => {
    if (!onUpdateDeliveryNotes || savingNotes) return;
    setSavingNotes(true);
    try {
      await onUpdateDeliveryNotes(
        activeOrder.orderNumber,
        nextNotes,
        nextPhone,
        nextPhotoConfirmation,
        nextDoorPhoto,
        nextRingDoorbell
      );
      setDeliveryNotesDraft(nextNotes.trim().slice(0, 240));
      setDeliveryPhoneDraft(nextPhone.trim().slice(0, 32));
      setPhotoConfirmationDraft(nextPhotoConfirmation);
      setRingDoorbellDraft(nextRingDoorbell);
      setDeliveryPhotoDraft(nextDoorPhoto.trim());
      setDoorPhotoError(null);
      if (!nextDoorPhoto.trim()) {
        setIsDoorPhotoExpanded(false);
      }
      setNotesJustSaved(true);
      if (notesSavedTimerRef.current !== null) {
        window.clearTimeout(notesSavedTimerRef.current);
      }
      notesSavedTimerRef.current = window.setTimeout(() => {
        setNotesJustSaved(false);
        notesSavedTimerRef.current = null;
      }, 2800);
    } finally {
      setSavingNotes(false);
    }
  };

  const handleApplyQuickNote = (preset: string) => {
    setDeliveryNotesDraft((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return preset;
      const escaped = preset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existingPattern = new RegExp(`(?:\\.\\s*)?${escaped}(?:\\.\\s*)?`, 'i');
      if (existingPattern.test(trimmed)) {
        const removed = trimmed
          .replace(existingPattern, '. ')
          .replace(/^\.\s*|\.\s*$/g, '')
          .replace(/\.\s*\./g, '.')
          .trim();
        return removed;
      }
      const combined = `${trimmed}. ${preset}`;
      return combined.slice(0, 240);
    });
  };

  return (
    <section
      className="order-tracking-panel order-tracking-section"
      aria-label="Live order tracking"
      data-testid="order-tracking-panel"
    >
      <div className="order-tracking-head">
        <div>
          <span className="order-tracking-kicker">
            {isLiveCourierActive
              ? 'Live Courier GPS Tracking'
              : isLatestOrder
                ? 'Latest Order Tracking'
                : 'Order Tracking'}
          </span>
          <h3 className="order-tracking-title tabular-nums">
            Order #{activeOrder.orderNumber}
          </h3>
          <p className="order-tracking-sub">
            {activeOrder.date} ·{' '}
            {getPaymentMethodLabel(
              activeOrder.paymentMethod,
              activeOrder.paymentSummary
            )}{' '}
            ·{' '}
            <strong className="tabular-nums">
              {formatPrice(activeOrder.total)}
            </strong>
          </p>
        </div>

        <div className="order-tracking-status-col">
          {isCancelledOrder ? (
            <span className="order-tracking-status-tag is-cancelled">
              Cancelled
            </span>
          ) : (
            <span
              key={`status-tag-${activeOrder.orderNumber}-${effectiveStep}`}
              className={`order-tracking-status-tag is-step-${effectiveStep}${isLiveCourierActive && !isLivePaused ? ' is-live' : ''}${cloudUpdatedStep === effectiveStep ? ' is-cloud-pop' : ''}`}
            >
              {isLiveCourierActive && (
                <span
                  className={`order-live-dot${isLivePaused ? ' is-paused' : ''}`}
                  aria-hidden="true"
                />
              )}
              {activeStage.label}
            </span>
          )}
          {orders.length > 1 && (
            <select
              className="order-tracking-select"
              aria-label="Select order to track"
              value={activeOrder.orderNumber}
              onChange={(e) => {
                setSelectedOrderNumber(e.target.value);
                setPreviewStep(null);
                setFollowCourier(false);
              }}
            >
              {orders.map((order, idx) => {
                const isActive =
                  order.orderState !== 'cancelled' && order.statusStep < 4;
                const tag =
                  order.orderState === 'cancelled'
                    ? 'Cancelled'
                    : isActive
                      ? 'Live'
                      : 'Delivered';
                return (
                  <option key={order.orderNumber} value={order.orderNumber}>
                    {idx === 0
                      ? `Latest · #${order.orderNumber} (${tag})`
                      : `#${order.orderNumber} (${tag})`}
                  </option>
                );
              })}
            </select>
          )}
        </div>
      </div>

      {isCancelledOrder ? (
        <div className="order-tracking-cancelled-box">
          <XCircle size={16} aria-hidden="true" />
          <div>
            <strong>
              Shipment cancelled
              {activeOrder.cancelledAt ? ` · ${activeOrder.cancelledAt}` : ''}
            </strong>
            <span>
              {activeOrder.cancellationReason ||
                'Courier dispatch has been halted for this order.'}
              {activeOrderCount > 0
                ? ' Switch to an active order above to view live courier GPS.'
                : ''}
            </span>
          </div>
        </div>
      ) : (
        <>
          {/* Current Stage Summary Banner */}
          <div
            className={`order-tracking-headline-bar${isLiveCourierActive && !isLivePaused ? ' is-live' : ''}`}
          >
            <div
              key={`headline-${activeOrder.orderNumber}-${effectiveStep}`}
              className="order-tracking-headline-copy is-animated"
            >
              <strong>{activeStage.headline}</strong>
              <span>{activeStage.detail}</span>
            </div>
            {previewStep !== null && previewStep !== activeOrder.statusStep && (
              <button
                type="button"
                className="order-tracking-reset-btn"
                onClick={() => setPreviewStep(null)}
              >
                <RotateCcw size={12} aria-hidden="true" />
                Live status
              </button>
            )}
          </div>

          {/* Live Courier Arrival Countdown Timer */}
          {isLiveCourierActive && (
            <div
              className={`order-arrival-countdown-card${isLivePaused ? ' is-paused' : ' is-live'}${countdownSeconds <= 180 ? ' is-arriving-soon' : ''}`}
              role="timer"
              aria-live="off"
              aria-label={`Estimated courier arrival in ${countdownMinutesLeft > 0 ? `${countdownMinutesLeft} minutes` : 'moments'}`}
              data-testid="order-arrival-countdown"
            >
              <div className="order-arrival-countdown-top">
                <div className="order-arrival-countdown-left">
                  <span
                    className="order-arrival-countdown-icon"
                    aria-hidden="true"
                  >
                    <Timer size={15} />
                  </span>
                  <div className="order-arrival-countdown-copy">
                    <span className="order-arrival-countdown-kicker">
                      {isLivePaused
                        ? 'Arrival Countdown Paused'
                        : countdownSeconds === 0
                          ? 'Courier Arriving'
                          : 'Estimated Courier Arrival'}
                    </span>
                    <div className="order-arrival-countdown-sub tabular-nums">
                      <span>Est. drop-off {countdownEtaClock}</span>
                      <span>·</span>
                      <span>{courierProfile.name.split(' ')[0]} en route</span>
                    </div>
                  </div>
                </div>

                <div className="order-arrival-countdown-readout tabular-nums">
                  <strong
                    className="order-arrival-countdown-mins"
                    data-testid="order-arrival-countdown-mins"
                  >
                    {countdownMinutesLeft > 0
                      ? `${countdownMinutesLeft} min`
                      : 'Arriving'}
                  </strong>
                  <span
                    className="order-arrival-countdown-clock"
                    data-testid="order-arrival-countdown-clock"
                  >
                    {countdownSeconds > 0
                      ? `${countdownClockText} left`
                      : 'At your address'}
                  </span>
                </div>
              </div>

              <div
                className="order-arrival-countdown-track"
                aria-hidden="true"
              >
                <div
                  className="order-arrival-countdown-fill"
                  style={{ width: `${countdownBarPct}%` }}
                />
              </div>
            </div>
          )}

          {/* 4-Stage Visual Progress Timeline */}
          <div
            className="order-timeline"
            role="list"
            aria-label="Order progress timeline"
          >
            <div className="order-timeline-rail" aria-hidden="true">
              <div
                className={`order-timeline-rail-fill${isLiveCourierActive && !isLivePaused ? ' is-live' : ''}`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            {ORDER_TRACKING_STAGES.map((stage) => {
              const isDone = stage.step <= effectiveStep;
              const isCurrent = stage.step === effectiveStep;
              const isJustUpdated = cloudUpdatedStep === stage.step;
              return (
                <button
                  key={stage.step}
                  type="button"
                  role="listitem"
                  className={`order-timeline-node${isDone ? ' is-done' : ''}${isCurrent ? ' is-current' : ''}${isJustUpdated ? ' is-cloud-pop' : ''}`}
                  aria-current={isCurrent ? 'step' : undefined}
                  onClick={() => setPreviewStep(stage.step)}
                  title={`Inspect "${stage.label}" stage`}
                >
                  <span className="order-timeline-dot">
                    {renderStageIcon(stage.step, isDone, isCurrent)}
                  </span>
                  <span className="order-timeline-label">{stage.label}</span>
                </button>
              );
            })}
          </div>

          {/* Real-Time Google Maps Delivery Courier Visualization */}
          <div className="order-tracking-map-block">
            <div className="order-tracking-map-meta">
              <span className="order-tracking-map-heading">
                <Navigation size={13} aria-hidden="true" />
                {isLiveCourierActive
                  ? 'Real-Time Courier Map'
                  : 'Delivery Route Map'}
              </span>
              {liveTelemetry && isLiveCourierActive ? (
                <span
                  className={`order-tracking-route-stats is-live-eta tabular-nums${isLivePaused ? ' is-paused' : ''}`}
                >
                  <span className="order-eta-pulse-dot" aria-hidden="true" />
                  <span>
                    {liveTelemetry.remainingDistanceLabel} left · ETA{' '}
                    <strong>{liveTelemetry.etaClockTime}</strong>
                  </span>
                </span>
              ) : routeMetrics ? (
                <span className="order-tracking-route-stats tabular-nums">
                  {routeMetrics.distanceLabel}
                  {routeMetrics.distanceLabel && routeMetrics.durationLabel
                    ? ' · '
                    : ''}
                  {routeMetrics.durationLabel
                    ? `~${routeMetrics.durationLabel} courier route`
                    : ''}
                </span>
              ) : null}
            </div>

            {geoLoading ? (
              <div className="order-tracking-map-fallback" aria-busy="true">
                <MapPin size={16} aria-hidden="true" />
                <span>Locking onto courier GPS on Google Maps…</span>
              </div>
            ) : mapsApiKey && needsClientGeocode && isVisible ? (
              <div className="order-tracking-map-fallback" aria-busy="true">
                <APIProvider
                  apiKey={mapsApiKey}
                  libraries={['geocoding', 'marker', 'routes']}
                  language="en"
                >
                  <ClientGeocodeFallback
                    address={activeOrder.address}
                    orderNumber={activeOrder.orderNumber}
                    onResolved={handleClientGeocodeResolved}
                    onFailed={handleClientGeocodeFailed}
                  />
                </APIProvider>
                <MapPin size={16} aria-hidden="true" />
                <span>Resolving delivery address with Google Maps…</span>
              </div>
            ) : mapsApiKey && destinationGeo && resolvedOriginPoint && isVisible ? (
              <>
                <div className="order-tracking-map-shell">
                  {/* Floating Live Status & Map Camera Controls */}
                  <div className="order-map-overlay-top">
                    {isLiveCourierActive ? (
                      <button
                        type="button"
                        className={`order-map-live-pill${isLivePaused ? ' is-paused' : ' is-live'}`}
                        onClick={() => setIsLivePaused((prev) => !prev)}
                        title={
                          isLivePaused
                            ? 'Resume live courier GPS updates'
                            : 'Pause live courier GPS updates'
                        }
                      >
                        <Radio size={11} aria-hidden="true" />
                        <span>{isLivePaused ? 'PAUSED' : 'LIVE GPS'}</span>
                        {isLivePaused ? (
                          <Play size={10} aria-hidden="true" />
                        ) : (
                          <Pause size={10} aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      <span className="order-map-live-pill is-delivered">
                        <CheckCircle2 size={11} aria-hidden="true" />
                        <span>DELIVERED</span>
                      </span>
                    )}

                    <div className="order-map-control-group">
                      {isLiveCourierActive && (
                        <button
                          type="button"
                          className={`order-map-ctrl-btn${followCourier ? ' is-active' : ''}`}
                          onClick={() => setFollowCourier((prev) => !prev)}
                          title="Auto-pan map to follow live courier"
                        >
                          <Crosshair size={12} aria-hidden="true" />
                          <span>Follow</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="order-map-ctrl-btn"
                        onClick={() => {
                          setFollowCourier(false);
                          setFitTrigger((n) => n + 1);
                        }}
                        title="Fit full delivery route"
                      >
                        <Maximize2 size={12} aria-hidden="true" />
                        <span>Fit</span>
                      </button>
                    </div>
                  </div>

                  <APIProvider
                    apiKey={mapsApiKey}
                    libraries={['marker', 'routes', 'geocoding']}
                    language="en"
                  >
                    <GoogleMap
                      mapId="DEMO_MAP_ID"
                      defaultCenter={destinationGeo.location}
                      defaultZoom={12}
                      gestureHandling="cooperative"
                      disableDefaultUI={true}
                      zoomControl={true}
                      internalUsageAttributionIds={[
                        'gmp_mcp_codeassist_v1_aistudio',
                      ]}
                      style={{ width: '100%', height: '100%' }}
                    >
                      <OrderRouteLayer
                        orderNumber={activeOrder.orderNumber}
                        origin={resolvedOriginPoint}
                        destination={destinationGeo.location}
                        statusStep={effectiveStep}
                        originLabel={
                          originGeo?.formattedAddress ||
                          'Waterholic Regional Fulfillment Hub'
                        }
                        destinationLabel={destinationGeo.formattedAddress}
                        courierProfile={courierProfile}
                        deliveryNotes={savedDeliveryNotes}
                        deliveryPhone={savedDeliveryPhone}
                        photoConfirmationRequested={savedPhotoConfirmation}
                        ringDoorbellOnArrival={savedRingDoorbell}
                        deliveryPhotoDataUrl={savedDeliveryPhoto || undefined}
                        isLiveActive={isLiveCourierActive}
                        isLivePaused={isLivePaused}
                        followCourier={followCourier}
                        fitTrigger={fitTrigger}
                        onRouteMetrics={setRouteMetrics}
                        onTelemetryUpdate={setLiveTelemetry}
                        onRoutePathChange={setLiveRoutePath}
                      />
                    </GoogleMap>
                  </APIProvider>
                </div>

                {/* Real-Time Courier Telemetry HUD (Active Orders) */}
                {isLiveCourierActive && liveTelemetry && (
                  <div
                    className="order-courier-telemetry"
                    aria-label="Live delivery courier details"
                  >
                    <div className="order-courier-identity">
                      <span
                        className="order-courier-avatar"
                        aria-hidden="true"
                      >
                        {courierProfile.initials}
                      </span>
                      <div className="order-courier-copy">
                        <div className="order-courier-name-row">
                          <strong>{courierProfile.name}</strong>
                          <span className="order-courier-rating tabular-nums">
                            <Star size={10} aria-hidden="true" />
                            {courierProfile.rating}
                          </span>
                        </div>
                        <span className="order-courier-vehicle">
                          {courierProfile.vehicleType} ·{' '}
                          <span className="tabular-nums">
                            {courierProfile.vehiclePlate}
                          </span>
                        </span>
                      </div>
                      <span
                        className={`order-courier-pct-badge tabular-nums${!isLivePaused ? ' is-live' : ''}`}
                      >
                        {liveTelemetry.progressPct}% en route
                      </span>
                    </div>

                    <div className="order-courier-metrics-row tabular-nums">
                      <span className="order-courier-metric">
                        <Clock size={12} aria-hidden="true" />
                        <span>
                          ETA {liveTelemetry.remainingDurationLabel} (
                          {liveTelemetry.etaClockTime})
                        </span>
                      </span>
                      <span className="order-courier-metric">
                        <Gauge size={12} aria-hidden="true" />
                        <span>{liveTelemetry.speedKmh} km/h</span>
                      </span>
                      <span
                        className={`order-courier-metric is-gps${isLivePaused ? ' is-paused' : ' is-live'}`}
                      >
                        <Radio size={11} aria-hidden="true" />
                        <span>
                          {isLivePaused
                            ? `Synced ${liveTelemetry.secondsSincePing}s ago`
                            : 'Live GPS'}
                        </span>
                      </span>
                    </div>
                  </div>
                )}

                <div className="order-tracking-map-legend">
                  <span>
                    <i className="legend-swatch is-hub" aria-hidden="true" />
                    Dispatch Hub
                  </span>
                  {isLiveCourierActive && (
                    <span>
                      <i
                        className={`legend-swatch is-courier${!isLivePaused ? ' is-live' : ''}`}
                        aria-hidden="true"
                      />
                      Live Courier
                    </span>
                  )}
                  <span>
                    <i
                      className={`legend-swatch ${effectiveStep === 4 ? 'is-delivered' : 'is-dest'}`}
                      aria-hidden="true"
                    />
                    Destination
                  </span>
                </div>
              </>
            ) : (
              <div className="order-tracking-map-fallback">
                <MapPin size={16} aria-hidden="true" />
                <span>
                  {geoUnavailableReason ||
                    'Map preview unavailable — timeline tracking remains active.'}
                </span>
              </div>
            )}

            <div className="order-tracking-destination-row">
              <MapPin size={13} aria-hidden="true" />
              <span>
                {destinationGeo?.formattedAddress || activeOrder.address}
              </span>
            </div>

            {/* Delivery Notes & Interactive Route Mini-Map Side-by-Side */}
            {canEditDeliveryNotes ? (
              <div className="order-delivery-notes-grid">
                <form
                  className="order-delivery-notes-card"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (isDeliveryNotesDirty) {
                      void handleSaveDeliveryNotes(
                        deliveryNotesDraft,
                        deliveryPhoneDraft,
                        photoConfirmationDraft,
                        deliveryPhotoDraft,
                        ringDoorbellDraft
                      );
                    }
                  }}
                >
                  <div className="order-delivery-notes-head">
                    <label
                      htmlFor={`order-delivery-notes-${activeOrder.orderNumber}`}
                      className="order-delivery-notes-label"
                    >
                      <MessageSquareText size={13} aria-hidden="true" />
                      <span>Delivery Notes for {courierProfile.name.split(' ')[0]}</span>
                    </label>
                    {notesJustSaved ? (
                      <span
                        className="order-delivery-notes-status is-saved"
                        role="status"
                      >
                        <Check size={11} aria-hidden="true" />
                        Sent to courier
                      </span>
                    ) : hasSavedDeliveryDetails ? (
                      <span className="order-delivery-notes-status">
                        Active instructions on file
                      </span>
                    ) : (
                      <span className="order-delivery-notes-count tabular-nums">
                        {deliveryNotesDraft.length}/240
                      </span>
                    )}
                  </div>

                  {/* Customer Phone Number for Courier Call-on-Arrival */}
                  <div className="order-delivery-phone-group">
                    <div className="order-delivery-phone-label-row">
                      <label
                        htmlFor={`order-delivery-phone-${activeOrder.orderNumber}`}
                        className="order-delivery-phone-label"
                      >
                        <PhoneCall size={11} aria-hidden="true" />
                        <span>Phone for courier on arrival</span>
                      </label>
                      {fallbackProfilePhone &&
                        normalizedDraftPhone !== fallbackProfilePhone && (
                          <button
                            type="button"
                            className="order-delivery-phone-autofill"
                            onClick={() =>
                              setDeliveryPhoneDraft(fallbackProfilePhone)
                            }
                          >
                            Use profile #
                          </button>
                        )}
                    </div>
                    <div className="order-delivery-phone-input-wrap">
                      <PhoneCall
                        size={13}
                        className="order-delivery-phone-icon"
                        aria-hidden="true"
                      />
                      <input
                        id={`order-delivery-phone-${activeOrder.orderNumber}`}
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        maxLength={32}
                        className="order-delivery-phone-input tabular-nums"
                        data-testid="order-delivery-phone-input"
                        value={deliveryPhoneDraft}
                        onChange={(e) => setDeliveryPhoneDraft(e.target.value)}
                        placeholder="e.g. +1 (555) 234-5678"
                      />
                    </div>
                  </div>

                  <div
                    className="order-entry-presets-bar"
                    role="group"
                    aria-label="Gate and intercom entry code presets"
                    data-testid="order-gate-code-presets"
                  >
                    <span className="order-entry-presets-kicker">
                      <KeyRound size={11} aria-hidden="true" />
                      <span>Gate / Intercom</span>
                    </span>
                    <div className="order-delivery-notes-chips">
                      {GATE_ENTRY_PRESETS.map((preset) => {
                        const isIncluded = deliveryNotesDraft
                          .toLowerCase()
                          .includes(preset.value.toLowerCase());
                        return (
                          <button
                            key={preset.label}
                            type="button"
                            className={`order-delivery-note-chip is-entry-code${isIncluded ? ' is-selected' : ''}`}
                            data-testid={`gate-preset-${preset.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                            onClick={() => handleApplyQuickNote(preset.value)}
                            title={
                              isIncluded
                                ? `Remove "${preset.value}"`
                                : `Insert "${preset.value}"`
                            }
                          >
                            {preset.kind === 'call' ? (
                              <PhoneCall size={10} aria-hidden="true" />
                            ) : (
                              <KeyRound size={10} aria-hidden="true" />
                            )}
                            <span className={preset.kind === 'code' ? 'tabular-nums' : undefined}>
                              {preset.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    className="order-delivery-notes-chips"
                    aria-label="Quick drop-off presets"
                  >
                    {QUICK_DELIVERY_NOTES.map((preset) => {
                      const isIncluded = deliveryNotesDraft
                        .toLowerCase()
                        .includes(preset.toLowerCase());
                      return (
                        <button
                          key={preset}
                          type="button"
                          className={`order-delivery-note-chip${isIncluded ? ' is-selected' : ''}`}
                          onClick={() => handleApplyQuickNote(preset)}
                        >
                          {preset}
                        </button>
                      );
                    })}
                  </div>

                  <textarea
                    id={`order-delivery-notes-${activeOrder.orderNumber}`}
                    className="order-delivery-notes-input"
                    data-testid="order-delivery-notes-input"
                    rows={2}
                    maxLength={240}
                    value={deliveryNotesDraft}
                    onChange={(e) => setDeliveryNotesDraft(e.target.value)}
                    placeholder="Add gate code, porch drop-off spot, or call instructions for your courier..."
                  />

                  {/* Delivery Arrival Preference Toggles */}
                  <div
                    className="order-delivery-toggles-group"
                    role="group"
                    aria-label="Arrival delivery preferences"
                  >
                    <label
                      htmlFor={`order-photo-confirm-${activeOrder.orderNumber}`}
                      className={`order-delivery-photo-toggle${photoConfirmationDraft ? ' is-checked' : ''}`}
                    >
                      <input
                        id={`order-photo-confirm-${activeOrder.orderNumber}`}
                        type="checkbox"
                        className="order-delivery-photo-checkbox"
                        data-testid="order-photo-confirmation-checkbox"
                        checked={photoConfirmationDraft}
                        onChange={(e) => setPhotoConfirmationDraft(e.target.checked)}
                      />
                      <span className="order-delivery-photo-icon" aria-hidden="true">
                        <Camera size={13} />
                      </span>
                      <span className="order-delivery-photo-copy">
                        <strong>Request photo confirmation drop-off</strong>
                        <span>Courier snaps a drop-off photo upon arrival</span>
                      </span>
                    </label>

                    <label
                      htmlFor={`order-ring-doorbell-${activeOrder.orderNumber}`}
                      className={`order-delivery-photo-toggle${ringDoorbellDraft ? ' is-checked' : ''}`}
                    >
                      <input
                        id={`order-ring-doorbell-${activeOrder.orderNumber}`}
                        type="checkbox"
                        className="order-delivery-photo-checkbox"
                        data-testid="order-ring-doorbell-checkbox"
                        checked={ringDoorbellDraft}
                        onChange={(e) => setRingDoorbellDraft(e.target.checked)}
                      />
                      <span className="order-delivery-photo-icon" aria-hidden="true">
                        <BellRing size={13} />
                      </span>
                      <span className="order-delivery-photo-copy">
                        <strong>Ring doorbell upon arrival</strong>
                        <span>Alert you when the courier arrives at your door</span>
                      </span>
                    </label>
                  </div>

                  {/* Front Door / Gate Reference Photo Thumbnail Upload & Preview */}
                  <div className="order-delivery-door-photo-block">
                    <input
                      ref={doorPhotoInputRef}
                      id={`order-door-photo-${activeOrder.orderNumber}`}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="order-delivery-door-file-input"
                      data-testid="order-door-photo-input"
                      onChange={(e) =>
                        void handleDoorPhotoFile(e.target.files?.[0])
                      }
                    />

                    {deliveryPhotoDraft ? (
                      <div
                        className="order-delivery-door-preview-card"
                        data-testid="order-door-photo-preview"
                      >
                        <div className="order-delivery-door-preview-row">
                          <button
                            type="button"
                            className="order-delivery-door-thumb-btn"
                            onClick={() =>
                              setIsDoorPhotoExpanded((prev) => !prev)
                            }
                            aria-label={
                              isDoorPhotoExpanded
                                ? 'Collapse front door or gate photo preview'
                                : 'Expand front door or gate photo preview'
                            }
                            title={
                              isDoorPhotoExpanded
                                ? 'Collapse preview'
                                : 'Inspect photo'
                            }
                          >
                            <img
                              src={deliveryPhotoDraft}
                              alt="Front door or gate reference thumbnail"
                              className="order-delivery-door-thumb"
                            />
                            <span
                              className="order-delivery-door-thumb-zoom"
                              aria-hidden="true"
                            >
                              <ZoomIn size={11} />
                            </span>
                          </button>
                          <div className="order-delivery-door-preview-meta">
                            <strong>Front door / gate photo</strong>
                            <span>
                              {normalizedDraftDoorPhoto === savedDeliveryPhoto
                                ? 'Attached for courier arrival'
                                : 'Ready to send · Click Update Details'}
                            </span>
                          </div>
                          <div className="order-delivery-door-preview-actions">
                            <button
                              type="button"
                              className="order-delivery-door-action-btn"
                              disabled={doorPhotoUploading || savingNotes}
                              onClick={() => doorPhotoInputRef.current?.click()}
                              title="Replace front door or gate photo"
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              className="order-delivery-door-remove-btn"
                              disabled={doorPhotoUploading || savingNotes}
                              onClick={() => {
                                setDeliveryPhotoDraft('');
                                setDoorPhotoError(null);
                                setIsDoorPhotoExpanded(false);
                              }}
                              aria-label="Remove front door or gate photo"
                              title="Remove photo"
                            >
                              <Trash2 size={12} aria-hidden="true" />
                            </button>
                          </div>
                        </div>

                        {isDoorPhotoExpanded && (
                          <div className="order-delivery-door-expanded">
                            <img
                              src={deliveryPhotoDraft}
                              alt="Expanded front door or gate reference for courier"
                            />
                            <button
                              type="button"
                              className="order-delivery-door-expanded-close"
                              onClick={() => setIsDoorPhotoExpanded(false)}
                              aria-label="Close expanded photo preview"
                            >
                              <X size={12} aria-hidden="true" />
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={`order-delivery-door-upload-btn${isDoorPhotoDragOver ? ' is-drag-over' : ''}`}
                        data-testid="order-door-photo-upload-btn"
                        disabled={doorPhotoUploading || savingNotes}
                        onClick={() => doorPhotoInputRef.current?.click()}
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDoorPhotoDragOver(true);
                        }}
                        onDragLeave={() => setIsDoorPhotoDragOver(false)}
                        onDrop={(e) => {
                          e.preventDefault();
                          setIsDoorPhotoDragOver(false);
                          void handleDoorPhotoFile(e.dataTransfer.files?.[0]);
                        }}
                      >
                        <span
                          className="order-delivery-door-upload-icon"
                          aria-hidden="true"
                        >
                          <ImagePlus size={14} />
                        </span>
                        <span className="order-delivery-door-upload-copy">
                          <strong>
                            {doorPhotoUploading
                              ? 'Optimizing photo…'
                              : 'Attach front door or gate photo'}
                          </strong>
                          <span>
                            Tap or drop JPG, PNG, WebP · Helps courier spot your entry
                          </span>
                        </span>
                      </button>
                    )}

                    {doorPhotoError && (
                      <span
                        className="order-delivery-door-error"
                        role="alert"
                      >
                        {doorPhotoError}
                      </span>
                    )}
                  </div>

                  <div className="order-delivery-notes-footer">
                    <span className="order-delivery-notes-hint tabular-nums">
                      {deliveryNotesDraft.length}/240 · Live courier sync
                    </span>
                    <div className="order-delivery-notes-actions">
                      {hasSavedDeliveryDetails && (
                        <button
                          type="button"
                          className="order-delivery-notes-clear-btn"
                          disabled={savingNotes}
                          onClick={() =>
                            void handleSaveDeliveryNotes('', '', false, '', false)
                          }
                        >
                          Clear
                        </button>
                      )}
                      <button
                        type="submit"
                        className="order-delivery-notes-save-btn"
                        data-testid="order-delivery-notes-save"
                        disabled={savingNotes || doorPhotoUploading || !isDeliveryNotesDirty}
                      >
                        <Send size={12} aria-hidden="true" />
                        <span>
                          {savingNotes
                            ? 'Sending…'
                            : hasSavedDeliveryDetails
                              ? 'Update Details'
                              : 'Send to Courier'}
                        </span>
                      </button>
                    </div>
                  </div>
                </form>

                <DropoffRouteMiniMap
                  orderNumber={activeOrder.orderNumber}
                  statusStep={effectiveStep}
                  origin={resolvedOriginPoint}
                  destination={destinationGeo?.location ?? null}
                  routePath={liveRoutePath}
                  liveTelemetry={liveTelemetry}
                  isLivePaused={isLivePaused}
                  courierName={courierProfile.name}
                  onInsertCoordinates={handleApplyQuickNote}
                />
              </div>
            ) : hasSavedDeliveryDetails ? (
              <div className="order-delivery-notes-readonly">
                <MessageSquareText size={13} aria-hidden="true" />
                <div>
                  <strong>Drop-off details used</strong>
                  {savedDeliveryPhone && (
                    <span className="tabular-nums">
                      Courier phone: {savedDeliveryPhone}
                    </span>
                  )}
                  {savedPhotoConfirmation && (
                    <span>Photo confirmation drop-off requested</span>
                  )}
                  {savedRingDoorbell && (
                    <span>Ring doorbell upon arrival</span>
                  )}
                  {savedDeliveryNotes && <span>{savedDeliveryNotes}</span>}
                  {savedDeliveryPhoto && (
                    <div className="order-delivery-readonly-photo">
                      <img
                        src={savedDeliveryPhoto}
                        alt="Front door or gate reference attached for courier"
                      />
                      <span>Front door / gate reference photo</span>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        </>
      )}
    </section>
  );
}
