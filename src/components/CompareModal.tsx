import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { Info } from 'lucide-react';
import { CATEGORY_MAP, type Product } from '../data/products';
import type { AddToBagPayload } from './CatalogSection';
import { triggerAddToBagHaptic } from '../utils/hapticFeedback';
import { useCurrency } from '../contexts/CurrencyContext';
import {
  METRIC_HEADER_TOOLTIPS,
  getProductMetricTooltip,
  type CompareMetricKey,
  type MetricTooltipContent,
} from '../utils/compareMetricTooltips';

interface CompareModalProps {
  open: boolean;
  products: Product[];
  onClose: () => void;
  onRemoveProduct: (id: string) => void;
  onAddToBag: (payload: AddToBagPayload) => void;
}

interface ActiveTooltipState {
  key: string;
  content: MetricTooltipContent;
  left: number;
  top: number;
  placement: 'top' | 'bottom';
  arrowOffset: number;
}

const TOOLTIP_WIDTH = 288;
const VIEWPORT_MARGIN = 12;

export function CompareModal({
  open,
  products,
  onClose,
  onRemoveProduct,
  onAddToBag,
}: CompareModalProps) {
  const { formatPrice } = useCurrency();
  const tooltipId = useId();
  const [activeTooltip, setActiveTooltip] =
    useState<ActiveTooltipState | null>(null);

  const hideTooltip = useCallback(() => {
    setActiveTooltip(null);
  }, []);

  const showTooltip = useCallback(
    (
      key: string,
      content: MetricTooltipContent,
      target: HTMLElement
    ) => {
      const rect = target.getBoundingClientRect();
      const viewportW = window.innerWidth;
      const effectiveWidth = Math.min(
        TOOLTIP_WIDTH,
        viewportW - VIEWPORT_MARGIN * 2
      );
      const triggerCenterX = rect.left + rect.width / 2;
      const rawLeft = triggerCenterX - effectiveWidth / 2;
      const clampedLeft = Math.max(
        VIEWPORT_MARGIN,
        Math.min(rawLeft, viewportW - effectiveWidth - VIEWPORT_MARGIN)
      );
      const arrowOffset = Math.max(
        18,
        Math.min(effectiveWidth - 18, triggerCenterX - clampedLeft)
      );

      const placement: 'top' | 'bottom' = rect.top < 190 ? 'bottom' : 'top';
      const top = placement === 'top' ? rect.top - 10 : rect.bottom + 10;

      setActiveTooltip({
        key,
        content,
        left: clampedLeft,
        top,
        placement,
        arrowOffset,
      });
    },
    []
  );

  useEffect(() => {
    if (!open) {
      setActiveTooltip(null);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activeTooltip) {
          setActiveTooltip(null);
        } else {
          onClose();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, activeTooltip, onClose]);

  if (!open || products.length === 0) return null;

  const renderMetricHeader = (metric: CompareMetricKey, label: string) => {
    const key = `header-${metric}`;
    const content = METRIC_HEADER_TOOLTIPS[metric];
    const isActive = activeTooltip?.key === key;
    return (
      <td>
        <button
          type="button"
          className={`compare-metric-label-btn${isActive ? ' is-active' : ''}`}
          aria-describedby={isActive ? tooltipId : undefined}
          onMouseEnter={(e) => showTooltip(key, content, e.currentTarget)}
          onMouseLeave={hideTooltip}
          onFocus={(e) => showTooltip(key, content, e.currentTarget)}
          onBlur={hideTooltip}
          onClick={(e) => {
            if (isActive) {
              hideTooltip();
            } else {
              showTooltip(key, content, e.currentTarget);
            }
          }}
        >
          <span>{label}</span>
          <Info
            size={13}
            className="compare-metric-info-icon"
            aria-hidden="true"
          />
        </button>
      </td>
    );
  };

  const renderMetricCell = (
    product: Product,
    metric: CompareMetricKey,
    children: ReactNode,
    className?: string
  ) => {
    const key = `cell-${product.id}-${metric}`;
    const content = getProductMetricTooltip(metric, product);
    const isActive = activeTooltip?.key === key;
    return (
      <td key={product.id} className={className}>
        <button
          type="button"
          className={`compare-metric-value-btn${isActive ? ' is-active' : ''}`}
          aria-describedby={isActive ? tooltipId : undefined}
          onMouseEnter={(e) => showTooltip(key, content, e.currentTarget)}
          onMouseLeave={hideTooltip}
          onFocus={(e) => showTooltip(key, content, e.currentTarget)}
          onBlur={hideTooltip}
          onClick={(e) => {
            if (isActive) {
              hideTooltip();
            } else {
              showTooltip(key, content, e.currentTarget);
            }
          }}
        >
          {children}
        </button>
      </td>
    );
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={onClose}
      data-lenis-prevent
    >
      <div
        className="compare-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="compare-modal-title"
        onClick={(e) => e.stopPropagation()}
        onScroll={hideTooltip}
        data-lenis-prevent
      >
        <div className="compare-modal-head">
          <div>
            <h2 id="compare-modal-title" className="modal-product-title">
              Side-by-Side Comparison
            </h2>
            <p className="profile-muted">
              Compare specs, materials, capacity, and pricing across up to 3
              Waterholic products. Hover any metric or spec value to learn what
              it means for you.
            </p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close comparison"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="compare-table-wrap" onScroll={hideTooltip}>
          <table className="compare-table">
            <thead>
              <tr>
                <th scope="col">Specification</th>
                {products.map((p) => (
                  <th key={p.id} scope="col">
                    <div className="compare-col-head">
                      <img
                        src={p.image}
                        alt={p.name}
                        referrerPolicy="no-referrer"
                        className="compare-thumb"
                      />
                      <span className="compare-prod-name">{p.name}</span>
                      <button
                        type="button"
                        className="bag-remove-btn"
                        onClick={() => onRemoveProduct(p.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {renderMetricHeader('price', 'Price')}
                {products.map((p) =>
                  renderMetricCell(
                    p,
                    'price',
                    formatPrice(p.price),
                    'tabular-nums compare-price'
                  )
                )}
              </tr>
              <tr>
                {renderMetricHeader('category', 'Category')}
                {products.map((p) =>
                  renderMetricCell(
                    p,
                    'category',
                    CATEGORY_MAP[p.category].shortName
                  )
                )}
              </tr>
              <tr>
                {renderMetricHeader('variety', 'Variety')}
                {products.map((p) =>
                  renderMetricCell(p, 'variety', p.variety)
                )}
              </tr>
              <tr>
                {renderMetricHeader('capacity', 'Capacity')}
                {products.map((p) =>
                  renderMetricCell(p, 'capacity', p.capacity, 'tabular-nums')
                )}
              </tr>
              <tr>
                {renderMetricHeader('material', 'Material')}
                {products.map((p) =>
                  renderMetricCell(p, 'material', p.material)
                )}
              </tr>
              <tr>
                {renderMetricHeader('performance', 'Performance')}
                {products.map((p) =>
                  renderMetricCell(p, 'performance', p.highlightSpec)
                )}
              </tr>
              <tr>
                {renderMetricHeader('weight', 'Weight')}
                {products.map((p) =>
                  renderMetricCell(p, 'weight', p.weight, 'tabular-nums')
                )}
              </tr>
              <tr>
                {renderMetricHeader('rating', 'Rating')}
                {products.map((p) =>
                  renderMetricCell(
                    p,
                    'rating',
                    `★ ${p.rating.toFixed(1)} (${p.reviews})`,
                    'tabular-nums'
                  )
                )}
              </tr>
              <tr>
                {renderMetricHeader('colours', 'Colours')}
                {products.map((p) =>
                  renderMetricCell(
                    p,
                    'colours',
                    p.finishes.map((f) => f.name).join(', ')
                  )
                )}
              </tr>
              <tr>
                <td>Action</td>
                {products.map((p) => {
                  const defaultSize =
                    p.sizes.find((s) => s.priceDelta === 0) ?? p.sizes[0];
                  return (
                    <td key={p.id}>
                      <button
                        type="button"
                        className="btn-card-primary"
                        onClick={(e) => {
                          triggerAddToBagHaptic(e.currentTarget);
                          onAddToBag({
                            product: p,
                            finish: p.finishes[0],
                            sizeLabel: defaultSize?.label ?? p.capacity,
                            unitPrice: p.price + (defaultSize?.priceDelta ?? 0),
                            qty: 1,
                          });
                        }}
                      >
                        Add to Bag
                      </button>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>

        {activeTooltip && (
          <div
            id={tooltipId}
            role="tooltip"
            className={`compare-tooltip-popover is-${activeTooltip.placement}`}
            style={{
              left: `${activeTooltip.left}px`,
              top: `${activeTooltip.top}px`,
            }}
          >
            <span
              className="compare-tooltip-arrow"
              style={{ left: `${activeTooltip.arrowOffset}px` }}
              aria-hidden="true"
            />
            <div className="compare-tooltip-title">
              {activeTooltip.content.title}
            </div>
            <p className="compare-tooltip-summary">
              {activeTooltip.content.summary}
            </p>
            <p className="compare-tooltip-benefit">
              <strong>What it means for you:</strong>{' '}
              {activeTooltip.content.userBenefit}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
