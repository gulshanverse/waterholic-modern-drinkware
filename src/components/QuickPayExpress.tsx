import { useEffect, useMemo, useRef, useState } from 'react';
import { loadStripe, type PaymentRequest, type Stripe } from '@stripe/stripe-js';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Loader2,
  MapPin,
  Smartphone,
  Trash2,
  Zap,
} from 'lucide-react';
import type {
  OrderRecord,
  PaymentMethodId,
  SavedAddress,
  UserProfile,
} from '../types/profile';
import type { BagLineItem } from './BagDrawer';
import { GIFT_WRAP_UNIT_FEE } from './BagDrawer';
import { useCurrency } from '../contexts/CurrencyContext';
import type { StoredPaymentMethod } from '../utils/storedPaymentMethods';
import { triggerAddToBagHaptic } from '../utils/hapticFeedback';

export interface PaymentGatewayCapabilities {
  loaded: boolean;
  stripeConfigured: boolean;
  stripePublishableKey: string | null;
  razorpayConfigured: boolean;
  razorpayKeyId: string | null;
}

interface QuickPayExpressProps {
  items: BagLineItem[];
  grandTotal: number;
  appliedPromoCode: string | null;
  studentDiscountActive: boolean;
  profile: UserProfile;
  addresses: SavedAddress[];
  storedMethods: StoredPaymentMethod[];
  gatewayConfig: PaymentGatewayCapabilities;
  onSelectDefaultMethod: (id: string) => void;
  onRemoveStoredMethod: (id: string) => void;
  onRequireDeliveryDetails: () => void;
  onQuickPayStart?: (info: {
    methodLabel: string;
    amountFormatted: string;
  }) => void;
  onQuickPayError?: () => void;
  onQuickPaySuccess: (order: OrderRecord, etaLabel: string) => void;
}

interface RazorpaySuccessPayload {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
  on: (event: string, cb: () => void) => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

const RAZORPAY_SDK_URL = 'https://checkout.razorpay.com/v1/checkout.js';

function loadRazorpayCheckoutSdk(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${RAZORPAY_SDK_URL}"]`
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), {
        once: true,
      });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = RAZORPAY_SDK_URL;
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function QuickPayExpress({
  items,
  grandTotal,
  appliedPromoCode,
  studentDiscountActive,
  profile,
  addresses,
  storedMethods,
  gatewayConfig,
  onSelectDefaultMethod,
  onRemoveStoredMethod,
  onRequireDeliveryDetails,
  onQuickPayStart,
  onQuickPayError,
  onQuickPaySuccess,
}: QuickPayExpressProps) {
  const { formatPrice, currency } = useCurrency();
  const [drawerExpanded, setDrawerExpanded] = useState(false);
  const [selectedAddressId, setSelectedAddressId] = useState<string>(() => {
    const def = addresses.find((a) => a.isDefault) ?? addresses[0];
    return def?.id ?? '';
  });
  const [isPaying, setIsPaying] = useState(false);
  const [quickError, setQuickError] = useState('');

  // Stripe JS SDK Payment Request (Apple Pay / Google Pay / Link)
  const stripeRef = useRef<Stripe | null>(null);
  const paymentRequestRef = useRef<PaymentRequest | null>(null);
  const [nativeWalletLabel, setNativeWalletLabel] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedAddressId && addresses.length > 0) {
      const def = addresses.find((a) => a.isDefault) ?? addresses[0];
      setSelectedAddressId(def.id);
    }
  }, [addresses, selectedAddressId]);

  const activeMethod = useMemo(() => {
    return (
      storedMethods.find((m) => m.isDefault) ??
      storedMethods[0] ??
      null
    );
  }, [storedMethods]);

  const activeAddress = useMemo(() => {
    return (
      addresses.find((a) => a.id === selectedAddressId) ??
      addresses.find((a) => a.isDefault) ??
      addresses[0] ??
      null
    );
  }, [addresses, selectedAddressId]);

  // Initialize official @stripe/stripe-js SDK PaymentRequest when publishable key is present
  useEffect(() => {
    if (
      !gatewayConfig.stripeConfigured ||
      !gatewayConfig.stripePublishableKey ||
      grandTotal <= 0
    ) {
      setNativeWalletLabel(null);
      return;
    }

    let cancelled = false;
    const countryIso = currency.code === 'IN' ? 'IN' : currency.code === 'GB' ? 'GB' : 'US';
    const amountMinor = Math.max(
      100,
      Math.round(grandTotal * currency.rateFromUsd * 100)
    );

    loadStripe(gatewayConfig.stripePublishableKey)
      .then(async (stripe) => {
        if (cancelled || !stripe) return;
        stripeRef.current = stripe;
        const pr = stripe.paymentRequest({
          country: countryIso,
          currency: currency.currencyCode.toLowerCase(),
          total: {
            label: 'Waterholic Express Order',
            amount: amountMinor,
          },
          requestPayerName: true,
          requestPayerEmail: true,
        });
        const availability = await pr.canMakePayment();
        if (cancelled || !availability) {
          setNativeWalletLabel(null);
          return;
        }
        paymentRequestRef.current = pr;
        if (availability.applePay) {
          setNativeWalletLabel('Apple Pay');
        } else if (availability.googlePay) {
          setNativeWalletLabel('Google Pay');
        } else {
          setNativeWalletLabel('Stripe Link');
        }
      })
      .catch(() => {
        if (!cancelled) setNativeWalletLabel(null);
      });

    return () => {
      cancelled = true;
    };
  }, [
    gatewayConfig.stripeConfigured,
    gatewayConfig.stripePublishableKey,
    grandTotal,
    currency.code,
    currency.currencyCode,
    currency.rateFromUsd,
  ]);

  if (!activeMethod || items.length === 0) {
    return null;
  }

  const resolvedCustomerName =
    activeAddress?.recipient?.trim() || profile.name?.trim() || 'Waterholic Member';
  const resolvedContact =
    profile.email?.trim() || profile.phone?.trim() || 'member@waterholic.store';
  const resolvedAddress = activeAddress
    ? `${activeAddress.street}, ${activeAddress.cityStateZip}`
    : '';

  const buildSanitizedItems = () =>
    items.map((item) => ({
      productId: item.productId,
      name: item.name,
      price: item.price,
      qty: item.qty,
      giftWrap: Boolean(item.gift?.giftWrap ?? item.giftWrapping),
      wrapFee: item.gift?.wrapFee ?? GIFT_WRAP_UNIT_FEE,
    }));

  const finalizeServerOrder = async (opts: {
    method: PaymentMethodId;
    paymentMeta: Record<string, string | undefined>;
    verifiedProviderRef?: string;
  }) => {
    const response = await fetch('/api/payments/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: buildSanitizedItems(),
        customerName: resolvedCustomerName,
        contact: resolvedContact,
        address: resolvedAddress,
        paymentMethod: opts.method,
        deliverySpeed: 'standard',
        promoCode: appliedPromoCode,
        studentDiscountActive,
        currencyCode: currency.currencyCode,
        localizedMultiplier: currency.rateFromUsd,
        verifiedProviderRef: opts.verifiedProviderRef,
        paymentMeta: opts.paymentMeta,
      }),
    });

    const payload = (await response.json()) as {
      ok?: boolean;
      error?: string;
      orderNumber?: string;
      transactionId?: string;
      paymentMethod?: PaymentMethodId;
      paymentSummary?: string;
      estimatedDeliveryLabel?: string;
      totals?: {
        subtotal: number;
        discountAmount: number;
        discountLabel?: string;
        giftWrapTotal: number;
        shippingCost: number;
        total: number;
      };
    };

    if (!response.ok || !payload.ok || !payload.orderNumber || !payload.totals) {
      throw new Error(
        payload.error || 'Unable to confirm Quick Pay order. Please try again.'
      );
    }

    const normalizedItems: BagLineItem[] = items.map((item) => {
      const hasWrap = Boolean(item.gift?.giftWrap ?? item.giftWrapping);
      const trimmedMsg = (item.gift?.message ?? item.giftMessage ?? '')
        .trim()
        .slice(0, 180);
      const trimmedRecipient = (item.gift?.recipientName ?? '')
        .trim()
        .slice(0, 60);
      const trimmedInstructions = (item.specialInstructions ?? '')
        .trim()
        .slice(0, 240);
      const trimmedAllergy = (item.allergyInfo ?? '').trim().slice(0, 240);

      const baseItem: BagLineItem = { ...item };
      if (trimmedInstructions) {
        baseItem.specialInstructions = trimmedInstructions;
      } else {
        delete baseItem.specialInstructions;
      }
      if (trimmedAllergy) {
        baseItem.allergyInfo = trimmedAllergy;
      } else {
        delete baseItem.allergyInfo;
      }

      if (!hasWrap && !trimmedMsg && !trimmedRecipient) {
        delete baseItem.gift;
        delete baseItem.giftWrapping;
        delete baseItem.giftMessage;
        return baseItem;
      }
      return {
        ...baseItem,
        giftWrapping: hasWrap,
        giftMessage: trimmedMsg,
        gift: {
          enabled: true,
          recipientName: trimmedRecipient,
          message: trimmedMsg,
          giftWrap: hasWrap,
          wrapStyle: hasWrap ? item.gift?.wrapStyle ?? 'ocean-linen' : 'none',
          wrapFee: hasWrap ? item.gift?.wrapFee || GIFT_WRAP_UNIT_FEE : 0,
        },
      };
    });

    const newOrder: OrderRecord = {
      orderNumber: payload.orderNumber,
      date: new Date().toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
      customerName: resolvedCustomerName,
      contact: resolvedContact,
      address: resolvedAddress,
      paymentMethod: payload.paymentMethod ?? opts.method,
      paymentSummary: payload.paymentSummary,
      transactionId: payload.transactionId,
      deliverySpeed: 'standard',
      items: normalizedItems,
      subtotal: payload.totals.subtotal,
      discountAmount: payload.totals.discountAmount,
      discountLabel: payload.totals.discountLabel,
      giftWrapTotal: payload.totals.giftWrapTotal,
      shippingCost: payload.totals.shippingCost,
      total: payload.totals.total,
      statusStep: 1,
    };

    triggerAddToBagHaptic(null);
    onQuickPaySuccess(
      newOrder,
      payload.estimatedDeliveryLabel ?? '3 - 5 business days'
    );
  };

  const handleQuickPayClick = async (useNativeBrowserWallet = false) => {
    if (isPaying) return;

    if (!resolvedAddress || resolvedAddress.length < 8) {
      setQuickError('Add a shipping address first to use Quick Pay.');
      onRequireDeliveryDetails();
      return;
    }

    setQuickError('');
    setIsPaying(true);
    onQuickPayStart?.({
      methodLabel: useNativeBrowserWallet
        ? nativeWalletLabel || 'Express Wallet'
        : activeMethod.label,
      amountFormatted: formatPrice(grandTotal),
    });

    try {
      // Step 1: Request authoritative server-side Quick Pay intent
      const intentRes = await fetch('/api/payments/quick-pay-intent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: buildSanitizedItems(),
          promoCode: appliedPromoCode,
          studentDiscountActive,
          deliverySpeed: 'standard',
          currencyCode: currency.currencyCode,
          localizedMultiplier: currency.rateFromUsd,
        }),
      });

      const intent = (await intentRes.json()) as {
        ok?: boolean;
        error?: string;
        provider?: 'stripe' | 'razorpay' | 'stripe_sandbox';
        intentId?: string;
        clientSecret?: string;
        razorpayOrderId?: string;
        razorpayKeyId?: string;
        currencyCode?: string;
        minorUnits?: number;
      };

      if (!intentRes.ok || !intent.ok || !intent.intentId) {
        throw new Error(intent.error || 'Could not start Quick Pay session.');
      }

      // Path A: Native Browser Wallet via @stripe/stripe-js PaymentRequest API
      if (
        useNativeBrowserWallet &&
        intent.provider === 'stripe' &&
        intent.clientSecret &&
        stripeRef.current &&
        paymentRequestRef.current
      ) {
        const stripe = stripeRef.current;
        const pr = paymentRequestRef.current;

        const confirmedRef = await new Promise<string>((resolve, reject) => {
          let settled = false;
          const onPaymentMethod = async (ev: {
            paymentMethod: { id: string; card?: { brand?: string; last4?: string } };
            complete: (status: 'success' | 'fail') => void;
          }) => {
            try {
              const { error: confirmErr, paymentIntent } =
                await stripe.confirmCardPayment(
                  intent.clientSecret!,
                  { payment_method: ev.paymentMethod.id },
                  { handleActions: false }
                );
              if (confirmErr) {
                ev.complete('fail');
                if (!settled) {
                  settled = true;
                  reject(new Error(confirmErr.message || 'Wallet payment declined.'));
                }
                return;
              }
              ev.complete('success');
              if (paymentIntent?.status === 'requires_action') {
                const { error: nextErr } = await stripe.confirmCardPayment(
                  intent.clientSecret!
                );
                if (nextErr) {
                  if (!settled) {
                    settled = true;
                    reject(new Error(nextErr.message || 'Authentication failed.'));
                  }
                  return;
                }
              }
              if (!settled) {
                settled = true;
                resolve(paymentIntent?.id || intent.intentId!);
              }
            } catch (err) {
              ev.complete('fail');
              if (!settled) {
                settled = true;
                reject(err);
              }
            }
          };

          pr.once('paymentmethod', onPaymentMethod);
          pr.once('cancel', () => {
            if (!settled) {
              settled = true;
              reject(new Error('Express wallet sheet cancelled.'));
            }
          });
          pr.show();
        });

        await finalizeServerOrder({
          method: 'card',
          verifiedProviderRef: confirmedRef,
          paymentMeta: {
            cardBrand: activeMethod.brand || 'Card',
            cardLast4: activeMethod.last4 || '4242',
            quickPayProvider: nativeWalletLabel || 'Stripe Quick Pay',
          },
        });
        return;
      }

      // Path B: Live Razorpay Checkout SDK popup + server HMAC-SHA256 signature check
      if (
        intent.provider === 'razorpay' &&
        intent.razorpayOrderId &&
        intent.razorpayKeyId
      ) {
        const loaded = await loadRazorpayCheckoutSdk();
        if (!loaded || !window.Razorpay) {
          throw new Error('Unable to load Razorpay Checkout SDK.');
        }

        const rzpVerifiedPaymentId = await new Promise<string>(
          (resolve, reject) => {
            const rzp = new window.Razorpay!({
              key: intent.razorpayKeyId,
              amount: intent.minorUnits,
              currency: intent.currencyCode || 'INR',
              name: 'Waterholic',
              description: `Quick Pay (${items.length} ${items.length === 1 ? 'item' : 'items'})`,
              order_id: intent.razorpayOrderId,
              prefill: {
                name: resolvedCustomerName,
                email: resolvedContact.includes('@') ? resolvedContact : undefined,
                contact: !resolvedContact.includes('@') ? resolvedContact : undefined,
              },
              theme: { color: '#0284c7' },
              modal: {
                ondismiss: () => reject(new Error('Razorpay payment cancelled.')),
              },
              handler: async (resp: RazorpaySuccessPayload) => {
                try {
                  const verifyRes = await fetch('/api/payments/verify-razorpay', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(resp),
                  });
                  const verifyData = (await verifyRes.json()) as {
                    ok?: boolean;
                    paymentId?: string;
                    error?: string;
                  };
                  if (!verifyRes.ok || !verifyData.ok || !verifyData.paymentId) {
                    reject(
                      new Error(
                        verifyData.error || 'Could not verify Razorpay signature.'
                      )
                    );
                    return;
                  }
                  resolve(verifyData.paymentId);
                } catch (err) {
                  reject(err);
                }
              },
            });
            rzp.open();
          }
        );

        await finalizeServerOrder({
          method: activeMethod.method,
          verifiedProviderRef: rzpVerifiedPaymentId,
          paymentMeta:
            activeMethod.method === 'upi'
              ? { upiApp: activeMethod.upiApp || 'UPI', upiId: activeMethod.upiId }
              : activeMethod.method === 'netbanking'
                ? { bankName: activeMethod.bankName || 'Razorpay Express' }
                : {
                    cardBrand: activeMethod.brand || 'Card',
                    cardLast4: activeMethod.last4 || '4242',
                    quickPayProvider: 'Razorpay Quick Pay',
                  },
        });
        return;
      }

      // Path C: Stored Method One-Tap Quick Pay via Stripe SDK Vault / Verified Express
      const paymentMeta =
        activeMethod.method === 'upi'
          ? {
              upiApp: activeMethod.upiApp || 'UPI',
              upiId: activeMethod.upiId,
            }
          : activeMethod.method === 'netbanking'
            ? {
                bankName: activeMethod.bankName || activeMethod.label,
              }
            : {
                cardBrand: activeMethod.brand || 'Card',
                cardLast4: activeMethod.last4 || '4242',
                quickPayProvider:
                  intent.provider === 'stripe' ? 'Stripe Quick Pay' : 'Quick Pay',
              };

      await finalizeServerOrder({
        method: activeMethod.method,
        verifiedProviderRef: intent.intentId,
        paymentMeta,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Quick Pay could not be completed.';
      setQuickError(msg);
      onQuickPayError?.();
    } finally {
      setIsPaying(false);
    }
  };

  const sdkProviderCaption = gatewayConfig.stripeConfigured
    ? 'Stripe Express'
    : gatewayConfig.razorpayConfigured
      ? 'Razorpay Express'
      : 'Stripe SDK Vault';

  return (
    <div className="quick-pay-box" aria-label="Express Quick Pay checkout">
      <div className="quick-pay-head">
        <div className="quick-pay-title-wrap">
          <Zap size={14} aria-hidden="true" />
          <span className="quick-pay-title">Quick Pay</span>
          <span className="quick-pay-sep" aria-hidden="true">
            ·
          </span>
          <span className="quick-pay-sdk-caption">{sdkProviderCaption}</span>
        </div>

        <button
          type="button"
          className="quick-pay-toggle-btn"
          aria-expanded={drawerExpanded}
          onClick={() => setDrawerExpanded((prev) => !prev)}
        >
          <span>{drawerExpanded ? 'Done' : 'Change'}</span>
          {drawerExpanded ? (
            <ChevronUp size={13} aria-hidden="true" />
          ) : (
            <ChevronDown size={13} aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Active Stored Method + Destination Preview */}
      <div className="quick-pay-summary">
        <div className="quick-pay-method-line">
          {activeMethod.method === 'upi' ? (
            <Smartphone size={14} aria-hidden="true" />
          ) : (
            <CreditCard size={14} aria-hidden="true" />
          )}
          <strong className="quick-pay-method-label">{activeMethod.label}</strong>
          <span className="quick-pay-method-sub">{activeMethod.sublabel}</span>
        </div>

        {activeAddress ? (
          <div className="quick-pay-addr-line">
            <MapPin size={12} aria-hidden="true" />
            <span>
              Ship to {activeAddress.label}: {activeAddress.cityStateZip}
            </span>
          </div>
        ) : (
          <div className="quick-pay-addr-line">
            <MapPin size={12} aria-hidden="true" />
            <span>Delivery address needed before express checkout</span>
          </div>
        )}
      </div>

      {/* Expandable Stored Method & Saved Address Switcher */}
      {drawerExpanded && (
        <div className="quick-pay-switcher">
          <div className="quick-pay-switcher-group">
            <span className="quick-pay-switcher-label">Stored Payment Methods</span>
            <div className="quick-pay-method-list">
              {storedMethods.map((method) => {
                const isSelected = method.id === activeMethod.id;
                return (
                  <div
                    key={method.id}
                    className={`quick-pay-method-item${isSelected ? ' is-active' : ''}`}
                  >
                    <button
                      type="button"
                      className="quick-pay-method-select"
                      onClick={() => {
                        onSelectDefaultMethod(method.id);
                        setQuickError('');
                      }}
                    >
                      <span className="quick-pay-radio" aria-hidden="true">
                        {isSelected && <Check size={10} strokeWidth={3} />}
                      </span>
                      <span className="quick-pay-method-copy">
                        <strong>{method.label}</strong>
                        <span>{method.sublabel}</span>
                      </span>
                    </button>
                    {storedMethods.length > 1 && (
                      <button
                        type="button"
                        className="quick-pay-remove-btn"
                        aria-label={`Remove ${method.label}`}
                        onClick={() => onRemoveStoredMethod(method.id)}
                      >
                        <Trash2 size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {addresses.length > 1 && (
            <div className="quick-pay-switcher-group">
              <label
                htmlFor="quick-pay-addr-select"
                className="quick-pay-switcher-label"
              >
                Express Delivery Address
              </label>
              <select
                id="quick-pay-addr-select"
                className="quick-pay-select"
                value={activeAddress?.id ?? ''}
                onChange={(e) => setSelectedAddressId(e.target.value)}
              >
                {addresses.map((addr) => (
                  <option key={addr.id} value={addr.id}>
                    {addr.label} ({addr.street}, {addr.cityStateZip})
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}

      {quickError && (
        <p className="quick-pay-error" role="alert">
          {quickError}
        </p>
      )}

      <div className="quick-pay-actions">
        {nativeWalletLabel && (
          <button
            type="button"
            className="btn quick-pay-wallet-btn btn-full"
            disabled={isPaying}
            onClick={() => void handleQuickPayClick(true)}
          >
            {isPaying ? (
              <Loader2 size={15} className="spin-icon" aria-hidden="true" />
            ) : (
              <Zap size={15} aria-hidden="true" />
            )}
            <span className="tabular-nums">
              {nativeWalletLabel} · {formatPrice(grandTotal)}
            </span>
          </button>
        )}

        <button
          type="button"
          className="btn quick-pay-cta btn-full"
          disabled={isPaying}
          onClick={() => void handleQuickPayClick(false)}
        >
          {isPaying ? (
            <>
              <Loader2 size={15} className="spin-icon" aria-hidden="true" />
              <span>Authorizing Quick Pay...</span>
            </>
          ) : (
            <>
              <Zap size={15} aria-hidden="true" />
              <span className="tabular-nums">
                Quick Pay · {formatPrice(grandTotal)}
              </span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
