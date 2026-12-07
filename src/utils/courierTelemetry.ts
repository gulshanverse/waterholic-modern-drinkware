export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface CourierProfile {
  name: string;
  initials: string;
  vehicleType: string;
  vehiclePlate: string;
  carrierName: string;
  rating: string;
}

export interface SampledRoutePoint {
  position: LatLngPoint;
  heading: number;
  completedPath: LatLngPoint[];
  remainingPath: LatLngPoint[];
  totalDistanceMeters: number;
  coveredDistanceMeters: number;
  remainingDistanceMeters: number;
}

const EARTH_RADIUS_M = 6371000;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

export function haversineMeters(a: LatLngPoint, b: LatLngPoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function haversineKm(a: LatLngPoint, b: LatLngPoint): number {
  return haversineMeters(a, b) / 1000;
}

export function computeBearingDegrees(from: LatLngPoint, to: LatLngPoint): number {
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/**
 * Generates a gentle curved fallback path between origin and destination when
 * Google Routes / Directions APIs are unavailable on the active Maps key.
 */
export function buildGeodesicCurvePath(
  origin: LatLngPoint,
  destination: LatLngPoint,
  segments = 36
): LatLngPoint[] {
  const dLat = destination.lat - origin.lat;
  const dLng = destination.lng - origin.lng;
  const chord = Math.hypot(dLat, dLng) || 0.0001;

  // Perpendicular control point offset (~12% of chord length)
  const perpLat = (-dLng / chord) * chord * 0.12;
  const perpLng = (dLat / chord) * chord * 0.12;
  const ctrlLat = (origin.lat + destination.lat) / 2 + perpLat;
  const ctrlLng = (origin.lng + destination.lng) / 2 + perpLng;

  const points: LatLngPoint[] = [];
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const inv = 1 - t;
    const lat = inv * inv * origin.lat + 2 * inv * t * ctrlLat + t * t * destination.lat;
    const lng = inv * inv * origin.lng + 2 * inv * t * ctrlLng + t * t * destination.lng;
    points.push({ lat, lng });
  }
  return points;
}

/**
 * Computes a realistic nearby regional hub offset (~4.5 km away) if geocoding a
 * metro hub query does not return a distinct location.
 */
export function buildNearbyHubFallback(
  destination: LatLngPoint,
  orderNumber: string
): LatLngPoint {
  const hash = hashString(orderNumber);
  const angleRad = ((hash % 360) * Math.PI) / 180;
  const distanceKm = 3.8 + ((hash >> 4) % 28) / 10; // 3.8 km – 6.5 km
  const latDelta = (distanceKm / 111.32) * Math.cos(angleRad);
  const lngScale = Math.max(0.25, Math.cos(toRad(destination.lat)));
  const lngDelta = (distanceKm / (111.32 * lngScale)) * Math.sin(angleRad);
  return {
    lat: destination.lat + latDelta,
    lng: destination.lng + lngDelta,
  };
}

export function samplePathAtFraction(
  path: LatLngPoint[],
  rawFraction: number
): SampledRoutePoint | null {
  if (path.length === 0) return null;
  const clamped = Math.max(0, Math.min(1, rawFraction));

  if (path.length === 1) {
    return {
      position: path[0],
      heading: 0,
      completedPath: [path[0]],
      remainingPath: [path[0]],
      totalDistanceMeters: 0,
      coveredDistanceMeters: 0,
      remainingDistanceMeters: 0,
    };
  }

  const cumulative: number[] = [0];
  let totalDistanceMeters = 0;
  for (let i = 1; i < path.length; i += 1) {
    totalDistanceMeters += haversineMeters(path[i - 1], path[i]);
    cumulative.push(totalDistanceMeters);
  }

  if (totalDistanceMeters <= 0.5) {
    const first = path[0];
    const last = path[path.length - 1];
    return {
      position: clamped >= 0.5 ? last : first,
      heading: computeBearingDegrees(first, last),
      completedPath: [first],
      remainingPath: [last],
      totalDistanceMeters: 0,
      coveredDistanceMeters: 0,
      remainingDistanceMeters: 0,
    };
  }

  const targetMeters = totalDistanceMeters * clamped;

  let segIdx = 0;
  for (let i = 1; i < cumulative.length; i += 1) {
    if (cumulative[i] >= targetMeters) {
      segIdx = i - 1;
      break;
    }
    segIdx = cumulative.length - 2;
  }

  const segStart = path[segIdx];
  const segEnd = path[segIdx + 1];
  const segStartDist = cumulative[segIdx];
  const segLen = Math.max(0.0001, cumulative[segIdx + 1] - segStartDist);
  const localT = Math.max(0, Math.min(1, (targetMeters - segStartDist) / segLen));

  const position: LatLngPoint = {
    lat: segStart.lat + (segEnd.lat - segStart.lat) * localT,
    lng: segStart.lng + (segEnd.lng - segStart.lng) * localT,
  };

  const heading = computeBearingDegrees(segStart, segEnd);
  const completedPath = [...path.slice(0, segIdx + 1), position];
  const remainingPath = [position, ...path.slice(segIdx + 1)];

  return {
    position,
    heading,
    completedPath,
    remainingPath,
    totalDistanceMeters,
    coveredDistanceMeters: targetMeters,
    remainingDistanceMeters: Math.max(0, totalDistanceMeters - targetMeters),
  };
}

function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash);
}

const COURIER_DIRECTORY: ReadonlyArray<{
  name: string;
  initials: string;
  vehicleType: string;
  platePrefix: string;
  rating: string;
}> = [
  {
    name: 'Aarav Nair',
    initials: 'AN',
    vehicleType: 'Electric Delivery Van',
    platePrefix: 'EV',
    rating: '4.9',
  },
  {
    name: 'Maya Lin',
    initials: 'ML',
    vehicleType: 'Express EV Cargo',
    platePrefix: 'WH',
    rating: '4.9',
  },
  {
    name: 'Devon Brooks',
    initials: 'DB',
    vehicleType: 'Zero-Emission Sprinter',
    platePrefix: 'GL',
    rating: '4.8',
  },
  {
    name: 'Priya Menon',
    initials: 'PM',
    vehicleType: 'Express Courier E-Bike',
    platePrefix: 'XP',
    rating: '5.0',
  },
  {
    name: 'Lucas Rivera',
    initials: 'LR',
    vehicleType: 'Thermal-Controlled Van',
    platePrefix: 'TH',
    rating: '4.9',
  },
];

export function getCourierProfile(
  orderNumber: string,
  deliverySpeed?: 'standard' | 'priority'
): CourierProfile {
  const hash = hashString(orderNumber || 'WH-0001');
  const picked = COURIER_DIRECTORY[hash % COURIER_DIRECTORY.length];
  const plateNum = String(1000 + (hash % 8999));
  return {
    name: picked.name,
    initials: picked.initials,
    vehicleType: picked.vehicleType,
    vehiclePlate: `${picked.platePrefix}-${plateNum}`,
    carrierName:
      deliverySpeed === 'priority'
        ? 'Waterholic Glacier Express'
        : 'Waterholic Regional Fleet',
    rating: picked.rating,
  };
}

/**
 * Computes a smooth, monotonically advancing route progress fraction for an active
 * order based on its fulfillment stage and real elapsed time.
 */
export function computeLiveCourierProgress(
  orderNumber: string,
  statusStep: 1 | 2 | 3 | 4,
  elapsedSeconds: number
): number {
  if (statusStep === 4) return 1;

  const seedOffset = (hashString(orderNumber) % 100) / 1000; // 0.000 .. 0.099

  if (statusStep === 1) {
    // Dispatched courier staging & leaving regional fulfillment hub (4% -> 16%)
    const cycle = (elapsedSeconds * 0.0022 + seedOffset) % 0.12;
    return 0.04 + cycle;
  }

  if (statusStep === 2) {
    // In transit along regional corridor (24% -> 62%)
    const cycle = (elapsedSeconds * 0.0042 + seedOffset) % 0.38;
    return 0.24 + cycle;
  }

  // Step 3: Out for delivery on final approach (62% -> 95%)
  const cycle = (elapsedSeconds * 0.0048 + seedOffset) % 0.33;
  return 0.62 + cycle;
}

export function computeLiveSpeedKmh(
  statusStep: 1 | 2 | 3 | 4,
  elapsedSeconds: number
): number {
  if (statusStep === 4) return 0;
  const wave = Math.sin(elapsedSeconds * 0.35) * 3.5 + Math.cos(elapsedSeconds * 0.17) * 2;
  if (statusStep === 1) return Math.max(8, Math.round(16 + wave * 0.6));
  if (statusStep === 2) return Math.max(24, Math.round(44 + wave * 1.4));
  return Math.max(14, Math.round(28 + wave));
}

export function formatDistanceLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDurationLabel(millis: number): string {
  if (!Number.isFinite(millis) || millis <= 0) return '';
  const totalMinutes = Math.max(1, Math.round(millis / 60000));
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function formatEtaArrivalTime(remainingMinutes: number): string {
  const safeMins = Math.max(1, Math.round(remainingMinutes));
  const etaDate = new Date(Date.now() + safeMins * 60_000);
  return etaDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export function formatCoordinates(pt: LatLngPoint): string {
  return `${pt.lat.toFixed(4)}°, ${pt.lng.toFixed(4)}°`;
}
