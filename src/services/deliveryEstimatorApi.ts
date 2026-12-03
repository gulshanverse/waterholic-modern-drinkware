import { detectAndEvaluatePostalCode } from '../utils/commerceLaunch';
import type { CountryCode } from '../utils/currency';

export type LocalStockStatus =
  | 'in_stock'
  | 'low_stock'
  | 'backorder'
  | 'unavailable';

export interface DeliveryEstimateRequestPayload {
  pincode: string;
  productId: string;
  finishId?: string;
  sizeLabel?: string;
  countryCode: CountryCode;
  orderSubtotalUsd: number;
}

export interface DeliveryEstimateApiResult {
  valid: boolean;
  serviceable: boolean;
  formatted: string;
  regionCode: string;
  regionLabel: string;
  hubName: string;
  courierPartner: string;
  availability: LocalStockStatus;
  availabilityLabel: string;
  unitsAvailable: number;
  dispatchWindow: string;
  standardEta: string;
  expressEta: string;
  standardDays: number;
  expressDays: number;
  codAvailable: boolean;
  freeDeliveryEligible: boolean;
  message: string;
  error?: string;
  checkedAt: string;
  source: 'mock-api' | 'client-fallback';
}

function deterministicHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function buildClientFallbackEstimate(
  payload: DeliveryEstimateRequestPayload
): DeliveryEstimateApiResult {
  const base = detectAndEvaluatePostalCode(
    payload.pincode,
    payload.countryCode,
    payload.orderSubtotalUsd
  );

  if (!base.valid) {
    return {
      ...base,
      serviceable: false,
      courierPartner: '',
      availability: 'unavailable',
      availabilityLabel: 'Unavailable at this PIN code',
      unitsAvailable: 0,
      dispatchWindow: '',
      checkedAt: new Date().toISOString(),
      source: 'client-fallback',
    };
  }

  const hash = deterministicHash(
    `${base.formatted}:${payload.productId}:${payload.finishId ?? 'default'}`
  );
  const bucket = hash % 10;
  const availability: LocalStockStatus =
    bucket <= 6 ? 'in_stock' : bucket <= 8 ? 'low_stock' : 'backorder';
  const unitsAvailable =
    availability === 'in_stock'
      ? 9 + (hash % 28)
      : availability === 'low_stock'
        ? 2 + (hash % 4)
        : 5 + (hash % 7);

  const availabilityLabel =
    availability === 'in_stock'
      ? `In Stock locally · ${unitsAvailable} units ready at ${base.hubName}`
      : availability === 'low_stock'
        ? `Low Local Stock · Only ${unitsAvailable} left at ${base.hubName}`
        : `Transfer from Central Fulfillment · ${unitsAvailable} units reserved`;

  return {
    ...base,
    serviceable: true,
    courierPartner:
      base.regionCode === 'IN'
        ? 'BlueDart Express & Waterholic Fleet'
        : base.regionCode === 'GB'
          ? 'DPD Tracked & Royal Mail 24'
          : 'UPS Carbon-Neutral Express',
    availability,
    availabilityLabel,
    unitsAvailable,
    dispatchWindow:
      base.expressDays <= 1
        ? 'Ships today if ordered within 4 hrs'
        : 'Dispatches within 24 hrs from regional hub',
    checkedAt: new Date().toISOString(),
    source: 'client-fallback',
  };
}

/**
 * Calls the Express mock delivery estimator API (`POST /api/delivery/estimate`)
 * to check local hub availability and estimated delivery dates for a given PIN/ZIP.
 * Falls back cleanly to an equivalent async client estimate if offline.
 */
export async function fetchPinDeliveryEstimate(
  payload: DeliveryEstimateRequestPayload,
  signal?: AbortSignal
): Promise<DeliveryEstimateApiResult> {
  const cleanPin = payload.pincode.trim().slice(0, 16);
  try {
    const response = await fetch('/api/delivery/estimate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        pincode: cleanPin,
        productId: payload.productId.slice(0, 64),
        finishId: payload.finishId?.slice(0, 40),
        sizeLabel: payload.sizeLabel?.slice(0, 40),
        countryCode: payload.countryCode,
        orderSubtotalUsd: payload.orderSubtotalUsd,
      }),
    });

    if (!response.ok) {
      throw new Error(`Delivery estimator returned status ${response.status}`);
    }

    const data = (await response.json()) as Omit<
      DeliveryEstimateApiResult,
      'source'
    >;
    return {
      ...data,
      source: 'mock-api',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    // Brief simulated latency on fallback so UI state transitions stay smooth
    await new Promise((resolve) => window.setTimeout(resolve, 180));
    return buildClientFallbackEstimate(payload);
  }
}
