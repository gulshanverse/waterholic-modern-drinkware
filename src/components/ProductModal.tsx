import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bell,
  Check,
  Heart,
  RefreshCw,
  Share2,
  Star,
  Zap,
} from 'lucide-react';
import { CATEGORY_MAP, PRODUCTS, type Product } from '../data/products';
import type {
  HydrationLog,
  ProductAlertType,
  ProductReview,
  SubscriptionCadenceDays,
} from '../types/profile';
import type { AddToBagPayload } from './CatalogSection';
import { BottleColorImage } from './BottleColorImage';
import { ProductModalSkeleton } from './ShimmerSkeletons';
import { FastFlowEfficiencyChart } from './FastFlowEfficiencyChart';
import { PinDeliveryEstimator } from './PinDeliveryEstimator';
import { ProductCommerceBlocks } from './ProductCommerceBlocks';
import { ProductQaSection } from './ProductQaSection';
import { ProductRichReviewsPanel } from './ProductRichReviewsPanel';
import {
  triggerAddToBagHaptic,
  triggerHeartBurstAnimation,
} from '../utils/hapticFeedback';
import { getRecommendedProducts } from '../utils/productRecommendations';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { createProductAlertInCloud } from '../services/firestoreCommerceSuite';

interface ProductModalProps {
  product: Product | null;
  initialFinishId?: string;
  isSaved: boolean;
  isLoading?: boolean;
  customReviews: ProductReview[];
  defaultAuthor: string;
  savedPincode?: string;
  hydration?: HydrationLog;
  hydrationHistory?: Record<string, number>;
  dailyGoalMl?: number;
  onClose: () => void;
  onToggleSave: (productId: string) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
  onBuyNow?: (payload: AddToBagPayload) => void;
  onAddBundleToBag?: (items: AddToBagPayload[]) => void;
  onSavePincode?: (code: string) => void;
  onSelectProduct: (product: Product, finishId?: string) => void;
  onShareProduct?: (product: Product, finishId: string) => void;
  onSubmitReview: (
    productId: string,
    review: Omit<ProductReview, 'id' | 'date'>
  ) => void;
  onShowToast?: (message: string) => void;
}

interface RichProductReview extends ProductReview {
  finishUsed?: string;
  helpfulBase: number;
}

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function buildProductReviews(product: Product): RichProductReview[] {
  const seed = hashString(product.id);
  const finishNames = product.finishes.map((f) => f.name);
  const pickFinish = (offset: number) =>
    finishNames[(seed + offset) % finishNames.length] ?? 'Signature Finish';

  const mat = product.material.toLowerCase();
  const spec = product.highlightSpec.toLowerCase();
  const cap = product.capacity;
  const catShort = CATEGORY_MAP[product.category]?.shortName ?? 'Hydration';

  const templates: Array<{
    author: string;
    date: string;
    rating: number;
    helpfulBase: number;
    comment: string;
  }> = [
    {
      author: 'Maya K.',
      date: 'Nov 2026',
      rating: 5,
      helpfulBase: 42,
      comment: `Picked up the ${product.name} for daily campus classes and evening workouts. Zero leaks tossed sideways into my backpack, the ${pickFinish(0)} coat still looks brand new after months of use, and ${spec} genuinely holds up all day.`,
    },
    {
      author: 'Daniel R.',
      date: 'Oct 2026',
      rating: 5,
      helpfulBase: 31,
      comment: `Really impressed with the ${mat} craftsmanship and how balanced the ${cap} size feels in hand. I switched from disposable bottles completely and this has become my constant desk companion.`,
    },
    {
      author: 'Priya S.',
      date: 'Oct 2026',
      rating: 4,
      helpfulBase: 19,
      comment: `Love the clean aesthetic in ${pickFinish(1)} and the performance (${product.highlightSpec}). Only minor note is it is slightly snug in older car cupholders, otherwise an easy daily favourite.`,
    },
    {
      author: 'Jordan T.',
      date: 'Sep 2026',
      rating: 5,
      helpfulBase: 27,
      comment: `Took the ${product.name} on a 3-day mountain trail trip and several long flights. Dropped it twice on gravel and barely got a scuff. The seal threads smoothly without ever feeling stiff or squeaky.`,
    },
    {
      author: 'Elena M.',
      date: 'Sep 2026',
      rating: 5,
      helpfulBase: 24,
      comment: `Best ${catShort.toLowerCase()} purchase I have made this year. Zero metallic aftertaste, super easy to rinse out between refills, and the ${pickFinish(2)} finish gets compliments in every lecture hall.`,
    },
    {
      author: 'Marcus W.',
      date: 'Aug 2026',
      rating: 4,
      helpfulBase: 14,
      comment: `Solid ${mat} build and accurate ${cap} capacity. Keeps water crisp through back-to-back lab sessions. I grabbed a second one in ${pickFinish(3)} for my gym bag so I never forget it at home.`,
    },
    {
      author: 'Sofia L.',
      date: 'Aug 2026',
      rating: 5,
      helpfulBase: 36,
      comment: `Gifted the ${product.name} to my roommate and ended up ordering one for myself the same week. Every detail, from the wide grip to ${spec}, feels thoughtfully engineered instead of flimsy.`,
    },
    {
      author: 'Noah B.',
      date: 'Jul 2026',
      rating: 5,
      helpfulBase: 18,
      comment: `I track 2.5L of water a day and the ${cap} form factor makes hitting my hydration goal effortless. No condensation rings on my laptop desk even on humid summer afternoons.`,
    },
    {
      author: 'Hannah C.',
      date: 'Jul 2026',
      rating: 3,
      helpfulBase: 9,
      comment: `Great visual finish in ${pickFinish(4)} and reliable ${spec}. I personally wish it came with an extra spare silicone gasket in the box, though customer support confirmed replacements are easy to order.`,
    },
    {
      author: 'Aarav P.',
      date: 'Jun 2026',
      rating: 5,
      helpfulBase: 22,
      comment: `Waterholic nailed the ergonomics on this ${product.variety.toLowerCase()} design. Fits cleanly into side backpack pockets, opens smoothly with one hand during commutes, and cleans up effortlessly.`,
    },
    {
      author: 'Chloe D.',
      date: 'Jun 2026',
      rating: 4,
      helpfulBase: 11,
      comment: `Really durable everyday piece. After a full semester of dorm life and library study marathons, the ${pickFinish(5)} coating has held up far better than pricier bottles I owned before.`,
    },
    {
      author: 'Liam G.',
      date: 'May 2026',
      rating: 5,
      helpfulBase: 16,
      comment: `Exact weight and proportions I wanted for travel. Zero rattling parts, pure water taste, and ${product.highlightSpec} performs exactly as advertised.`,
    },
  ];

  // Rotate starting offset deterministically per product so every product feels distinct
  const offset = seed % templates.length;
  const ordered = [
    ...templates.slice(offset),
    ...templates.slice(0, offset),
  ];

  return ordered.map((tpl, idx) => ({
    id: `${product.id}-rev-${idx + 1}`,
    author: tpl.author,
    rating: tpl.rating,
    date: tpl.date,
    comment: tpl.comment,
    verified: true,
    finishUsed: pickFinish(idx),
    helpfulBase: tpl.helpfulBase + ((seed + idx * 7) % 15),
  }));
}

export function ProductModal({
  product,
  initialFinishId,
  isSaved,
  isLoading = false,
  customReviews,
  defaultAuthor,
  savedPincode = '',
  hydration,
  hydrationHistory,
  dailyGoalMl = 2500,
  onClose,
  onToggleSave,
  onAddToBag,
  onBuyNow,
  onAddBundleToBag,
  onSavePincode,
  onSelectProduct,
  onShareProduct,
  onSubmitReview,
  onShowToast,
}: ProductModalProps) {
  const { user, cloudAlerts, inventoryMap, signInWithGoogle } = useAuth();
  const { formatPrice } = useCurrency();
  const [finishIdx, setFinishIdx] = useState(0);
  const [sizeIdx, setSizeIdx] = useState(0);
  const [qty, setQty] = useState(1);
  const [subscribeEnabled, setSubscribeEnabled] = useState(false);
  const [subCadenceDays, setSubCadenceDays] =
    useState<SubscriptionCadenceDays>(60);
  const [alertSaving, setAlertSaving] = useState<ProductAlertType | null>(null);
  const [imgError, setImgError] = useState(false);
  const [detailHydrating, setDetailHydrating] = useState(false);
  const [modalJustAdded, setModalJustAdded] = useState(false);

  // Community section tabs (Reviews vs Q&A)
  const [activeCommunityTab, setActiveCommunityTab] = useState<'reviews' | 'qa'>(
    'reviews'
  );
  const [qaCount, setQaCount] = useState<number>(3);
  const modalRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!product) return;
    const matchedFinish = initialFinishId
      ? product.finishes.findIndex((f) => f.id === initialFinishId)
      : 0;
    setFinishIdx(matchedFinish >= 0 ? matchedFinish : 0);
    const defaultSizeIdx = product.sizes.findIndex((s) => s.priceDelta === 0);
    setSizeIdx(defaultSizeIdx >= 0 ? defaultSizeIdx : 0);
    setQty(1);
    setSubscribeEnabled(false);
    setSubCadenceDays(60);
    setAlertSaving(null);
    setImgError(false);
    setModalJustAdded(false);
    setActiveCommunityTab('reviews');
    setQaCount(3);

    // Pre-warm primary product image while displaying crisp shimmer skeleton
    setDetailHydrating(true);
    let cancelled = false;
    let minDelayDone = false;
    let imgReady = false;

    const finishLoadingIfReady = () => {
      if (!cancelled && minDelayDone && imgReady) {
        setDetailHydrating(false);
      }
    };

    const preload = new Image();
    preload.referrerPolicy = 'no-referrer';
    preload.onload = () => {
      imgReady = true;
      finishLoadingIfReady();
    };
    preload.onerror = () => {
      imgReady = true;
      finishLoadingIfReady();
    };
    preload.src = product.image;
    if (preload.complete) {
      imgReady = true;
    }

    const minTimer = window.setTimeout(() => {
      minDelayDone = true;
      finishLoadingIfReady();
    }, 300);

    // Hard safety cap so slow networks never stall the modal skeleton
    const maxTimer = window.setTimeout(() => {
      if (!cancelled) setDetailHydrating(false);
    }, 900);

    return () => {
      cancelled = true;
      window.clearTimeout(minTimer);
      window.clearTimeout(maxTimer);
    };
  }, [product, initialFinishId]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('.share-modal-backdrop')) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [product, onClose]);

  const selectedFinishId = product
    ? (product.finishes[finishIdx] ?? product.finishes[0])?.id
    : undefined;

  const relatedRecommendations = useMemo(() => {
    if (!product) return [];
    return getRecommendedProducts(product, PRODUCTS, selectedFinishId, 4);
  }, [product, selectedFinishId]);

  const seededReviews = useMemo<RichProductReview[]>(() => {
    if (!product) return [];
    return buildProductReviews(product);
  }, [product]);

  if (!product) return null;

  const activeFinish = product.finishes[finishIdx] ?? product.finishes[0];
  const activeSize = product.sizes[sizeIdx] ?? product.sizes[0];
  const liveInv = inventoryMap[product.id];
  const isOutOfStock = liveInv?.stockStatus === 'out_of_stock';
  const effectiveBaseProductPrice =
    liveInv?.salePriceUsd && liveInv.salePriceUsd > 0
      ? liveInv.salePriceUsd
      : product.price;
  const baseUnitPrice = effectiveBaseProductPrice + (activeSize?.priceDelta ?? 0);
  const unitPrice = subscribeEnabled
    ? Math.max(1, Math.round(baseUnitPrice * 0.85))
    : baseUnitPrice;
  const lineTotal = unitPrice * qty;
  const catMeta = CATEGORY_MAP[product.category];
  const totalReviewCount = product.reviews + customReviews.length;

  const hasAlertFor = (alertType: ProductAlertType) =>
    cloudAlerts.some(
      (a) =>
        a.productId === product.id &&
        a.finishId === activeFinish.id &&
        a.alertType === alertType
    );

  const handleToggleAlert = async (alertType: ProductAlertType) => {
    if (!user) {
      try {
        await signInWithGoogle();
      } catch {
        onShowToast?.('Sign in with Google to activate stock & price alerts.');
      }
      return;
    }
    if (hasAlertFor(alertType)) {
      onShowToast?.(
        `Already tracking ${alertType.replace('_', ' ')} for ${product.name} (${activeFinish.name}).`
      );
      return;
    }
    setAlertSaving(alertType);
    try {
      await createProductAlertInCloud(user, {
        productId: product.id,
        productName: product.name,
        finishId: activeFinish.id,
        finishName: activeFinish.name,
        image: product.image,
        alertType,
        targetPrice: Math.max(1, Math.round(baseUnitPrice * 0.9)),
      });
      const label =
        alertType === 'price_drop'
          ? 'Price Drop'
          : alertType === 'restock'
            ? 'Restock'
            : 'Limited Drop';
      onShowToast?.(
        `${label} alert active for ${product.name} (${activeFinish.name}) — check the bell icon.`
      );
    } catch {
      onShowToast?.('Could not save alert right now. Please try again.');
    } finally {
      setAlertSaving(null);
    }
  };

  const buildPayload = (): AddToBagPayload => ({
    product,
    finish: activeFinish,
    sizeLabel: activeSize?.label ?? product.capacity,
    unitPrice,
    qty,
    subscription: subscribeEnabled
      ? { cadenceDays: subCadenceDays, discountPct: 15 }
      : undefined,
  });

  const handleAdd = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (modalJustAdded) return;
    triggerAddToBagHaptic(e.currentTarget);
    setModalJustAdded(true);
    onAddToBag(buildPayload());
    window.setTimeout(() => {
      onClose();
    }, 320);
  };

  const handleBuyNowClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    triggerAddToBagHaptic(e.currentTarget);
    const payload = buildPayload();
    if (onBuyNow) {
      onBuyNow(payload);
    } else {
      onAddToBag(payload);
      onClose();
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={onClose}
      data-lenis-prevent
    >
      <div
        ref={modalRef}
        className="product-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdp-modal-title"
        onClick={(e) => e.stopPropagation()}
        data-lenis-prevent
      >
        <div className="modal-topbar">
          <div className="product-meta-line modal-topbar-meta">
            <span>{catMeta.name}</span>
            <span aria-hidden="true">·</span>
            <span>{product.variety}</span>
          </div>
          <div className="modal-topbar-actions">
            {onShareProduct && (
              <button
                type="button"
                className="modal-share-btn"
                aria-label={`Share ${product.name} with bottle preview and direct link`}
                onClick={() => onShareProduct(product, activeFinish.id)}
              >
                <Share2 size={15} aria-hidden="true" />
                <span>Share</span>
              </button>
            )}
            <button
              type="button"
              className="icon-btn modal-close-btn"
              aria-label="Close product details"
              onClick={onClose}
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
        </div>

        {isLoading || detailHydrating ? (
          <ProductModalSkeleton />
        ) : (
        <div className="modal-grid modal-grid--hydrated">
          <div className="modal-img-frame">
            {!imgError ? (
              <BottleColorImage
                src={product.image}
                alt={`${product.name} in ${activeFinish.name}`}
                finish={activeFinish}
                maxDimension={780}
                className="modal-product-img"
                onError={() => setImgError(true)}
              />
            ) : (
              <div className="product-img-fallback" aria-hidden="true">
                <span>{catMeta.shortName}</span>
              </div>
            )}
          </div>

          <div className="modal-specs-table">
            <span className="config-label modal-specs-heading">
              Technical Specifications
            </span>
            <div className="modal-spec-row">
              <span>Capacity</span>
              <span className="tabular-nums">{product.capacity}</span>
            </div>
            <div className="modal-spec-row">
              <span>Material</span>
              <span>{product.material}</span>
            </div>
            <div className="modal-spec-row">
              <span>Performance</span>
              <span>{product.highlightSpec}</span>
            </div>
            <div className="modal-spec-row">
              <span>Weight</span>
              <span className="tabular-nums">{product.weight}</span>
            </div>
            <div className="modal-spec-row">
              <span>SKU</span>
              <span className="tabular-nums">{product.sku}</span>
            </div>

            {hydration && (
              <FastFlowEfficiencyChart
                hydration={hydration}
                hydrationHistory={hydrationHistory ?? {}}
                dailyGoalMl={dailyGoalMl}
                vesselCapacityLabel={activeSize?.label ?? product.capacity}
              />
            )}
          </div>

          <div className="modal-info-col">
            <h2 id="pdp-modal-title" className="modal-product-title">
              {product.name}
            </h2>

            <div className="modal-price-rating">
              <span className="modal-price tabular-nums">{formatPrice(unitPrice)}</span>
              <span className="modal-rating tabular-nums">
                <Star
                  size={14}
                  className="review-star-icon is-filled"
                  aria-hidden="true"
                />{' '}
                {product.rating.toFixed(1)} · {totalReviewCount.toLocaleString()}{' '}
                reviews · In Stock
              </span>
            </div>

            <p className="modal-description">{product.description}</p>

            {/* Colour / Finish Selector (6 Colours) */}
            <div className="modal-config-group">
              <span className="config-label">
                Colour ({product.finishes.length}): {activeFinish.name}
              </span>
              <div className="option-row">
                {product.finishes.map((fin, idx) => (
                  <button
                    key={fin.id}
                    type="button"
                    className={`pill-option${idx === finishIdx ? ' is-active' : ''}`}
                    onClick={() => setFinishIdx(idx)}
                  >
                    <span
                      className={`dot${fin.isTransparent ? ' swatch-transparent' : ''}`}
                      style={
                        fin.isTransparent ? undefined : { background: fin.hex }
                      }
                    />
                    {fin.name}
                  </button>
                ))}
              </div>
            </div>

            {/* Size / Pack Selector */}
            <div className="modal-config-group">
              <span className="config-label">Size / Option</span>
              <div className="option-row">
                {product.sizes.map((sz, idx) => (
                  <button
                    key={sz.label}
                    type="button"
                    className={`pill-option${idx === sizeIdx ? ' is-active' : ''}`}
                    onClick={() => setSizeIdx(idx)}
                  >
                    {sz.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Subscribe & Save 15% Auto-Replenishment Selector */}
            <div className="pdp-subscribe-box" data-testid="pdp-subscribe-box">
              <div className="pdp-subscribe-options" role="radiogroup" aria-label="Purchase frequency">
                <button
                  type="button"
                  role="radio"
                  aria-checked={!subscribeEnabled}
                  className={`pdp-sub-choice${!subscribeEnabled ? ' is-active' : ''}`}
                  onClick={() => setSubscribeEnabled(false)}
                >
                  <span>One-time purchase</span>
                  <strong className="tabular-nums">{formatPrice(baseUnitPrice)}</strong>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={subscribeEnabled}
                  className={`pdp-sub-choice${subscribeEnabled ? ' is-active' : ''}`}
                  onClick={() => setSubscribeEnabled(true)}
                >
                  <span className="pdp-sub-label">
                    <RefreshCw size={12} aria-hidden="true" />
                    Subscribe &amp; Save 15%
                  </span>
                  <strong className="tabular-nums">
                    {formatPrice(Math.max(1, Math.round(baseUnitPrice * 0.85)))}
                  </strong>
                </button>
              </div>
              {subscribeEnabled && (
                <div className="pdp-sub-cadence">
                  <span>Auto-deliver every:</span>
                  {([30, 60, 90] as const).map((days) => (
                    <button
                      key={days}
                      type="button"
                      className={`sub-cadence-pill${subCadenceDays === days ? ' is-active' : ''}`}
                      onClick={() => setSubCadenceDays(days)}
                    >
                      {days} days
                    </button>
                  ))}
                  <span className="pdp-sub-note">Pause or skip anytime</span>
                </div>
              )}
            </div>

            {/* Quantity + Save + Full-Clarity Primary Add to Bag & Express Buy Now */}
            <div className="modal-purchase-stack">
              <div className="modal-purchase-row">
                <div className="modal-qty-stepper" aria-label="Quantity">
                  <button
                    type="button"
                    className="qty-btn"
                    aria-label="Decrease quantity"
                    onClick={() => setQty((q) => Math.max(1, q - 1))}
                  >
                    −
                  </button>
                  <span className="bag-qty tabular-nums">{qty}</span>
                  <button
                    type="button"
                    className="qty-btn"
                    aria-label="Increase quantity"
                    onClick={() => setQty((q) => q + 1)}
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  disabled={isOutOfStock}
                  className={`btn btn-primary modal-add-btn${modalJustAdded ? ' is-added' : ''}`}
                  onClick={handleAdd}
                >
                  {isOutOfStock
                    ? 'Out of Stock — Enable Restock Alert Below'
                    : modalJustAdded
                      ? 'Added to Bag ✓'
                      : `Add to Bag · ${formatPrice(lineTotal)}`}
                </button>

                <button
                  type="button"
                  className={`btn btn-ghost modal-save-btn${isSaved ? ' is-saved' : ''}`}
                  onClick={(e) => {
                    triggerHeartBurstAnimation(e.currentTarget, !isSaved);
                    onToggleSave(product.id);
                  }}
                  aria-pressed={isSaved}
                >
                  <Heart
                    size={16}
                    fill={isSaved ? 'currentColor' : 'none'}
                    aria-hidden="true"
                  />
                  <span>{isSaved ? 'Saved' : 'Save'}</span>
                </button>
              </div>

              {liveInv && (liveInv.stockStatus !== 'in_stock' || liveInv.restockNote) && (
                <div className={`pdp-live-stock-banner is-${liveInv.stockStatus}`}>
                  <strong>
                    {liveInv.stockStatus === 'out_of_stock'
                      ? 'Temporarily Out of Stock'
                      : liveInv.stockStatus === 'low_stock'
                        ? `Low Stock · Only ${liveInv.stockCount} left`
                        : `In Stock (${liveInv.stockCount} ready)`}
                  </strong>
                  {liveInv.restockNote && <span> · {liveInv.restockNote}</span>}
                </div>
              )}

              {onBuyNow && !isOutOfStock && (
                <button
                  type="button"
                  className="btn modal-buy-now-btn"
                  onClick={handleBuyNowClick}
                >
                  <Zap size={15} aria-hidden="true" />
                  <span>Buy Now · Express Checkout ({formatPrice(lineTotal)})</span>
                </button>
              )}

              {/* Notify Me: Stock & Price-Drop Alerts */}
              <div className="pdp-notify-strip" data-testid="pdp-notify-strip">
                <span className="pdp-notify-label">
                  <Bell size={13} aria-hidden="true" />
                  Notify Me ({activeFinish.name}):
                </span>
                <div className="pdp-notify-pills">
                  {(
                    [
                      { type: 'price_drop', label: 'Price Drop' },
                      { type: 'restock', label: 'Restock' },
                      { type: 'limited_drop', label: 'Limited Drops' },
                    ] as const
                  ).map((item) => {
                    const active = hasAlertFor(item.type);
                    return (
                      <button
                        key={item.type}
                        type="button"
                        disabled={alertSaving === item.type}
                        className={`pdp-notify-pill${active ? ' is-active' : ''}`}
                        onClick={() => void handleToggleAlert(item.type)}
                      >
                        {active && <Check size={11} aria-hidden="true" />}
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* PIN Code Delivery & Local Hub Availability Estimator */}
            <PinDeliveryEstimator
              product={product}
              activeFinishId={activeFinish.id}
              activeSizeLabel={activeSize?.label ?? product.capacity}
              unitPrice={unitPrice}
              savedPincode={savedPincode}
              onSavePincode={onSavePincode}
            />

            {/* Offers & Frequently Bought Together */}
            <ProductCommerceBlocks
              product={product}
              activeFinishId={activeFinish.id}
              activeSizeLabel={activeSize?.label ?? product.capacity}
              unitPrice={unitPrice}
              onAddBundleToBag={(bundleItems) => {
                if (onAddBundleToBag) {
                  onAddBundleToBag(bundleItems);
                } else {
                  bundleItems.forEach((b) => onAddToBag(b));
                }
              }}
              onSelectProduct={(nextProd) => {
                modalRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                onSelectProduct(nextProd);
              }}
            />

            {/* Reviews & Q&A Editorial Tab Bar */}
            <div className="pdp-community-tabs-wrap">
              <div
                className="pdp-community-tablist"
                role="tablist"
                aria-label="Product reviews and questions"
              >
                <button
                  type="button"
                  role="tab"
                  id="pdp-tab-reviews"
                  aria-selected={activeCommunityTab === 'reviews'}
                  aria-controls="pdp-panel-reviews"
                  className={`pdp-community-tab${activeCommunityTab === 'reviews' ? ' is-active' : ''}`}
                  onClick={() => setActiveCommunityTab('reviews')}
                >
                  <span>Reviews</span>
                  <span className="pdp-community-tab-count tabular-nums">
                    {totalReviewCount.toLocaleString()}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  id="pdp-tab-qa"
                  aria-selected={activeCommunityTab === 'qa'}
                  aria-controls="pdp-panel-qa"
                  className={`pdp-community-tab${activeCommunityTab === 'qa' ? ' is-active' : ''}`}
                  onClick={() => setActiveCommunityTab('qa')}
                >
                  <span>Q&amp;A</span>
                  <span className="pdp-community-tab-count tabular-nums">
                    {qaCount}
                  </span>
                </button>
              </div>
            </div>

            {/* Customer Photo & Video Reviews Tab Panel */}
            {activeCommunityTab === 'reviews' && (
              <ProductRichReviewsPanel
                product={product}
                activeFinishName={activeFinish.name}
                activeSizeLabel={activeSize?.label ?? product.capacity}
                defaultAuthor={defaultAuthor}
                seededReviews={seededReviews}
                customReviews={customReviews}
                onSubmitLocalReview={onSubmitReview}
                onShowToast={onShowToast}
              />
            )}

            {/* Customer Q&A Tab Panel */}
            {activeCommunityTab === 'qa' && (
              <div
                id="pdp-panel-qa"
                role="tabpanel"
                aria-labelledby="pdp-tab-qa"
              >
                <ProductQaSection
                  product={product}
                  activeFinishName={activeFinish.name}
                  defaultAuthor={defaultAuthor}
                  onQuestionCountChange={setQaCount}
                />
              </div>
            )}
          </div>
        </div>
        )}

        {/* Visual Multi-Signal Product Recommendations Shelf */}
        {!isLoading && !detailHydrating && relatedRecommendations.length > 0 && (
          <section className="modal-related" aria-label="Recommended products">
            <div className="modal-related-header">
              <div className="modal-related-heading">
                <h3 className="modal-related-title">
                  Recommended for you
                </h3>
                <p className="modal-related-subtitle">
                  Matched by size, material, thermal spec &amp; price, plus smart pairings
                </p>
              </div>
              <span className="modal-related-cat-label">
                {catMeta.shortName} &amp; Pairings
              </span>
            </div>

            <div className="modal-related-grid">
              {relatedRecommendations.map((rec) => {
                const rel = rec.product;
                const imgPos =
                  rel.imageFocus === 'left'
                    ? '25% center'
                    : rel.imageFocus === 'right'
                      ? '75% center'
                      : 'center center';
                return (
                  <button
                    key={rel.id}
                    type="button"
                    className="related-mini-card"
                    onClick={() => {
                      modalRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                      onSelectProduct(rel, rec.matchedFinishId);
                    }}
                  >
                    <div className="related-mini-media">
                      <img
                        src={rel.image}
                        alt={`${rel.name}, ${rel.variety}`}
                        loading="lazy"
                        draggable={false}
                        className="related-mini-img"
                        style={{ objectPosition: imgPos }}
                      />
                      <span
                        className={`related-mini-reason${rec.kind === 'pairing' ? ' is-pairing' : ''}`}
                      >
                        {rec.reason}
                      </span>
                    </div>

                    <div className="related-mini-body">
                      <span className="related-mini-name">{rel.name}</span>
                      <span className="related-mini-meta">
                        {rel.variety} · {rel.capacity}
                      </span>

                      <div className="related-mini-footer">
                        <div className="related-mini-proof">
                          <span className="related-mini-rating tabular-nums">
                            <Star size={12} fill="currentColor" aria-hidden="true" />
                            {rel.rating.toFixed(1)}
                          </span>
                          {rel.finishes.length > 1 && (
                            <span
                              className="related-mini-swatches"
                              aria-label={`${rel.finishes.length} finishes available`}
                            >
                              {rel.finishes.slice(0, 4).map((fin) => (
                                <span
                                  key={fin.id}
                                  className={`related-mini-dot${rec.matchedFinishId === fin.id ? ' is-matched' : ''}`}
                                  style={{ backgroundColor: fin.hex }}
                                  aria-hidden="true"
                                />
                              ))}
                            </span>
                          )}
                        </div>

                        <span className="related-mini-price tabular-nums">
                          {formatPrice(rel.price)}
                          <ArrowUpRight
                            size={14}
                            className="related-mini-arrow"
                            aria-hidden="true"
                          />
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Mobile Sticky Buy Bar */}
        {!isLoading && !detailHydrating && (
          <div className="pdp-mobile-sticky-bar" aria-label="Quick purchase actions">
            <div className="pdp-mobile-sticky-price">
              <span className="pdp-mobile-sticky-variant">{activeFinish.name}</span>
              <strong className="tabular-nums">{formatPrice(lineTotal)}</strong>
            </div>
            <div className="pdp-mobile-sticky-actions">
              <button
                type="button"
                className="btn btn-ghost pdp-mobile-add-btn"
                onClick={handleAdd}
              >
                {modalJustAdded ? 'Added ✓' : 'Add to Bag'}
              </button>
              <button
                type="button"
                className="btn btn-primary pdp-mobile-buy-btn"
                onClick={handleBuyNowClick}
              >
                <Zap size={14} aria-hidden="true" />
                <span>Buy Now</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
