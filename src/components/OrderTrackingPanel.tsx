import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  AlertTriangle,
  BellRing,
  BookmarkCheck,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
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
  Plus,
  Radio,
  RotateCcw,
  RotateCw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Star,
  Timer,
  Trash2,
  Truck,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { BagLineItem } from './BagDrawer';
import type {
  DefaultDeliveryInstructions,
  OrderRecord,
} from '../types/profile';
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
type ActiveMarkerInfo = 'courier' | 'hub' | 'destination' | 'entrance' | null;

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

type QuickDeliveryNoteKind =
  | 'door'
  | 'bell'
  | 'code'
  | 'reception'
  | 'quiet'
  | 'call';

interface QuickDeliveryNotePreset {
  id: string;
  label: string;
  value: string;
  kind: QuickDeliveryNoteKind;
}

const QUICK_DELIVERY_NOTES: readonly QuickDeliveryNotePreset[] = [
  {
    id: 'leave-front-door',
    label: 'Leave at front door',
    value: 'Leave at front door',
    kind: 'door',
  },
  {
    id: 'ring-doorbell',
    label: 'Ring doorbell',
    value: 'Ring doorbell',
    kind: 'bell',
  },
  {
    id: 'gate-code-1234',
    label: 'Gate code #1234',
    value: 'Gate code #1234',
    kind: 'code',
  },
  {
    id: 'leave-reception',
    label: 'Leave with reception',
    value: 'Leave with reception',
    kind: 'reception',
  },
  {
    id: 'dont-ring-bell',
    label: "Don't ring bell",
    value: "Don't ring bell",
    kind: 'quiet',
  },
  {
    id: 'call-upon-arrival',
    label: 'Call upon arrival',
    value: 'Call upon arrival',
    kind: 'call',
  },
] as const;

interface OrderTrackingPanelProps {
  orders: OrderRecord[];
  formatPrice: (usdAmount: number) => string;
  focusedOrderNumber?: string | null;
  isVisible?: boolean;
  defaultPhone?: string;
  defaultDeliveryInstructions?: DefaultDeliveryInstructions;
  onUpdateDeliveryNotes?: (
    orderNumber: string,
    notes: string,
    phone?: string,
    photoConfirmationRequested?: boolean,
    deliveryPhotoDataUrl?: string,
    ringDoorbellOnArrival?: boolean,
    deliveryPhotoDataUrls?: string[],
    entrancePin?: { lat: number; lng: number } | null,
    saveAsDefault?: boolean,
    smsStatusUpdatesEnabled?: boolean
  ) => Promise<void> | void;
  onReorderItems?: (items: BagLineItem[], orderNumber?: string) => void;
}

const MAX_DOOR_PHOTOS = 4;
const MAX_DOOR_PHOTO_FILE_BYTES = 10 * 1024 * 1024;
const MAX_DOOR_PHOTO_DATA_URL_LEN = 152_000;

function extractOrderDoorPhotos(order: OrderRecord | null | undefined): string[] {
  if (!order) return [];
  if (Array.isArray(order.deliveryPhotoDataUrls) && order.deliveryPhotoDataUrls.length > 0) {
    return order.deliveryPhotoDataUrls
      .map((u) => u.trim())
      .filter((u) => u.startsWith('data:image/'))
      .slice(0, MAX_DOOR_PHOTOS);
  }
  const single = (order.deliveryPhotoDataUrl ?? '').trim();
  return single.startsWith('data:image/') ? [single] : [];
}

function arePhotoArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function normalizeEntrancePin(
  pin: { lat: number; lng: number } | null | undefined
): LatLngPoint | null {
  if (
    !pin ||
    typeof pin.lat !== 'number' ||
    typeof pin.lng !== 'number' ||
    !Number.isFinite(pin.lat) ||
    !Number.isFinite(pin.lng) ||
    pin.lat < -90 ||
    pin.lat > 90 ||
    pin.lng < -180 ||
    pin.lng > 180
  ) {
    return null;
  }
  return {
    lat: Number(pin.lat.toFixed(6)),
    lng: Number(pin.lng.toFixed(6)),
  };
}

function areEntrancePinsEqual(
  a: LatLngPoint | null,
  b: LatLngPoint | null
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return Math.abs(a.lat - b.lat) < 1e-6 && Math.abs(a.lng - b.lng) < 1e-6;
}

async function compressDoorPhotoFile(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose JPG, PNG, or WebP photos.');
  }
  if (file.size > MAX_DOOR_PHOTO_FILE_BYTES) {
    throw new Error('Each image must be 10 MB or smaller.');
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

  const maxDim = 560;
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

  let compressed = canvas.toDataURL('image/jpeg', 0.74);
  if (compressed.length > MAX_DOOR_PHOTO_DATA_URL_LEN) {
    compressed = canvas.toDataURL('image/jpeg', 0.56);
  }
  if (compressed.length > MAX_DOOR_PHOTO_DATA_URL_LEN) {
    const smaller = document.createElement('canvas');
    smaller.width = Math.max(1, Math.round(targetW * 0.68));
    smaller.height = Math.max(1, Math.round(targetH * 0.68));
    const sCtx = smaller.getContext('2d');
    if (sCtx) {
      sCtx.fillStyle = '#ffffff';
      sCtx.fillRect(0, 0, smaller.width, smaller.height);
      sCtx.drawImage(img, 0, 0, smaller.width, smaller.height);
      compressed = smaller.toDataURL('image/jpeg', 0.52);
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
  smsStatusUpdatesEnabled?: boolean;
  deliveryPhotoDataUrls?: string[];
  entrancePin?: LatLngPoint | null;
  isPinningEntrance?: boolean;
  isLiveActive: boolean;
  isLivePaused: boolean;
  followCourier: boolean;
  fitTrigger: number;
  onRouteMetrics: (metrics: RouteMetrics | null) => void;
  onTelemetryUpdate: (telemetry: LiveCourierTelemetry | null) => void;
  onRoutePathChange?: (path: LatLngPoint[]) => void;
  onPreviewPhoto?: (index: number) => void;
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
  smsStatusUpdatesEnabled,
  deliveryPhotoDataUrls,
  entrancePin,
  isPinningEntrance = false,
  isLiveActive,
  isLivePaused,
  followCourier,
  fitTrigger,
  onRouteMetrics,
  onTelemetryUpdate,
  onRoutePathChange,
  onPreviewPhoto,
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

  // Zoom in toward destination / current entrance pin when pinning mode activates
  useEffect(() => {
    if (!map || !isPinningEntrance) return;
    map.panTo(entrancePin ?? destination);
    const currentZoom = map.getZoom?.() ?? 12;
    if (currentZoom < 16) {
      map.setZoom(16);
    }
  }, [map, isPinningEntrance, entrancePin, destination]);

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

      {/* Customer-Pinned Exact Entrance Marker */}
      {entrancePin && (
        <AdvancedMarker
          position={entrancePin}
          zIndex={12}
          title={`Exact Entrance Pin (${formatCoordinates(entrancePin)})`}
          onClick={() =>
            setSelectedMarker((prev) => (prev === 'entrance' ? null : 'entrance'))
          }
        >
          <Pin
            background="#059669"
            borderColor="#FFFFFF"
            glyphColor="#FFFFFF"
            scale={1.05}
          />
        </AdvancedMarker>
      )}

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
            {smsStatusUpdatesEnabled && (
              <span className="order-map-infowindow-note">
                Real-time SMS dispatch alerts enabled
              </span>
            )}
            {entrancePin && (
              <span className="order-map-infowindow-note tabular-nums">
                Exact entrance pin: {formatCoordinates(entrancePin)}
              </span>
            )}
            {deliveryPhotoDataUrls && deliveryPhotoDataUrls.length > 0 && (
              <div className="order-map-infowindow-photo">
                <div className="order-map-infowindow-thumbs">
                  {deliveryPhotoDataUrls.slice(0, 3).map((src, idx) => (
                    <button
                      key={`infowindow-photo-${idx}`}
                      type="button"
                      className="order-map-infowindow-thumb-btn"
                      onClick={() => onPreviewPhoto?.(idx)}
                      aria-label={`Inspect door photo ${idx + 1} in modal`}
                    >
                      <img
                        src={src}
                        alt={`Attached front door or gate reference ${idx + 1}`}
                      />
                    </button>
                  ))}
                </div>
                <span>
                  {deliveryPhotoDataUrls.length === 1
                    ? '1 door / gate photo attached'
                    : `${deliveryPhotoDataUrls.length} door / gate photos attached`}
                </span>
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

      {selectedMarker === 'entrance' && entrancePin && (
        <InfoWindow
          position={entrancePin}
          pixelOffset={[0, -32]}
          onCloseClick={() => setSelectedMarker(null)}
        >
          <div className="order-map-infowindow">
            <strong>Exact Entrance Pin</strong>
            <span className="tabular-nums">
              {formatCoordinates(entrancePin)}
            </span>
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
  defaultDeliveryInstructions,
  onUpdateDeliveryNotes,
  onReorderItems,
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
  const [smsUpdatesDraft, setSmsUpdatesDraft] = useState<boolean>(false);
  const [smsDispatchState, setSmsDispatchState] = useState<{
    sending: boolean;
    mode?: 'live_twilio' | 'dry_run';
    to?: string;
    messageBody?: string;
    error?: string;
  }>({ sending: false });
  const [deliveryPhotosDraft, setDeliveryPhotosDraft] = useState<string[]>([]);
  const [entrancePinDraft, setEntrancePinDraft] = useState<LatLngPoint | null>(
    null
  );
  const [isPinningEntrance, setIsPinningEntrance] = useState<boolean>(false);
  const [saveAsDefaultDraft, setSaveAsDefaultDraft] = useState<boolean>(false);
  const [notesJustSavedAsDefault, setNotesJustSavedAsDefault] =
    useState<boolean>(false);
  const [doorPhotoUploading, setDoorPhotoUploading] = useState<boolean>(false);
  const [doorPhotoError, setDoorPhotoError] = useState<string | null>(null);
  const [isDoorPhotoDragOver, setIsDoorPhotoDragOver] = useState<boolean>(false);
  const [photoModalState, setPhotoModalState] = useState<{
    source: 'draft' | 'readonly';
    index: number;
  } | null>(null);
  const [photoModalZoom, setPhotoModalZoom] = useState<number>(1);
  const [photoModalRotation, setPhotoModalRotation] = useState<number>(0);
  const [photoModalPan, setPhotoModalPan] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });
  const [isModalDragging, setIsModalDragging] = useState<boolean>(false);
  const modalPanStartRef = useRef<{
    pointerX: number;
    pointerY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const modalSuppressClickRef = useRef<boolean>(false);
  const modalTouchStartXRef = useRef<number | null>(null);
  const modalCloseBtnRef = useRef<HTMLButtonElement | null>(null);
  const modalReturnFocusRef = useRef<HTMLElement | null>(null);
  const doorPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const deliveryPhoneInputRef = useRef<HTMLInputElement | null>(null);
  const smsInlinePhoneInputRef = useRef<HTMLInputElement | null>(null);
  const miniMapAnchorRef = useRef<HTMLDivElement | null>(null);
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
  const [issueSheetOpen, setIssueSheetOpen] = useState<boolean>(false);
  const [issueReason, setIssueReason] = useState<string>('Damaged vessel');
  const [issueDetails, setIssueDetails] = useState<string>('');
  const [reportedIssues, setReportedIssues] = useState<
    Record<string, { reason: string; details: string; reportedAt: string }>
  >(() => {
    try {
      const raw = window.localStorage.getItem('wh_order_issues_v1');
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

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

  // Keep delivery notes, phone, photo confirmation, door photos & entrance pin synced with the selected order
  useEffect(() => {
    setDeliveryNotesDraft(activeOrder?.deliveryNotes ?? '');
    setDeliveryPhoneDraft(activeOrder?.deliveryPhone ?? '');
    setPhotoConfirmationDraft(Boolean(activeOrder?.photoConfirmationRequested));
    setRingDoorbellDraft(Boolean(activeOrder?.ringDoorbellOnArrival));
    setSmsUpdatesDraft(Boolean(activeOrder?.smsStatusUpdatesEnabled));
    setSmsDispatchState({ sending: false });
    setDeliveryPhotosDraft(extractOrderDoorPhotos(activeOrder));
    setEntrancePinDraft(normalizeEntrancePin(activeOrder?.entrancePin));
    setIsPinningEntrance(false);
    setSaveAsDefaultDraft(false);
    setNotesJustSavedAsDefault(false);
    setDoorPhotoError(null);
    setPhotoModalState(null);
    setPhotoModalZoom(1);
    setPhotoModalRotation(0);
    setPhotoModalPan({ x: 0, y: 0 });
    setNotesJustSaved(false);
  }, [
    activeOrder?.orderNumber,
    activeOrder?.deliveryNotes,
    activeOrder?.deliveryPhone,
    activeOrder?.photoConfirmationRequested,
    activeOrder?.ringDoorbellOnArrival,
    activeOrder?.smsStatusUpdatesEnabled,
    activeOrder?.deliveryPhotoDataUrl,
    activeOrder?.deliveryPhotoDataUrls,
    activeOrder?.entrancePin?.lat,
    activeOrder?.entrancePin?.lng,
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
  const savedSmsUpdates = Boolean(activeOrder.smsStatusUpdatesEnabled);
  const savedDeliveryPhotos = extractOrderDoorPhotos(activeOrder);
  const savedEntrancePin = normalizeEntrancePin(activeOrder.entrancePin);
  const normalizedDraftNotes = deliveryNotesDraft.trim();
  const normalizedDraftPhone = deliveryPhoneDraft.trim();
  const normalizedDraftPhotos = deliveryPhotosDraft
    .map((u) => u.trim())
    .filter((u) => u.startsWith('data:image/'))
    .slice(0, MAX_DOOR_PHOTOS);
  const normalizedDraftPin = normalizeEntrancePin(entrancePinDraft);
  const hasSavedDeliveryDetails = Boolean(
    savedDeliveryNotes ||
      savedDeliveryPhone ||
      savedPhotoConfirmation ||
      savedRingDoorbell ||
      savedSmsUpdates ||
      savedDeliveryPhotos.length > 0 ||
      savedEntrancePin
  );
  const hasAnyDraftDeliveryDetails = Boolean(
    normalizedDraftNotes ||
      normalizedDraftPhone ||
      photoConfirmationDraft ||
      ringDoorbellDraft ||
      smsUpdatesDraft ||
      normalizedDraftPhotos.length > 0 ||
      normalizedDraftPin
  );
  const normalizedDefaultNotes = (defaultDeliveryInstructions?.notes ?? '').trim();
  const normalizedDefaultPhone = (defaultDeliveryInstructions?.phone ?? '').trim();
  const normalizedDefaultPhotoConfirm = Boolean(
    defaultDeliveryInstructions?.photoConfirmationRequested
  );
  const normalizedDefaultRingDoorbell = Boolean(
    defaultDeliveryInstructions?.ringDoorbellOnArrival
  );
  const normalizedDefaultSmsUpdates = Boolean(
    defaultDeliveryInstructions?.smsStatusUpdatesEnabled
  );
  const normalizedDefaultPhotos = Array.isArray(
    defaultDeliveryInstructions?.deliveryPhotoDataUrls
  )
    ? defaultDeliveryInstructions.deliveryPhotoDataUrls
        .map((u) => u.trim())
        .filter((u) => u.startsWith('data:image/'))
        .slice(0, MAX_DOOR_PHOTOS)
    : [];
  const normalizedDefaultPin = normalizeEntrancePin(
    defaultDeliveryInstructions?.entrancePin
  );
  const hasSavedDefaultInstructions = Boolean(
    normalizedDefaultNotes ||
      normalizedDefaultPhone ||
      normalizedDefaultPhotoConfirm ||
      normalizedDefaultRingDoorbell ||
      normalizedDefaultSmsUpdates ||
      normalizedDefaultPhotos.length > 0 ||
      normalizedDefaultPin
  );
  const draftMatchesSavedDefault =
    hasSavedDefaultInstructions &&
    normalizedDraftNotes === normalizedDefaultNotes &&
    normalizedDraftPhone === normalizedDefaultPhone &&
    photoConfirmationDraft === normalizedDefaultPhotoConfirm &&
    ringDoorbellDraft === normalizedDefaultRingDoorbell &&
    smsUpdatesDraft === normalizedDefaultSmsUpdates &&
    arePhotoArraysEqual(normalizedDraftPhotos, normalizedDefaultPhotos) &&
    areEntrancePinsEqual(normalizedDraftPin, normalizedDefaultPin);
  const isDeliveryNotesDirty =
    normalizedDraftNotes !== savedDeliveryNotes ||
    normalizedDraftPhone !== savedDeliveryPhone ||
    photoConfirmationDraft !== savedPhotoConfirmation ||
    ringDoorbellDraft !== savedRingDoorbell ||
    smsUpdatesDraft !== savedSmsUpdates ||
    !arePhotoArraysEqual(normalizedDraftPhotos, savedDeliveryPhotos) ||
    !areEntrancePinsEqual(normalizedDraftPin, savedEntrancePin);
  const canSubmitDeliveryNotes =
    isDeliveryNotesDirty ||
    (saveAsDefaultDraft && hasAnyDraftDeliveryDetails && !draftMatchesSavedDefault);
  const canEditDeliveryNotes =
    !isCancelledOrder && activeOrder.statusStep < 4 && Boolean(onUpdateDeliveryNotes);
  const fallbackProfilePhone = (defaultPhone ?? '').trim();

  const handleApplySavedDefaultInstructions = () => {
    if (!hasSavedDefaultInstructions) return;
    setDeliveryNotesDraft(normalizedDefaultNotes);
    setDeliveryPhoneDraft(normalizedDefaultPhone);
    setPhotoConfirmationDraft(normalizedDefaultPhotoConfirm);
    setRingDoorbellDraft(normalizedDefaultRingDoorbell);
    setSmsUpdatesDraft(normalizedDefaultSmsUpdates);
    setDeliveryPhotosDraft(normalizedDefaultPhotos);
    setEntrancePinDraft(normalizedDefaultPin);
    setDoorPhotoError(null);
  };

  const handleToggleSmsUpdates = (nextEnabled: boolean) => {
    setSmsUpdatesDraft(nextEnabled);
    if (!nextEnabled) {
      setSmsDispatchState({ sending: false });
      return;
    }
    if (!deliveryPhoneDraft.trim()) {
      if (fallbackProfilePhone) {
        setDeliveryPhoneDraft(fallbackProfilePhone);
      } else {
        window.requestAnimationFrame(() => {
          (smsInlinePhoneInputRef.current ?? deliveryPhoneInputRef.current)?.focus();
        });
      }
    }
  };

  const triggerCourierSmsDispatch = async (targetPhone: string) => {
    const cleanedPhone = targetPhone.trim();
    const digitCount = cleanedPhone.replace(/\D/g, '').length;
    if (!cleanedPhone || digitCount < 7) {
      setSmsDispatchState({
        sending: false,
        error: cleanedPhone
          ? 'Enter a valid mobile number (at least 7 digits) for SMS alerts.'
          : 'Enter your mobile number next to the SMS toggle to receive dispatch texts.',
      });
      (smsInlinePhoneInputRef.current ?? deliveryPhoneInputRef.current)?.focus();
      return;
    }
    setSmsDispatchState({ sending: true });
    try {
      const res = await fetch('/api/sms/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: cleanedPhone,
          orderNumber: activeOrder.orderNumber,
          courierName: courierProfile.name,
          stageLabel: activeStage.label,
          etaLabel:
            effectiveStep === 4
              ? 'Delivered'
              : countdownMinutesLeft > 0
                ? `${countdownMinutesLeft} min`
                : 'arriving now',
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        ok?: boolean;
        mode?: 'live_twilio' | 'dry_run';
        to?: string;
        messageBody?: string;
        error?: string;
      } | null;
      if (!res.ok || !json?.ok) {
        setSmsDispatchState({
          sending: false,
          error: json?.error || 'Could not queue SMS status alert.',
        });
        return;
      }
      setSmsDispatchState({
        sending: false,
        mode: json.mode,
        to: json.to ?? cleanedPhone,
        messageBody: json.messageBody,
      });
    } catch {
      setSmsDispatchState({
        sending: false,
        error: 'Unable to reach SMS dispatch service right now.',
      });
    }
  };

  const handleDoorPhotoFiles = async (fileList: FileList | File[] | null | undefined) => {
    const incomingFiles = fileList ? Array.from(fileList) : [];
    if (incomingFiles.length === 0) return;

    const remainingSlots = MAX_DOOR_PHOTOS - deliveryPhotosDraft.length;
    if (remainingSlots <= 0) {
      setDoorPhotoError(`You can attach up to ${MAX_DOOR_PHOTOS} door or gate photos.`);
      if (doorPhotoInputRef.current) doorPhotoInputRef.current.value = '';
      return;
    }

    const toProcess = incomingFiles.slice(0, remainingSlots);
    const skippedCount = incomingFiles.length - toProcess.length;

    setDoorPhotoError(null);
    setDoorPhotoUploading(true);
    try {
      const uploaded: string[] = [];
      let firstErr: string | null = null;
      for (const file of toProcess) {
        try {
          const compressed = await compressDoorPhotoFile(file);
          uploaded.push(compressed);
        } catch (err) {
          if (!firstErr) {
            firstErr =
              err instanceof Error ? err.message : 'Unable to attach one of the photos.';
          }
        }
      }
      if (uploaded.length > 0) {
        setDeliveryPhotosDraft((prev) =>
          [...prev, ...uploaded].slice(0, MAX_DOOR_PHOTOS)
        );
      }
      if (firstErr) {
        setDoorPhotoError(firstErr);
      } else if (skippedCount > 0) {
        setDoorPhotoError(
          `Attached ${uploaded.length} photo${uploaded.length === 1 ? '' : 's'} (limit ${MAX_DOOR_PHOTOS} photos per order).`
        );
      }
    } finally {
      setDoorPhotoUploading(false);
      if (doorPhotoInputRef.current) {
        doorPhotoInputRef.current.value = '';
      }
    }
  };

  const openPhotoModal = useCallback(
    (source: 'draft' | 'readonly', index: number) => {
      modalReturnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setPhotoModalZoom(1);
      setPhotoModalRotation(0);
      setPhotoModalPan({ x: 0, y: 0 });
      setPhotoModalState({ source, index });
      window.requestAnimationFrame(() => {
        modalCloseBtnRef.current?.focus();
      });
    },
    []
  );

  const closePhotoModal = useCallback(() => {
    setPhotoModalState(null);
    setPhotoModalZoom(1);
    setPhotoModalRotation(0);
    setPhotoModalPan({ x: 0, y: 0 });
    setIsModalDragging(false);
    modalPanStartRef.current = null;
    const returnEl = modalReturnFocusRef.current;
    modalReturnFocusRef.current = null;
    if (returnEl && document.contains(returnEl)) {
      window.requestAnimationFrame(() => returnEl.focus());
    }
  }, []);

  const stepPhotoModal = useCallback(
    (delta: number) => {
      setPhotoModalState((prev) => {
        if (!prev) return null;
        const list =
          prev.source === 'draft' ? deliveryPhotosDraft : savedDeliveryPhotos;
        if (list.length <= 1) return prev;
        return {
          ...prev,
          index: (prev.index + delta + list.length) % list.length,
        };
      });
      setPhotoModalZoom(1);
      setPhotoModalRotation(0);
      setPhotoModalPan({ x: 0, y: 0 });
    },
    [deliveryPhotosDraft, savedDeliveryPhotos]
  );

  useEffect(() => {
    if (!photoModalState) return;
    const onModalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePhotoModal();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepPhotoModal(-1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepPhotoModal(1);
      } else if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        setPhotoModalZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))));
      } else if (e.key === '-') {
        e.preventDefault();
        setPhotoModalZoom((z) => {
          const next = Math.max(1, Number((z - 0.25).toFixed(2)));
          if (next <= 1) setPhotoModalPan({ x: 0, y: 0 });
          return next;
        });
      } else if (e.key === '0') {
        e.preventDefault();
        setPhotoModalZoom(1);
        setPhotoModalRotation(0);
        setPhotoModalPan({ x: 0, y: 0 });
      }
    };
    window.addEventListener('keydown', onModalKeyDown, true);
    return () => window.removeEventListener('keydown', onModalKeyDown, true);
  }, [photoModalState, closePhotoModal, stepPhotoModal]);

  const handleRemoveDraftDoorPhoto = (indexToRemove: number) => {
    setDeliveryPhotosDraft((prev) => prev.filter((_, idx) => idx !== indexToRemove));
    setDoorPhotoError(null);
    setPhotoModalState((prev) => {
      if (!prev || prev.source !== 'draft') return prev;
      const nextLen = deliveryPhotosDraft.length - 1;
      if (nextLen <= 0) return null;
      if (prev.index === indexToRemove) {
        setPhotoModalZoom(1);
        setPhotoModalRotation(0);
        return { ...prev, index: Math.min(indexToRemove, nextLen - 1) };
      }
      if (prev.index > indexToRemove) {
        return { ...prev, index: prev.index - 1 };
      }
      return prev;
    });
  };

  const handleStartPinningEntrance = () => {
    setFollowCourier(false);
    setIsPinningEntrance(true);
    miniMapAnchorRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'nearest',
    });
  };

  const handleSelectEntrancePin = (pt: LatLngPoint) => {
    const normalized = normalizeEntrancePin(pt);
    if (!normalized) return;
    setEntrancePinDraft(normalized);
    setIsPinningEntrance(false);
  };

  const handleSaveDeliveryNotes = async (
    nextNotes: string,
    nextPhone: string,
    nextPhotoConfirmation: boolean,
    nextDoorPhotos: string[],
    nextRingDoorbell: boolean,
    nextEntrancePin: LatLngPoint | null,
    nextSaveAsDefault = false,
    nextSmsUpdates = false
  ) => {
    if (!onUpdateDeliveryNotes || savingNotes) return;
    setSavingNotes(true);
    try {
      const cleanedPhotos = nextDoorPhotos
        .map((u) => u.trim())
        .filter((u) => u.startsWith('data:image/'))
        .slice(0, MAX_DOOR_PHOTOS);
      const cleanedPin = normalizeEntrancePin(nextEntrancePin);
      await onUpdateDeliveryNotes(
        activeOrder.orderNumber,
        nextNotes,
        nextPhone,
        nextPhotoConfirmation,
        cleanedPhotos[0] ?? '',
        nextRingDoorbell,
        cleanedPhotos,
        cleanedPin,
        nextSaveAsDefault,
        nextSmsUpdates
      );
      setDeliveryNotesDraft(nextNotes.trim().slice(0, 240));
      setDeliveryPhoneDraft(nextPhone.trim().slice(0, 32));
      setPhotoConfirmationDraft(nextPhotoConfirmation);
      setRingDoorbellDraft(nextRingDoorbell);
      setSmsUpdatesDraft(nextSmsUpdates);
      setDeliveryPhotosDraft(cleanedPhotos);
      setEntrancePinDraft(cleanedPin);
      setIsPinningEntrance(false);
      setDoorPhotoError(null);
      if (cleanedPhotos.length === 0) {
        setPhotoModalState((prev) => (prev?.source === 'draft' ? null : prev));
      }
      if (nextSmsUpdates && nextPhone.trim()) {
        void triggerCourierSmsDispatch(nextPhone.trim());
      } else if (!nextSmsUpdates) {
        setSmsDispatchState({ sending: false });
      }
      setNotesJustSavedAsDefault(nextSaveAsDefault);
      setNotesJustSaved(true);
      if (notesSavedTimerRef.current !== null) {
        window.clearTimeout(notesSavedTimerRef.current);
      }
      notesSavedTimerRef.current = window.setTimeout(() => {
        setNotesJustSaved(false);
        setNotesJustSavedAsDefault(false);
        notesSavedTimerRef.current = null;
      }, 2800);
    } finally {
      setSavingNotes(false);
    }
  };

  const stripQuickPhrase = (text: string, phrase: string): string => {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = new RegExp(`(?:\\.\\s*)?${escaped}(?:\\.\\s*)?`, 'i');
    return text
      .replace(pattern, '. ')
      .replace(/^\.\s*|\.\s*$/g, '')
      .replace(/\.\s*\./g, '.')
      .trim();
  };

  const handleApplyQuickNote = (preset: string) => {
    const normalizedLower = preset.toLowerCase();
    const isCurrentlyIncluded = deliveryNotesDraft
      .toLowerCase()
      .includes(normalizedLower);

    // Keep "Ring doorbell" / "Don't ring bell" chips synced with the doorbell arrival toggle
    if (normalizedLower === 'ring doorbell') {
      setRingDoorbellDraft(!isCurrentlyIncluded);
    } else if (normalizedLower === "don't ring bell" && !isCurrentlyIncluded) {
      setRingDoorbellDraft(false);
    }

    setDeliveryNotesDraft((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return preset;
      const escaped = preset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existingPattern = new RegExp(`(?:\\.\\s*)?${escaped}(?:\\.\\s*)?`, 'i');
      if (existingPattern.test(trimmed)) {
        return stripQuickPhrase(trimmed, preset);
      }

      let base = trimmed;
      if (normalizedLower === 'ring doorbell') {
        base = stripQuickPhrase(base, "Don't ring bell");
      } else if (normalizedLower === "don't ring bell") {
        base = stripQuickPhrase(base, 'Ring doorbell');
      }

      const combined = base ? `${base}. ${preset}` : preset;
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
                <div
                  className={`order-tracking-map-shell${isPinningEntrance ? ' is-pinning-entrance' : ''}`}
                >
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

                  {isPinningEntrance && (
                    <div
                      className="order-map-pinning-banner"
                      role="status"
                      data-testid="order-map-pinning-banner"
                    >
                      <Crosshair size={12} aria-hidden="true" />
                      <span>Tap map to pin exact entrance</span>
                      <button
                        type="button"
                        className="order-map-pinning-cancel"
                        onClick={() => setIsPinningEntrance(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}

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
                      onClick={(ev) => {
                        if (!isPinningEntrance) return;
                        const pt = toLatLngPoint(ev.detail?.latLng);
                        if (pt) {
                          handleSelectEntrancePin(pt);
                        }
                      }}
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
                        smsStatusUpdatesEnabled={savedSmsUpdates}
                        deliveryPhotoDataUrls={
                          savedDeliveryPhotos.length > 0
                            ? savedDeliveryPhotos
                            : undefined
                        }
                        entrancePin={normalizedDraftPin}
                        isPinningEntrance={isPinningEntrance}
                        isLiveActive={isLiveCourierActive}
                        isLivePaused={isLivePaused}
                        followCourier={followCourier}
                        fitTrigger={fitTrigger}
                        onRouteMetrics={setRouteMetrics}
                        onTelemetryUpdate={setLiveTelemetry}
                        onRoutePathChange={setLiveRoutePath}
                        onPreviewPhoto={(idx) => openPhotoModal('readonly', idx)}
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
                  {normalizedDraftPin && (
                    <span>
                      <i className="legend-swatch is-delivered" aria-hidden="true" />
                      Exact Entrance
                    </span>
                  )}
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
                    if (canSubmitDeliveryNotes) {
                      void handleSaveDeliveryNotes(
                        deliveryNotesDraft,
                        deliveryPhoneDraft,
                        photoConfirmationDraft,
                        deliveryPhotosDraft,
                        ringDoorbellDraft,
                        normalizedDraftPin,
                        saveAsDefaultDraft,
                        smsUpdatesDraft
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
                        {notesJustSavedAsDefault
                          ? 'Saved & set as default'
                          : 'Sent to courier'}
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
                        ref={deliveryPhoneInputRef}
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
                    className="order-quick-notes-bar"
                    role="group"
                    aria-label="Preset delivery note quick-chips"
                    data-testid="order-delivery-quick-chips"
                  >
                    <div className="order-quick-notes-head">
                      <span className="order-quick-notes-kicker">
                        <MessageSquareText size={11} aria-hidden="true" />
                        <span>Quick delivery presets</span>
                        {(() => {
                          const selectedCount = QUICK_DELIVERY_NOTES.filter((p) =>
                            deliveryNotesDraft
                              .toLowerCase()
                              .includes(p.value.toLowerCase())
                          ).length;
                          return selectedCount > 0 ? (
                            <span className="order-quick-notes-count tabular-nums">
                              {selectedCount} selected
                            </span>
                          ) : null;
                        })()}
                      </span>
                      {deliveryNotesDraft.trim().length > 0 && (
                        <button
                          type="button"
                          className="order-quick-notes-clear"
                          data-testid="order-quick-notes-clear-btn"
                          onClick={() => setDeliveryNotesDraft('')}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                    <div className="order-delivery-notes-chips">
                      {QUICK_DELIVERY_NOTES.map((preset) => {
                        const isIncluded = deliveryNotesDraft
                          .toLowerCase()
                          .includes(preset.value.toLowerCase());
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            aria-pressed={isIncluded}
                            className={`order-delivery-note-chip is-quick-preset${isIncluded ? ' is-selected' : ''}`}
                            data-testid={`quick-note-chip-${preset.id}`}
                            onClick={() => handleApplyQuickNote(preset.value)}
                            title={
                              isIncluded
                                ? `Remove "${preset.value}"`
                                : `Add "${preset.value}"`
                            }
                          >
                            {isIncluded ? (
                              <Check
                                size={10}
                                className="order-note-chip-check"
                                aria-hidden="true"
                              />
                            ) : preset.kind === 'bell' ? (
                              <BellRing size={10} aria-hidden="true" />
                            ) : preset.kind === 'code' ? (
                              <KeyRound size={10} aria-hidden="true" />
                            ) : preset.kind === 'call' ? (
                              <PhoneCall size={10} aria-hidden="true" />
                            ) : preset.kind === 'door' || preset.kind === 'reception' ? (
                              <Package size={10} aria-hidden="true" />
                            ) : (
                              <Plus size={10} aria-hidden="true" />
                            )}
                            <span
                              className={
                                preset.kind === 'code' ? 'tabular-nums' : undefined
                              }
                            >
                              {preset.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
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

                    <div
                      className={`order-delivery-sms-card${smsUpdatesDraft ? ' is-checked' : ''}`}
                    >
                      <div className="order-delivery-sms-row">
                        <label
                          htmlFor={`order-sms-updates-${activeOrder.orderNumber}`}
                          className="order-delivery-sms-toggle"
                        >
                          <span className="order-delivery-sms-icon" aria-hidden="true">
                            <Smartphone size={13} />
                          </span>
                          <span className="order-delivery-sms-copy">
                            <span className="order-delivery-sms-title-row">
                              <strong>SMS status updates</strong>
                              {smsUpdatesDraft && normalizedDraftPhone && (
                                <span className="order-delivery-sms-pill">Live SMS</span>
                              )}
                            </span>
                            <span
                              className={
                                smsUpdatesDraft && !normalizedDraftPhone
                                  ? 'order-delivery-sms-hint-warn'
                                  : undefined
                              }
                            >
                              {smsUpdatesDraft
                                ? normalizedDraftPhone
                                  ? `Dispatch, en route & arrival texts to ${normalizedDraftPhone}`
                                  : 'Enter your mobile number to receive courier dispatch texts'
                                : 'Receive real-time courier dispatch & arrival text messages'}
                            </span>
                          </span>
                          <span className="order-delivery-sms-switch-wrap">
                            <input
                              id={`order-sms-updates-${activeOrder.orderNumber}`}
                              type="checkbox"
                              role="switch"
                              aria-checked={smsUpdatesDraft}
                              className="order-delivery-sms-switch-input"
                              data-testid="order-sms-updates-toggle"
                              checked={smsUpdatesDraft}
                              onChange={(e) => handleToggleSmsUpdates(e.target.checked)}
                            />
                            <span
                              className={`order-delivery-sms-switch-track${smsUpdatesDraft ? ' is-on' : ''}`}
                              aria-hidden="true"
                            >
                              <span className="order-delivery-sms-switch-thumb">
                                <svg
                                  className="order-delivery-sms-switch-check"
                                  viewBox="0 0 12 12"
                                  fill="none"
                                  aria-hidden="true"
                                >
                                  <path
                                    d="M2.5 6.2L4.9 8.6L9.5 3.6"
                                    stroke="currentColor"
                                    strokeWidth="1.9"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              </span>
                            </span>
                          </span>
                        </label>

                        {smsUpdatesDraft && (() => {
                          const phoneDigits = normalizedDraftPhone.replace(/\D/g, '').length;
                          const isPhoneValid = phoneDigits >= 7;
                          const isPhoneIncomplete =
                            normalizedDraftPhone.length > 0 && !isPhoneValid;
                          const showInlineAutofill =
                            !normalizedDraftPhone && Boolean(fallbackProfilePhone);

                          return (
                            <div
                              className={`order-delivery-sms-inline-phone${isPhoneValid ? ' is-valid' : ''}${isPhoneIncomplete ? ' is-incomplete' : ''}`}
                              data-testid="order-sms-inline-phone-wrap"
                            >
                              <PhoneCall
                                size={12}
                                className="order-delivery-sms-inline-phone-icon"
                                aria-hidden="true"
                              />
                              <input
                                ref={smsInlinePhoneInputRef}
                                id={`order-sms-inline-phone-${activeOrder.orderNumber}`}
                                type="tel"
                                inputMode="tel"
                                autoComplete="tel"
                                maxLength={24}
                                className={`order-delivery-sms-inline-phone-input tabular-nums${showInlineAutofill ? ' has-autofill' : ''}${isPhoneValid ? ' has-valid-icon' : ''}`}
                                data-testid="order-sms-inline-phone-input"
                                aria-label="Mobile number for SMS status updates"
                                aria-invalid={isPhoneIncomplete || undefined}
                                placeholder="+1 (555) 234-5678"
                                value={deliveryPhoneDraft}
                                onChange={(e) => {
                                  setDeliveryPhoneDraft(e.target.value);
                                  if (smsDispatchState.error) {
                                    setSmsDispatchState((prev) => ({
                                      ...prev,
                                      error: undefined,
                                    }));
                                  }
                                }}
                              />
                              {isPhoneValid && (
                                <span
                                  className="order-delivery-sms-inline-valid"
                                  aria-hidden="true"
                                  title="Mobile number ready for SMS updates"
                                >
                                  <Check size={11} />
                                </span>
                              )}
                              {showInlineAutofill && fallbackProfilePhone && (
                                <button
                                  type="button"
                                  className="order-delivery-sms-inline-autofill"
                                  onClick={() =>
                                    setDeliveryPhoneDraft(fallbackProfilePhone)
                                  }
                                  title={`Use saved phone ${fallbackProfilePhone}`}
                                >
                                  Use saved
                                </button>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      <div
                        className={`order-delivery-sms-details-collapse${smsUpdatesDraft ? ' is-open' : ''}`}
                        aria-hidden={!smsUpdatesDraft}
                      >
                        <div className="order-delivery-sms-details-inner">
                          {smsUpdatesDraft && (
                            <div className="order-delivery-sms-details">
                              <div className="order-delivery-sms-milestones-row">
                                <div
                                  className="order-delivery-sms-milestones"
                                  aria-label="SMS alert milestones"
                                >
                                  {[
                                    { label: 'Dispatched', step: 1 },
                                    { label: 'En route', step: 2 },
                                    { label: 'Arriving', step: 3 },
                                    { label: 'Delivered', step: 4 },
                                  ].map((m) => (
                                    <span
                                      key={m.label}
                                      className={`order-delivery-sms-milestone${effectiveStep >= m.step ? ' is-active' : ''}`}
                                    >
                                      {m.label}
                                    </span>
                                  ))}
                                </div>
                                <button
                                  type="button"
                                  className="order-delivery-sms-test-btn"
                                  data-testid="order-sms-test-btn"
                                  disabled={smsDispatchState.sending || savingNotes}
                                  onClick={() =>
                                    void triggerCourierSmsDispatch(deliveryPhoneDraft)
                                  }
                                >
                                  {smsDispatchState.sending
                                    ? 'Sending…'
                                    : 'Send test SMS'}
                                </button>
                              </div>

                              {smsDispatchState.error && (
                                <span
                                  className="order-delivery-sms-error"
                                  role="alert"
                                >
                                  {smsDispatchState.error}
                                </span>
                              )}

                              {smsDispatchState.messageBody && (
                                <div
                                  className="order-delivery-sms-preview"
                                  role="status"
                                  data-testid="order-sms-preview-bubble"
                                >
                                  <span className="order-delivery-sms-preview-meta">
                                    {smsDispatchState.mode === 'live_twilio'
                                      ? `SMS sent to ${smsDispatchState.to}`
                                      : `SMS alert queued for ${smsDispatchState.to}`}
                                  </span>
                                  <p>{smsDispatchState.messageBody}</p>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Interactive Pin Exact Entrance on Map Control */}
                  <div className="order-delivery-entrance-pin-block">
                    {isPinningEntrance ? (
                      <div
                        className="order-delivery-entrance-pin-card is-pinning"
                        role="status"
                        data-testid="order-pin-entrance-active"
                      >
                        <span
                          className="order-delivery-entrance-pin-icon is-pinning"
                          aria-hidden="true"
                        >
                          <Crosshair size={14} />
                        </span>
                        <div className="order-delivery-entrance-pin-copy">
                          <strong>Tap map or mini-map to place pin</strong>
                          <span>
                            Click your exact door, side gate, or drop-off entrance
                          </span>
                        </div>
                        <button
                          type="button"
                          className="order-delivery-entrance-cancel-btn"
                          data-testid="order-pin-entrance-cancel"
                          onClick={() => setIsPinningEntrance(false)}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : normalizedDraftPin ? (
                      <div
                        className="order-delivery-entrance-pin-card is-pinned"
                        data-testid="order-pin-entrance-summary"
                      >
                        <span
                          className="order-delivery-entrance-pin-icon is-pinned"
                          aria-hidden="true"
                        >
                          <MapPin size={14} />
                        </span>
                        <div className="order-delivery-entrance-pin-copy">
                          <div className="order-delivery-entrance-pin-title-row">
                            <strong>Exact entrance pinned</strong>
                            {!areEntrancePinsEqual(
                              normalizedDraftPin,
                              savedEntrancePin
                            ) && (
                              <span className="order-delivery-gallery-pending">
                                Unsaved
                              </span>
                            )}
                          </div>
                          <code className="order-delivery-entrance-coords tabular-nums">
                            {formatCoordinates(normalizedDraftPin)}
                          </code>
                        </div>
                        <div className="order-delivery-entrance-pin-actions">
                          <button
                            type="button"
                            className="order-delivery-door-action-btn"
                            data-testid="order-pin-entrance-btn"
                            disabled={savingNotes}
                            onClick={handleStartPinningEntrance}
                          >
                            Move pin
                          </button>
                          <button
                            type="button"
                            className="order-delivery-entrance-remove-btn"
                            data-testid="order-pin-entrance-remove"
                            disabled={savingNotes}
                            onClick={() => setEntrancePinDraft(null)}
                            aria-label="Remove pinned entrance"
                            title="Remove entrance pin"
                          >
                            <Trash2 size={12} aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="order-delivery-entrance-pin-btn"
                        data-testid="order-pin-entrance-btn"
                        disabled={savingNotes}
                        onClick={handleStartPinningEntrance}
                      >
                        <span
                          className="order-delivery-entrance-pin-icon"
                          aria-hidden="true"
                        >
                          <MapPin size={14} />
                        </span>
                        <span className="order-delivery-entrance-pin-copy">
                          <strong>Pin exact entrance on map</strong>
                          <span>
                            Mark your exact front door, side gate, or lobby entrance
                          </span>
                        </span>
                        <span className="order-delivery-entrance-pill">
                          <Crosshair size={11} aria-hidden="true" />
                          <span>Drop pin</span>
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Interactive Front Door / Gate Photo Thumbnail Gallery */}
                  <div
                    className={`order-delivery-door-photo-block${isDoorPhotoDragOver ? ' is-drag-over' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDoorPhotoDragOver(true);
                    }}
                    onDragLeave={() => setIsDoorPhotoDragOver(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDoorPhotoDragOver(false);
                      void handleDoorPhotoFiles(e.dataTransfer.files);
                    }}
                  >
                    <input
                      ref={doorPhotoInputRef}
                      id={`order-door-photo-${activeOrder.orderNumber}`}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                      className="order-delivery-door-file-input"
                      data-testid="order-door-photo-input"
                      onChange={(e) => void handleDoorPhotoFiles(e.target.files)}
                    />

                    {deliveryPhotosDraft.length > 0 ? (
                      <div
                        className="order-delivery-gallery-card"
                        data-testid="order-door-photo-gallery"
                      >
                        <div className="order-delivery-gallery-head">
                          <div className="order-delivery-gallery-title">
                            <strong>Door / gate photo gallery</strong>
                            <span className="order-delivery-gallery-count tabular-nums">
                              {deliveryPhotosDraft.length}/{MAX_DOOR_PHOTOS}
                            </span>
                            {!arePhotoArraysEqual(
                              normalizedDraftPhotos,
                              savedDeliveryPhotos
                            ) && (
                              <span className="order-delivery-gallery-pending">
                                Unsaved
                              </span>
                            )}
                          </div>
                          <div className="order-delivery-gallery-head-actions">
                            {deliveryPhotosDraft.length < MAX_DOOR_PHOTOS && (
                              <button
                                type="button"
                                className="order-delivery-door-action-btn"
                                disabled={doorPhotoUploading || savingNotes}
                                onClick={() => doorPhotoInputRef.current?.click()}
                              >
                                {doorPhotoUploading ? 'Adding…' : '+ Add'}
                              </button>
                            )}
                            {deliveryPhotosDraft.length > 1 && (
                              <button
                                type="button"
                                className="order-delivery-gallery-clear-link"
                                disabled={doorPhotoUploading || savingNotes}
                                onClick={() => {
                                  setDeliveryPhotosDraft([]);
                                  setPhotoModalState((prev) =>
                                    prev?.source === 'draft' ? null : prev
                                  );
                                  setDoorPhotoError(null);
                                }}
                              >
                                Remove all
                              </button>
                            )}
                          </div>
                        </div>

                        <div
                          className="order-delivery-gallery-strip"
                          role="list"
                          aria-label="Attached front door and gate photo thumbnails"
                        >
                          {deliveryPhotosDraft.map((photoSrc, idx) => {
                            const isPreviewing =
                              photoModalState?.source === 'draft' &&
                              photoModalState.index === idx;
                            return (
                              <div
                                key={`door-thumb-${idx}`}
                                role="listitem"
                                className={`order-delivery-gallery-item${isPreviewing ? ' is-selected' : ''}`}
                                data-testid={`order-door-photo-thumb-${idx}`}
                              >
                                <button
                                  type="button"
                                  className="order-delivery-gallery-thumb-btn"
                                  onClick={() => openPhotoModal('draft', idx)}
                                  aria-label={`Open full preview modal for door photo ${idx + 1} of ${deliveryPhotosDraft.length}`}
                                  aria-haspopup="dialog"
                                  title={`Inspect photo #${idx + 1} in modal`}
                                >
                                  <img
                                    src={photoSrc}
                                    alt={`Front door or gate reference ${idx + 1}`}
                                    className="order-delivery-door-thumb"
                                  />
                                  <span
                                    className="order-delivery-gallery-index tabular-nums"
                                    aria-hidden="true"
                                  >
                                    {idx + 1}
                                  </span>
                                  <span
                                    className="order-delivery-door-thumb-zoom"
                                    aria-hidden="true"
                                  >
                                    <ZoomIn size={10} />
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  className="order-delivery-gallery-item-remove"
                                  data-testid={`order-door-photo-remove-${idx}`}
                                  disabled={doorPhotoUploading || savingNotes}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleRemoveDraftDoorPhoto(idx);
                                  }}
                                  aria-label={`Remove door photo ${idx + 1}`}
                                  title="Remove photo"
                                >
                                  <X size={10} aria-hidden="true" />
                                </button>
                              </div>
                            );
                          })}

                          {deliveryPhotosDraft.length < MAX_DOOR_PHOTOS && (
                            <button
                              type="button"
                              className="order-delivery-gallery-add-tile"
                              data-testid="order-door-photo-add-tile"
                              disabled={doorPhotoUploading || savingNotes}
                              onClick={() => doorPhotoInputRef.current?.click()}
                              aria-label="Add another front door or gate photo"
                              title="Add another photo"
                            >
                              <Plus size={14} aria-hidden="true" />
                              <span>Add</span>
                            </button>
                          )}
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className={`order-delivery-door-upload-btn${isDoorPhotoDragOver ? ' is-drag-over' : ''}`}
                        data-testid="order-door-photo-upload-btn"
                        disabled={doorPhotoUploading || savingNotes}
                        onClick={() => doorPhotoInputRef.current?.click()}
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
                              ? 'Optimizing photos…'
                              : 'Attach front door or gate photos'}
                          </strong>
                          <span>
                            Add up to {MAX_DOOR_PHOTOS} JPG, PNG, or WebP photos to preview before sending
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

                  {/* Save as Default Delivery Instructions for Future Orders */}
                  <div className="order-delivery-default-block">
                    <label
                      htmlFor={`order-save-default-instructions-${activeOrder.orderNumber}`}
                      className={`order-delivery-default-toggle${saveAsDefaultDraft ? ' is-checked' : ''}${draftMatchesSavedDefault ? ' is-synced' : ''}`}
                    >
                      <input
                        id={`order-save-default-instructions-${activeOrder.orderNumber}`}
                        type="checkbox"
                        className="order-delivery-photo-checkbox"
                        data-testid="order-save-default-instructions-checkbox"
                        checked={saveAsDefaultDraft}
                        onChange={(e) => setSaveAsDefaultDraft(e.target.checked)}
                      />
                      <span
                        className="order-delivery-default-icon"
                        aria-hidden="true"
                      >
                        <BookmarkCheck size={13} />
                      </span>
                      <span className="order-delivery-default-copy">
                        <span className="order-delivery-default-title-row">
                          <strong>Save as default delivery instructions</strong>
                          {draftMatchesSavedDefault && (
                            <span className="order-delivery-default-badge">
                              Default active
                            </span>
                          )}
                        </span>
                        <span>
                          Automatically apply these notes &amp; preferences to future orders
                        </span>
                      </span>
                    </label>

                    {hasSavedDefaultInstructions && !draftMatchesSavedDefault && (
                      <button
                        type="button"
                        className="order-delivery-apply-default-btn"
                        data-testid="order-apply-default-instructions-btn"
                        disabled={savingNotes}
                        onClick={handleApplySavedDefaultInstructions}
                      >
                        <BookmarkCheck size={11} aria-hidden="true" />
                        <span>Apply saved default instructions to this order</span>
                      </button>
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
                            void handleSaveDeliveryNotes(
                              '',
                              '',
                              false,
                              [],
                              false,
                              null,
                              false,
                              false
                            )
                          }
                        >
                          Clear
                        </button>
                      )}
                      {(() => {
                        const isSaveButtonSuccess =
                          notesJustSaved && !savingNotes && !isDeliveryNotesDirty;
                        return (
                          <button
                            type="submit"
                            className={`order-delivery-notes-save-btn${isSaveButtonSuccess ? ' is-just-saved' : ''}`}
                            data-testid="order-delivery-notes-save"
                            disabled={
                              savingNotes ||
                              doorPhotoUploading ||
                              !canSubmitDeliveryNotes
                            }
                          >
                            {isSaveButtonSuccess ? (
                              <span
                                className="order-delivery-save-check-wrap"
                                aria-hidden="true"
                              >
                                <svg
                                  className="order-delivery-save-check-svg"
                                  viewBox="0 0 14 14"
                                  fill="none"
                                >
                                  <circle
                                    className="order-delivery-save-check-ring"
                                    cx="7"
                                    cy="7"
                                    r="6"
                                    stroke="currentColor"
                                    strokeWidth="1.35"
                                  />
                                  <path
                                    className="order-delivery-save-check-path"
                                    d="M4.2 7.2L6.1 9.1L9.9 5.1"
                                    stroke="currentColor"
                                    strokeWidth="1.7"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              </span>
                            ) : (
                              <Send size={12} aria-hidden="true" />
                            )}
                            <span>
                              {savingNotes
                                ? 'Sending…'
                                : isSaveButtonSuccess
                                  ? hasSavedDeliveryDetails
                                    ? 'Updated'
                                    : 'Cleared'
                                  : hasSavedDeliveryDetails
                                    ? 'Update Details'
                                    : 'Send to Courier'}
                            </span>
                          </button>
                        );
                      })()}
                    </div>
                  </div>
                </form>

                <div ref={miniMapAnchorRef} className="order-minimap-anchor">
                  <DropoffRouteMiniMap
                    orderNumber={activeOrder.orderNumber}
                    statusStep={effectiveStep}
                    origin={resolvedOriginPoint}
                    destination={destinationGeo?.location ?? null}
                    routePath={liveRoutePath}
                    liveTelemetry={liveTelemetry}
                    isLivePaused={isLivePaused}
                    courierName={courierProfile.name}
                    pinnedDropoff={normalizedDraftPin}
                    onPinnedDropoffChange={(pin) => {
                      setEntrancePinDraft(normalizeEntrancePin(pin));
                      if (pin) setIsPinningEntrance(false);
                    }}
                    isPinningMode={isPinningEntrance}
                    onExitPinningMode={() => setIsPinningEntrance(false)}
                    onInsertCoordinates={handleApplyQuickNote}
                  />
                </div>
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
                  {savedSmsUpdates && (
                    <span>Real-time SMS courier updates enabled</span>
                  )}
                  {savedEntrancePin && (
                    <span className="tabular-nums">
                      Exact entrance pin: {formatCoordinates(savedEntrancePin)}
                    </span>
                  )}
                  {savedDeliveryNotes && <span>{savedDeliveryNotes}</span>}
                  {savedDeliveryPhotos.length > 0 && (
                    <div className="order-delivery-readonly-gallery">
                      <div className="order-delivery-readonly-thumbs">
                        {savedDeliveryPhotos.map((src, idx) => {
                          const isModalOpenHere =
                            photoModalState?.source === 'readonly' &&
                            photoModalState.index === idx;
                          return (
                            <button
                              key={`readonly-photo-${idx}`}
                              type="button"
                              className={`order-delivery-readonly-thumb-btn${isModalOpenHere ? ' is-selected' : ''}`}
                              onClick={() => openPhotoModal('readonly', idx)}
                              aria-label={`Open full preview modal for door photo ${idx + 1}`}
                              aria-haspopup="dialog"
                              title={`Inspect photo #${idx + 1} in modal`}
                            >
                              <img
                                src={src}
                                alt={`Front door or gate reference ${idx + 1}`}
                              />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          {/* Live Courier Handoff PIN & Proof-of-Delivery Timeline */}
          {(effectiveStep === 3 || effectiveStep === 4) && (() => {
            const hash = activeOrder.orderNumber
              .split('')
              .reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
            const handoffPin = String(1000 + (hash % 9000));
            const existingIssue = reportedIssues[activeOrder.orderNumber];
            const isDeliveredView = effectiveStep === 4;
            const proofMilestones = [
              {
                label: 'Hub Dispatched',
                meta: 'Sealed & thermal-checked',
                done: true,
              },
              {
                label: 'Out for Delivery',
                meta: `Courier ${courierProfile.name.split(' ')[0]} assigned`,
                done: true,
              },
              {
                label: isDeliveredView ? 'Doorstep Handoff' : 'Scheduled Handoff',
                meta: activeOrder.scheduledDropOffSlot
                  ? `${activeOrder.scheduledDropOffSlot}${activeOrder.scheduledDropOffSpot ? ` · ${activeOrder.scheduledDropOffSpot}` : ''}`
                  : isDeliveredView
                    ? 'Left at shipping address'
                    : `Est. arrival ${countdownEtaClock}`,
                done: isDeliveredView,
              },
              {
                label: 'Proof of Delivery',
                meta:
                  savedDeliveryPhotos.length > 0
                    ? `${savedDeliveryPhotos.length} photo${savedDeliveryPhotos.length > 1 ? 's' : ''} attached`
                    : isDeliveredView
                      ? 'Verified via handoff PIN'
                      : 'Pending drop-off confirmation',
                done: isDeliveredView || savedDeliveryPhotos.length > 0,
              },
            ];

            const handleSubmitIssue = (e: React.FormEvent) => {
              e.preventDefault();
              const nextEntry = {
                reason: issueReason,
                details: issueDetails.trim(),
                reportedAt: new Date().toLocaleTimeString('en-US', {
                  hour: 'numeric',
                  minute: '2-digit',
                }),
              };
              const nextMap = {
                ...reportedIssues,
                [activeOrder.orderNumber]: nextEntry,
              };
              setReportedIssues(nextMap);
              setIssueSheetOpen(false);
              setIssueDetails('');
              try {
                window.localStorage.setItem(
                  'wh_order_issues_v1',
                  JSON.stringify(nextMap)
                );
              } catch {
                // Ignore storage quota errors
              }
            };

            return (
              <div
                className={`order-pod-card${isDeliveredView ? ' is-delivered' : ''}`}
                data-testid="order-pod-timeline-card"
              >
                <div className="order-pod-head">
                  <div className="order-pod-head-left">
                    <span className="order-pod-icon" aria-hidden="true">
                      {isDeliveredView ? (
                        <PackageCheck size={16} />
                      ) : (
                        <ShieldCheck size={16} />
                      )}
                    </span>
                    <div>
                      <strong>
                        {isDeliveredView
                          ? 'Proof of Delivery Timeline'
                          : 'Courier Handoff Status'}
                      </strong>
                      <span>
                        {isDeliveredView
                          ? `Verified drop-off for #${activeOrder.orderNumber}`
                          : 'Share this PIN with your courier for secure handoff'}
                      </span>
                    </div>
                  </div>
                  <div className="order-pod-pin-badge tabular-nums">
                    <span className="order-pod-pin-label">Handoff PIN</span>
                    <strong>{handoffPin}</strong>
                  </div>
                </div>

                <div className="order-pod-milestones" role="list">
                  {proofMilestones.map((m, idx) => (
                    <div
                      key={m.label}
                      role="listitem"
                      className={`order-pod-step${m.done ? ' is-done' : ''}`}
                    >
                      <span className="order-pod-step-dot" aria-hidden="true">
                        {m.done ? <Check size={11} /> : idx + 1}
                      </span>
                      <div className="order-pod-step-copy">
                        <strong>{m.label}</strong>
                        <span>{m.meta}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {savedDeliveryPhotos.length > 0 && (
                  <div className="order-pod-photo-row">
                    <button
                      type="button"
                      className="order-pod-photo-thumb"
                      onClick={() => openPhotoModal('readonly', 0)}
                      aria-label="Open proof of delivery photo preview"
                    >
                      <img
                        src={savedDeliveryPhotos[0]}
                        alt="Proof of delivery"
                      />
                    </button>
                    <div className="order-pod-photo-copy">
                      <strong>Drop-off Photo Logged</strong>
                      <span>
                        Tap to inspect in full zoom preview
                        {savedDeliveryPhotos.length > 1
                          ? ` (+${savedDeliveryPhotos.length - 1} more)`
                          : ''}
                      </span>
                    </div>
                  </div>
                )}

                <div className="order-pod-actions">
                  {onReorderItems && (
                    <button
                      type="button"
                      className="order-pod-action-btn is-primary"
                      data-testid="order-pod-reorder-btn"
                      onClick={() =>
                        onReorderItems(
                          activeOrder.items,
                          activeOrder.orderNumber
                        )
                      }
                    >
                      <ShoppingBag size={13} aria-hidden="true" />
                      <span>Reorder Items</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className={`order-pod-action-btn${existingIssue ? ' is-reported' : ''}`}
                    data-testid="order-pod-report-btn"
                    onClick={() => setIssueSheetOpen((v) => !v)}
                  >
                    {existingIssue ? (
                      <>
                        <CheckCircle2 size={13} aria-hidden="true" />
                        <span>Issue Reported · {existingIssue.reason}</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle size={13} aria-hidden="true" />
                        <span>Report an Issue</span>
                      </>
                    )}
                  </button>
                </div>

                {issueSheetOpen && (
                  <form
                    className="order-pod-issue-form"
                    onSubmit={handleSubmitIssue}
                  >
                    <div className="order-pod-issue-chips" role="group" aria-label="Issue category">
                      {[
                        'Damaged vessel',
                        'Missing item',
                        'Wrong drop-off',
                        'Late delivery',
                      ].map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          className={`order-pod-issue-chip${issueReason === reason ? ' is-active' : ''}`}
                          onClick={() => setIssueReason(reason)}
                        >
                          {reason}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      maxLength={180}
                      className="order-pod-issue-input"
                      placeholder="Optional note for Waterholic concierge..."
                      value={issueDetails}
                      onChange={(e) => setIssueDetails(e.target.value)}
                    />
                    <div className="order-pod-issue-footer">
                      <button
                        type="button"
                        className="order-pod-issue-cancel"
                        onClick={() => setIssueSheetOpen(false)}
                      >
                        Cancel
                      </button>
                      <button type="submit" className="order-pod-issue-submit">
                        Submit Issue Report
                      </button>
                    </div>
                  </form>
                )}
              </div>
            );
          })()}
        </>
      )}

      {photoModalState &&
        typeof document !== 'undefined' &&
        (() => {
          const modalPhotos =
            photoModalState.source === 'draft'
              ? deliveryPhotosDraft
              : savedDeliveryPhotos;
          const activeSrc = modalPhotos[photoModalState.index];
          if (!activeSrc) return null;
          const isUnsavedDraft =
            photoModalState.source === 'draft' &&
            !arePhotoArraysEqual(normalizedDraftPhotos, savedDeliveryPhotos);
          const zoomPercent = Math.round(photoModalZoom * 100);

          return createPortal(
            <div
              className="order-photo-modal-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label={`Delivery instruction photo ${photoModalState.index + 1} of ${modalPhotos.length}`}
              data-testid="order-photo-preview-modal"
              onClick={closePhotoModal}
            >
              <div
                className="order-photo-modal-dialog"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="order-photo-modal-head">
                  <div className="order-photo-modal-title-group">
                    <span className="order-photo-modal-badge">
                      <Camera size={13} aria-hidden="true" />
                      <span>Delivery Photo</span>
                    </span>
                    <span className="order-photo-modal-counter tabular-nums">
                      {photoModalState.index + 1} / {modalPhotos.length}
                    </span>
                    <span
                      className={`order-photo-modal-state-pill${isUnsavedDraft ? ' is-pending' : ''}`}
                    >
                      {isUnsavedDraft ? 'Unsaved draft' : 'Shared with courier'}
                    </span>
                  </div>

                  <div className="order-photo-modal-tools">
                    <button
                      type="button"
                      className="order-photo-modal-tool-btn"
                      data-testid="order-photo-modal-zoom-out"
                      disabled={photoModalZoom <= 1}
                      onClick={() =>
                        setPhotoModalZoom((z) => {
                          const next = Math.max(1, Number((z - 0.25).toFixed(2)));
                          if (next <= 1) setPhotoModalPan({ x: 0, y: 0 });
                          return next;
                        })
                      }
                      aria-label="Zoom out"
                      title="Zoom out (-)"
                    >
                      <ZoomOut size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="order-photo-modal-zoom-pill tabular-nums"
                      data-testid="order-photo-modal-zoom-reset"
                      onClick={() => {
                        setPhotoModalZoom(1);
                        setPhotoModalRotation(0);
                        setPhotoModalPan({ x: 0, y: 0 });
                      }}
                      title="Reset zoom and rotation (0)"
                    >
                      {zoomPercent}%
                    </button>
                    <button
                      type="button"
                      className="order-photo-modal-tool-btn"
                      data-testid="order-photo-modal-zoom-in"
                      disabled={photoModalZoom >= 2.5}
                      onClick={() =>
                        setPhotoModalZoom((z) =>
                          Math.min(2.5, Number((z + 0.25).toFixed(2)))
                        )
                      }
                      aria-label="Zoom in"
                      title="Zoom in (+)"
                    >
                      <ZoomIn size={15} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="order-photo-modal-tool-btn"
                      data-testid="order-photo-modal-rotate"
                      onClick={() =>
                        setPhotoModalRotation((deg) => (deg + 90) % 360)
                      }
                      aria-label="Rotate photo 90 degrees"
                      title="Rotate 90°"
                    >
                      <RotateCw size={15} aria-hidden="true" />
                    </button>
                    <button
                      ref={modalCloseBtnRef}
                      type="button"
                      className="order-photo-modal-close-btn"
                      data-testid="order-photo-modal-close"
                      onClick={closePhotoModal}
                      aria-label="Close photo preview modal"
                      title="Close (Esc)"
                    >
                      <X size={16} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div
                  className="order-photo-modal-stage"
                  data-lenis-prevent
                  onWheel={(e) => {
                    if (Math.abs(e.deltaY) < 4) return;
                    e.preventDefault();
                    const step = e.deltaY < 0 ? 0.2 : -0.2;
                    setPhotoModalZoom((z) => {
                      const next = Math.min(
                        2.5,
                        Math.max(1, Number((z + step).toFixed(2)))
                      );
                      if (next <= 1) setPhotoModalPan({ x: 0, y: 0 });
                      return next;
                    });
                  }}
                  onTouchStart={(e) => {
                    if (photoModalZoom > 1 || modalPhotos.length <= 1) return;
                    modalTouchStartXRef.current = e.touches[0]?.clientX ?? null;
                  }}
                  onTouchEnd={(e) => {
                    const startX = modalTouchStartXRef.current;
                    modalTouchStartXRef.current = null;
                    if (startX === null || photoModalZoom > 1 || modalPhotos.length <= 1) {
                      return;
                    }
                    const endX = e.changedTouches[0]?.clientX;
                    if (typeof endX !== 'number') return;
                    const deltaX = endX - startX;
                    if (Math.abs(deltaX) >= 42) {
                      stepPhotoModal(deltaX < 0 ? 1 : -1);
                    }
                  }}
                >
                  <img
                    src={activeSrc}
                    alt={`Uploaded delivery instruction photo ${photoModalState.index + 1}`}
                    draggable={false}
                    className={`order-photo-modal-img${photoModalZoom > 1 ? ' is-zoomed' : ''}${isModalDragging ? ' is-dragging' : ''}`}
                    style={{
                      transform: `translate(${photoModalPan.x}px, ${photoModalPan.y}px) scale(${photoModalZoom}) rotate(${photoModalRotation}deg)`,
                    }}
                    onPointerDown={(e) => {
                      if (photoModalZoom <= 1) return;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      modalPanStartRef.current = {
                        pointerX: e.clientX,
                        pointerY: e.clientY,
                        originX: photoModalPan.x,
                        originY: photoModalPan.y,
                        moved: false,
                      };
                      setIsModalDragging(true);
                    }}
                    onPointerMove={(e) => {
                      const drag = modalPanStartRef.current;
                      if (!drag) return;
                      const dx = e.clientX - drag.pointerX;
                      const dy = e.clientY - drag.pointerY;
                      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
                        drag.moved = true;
                      }
                      const maxOffset = Math.round((photoModalZoom - 1) * 180);
                      setPhotoModalPan({
                        x: Math.max(-maxOffset, Math.min(maxOffset, drag.originX + dx)),
                        y: Math.max(-maxOffset, Math.min(maxOffset, drag.originY + dy)),
                      });
                    }}
                    onPointerUp={(e) => {
                      const drag = modalPanStartRef.current;
                      if (drag?.moved) {
                        modalSuppressClickRef.current = true;
                      }
                      modalPanStartRef.current = null;
                      setIsModalDragging(false);
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    }}
                    onPointerCancel={() => {
                      modalPanStartRef.current = null;
                      setIsModalDragging(false);
                    }}
                    onClick={() => {
                      if (modalSuppressClickRef.current) {
                        modalSuppressClickRef.current = false;
                        return;
                      }
                      setPhotoModalZoom((z) => {
                        if (z > 1) {
                          setPhotoModalPan({ x: 0, y: 0 });
                          return 1;
                        }
                        return 1.75;
                      });
                    }}
                    title={
                      photoModalZoom > 1
                        ? 'Drag to pan · Click to fit screen'
                        : 'Click or scroll to zoom in'
                    }
                  />

                  {modalPhotos.length > 1 && (
                    <>
                      <button
                        type="button"
                        className="order-photo-modal-nav is-prev"
                        data-testid="order-photo-modal-prev"
                        onClick={() => stepPhotoModal(-1)}
                        aria-label="Previous delivery photo"
                      >
                        <ChevronLeft size={18} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="order-photo-modal-nav is-next"
                        data-testid="order-photo-modal-next"
                        onClick={() => stepPhotoModal(1)}
                        aria-label="Next delivery photo"
                      >
                        <ChevronRight size={18} aria-hidden="true" />
                      </button>
                    </>
                  )}
                </div>

                <div className="order-photo-modal-foot">
                  {modalPhotos.length > 1 && (
                    <div
                      className="order-photo-modal-filmstrip"
                      role="listbox"
                      aria-label="Switch uploaded delivery photo"
                    >
                      {modalPhotos.map((thumbSrc, idx) => {
                        const isActive = idx === photoModalState.index;
                        return (
                          <button
                            key={`modal-film-${idx}`}
                            type="button"
                            role="option"
                            aria-selected={isActive}
                            className={`order-photo-modal-film-btn${isActive ? ' is-active' : ''}`}
                            onClick={() => {
                              setPhotoModalZoom(1);
                              setPhotoModalRotation(0);
                              setPhotoModalPan({ x: 0, y: 0 });
                              setPhotoModalState((prev) =>
                                prev ? { ...prev, index: idx } : null
                              );
                            }}
                            aria-label={`View photo ${idx + 1}`}
                          >
                            <img
                              src={thumbSrc}
                              alt={`Thumbnail ${idx + 1}`}
                            />
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="order-photo-modal-meta-row">
                    <span className="order-photo-modal-caption">
                      {deliveryNotesDraft.trim()
                        ? `Note: ${deliveryNotesDraft.trim()}`
                        : 'Click photo to toggle zoom · Use arrow keys to switch'}
                    </span>
                    {photoModalState.source === 'draft' && (
                      <button
                        type="button"
                        className="order-photo-modal-remove-btn"
                        data-testid="order-photo-modal-remove"
                        disabled={doorPhotoUploading || savingNotes}
                        onClick={() =>
                          handleRemoveDraftDoorPhoto(photoModalState.index)
                        }
                      >
                        <Trash2 size={13} aria-hidden="true" />
                        <span>Remove photo</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>,
            document.body
          );
        })()}
    </section>
  );
}
