import { useState } from 'react';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Plus,
  ShoppingBag,
  Sparkles,
  Tag,
} from 'lucide-react';
import type { Product } from '../data/products';
import type { BagLineItem } from './BagDrawer';
import { BottleColorImage } from './BottleColorImage';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  evaluateCouponEligibility,
  STORE_COUPONS,
} from '../utils/commerceLaunch';

interface BagCouponsPanelProps {
  subtotal: number;
  appliedPromoCode: string | null;
  onApplyCode: (code: string) => void;
  onRemoveCode: () => void;
}

export function BagCouponsPanel({
  subtotal,
  appliedPromoCode,
  onApplyCode,
  onRemoveCode,
}: BagCouponsPanelProps) {
  const { formatPrice } = useCurrency();
  const [open, setOpen] = useState(false);

  return (
    <div className="bag-coupons-wrap">
      <button
        type="button"
        className="bag-coupons-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="bag-coupons-toggle-left">
          <Tag size={14} aria-hidden="true" />
          <span>View Available Coupons ({STORE_COUPONS.length})</span>
        </span>
        {open ? (
          <ChevronUp size={15} aria-hidden="true" />
        ) : (
          <ChevronDown size={15} aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="bag-coupons-list">
          {STORE_COUPONS.map((coupon) => {
            const isApplied = appliedPromoCode === coupon.code;
            const check = evaluateCouponEligibility(coupon.code, subtotal);
            const estSavings =
              coupon.pctOff > 0 ? Math.round(subtotal * coupon.pctOff) : 0;

            return (
              <div
                key={coupon.code}
                className={`bag-coupon-card${isApplied ? ' is-applied' : ''}${!check.eligible ? ' is-locked' : ''}`}
              >
                <div className="bag-coupon-top">
                  <div className="bag-coupon-code-group">
                    <span className="bag-coupon-code tabular-nums">
                      {coupon.code}
                    </span>
                    <span className="bag-coupon-tag">{coupon.tag}</span>
                  </div>
                  {isApplied ? (
                    <button
                      type="button"
                      className="bag-coupon-action is-remove"
                      onClick={onRemoveCode}
                    >
                      <Check size={13} aria-hidden="true" />
                      <span>Applied</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="bag-coupon-action"
                      disabled={!check.eligible}
                      onClick={() => onApplyCode(coupon.code)}
                    >
                      Apply
                    </button>
                  )}
                </div>
                <p className="bag-coupon-title">{coupon.title}</p>
                <p className="bag-coupon-desc">
                  {check.eligible
                    ? estSavings > 0
                      ? `Save ${formatPrice(estSavings)} on this bag · ${coupon.description}`
                      : coupon.description
                    : `Add ${formatPrice(check.shortfallUsd)} more to unlock ${coupon.code}.`}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface BagSavedForLaterShelfProps {
  items: BagLineItem[];
  onMoveToBag: (key: string) => void;
  onRemove: (key: string) => void;
}

export function BagSavedForLaterShelf({
  items,
  onMoveToBag,
  onRemove,
}: BagSavedForLaterShelfProps) {
  const { formatPrice } = useCurrency();
  if (items.length === 0) return null;

  return (
    <section className="bag-saved-shelf" aria-label="Saved for later items">
      <div className="bag-shelf-head">
        <span className="bag-shelf-title">
          <Bookmark size={14} aria-hidden="true" />
          Saved for Later ({items.length})
        </span>
      </div>

      <div className="bag-saved-list">
        {items.map((item) => (
          <div key={item.key} className="bag-saved-card">
            <BottleColorImage
              src={item.image}
              alt={item.name}
              maxDimension={160}
              className="bag-saved-thumb"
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
            <div className="bag-saved-info">
              <div className="bag-saved-name">{item.name}</div>
              <div className="bag-saved-meta tabular-nums">
                {item.finishName} · {item.sizeLabel} · {formatPrice(item.price)}
              </div>
              <div className="bag-saved-actions">
                <button
                  type="button"
                  className="bag-saved-move-btn"
                  onClick={() => onMoveToBag(item.key)}
                >
                  <ShoppingBag size={13} aria-hidden="true" />
                  <span>Move to Bag</span>
                </button>
                <button
                  type="button"
                  className="bag-remove-btn"
                  onClick={() => onRemove(item.key)}
                >
                  Remove
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

interface BagCrossSellStripProps {
  products: Product[];
  onQuickAdd: (product: Product) => void;
}

export function BagCrossSellStrip({
  products,
  onQuickAdd,
}: BagCrossSellStripProps) {
  const { formatPrice } = useCurrency();
  const [justAddedId, setJustAddedId] = useState<string | null>(null);

  if (products.length === 0) return null;

  return (
    <section className="bag-cross-sell" aria-label="Complete your ritual">
      <div className="bag-shelf-head">
        <span className="bag-shelf-title">
          <Sparkles size={14} aria-hidden="true" />
          Complete Your Ritual
        </span>
        <span className="bag-shelf-sub">Pairs with your bag</span>
      </div>

      <div className="bag-cross-sell-list">
        {products.map((prod) => {
          const added = justAddedId === prod.id;
          return (
            <div key={prod.id} className="bag-cross-sell-card">
              <BottleColorImage
                src={prod.image}
                alt={prod.name}
                maxDimension={140}
                className="bag-cross-sell-thumb"
                finish={prod.finishes[0]}
              />
              <div className="bag-cross-sell-info">
                <span className="bag-cross-sell-name">{prod.name}</span>
                <span className="bag-cross-sell-meta tabular-nums">
                  {prod.capacity} · {formatPrice(prod.price)}
                </span>
              </div>
              <button
                type="button"
                className={`bag-cross-sell-add-btn${added ? ' is-added' : ''}`}
                aria-label={`Add ${prod.name} to bag`}
                onClick={() => {
                  onQuickAdd(prod);
                  setJustAddedId(prod.id);
                  window.setTimeout(() => {
                    setJustAddedId((prev) => (prev === prod.id ? null : prev));
                  }, 1400);
                }}
              >
                {added ? (
                  <>
                    <Check size={13} aria-hidden="true" />
                    <span>Added</span>
                  </>
                ) : (
                  <>
                    <Plus size={13} aria-hidden="true" />
                    <span>Add</span>
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
