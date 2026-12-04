import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  PackagePlus,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { PRODUCTS, type Product } from '../data/products';
import type { AddToBagPayload } from './CatalogSection';
import { BottleColorImage } from './BottleColorImage';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { getFrequentlyBoughtTogetherDetailed } from '../utils/commerceLaunch';

interface FrequentlyBoughtTogetherProps {
  product: Product;
  activeFinishId: string;
  activeSizeLabel: string;
  unitPrice: number;
  onAddBundleToBag: (items: AddToBagPayload[]) => void;
  onSelectProduct: (product: Product) => void;
}

export function FrequentlyBoughtTogether({
  product,
  activeFinishId,
  activeSizeLabel,
  unitPrice,
  onAddBundleToBag,
  onSelectProduct,
}: FrequentlyBoughtTogetherProps) {
  const { user, subscribePurchasePatterns, recordPurchasePatternsInCloud } =
    useAuth();
  const { formatPrice } = useCurrency();

  const [cloudPairCounts, setCloudPairCounts] = useState<
    Record<string, number>
  >({});
  const [bundleAdded, setBundleAdded] = useState(false);
  const [patternRecorded, setPatternRecorded] = useState(false);

  // Subscribe to real-time Firestore purchase patterns for this anchor product
  useEffect(() => {
    setCloudPairCounts({});
    setPatternRecorded(false);
    const unsub = subscribePurchasePatterns(product.id, (counts) => {
      setCloudPairCounts(counts);
    });
    return () => unsub();
  }, [product.id, subscribePurchasePatterns]);

  const companionEntries = useMemo(
    () =>
      getFrequentlyBoughtTogetherDetailed(
        product,
        PRODUCTS,
        3,
        cloudPairCounts
      ),
    [product, cloudPairCounts]
  );

  const companionIdsKey = useMemo(
    () => companionEntries.map((c) => c.product.id).join('|'),
    [companionEntries]
  );

  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set([product.id, ...companionEntries.map((c) => c.product.id)])
  );

  useEffect(() => {
    setSelectedIds(
      new Set([product.id, ...companionEntries.map((c) => c.product.id)])
    );
    setBundleAdded(false);
    // Reset only when anchor product or recommended companion set changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.id, companionIdsKey]);

  const hasLiveCloudSignal = useMemo(
    () => companionEntries.some((entry) => entry.isLiveTrend),
    [companionEntries]
  );

  const allBundleProducts = useMemo(
    () => [product, ...companionEntries.map((c) => c.product)],
    [product, companionEntries]
  );

  const companionById = useMemo(() => {
    const map = new Map(companionEntries.map((c) => [c.product.id, c]));
    return map;
  }, [companionEntries]);

  const selectedTotal = useMemo(() => {
    return allBundleProducts.reduce((sum, item) => {
      if (!selectedIds.has(item.id)) return sum;
      return sum + (item.id === product.id ? unitPrice : item.price);
    }, 0);
  }, [allBundleProducts, selectedIds, product.id, unitPrice]);

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        if (next.size > 1) next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
    setBundleAdded(false);
  };

  const handleSelectAll = () => {
    setSelectedIds(new Set(allBundleProducts.map((p) => p.id)));
    setBundleAdded(false);
  };

  const handleAddBundle = () => {
    const activeFinish =
      product.finishes.find((f) => f.id === activeFinishId) ??
      product.finishes[0];
    const payloads: AddToBagPayload[] = [];
    const chosenIds: string[] = [];

    for (const item of allBundleProducts) {
      if (!selectedIds.has(item.id)) continue;
      chosenIds.push(item.id);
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

    // Track co-purchase pattern in Firestore when 2+ items are bundled
    if (chosenIds.length >= 2 && user) {
      void recordPurchasePatternsInCloud(chosenIds).then((ok) => {
        if (ok) setPatternRecorded(true);
      });
    }

    window.setTimeout(() => setBundleAdded(false), 2000);
  };

  if (companionEntries.length === 0) return null;

  const allSelected = selectedIds.size === allBundleProducts.length;

  return (
    <section
      className="pdp-fbt-box"
      aria-label="Frequently bought together"
    >
      <div className="pdp-block-head">
        <span className="pdp-block-title">
          <PackagePlus size={14} aria-hidden="true" />
          Frequently Bought Together
        </span>
        <div className="pdp-fbt-head-meta">
          {hasLiveCloudSignal && (
            <span className="pdp-fbt-live-chip">
              <TrendingUp size={11} aria-hidden="true" />
              <span>Live Pairings</span>
            </span>
          )}
          <span className="pdp-block-hint tabular-nums">
            {selectedIds.size} of {allBundleProducts.length} selected
          </span>
          {!allSelected && (
            <button
              type="button"
              className="pdp-fbt-select-all"
              onClick={handleSelectAll}
            >
              Select all
            </button>
          )}
        </div>
      </div>

      {/* Visual Thumbnail Equation Strip */}
      <div className="pdp-fbt-strip" aria-hidden="true">
        {allBundleProducts.map((item, idx) => {
          const checked = selectedIds.has(item.id);
          const isCurrent = item.id === product.id;
          const finishForImg = isCurrent
            ? product.finishes.find((f) => f.id === activeFinishId) ??
              product.finishes[0]
            : item.finishes[0];
          return (
            <div key={item.id} className="pdp-fbt-strip-node">
              {idx > 0 && <span className="pdp-fbt-plus">+</span>}
              <div
                className={`pdp-fbt-strip-thumb${checked ? ' is-selected' : ' is-dimmed'}`}
              >
                <BottleColorImage
                  src={item.image}
                  alt=""
                  finish={finishForImg}
                  maxDimension={110}
                  className="pdp-fbt-img"
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Interactive Checkbox List */}
      <div className="pdp-fbt-items" role="group" aria-label="Bundle items">
        {allBundleProducts.map((item) => {
          const checked = selectedIds.has(item.id);
          const isCurrent = item.id === product.id;
          const companionMeta = companionById.get(item.id);
          const displayPrice = isCurrent ? unitPrice : item.price;
          const finishForImg = isCurrent
            ? product.finishes.find((f) => f.id === activeFinishId) ??
              product.finishes[0]
            : item.finishes[0];

          return (
            <div
              key={item.id}
              className={`pdp-fbt-row${checked ? ' is-checked' : ''}`}
            >
              <label className="pdp-fbt-check-wrap">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleItem(item.id)}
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
                <div className="pdp-fbt-title-line">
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
                      {item.name}
                    </button>
                  )}
                  {companionMeta && (
                    <span className="pdp-fbt-role-pill">
                      {companionMeta.roleLabel}
                    </span>
                  )}
                </div>

                <span className="pdp-fbt-sub">
                  {item.variety} · {item.capacity}
                  {companionMeta
                    ? ` · Paired ${companionMeta.totalPairCount}×`
                    : ''}
                </span>
              </div>

              <span className="pdp-fbt-price tabular-nums">
                {formatPrice(displayPrice)}
              </span>
            </div>
          );
        })}
      </div>

      {/* Total & Single-Click Bundle Add Action */}
      <div className="pdp-fbt-footer">
        <div className="pdp-fbt-total">
          <span>
            Bundle Total ({selectedIds.size}{' '}
            {selectedIds.size === 1 ? 'item' : 'items'})
          </span>
          <strong className="tabular-nums">{formatPrice(selectedTotal)}</strong>
        </div>

        <button
          type="button"
          className="btn btn-primary pdp-fbt-add-btn"
          onClick={handleAddBundle}
        >
          {bundleAdded ? (
            <>
              <Check size={14} aria-hidden="true" />
              <span>Added Bundle to Bag</span>
            </>
          ) : (
            <span>
              Add {selectedIds.size}{' '}
              {selectedIds.size === 1 ? 'Item' : 'Selected'} to Bag
            </span>
          )}
        </button>
      </div>

      {patternRecorded && (
        <p className="pdp-fbt-sync-note" role="status">
          <Sparkles size={12} aria-hidden="true" />
          <span>Pairing preference recorded to improve Waterholic bundles.</span>
        </p>
      )}
    </section>
  );
}
