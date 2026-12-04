import { useState } from 'react';
import { Check, Copy, Tag } from 'lucide-react';
import type { Product } from '../data/products';
import type { AddToBagPayload } from './CatalogSection';
import { FrequentlyBoughtTogether } from './FrequentlyBoughtTogether';
import { STORE_COUPONS } from '../utils/commerceLaunch';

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
                  <span className="pdp-offer-code tabular-nums">
                    {coupon.code}
                  </span>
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

      {/* Frequently Bought Together Combo Card (Firestore Purchase Patterns) */}
      <FrequentlyBoughtTogether
        product={product}
        activeFinishId={activeFinishId}
        activeSizeLabel={activeSizeLabel}
        unitPrice={unitPrice}
        onAddBundleToBag={onAddBundleToBag}
        onSelectProduct={onSelectProduct}
      />
    </div>
  );
}
