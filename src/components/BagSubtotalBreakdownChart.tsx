import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PRODUCTS } from '../data/products';
import type { BagLineItem } from './BagDrawer';

const CAMPUS_BUNDLE_REGULAR_PRICES: Record<string, number> = {
  'campus-lecture-pack': 18,
  'campus-dorm-pack': 30,
  'campus-finals-pack': 35,
};

interface BreakdownDatum {
  id: string;
  label: string;
  amount: number;
  sharePct: number;
  color: string;
  kind: 'total' | 'savings';
  detail: string;
}

interface BagSubtotalBreakdownChartProps {
  items: BagLineItem[];
  subtotal: number;
  discountAmount: number;
  discountLabel?: string;
  studentDiscountActive: boolean;
  giftWrapTotal: number;
  shippingCost: number;
  qualifiesFreeStandard: boolean;
  standardShippingFeeValue: number;
  formatPrice: (usdAmount: number) => string;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: BreakdownDatum }>;
  formatPrice: (usdAmount: number) => string;
}

function BreakdownTooltip({
  active,
  payload,
  formatPrice,
}: CustomTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const entry = payload[0]?.payload;
  if (!entry) return null;

  return (
    <div className="bag-chart-tooltip">
      <div className="bag-chart-tooltip-title">{entry.label}</div>
      <div className="bag-chart-tooltip-val tabular-nums">
        {entry.kind === 'savings' && entry.amount > 0 ? '-' : ''}
        {formatPrice(entry.amount)}
      </div>
      <div className="bag-chart-tooltip-sub tabular-nums">
        {entry.detail} · {entry.sharePct}% of value
      </div>
    </div>
  );
}

export function BagSubtotalBreakdownChart({
  items,
  subtotal,
  discountAmount,
  discountLabel,
  studentDiscountActive,
  giftWrapTotal,
  shippingCost,
  qualifiesFreeStandard,
  standardShippingFeeValue,
  formatPrice,
}: BagSubtotalBreakdownChartProps) {
  const breakdown = useMemo(() => {
    // 1. Compute real bundle savings from Campus Bundles & Curated Ritual Sets
    const bundleSavings = items.reduce((sum, item) => {
      const campusRegular = CAMPUS_BUNDLE_REGULAR_PRICES[item.productId];
      if (typeof campusRegular === 'number' && campusRegular > item.price) {
        return sum + (campusRegular - item.price) * item.qty;
      }
      const catalogProduct = PRODUCTS.find((p) => p.id === item.productId);
      if (catalogProduct && catalogProduct.price > item.price) {
        return sum + (catalogProduct.price - item.price) * item.qty;
      }
      return sum;
    }, 0);

    // 2. Attribute discount amount to Student Discount vs Promo Code
    const isStudentLabel =
      Boolean(discountLabel && /student|\.edu/i.test(discountLabel)) ||
      (studentDiscountActive && discountAmount > 0 && !discountLabel);
    const studentSavings = isStudentLabel ? discountAmount : 0;
    const promoSavings = !isStudentLabel ? discountAmount : 0;

    // 3. Free shipping savings when threshold or FREESHIP promo unlocked
    const shippingSavings =
      items.length > 0 && qualifiesFreeStandard ? standardShippingFeeValue : 0;

    const totalSavings =
      bundleSavings + studentSavings + promoSavings + shippingSavings;
    const finalTotal = Math.max(
      0,
      subtotal - discountAmount + giftWrapTotal + shippingCost
    );
    const grossRetailValue = Math.max(
      finalTotal + totalSavings,
      subtotal + bundleSavings + giftWrapTotal + shippingCost
    );
    const savingsPct =
      grossRetailValue > 0
        ? Math.round((totalSavings / grossRetailValue) * 100)
        : 0;

    const rows: BreakdownDatum[] = [
      {
        id: 'total',
        label: 'Your Total',
        amount: finalTotal,
        sharePct:
          grossRetailValue > 0
            ? Math.round((finalTotal / grossRetailValue) * 100)
            : 100,
        color: '#0284C7',
        kind: 'total',
        detail:
          giftWrapTotal > 0 || shippingCost > 0
            ? 'Items, wrap & shipping'
            : 'Net payable subtotal',
      },
    ];

    if (studentSavings > 0) {
      rows.push({
        id: 'student',
        label: 'Student .edu',
        amount: studentSavings,
        sharePct:
          grossRetailValue > 0
            ? Math.round((studentSavings / grossRetailValue) * 100)
            : 0,
        color: '#059669',
        kind: 'savings',
        detail: discountLabel || '15% Student Discount',
      });
    }

    if (promoSavings > 0) {
      rows.push({
        id: 'promo',
        label: 'Promo Code',
        amount: promoSavings,
        sharePct:
          grossRetailValue > 0
            ? Math.round((promoSavings / grossRetailValue) * 100)
            : 0,
        color: '#059669',
        kind: 'savings',
        detail: discountLabel || 'Applied promo savings',
      });
    }

    if (bundleSavings > 0) {
      rows.push({
        id: 'bundles',
        label: 'Bundle Deals',
        amount: bundleSavings,
        sharePct:
          grossRetailValue > 0
            ? Math.round((bundleSavings / grossRetailValue) * 100)
            : 0,
        color: '#0D9488',
        kind: 'savings',
        detail: 'Built-in kit & set savings',
      });
    }

    if (shippingSavings > 0) {
      rows.push({
        id: 'shipping',
        label: 'Free Ship',
        amount: shippingSavings,
        sharePct:
          grossRetailValue > 0
            ? Math.round((shippingSavings / grossRetailValue) * 100)
            : 0,
        color: '#10B981',
        kind: 'savings',
        detail: 'Express shipping waived',
      });
    }

    if (totalSavings === 0) {
      rows.push({
        id: 'savings-empty',
        label: 'Savings',
        amount: 0,
        sharePct: 0,
        color: '#059669',
        kind: 'savings',
        detail: 'Apply a promo, .edu email, or bundle',
      });
    }

    const maxDomain = Math.max(1, grossRetailValue);

    return {
      rows,
      bundleSavings,
      studentSavings,
      promoSavings,
      shippingSavings,
      totalSavings,
      finalTotal,
      grossRetailValue,
      savingsPct,
      maxDomain,
    };
  }, [
    items,
    subtotal,
    discountAmount,
    discountLabel,
    studentDiscountActive,
    giftWrapTotal,
    shippingCost,
    qualifiesFreeStandard,
    standardShippingFeeValue,
  ]);

  if (items.length === 0) return null;

  const chartHeight = Math.max(92, breakdown.rows.length * 34 + 24);

  return (
    <section
      className="bag-breakdown-card"
      aria-label="Subtotal breakdown and savings chart"
    >
      <div className="bag-breakdown-head">
        <div>
          <h3 className="bag-breakdown-title">Subtotal Breakdown</h3>
          <p className="bag-breakdown-sub tabular-nums">
            {breakdown.totalSavings > 0 ? (
              <>
                Retail value {formatPrice(breakdown.grossRetailValue)} ·{' '}
                <strong className="bag-breakdown-saved-inline">
                  Saving {formatPrice(breakdown.totalSavings)} ({breakdown.savingsPct}% off)
                </strong>
              </>
            ) : (
              <>
                Value {formatPrice(breakdown.grossRetailValue)} · Add WATER10 or a
                bundle to save
              </>
            )}
          </p>
        </div>
      </div>

      <div
        className="bag-breakdown-chart-wrap"
        style={{ height: `${chartHeight}px` }}
        role="img"
        aria-label={`Subtotal breakdown chart comparing total payable of ${formatPrice(breakdown.finalTotal)} against total savings of ${formatPrice(breakdown.totalSavings)}.`}
      >
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart
            data={breakdown.rows}
            layout="vertical"
            margin={{ top: 4, right: 14, left: 2, bottom: 2 }}
            barCategoryGap="24%"
          >
            <CartesianGrid
              horizontal={false}
              strokeDasharray="3 3"
              stroke="var(--border)"
            />
            <XAxis
              type="number"
              domain={[0, breakdown.maxDomain]}
              axisLine={false}
              tickLine={false}
              tickCount={4}
              tickFormatter={(value: number) =>
                value === 0 ? '0' : formatPrice(value)
              }
              tick={{
                fill: 'var(--text-secondary)',
                fontSize: 10.5,
              }}
            />
            <YAxis
              type="category"
              dataKey="label"
              axisLine={false}
              tickLine={false}
              width={78}
              tick={{
                fill: 'var(--text-primary)',
                fontSize: 11.5,
                fontWeight: 600,
              }}
            />
            <Tooltip
              cursor={{
                fill: 'var(--surface-elevated)',
                opacity: 0.55,
              }}
              content={<BreakdownTooltip formatPrice={formatPrice} />}
            />
            <Bar
              dataKey="amount"
              radius={[0, 6, 6, 0]}
              barSize={16}
              isAnimationActive
              animationDuration={380}
            >
              {breakdown.rows.map((entry) => (
                <Cell key={entry.id} fill={entry.color} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      <div className="bag-breakdown-metrics tabular-nums">
        <div className="bag-breakdown-metric">
          <span>Retail Value</span>
          <strong>{formatPrice(breakdown.grossRetailValue)}</strong>
        </div>
        <div className="bag-breakdown-metric">
          <span>Total Savings</span>
          <strong
            className={
              breakdown.totalSavings > 0 ? 'is-savings-positive' : undefined
            }
          >
            {breakdown.totalSavings > 0
              ? `-${formatPrice(breakdown.totalSavings)}`
              : formatPrice(0)}
          </strong>
        </div>
        <div className="bag-breakdown-metric">
          <span>You Pay</span>
          <strong>{formatPrice(breakdown.finalTotal)}</strong>
        </div>
      </div>
    </section>
  );
}
