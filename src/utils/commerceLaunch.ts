import type { BagLineItem } from '../components/BagDrawer';
import type { CategoryId, Product } from '../data/products';
import type { ProductQuestion } from '../types/profile';
import type { CountryCode } from './currency';

export interface PostalServiceabilityResult {
  valid: boolean;
  formatted: string;
  regionCode: string;
  regionLabel: string;
  hubName: string;
  standardEta: string;
  expressEta: string;
  standardDays: number;
  expressDays: number;
  codAvailable: boolean;
  freeDeliveryEligible: boolean;
  message: string;
  error?: string;
}

export interface StoreCoupon {
  code: string;
  title: string;
  label: string;
  description: string;
  pctOff: number;
  freeShip?: boolean;
  minSubtotalUsd: number;
  requiresStudent?: boolean;
  tag: string;
}

export const FREE_DELIVERY_THRESHOLD_USD = 18;

export const STORE_COUPONS: StoreCoupon[] = [
  {
    code: 'WATER10',
    title: '10% Off Storewide',
    label: 'WATER10 (10% Off)',
    description: 'Instant 10% off on any Waterholic bottle, carafe, or filter order.',
    pctOff: 0.1,
    minSubtotalUsd: 0,
    tag: 'Popular',
  },
  {
    code: 'FIRST10',
    title: '10% Welcome Offer',
    label: 'FIRST10 (10% Welcome)',
    description: '10% off your first hydration setup with zero minimum spend.',
    pctOff: 0.1,
    minSubtotalUsd: 0,
    tag: 'New Member',
  },
  {
    code: 'HYDRATE20',
    title: '20% Off Ritual Bundles',
    label: 'HYDRATE20 (20% Off)',
    description: 'Save 20% when your bag subtotal reaches the bundle threshold.',
    pctOff: 0.2,
    minSubtotalUsd: 35,
    tag: 'Best Value',
  },
  {
    code: 'CAMPUS15',
    title: '15% Student Savings',
    label: 'CAMPUS15 (15% Student)',
    description: '15% off for students across insulated flasks, tumblers, and packs.',
    pctOff: 0.15,
    minSubtotalUsd: 0,
    tag: 'Student',
  },
  {
    code: 'FREESHIP',
    title: 'Free Express Dispatch',
    label: 'FREESHIP (Free Shipping)',
    description: 'Waives standard shipping fees on orders of any value.',
    pctOff: 0,
    freeShip: true,
    minSubtotalUsd: 0,
    tag: 'Shipping',
  },
];

export const COUPON_MAP: Record<string, StoreCoupon> = Object.fromEntries(
  STORE_COUPONS.map((c) => [c.code, c])
);

export function evaluateCouponEligibility(
  code: string,
  subtotalUsd: number
): { eligible: boolean; coupon?: StoreCoupon; shortfallUsd: number; reason?: string } {
  const normalized = code.trim().toUpperCase();
  const coupon = COUPON_MAP[normalized];
  if (!coupon) {
    return {
      eligible: false,
      shortfallUsd: 0,
      reason: 'Coupon not recognized. Choose from Available Coupons below.',
    };
  }
  if (subtotalUsd < coupon.minSubtotalUsd) {
    const shortfall = Math.max(0, coupon.minSubtotalUsd - subtotalUsd);
    return {
      eligible: false,
      coupon,
      shortfallUsd: shortfall,
      reason: `Add more to reach the minimum order value for ${coupon.code}.`,
    };
  }
  return { eligible: true, coupon, shortfallUsd: 0 };
}

function addCalendarDays(days: number): string {
  const target = new Date();
  target.setDate(target.getDate() + days);
  return target.toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

const INDIA_PIN_PREFIX_HUBS: Record<
  string,
  { hub: string; expressDays: number; standardDays: number }
> = {
  '110': { hub: 'Delhi NCR Metro Hub', expressDays: 1, standardDays: 2 },
  '122': { hub: 'Gurugram NCR Hub', expressDays: 1, standardDays: 2 },
  '201': { hub: 'Noida NCR Hub', expressDays: 1, standardDays: 2 },
  '400': { hub: 'Mumbai Coastal Hub', expressDays: 1, standardDays: 2 },
  '411': { hub: 'Pune West Hub', expressDays: 1, standardDays: 3 },
  '560': { hub: 'Bengaluru South Hub', expressDays: 1, standardDays: 2 },
  '500': { hub: 'Hyderabad Deccan Hub', expressDays: 1, standardDays: 3 },
  '600': { hub: 'Chennai Metro Hub', expressDays: 1, standardDays: 3 },
  '700': { hub: 'Kolkata East Hub', expressDays: 2, standardDays: 3 },
  '380': { hub: 'Ahmedabad West Hub', expressDays: 2, standardDays: 3 },
  '302': { hub: 'Jaipur North Hub', expressDays: 2, standardDays: 3 },
  '682': { hub: 'Kochi South Hub', expressDays: 2, standardDays: 4 },
  '160': { hub: 'Chandigarh North Hub', expressDays: 2, standardDays: 3 },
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

export function detectAndEvaluatePostalCode(
  rawInput: string,
  fallbackCountry: CountryCode,
  orderSubtotalUsd = 20
): PostalServiceabilityResult {
  const trimmed = rawInput.trim().toUpperCase();
  const compact = trimmed.replace(/\s+/g, '');

  if (!compact || compact.length < 4 || compact.length > 12) {
    return {
      valid: false,
      formatted: trimmed,
      regionCode: fallbackCountry,
      regionLabel: 'Unknown Region',
      hubName: '',
      standardEta: '',
      expressEta: '',
      standardDays: 0,
      expressDays: 0,
      codAvailable: false,
      freeDeliveryEligible: false,
      message: '',
      error: 'Enter a valid 6-digit PIN, 5-digit ZIP, or regional postcode.',
    };
  }

  const freeDeliveryEligible = orderSubtotalUsd >= FREE_DELIVERY_THRESHOLD_USD;

  // 1. India 6-digit PIN code (starts with 1-8)
  if (/^[1-8]\d{5}$/.test(compact)) {
    const prefix3 = compact.slice(0, 3);
    const metro = INDIA_PIN_PREFIX_HUBS[prefix3];
    const hubName = metro?.hub ?? INDIA_ZONE_HUBS[compact[0]] ?? 'India Fulfillment Hub';
    const expressDays = metro?.expressDays ?? 2;
    const standardDays = metro?.standardDays ?? 4;
    return {
      valid: true,
      formatted: compact,
      regionCode: 'IN',
      regionLabel: 'India · PIN Verified',
      hubName,
      expressDays,
      standardDays,
      expressEta: addCalendarDays(expressDays),
      standardEta: addCalendarDays(standardDays),
      codAvailable: true,
      freeDeliveryEligible,
      message: `Dispatched from ${hubName}. Cash on Delivery & UPI supported.`,
    };
  }

  if (/^[09]\d{5}$/.test(compact)) {
    return {
      valid: false,
      formatted: compact,
      regionCode: 'IN',
      regionLabel: 'India',
      hubName: '',
      standardEta: '',
      expressEta: '',
      standardDays: 0,
      expressDays: 0,
      codAvailable: false,
      freeDeliveryEligible: false,
      message: '',
      error: 'PIN codes starting with 0 or 9 are not serviceable.',
    };
  }

  // 2. US 5-digit ZIP (or EU 5-digit when user region is EU)
  if (/^\d{5}$/.test(compact)) {
    if (fallbackCountry === 'EU') {
      return {
        valid: true,
        formatted: compact,
        regionCode: 'EU',
        regionLabel: 'Europe · Postcode Verified',
        hubName: 'Rotterdam & Berlin EU Hub',
        expressDays: 2,
        standardDays: 4,
        expressEta: addCalendarDays(2),
        standardEta: addCalendarDays(4),
        codAvailable: false,
        freeDeliveryEligible,
        message: 'Dispatched from Rotterdam & Berlin EU Hub with carbon-neutral courier.',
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
    const expressDays = isMetroCoast ? 1 : 2;
    const standardDays = isMetroCoast ? 3 : 4;
    return {
      valid: true,
      formatted: compact,
      regionCode: 'US',
      regionLabel: 'United States · ZIP Verified',
      hubName: usHub,
      expressDays,
      standardDays,
      expressEta: addCalendarDays(expressDays),
      standardEta: addCalendarDays(standardDays),
      codAvailable: false,
      freeDeliveryEligible,
      message: `Dispatched from ${usHub}. Free 30-day doorstep returns included.`,
    };
  }

  // 3. UK Alphanumeric Postcode (e.g. SW1A 1AA, EC1A 1BB, M1 1AE)
  if (/^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(compact)) {
    const formatted = `${compact.slice(0, -3)} ${compact.slice(-3)}`;
    const isLondon = /^(E|EC|N|NW|SE|SW|W|WC)\d/.test(compact);
    return {
      valid: true,
      formatted,
      regionCode: 'GB',
      regionLabel: 'United Kingdom · Postcode Verified',
      hubName: isLondon ? 'London Thames Hub' : 'Midlands UK Fulfillment Hub',
      expressDays: 1,
      standardDays: isLondon ? 2 : 3,
      expressEta: addCalendarDays(1),
      standardEta: addCalendarDays(isLondon ? 2 : 3),
      codAvailable: false,
      freeDeliveryEligible,
      message: 'Tracked Royal Mail & DPD doorstep delivery available.',
    };
  }

  // 4. Canadian Postal Code (e.g. M5V 3L9)
  if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(compact)) {
    const formatted = `${compact.slice(0, 3)} ${compact.slice(3)}`;
    return {
      valid: true,
      formatted,
      regionCode: 'CA',
      regionLabel: 'Canada · Postal Verified',
      hubName: compact.startsWith('V')
        ? 'Vancouver Pacific Hub'
        : 'Toronto Ontario Hub',
      expressDays: 2,
      standardDays: 4,
      expressEta: addCalendarDays(2),
      standardEta: addCalendarDays(4),
      codAvailable: false,
      freeDeliveryEligible,
      message: 'Tracked express & standard courier available across Canada.',
    };
  }

  // 5. Japan Postal Code (e.g. 100-0001 or 1000001)
  if (/^\d{3}-?\d{4}$/.test(compact)) {
    const digits = compact.replace('-', '');
    const formatted = `${digits.slice(0, 3)}-${digits.slice(3)}`;
    return {
      valid: true,
      formatted,
      regionCode: 'JP',
      regionLabel: 'Japan · Postal Verified',
      hubName: digits.startsWith('1') ? 'Tokyo Bay Hub' : 'Osaka Kansai Hub',
      expressDays: 1,
      standardDays: 2,
      expressEta: addCalendarDays(1),
      standardEta: addCalendarDays(2),
      codAvailable: true,
      freeDeliveryEligible,
      message: 'Next-day Yamato courier & pay-on-delivery available.',
    };
  }

  // 6. Australia / 4-digit postcodes (e.g. 2000, 3000)
  if (/^\d{4}$/.test(compact)) {
    const auHub =
      compact.startsWith('2')
        ? 'Sydney NSW Hub'
        : compact.startsWith('3')
          ? 'Melbourne VIC Hub'
          : 'Brisbane QLD Hub';
    return {
      valid: true,
      formatted: compact,
      regionCode: fallbackCountry === 'EU' ? 'EU' : 'AU',
      regionLabel:
        fallbackCountry === 'EU'
          ? 'Europe · Postcode Verified'
          : 'Australia · Postcode Verified',
      hubName: fallbackCountry === 'EU' ? 'EU Central Hub' : auHub,
      expressDays: 2,
      standardDays: 4,
      expressEta: addCalendarDays(2),
      standardEta: addCalendarDays(4),
      codAvailable: false,
      freeDeliveryEligible,
      message: 'Express & standard parcel delivery available to this postcode.',
    };
  }

  return {
    valid: false,
    formatted: trimmed,
    regionCode: fallbackCountry,
    regionLabel: 'Unrecognized Format',
    hubName: '',
    standardEta: '',
    expressEta: '',
    standardDays: 0,
    expressDays: 0,
    codAvailable: false,
    freeDeliveryEligible: false,
    message: '',
    error: 'Try a 6-digit PIN (e.g. 560001), 5-digit ZIP (e.g. 94107), or UK/CA/AU postcode.',
  };
}

const COMPLEMENTARY_CATEGORIES: Record<CategoryId, CategoryId[]> = {
  bottles: ['accessories', 'mineral', 'ice'],
  tumblers: ['ice', 'accessories', 'mineral'],
  filters: ['carafes', 'accessories', 'bottles'],
  carafes: ['filters', 'ice', 'accessories'],
  packs: ['mineral', 'accessories', 'bottles'],
  mineral: ['bottles', 'tumblers', 'ice'],
  ice: ['tumblers', 'carafes', 'bottles'],
  accessories: ['bottles', 'tumblers', 'mineral'],
};

export function getFrequentlyBoughtTogether(
  product: Product,
  allProducts: Product[],
  maxPairings = 2
): Product[] {
  const preferredCats = COMPLEMENTARY_CATEGORIES[product.category] ?? [
    'accessories',
    'mineral',
  ];
  const picked: Product[] = [];
  const usedIds = new Set<string>([product.id]);

  for (const cat of preferredCats) {
    if (picked.length >= maxPairings) break;
    const candidate = allProducts
      .filter((p) => p.category === cat && !usedIds.has(p.id))
      .sort((a, b) => b.rating - a.rating || a.price - b.price)[0];
    if (candidate) {
      picked.push(candidate);
      usedIds.add(candidate.id);
    }
  }

  if (picked.length < maxPairings) {
    for (const p of allProducts) {
      if (picked.length >= maxPairings) break;
      if (!usedIds.has(p.id)) {
        picked.push(p);
        usedIds.add(p.id);
      }
    }
  }

  return picked;
}

export function getCartCrossSellProducts(
  bagItems: BagLineItem[],
  allProducts: Product[],
  maxItems = 3
): Product[] {
  const inBagIds = new Set(bagItems.map((item) => item.productId));
  const bagCategories = new Set<CategoryId>();
  for (const item of bagItems) {
    const found = allProducts.find((p) => p.id === item.productId);
    if (found) bagCategories.add(found.category);
  }

  const priorityOrder: CategoryId[] = [];
  for (const cat of bagCategories) {
    for (const comp of COMPLEMENTARY_CATEGORIES[cat] ?? []) {
      if (!priorityOrder.includes(comp)) priorityOrder.push(comp);
    }
  }
  const fallbackOrder: CategoryId[] = ['accessories', 'mineral', 'ice', 'tumblers', 'bottles'];
  for (const c of fallbackOrder) {
    if (!priorityOrder.includes(c)) priorityOrder.push(c);
  }

  const results: Product[] = [];
  const seen = new Set<string>(inBagIds);

  for (const cat of priorityOrder) {
    if (results.length >= maxItems) break;
    const candidates = allProducts
      .filter((p) => p.category === cat && !seen.has(p.id))
      .sort((a, b) => b.rating - a.rating || a.price - b.price);
    if (candidates[0]) {
      results.push(candidates[0]);
      seen.add(candidates[0].id);
    }
  }

  return results;
}

export function getSeededProductQuestions(product: Product): ProductQuestion[] {
  const isInsulated =
    product.category === 'bottles' ||
    product.category === 'tumblers' ||
    product.highlightSpec.toLowerCase().includes('cold') ||
    product.highlightSpec.toLowerCase().includes('hot');
  const isFilter = product.category === 'filters';

  return [
    {
      id: `seed-${product.id}-1`,
      productId: product.id,
      authorName: 'Rohan V.',
      question: `Is the ${product.name} completely leak-proof when carried sideways in a backpack?`,
      answer:
        'Yes — every Waterholic vessel uses a precision dual-silicone compression seal tested for 360° leak protection in gym bags and laptop backpacks.',
      answeredBy: 'Waterholic Product Team',
      helpfulCount: 19,
      createdAt: 'Oct 2026',
      seeded: true,
    },
    {
      id: `seed-${product.id}-2`,
      productId: product.id,
      authorName: 'Ananya M.',
      question: isFilter
        ? 'How often should the filter cartridge be replaced and are replacements stocked?'
        : `Is the ${product.material} body dishwasher safe and BPA-free?`,
      answer: isFilter
        ? 'Filter cartridges last up to 2 months or 150L of municipal tap water. Genuine Waterholic multi-packs are stocked year-round under Care & Accessories.'
        : 'All Waterholic materials are 100% BPA, BPS, and phthalate-free. Lids are top-rack dishwasher safe; we recommend a quick warm hand-rinse for powder-coated finishes to preserve lustre.',
      answeredBy: 'Waterholic Care Specialist',
      helpfulCount: 14,
      createdAt: 'Oct 2026',
      seeded: true,
    },
    {
      id: `seed-${product.id}-3`,
      productId: product.id,
      authorName: 'Kabir S.',
      question: isInsulated
        ? `Does ${product.highlightSpec} work with ice cubes and carbonated drinks?`
        : 'What warranty and return window comes with this item?',
      answer: isInsulated
        ? 'Yes, the wide mouth fits standard and large sphere ice cubes easily, and the thermal liner prevents exterior condensation even in humid climates.'
        : 'Every Waterholic purchase includes a 30-day doorstep return or free replacement window plus our 2-year seal and craftsmanship warranty.',
      answeredBy: 'Waterholic Product Team',
      helpfulCount: 11,
      createdAt: 'Sep 2026',
      seeded: true,
    },
  ];
}

export const ORDER_CANCEL_REASONS = [
  'Ordered by mistake or duplicate order',
  'Want to change finish, size, or quantity',
  'Delivery timeline is longer than needed',
  'Found a better bundle or coupon offer',
  'Need to update delivery address or payment method',
] as const;

export const ORDER_RETURN_REASONS = [
  'Finish or size is different from what I expected',
  'Received a dented or transit-damaged package',
  'Lid seal or accessory part appears defective',
  'Received wrong colour or variant',
  'No longer needed (unused in original packaging)',
] as const;

export const REVERSE_PICKUP_SLOTS = [
  'Tomorrow · 9:00 AM – 1:00 PM',
  'Tomorrow · 2:00 PM – 6:00 PM',
  'In 2 Days · 9:00 AM – 1:00 PM',
  'Weekend · 10:00 AM – 4:00 PM',
] as const;

const RECENT_SEARCHES_KEY = 'wh_recent_searches_v1';

export const TRENDING_SEARCHES = [
  'Insulated Steel',
  'Titanium',
  'Tumbler',
  'UV Filter',
  'Glass Carafe',
  'Electrolytes',
] as const;

export function loadRecentSearches(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      .slice(0, 6);
  } catch {
    return [];
  }
}

export function saveRecentSearch(term: string): string[] {
  const clean = term.trim().slice(0, 60);
  if (!clean) return loadRecentSearches();
  const prev = loadRecentSearches().filter(
    (item) => item.toLowerCase() !== clean.toLowerCase()
  );
  const next = [clean, ...prev].slice(0, 6);
  try {
    window.localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}

export function clearRecentSearches(): void {
  try {
    window.localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function searchCatalogProducts(
  queryText: string,
  allProducts: Product[],
  limit = 6
): Product[] {
  const q = queryText.trim().toLowerCase();
  if (!q) return [];
  const tokens = q.split(/\s+/).filter(Boolean);

  return allProducts
    .map((p) => {
      const nameL = p.name.toLowerCase();
      const varietyL = p.variety.toLowerCase();
      const materialL = p.material.toLowerCase();
      const specL = p.highlightSpec.toLowerCase();
      const catL = p.category.toLowerCase();
      const descL = p.description.toLowerCase();
      const finishesL = p.finishes.map((f) => f.name.toLowerCase()).join(' ');
      const haystack = `${nameL} ${varietyL} ${materialL} ${specL} ${catL} ${finishesL} ${descL}`;

      if (!tokens.every((t) => haystack.includes(t))) {
        return { product: p, score: 0 };
      }

      let score = 1;
      if (nameL.startsWith(q)) score += 12;
      else if (nameL.includes(q)) score += 8;
      if (varietyL.includes(q) || catL.includes(q)) score += 5;
      if (materialL.includes(q) || specL.includes(q)) score += 4;
      if (finishesL.includes(q)) score += 3;
      score += p.rating * 0.4;
      return { product: p, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.product);
}
