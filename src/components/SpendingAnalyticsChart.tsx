import { useId, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Droplets, ShoppingBag, TrendingUp } from 'lucide-react';
import { PRODUCTS } from '../data/products';
import type { OrderRecord } from '../types/profile';
import { useCurrency } from '../contexts/CurrencyContext';
import { parseCapacityToMl } from '../utils/bottleMatchEngine';

interface SpendingAnalyticsChartProps {
  orders: OrderRecord[];
  onOpenOrders?: () => void;
  onBrowseCatalog?: () => void;
}

type AnalyticsMetricView = 'both' | 'spend' | 'volume';

interface MonthlyAnalyticsPoint {
  monthKey: string; // YYYY-MM
  monthLabel: string; // e.g. "Dec"
  fullMonthLabel: string; // e.g. "Dec 2026"
  spendUsd: number;
  spendDisplay: number;
  volumeLiters: number;
  orderCount: number;
  unitCount: number;
  isCurrentOrLatest: boolean;
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const PRODUCT_BY_ID = new Map(PRODUCTS.map((p) => [p.id, p]));

function parseOrderMonthDate(rawDate: string): Date {
  const trimmed = (rawDate || '').trim();
  if (trimmed) {
    const direct = new Date(trimmed);
    if (!Number.isNaN(direct.getTime())) {
      return new Date(direct.getFullYear(), direct.getMonth(), 1);
    }
    // Handle formats like "Nov 14, 2026" or "Nov 2026"
    const mMatch = trimmed.match(
      /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(?:\d{1,2},?\s+)?(\d{4})\b/i
    );
    if (mMatch) {
      const mIdx = SHORT_MONTHS.findIndex(
        (m) => m.toLowerCase() === mMatch[1].slice(0, 3).toLowerCase()
      );
      const yr = parseInt(mMatch[2], 10);
      if (mIdx >= 0 && !Number.isNaN(yr)) {
        return new Date(yr, mIdx, 1);
      }
    }
  }
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}

function toMonthKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function parsePackMultiplier(text: string): number {
  const packMatch = text.match(/\b(\d+)\s*[- ]?pack\b/i);
  if (packMatch) {
    const n = parseInt(packMatch[1], 10);
    if (n >= 2 && n <= 48) return n;
  }
  const caseMatch = text.match(/\bcase\s+of\s+(\d+)\b/i);
  if (caseMatch) {
    const n = parseInt(caseMatch[1], 10);
    if (n >= 2 && n <= 48) return n;
  }
  const xMatch = text.match(/\b(\d+)\s*[x×]\s*\d/i);
  if (xMatch) {
    const n = parseInt(xMatch[1], 10);
    if (n >= 2 && n <= 48) return n;
  }
  return 1;
}

function estimateOrderItemVolumeMl(
  productId: string,
  sizeLabel: string,
  itemName: string,
  qty: number
): number {
  const safeQty = Math.max(1, Number(qty) || 1);
  const catalogProduct = PRODUCT_BY_ID.get(productId);
  const combinedLabel = `${sizeLabel || ''} ${itemName || ''}`;

  // Skip volume for pure non-vessel accessories (boots, brushes, straps, lids)
  if (catalogProduct?.category === 'accessories') {
    return 0;
  }

  const unitMl =
    parseCapacityToMl(sizeLabel || '') ??
    parseCapacityToMl(itemName || '') ??
    (catalogProduct ? parseCapacityToMl(catalogProduct.capacity) : null) ??
    0;

  if (unitMl <= 0) return 0;
  const packMult = Math.max(
    parsePackMultiplier(combinedLabel),
    catalogProduct ? parsePackMultiplier(catalogProduct.capacity) : 1
  );
  return unitMl * packMult * safeQty;
}

function formatCompactAxisValue(value: number, symbol: string): string {
  if (value === 0) return `${symbol}0`;
  if (value >= 100000) return `${symbol}${(value / 1000).toFixed(0)}k`;
  if (value >= 1000) {
    const k = value / 1000;
    return `${symbol}${k >= 10 ? k.toFixed(0) : k.toFixed(1)}k`;
  }
  return `${symbol}${Math.round(value)}`;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: MonthlyAnalyticsPoint }>;
  formatPrice: (usd: number) => string;
}

function SpendingTooltip({ active, payload, formatPrice }: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const point = payload[0]?.payload;
  if (!point) return null;

  return (
    <div className="spending-chart-tooltip">
      <div className="spending-chart-tooltip-date">{point.fullMonthLabel}</div>
      <div className="spending-chart-tooltip-row tabular-nums">
        <span className="spending-dot is-spend" aria-hidden="true" />
        <span>Spend</span>
        <strong>{formatPrice(point.spendUsd)}</strong>
      </div>
      <div className="spending-chart-tooltip-row tabular-nums">
        <span className="spending-dot is-volume" aria-hidden="true" />
        <span>Volume</span>
        <strong>{point.volumeLiters.toFixed(2)} L</strong>
      </div>
      <div className="spending-chart-tooltip-meta tabular-nums">
        {point.orderCount} {point.orderCount === 1 ? 'order' : 'orders'} ·{' '}
        {point.unitCount} {point.unitCount === 1 ? 'item' : 'items'}
      </div>
    </div>
  );
}

export function SpendingAnalyticsChart({
  orders,
  onOpenOrders,
  onBrowseCatalog,
}: SpendingAnalyticsChartProps) {
  const gradId = useId().replace(/:/g, '');
  const { currency, formatPrice, convertPrice } = useCurrency();
  const [metricView, setMetricView] = useState<AnalyticsMetricView>('both');

  const activeOrders = useMemo(
    () => orders.filter((o) => o.orderState !== 'cancelled'),
    [orders]
  );

  const {
    chartData,
    totalSpendUsd,
    totalVolumeLiters,
    totalUnits,
    avgOrderUsd,
    peakMonthLabel,
    maxSpendDisplay,
    maxVolumeLiters,
  } = useMemo(() => {
    const monthBuckets = new Map<
      string,
      {
        date: Date;
        spendUsd: number;
        volumeMl: number;
        orderCount: number;
        unitCount: number;
      }
    >();

    let latestDate = new Date();
    latestDate = new Date(latestDate.getFullYear(), latestDate.getMonth(), 1);
    let hasOrderDate = false;

    for (const order of activeOrders) {
      const mDate = parseOrderMonthDate(order.date);
      if (!hasOrderDate || mDate.getTime() > latestDate.getTime()) {
        latestDate = mDate;
        hasOrderDate = true;
      }
      const key = toMonthKey(mDate);
      const bucket = monthBuckets.get(key) ?? {
        date: mDate,
        spendUsd: 0,
        volumeMl: 0,
        orderCount: 0,
        unitCount: 0,
      };
      bucket.spendUsd += Math.max(0, Number(order.total) || 0);
      bucket.orderCount += 1;

      for (const item of order.items) {
        const safeQty = Math.max(1, Number(item.qty) || 1);
        bucket.unitCount += safeQty;
        bucket.volumeMl += estimateOrderItemVolumeMl(
          item.productId,
          item.sizeLabel,
          item.name,
          safeQty
        );
      }
      monthBuckets.set(key, bucket);
    }

    // Build a smooth trailing 6-month window ending on the latest active order month (or current month)
    const points: MonthlyAnalyticsPoint[] = [];
    for (let offset = -5; offset <= 0; offset += 1) {
      const d = new Date(
        latestDate.getFullYear(),
        latestDate.getMonth() + offset,
        1
      );
      const key = toMonthKey(d);
      const b = monthBuckets.get(key);
      const spendUsd = b ? Math.round(b.spendUsd * 100) / 100 : 0;
      const volumeLiters = b
        ? Math.round((b.volumeMl / 1000) * 100) / 100
        : 0;
      const monthName = SHORT_MONTHS[d.getMonth()];
      points.push({
        monthKey: key,
        monthLabel: monthName,
        fullMonthLabel: `${monthName} ${d.getFullYear()}`,
        spendUsd,
        spendDisplay: convertPrice(spendUsd),
        volumeLiters,
        orderCount: b?.orderCount ?? 0,
        unitCount: b?.unitCount ?? 0,
        isCurrentOrLatest: offset === 0,
      });
    }

    // Include any older order months beyond the 6-month window so total spend/volume remain exact
    let totalSpend = 0;
    let totalMl = 0;
    let units = 0;
    for (const b of monthBuckets.values()) {
      totalSpend += b.spendUsd;
      totalMl += b.volumeMl;
      units += b.unitCount;
    }

    const peakPoint = points.reduce<MonthlyAnalyticsPoint | null>((best, p) => {
      if (p.spendUsd <= 0) return best;
      if (!best || p.spendUsd > best.spendUsd) return p;
      return best;
    }, null);

    const peakSpend = Math.max(10, ...points.map((p) => p.spendDisplay));
    const peakVol = Math.max(1, ...points.map((p) => p.volumeLiters));

    return {
      chartData: points,
      totalSpendUsd: Math.round(totalSpend * 100) / 100,
      totalVolumeLiters: Math.round((totalMl / 1000) * 100) / 100,
      totalUnits: units,
      avgOrderUsd:
        activeOrders.length > 0
          ? Math.round((totalSpend / activeOrders.length) * 100) / 100
          : 0,
      peakMonthLabel: peakPoint ? peakPoint.monthLabel : '—',
      maxSpendDisplay: Math.ceil(peakSpend * 1.18),
      maxVolumeLiters: Math.ceil(peakVol * 1.25 * 2) / 2,
    };
  }, [activeOrders, convertPrice]);

  const showSpend = metricView === 'both' || metricView === 'spend';
  const showVolume = metricView === 'both' || metricView === 'volume';
  const currencySymbol = currency.symbol.trim();

  return (
    <section
      className="profile-card spending-analytics-card"
      aria-label="Spending analytics"
      data-testid="spending-analytics-section"
    >
      <div className="profile-card-head">
        <div>
          <h3>Spending Analytics</h3>
          <p className="profile-muted tabular-nums">
            {activeOrders.length > 0
              ? `Monthly order history · Peak ${peakMonthLabel}`
              : 'Track monthly order spend & purchased vessel volume'}
          </p>
        </div>

        <div
          className="spending-metric-toggle"
          role="group"
          aria-label="Chart metric view"
        >
          {(
            [
              { id: 'both', label: 'All' },
              { id: 'spend', label: 'Spend' },
              { id: 'volume', label: 'Volume' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`spending-toggle-btn${metricView === opt.id ? ' is-active' : ''}`}
              aria-pressed={metricView === opt.id}
              onClick={() => setMetricView(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary KPI Strip */}
      <div className="spending-kpi-grid tabular-nums">
        <div className="spending-kpi-box">
          <span className="spending-kpi-label">
            <TrendingUp size={12} aria-hidden="true" />
            Total Spend
          </span>
          <strong
            className="spending-kpi-val"
            data-testid="spending-total-spend"
          >
            {formatPrice(totalSpendUsd)}
          </strong>
          <span className="spending-kpi-sub">
            {activeOrders.length > 0
              ? `${formatPrice(avgOrderUsd)} avg/order`
              : 'No orders yet'}
          </span>
        </div>

        <div className="spending-kpi-box">
          <span className="spending-kpi-label">
            <Droplets size={12} aria-hidden="true" />
            Volume Bought
          </span>
          <strong
            className="spending-kpi-val"
            data-testid="spending-total-volume"
          >
            {totalVolumeLiters.toFixed(1)} L
          </strong>
          <span className="spending-kpi-sub">
            {totalUnits} {totalUnits === 1 ? 'item' : 'items'} total
          </span>
        </div>

        <div className="spending-kpi-box">
          <span className="spending-kpi-label">
            <ShoppingBag size={12} aria-hidden="true" />
            Orders
          </span>
          <strong className="spending-kpi-val">{activeOrders.length}</strong>
          <span className="spending-kpi-sub">
            {activeOrders.length > 0 ? 'Last 6 months' : 'Start hydrating'}
          </span>
        </div>
      </div>

      {activeOrders.length === 0 ? (
        <div className="spending-empty-state">
          <p>
            Place your first Waterholic order to visualize monthly spending and
            total hydration capacity purchased over time.
          </p>
          {onBrowseCatalog && (
            <button
              type="button"
              className="btn-card-secondary spending-empty-btn"
              onClick={onBrowseCatalog}
            >
              <span>Browse Catalog</span>
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      ) : (
        <>
          <div
            className="spending-chart-host"
            role="img"
            aria-label={`Monthly spending analytics showing ${formatPrice(totalSpendUsd)} total spend and ${totalVolumeLiters.toFixed(1)} liters total volume purchased across ${activeOrders.length} orders.`}
          >
            <ResponsiveContainer width="100%" height={204} minWidth={0}>
              <ComposedChart
                data={chartData}
                margin={{
                  top: 12,
                  right: showVolume ? 4 : 10,
                  left: showSpend ? -10 : 4,
                  bottom: 0,
                }}
                barCategoryGap="26%"
              >
                <defs>
                  <linearGradient
                    id={`spend-bar-active-${gradId}`}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.96} />
                    <stop
                      offset="100%"
                      stopColor="var(--accent)"
                      stopOpacity={0.55}
                    />
                  </linearGradient>
                  <linearGradient
                    id={`spend-bar-past-${gradId}`}
                    x1="0"
                    y1="0"
                    x2="0"
                    y2="1"
                  >
                    <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.56} />
                    <stop
                      offset="100%"
                      stopColor="var(--accent)"
                      stopOpacity={0.22}
                    />
                  </linearGradient>
                </defs>

                <CartesianGrid
                  vertical={false}
                  strokeDasharray="3 3"
                  stroke="var(--border)"
                />

                <XAxis
                  dataKey="monthLabel"
                  axisLine={false}
                  tickLine={false}
                  tick={{
                    fill: 'var(--text-secondary)',
                    fontSize: 11.5,
                    fontWeight: 500,
                  }}
                  dy={6}
                />

                {showSpend && (
                  <YAxis
                    yAxisId="spend"
                    orientation="left"
                    domain={[0, maxSpendDisplay]}
                    axisLine={false}
                    tickLine={false}
                    width={50}
                    tickCount={4}
                    tickFormatter={(v: number) =>
                      formatCompactAxisValue(v, currencySymbol)
                    }
                    tick={{
                      fill: 'var(--text-secondary)',
                      fontSize: 10.5,
                    }}
                  />
                )}

                {showVolume && (
                  <YAxis
                    yAxisId="volume"
                    orientation={showSpend ? 'right' : 'left'}
                    domain={[0, maxVolumeLiters]}
                    axisLine={false}
                    tickLine={false}
                    width={40}
                    tickCount={4}
                    tickFormatter={(v: number) => `${v}L`}
                    tick={{
                      fill: '#10b981',
                      fontSize: 10.5,
                    }}
                  />
                )}

                <Tooltip
                  cursor={{
                    fill: 'var(--surface-elevated)',
                    opacity: 0.6,
                  }}
                  content={<SpendingTooltip formatPrice={formatPrice} />}
                />

                {showSpend && (
                  <Bar
                    yAxisId="spend"
                    dataKey="spendDisplay"
                    name={`Spend (${currency.currencyCode})`}
                    radius={[6, 6, 2, 2]}
                    maxBarSize={30}
                    isAnimationActive
                    animationDuration={420}
                  >
                    {chartData.map((entry) => (
                      <Cell
                        key={entry.monthKey}
                        fill={
                          entry.isCurrentOrLatest ||
                          entry.monthLabel === peakMonthLabel
                            ? `url(#spend-bar-active-${gradId})`
                            : `url(#spend-bar-past-${gradId})`
                        }
                      />
                    ))}
                  </Bar>
                )}

                {showVolume && (
                  <Line
                    yAxisId="volume"
                    type="monotone"
                    dataKey="volumeLiters"
                    name="Volume Purchased (L)"
                    stroke="#10b981"
                    strokeWidth={2.4}
                    dot={{
                      r: 3.5,
                      fill: '#10b981',
                      stroke: 'var(--bg)',
                      strokeWidth: 1.8,
                    }}
                    activeDot={{
                      r: 5.5,
                      fill: '#10b981',
                      stroke: 'var(--bg)',
                      strokeWidth: 2,
                    }}
                    isAnimationActive
                    animationDuration={480}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div className="spending-chart-footer tabular-nums">
            <div className="spending-legend-row">
              {showSpend && (
                <span className="spending-legend-item">
                  <span className="spending-dot is-spend" aria-hidden="true" />
                  <span>Spend ({currency.currencyCode})</span>
                </span>
              )}
              {showVolume && (
                <span className="spending-legend-item">
                  <span className="spending-dot is-volume" aria-hidden="true" />
                  <span>Volume Purchased (L)</span>
                </span>
              )}
            </div>
            {onOpenOrders && (
              <button
                type="button"
                className="spending-orders-link"
                onClick={onOpenOrders}
              >
                <span>View orders</span>
                <ArrowRight size={12} aria-hidden="true" />
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
