import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Bookmark,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  CreditCard,
  Download,
  Gift,
  Loader2,
  Lock,
  MapPin,
  QrCode,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Truck,
  Wallet,
} from 'lucide-react';
import type {
  OrderRecord,
  PaymentMethodId,
  SavedAddress,
  SubscriptionCadenceDays,
  UserProfile,
} from '../types/profile';
import { BottleColorImage } from './BottleColorImage';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { evaluateGlacierEliteStatus } from '../utils/referrals';
import { createSubscriptionInCloud } from '../services/firestoreCommerceSuite';
import {
  buildUpiPaymentUri,
  detectCardBrand,
  downloadOrderInvoicePng,
  formatCardExpiry,
  formatCardNumber,
  getPaymentMethodLabel,
  stripDigits,
  validateCardExpiry,
  validateLuhn,
  validateUpiId,
} from '../utils/paymentHelpers';
import { triggerAddToBagHaptic } from '../utils/hapticFeedback';
import {
  loadStoredPaymentMethods,
  removeStoredPaymentMethod,
  setDefaultStoredMethod,
  upsertStoredPaymentMethod,
  type StoredPaymentMethod,
} from '../utils/storedPaymentMethods';
import {
  QuickPayExpress,
  type PaymentGatewayCapabilities,
} from './QuickPayExpress';
import {
  PaymentStatusOverlay,
  type PaymentAnimationStage,
} from './PaymentStatusOverlay';
import { BagSubtotalBreakdownChart } from './BagSubtotalBreakdownChart';
import {
  BagCouponsPanel,
  BagCrossSellStrip,
  BagSavedForLaterShelf,
} from './BagCommerceUpgrades';
import { PRODUCTS, type Product } from '../data/products';
import {
  COUPON_MAP,
  evaluateCouponEligibility,
  getCartCrossSellProducts,
} from '../utils/commerceLaunch';

export type GiftWrapStyleId =
  | 'none'
  | 'ocean-linen'
  | 'alpine-kraft'
  | 'rose-ribbon';

export interface BagItemGiftOptions {
  enabled: boolean;
  recipientName?: string;
  message: string;
  giftWrap: boolean;
  wrapStyle: GiftWrapStyleId;
  wrapFee: number;
}

export type GiftOptions = BagItemGiftOptions;

export interface BagItemFulfillmentNotes {
  specialInstructions?: string;
  allergyInfo?: string;
}

export interface BagLineItem {
  key: string;
  productId: string;
  name: string;
  finishName: string;
  finishId?: string;
  finishHex?: string;
  finishIsTransparent?: boolean;
  finishFilter?: string;
  sizeLabel: string;
  price: number;
  qty: number;
  image: string;
  gift?: BagItemGiftOptions;
  giftWrapping?: boolean;
  giftMessage?: string;
  specialInstructions?: string;
  allergyInfo?: string;
  subscription?: {
    cadenceDays: SubscriptionCadenceDays;
    discountPct: number;
  };
}

export const GIFT_WRAP_UNIT_FEE = 2;
const MAX_GIFT_MESSAGE_LENGTH = 180;
const MAX_RECIPIENT_LENGTH = 60;
export const MAX_FULFILLMENT_NOTE_LENGTH = 240;

export const GIFT_WRAP_OPTIONS: {
  id: Exclude<GiftWrapStyleId, 'none'>;
  name: string;
  detail: string;
  swatch: string;
}[] = [
  {
    id: 'ocean-linen',
    name: 'Ocean Linen Box',
    detail: 'Matte recycled box + braided cord',
    swatch: '#0284C7',
  },
  {
    id: 'alpine-kraft',
    name: 'Alpine Kraft',
    detail: 'FSC embossed sleeve + pine ribbon',
    swatch: '#48634B',
  },
  {
    id: 'rose-ribbon',
    name: 'Rose Quartz Foil',
    detail: 'Soft blush wrap + satin bow',
    swatch: '#E495A6',
  },
];

const QUICK_GIFT_NOTES = [
  'Stay hydrated out there!',
  'Happy Birthday! Cheers to crisp sips!',
  'Finals week fuel. You have got this!',
];

const UPI_APPS = ['GPay', 'PhonePe', 'Paytm', 'BHIM'] as const;

const BANKS_AND_WALLETS = [
  'HDFC Bank',
  'ICICI Bank',
  'SBI',
  'Axis Bank',
  'Kotak Mahindra',
  'Apple Pay',
  'Google Pay',
  'Amazon Pay',
] as const;

export function getGiftWrapLabel(styleId?: GiftWrapStyleId): string {
  const match = GIFT_WRAP_OPTIONS.find((opt) => opt.id === styleId);
  return match ? match.name : 'Signature Gift Wrap';
}

interface BagDrawerProps {
  open: boolean;
  initialStep?: 'bag' | 'delivery';
  items: BagLineItem[];
  savedForLater?: BagLineItem[];
  studentDiscountActive: boolean;
  profile: UserProfile;
  addresses: SavedAddress[];
  onClose: () => void;
  onUpdateQty: (key: string, delta: number) => void;
  onUpdateItemGift: (key: string, gift: BagItemGiftOptions | undefined) => void;
  onUpdateItemNotes: (key: string, notes: BagItemFulfillmentNotes) => void;
  onRemoveItem: (key: string) => void;
  onSaveForLater?: (key: string) => void;
  onMoveSavedToBag?: (key: string) => void;
  onRemoveSavedForLater?: (key: string) => void;
  onQuickAddCrossSell?: (product: Product) => void;
  onClearBag: () => void;
  onOrderPlaced: (order: OrderRecord) => void;
  onViewOrderInProfile: () => void;
}

interface GatewayConfigState extends PaymentGatewayCapabilities {
  liveAvailable: boolean;
}

const FREE_SHIPPING_THRESHOLD = 18;
const STANDARD_SHIPPING_FEE = 2;
const PRIORITY_SHIPPING_FEE = 4;

export function BagDrawer({
  open,
  initialStep = 'bag',
  items,
  savedForLater = [],
  studentDiscountActive,
  profile,
  addresses,
  onClose,
  onUpdateQty,
  onUpdateItemGift,
  onUpdateItemNotes,
  onRemoveItem,
  onSaveForLater,
  onMoveSavedToBag,
  onRemoveSavedForLater,
  onQuickAddCrossSell,
  onClearBag,
  onOrderPlaced,
  onViewOrderInProfile,
}: BagDrawerProps) {
  const { user, cloudReferrals, claimedReferralCode } = useAuth();
  const glacierStatus = useMemo(
    () => evaluateGlacierEliteStatus(cloudReferrals.length),
    [cloudReferrals.length]
  );
  const hasGlacierPerk =
    glacierStatus.isGlacierElite || Boolean(claimedReferralCode);
  const { formatPrice, currency } = useCurrency();
  const [step, setStep] = useState<'bag' | 'delivery' | 'payment' | 'confirmed'>(
    initialStep
  );
  const [customerName, setCustomerName] = useState(profile.name);
  const [contact, setContact] = useState(profile.email);
  const [streetAddress, setStreetAddress] = useState('');
  const [cityStateZip, setCityStateZip] = useState('');
  const [deliverySpeed, setDeliverySpeed] = useState<'standard' | 'priority'>(
    'standard'
  );
  const [scheduledDropOffSlot, setScheduledDropOffSlot] =
    useState<string>('Anytime Today');
  const [scheduledDropOffSpot, setScheduledDropOffSpot] =
    useState<string>('Dorm Lobby');
  const [bagSnapshotFeedback, setBagSnapshotFeedback] = useState<string | null>(null);
  const [hasBagSnapshot, setHasBagSnapshot] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const raw = window.localStorage.getItem('wh_saved_bag_snapshot_v1');
      return Boolean(raw && JSON.parse(raw)?.length);
    } catch {
      return false;
    }
  });
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>(
    currency.currencyCode === 'INR' ? 'upi' : 'card'
  );

  // UPI state
  const [upiApp, setUpiApp] = useState<(typeof UPI_APPS)[number]>('GPay');
  const [upiId, setUpiId] = useState('');
  const [upiVerified, setUpiVerified] = useState(false);
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string>('');

  // Card state (strictly ephemeral in client UI, never sent raw or persisted)
  const [cardHolderName, setCardHolderName] = useState(profile.name);
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');

  // Net banking / wallets
  const [selectedBank, setSelectedBank] =
    useState<(typeof BANKS_AND_WALLETS)[number]>('HDFC Bank');

  // Stored payment methods for Express Quick Pay (non-sensitive masked tokens only)
  const [storedMethods, setStoredMethods] = useState<StoredPaymentMethod[]>(() =>
    loadStoredPaymentMethods()
  );
  const [saveMethodForQuickPay, setSaveMethodForQuickPay] = useState(true);

  // Promo, errors & submission
  const [promoInput, setPromoInput] = useState('');
  const [appliedPromoCode, setAppliedPromoCode] = useState<string | null>(null);
  const [glacierAutoApplied, setGlacierAutoApplied] = useState(false);
  const [promoError, setPromoError] = useState('');
  const [formError, setFormError] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [gatewayConfig, setGatewayConfig] = useState<GatewayConfigState>({
    loaded: false,
    liveAvailable: false,
    stripeConfigured: false,
    stripePublishableKey: null,
    razorpayConfigured: false,
    razorpayKeyId: null,
  });

  const [confirmedOrder, setConfirmedOrder] = useState<OrderRecord | null>(null);
  const [confirmedEta, setConfirmedEta] = useState<string>('');
  const [expandedGiftKeys, setExpandedGiftKeys] = useState<
    Record<string, boolean>
  >({});
  const [noteTabByKey, setNoteTabByKey] = useState<
    Record<string, 'instructions' | 'allergy'>
  >({});

  // GSAP Payment Processing -> Success Confirmation transition state
  const [paymentStage, setPaymentStage] =
    useState<PaymentAnimationStage>('idle');
  const [paymentStageMeta, setPaymentStageMeta] = useState<{
    methodLabel: string;
    amountFormatted: string;
    orderNumber?: string;
  }>({
    methodLabel: 'Express Payment',
    amountFormatted: '',
  });
  const processingStartedAtRef = useRef<number>(0);
  const transitionTimerRef = useRef<number | null>(null);
  const receiptContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return () => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
      }
    };
  }, []);

  const beginPaymentTransition = useCallback(
    (methodLabel: string, amountFormatted: string) => {
      if (transitionTimerRef.current !== null) {
        window.clearTimeout(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
      processingStartedAtRef.current = performance.now();
      setPaymentStageMeta({ methodLabel, amountFormatted });
      setPaymentStage('processing');
    },
    []
  );

  const abortPaymentTransition = useCallback(() => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    setPaymentStage('idle');
  }, []);

  const completePaymentTransition = useCallback(
    (newOrder: OrderRecord, etaLabel: string) => {
      const finalizeToSuccess = () => {
        // Persist any Subscribe & Save items as active Firestore subscriptions
        if (user) {
          newOrder.items.forEach((line) => {
            if (line.subscription) {
              void createSubscriptionInCloud(user, {
                productId: line.productId,
                productName: line.name,
                finishName: line.finishName,
                sizeLabel: line.sizeLabel,
                image: line.image,
                cadenceDays: line.subscription.cadenceDays,
                discountPct: line.subscription.discountPct,
                unitPrice: line.price,
              });
            }
          });
        }
        setConfirmedOrder(newOrder);
        setConfirmedEta(etaLabel);
        onOrderPlaced(newOrder);
        onClearBag();
        setStep('confirmed');
        setPaymentStageMeta({
          methodLabel: getPaymentMethodLabel(
            newOrder.paymentMethod,
            newOrder.paymentSummary
          ),
          amountFormatted: formatPrice(newOrder.total),
          orderNumber: newOrder.orderNumber,
        });
        setPaymentStage('success');
      };

      const elapsed = performance.now() - processingStartedAtRef.current;
      const minProcessingMs = 680;
      const remaining = Math.max(0, minProcessingMs - elapsed);

      if (remaining > 0) {
        transitionTimerRef.current = window.setTimeout(() => {
          transitionTimerRef.current = null;
          finalizeToSuccess();
        }, remaining);
      } else {
        finalizeToSuccess();
      }
    },
    [formatPrice, onClearBag, onOrderPlaced, user]
  );

  // Instant Checkout Auto-Apply for Glacier Elite members & referred friends
  useEffect(() => {
    if (!open || items.length === 0 || !hasGlacierPerk) return;
    if (!appliedPromoCode) {
      setAppliedPromoCode('GLACIER15');
      setGlacierAutoApplied(true);
    }
  }, [open, items.length, hasGlacierPerk, appliedPromoCode]);

  // Staggered GSAP entrance for the confirmed digital receipt once the success overlay settles
  useLayoutEffect(() => {
    if (step !== 'confirmed' || paymentStage !== 'idle' || !receiptContainerRef.current) {
      return;
    }
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    const ctx = gsap.context(() => {
      const children = receiptContainerRef.current?.children;
      if (!children || children.length === 0) return;
      gsap.fromTo(
        children,
        { opacity: 0, y: 14 },
        {
          opacity: 1,
          y: 0,
          duration: 0.38,
          stagger: 0.055,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
        }
      );
    }, receiptContainerRef);

    return () => ctx.revert();
  }, [step, paymentStage, confirmedOrder?.orderNumber]);

  // Sync preferred default payment rail when currency switches (only before entering payment)
  useEffect(() => {
    if (step === 'bag') {
      setPaymentMethod(currency.currencyCode === 'INR' ? 'upi' : 'card');
    }
  }, [currency.currencyCode, step]);

  // Fetch gateway config once when drawer opens
  useEffect(() => {
    if (!open || gatewayConfig.loaded) return;
    let cancelled = false;
    fetch('/api/payments/config')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            stripeConfigured?: boolean;
            stripePublishableKey?: string | null;
            razorpayConfigured?: boolean;
            razorpayKeyId?: string | null;
          } | null
        ) => {
          if (cancelled || !data) return;
          setGatewayConfig({
            loaded: true,
            liveAvailable: Boolean(
              data.stripeConfigured || data.razorpayConfigured
            ),
            stripeConfigured: Boolean(data.stripeConfigured),
            stripePublishableKey: data.stripePublishableKey ?? null,
            razorpayConfigured: Boolean(data.razorpayConfigured),
            razorpayKeyId: data.razorpayKeyId ?? null,
          });
        }
      )
      .catch(() => {
        if (!cancelled) {
          setGatewayConfig({
            loaded: true,
            liveAvailable: false,
            stripeConfigured: false,
            stripePublishableKey: null,
            razorpayConfigured: false,
            razorpayKeyId: null,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, gatewayConfig.loaded]);

  // Jump straight to delivery when Buy Now opens the drawer
  useEffect(() => {
    if (!open) return;
    if (initialStep === 'delivery' && items.length > 0 && step === 'bag') {
      setStep('delivery');
    }
  }, [open, initialStep, items.length, step]);

  // Pre-fill delivery fields from profile, saved PIN/ZIP & default saved address
  useEffect(() => {
    if (step !== 'delivery') return;
    if (!customerName && profile.name) setCustomerName(profile.name);
    if (!cardHolderName && profile.name) setCardHolderName(profile.name);
    if (!contact && (profile.email || profile.phone)) {
      setContact(profile.email || profile.phone);
    }
    if (!streetAddress && !cityStateZip && addresses.length > 0) {
      const def = addresses.find((a) => a.isDefault) ?? addresses[0];
      setStreetAddress(def.street);
      setCityStateZip(def.cityStateZip);
    } else if (!cityStateZip && profile.savedPincode) {
      setCityStateZip(profile.savedPincode);
    }
  }, [
    step,
    profile,
    addresses,
    customerName,
    cardHolderName,
    contact,
    streetAddress,
    cityStateZip,
  ]);

  const subtotal = items.reduce((sum, item) => sum + item.price * item.qty, 0);
  const promoObj = appliedPromoCode ? COUPON_MAP[appliedPromoCode] : null;
  const promoIsEligible = promoObj ? subtotal >= promoObj.minSubtotalUsd : false;
  const activePromoObj = promoIsEligible ? promoObj : null;
  const effectivePct = Math.max(
    studentDiscountActive ? 0.15 : 0,
    activePromoObj?.pctOff ?? 0
  );
  const discountAmount = Math.round(subtotal * effectivePct);
  const discountLabel =
    effectivePct === 0
      ? undefined
      : activePromoObj && activePromoObj.pctOff >= (studentDiscountActive ? 0.15 : 0)
        ? activePromoObj.label
        : 'Student Discount (15% .edu)';

  const crossSellProducts = useMemo(
    () => getCartCrossSellProducts(items, PRODUCTS, 3),
    [items]
  );

  const giftWrapUnits = items.reduce(
    (sum, item) =>
      sum + (Boolean(item.gift?.giftWrap ?? item.giftWrapping) ? item.qty : 0),
    0
  );
  const giftWrapTotal = items.reduce((sum, item) => {
    const hasWrap = Boolean(item.gift?.giftWrap ?? item.giftWrapping);
    if (hasWrap) {
      const unitFee = item.gift?.wrapFee || GIFT_WRAP_UNIT_FEE;
      return sum + unitFee * item.qty;
    }
    return sum;
  }, 0);
  const giftedItems = items.filter((item) => {
    const hasWrap = Boolean(item.gift?.giftWrap ?? item.giftWrapping);
    const msg = (item.gift?.message ?? item.giftMessage ?? '').trim();
    const recipient = (item.gift?.recipientName ?? '').trim();
    return hasWrap || Boolean(msg) || Boolean(recipient);
  });
  const notedItems = items.filter(
    (item) =>
      Boolean(item.specialInstructions?.trim()) ||
      Boolean(item.allergyInfo?.trim())
  );

  const discountedSubtotal = Math.max(0, subtotal - discountAmount);
  const totalCount = items.reduce((sum, item) => sum + item.qty, 0);
  const hasGlacierFreeShip = glacierStatus.currentTier.level >= 2;
  const qualifiesFreeStandard =
    discountedSubtotal >= FREE_SHIPPING_THRESHOLD ||
    Boolean(activePromoObj?.freeShip) ||
    hasGlacierFreeShip;
  const standardFee =
    items.length === 0 || qualifiesFreeStandard ? 0 : STANDARD_SHIPPING_FEE;
  const shippingCost =
    items.length === 0
      ? 0
      : deliverySpeed === 'priority'
        ? PRIORITY_SHIPPING_FEE
        : standardFee;
  const grandTotal = discountedSubtotal + giftWrapTotal + shippingCost;
  const remainingForFree = Math.max(
    0,
    FREE_SHIPPING_THRESHOLD - discountedSubtotal
  );
  const shippingPct = Math.min(
    100,
    (discountedSubtotal / FREE_SHIPPING_THRESHOLD) * 100
  );

  const combinedAddress = useMemo(() => {
    return [streetAddress.trim(), cityStateZip.trim()]
      .filter(Boolean)
      .join(', ');
  }, [streetAddress, cityStateZip]);

  // Generate scannable UPI QR code when on the Payment step with UPI selected
  useEffect(() => {
    if (step !== 'payment' || paymentMethod !== 'upi' || grandTotal <= 0) {
      return;
    }
    let cancelled = false;
    const amountInr = Math.max(1, Math.round(grandTotal * 84));
    const uri = buildUpiPaymentUri({
      amountInr,
      orderRef: `WH${totalCount}${amountInr}`,
    });
    QRCode.toDataURL(uri, {
      width: 220,
      margin: 1,
      color: { dark: '#071828', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (!cancelled) setUpiQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setUpiQrDataUrl('');
      });
    return () => {
      cancelled = true;
    };
  }, [step, paymentMethod, grandTotal, totalCount]);

  const cardBrand = useMemo(() => detectCardBrand(cardNumber), [cardNumber]);

  const handleUpdateGiftField = (
    item: BagLineItem,
    patch: Partial<BagItemGiftOptions>
  ) => {
    const current: BagItemGiftOptions = item.gift ?? {
      enabled: Boolean(item.giftWrapping || item.giftMessage?.trim()),
      recipientName: '',
      message: item.giftMessage ?? '',
      giftWrap: Boolean(item.giftWrapping),
      wrapStyle: 'ocean-linen',
      wrapFee: item.giftWrapping ? GIFT_WRAP_UNIT_FEE : 0,
    };
    const nextGiftWrap =
      typeof patch.giftWrap === 'boolean' ? patch.giftWrap : current.giftWrap;
    const nextWrapStyle: GiftWrapStyleId = nextGiftWrap
      ? patch.wrapStyle && patch.wrapStyle !== 'none'
        ? patch.wrapStyle
        : current.wrapStyle !== 'none'
          ? current.wrapStyle
          : 'ocean-linen'
      : 'none';
    const nextRecipient = (
      patch.recipientName ??
      current.recipientName ??
      ''
    ).slice(0, MAX_RECIPIENT_LENGTH);
    const nextMessage = (patch.message ?? current.message ?? '').slice(
      0,
      MAX_GIFT_MESSAGE_LENGTH
    );
    const hasAnyGiftOption =
      nextGiftWrap || Boolean(nextMessage.trim()) || Boolean(nextRecipient.trim());

    if (!hasAnyGiftOption && !nextMessage && !nextRecipient) {
      onUpdateItemGift(item.key, undefined);
      return;
    }

    onUpdateItemGift(item.key, {
      ...current,
      ...patch,
      enabled: hasAnyGiftOption,
      giftWrap: nextGiftWrap,
      wrapStyle: nextWrapStyle,
      wrapFee: nextGiftWrap ? GIFT_WRAP_UNIT_FEE : 0,
      recipientName: nextRecipient,
      message: nextMessage,
    });
  };

  const handleClose = () => {
    if (paymentStage !== 'idle') return;
    if (step === 'confirmed') {
      setStep('bag');
    }
    setFormError('');
    onClose();
  };

  const applyCouponByCode = (rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    if (!code) return;
    const evaluation = evaluateCouponEligibility(code, subtotal);
    if (evaluation.eligible && evaluation.coupon) {
      setAppliedPromoCode(evaluation.coupon.code);
      setPromoError('');
      setPromoInput('');
    } else {
      setPromoError(
        evaluation.reason ||
          'Invalid code. Try WATER10, FIRST10, HYDRATE20, CAMPUS15, or FREESHIP.'
      );
    }
  };

  const handleApplyPromo = (e: React.FormEvent) => {
    e.preventDefault();
    applyCouponByCode(promoInput);
  };

  const handleContinueToPayment = (e: React.FormEvent) => {
    e.preventDefault();
    if (customerName.trim().length < 2) {
      setFormError('Please enter your full name.');
      return;
    }
    if (contact.trim().length < 5) {
      setFormError('Please enter a valid email address or phone number.');
      return;
    }
    if (combinedAddress.length < 8) {
      setFormError('Please enter your street address, city, and postal code.');
      return;
    }
    setFormError('');
    if (!cardHolderName.trim()) {
      setCardHolderName(customerName.trim());
    }
    setStep('payment');
  };

  const handleFillTestCard = () => {
    setCardHolderName(customerName.trim() || profile.name || 'Alex Mercer');
    setCardNumber('4242 4242 4242 4242');
    setCardExpiry('12/29');
    setCardCvv('424');
    setFormError('');
  };

  const handleVerifyUpi = () => {
    if (!validateUpiId(upiId)) {
      setUpiVerified(false);
      setFormError('Enter a valid UPI ID such as alex@okaxis or name@ybl.');
      return;
    }
    setFormError('');
    setUpiVerified(true);
  };

  const handleCompletePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isProcessing) return;

    // Client-side payment validation (raw card details never leave browser)
    let paymentMeta: {
      upiId?: string;
      upiApp?: string;
      cardBrand?: string;
      cardLast4?: string;
      bankName?: string;
    } = {};

    if (paymentMethod === 'upi') {
      const trimmedUpi = upiId.trim();
      if (trimmedUpi && !validateUpiId(trimmedUpi)) {
        setFormError('Please enter a valid UPI ID (example: name@okaxis) or leave blank to pay via QR.');
        return;
      }
      paymentMeta = {
        upiApp,
        upiId: trimmedUpi || undefined,
      };
    } else if (paymentMethod === 'card') {
      const digits = stripDigits(cardNumber);
      if (!cardHolderName.trim()) {
        setFormError('Please enter the cardholder name.');
        return;
      }
      if (!validateLuhn(digits)) {
        setFormError('Please enter a valid card number.');
        return;
      }
      if (!validateCardExpiry(cardExpiry)) {
        setFormError('Please enter a valid future expiry date (MM/YY).');
        return;
      }
      const cvvDigits = stripDigits(cardCvv);
      if (cvvDigits.length < 3 || cvvDigits.length > 4) {
        setFormError('Please enter a valid 3 or 4 digit security code.');
        return;
      }
      paymentMeta = {
        cardBrand,
        cardLast4: digits.slice(-4),
      };
    } else if (paymentMethod === 'netbanking') {
      paymentMeta = {
        bankName: selectedBank,
      };
    }

    setFormError('');
    setIsProcessing(true);
    const activeMethodLabel =
      paymentMethod === 'upi'
        ? paymentMeta.upiId
          ? `${upiApp} · ${paymentMeta.upiId}`
          : `${upiApp} Instant QR`
        : paymentMethod === 'card'
          ? `${cardBrand} •••• ${paymentMeta.cardLast4 ?? ''}`
          : paymentMethod === 'netbanking'
            ? selectedBank
            : 'Cash on Delivery';
    beginPaymentTransition(activeMethodLabel, formatPrice(grandTotal));

    try {
      const response = await fetch('/api/payments/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((item) => ({
            productId: item.productId,
            name: item.name,
            price: item.price,
            qty: item.qty,
            giftWrap: Boolean(item.gift?.giftWrap ?? item.giftWrapping),
            wrapFee: item.gift?.wrapFee ?? GIFT_WRAP_UNIT_FEE,
          })),
          customerName: customerName.trim(),
          contact: contact.trim(),
          address: combinedAddress,
          paymentMethod,
          deliverySpeed,
          promoCode: appliedPromoCode,
          studentDiscountActive,
          glacierFreeShipping: glacierStatus.currentTier.level >= 2,
          currencyCode: currency.currencyCode,
          localizedMultiplier: currency.rateFromUsd,
          paymentMeta,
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
        abortPaymentTransition();
        setFormError(
          payload.error || 'We could not verify this payment. Please try again.'
        );
        setIsProcessing(false);
        return;
      }

      const normalizedItems: BagLineItem[] = items.map((item) => {
        const hasWrap = Boolean(item.gift?.giftWrap ?? item.giftWrapping);
        const trimmedMsg = (item.gift?.message ?? item.giftMessage ?? '')
          .trim()
          .slice(0, MAX_GIFT_MESSAGE_LENGTH);
        const trimmedRecipient = (item.gift?.recipientName ?? '')
          .trim()
          .slice(0, MAX_RECIPIENT_LENGTH);
        const trimmedInstructions = (item.specialInstructions ?? '')
          .trim()
          .slice(0, MAX_FULFILLMENT_NOTE_LENGTH);
        const trimmedAllergy = (item.allergyInfo ?? '')
          .trim()
          .slice(0, MAX_FULFILLMENT_NOTE_LENGTH);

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
        customerName: customerName.trim(),
        contact: contact.trim(),
        address: combinedAddress,
        paymentMethod: payload.paymentMethod ?? paymentMethod,
        paymentSummary: payload.paymentSummary,
        transactionId: payload.transactionId,
        deliverySpeed,
        scheduledDropOffSlot,
        scheduledDropOffSpot,
        items: normalizedItems,
        subtotal: payload.totals.subtotal,
        discountAmount: payload.totals.discountAmount,
        discountLabel: payload.totals.discountLabel,
        giftWrapTotal: payload.totals.giftWrapTotal,
        shippingCost: payload.totals.shippingCost,
        total: payload.totals.total,
        statusStep: 1,
      };

      // Optionally save non-sensitive masked token reference for future Quick Pay
      if (saveMethodForQuickPay) {
        if (paymentMethod === 'card' && paymentMeta.cardLast4) {
          const safeBrand = paymentMeta.cardBrand || 'Card';
          const safeExp = cardExpiry.trim() || '12/29';
          setStoredMethods((prev) =>
            upsertStoredPaymentMethod(prev, {
              id: `pm_card_${safeBrand.toLowerCase()}_${paymentMeta.cardLast4}`,
              provider: gatewayConfig.razorpayConfigured ? 'razorpay' : 'stripe',
              method: 'card',
              label: `${safeBrand} •••• ${paymentMeta.cardLast4}`,
              sublabel: `Exp ${safeExp} · Saved Quick Pay`,
              brand: safeBrand,
              last4: paymentMeta.cardLast4,
              expiry: safeExp,
            })
          );
        } else if (paymentMethod === 'upi' && paymentMeta.upiId) {
          const safeApp = paymentMeta.upiApp || 'UPI';
          const savedUpiId = paymentMeta.upiId;
          setStoredMethods((prev) =>
            upsertStoredPaymentMethod(prev, {
              id: `pm_upi_${savedUpiId.toLowerCase()}`,
              provider: 'upi',
              method: 'upi',
              label: `${safeApp} · ${savedUpiId}`,
              sublabel: 'Instant UPI One-Tap',
              upiApp: safeApp,
              upiId: savedUpiId,
            })
          );
        }
      }

      // Clear sensitive ephemeral card inputs immediately
      setCardNumber('');
      setCardExpiry('');
      setCardCvv('');

      triggerAddToBagHaptic(null);
      completePaymentTransition(
        newOrder,
        payload.estimatedDeliveryLabel ?? '3 - 5 business days'
      );
    } catch {
      abortPaymentTransition();
      setFormError(
        'Network error while connecting to Waterholic Checkout. Please retry.'
      );
    } finally {
      setIsProcessing(false);
    }
  };

  const confirmedGiftCount = confirmedOrder
    ? confirmedOrder.items.filter(
        (item) =>
          item.gift?.enabled &&
          (item.gift.giftWrap || Boolean(item.gift.message.trim()))
      ).length
    : 0;

  const headerTitle =
    step === 'bag'
      ? `Bag (${totalCount})`
      : step === 'delivery'
        ? 'Delivery Details'
        : step === 'payment'
          ? 'Secure Payment'
          : 'Order Confirmed';

  const handleBackStep = () => {
    setFormError('');
    if (step === 'payment') {
      setStep('delivery');
    } else if (step === 'delivery') {
      setStep('bag');
    }
  };

  const payCtaLabel =
    isProcessing
      ? 'Verifying Payment...'
      : paymentMethod === 'cod'
        ? `Confirm COD Order · ${formatPrice(grandTotal)}`
        : paymentMethod === 'upi'
          ? `Pay via ${upiApp} · ${formatPrice(grandTotal)}`
          : paymentMethod === 'netbanking'
            ? `Pay with ${selectedBank} · ${formatPrice(grandTotal)}`
            : `Pay Securely · ${formatPrice(grandTotal)}`;

  return (
    <>
      <div
        className="drawer-backdrop"
        id="drawer-backdrop"
        hidden={!open}
        onClick={handleClose}
      />
      <aside
        className="bag-drawer"
        id="bag-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
        hidden={!open}
        data-lenis-prevent
      >
        <div className="drawer-header">
          <div className="drawer-title-group">
            {(step === 'delivery' || step === 'payment') && (
              <button
                type="button"
                className="drawer-back-btn"
                onClick={handleBackStep}
                aria-label={
                  step === 'payment' ? 'Back to delivery' : 'Back to bag'
                }
              >
                ←
              </button>
            )}
            <h2 id="drawer-title" className="drawer-title">
              {headerTitle}
            </h2>
          </div>

          <button
            type="button"
            className="icon-btn"
            id="drawer-close"
            aria-label="Close bag"
            onClick={handleClose}
          >
            <svg
              width="19"
              height="19"
              viewBox="0 0 256 256"
              fill="none"
              aria-hidden="true"
            >
              <line
                x1="200"
                y1="56"
                x2="56"
                y2="200"
                stroke="currentColor"
                strokeWidth="20"
                strokeLinecap="round"
              />
              <line
                x1="200"
                y1="200"
                x2="56"
                y2="56"
                stroke="currentColor"
                strokeWidth="20"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>

        {/* Multi-Step Checkout Stepper */}
        {(step === 'delivery' || step === 'payment') && (
          <div className="checkout-stepper" aria-label="Checkout progress">
            <button
              type="button"
              className="stepper-item is-done"
              onClick={() => {
                setFormError('');
                setStep('bag');
              }}
            >
              <span className="stepper-dot">
                <Check size={11} aria-hidden="true" />
              </span>
              <span>Bag</span>
            </button>
            <span className="stepper-line is-done" aria-hidden="true" />
            <button
              type="button"
              className={`stepper-item${step === 'delivery' ? ' is-active' : ' is-done'}`}
              onClick={() => {
                setFormError('');
                setStep('delivery');
              }}
            >
              <span className="stepper-dot">
                {step === 'payment' ? <Check size={11} aria-hidden="true" /> : '2'}
              </span>
              <span>Delivery</span>
            </button>
            <span
              className={`stepper-line${step === 'payment' ? ' is-done' : ''}`}
              aria-hidden="true"
            />
            <div
              className={`stepper-item${step === 'payment' ? ' is-active' : ''}`}
            >
              <span className="stepper-dot">3</span>
              <span>Payment</span>
            </div>
          </div>
        )}

        <div
          className={`drawer-scroll-shell${step === 'bag' ? ' is-unified-scroll' : ''}`}
          data-lenis-prevent
        >
        {/* Free Shipping Progress Strip */}
        {step === 'bag' && items.length > 0 && (
          <div className="shipping-bar-wrap">
            <div className="shipping-bar-text tabular-nums">
              {qualifiesFreeStandard ? (
                <span>Free Express Shipping unlocked</span>
              ) : (
                <span>
                  Add <strong>{formatPrice(remainingForFree)}</strong> more for
                  Free Express Shipping
                </span>
              )}
            </div>
            <div className="shipping-bar-track" aria-hidden="true">
              <div
                className="shipping-bar-fill"
                style={{ width: `${shippingPct}%` }}
              />
            </div>

            {/* Rewards Tier Milestone & Bag Snapshot Strip */}
            <div className="bag-tier-snapshot-row">
              <span className="bag-tier-hint tabular-nums">
                {subtotal >= 85
                  ? 'All rewards unlocked: Free Express + Engraving + 10% Bundle Tier'
                  : subtotal >= 45
                    ? `${formatPrice(85 - subtotal)} away from 10% Bundle Tier`
                    : `${formatPrice(45 - subtotal)} away from Free Laser Engraving`}
              </span>
              <div className="bag-snapshot-actions">
                <button
                  type="button"
                  className="bag-snapshot-btn"
                  data-testid="bag-save-snapshot-btn"
                  onClick={() => {
                    try {
                      window.localStorage.setItem(
                        'wh_saved_bag_snapshot_v1',
                        JSON.stringify(items)
                      );
                      setHasBagSnapshot(true);
                      setBagSnapshotFeedback('Snapshot saved');
                      window.setTimeout(() => setBagSnapshotFeedback(null), 1800);
                    } catch {
                      setBagSnapshotFeedback('Unable to save');
                    }
                  }}
                >
                  <Bookmark size={11} aria-hidden="true" />
                  {bagSnapshotFeedback ?? 'Save Bag'}
                </button>
                {hasBagSnapshot && (
                  <button
                    type="button"
                    className="bag-snapshot-btn is-restore"
                    data-testid="bag-restore-snapshot-btn"
                    onClick={() => {
                      try {
                        const raw = window.localStorage.getItem('wh_saved_bag_snapshot_v1');
                        const parsed = raw ? (JSON.parse(raw) as BagLineItem[]) : [];
                        if (Array.isArray(parsed) && parsed.length > 0) {
                          parsed.forEach((snap) => {
                            if (
                              onQuickAddCrossSell &&
                              !items.some((cur) => cur.key === snap.key)
                            ) {
                              const product = PRODUCTS.find(
                                (p) => p.id === snap.productId
                              );
                              if (product) {
                                onQuickAddCrossSell(product);
                              }
                            }
                          });
                          setBagSnapshotFeedback('Restored');
                          window.setTimeout(() => setBagSnapshotFeedback(null), 1800);
                        }
                      } catch {
                        // Ignore malformed snapshot
                      }
                    }}
                  >
                    <RotateCcw size={11} aria-hidden="true" />
                    Restore
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="drawer-body" id="drawer-body" data-lenis-prevent>
          {step === 'confirmed' && confirmedOrder ? (
            <div ref={receiptContainerRef} className="checkout-receipt">
              <div className="receipt-check" aria-hidden="true">
                <Check size={28} strokeWidth={2.7} />
              </div>
              <h3>Order #{confirmedOrder.orderNumber} Confirmed</h3>
              <p className="receipt-lead">
                Preparing dispatch for <strong>{confirmedOrder.customerName}</strong>.
                Estimated arrival: <strong>{confirmedEta}</strong>.
              </p>

              <div className="receipt-meta-grid">
                <div className="receipt-meta-cell">
                  <span className="receipt-meta-label">Payment</span>
                  <strong className="receipt-meta-val">
                    {getPaymentMethodLabel(
                      confirmedOrder.paymentMethod,
                      confirmedOrder.paymentSummary
                    )}
                  </strong>
                </div>
                <div className="receipt-meta-cell">
                  <span className="receipt-meta-label">Amount</span>
                  <strong className="receipt-meta-val tabular-nums">
                    {formatPrice(confirmedOrder.total)}
                  </strong>
                </div>
                {confirmedOrder.transactionId && (
                  <div className="receipt-meta-cell receipt-meta-span">
                    <span className="receipt-meta-label">Transaction Ref</span>
                    <code className="receipt-txn-code">
                      {confirmedOrder.transactionId}
                    </code>
                  </div>
                )}
                <div className="receipt-meta-cell receipt-meta-span">
                  <span className="receipt-meta-label">Shipping To</span>
                  <span className="receipt-meta-addr">
                    {confirmedOrder.address}
                  </span>
                </div>
              </div>

              <div className="receipt-items-card">
                {confirmedOrder.items.map((item) => {
                  const wrapFee =
                    item.gift?.enabled && item.gift.giftWrap
                      ? (item.gift.wrapFee || GIFT_WRAP_UNIT_FEE) * item.qty
                      : 0;
                  return (
                    <div key={item.key} className="receipt-item-entry">
                      <div className="receipt-item-row tabular-nums">
                        <span>
                          {item.qty}× {item.name} ({item.finishName})
                        </span>
                        <strong>
                          {formatPrice(item.price * item.qty + wrapFee)}
                        </strong>
                      </div>
                      {item.specialInstructions?.trim() && (
                        <div className="receipt-item-note">
                          Note: {item.specialInstructions.trim()}
                        </div>
                      )}
                      {item.allergyInfo?.trim() && (
                        <div className="receipt-item-note is-allergy">
                          Allergy Info: {item.allergyInfo.trim()}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {confirmedOrder.scheduledDropOffSlot && (
                <div className="receipt-gift-note">
                  <Clock size={15} aria-hidden="true" />
                  <span>
                    Drop-off window:{' '}
                    <strong>{confirmedOrder.scheduledDropOffSlot}</strong>
                    {confirmedOrder.scheduledDropOffSpot
                      ? ` · ${confirmedOrder.scheduledDropOffSpot}`
                      : ''}
                  </span>
                </div>
              )}

              {confirmedGiftCount > 0 && (
                <div className="receipt-gift-note">
                  <Gift size={15} aria-hidden="true" />
                  <span>
                    Includes personalized gift details for {confirmedGiftCount}{' '}
                    {confirmedGiftCount === 1 ? 'item' : 'items'}
                    {(confirmedOrder.giftWrapTotal ?? 0) > 0
                      ? ' with Waterholic gift wrapping'
                      : ''}
                    .
                  </span>
                </div>
              )}

              <div className="receipt-action-stack">
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  onClick={() =>
                    downloadOrderInvoicePng(confirmedOrder, formatPrice)
                  }
                >
                  <Download size={16} aria-hidden="true" />
                  Download Invoice Receipt (PNG)
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-full"
                  onClick={() => {
                    setStep('bag');
                    onClose();
                    onViewOrderInProfile();
                  }}
                >
                  Track Order in Web Profile
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-full"
                  onClick={() => {
                    setStep('bag');
                    onClose();
                  }}
                >
                  Continue Shopping
                </button>
              </div>
            </div>
          ) : step === 'delivery' ? (
            <form
              id="delivery-form"
              className="checkout-form"
              onSubmit={handleContinueToPayment}
            >
              {addresses.length > 0 && (
                <div className="form-field">
                  <span>Quick-Fill Saved Address</span>
                  <div className="payment-options">
                    {addresses.map((addr) => {
                      const isSel =
                        streetAddress === addr.street &&
                        cityStateZip === addr.cityStateZip;
                      return (
                        <button
                          key={addr.id}
                          type="button"
                          className={`pill-option${isSel ? ' is-active' : ''}`}
                          onClick={() => {
                            setStreetAddress(addr.street);
                            setCityStateZip(addr.cityStateZip);
                            setCustomerName(addr.recipient);
                          }}
                        >
                          {addr.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="form-field">
                <label htmlFor="checkout-name">Full Name</label>
                <input
                  id="checkout-name"
                  type="text"
                  required
                  placeholder="Alex Mercer"
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                />
              </div>

              <div className="form-field">
                <label htmlFor="checkout-contact">Email or Phone Number</label>
                <input
                  id="checkout-contact"
                  type="text"
                  required
                  placeholder="alex@example.com or +91 98765 43210"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                />
              </div>

              <div className="form-field">
                <label htmlFor="checkout-street">Street Address & Flat / Dorm</label>
                <input
                  id="checkout-street"
                  type="text"
                  required
                  placeholder="42 Indiranagar 100ft Rd, Apt 3B"
                  value={streetAddress}
                  onChange={(e) => setStreetAddress(e.target.value)}
                />
              </div>

              <div className="form-field">
                <label htmlFor="checkout-city">City, State & Postal / PIN Code</label>
                <input
                  id="checkout-city"
                  type="text"
                  required
                  placeholder="Bengaluru, KA 560038"
                  value={cityStateZip}
                  onChange={(e) => setCityStateZip(e.target.value)}
                />
              </div>

              {/* Delivery Speed Selector */}
              <div className="form-field">
                <span>Delivery Speed</span>
                <div
                  className="delivery-speed-grid"
                  role="radiogroup"
                  aria-label="Delivery speed"
                >
                  <button
                    type="button"
                    role="radio"
                    aria-checked={deliverySpeed === 'standard'}
                    className={`delivery-speed-card${deliverySpeed === 'standard' ? ' is-active' : ''}`}
                    onClick={() => setDeliverySpeed('standard')}
                  >
                    <div className="delivery-speed-head">
                      <span className="delivery-speed-title">
                        <Truck size={15} aria-hidden="true" />
                        Standard Express
                      </span>
                      <strong className="tabular-nums">
                        {standardFee === 0 ? 'Free' : formatPrice(standardFee)}
                      </strong>
                    </div>
                    <span className="delivery-speed-sub">
                      Carbon-neutral courier · 3 to 5 business days
                    </span>
                  </button>

                  <button
                    type="button"
                    role="radio"
                    aria-checked={deliverySpeed === 'priority'}
                    className={`delivery-speed-card${deliverySpeed === 'priority' ? ' is-active' : ''}`}
                    onClick={() => setDeliverySpeed('priority')}
                  >
                    <div className="delivery-speed-head">
                      <span className="delivery-speed-title">
                        <Sparkles size={15} aria-hidden="true" />
                        Priority Air Dispatch
                      </span>
                      <strong className="tabular-nums">
                        {formatPrice(PRIORITY_SHIPPING_FEE)}
                      </strong>
                    </div>
                    <span className="delivery-speed-sub">
                      Same-day warehouse dispatch · 1 to 2 business days
                    </span>
                  </button>
                </div>
              </div>

              {/* Scheduled Campus / Dorm Drop-Off Window Picker */}
              <div className="checkout-slot-section" data-testid="campus-dropoff-slot-picker">
                <div className="checkout-slot-head">
                  <Clock size={14} aria-hidden="true" />
                  <span>Scheduled Campus / Dorm Drop-Off</span>
                </div>
                <div className="checkout-slot-chips" role="radiogroup" aria-label="Drop-off time window">
                  {[
                    'Anytime Today',
                    'Morning · 9–11 AM',
                    'Midday · 12–2 PM',
                    'Afternoon · 3–5 PM',
                    'Evening · 6–8 PM',
                  ].map((slot) => (
                    <button
                      key={slot}
                      type="button"
                      role="radio"
                      aria-checked={scheduledDropOffSlot === slot}
                      className={`checkout-slot-chip${scheduledDropOffSlot === slot ? ' is-active' : ''}`}
                      onClick={() => setScheduledDropOffSlot(slot)}
                    >
                      {slot}
                    </button>
                  ))}
                </div>
                <div className="checkout-spot-row" role="group" aria-label="Preferred campus drop-off spot">
                  <MapPin size={12} aria-hidden="true" />
                  {(['Dorm Lobby', 'Mailroom', 'Study Hall', 'Front Gate'] as const).map(
                    (spot) => (
                      <button
                        key={spot}
                        type="button"
                        className={`checkout-spot-chip${scheduledDropOffSpot === spot ? ' is-active' : ''}`}
                        onClick={() => setScheduledDropOffSpot(spot)}
                      >
                        {spot}
                      </button>
                    )
                  )}
                </div>
              </div>

              {giftedItems.length > 0 && (
                <div className="checkout-gift-summary">
                  <div className="checkout-gift-summary-head">
                    <Gift size={14} aria-hidden="true" />
                    <span>Gift Notes &amp; Card Preview ({giftedItems.length})</span>
                  </div>
                  <div className="checkout-gift-list">
                    {giftedItems.map((item) => (
                      <div key={item.key} className="checkout-gift-card-preview">
                        <div className="checkout-gift-card-ribbon" aria-hidden="true" />
                        <div className="checkout-gift-item-title">
                          <strong>{item.name}</strong>
                          {item.gift?.giftWrap && (
                            <span className="gift-mini-tag">
                              {getGiftWrapLabel(item.gift.wrapStyle)}
                            </span>
                          )}
                        </div>
                        {item.gift?.recipientName?.trim() && (
                          <div className="checkout-gift-recipient">
                            To: {item.gift.recipientName.trim()}
                          </div>
                        )}
                        {item.gift?.message.trim() && (
                          <p className="checkout-gift-quote">
                            “{item.gift.message.trim()}”
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {notedItems.length > 0 && (
                <div className="checkout-gift-summary">
                  <div className="checkout-gift-summary-head">
                    <ClipboardList size={14} aria-hidden="true" />
                    <span>
                      Fulfillment &amp; Allergy Notes ({notedItems.length})
                    </span>
                  </div>
                  <div className="checkout-gift-list">
                    {notedItems.map((item) => (
                      <div key={item.key} className="checkout-gift-item">
                        <div className="checkout-gift-item-title">
                          <strong>{item.name}</strong>
                        </div>
                        {item.specialInstructions?.trim() && (
                          <p className="checkout-note-line">
                            <span>Instructions:</span>{' '}
                            {item.specialInstructions.trim()}
                          </p>
                        )}
                        {item.allergyInfo?.trim() && (
                          <p className="checkout-note-line is-allergy">
                            <span>Allergy Info:</span> {item.allergyInfo.trim()}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {formError && <p className="form-error">{formError}</p>}

              <div className="checkout-summary-box">
                <div className="summary-line tabular-nums">
                  <span>Items ({totalCount})</span>
                  <span>{formatPrice(subtotal)}</span>
                </div>
                {discountAmount > 0 && (
                  <div className="summary-line summary-line-discount tabular-nums">
                    <span>{discountLabel}</span>
                    <span>-{formatPrice(discountAmount)}</span>
                  </div>
                )}
                {giftWrapTotal > 0 && (
                  <div className="summary-line tabular-nums">
                    <span>Gift Wrapping ({giftWrapUnits})</span>
                    <span>+{formatPrice(giftWrapTotal)}</span>
                  </div>
                )}
                <div className="summary-line tabular-nums">
                  <span>
                    {deliverySpeed === 'priority'
                      ? 'Priority Air Shipping'
                      : 'Express Shipping'}
                  </span>
                  <span>
                    {shippingCost === 0 ? 'Free' : formatPrice(shippingCost)}
                  </span>
                </div>
                <div className="summary-line">
                  <span>Drop-Off Window</span>
                  <span>
                    {scheduledDropOffSlot} · {scheduledDropOffSpot}
                  </span>
                </div>
                <div className="summary-line summary-line-total tabular-nums">
                  <span>Total Due</span>
                  <span>{formatPrice(grandTotal)}</span>
                </div>
              </div>
            </form>
          ) : step === 'payment' ? (
            <form
              id="payment-form"
              className="checkout-form"
              onSubmit={handleCompletePayment}
            >
              {/* Compact Delivery Summary Bar */}
              <div className="payment-ship-banner">
                <div>
                  <span className="payment-ship-label">Delivering to</span>
                  <strong className="payment-ship-name">{customerName}</strong>
                  <span className="payment-ship-addr">{combinedAddress}</span>
                </div>
                <button
                  type="button"
                  className="bag-remove-btn"
                  onClick={() => setStep('delivery')}
                >
                  Change
                </button>
              </div>

              {/* 4 Payment Rail Selector */}
              <div className="form-field">
                <span>Choose Payment Method</span>
                <div
                  className="payment-rail-grid"
                  role="tablist"
                  aria-label="Payment method"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentMethod === 'upi'}
                    className={`payment-rail-btn${paymentMethod === 'upi' ? ' is-active' : ''}`}
                    onClick={() => {
                      setPaymentMethod('upi');
                      setFormError('');
                    }}
                  >
                    <QrCode size={17} aria-hidden="true" />
                    <span>UPI / QR</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentMethod === 'card'}
                    className={`payment-rail-btn${paymentMethod === 'card' ? ' is-active' : ''}`}
                    onClick={() => {
                      setPaymentMethod('card');
                      setFormError('');
                    }}
                  >
                    <CreditCard size={17} aria-hidden="true" />
                    <span>Card</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentMethod === 'netbanking'}
                    className={`payment-rail-btn${paymentMethod === 'netbanking' ? ' is-active' : ''}`}
                    onClick={() => {
                      setPaymentMethod('netbanking');
                      setFormError('');
                    }}
                  >
                    <Building2 size={17} aria-hidden="true" />
                    <span>Net Banking</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={paymentMethod === 'cod'}
                    className={`payment-rail-btn${paymentMethod === 'cod' ? ' is-active' : ''}`}
                    onClick={() => {
                      setPaymentMethod('cod');
                      setFormError('');
                    }}
                  >
                    <Wallet size={17} aria-hidden="true" />
                    <span>Cash on Delivery</span>
                  </button>
                </div>
              </div>

              {/* RAIL 1: UPI & LIVE SCANNABLE QR */}
              {paymentMethod === 'upi' && (
                <div className="payment-panel">
                  <div className="payment-panel-head">
                    <span className="payment-panel-title">
                      <Smartphone size={15} aria-hidden="true" />
                      Instant UPI Payment
                    </span>
                    <span className="payment-badge-instant">0% Fee</span>
                  </div>

                  <div className="upi-app-row">
                    {UPI_APPS.map((app) => (
                      <button
                        key={app}
                        type="button"
                        className={`upi-app-chip${upiApp === app ? ' is-active' : ''}`}
                        onClick={() => setUpiApp(app)}
                      >
                        {app}
                      </button>
                    ))}
                  </div>

                  <div className="upi-qr-card">
                    {upiQrDataUrl ? (
                      <img
                        src={upiQrDataUrl}
                        alt="Scannable UPI payment QR code"
                        className="upi-qr-img"
                        width={136}
                        height={136}
                      />
                    ) : (
                      <div className="upi-qr-placeholder" aria-hidden="true">
                        <QrCode size={42} />
                      </div>
                    )}
                    <div className="upi-qr-copy">
                      <strong>Scan with any UPI app</strong>
                      <span className="tabular-nums">
                        Amount: {formatPrice(grandTotal)}
                      </span>
                      <span className="upi-merchant-id">
                        waterholic.store@okaxis
                      </span>
                    </div>
                  </div>

                  <div className="form-field">
                    <label htmlFor="upi-id-input">
                      Or enter UPI ID / VPA (Optional if scanning QR)
                    </label>
                    <div className="upi-verify-row">
                      <input
                        id="upi-id-input"
                        type="text"
                        placeholder="yourname@okaxis"
                        value={upiId}
                        onChange={(e) => {
                          setUpiId(e.target.value);
                          setUpiVerified(false);
                          if (formError) setFormError('');
                        }}
                      />
                      <button
                        type="button"
                        className="btn-card-secondary"
                        onClick={handleVerifyUpi}
                      >
                        Verify
                      </button>
                    </div>
                    {upiVerified && (
                      <span className="upi-verified-note">
                        <CheckCircle2 size={14} aria-hidden="true" />
                        UPI handle verified and ready for instant collect
                      </span>
                    )}
                  </div>

                  {upiId.trim().length > 0 && (
                    <label className="save-method-check">
                      <input
                        type="checkbox"
                        checked={saveMethodForQuickPay}
                        onChange={(e) =>
                          setSaveMethodForQuickPay(e.target.checked)
                        }
                      />
                      <span>Save this UPI ID for one-tap Quick Pay</span>
                    </label>
                  )}
                </div>
              )}

              {/* RAIL 2: CREDIT / DEBIT CARD */}
              {paymentMethod === 'card' && (
                <div className="payment-panel">
                  <div className="payment-panel-head">
                    <span className="payment-panel-title">
                      <CreditCard size={15} aria-hidden="true" />
                      Credit or Debit Card
                    </span>
                    {!gatewayConfig.liveAvailable && (
                      <button
                        type="button"
                        className="payment-test-btn"
                        onClick={handleFillTestCard}
                      >
                        Use Test Card
                      </button>
                    )}
                  </div>

                  <div className="form-field">
                    <label htmlFor="card-holder">Name on Card</label>
                    <input
                      id="card-holder"
                      type="text"
                      autoComplete="cc-name"
                      placeholder="Alex Mercer"
                      value={cardHolderName}
                      onChange={(e) => setCardHolderName(e.target.value)}
                    />
                  </div>

                  <div className="form-field">
                    <div className="card-label-row">
                      <label htmlFor="card-number">Card Number</label>
                      <span className="card-brand-chip">{cardBrand}</span>
                    </div>
                    <input
                      id="card-number"
                      type="text"
                      inputMode="numeric"
                      autoComplete="cc-number"
                      maxLength={19}
                      placeholder="4242 4242 4242 4242"
                      value={cardNumber}
                      onChange={(e) => {
                        setCardNumber(formatCardNumber(e.target.value));
                        if (formError) setFormError('');
                      }}
                    />
                  </div>

                  <div className="card-split-row">
                    <div className="form-field">
                      <label htmlFor="card-expiry">Expiry (MM/YY)</label>
                      <input
                        id="card-expiry"
                        type="text"
                        inputMode="numeric"
                        autoComplete="cc-exp"
                        maxLength={5}
                        placeholder="12/29"
                        value={cardExpiry}
                        onChange={(e) => {
                          setCardExpiry(formatCardExpiry(e.target.value));
                          if (formError) setFormError('');
                        }}
                      />
                    </div>
                    <div className="form-field">
                      <label htmlFor="card-cvv">CVV / CVC</label>
                      <input
                        id="card-cvv"
                        type="password"
                        inputMode="numeric"
                        autoComplete="cc-csc"
                        maxLength={4}
                        placeholder="•••"
                        value={cardCvv}
                        onChange={(e) => {
                          setCardCvv(stripDigits(e.target.value).slice(0, 4));
                          if (formError) setFormError('');
                        }}
                      />
                    </div>
                  </div>

                  {grandTotal >= 30 && (
                    <div className="card-emi-note tabular-nums">
                      <Sparkles size={14} aria-hidden="true" />
                      <span>
                        No-Cost EMI eligible from{' '}
                        <strong>{formatPrice(grandTotal / 3)}/mo</strong> for 3
                        months on major banks.
                      </span>
                    </div>
                  )}

                  <label className="save-method-check">
                    <input
                      type="checkbox"
                      checked={saveMethodForQuickPay}
                      onChange={(e) =>
                        setSaveMethodForQuickPay(e.target.checked)
                      }
                    />
                    <span>Save masked card reference for Quick Pay</span>
                  </label>

                  <p className="payment-security-caption">
                    <Lock size={13} aria-hidden="true" />
                    Card details are validated locally and never stored on our
                    servers.
                  </p>
                </div>
              )}

              {/* RAIL 3: NET BANKING & DIGITAL WALLETS */}
              {paymentMethod === 'netbanking' && (
                <div className="payment-panel">
                  <div className="payment-panel-head">
                    <span className="payment-panel-title">
                      <Building2 size={15} aria-hidden="true" />
                      Select Bank or Express Wallet
                    </span>
                  </div>
                  <div className="bank-select-grid">
                    {BANKS_AND_WALLETS.map((bank) => (
                      <button
                        key={bank}
                        type="button"
                        className={`bank-option-btn${selectedBank === bank ? ' is-active' : ''}`}
                        onClick={() => setSelectedBank(bank)}
                      >
                        <span>{bank}</span>
                        {selectedBank === bank && (
                          <Check size={14} aria-hidden="true" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* RAIL 4: CASH ON DELIVERY */}
              {paymentMethod === 'cod' && (
                <div className="payment-panel">
                  <div className="payment-panel-head">
                    <span className="payment-panel-title">
                      <Wallet size={15} aria-hidden="true" />
                      Pay on Delivery
                    </span>
                    <span className="payment-badge-instant">No Extra Fee</span>
                  </div>
                  <p className="cod-description">
                    Pay in cash or scan our courier&apos;s UPI QR code right at
                    your doorstep when your Waterholic vessel arrives.
                  </p>
                </div>
              )}

              {/* Subtle Gateway Mode Indicator */}
              <div className="payment-trust-bar">
                <ShieldCheck size={15} aria-hidden="true" />
                <span>
                  {gatewayConfig.liveAvailable
                    ? '256-bit SSL Encrypted · Live Gateway Connected'
                    : '256-bit SSL Encrypted · Verified Checkout Mode'}
                </span>
              </div>

              {formError && (
                <p className="form-error" role="alert">
                  {formError}
                </p>
              )}

              <div className="checkout-summary-box">
                <div className="summary-line tabular-nums">
                  <span>Items ({totalCount})</span>
                  <span>{formatPrice(subtotal)}</span>
                </div>
                {discountAmount > 0 && (
                  <div className="summary-line summary-line-discount tabular-nums">
                    <span>{discountLabel}</span>
                    <span>-{formatPrice(discountAmount)}</span>
                  </div>
                )}
                {giftWrapTotal > 0 && (
                  <div className="summary-line tabular-nums">
                    <span>Gift Wrapping ({giftWrapUnits})</span>
                    <span>+{formatPrice(giftWrapTotal)}</span>
                  </div>
                )}
                <div className="summary-line tabular-nums">
                  <span>
                    {deliverySpeed === 'priority'
                      ? 'Priority Air Shipping'
                      : 'Express Shipping'}
                  </span>
                  <span>
                    {shippingCost === 0 ? 'Free' : formatPrice(shippingCost)}
                  </span>
                </div>
                <div className="summary-line summary-line-total tabular-nums">
                  <span>Total Payable</span>
                  <span>{formatPrice(grandTotal)}</span>
                </div>
              </div>
            </form>
          ) : items.length === 0 ? (
            <div className="drawer-empty-stack">
              <div className="drawer-empty" id="drawer-empty">
                <p>Your Waterholic bag is empty.</p>
                <a
                  href="#catalog"
                  className="btn btn-primary btn-sm"
                  id="drawer-empty-cta"
                  onClick={handleClose}
                >
                  Explore All Products
                </a>
              </div>
              {savedForLater.length > 0 && onMoveSavedToBag && onRemoveSavedForLater && (
                <BagSavedForLaterShelf
                  items={savedForLater}
                  onMoveToBag={onMoveSavedToBag}
                  onRemove={onRemoveSavedForLater}
                />
              )}
            </div>
          ) : (
            <div className="drawer-items" id="drawer-items">
              {hasGlacierPerk && (glacierAutoApplied || appliedPromoCode === 'GLACIER15' || hasGlacierFreeShip) && (
                <div className="bag-glacier-perk-banner" role="status">
                  <Sparkles size={14} aria-hidden="true" />
                  <span>
                    <strong>
                      {glacierStatus.isGlacierElite
                        ? `${glacierStatus.currentTier.name}`
                        : 'Glacier Referral Reward'}
                    </strong>{' '}
                    auto-applied:{' '}
                    {appliedPromoCode === 'GLACIER15' ? '15% off (GLACIER15)' : ''}
                    {appliedPromoCode === 'GLACIER15' && hasGlacierFreeShip ? ' + ' : ''}
                    {hasGlacierFreeShip ? 'Free Express Shipping' : ''}
                  </span>
                </div>
              )}
              {items.map((item) => {
                const isGiftWrapped = Boolean(
                  item.gift?.giftWrap ?? item.giftWrapping
                );
                const messageValue = item.gift?.message ?? item.giftMessage ?? '';
                const recipientValue = item.gift?.recipientName ?? '';
                const hasGiftDetails =
                  isGiftWrapped ||
                  Boolean(messageValue.trim()) ||
                  Boolean(recipientValue.trim());
                const isExtrasOpen = Boolean(expandedGiftKeys[item.key]);
                const itemWrapTotal = isGiftWrapped
                  ? (item.gift?.wrapFee || GIFT_WRAP_UNIT_FEE) * item.qty
                  : 0;
                const itemLineTotal = item.price * item.qty + itemWrapTotal;
                const messageLen = messageValue.length;

                return (
                  <div
                    key={item.key}
                    className={`bag-item bag-item-stack${hasGiftDetails ? ' has-gift' : ''}`}
                  >
                    <div className="bag-item-main">
                      <BottleColorImage
                        src={item.image}
                        alt={item.name}
                        maxDimension={240}
                        className="bag-item-thumb"
                        finish={
                          item.finishHex
                            ? {
                                id: item.finishId ?? item.finishName,
                                hex: item.finishHex,
                                isTransparent: item.finishIsTransparent,
                                filter: item.finishFilter,
                              }
                            : undefined
                        }
                      />
                      <div className="bag-item-info">
                        <div className="bag-item-top">
                          <div className="bag-item-name">
                            {item.name}
                            {item.subscription && (
                              <span className="bag-sub-pill">
                                Subscribe · Every {item.subscription.cadenceDays}d (-{item.subscription.discountPct}%)
                              </span>
                            )}
                          </div>
                          <div className="bag-item-top-actions">
                            {onSaveForLater && (
                              <button
                                type="button"
                                className="bag-save-later-btn"
                                onClick={() => onSaveForLater(item.key)}
                              >
                                Save for later
                              </button>
                            )}
                            <button
                              type="button"
                              className="bag-remove-btn"
                              aria-label={`Remove ${item.name}`}
                              onClick={() => onRemoveItem(item.key)}
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                        <div className="bag-item-meta tabular-nums">
                          {item.finishName} · {item.sizeLabel} ·{' '}
                          {formatPrice(item.price)}
                        </div>
                        <div className="bag-qty-row">
                          <button
                            type="button"
                            className="qty-btn"
                            aria-label="Decrease quantity"
                            onClick={() => onUpdateQty(item.key, -1)}
                          >
                            -
                          </button>
                          <span className="bag-qty tabular-nums">
                            {item.qty}
                          </span>
                          <button
                            type="button"
                            className="qty-btn"
                            aria-label="Increase quantity"
                            onClick={() => onUpdateQty(item.key, 1)}
                          >
                            +
                          </button>
                          <span className="bag-line-total tabular-nums">
                            {formatPrice(itemLineTotal)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Per-Item Gift Wrapping Checkbox & Personalized Message Input */}
                    <div className="bag-gift-section">
                      <div className="bag-gift-direct-row">
                        <label
                          className="gift-wrap-inline-check"
                          htmlFor={`gift-wrap-${item.key}`}
                        >
                          <input
                            id={`gift-wrap-${item.key}`}
                            type="checkbox"
                            checked={isGiftWrapped}
                            onChange={(e) => {
                              const checked = e.target.checked;
                              handleUpdateGiftField(item, {
                                giftWrap: checked,
                              });
                              if (checked) {
                                setExpandedGiftKeys((prev) => ({
                                  ...prev,
                                  [item.key]: true,
                                }));
                              }
                            }}
                          />
                          <Gift size={14} aria-hidden="true" />
                          <span className="gift-wrap-inline-label">
                            <strong>Gift Wrapping</strong>
                            <span className="tabular-nums">
                              +{formatPrice(GIFT_WRAP_UNIT_FEE)} / unit
                            </span>
                          </span>
                        </label>

                        {(isGiftWrapped || messageLen > 0 || recipientValue.length > 0) && (
                          <button
                            type="button"
                            className="gift-collapse-btn"
                            aria-expanded={isExtrasOpen}
                            aria-label={
                              isExtrasOpen
                                ? `Hide extra gift options for ${item.name}`
                                : `Customize gift options for ${item.name}`
                            }
                            onClick={() =>
                              setExpandedGiftKeys((prev) => ({
                                ...prev,
                                [item.key]: !prev[item.key],
                              }))
                            }
                          >
                            {isExtrasOpen ? (
                              <>
                                Less <ChevronUp size={13} aria-hidden="true" />
                              </>
                            ) : (
                              <>
                                Style &amp; Card{' '}
                                <ChevronDown size={13} aria-hidden="true" />
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {/* Direct Personalized Message Input */}
                      <div className="bag-gift-message-inline">
                        <div className="gift-field-head">
                          <label htmlFor={`gift-msg-${item.key}`}>
                            Personalized Message
                          </label>
                          <span className="gift-char-count tabular-nums">
                            {messageLen}/{MAX_GIFT_MESSAGE_LENGTH}
                          </span>
                        </div>
                        <input
                          id={`gift-msg-${item.key}`}
                          type="text"
                          className="gift-input"
                          maxLength={MAX_GIFT_MESSAGE_LENGTH}
                          placeholder="Add a personalized note (free printed card)..."
                          value={messageValue}
                          onChange={(e) =>
                            handleUpdateGiftField(item, {
                              message: e.target.value,
                            })
                          }
                        />
                      </div>

                      {/* Expanded Wrap Styles, Recipient Name, Quick Presets & Live Card Preview */}
                      {isExtrasOpen && (
                        <div className="bag-gift-panel">
                          {isGiftWrapped && (
                            <div
                              className="gift-wrap-styles"
                              role="radiogroup"
                              aria-label={`Gift wrapping style for ${item.name}`}
                            >
                              {GIFT_WRAP_OPTIONS.map((opt) => {
                                const active =
                                  (item.gift?.wrapStyle ?? 'ocean-linen') ===
                                  opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={active}
                                    className={`gift-wrap-style-btn${active ? ' is-active' : ''}`}
                                    onClick={() =>
                                      handleUpdateGiftField(item, {
                                        giftWrap: true,
                                        wrapStyle: opt.id,
                                      })
                                    }
                                  >
                                    <span
                                      className="gift-wrap-swatch"
                                      style={{ background: opt.swatch }}
                                      aria-hidden="true"
                                    >
                                      {active && (
                                        <Check size={10} color="#ffffff" />
                                      )}
                                    </span>
                                    <span className="gift-wrap-style-text">
                                      <strong>{opt.name}</strong>
                                      <span>{opt.detail}</span>
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          <div className="gift-field">
                            <label htmlFor={`gift-to-${item.key}`}>
                              Recipient Name (Optional)
                            </label>
                            <input
                              id={`gift-to-${item.key}`}
                              type="text"
                              className="gift-input"
                              maxLength={MAX_RECIPIENT_LENGTH}
                              placeholder="e.g. Maya"
                              value={recipientValue}
                              onChange={(e) =>
                                handleUpdateGiftField(item, {
                                  recipientName: e.target.value,
                                })
                              }
                            />
                          </div>

                          <div className="gift-quick-notes">
                            {QUICK_GIFT_NOTES.map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                className="gift-preset-btn"
                                onClick={() =>
                                  handleUpdateGiftField(item, {
                                    message: preset,
                                  })
                                }
                              >
                                <Sparkles size={11} aria-hidden="true" />
                                {preset}
                              </button>
                            ))}
                          </div>

                          {hasGiftDetails && (
                            <div className="gift-card-preview">
                              <div className="gift-card-preview-top">
                                <span>Waterholic Gift Card</span>
                                {isGiftWrapped && (
                                  <span>
                                    {getGiftWrapLabel(item.gift?.wrapStyle)}
                                  </span>
                                )}
                              </div>
                              {recipientValue.trim() && (
                                <div className="gift-card-preview-to">
                                  To {recipientValue.trim()},
                                </div>
                              )}
                              <p className="gift-card-preview-msg">
                                {messageValue.trim()
                                  ? `“${messageValue.trim()}”`
                                  : 'Complimentary printed card ready for your note.'}
                              </p>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Per-Item Special Instructions & Allergy Information Text Area */}
                    {(() => {
                      const activeNoteTab =
                        noteTabByKey[item.key] ?? 'instructions';
                      const instructionsVal = item.specialInstructions ?? '';
                      const allergyVal = item.allergyInfo ?? '';
                      const activeValue =
                        activeNoteTab === 'allergy'
                          ? allergyVal
                          : instructionsVal;
                      const isAllergyTab = activeNoteTab === 'allergy';
                      const hasAllergyNote = Boolean(allergyVal.trim());
                      const hasInstructionNote = Boolean(instructionsVal.trim());

                      return (
                        <div
                          className={`bag-notes-section${hasAllergyNote ? ' has-allergy' : ''}`}
                        >
                          <div className="bag-notes-header">
                            <div className="bag-notes-title">
                              {isAllergyTab ? (
                                <AlertTriangle size={13} aria-hidden="true" />
                              ) : (
                                <ClipboardList size={13} aria-hidden="true" />
                              )}
                              <span>Fulfillment &amp; Allergy Notes</span>
                            </div>
                            <div
                              className="bag-notes-tabs"
                              role="tablist"
                              aria-label={`Notes type for ${item.name}`}
                            >
                              <button
                                type="button"
                                role="tab"
                                aria-selected={!isAllergyTab}
                                className={`bag-notes-tab${!isAllergyTab ? ' is-active' : ''}`}
                                onClick={() =>
                                  setNoteTabByKey((prev) => ({
                                    ...prev,
                                    [item.key]: 'instructions',
                                  }))
                                }
                              >
                                Special Instructions
                                {hasInstructionNote ? ' *' : ''}
                              </button>
                              <button
                                type="button"
                                role="tab"
                                aria-selected={isAllergyTab}
                                className={`bag-notes-tab${isAllergyTab ? ' is-active' : ''}${hasAllergyNote ? ' is-flagged' : ''}`}
                                onClick={() =>
                                  setNoteTabByKey((prev) => ({
                                    ...prev,
                                    [item.key]: 'allergy',
                                  }))
                                }
                              >
                                Allergy Info{hasAllergyNote ? ' *' : ''}
                              </button>
                            </div>
                          </div>

                          <div className="bag-notes-field">
                            <div className="gift-field-head">
                              <label
                                htmlFor={`item-note-${activeNoteTab}-${item.key}`}
                              >
                                {isAllergyTab
                                  ? 'Allergy Information (Kitchen / Fulfillment)'
                                  : 'Special Instructions (Kitchen / Fulfillment)'}
                              </label>
                              <span className="gift-char-count tabular-nums">
                                {activeValue.length}/{MAX_FULFILLMENT_NOTE_LENGTH}
                              </span>
                            </div>
                            <textarea
                              id={`item-note-${activeNoteTab}-${item.key}`}
                              className="gift-textarea bag-notes-textarea"
                              rows={2}
                              maxLength={MAX_FULFILLMENT_NOTE_LENGTH}
                              placeholder={
                                isAllergyTab
                                  ? 'Specify allergies or material sensitivities (e.g. citrus-free, latex/silicone-free seal, fragrance-free packing)...'
                                  : 'Add special preparation or packing instructions for our fulfillment team...'
                              }
                              value={activeValue}
                              onChange={(e) => {
                                const nextVal = e.target.value.slice(
                                  0,
                                  MAX_FULFILLMENT_NOTE_LENGTH
                                );
                                onUpdateItemNotes(item.key, {
                                  specialInstructions: isAllergyTab
                                    ? instructionsVal
                                    : nextVal,
                                  allergyInfo: isAllergyTab
                                    ? nextVal
                                    : allergyVal,
                                });
                              }}
                            />
                          </div>

                          {((isAllergyTab && hasInstructionNote) ||
                            (!isAllergyTab && hasAllergyNote)) && (
                            <div className="bag-notes-other-summary">
                              {isAllergyTab ? (
                                <span>
                                  <strong>Special Instructions:</strong>{' '}
                                  {instructionsVal.trim()}
                                </span>
                              ) : (
                                <span className="is-allergy">
                                  <strong>Allergy Info:</strong>{' '}
                                  {allergyVal.trim()}
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                );
              })}

              {/* Promo Code Box & Available Coupons Sheet */}
              <div className="promo-box">
                <form className="promo-row" onSubmit={handleApplyPromo}>
                  <input
                    type="text"
                    className="promo-input"
                    placeholder="Promo code (WATER10, HYDRATE20, CAMPUS15, FREESHIP)"
                    aria-label="Promo code"
                    value={promoInput}
                    onChange={(e) => {
                      setPromoInput(e.target.value);
                      if (promoError) setPromoError('');
                    }}
                  />
                  <button type="submit" className="btn-card-secondary">
                    Apply
                  </button>
                </form>
                {promoError && <p className="form-error">{promoError}</p>}
                {appliedPromoCode && COUPON_MAP[appliedPromoCode] && (
                  <div className="promo-applied-row">
                    <span>
                      {promoIsEligible
                        ? `Applied: ${COUPON_MAP[appliedPromoCode].label}`
                        : `${appliedPromoCode} needs ${formatPrice(Math.max(0, COUPON_MAP[appliedPromoCode].minSubtotalUsd - subtotal))} more`}
                    </span>
                    <button
                      type="button"
                      className="bag-remove-btn"
                      onClick={() => setAppliedPromoCode(null)}
                    >
                      Remove
                    </button>
                  </div>
                )}
                <BagCouponsPanel
                  subtotal={subtotal}
                  appliedPromoCode={appliedPromoCode}
                  onApplyCode={applyCouponByCode}
                  onRemoveCode={() => setAppliedPromoCode(null)}
                />
              </div>

              {/* Subtotal Breakdown Visual Chart (Savings vs Total) */}
              <BagSubtotalBreakdownChart
                items={items}
                subtotal={subtotal}
                discountAmount={discountAmount}
                discountLabel={discountLabel}
                studentDiscountActive={studentDiscountActive}
                giftWrapTotal={giftWrapTotal}
                shippingCost={standardFee}
                qualifiesFreeStandard={qualifiesFreeStandard}
                standardShippingFeeValue={STANDARD_SHIPPING_FEE}
                formatPrice={formatPrice}
              />

              {/* Complete Your Ritual Contextual Cross-Sell */}
              {onQuickAddCrossSell && crossSellProducts.length > 0 && (
                <BagCrossSellStrip
                  products={crossSellProducts}
                  onQuickAdd={onQuickAddCrossSell}
                />
              )}

              {/* Saved for Later Shelf */}
              {savedForLater.length > 0 && onMoveSavedToBag && onRemoveSavedForLater && (
                <BagSavedForLaterShelf
                  items={savedForLater}
                  onMoveToBag={onMoveSavedToBag}
                  onRemove={onRemoveSavedForLater}
                />
              )}
            </div>
          )}
        </div>

        {step === 'bag' && items.length > 0 && (
          <div className="drawer-footer" id="drawer-footer">
            <div className="drawer-breakdown">
              <div className="drawer-sub-row tabular-nums">
                <span>Subtotal</span>
                <span>{formatPrice(subtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div className="drawer-sub-row summary-line-discount tabular-nums">
                  <span>{discountLabel}</span>
                  <span>-{formatPrice(discountAmount)}</span>
                </div>
              )}
              {giftWrapTotal > 0 && (
                <div className="drawer-sub-row tabular-nums">
                  <span>Gift Wrapping ({giftWrapUnits})</span>
                  <span>+{formatPrice(giftWrapTotal)}</span>
                </div>
              )}
              <div className="drawer-sub-row tabular-nums">
                <span>Shipping</span>
                <span>
                  {standardFee === 0 ? 'Free' : formatPrice(standardFee)}
                </span>
              </div>
            </div>
            <div className="drawer-total-row">
              <span>Total</span>
              <span className="drawer-total tabular-nums" id="drawer-total">
                {formatPrice(discountedSubtotal + giftWrapTotal + standardFee)}
              </span>
            </div>

            <QuickPayExpress
              items={items}
              grandTotal={discountedSubtotal + giftWrapTotal + standardFee}
              appliedPromoCode={appliedPromoCode}
              studentDiscountActive={studentDiscountActive}
              profile={profile}
              addresses={addresses}
              storedMethods={storedMethods}
              gatewayConfig={gatewayConfig}
              onSelectDefaultMethod={(id) =>
                setStoredMethods((prev) => setDefaultStoredMethod(prev, id))
              }
              onRemoveStoredMethod={(id) =>
                setStoredMethods((prev) => removeStoredPaymentMethod(prev, id))
              }
              onRequireDeliveryDetails={() => {
                setFormError(
                  'Enter your delivery address below to finish checking out.'
                );
                setStep('delivery');
              }}
              onQuickPayStart={({ methodLabel, amountFormatted }) => {
                beginPaymentTransition(methodLabel, amountFormatted);
              }}
              onQuickPayError={() => {
                abortPaymentTransition();
              }}
              onQuickPaySuccess={(newOrder, etaLabel) => {
                completePaymentTransition(newOrder, etaLabel);
              }}
            />

            <div className="quick-pay-divider" aria-hidden="true">
              <span>or</span>
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-full"
              id="checkout-btn"
              onClick={() => {
                setFormError('');
                setStep('delivery');
              }}
            >
              Standard Checkout (All Methods)
            </button>

            <div className="drawer-trust-strip" aria-label="Storefront guarantees">
              <span>
                <Lock size={12} aria-hidden="true" />
                UPI, Cards & COD
              </span>
              <span>
                <ShieldCheck size={12} aria-hidden="true" />
                Lifetime Warranty
              </span>
              <span>
                <RotateCcw size={12} aria-hidden="true" />
                30-Day Trial
              </span>
            </div>
          </div>
        )}
        </div>

        {step === 'delivery' && (
          <div className="drawer-footer">
            <button
              type="submit"
              form="delivery-form"
              className="btn btn-primary btn-full"
            >
              Continue to Payment · {formatPrice(grandTotal)}
            </button>
          </div>
        )}

        {step === 'payment' && (
          <div className="drawer-footer">
            <button
              type="submit"
              form="payment-form"
              className="btn btn-primary btn-full"
              disabled={isProcessing}
            >
              {isProcessing ? (
                <>
                  <Loader2 size={16} className="spin-icon" aria-hidden="true" />
                  {payCtaLabel}
                </>
              ) : (
                <>
                  <Lock size={15} aria-hidden="true" />
                  {payCtaLabel}
                </>
              )}
            </button>
          </div>
        )}

        <PaymentStatusOverlay
          stage={paymentStage}
          methodLabel={paymentStageMeta.methodLabel}
          amountFormatted={paymentStageMeta.amountFormatted}
          orderNumber={paymentStageMeta.orderNumber}
          onSuccessComplete={() => setPaymentStage('idle')}
        />
      </aside>
    </>
  );
}
