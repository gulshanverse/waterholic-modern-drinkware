import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  PackagePlus,
  Tag,
} from 'lucide-react';
import { PRODUCTS, type Product } from '../data/products';
import type { AddToBagPayload } from './CatalogSection';
import { BottleColorImage } from './BottleColorImage';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  getFrequentlyBoughtTogether,
  STORE_COUPONS,
} from '../utils/commerceLaunch';

interface ProductCommerceBlocksProps {
  product: Product;
  activeFinishId: string;
  activeSizeLabel: string;
  unitPrice: number;
  onAddBundleToBag: (items: AddToBagPayload[]) => void;
  onSelectProduct: (product: Product) => void;
}

export function ProductCommerceBlocks({
  product,
  activeFinishId,
  activeSizeLabel,
  unitPrice,
  onAddBundleToBag,
  onSelectProduct,
}: ProductCommerceBlocksProps) {
  const { formatPrice } = useCurrency();

  // Offers copy feedback
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  const handleCopyCoupon = (code: string) => {
    try {
      navigator.clipboard?.writeText(code);
    } catch {
      // Clipboard optional in restricted contexts
    }
    setCopiedCode(code);
    window.setTimeout(() => {
      setCopiedCode((prev) => (prev === code ? null : prev));
    }, 1800);
  };

  // Frequently Bought Together
  const fbtPairings = useMemo(
    () => getFrequentlyBoughtTogether(product, PRODUCTS, 2),
    [product]
  );

  const [selectedFbtIds, setSelectedFbtIds] = useState<Set<string>>(
    () => new Set([product.id, ...fbtPairings.map((p) => p.id)])
  );
  const [bundleAdded, setBundleAdded] = useState(false);

  useEffect(() => {
    setSelectedFbtIds(new Set([product.id, ...fbtPairings.map((p) => p.id)]));
    setBundleAdded(false);
  }, [product.id, fbtPairings]);

  const toggleFbtItem = (id: string) => {
    setSelectedFbtIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        if (next.size > 1) next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const fbtAllItems = useMemo(() => [product, ...fbtPairings], [product, fbtPairings]);

  const fbtSelectedTotal = useMemo(() => {
    return fbtAllItems.reduce((sum, item) => {
      if (!selectedFbtIds.has(item.id)) return sum;
      return sum + (item.id === product.id ? unitPrice : item.price);
    }, 0);
  }, [fbtAllItems, selectedFbtIds, product.id, unitPrice]);

  const handleAddBundle = () => {
    const activeFinish =
      product.finishes.find((f) => f.id === activeFinishId) ?? product.finishes[0];
    const payloads: AddToBagPayload[] = [];
    for (const item of fbtAllItems) {
      if (!selectedFbtIds.has(item.id)) continue;
      if (item.id === product.id) {
        payloads.push({
          product,
          finish: activeFinish,
          sizeLabel: activeSizeLabel,
          unitPrice,
          qty: 1,
        });
      } else {
        const defaultFinish = item.finishes[0];
        const defaultSize =
          item.sizes.find((s) => s.priceDelta === 0) ?? item.sizes[0];
        payloads.push({
          product: item,
          finish: defaultFinish,
          sizeLabel: defaultSize?.label ?? item.capacity,
          unitPrice: item.price + (defaultSize?.priceDelta ?? 0),
          qty: 1,
        });
      }
    }
    if (payloads.length === 0) return;
    onAddBundleToBag(payloads);
    setBundleAdded(true);
    window.setTimeout(() => setBundleAdded(false), 1800);
  };

  return (
    <div className="pdp-commerce-stack">
      {/* Available Offers Strip */}
      <section className="pdp-offers-box" aria-label="Available offers">
        <div className="pdp-block-head">
          <span className="pdp-block-title">
            <Tag size={14} aria-hidden="true" />
            Available Offers
          </span>
          <span className="pdp-block-hint">Apply at bag or checkout</span>
        </div>
        <div className="pdp-offers-list">
          {STORE_COUPONS.slice(0, 3).map((coupon) => {
            const isCopied = copiedCode === coupon.code;
            return (
              <div key={coupon.code} className="pdp-offer-row">
                <div className="pdp-offer-copy">
                  <span className="pdp-offer-code tabular-nums">{coupon.code}</span>
                  <span className="pdp-offer-desc">
                    <strong>{coupon.title}</strong> · {coupon.description}
                  </span>
                </div>
                <button
                  type="button"
                  className="pdp-offer-copy-btn"
                  onClick={() => handleCopyCoupon(coupon.code)}
                  aria-label={`Copy coupon code ${coupon.code}`}
                >
                  {isCopied ? (
                    <>
                      <Check size={12} aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy size={12} aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Frequently Bought Together Combo Card */}
      {fbtPairings.length > 0 && (
        <section className="pdp-fbt-box" aria-label="Frequently bought together">
          <div className="pdp-block-head">
            <span className="pdp-block-title">
              <PackagePlus size={14} aria-hidden="true" />
              Frequently Bought Together
            </span>
            <span className="pdp-block-hint tabular-nums">
              {selectedFbtIds.size} of {fbtAllItems.length} selected
            </span>
          </div>

          <div className="pdp-fbt-items">
            {fbtAllItems.map((item, idx) => {
              const checked = selectedFbtIds.has(item.id);
              const isCurrent = item.id === product.id;
              const displayPrice = isCurrent ? unitPrice : item.price;
              const finishForImg = isCurrent
                ? product.finishes.find((f) => f.id === activeFinishId) ??
                  product.finishes[0]
                : item.finishes[0];
              return (
                <div key={item.id} className={`pdp-fbt-row${checked ? ' is-checked' : ''}`}>
                  <label className="pdp-fbt-check-wrap">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleFbtItem(item.id)}
                      aria-label={`Include ${item.name} in bundle`}
                    />
                  </label>
                  <div className="pdp-fbt-thumb">
                    <BottleColorImage
                      src={item.image}
                      alt={item.name}
                      finish={finishForImg}
                      maxDimension={120}
                      className="pdp-fbt-img"
                    />
                  </div>
                  <div className="pdp-fbt-info">
                    {isCurrent ? (
                      <span className="pdp-fbt-name">
                        <strong>This item:</strong> {item.name}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="pdp-fbt-name-link"
                        onClick={() => onSelectProduct(item)}
                      >
                        {idx === 1 ? '+ ' : '+ '}
                        {item.name}
                      </button>
                    )}
                    <span className="pdp-fbt-sub">
                      {item.variety} · {item.capacity}
                    </span>
                  </div>
                  <span className="pdp-fbt-price tabular-nums">
                    {formatPrice(displayPrice)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="pdp-fbt-footer">
            <div className="pdp-fbt-total">
              <span>Combo Total</span>
              <strong className="tabular-nums">
                {formatPrice(fbtSelectedTotal)}
              </strong>
            </div>
            <button
              type="button"
              className="btn btn-primary pdp-fbt-add-btn"
              onClick={handleAddBundle}
            >
              {bundleAdded
                ? 'Added Bundle to Bag ✓'
                : `Add ${selectedFbtIds.size} Selected to Bag`}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
