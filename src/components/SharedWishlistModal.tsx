import { useEffect } from 'react';
import { Heart, ShoppingBag, Sparkles, X } from 'lucide-react';
import { CATEGORY_MAP, type Product } from '../data/products';
import type { AddToBagPayload } from './CatalogSection';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';

export interface SharedWishlistPayload {
  ownerName: string;
  title: string;
  products: Product[];
  isCloudBacked: boolean;
}

interface SharedWishlistModalProps {
  open: boolean;
  loading?: boolean;
  data: SharedWishlistPayload | null;
  savedIds: Set<string>;
  onClose: () => void;
  onQuickViewProduct: (product: Product) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
  onSaveAllToWishlist: (productIds: string[]) => void;
}

export function SharedWishlistModal({
  open,
  loading = false,
  data,
  savedIds,
  onClose,
  onQuickViewProduct,
  onAddToBag,
  onSaveAllToWishlist,
}: SharedWishlistModalProps) {
  const { inventoryMap } = useAuth();
  const { formatPrice } = useCurrency();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const products = data?.products ?? [];

  const getEffectivePrice = (product: Product) => {
    const defaultSize =
      product.sizes.find((s) => s.priceDelta === 0) ?? product.sizes[0];
    const liveInv = inventoryMap[product.id];
    const base =
      liveInv?.salePriceUsd && liveInv.salePriceUsd > 0
        ? liveInv.salePriceUsd
        : product.price;
    return base + (defaultSize?.priceDelta ?? 0);
  };

  const handleAddSingle = (product: Product) => {
    const defaultFinish = product.finishes[0];
    const defaultSize =
      product.sizes.find((s) => s.priceDelta === 0) ?? product.sizes[0];
    onAddToBag({
      product,
      finish: defaultFinish,
      sizeLabel: defaultSize?.label ?? product.capacity,
      unitPrice: getEffectivePrice(product),
      qty: 1,
    });
  };

  const handleAddAll = () => {
    products.forEach((product) => {
      if (inventoryMap[product.id]?.stockStatus !== 'out_of_stock') {
        handleAddSingle(product);
      }
    });
    onClose();
  };

  return (
    <div
      className="modal-backdrop shared-wishlist-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={data?.title ?? 'Shared Wishlist'}
      data-testid="shared-wishlist-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="shared-wishlist-dialog">
        <div className="shared-wishlist-header">
          <div className="shared-wishlist-title-wrap">
            <span className="shared-wishlist-eyebrow">
              <Sparkles size={13} aria-hidden="true" />
              <span>Shared Waterholic Wishlist</span>
            </span>
            <h2>{data?.title ?? 'Loading Shared Wishlist...'}</h2>
            {data && (
              <p className="shared-wishlist-sub">
                Curated by <strong>{data.ownerName}</strong> · {products.length}{' '}
                saved {products.length === 1 ? 'item' : 'items'}
              </p>
            )}
          </div>
          <button
            type="button"
            className="drawer-close"
            aria-label="Close shared wishlist"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="shared-wishlist-body">
          {loading ? (
            <div className="profile-empty-box">
              <p>Fetching shared wishlist items...</p>
            </div>
          ) : products.length === 0 ? (
            <div className="profile-empty-box">
              <p>
                This shared wishlist link has no matching products or may have
                been removed by its owner.
              </p>
              <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
                Explore Waterholic
              </button>
            </div>
          ) : (
            <div className="shared-wishlist-list">
              {products.map((product) => {
                const liveInv = inventoryMap[product.id];
                const isOutOfStock = liveInv?.stockStatus === 'out_of_stock';
                const price = getEffectivePrice(product);
                const alreadySaved = savedIds.has(product.id);
                return (
                  <div key={product.id} className="bag-item">
                    <img
                      src={product.image}
                      alt={product.name}
                      referrerPolicy="no-referrer"
                      className="bag-item-thumb"
                    />
                    <div className="bag-item-info">
                      <div className="bag-item-top">
                        <div className="bag-item-name">{product.name}</div>
                        <span className="tabular-nums shared-wishlist-price">
                          {formatPrice(price)}
                        </span>
                      </div>
                      <div className="bag-item-meta">
                        {CATEGORY_MAP[product.category].shortName} ·{' '}
                        {product.capacity}
                        {alreadySaved ? ' · In your Saved list' : ''}
                      </div>
                      <div className="wishlist-row-actions">
                        <button
                          type="button"
                          className="btn-card-secondary"
                          onClick={() => {
                            onClose();
                            onQuickViewProduct(product);
                          }}
                        >
                          View Details
                        </button>
                        <button
                          type="button"
                          className="btn-card-primary"
                          disabled={isOutOfStock}
                          onClick={() => handleAddSingle(product)}
                        >
                          {isOutOfStock ? 'Out of Stock' : 'Add to Bag'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {!loading && products.length > 0 && (
          <div className="shared-wishlist-footer">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                onSaveAllToWishlist(products.map((p) => p.id));
              }}
            >
              <Heart size={15} aria-hidden="true" />
              <span>Save All to My List</span>
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={handleAddAll}
            >
              <ShoppingBag size={15} aria-hidden="true" />
              <span>Add All to Bag</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
