import type { PaymentMethodId } from '../types/profile';

export type StoredMethodProvider = 'stripe' | 'razorpay' | 'upi';

/**
 * Strictly non-sensitive tokenized payment method reference stored in browser storage.
 * Raw card numbers (PAN) and CVV codes are NEVER persisted.
 */
export interface StoredPaymentMethod {
  id: string;
  provider: StoredMethodProvider;
  method: Exclude<PaymentMethodId, 'cod'>;
  label: string;
  sublabel: string;
  brand?: string;
  last4?: string;
  expiry?: string;
  upiId?: string;
  upiApp?: string;
  bankName?: string;
  isDefault: boolean;
}

const STORAGE_KEY = 'waterholic_stored_payment_methods_v1';

const DEFAULT_STORED_METHODS: StoredPaymentMethod[] = [
  {
    id: 'pm_stripe_visa_4242',
    provider: 'stripe',
    method: 'card',
    label: 'Visa •••• 4242',
    sublabel: 'Exp 12/29 · Stripe Quick Pay',
    brand: 'Visa',
    last4: '4242',
    expiry: '12/29',
    isDefault: true,
  },
  {
    id: 'pm_upi_gpay_express',
    provider: 'upi',
    method: 'upi',
    label: 'GPay · member@okaxis',
    sublabel: 'Instant UPI One-Tap',
    upiApp: 'GPay',
    upiId: 'member@okaxis',
    isDefault: false,
  },
];

export function loadStoredPaymentMethods(): StoredPaymentMethod[] {
  if (typeof window === 'undefined') return DEFAULT_STORED_METHODS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STORED_METHODS;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return DEFAULT_STORED_METHODS;
    }
    return parsed
      .filter(
        (m): m is StoredPaymentMethod =>
          Boolean(m && typeof m === 'object' && typeof m.id === 'string' && typeof m.label === 'string')
      )
      .slice(0, 6);
  } catch {
    return DEFAULT_STORED_METHODS;
  }
}

export function persistStoredPaymentMethods(methods: StoredPaymentMethod[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(methods.slice(0, 6)));
  } catch {
    // Ignore storage quota restrictions
  }
}

export function upsertStoredPaymentMethod(
  existing: StoredPaymentMethod[],
  incoming: Omit<StoredPaymentMethod, 'isDefault'>
): StoredPaymentMethod[] {
  const deduped = existing.filter((item) => {
    if (incoming.method === 'card' && item.method === 'card') {
      return !(item.last4 === incoming.last4 && item.brand === incoming.brand);
    }
    if (incoming.method === 'upi' && item.method === 'upi') {
      return item.upiId?.toLowerCase() !== incoming.upiId?.toLowerCase();
    }
    return item.id !== incoming.id;
  });

  const next: StoredPaymentMethod[] = [
    { ...incoming, isDefault: true },
    ...deduped.map((item) => ({ ...item, isDefault: false })),
  ].slice(0, 6);

  persistStoredPaymentMethods(next);
  return next;
}

export function setDefaultStoredMethod(
  existing: StoredPaymentMethod[],
  targetId: string
): StoredPaymentMethod[] {
  const next = existing.map((item) => ({
    ...item,
    isDefault: item.id === targetId,
  }));
  persistStoredPaymentMethods(next);
  return next;
}

export function removeStoredPaymentMethod(
  existing: StoredPaymentMethod[],
  targetId: string
): StoredPaymentMethod[] {
  const filtered = existing.filter((item) => item.id !== targetId);
  if (filtered.length > 0 && !filtered.some((m) => m.isDefault)) {
    filtered[0] = { ...filtered[0], isDefault: true };
  }
  persistStoredPaymentMethods(filtered);
  return filtered;
}
