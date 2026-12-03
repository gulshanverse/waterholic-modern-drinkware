import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Plus,
  Search,
  Star,
  TrendingUp,
  X,
} from 'lucide-react';
import { CATEGORY_MAP, PRODUCTS, type Product } from '../data/products';
import type { AddToBagPayload } from './CatalogSection';
import { BottleColorImage } from './BottleColorImage';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  clearRecentSearches,
  loadRecentSearches,
  saveRecentSearch,
  searchCatalogProducts,
  TRENDING_SEARCHES,
} from '../utils/commerceLaunch';

interface LiveSearchOverlayProps {
  open: boolean;
  initialQuery?: string;
  onClose: () => void;
  onSelectProduct: (product: Product) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
  onApplyCatalogSearch: (term: string) => void;
}

export function LiveSearchOverlay({
  open,
  initialQuery = '',
  onClose,
  onSelectProduct,
  onAddToBag,
  onApplyCatalogSearch,
}: LiveSearchOverlayProps) {
  const { formatPrice } = useCurrency();
  const [query, setQuery] = useState(initialQuery);
  const [recentSearches, setRecentSearches] = useState<string[]>(() =>
    loadRecentSearches()
  );
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setRecentSearches(loadRecentSearches());
    setActiveIndex(-1);
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open, initialQuery]);

  const matches = useMemo(
    () => searchCatalogProducts(query, PRODUCTS, 6),
    [query]
  );

  useEffect(() => {
    setActiveIndex(-1);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown' && matches.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev + 1) % matches.length);
      } else if (e.key === 'ArrowUp' && matches.length > 0) {
        e.preventDefault();
        setActiveIndex((prev) => (prev <= 0 ? matches.length - 1 : prev - 1));
      } else if (e.key === 'Enter') {
        if (activeIndex >= 0 && matches[activeIndex]) {
          e.preventDefault();
          const chosen = matches[activeIndex];
          if (query.trim()) setRecentSearches(saveRecentSearch(query.trim()));
          onClose();
          onSelectProduct(chosen);
        } else if (query.trim()) {
          e.preventDefault();
          const cleaned = query.trim();
          setRecentSearches(saveRecentSearch(cleaned));
          onClose();
          onApplyCatalogSearch(cleaned);
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [
    open,
    matches,
    activeIndex,
    query,
    onClose,
    onSelectProduct,
    onApplyCatalogSearch,
  ]);

  if (!open) return null;

  const handleOpenProduct = (product: Product) => {
    if (query.trim()) {
      setRecentSearches(saveRecentSearch(query.trim()));
    }
    onClose();
    onSelectProduct(product);
  };

  const handleQuickAdd = (
    e: React.MouseEvent<HTMLButtonElement>,
    product: Product
  ) => {
    e.stopPropagation();
    const defaultFinish = product.finishes[0];
    const defaultSize =
      product.sizes.find((s) => s.priceDelta === 0) ?? product.sizes[0];
    onAddToBag({
      product,
      finish: defaultFinish,
      sizeLabel: defaultSize?.label ?? product.capacity,
      unitPrice: product.price + (defaultSize?.priceDelta ?? 0),
      qty: 1,
    });
  };

  const handleTriggerSearchTerm = (term: string) => {
    setQuery(term);
    setRecentSearches(saveRecentSearch(term));
    inputRef.current?.focus();
  };

  return (
    <div
      className="live-search-backdrop"
      role="presentation"
      onClick={onClose}
      data-lenis-prevent
    >
      <div
        className="live-search-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Search Waterholic catalog"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="live-search-bar">
          <Search size={18} className="live-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            className="live-search-input"
            placeholder={`Search ${PRODUCTS.length} bottles, tumblers, filters, carafes...`}
            aria-label="Search Waterholic products"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="live-search-clear-input"
              aria-label="Clear search query"
              onClick={() => {
                setQuery('');
                inputRef.current?.focus();
              }}
            >
              Clear
            </button>
          )}
          <button
            type="button"
            className="icon-btn live-search-close"
            aria-label="Close search"
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="live-search-body">
          {query.trim().length > 0 ? (
            matches.length > 0 ? (
              <>
                <div className="live-search-section-head">
                  <span>Matching Products ({matches.length})</span>
                  <span className="live-search-kbd">↑↓ to navigate · Enter to open</span>
                </div>
                <div className="live-search-results" role="listbox">
                  {matches.map((prod, idx) => {
                    const isActive = idx === activeIndex;
                    const cat = CATEGORY_MAP[prod.category];
                    return (
                      <div
                        key={prod.id}
                        role="option"
                        aria-selected={isActive}
                        className={`live-search-item${isActive ? ' is-active' : ''}`}
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => handleOpenProduct(prod)}
                      >
                        <div className="live-search-thumb-wrap">
                          <BottleColorImage
                            src={prod.image}
                            alt={prod.name}
                            finish={prod.finishes[0]}
                            maxDimension={120}
                            className="live-search-thumb"
                          />
                        </div>
                        <div className="live-search-item-copy">
                          <span className="live-search-item-name">
                            {prod.name}
                          </span>
                          <span className="live-search-item-meta tabular-nums">
                            {cat?.shortName ?? prod.category} · {prod.capacity} ·{' '}
                            <Star
                              size={11}
                              fill="currentColor"
                              className="live-search-star"
                              aria-hidden="true"
                            />{' '}
                            {prod.rating.toFixed(1)}
                          </span>
                        </div>
                        <div className="live-search-item-right">
                          <strong className="tabular-nums">
                            {formatPrice(prod.price)}
                          </strong>
                          <button
                            type="button"
                            className="live-search-add-btn"
                            aria-label={`Quick add ${prod.name} to bag`}
                            onClick={(e) => handleQuickAdd(e, prod)}
                          >
                            <Plus size={13} aria-hidden="true" />
                            <span>Add</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="live-search-view-all"
                  onClick={() => {
                    const cleaned = query.trim();
                    setRecentSearches(saveRecentSearch(cleaned));
                    onClose();
                    onApplyCatalogSearch(cleaned);
                  }}
                >
                  <span>
                    Filter full catalog for &ldquo;{query.trim()}&rdquo;
                  </span>
                  <ArrowRight size={14} aria-hidden="true" />
                </button>
              </>
            ) : (
              <div className="live-search-empty">
                <p>
                  No products found for &ldquo;{query.trim()}&rdquo;. Try one of
                  our popular searches below.
                </p>
                <div className="live-search-chips">
                  {TRENDING_SEARCHES.map((term) => (
                    <button
                      key={term}
                      type="button"
                      className="live-search-chip"
                      onClick={() => handleTriggerSearchTerm(term)}
                    >
                      {term}
                    </button>
                  ))}
                </div>
              </div>
            )
          ) : (
            <div className="live-search-discover">
              {recentSearches.length > 0 && (
                <div className="live-search-group">
                  <div className="live-search-section-head">
                    <span className="live-search-head-icon">
                      <Clock size={13} aria-hidden="true" />
                      Recent Searches
                    </span>
                    <button
                      type="button"
                      className="bag-remove-btn"
                      onClick={() => {
                        clearRecentSearches();
                        setRecentSearches([]);
                      }}
                    >
                      Clear
                    </button>
                  </div>
                  <div className="live-search-chips">
                    {recentSearches.map((term) => (
                      <button
                        key={term}
                        type="button"
                        className="live-search-chip"
                        onClick={() => handleTriggerSearchTerm(term)}
                      >
                        {term}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="live-search-group">
                <div className="live-search-section-head">
                  <span className="live-search-head-icon">
                    <TrendingUp size={13} aria-hidden="true" />
                    Trending in Waterholic
                  </span>
                </div>
                <div className="live-search-chips">
                  {TRENDING_SEARCHES.map((term) => (
                    <button
                      key={term}
                      type="button"
                      className="live-search-chip"
                      onClick={() => handleTriggerSearchTerm(term)}
                    >
                      {term}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
