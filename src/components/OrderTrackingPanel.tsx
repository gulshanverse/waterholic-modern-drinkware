import { useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Check,
  CheckCircle2,
  MapPin,
  Navigation,
  Package,
  PackageCheck,
  RotateCcw,
  Truck,
} from 'lucide-react';
import type { OrderRecord } from '../types/profile';
import { getPaymentMethodLabel } from '../utils/paymentHelpers';

export const ORDER_TRACKING_STAGES = [
  {
    step: 1 as const,
    label: 'Confirmed',
    headline: 'Order confirmed & queued',
    detail: 'Thermal seal inspected and scheduled for fulfillment dispatch.',
  },
  {
    step: 2 as const,
    label: 'Shipped',
    headline: 'In transit from regional hub',
    detail: 'Parcel handed off to express regional carrier.',
  },
  {
    step: 3 as const,
    label: 'Out for Delivery',
    headline: 'Courier on final approach',
    detail: 'Local delivery courier is en route to your address.',
  },
  {
    step: 4 as const,
    label: 'Delivered',
    headline: 'Delivered to destination',
    detail: 'Package dropped off at your shipping address.',
  },
] as const;

type TrackingStep = 1 | 2 | 3 | 4;

interface LatLngPoint {
  lat: number;
  lng: number;
}

interface GeocodeResult {
  location: LatLngPoint;
  formattedAddress: string;
  locality: string;
  administrativeArea: string;
  regionCode: string;
}

interface RouteMetrics {
  distanceLabel: string;
  durationLabel: string;
}

interface OrderTrackingPanelProps {
  orders: OrderRecord[];
  formatPrice: (usdAmount: number) => string;
}

function haversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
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

function formatDistanceLabel(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDurationLabel(millis: number): string {
  if (!Number.isFinite(millis) || millis <= 0) return '';
  const totalMinutes = Math.max(1, Math.round(millis / 60000));
  if (totalMinutes < 60) return `${totalMinutes} min`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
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

interface OrderRouteLayerProps {
  origin: LatLngPoint | null;
  destination: LatLngPoint;
  statusStep: TrackingStep;
  originLabel: string;
  destinationLabel: string;
  onRouteMetrics: (metrics: RouteMetrics | null) => void;
}

function OrderRouteLayer({
  origin,
  destination,
  statusStep,
  originLabel,
  destinationLabel,
  onRouteMetrics,
}: OrderRouteLayerProps) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const [routePath, setRoutePath] = useState<LatLngPoint[]>([]);

  useEffect(() => {
    if (!map) return;

    if (!origin || !routesLib) {
      map.panTo(destination);
      map.setZoom(13);
      return;
    }

    let cancelled = false;
    let activePolylines: Array<{ setMap: (m: unknown) => void }> = [];

    const fitOriginAndDestination = () => {
      const mapsNs = (
        window as Window & {
          google?: {
            maps?: {
              LatLngBounds?: new () => { extend: (pt: LatLngPoint) => void };
            };
          };
        }
      ).google?.maps;

      if (mapsNs?.LatLngBounds) {
        const bounds = new mapsNs.LatLngBounds();
        bounds.extend(origin);
        bounds.extend(destination);
        (map as unknown as { fitBounds: (b: unknown, pad?: number) => void }).fitBounds(
          bounds,
          36
        );
      }
    };

    const computeDeliveryRoute = async () => {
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
                  createPolylines?: (
                    options?: Record<string, unknown>
                  ) => Array<{
                    setMap: (m: unknown) => void;
                    setOptions?: (opts: Record<string, unknown>) => void;
                  }>;
                }>;
              }>;
            };
          }
        ).Route;

        if (!RouteClass?.computeRoutes) {
          return;
        }

        const response = await RouteClass.computeRoutes({
          origin,
          destination,
          travelMode: 'DRIVING',
          fields: ['path', 'distanceMeters', 'durationMillis', 'viewport', 'legs'],
        });

        if (cancelled) return;

        const primaryRoute = response?.routes?.[0];
        if (!primaryRoute) {
          onRouteMetrics(null);
          return;
        }

        if (typeof primaryRoute.createPolylines === 'function') {
          const polylines = primaryRoute.createPolylines();
          polylines.forEach((polyline) => {
            polyline.setOptions?.({
              strokeColor: '#0284C7',
              strokeOpacity: 0.9,
              strokeWeight: 4,
            });
            polyline.setMap(map);
          });
          activePolylines = polylines;
        }

        const parsedPath = (primaryRoute.path ?? [])
          .map(toLatLngPoint)
          .filter((pt): pt is LatLngPoint => pt !== null);
        setRoutePath(parsedPath);

        if (primaryRoute.viewport) {
          (map as unknown as { fitBounds: (b: unknown, pad?: number) => void }).fitBounds(
            primaryRoute.viewport,
            36
          );
        } else {
          fitOriginAndDestination();
        }

        const distanceLabel =
          typeof primaryRoute.distanceMeters === 'number'
            ? formatDistanceLabel(primaryRoute.distanceMeters)
            : '';
        const durationLabel =
          typeof primaryRoute.durationMillis === 'number'
            ? formatDurationLabel(primaryRoute.durationMillis)
            : '';

        if (distanceLabel || durationLabel) {
          onRouteMetrics({ distanceLabel, durationLabel });
        } else {
          onRouteMetrics(null);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err ?? '');
        notifyQuotaIfDetected(msg);
        setRoutePath([]);
        onRouteMetrics(null);
        fitOriginAndDestination();
      }
    };

    void computeDeliveryRoute();

    return () => {
      cancelled = true;
      activePolylines.forEach((p) => p.setMap(null));
    };
  }, [map, routesLib, origin, destination, onRouteMetrics]);

  const courierPosition = useMemo<LatLngPoint | null>(() => {
    if (!origin) return null;
    if (statusStep === 1) return origin;
    if (statusStep === 4) return destination;

    const fraction = statusStep === 2 ? 0.36 : 0.78;
    if (routePath.length >= 2) {
      const idx = Math.min(
        routePath.length - 1,
        Math.max(1, Math.round((routePath.length - 1) * fraction))
      );
      return routePath[idx];
    }

    return {
      lat: origin.lat + (destination.lat - origin.lat) * fraction,
      lng: origin.lng + (destination.lng - origin.lng) * fraction,
    };
  }, [origin, destination, routePath, statusStep]);

  return (
    <>
      {origin && (
        <AdvancedMarker position={origin} title={`Dispatch Hub: ${originLabel}`}>
          <Pin
            background="#1E293B"
            borderColor="#FFFFFF"
            glyphColor="#FFFFFF"
            scale={0.85}
          />
        </AdvancedMarker>
      )}

      <AdvancedMarker
        position={destination}
        title={`Delivery Destination: ${destinationLabel}`}
      >
        <Pin
          background={statusStep === 4 ? '#059669' : '#0F172A'}
          borderColor="#FFFFFF"
          glyphColor="#FFFFFF"
          scale={0.95}
        />
      </AdvancedMarker>

      {courierPosition && (statusStep === 2 || statusStep === 3) && (
        <AdvancedMarker
          position={courierPosition}
          title={
            statusStep === 3
              ? 'Courier Out for Delivery'
              : 'Package in Transit'
          }
        >
          <Pin
            background="#0284C7"
            borderColor="#FFFFFF"
            glyphColor="#FFFFFF"
            scale={1.05}
          />
        </AdvancedMarker>
      )}
    </>
  );
}

export function OrderTrackingPanel({
  orders,
  formatPrice,
}: OrderTrackingPanelProps) {
  const [selectedOrderNumber, setSelectedOrderNumber] = useState<string>(
    orders[0]?.orderNumber ?? ''
  );
  const [previewStep, setPreviewStep] = useState<TrackingStep | null>(null);

  const [mapsApiKey, setMapsApiKey] = useState<string>(
    () => (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim() || ''
  );
  const [mapsConfigLoaded, setMapsConfigLoaded] = useState<boolean>(
    () => Boolean((import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined)?.trim())
  );

  const [destinationGeo, setDestinationGeo] = useState<GeocodeResult | null>(
    null
  );
  const [originGeo, setOriginGeo] = useState<GeocodeResult | null>(null);
  const [geoLoading, setGeoLoading] = useState<boolean>(false);
  const [geoUnavailableReason, setGeoUnavailableReason] = useState<
    string | null
  >(null);
  const [routeMetrics, setRouteMetrics] = useState<RouteMetrics | null>(null);

  // Keep latest order selected by default when orders list changes
  useEffect(() => {
    if (orders.length === 0) return;
    const stillExists = orders.some(
      (o) => o.orderNumber === selectedOrderNumber
    );
    if (!stillExists) {
      setSelectedOrderNumber(orders[0].orderNumber);
      setPreviewStep(null);
    }
  }, [orders, selectedOrderNumber]);

  const activeOrder = useMemo(() => {
    if (orders.length === 0) return null;
    return (
      orders.find((o) => o.orderNumber === selectedOrderNumber) ?? orders[0]
    );
  }, [orders, selectedOrderNumber]);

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

  // Geocode active order shipping address and regional fulfillment dispatch center via server proxy
  useEffect(() => {
    if (!activeOrder || !mapsConfigLoaded) return;
    if (!mapsApiKey) {
      setDestinationGeo(null);
      setOriginGeo(null);
      setRouteMetrics(null);
      setGeoUnavailableReason('Live map preview is unavailable right now.');
      return;
    }

    const address = activeOrder.address?.trim();
    if (!address) {
      setDestinationGeo(null);
      setOriginGeo(null);
      setRouteMetrics(null);
      setGeoUnavailableReason('No shipping address on file for map tracking.');
      return;
    }

    const controller = new AbortController();
    setGeoLoading(true);
    setGeoUnavailableReason(null);
    setRouteMetrics(null);

    const resolveLocations = async () => {
      try {
        const destResp = await fetchGeocodeAddress(address, controller.signal);
        if (controller.signal.aborted) return;

        if (destResp.quotaExceeded) {
          setDestinationGeo(null);
          setOriginGeo(null);
          setGeoUnavailableReason(
            'Live map tracking is paused due to Maps demo quota limits.'
          );
          return;
        }

        if (!destResp.data) {
          setDestinationGeo(null);
          setOriginGeo(null);
          setGeoUnavailableReason(
            'Unable to pin this shipping address on the map.'
          );
          return;
        }

        const dest = destResp.data;
        setDestinationGeo(dest);

        // Resolve a real regional dispatch hub in the same metro/state via Geocoding v4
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
          setOriginGeo(resolvedOrigin);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof Error && err.name === 'AbortError') return;
        setDestinationGeo(null);
        setOriginGeo(null);
        setGeoUnavailableReason('Unable to load live delivery map right now.');
      } finally {
        if (!controller.signal.aborted) {
          setGeoLoading(false);
        }
      }
    };

    void resolveLocations();
    return () => controller.abort();
  }, [activeOrder, mapsApiKey, mapsConfigLoaded]);

  if (!activeOrder) return null;

  const effectiveStep: TrackingStep = previewStep ?? activeOrder.statusStep;
  const activeStage =
    ORDER_TRACKING_STAGES.find((s) => s.step === effectiveStep) ??
    ORDER_TRACKING_STAGES[0];
  const progressPct = ((effectiveStep - 1) / (ORDER_TRACKING_STAGES.length - 1)) * 100;
  const isLatestOrder = activeOrder.orderNumber === orders[0]?.orderNumber;

  const renderStageIcon = (step: TrackingStep, done: boolean, active: boolean) => {
    if (done && !active) return <Check size={13} aria-hidden="true" />;
    switch (step) {
      case 1:
        return <CheckCircle2 size={13} aria-hidden="true" />;
      case 2:
        return <Package size={13} aria-hidden="true" />;
      case 3:
        return <Truck size={13} aria-hidden="true" />;
      case 4:
        return <PackageCheck size={13} aria-hidden="true" />;
    }
  };

  return (
    <section
      className="order-tracking-panel"
      aria-label="Live order tracking"
    >
      <div className="order-tracking-head">
        <div>
          <span className="order-tracking-kicker">
            {isLatestOrder ? 'Latest Order Tracking' : 'Order Tracking'}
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
            · <strong className="tabular-nums">{formatPrice(activeOrder.total)}</strong>
          </p>
        </div>

        <div className="order-tracking-status-col">
          <span
            className={`order-tracking-status-tag is-step-${effectiveStep}`}
          >
            {activeStage.label}
          </span>
          {orders.length > 1 && (
            <select
              className="order-tracking-select"
              aria-label="Select order to track"
              value={activeOrder.orderNumber}
              onChange={(e) => {
                setSelectedOrderNumber(e.target.value);
                setPreviewStep(null);
              }}
            >
              {orders.map((order, idx) => (
                <option key={order.orderNumber} value={order.orderNumber}>
                  {idx === 0 ? `Latest · #${order.orderNumber}` : `#${order.orderNumber}`}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Current Stage Summary Banner */}
      <div className="order-tracking-headline-bar">
        <div className="order-tracking-headline-copy">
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

      {/* 4-Stage Visual Progress Timeline */}
      <div className="order-timeline" role="list" aria-label="Order progress timeline">
        <div className="order-timeline-rail" aria-hidden="true">
          <div
            className="order-timeline-rail-fill"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        {ORDER_TRACKING_STAGES.map((stage) => {
          const isDone = stage.step <= effectiveStep;
          const isCurrent = stage.step === effectiveStep;
          return (
            <button
              key={stage.step}
              type="button"
              role="listitem"
              className={`order-timeline-node${isDone ? ' is-done' : ''}${isCurrent ? ' is-current' : ''}`}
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

      {/* Map-Based Delivery Tracking */}
      <div className="order-tracking-map-block">
        <div className="order-tracking-map-meta">
          <span className="order-tracking-map-heading">
            <Navigation size={13} aria-hidden="true" />
            Delivery Route Map
          </span>
          {routeMetrics && (
            <span className="order-tracking-route-stats tabular-nums">
              {routeMetrics.distanceLabel}
              {routeMetrics.distanceLabel && routeMetrics.durationLabel ? ' · ' : ''}
              {routeMetrics.durationLabel ? `~${routeMetrics.durationLabel} courier route` : ''}
            </span>
          )}
        </div>

        {geoLoading ? (
          <div className="order-tracking-map-fallback" aria-busy="true">
            <MapPin size={16} aria-hidden="true" />
            <span>Locating shipment route on Google Maps…</span>
          </div>
        ) : mapsApiKey && destinationGeo ? (
          <>
            <div className="order-tracking-map-shell">
              <APIProvider
                apiKey={mapsApiKey}
                libraries={['marker', 'routes']}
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
                    origin={originGeo?.location ?? null}
                    destination={destinationGeo.location}
                    statusStep={effectiveStep}
                    originLabel={originGeo?.formattedAddress || 'Regional Hub'}
                    destinationLabel={destinationGeo.formattedAddress}
                    onRouteMetrics={setRouteMetrics}
                  />
                </GoogleMap>
              </APIProvider>
            </div>
            <div className="order-tracking-map-legend">
              {originGeo && (
                <span>
                  <i className="legend-swatch is-hub" aria-hidden="true" />
                  Dispatch Hub
                </span>
              )}
              {(effectiveStep === 2 || effectiveStep === 3) && originGeo && (
                <span>
                  <i className="legend-swatch is-courier" aria-hidden="true" />
                  Courier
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
      </div>
    </section>
  );
}
