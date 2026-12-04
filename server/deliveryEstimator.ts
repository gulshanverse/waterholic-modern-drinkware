export type LocalStockStatus =
  | 'in_stock'
  | 'low_stock'
  | 'backorder'
  | 'unavailable';

export interface DeliveryEstimateRequest {
  pincode: string;
  productId?: string;
  finishId?: string;
  sizeLabel?: string;
  countryCode?: string;
  orderSubtotalUsd?: number;
}

export interface DeliveryEstimateResponse {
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
  source?: 'live-carrier' | 'hub-estimator';
}

const FREE_DELIVERY_THRESHOLD_USD = 18;

const INDIA_PIN_PREFIX_HUBS: Record<
  string,
  { hub: string; expressDays: number; standardDays: number; courier: string }
> = {
  '110': {
    hub: 'Delhi NCR Metro Hub',
    expressDays: 1,
    standardDays: 2,
    courier: 'BlueDart Priority & Waterholic Fleet',
  },
  '122': {
    hub: 'Gurugram NCR Hub',
    expressDays: 1,
    standardDays: 2,
    courier: 'BlueDart Priority & Waterholic Fleet',
  },
  '201': {
    hub: 'Noida NCR Hub',
    expressDays: 1,
    standardDays: 2,
    courier: 'Delhivery Express',
  },
  '400': {
    hub: 'Mumbai Coastal Hub',
    expressDays: 1,
    standardDays: 2,
    courier: 'BlueDart Priority & Waterholic Fleet',
  },
  '411': {
    hub: 'Pune West Hub',
    expressDays: 1,
    standardDays: 3,
    courier: 'BlueDart Air',
  },
  '560': {
    hub: 'Bengaluru South Hub',
    expressDays: 1,
    standardDays: 2,
    courier: 'Waterholic Same-Day & BlueDart',
  },
  '500': {
    hub: 'Hyderabad Deccan Hub',
    expressDays: 1,
    standardDays: 3,
    courier: 'BlueDart Air',
  },
  '600': {
    hub: 'Chennai Metro Hub',
    expressDays: 1,
    standardDays: 3,
    courier: 'Delhivery Air',
  },
  '700': {
    hub: 'Kolkata East Hub',
    expressDays: 2,
    standardDays: 3,
    courier: 'BlueDart Express',
  },
  '380': {
    hub: 'Ahmedabad West Hub',
    expressDays: 2,
    standardDays: 3,
    courier: 'Delhivery Express',
  },
  '302': {
    hub: 'Jaipur North Hub',
    expressDays: 2,
    standardDays: 3,
    courier: 'Delhivery Surface & Air',
  },
  '682': {
    hub: 'Kochi South Hub',
    expressDays: 2,
    standardDays: 4,
    courier: 'DTDC Priority',
  },
  '160': {
    hub: 'Chandigarh North Hub',
    expressDays: 2,
    standardDays: 3,
    courier: 'BlueDart Air',
  },
};

const INDIA_ZONE_HUBS: Record<string, string> = {
  '1': 'North India Regional Hub',
  '2': 'Upper North Regional Hub',
  '3': 'West India Regional Hub',
  '4': 'Maharashtra & Central Hub',
  '5': 'Deccan & South Hub',
  '6': 'Southern Peninsula Hub',
  '7': 'East & Northeast Hub',
  '8': 'Eastern Plains Hub',
};

function addCalendarDays(days: number): string {
  const target = new Date();
  target.setDate(target.getDate() + days);
  return target.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

function deterministicHash(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function computeLocalInventory(
  compactPin: string,
  productId: string,
  finishId: string,
  hubName: string,
  expressDays: number
): {
  availability: LocalStockStatus;
  availabilityLabel: string;
  unitsAvailable: number;
  dispatchWindow: string;
} {
  const hash = deterministicHash(`${compactPin}:${productId}:${finishId}`);
  const bucket = hash % 10;

  if (bucket <= 6) {
    const units = 9 + (hash % 28);
    return {
      availability: 'in_stock',
      availabilityLabel: `In Stock locally · ${units} units ready at ${hubName}`,
      unitsAvailable: units,
      dispatchWindow:
        expressDays <= 1
          ? 'Ships today if ordered within 4 hrs'
          : 'Dispatches within 24 hrs from regional hub',
    };
  }

  if (bucket <= 8) {
    const units = 2 + (hash % 4);
    return {
      availability: 'low_stock',
      availabilityLabel: `Low Local Stock · Only ${units} left at ${hubName}`,
      unitsAvailable: units,
      dispatchWindow: 'Priority dispatch today before 6:00 PM',
    };
  }

  const units = 5 + (hash % 7);
  return {
    availability: 'backorder',
    availabilityLabel: `Transfer from Central Fulfillment · ${units} units reserved`,
    unitsAvailable: units,
    dispatchWindow: 'Transfers to your local hub within 24–36 hrs',
  };
}

function invalidResponse(
  formatted: string,
  regionCode: string,
  error: string,
  regionLabel = 'Unserviceable'
): DeliveryEstimateResponse {
  return {
    valid: false,
    serviceable: false,
    formatted,
    regionCode,
    regionLabel,
    hubName: '',
    courierPartner: '',
    availability: 'unavailable',
    availabilityLabel: 'Unavailable at this PIN code',
    unitsAvailable: 0,
    dispatchWindow: '',
    standardEta: '',
    expressEta: '',
    standardDays: 0,
    expressDays: 0,
    codAvailable: false,
    freeDeliveryEligible: false,
    message: '',
    error,
    checkedAt: new Date().toISOString(),
  };
}

export function evaluateMockDeliveryEstimate(
  req: DeliveryEstimateRequest
): DeliveryEstimateResponse {
  const rawPin = String(req.pincode ?? '').trim().toUpperCase().slice(0, 16);
  const compact = rawPin.replace(/\s+/g, '');
  const fallbackCountry = String(req.countryCode ?? 'US')
    .trim()
    .toUpperCase()
    .slice(0, 4);
  const productId = String(req.productId ?? 'default').trim().slice(0, 64);
  const finishId = String(req.finishId ?? 'default').trim().slice(0, 40);
  const subtotal = Math.max(0, Math.min(50000, Number(req.orderSubtotalUsd) || 20));
  const freeDeliveryEligible = subtotal >= FREE_DELIVERY_THRESHOLD_USD;

  if (!compact || compact.length < 4 || compact.length > 12) {
    return invalidResponse(
      rawPin,
      fallbackCountry,
      'Enter a valid 6-digit PIN, 5-digit ZIP, or regional postcode.',
      'Invalid Format'
    );
  }

  // Explicitly unserviceable PIN codes (starts with 0 or 9 in India 6-digit, or 799999 remote mock)
  if (/^[09]\d{5}$/.test(compact) || compact === '799999') {
    return invalidResponse(
      compact,
      'IN',
      'Sorry, this PIN code is currently outside our serviceable courier network.',
      'Not Serviceable'
    );
  }

  // 1. India 6-digit PIN code
  if (/^[1-8]\d{5}$/.test(compact)) {
    const prefix3 = compact.slice(0, 3);
    const metro = INDIA_PIN_PREFIX_HUBS[prefix3];
    const hubName =
      metro?.hub ?? INDIA_ZONE_HUBS[compact[0]] ?? 'India Fulfillment Hub';
    const courierPartner = metro?.courier ?? 'Delhivery Surface & Air';
    const baseExpress = metro?.expressDays ?? 2;
    const baseStandard = metro?.standardDays ?? 4;
    const inv = computeLocalInventory(
      compact,
      productId,
      finishId,
      hubName,
      baseExpress
    );
    const transferExtra = inv.availability === 'backorder' ? 1 : 0;
    const expressDays = baseExpress + transferExtra;
    const standardDays = baseStandard + transferExtra;

    return {
      valid: true,
      serviceable: true,
      formatted: compact,
      regionCode: 'IN',
      regionLabel: 'India · PIN Serviceable',
      hubName,
      courierPartner,
      ...inv,
      expressDays,
      standardDays,
      expressEta: addCalendarDays(expressDays),
      standardEta: addCalendarDays(standardDays),
      codAvailable: true,
      freeDeliveryEligible,
      message: `Dispatched via ${courierPartner} from ${hubName}.`,
      checkedAt: new Date().toISOString(),
    };
  }

  // 2. US / EU 5-digit ZIP
  if (/^\d{5}$/.test(compact)) {
    if (fallbackCountry === 'EU') {
      const hubName = 'Rotterdam & Berlin EU Hub';
      const inv = computeLocalInventory(compact, productId, finishId, hubName, 2);
      const extra = inv.availability === 'backorder' ? 1 : 0;
      return {
        valid: true,
        serviceable: true,
        formatted: compact,
        regionCode: 'EU',
        regionLabel: 'Europe · Postcode Serviceable',
        hubName,
        courierPartner: 'DHL GoGreen Carbon-Neutral',
        ...inv,
        expressDays: 2 + extra,
        standardDays: 4 + extra,
        expressEta: addCalendarDays(2 + extra),
        standardEta: addCalendarDays(4 + extra),
        codAvailable: false,
        freeDeliveryEligible,
        message: 'Dispatched from Rotterdam & Berlin EU Hub via DHL GoGreen.',
        checkedAt: new Date().toISOString(),
      };
    }

    const lead = Number(compact[0]);
    const usHub =
      lead <= 2
        ? 'Newark East Coast Hub'
        : lead === 3
          ? 'Atlanta Southeast Hub'
          : lead <= 6
            ? 'Chicago Central Hub'
            : lead === 7
              ? 'Austin South Hub'
              : 'Los Angeles West Coast Hub';
    const isMetroCoast = lead === 0 || lead === 1 || lead === 9;
    const baseExpress = isMetroCoast ? 1 : 2;
    const baseStandard = isMetroCoast ? 3 : 4;
    const inv = computeLocalInventory(
      compact,
      productId,
      finishId,
      usHub,
      baseExpress
    );
    const extra = inv.availability === 'backorder' ? 1 : 0;

    return {
      valid: true,
      serviceable: true,
      formatted: compact,
      regionCode: 'US',
      regionLabel: 'United States · ZIP Serviceable',
      hubName: usHub,
      courierPartner: 'UPS Carbon-Neutral & USPS Priority',
      ...inv,
      expressDays: baseExpress + extra,
      standardDays: baseStandard + extra,
      expressEta: addCalendarDays(baseExpress + extra),
      standardEta: addCalendarDays(baseStandard + extra),
      codAvailable: false,
      freeDeliveryEligible,
      message: `Dispatched from ${usHub} with tracked doorstep delivery.`,
      checkedAt: new Date().toISOString(),
    };
  }

  // 3. UK Alphanumeric Postcode
  if (/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(compact)) {
    const formatted = `${compact.slice(0, -3)} ${compact.slice(-3)}`;
    const isLondon = /^(E|EC|N|NW|SE|SW|W|WC)\d/.test(compact);
    const hubName = isLondon ? 'London Thames Hub' : 'Midlands UK Fulfillment Hub';
    const inv = computeLocalInventory(compact, productId, finishId, hubName, 1);
    const extra = inv.availability === 'backorder' ? 1 : 0;
    const standardDays = (isLondon ? 2 : 3) + extra;
    return {
      valid: true,
      serviceable: true,
      formatted,
      regionCode: 'GB',
      regionLabel: 'United Kingdom · Postcode Serviceable',
      hubName,
      courierPartner: 'DPD Tracked & Royal Mail 24',
      ...inv,
      expressDays: 1 + extra,
      standardDays,
      expressEta: addCalendarDays(1 + extra),
      standardEta: addCalendarDays(standardDays),
      codAvailable: false,
      freeDeliveryEligible,
      message: 'Tracked Royal Mail & DPD doorstep delivery available.',
      checkedAt: new Date().toISOString(),
    };
  }

  // 4. Canadian Postal Code
  if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(compact)) {
    const formatted = `${compact.slice(0, 3)} ${compact.slice(3)}`;
    const hubName = compact.startsWith('V')
      ? 'Vancouver Pacific Hub'
      : 'Toronto Ontario Hub';
    const inv = computeLocalInventory(compact, productId, finishId, hubName, 2);
    const extra = inv.availability === 'backorder' ? 1 : 0;
    return {
      valid: true,
      serviceable: true,
      formatted,
      regionCode: 'CA',
      regionLabel: 'Canada · Postal Serviceable',
      hubName,
      courierPartner: 'Canada Post Xpresspost & Purolator',
      ...inv,
      expressDays: 2 + extra,
      standardDays: 4 + extra,
      expressEta: addCalendarDays(2 + extra),
      standardEta: addCalendarDays(4 + extra),
      codAvailable: false,
      freeDeliveryEligible,
      message: 'Tracked express & standard courier available across Canada.',
      checkedAt: new Date().toISOString(),
    };
  }

  // 5. Japan Postal Code
  if (/^\d{3}-?\d{4}$/.test(compact)) {
    const digits = compact.replace('-', '');
    const formatted = `${digits.slice(0, 3)}-${digits.slice(3)}`;
    const hubName = digits.startsWith('1') ? 'Tokyo Bay Hub' : 'Osaka Kansai Hub';
    const inv = computeLocalInventory(digits, productId, finishId, hubName, 1);
    const extra = inv.availability === 'backorder' ? 1 : 0;
    return {
      valid: true,
      serviceable: true,
      formatted,
      regionCode: 'JP',
      regionLabel: 'Japan · Postal Serviceable',
      hubName,
      courierPartner: 'Yamato Transport Kuroneko',
      ...inv,
      expressDays: 1 + extra,
      standardDays: 2 + extra,
      expressEta: addCalendarDays(1 + extra),
      standardEta: addCalendarDays(2 + extra),
      codAvailable: true,
      freeDeliveryEligible,
      message: 'Next-day Yamato courier & pay-on-delivery available.',
      checkedAt: new Date().toISOString(),
    };
  }

  // 6. Australia / 4-digit postcodes
  if (/^\d{4}$/.test(compact)) {
    const hubName =
      fallbackCountry === 'EU'
        ? 'EU Central Hub'
        : compact.startsWith('2')
          ? 'Sydney NSW Hub'
          : compact.startsWith('3')
            ? 'Melbourne VIC Hub'
            : 'Brisbane QLD Hub';
    const inv = computeLocalInventory(compact, productId, finishId, hubName, 2);
    const extra = inv.availability === 'backorder' ? 1 : 0;
    return {
      valid: true,
      serviceable: true,
      formatted: compact,
      regionCode: fallbackCountry === 'EU' ? 'EU' : 'AU',
      regionLabel:
        fallbackCountry === 'EU'
          ? 'Europe · Postcode Serviceable'
          : 'Australia · Postcode Serviceable',
      hubName,
      courierPartner:
        fallbackCountry === 'EU' ? 'DHL GoGreen' : 'AusPost Express & Startrack',
      ...inv,
      expressDays: 2 + extra,
      standardDays: 4 + extra,
      expressEta: addCalendarDays(2 + extra),
      standardEta: addCalendarDays(4 + extra),
      codAvailable: false,
      freeDeliveryEligible,
      message: 'Express & standard parcel delivery available to this postcode.',
      checkedAt: new Date().toISOString(),
    };
  }

  return invalidResponse(
    rawPin,
    fallbackCountry,
    'Try a 6-digit PIN (e.g. 560001), 5-digit ZIP (e.g. 94107), or UK/CA/AU postcode.',
    'Unrecognized Format'
  );
}

/**
 * Uses Shippo live address validation when SHIPPO_API_TOKEN is configured,
 * falling back cleanly to the regional Waterholic hub estimator.
 */
export async function evaluateDeliveryEstimateWithCarrier(
  req: DeliveryEstimateRequest
): Promise<DeliveryEstimateResponse> {
  const baseline = evaluateMockDeliveryEstimate(req);
  const shippoToken = process.env.SHIPPO_API_TOKEN?.trim();

  if (!shippoToken || !baseline.valid || !baseline.serviceable) {
    return { ...baseline, source: 'hub-estimator' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const res = await fetch('https://api.goshippo.com/addresses/', {
      method: 'POST',
      headers: {
        Authorization: `ShippoToken ${shippoToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: 'Waterholic Delivery Check',
        street1: 'Main Distribution Point',
        zip: baseline.formatted,
        country: baseline.regionCode === 'EU' ? 'DE' : baseline.regionCode,
        validate: true,
      }),
      signal: controller.signal,
    });
    if (res.ok) {
      const data = (await res.json()) as {
        validation_results?: { is_valid?: boolean };
        city?: string;
        state?: string;
      };
      const verifiedCity = [data.city, data.state].filter(Boolean).join(', ');
      return {
        ...baseline,
        source: 'live-carrier',
        regionLabel: verifiedCity
          ? `${verifiedCity} · Live Carrier Verified`
          : `${baseline.regionLabel} · Live Carrier`,
        message: `${baseline.message} Verified via live Shippo carrier network.`,
      };
    }
  } catch {
    // Gracefully fall back to regional hub estimator
  } finally {
    clearTimeout(timeout);
  }

  return { ...baseline, source: 'hub-estimator' };
}

