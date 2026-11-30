import { useId, useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Droplets } from 'lucide-react';
import type { HydrationLog } from '../types/profile';
import { getDateKeyOffset } from '../utils/hydrationMilestones';

interface FastFlowEfficiencyChartProps {
  hydration: HydrationLog;
  hydrationHistory: Record<string, number>;
  dailyGoalMl: number;
  vesselCapacityLabel: string;
}

interface FlowDayPoint {
  dateKey: string;
  dayLabel: string;
  fullDate: string;
  ml: number;
  flowMlPerHr: number;
  efficiencyPct: number;
  isToday: boolean;
}

const SHORT_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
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

const ACTIVE_HYDRATION_HOURS = 16;

function parseCapacityToMl(label: string): number {
  const cleaned = label.trim().toLowerCase();
  const literMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*l\b/);
  if (literMatch) {
    const val = parseFloat(literMatch[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 1000);
  }
  const mlMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*ml\b/);
  if (mlMatch) {
    const val = parseFloat(mlMatch[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val);
  }
  const ozMatch = cleaned.match(/(\d+(?:\.\d+)?)\s*oz\b/);
  if (ozMatch) {
    const val = parseFloat(ozMatch[1]);
    if (Number.isFinite(val) && val > 0) return Math.round(val * 29.5735);
  }
  return 950;
}

function formatDayMeta(dateKey: string, isToday: boolean) {
  const parsed = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return { dayLabel: isToday ? 'Today' : dateKey.slice(5), fullDate: dateKey };
  }
  const weekday = SHORT_WEEKDAYS[parsed.getUTCDay()];
  const month = SHORT_MONTHS[parsed.getUTCMonth()];
  const dayNum = parsed.getUTCDate();
  return {
    dayLabel: isToday ? 'Today' : weekday,
    fullDate: `${weekday}, ${month} ${dayNum}`,
  };
}

interface FlowTooltipProps {
  active?: boolean;
  payload?: Array<{ payload: FlowDayPoint }>;
}

function FlowRateTooltip({ active, payload }: FlowTooltipProps) {
  if (!active || !payload || payload.length === 0) return null;
  const pt = payload[0]?.payload;
  if (!pt) return null;

  return (
    <div className="fastflow-chart-tooltip">
      <div className="fastflow-tooltip-date">
        {pt.isToday ? `Today · ${pt.fullDate}` : pt.fullDate}
      </div>
      <div className="fastflow-tooltip-val tabular-nums">
        {pt.flowMlPerHr} ml/hr
      </div>
      <div className="fastflow-tooltip-sub tabular-nums">
        {pt.ml.toLocaleString()} ml logged · {pt.efficiencyPct}% pace
      </div>
    </div>
  );
}

export function FastFlowEfficiencyChart({
  hydration,
  hydrationHistory,
  dailyGoalMl,
  vesselCapacityLabel,
}: FastFlowEfficiencyChartProps) {
  const gradientId = useId().replace(/:/g, '');
  const safeGoalMl = Math.max(500, dailyGoalMl || 2500);
  const goalFlowMlPerHr = Math.round(safeGoalMl / ACTIVE_HYDRATION_HOURS);
  const capacityMl = useMemo(
    () => parseCapacityToMl(vesselCapacityLabel),
    [vesselCapacityLabel]
  );

  const summary = useMemo(() => {
    const todayKey =
      hydration.dateKey || new Date().toISOString().slice(0, 10);
    const base = new Date(`${todayKey}T12:00:00Z`);
    const points: FlowDayPoint[] = [];

    for (let offset = -6; offset <= 0; offset += 1) {
      const key = getDateKeyOffset(offset, base);
      const isToday = offset === 0;
      const rawMl = isToday
        ? hydration.consumedMl
        : (hydrationHistory[key] ?? 0);
      const ml = Math.max(0, Math.round(Number(rawMl) || 0));
      const flowMlPerHr = Math.round(ml / ACTIVE_HYDRATION_HOURS);
      const efficiencyPct = Math.round(
        (flowMlPerHr / Math.max(1, goalFlowMlPerHr)) * 100
      );
      const { dayLabel, fullDate } = formatDayMeta(key, isToday);
      points.push({
        dateKey: key,
        dayLabel,
        fullDate,
        ml,
        flowMlPerHr,
        efficiencyPct,
        isToday,
      });
    }

    const totalWeeklyMl = points.reduce((sum, p) => sum + p.ml, 0);
    const dailyAvgMl = Math.round(totalWeeklyMl / 7);
    const avgFlowMlPerHr = Math.round(dailyAvgMl / ACTIVE_HYDRATION_HOURS);
    const efficiencyPct = Math.round(
      (avgFlowMlPerHr / Math.max(1, goalFlowMlPerHr)) * 100
    );
    const refillsPerDay =
      capacityMl > 0 ? Math.max(0, dailyAvgMl / capacityMl) : 0;
    const peakFlow = Math.max(
      goalFlowMlPerHr,
      ...points.map((p) => p.flowMlPerHr)
    );
    const yMax = Math.max(100, Math.ceil((peakFlow * 1.18) / 50) * 50);

    return {
      points,
      dailyAvgMl,
      avgFlowMlPerHr,
      efficiencyPct,
      refillsPerDay,
      yMax,
      todayEntryCount: hydration.entries.length,
    };
  }, [
    hydration.dateKey,
    hydration.consumedMl,
    hydration.entries.length,
    hydrationHistory,
    goalFlowMlPerHr,
    capacityMl,
  ]);

  return (
    <section
      className="fastflow-efficiency-card"
      aria-label="Fast-Flow weekly hydration efficiency"
    >
      <div className="fastflow-efficiency-head">
        <div className="fastflow-efficiency-title-group">
          <span className="fastflow-efficiency-kicker">
            <Droplets size={13} aria-hidden="true" />
            Fast-Flow Hydration Efficiency
          </span>
          <p className="fastflow-efficiency-sub tabular-nums">
            7-day average flow rate · Target {goalFlowMlPerHr} ml/hr
          </p>
        </div>
        <div className="fastflow-efficiency-figure tabular-nums">
          <strong>{summary.avgFlowMlPerHr} ml/hr</strong>
          <span>{summary.efficiencyPct}% efficiency</span>
        </div>
      </div>

      <div
        className="fastflow-chart-shell"
        role="img"
        aria-label={`Weekly hydration flow rate chart averaging ${summary.avgFlowMlPerHr} milliliters per hour (${summary.efficiencyPct}% of your ${goalFlowMlPerHr} ml/hr target pace).`}
      >
        <ResponsiveContainer width="100%" height={132} minWidth={0}>
          <AreaChart
            data={summary.points}
            margin={{ top: 8, right: 6, left: -18, bottom: 0 }}
          >
            <defs>
              <linearGradient
                id={`fastflow-fill-${gradientId}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.34} />
                <stop offset="100%" stopColor="var(--accent)" stopOpacity={0.02} />
              </linearGradient>
            </defs>

            <CartesianGrid
              vertical={false}
              strokeDasharray="3 3"
              stroke="var(--border)"
            />

            <XAxis
              dataKey="dayLabel"
              axisLine={false}
              tickLine={false}
              tick={{
                fill: 'var(--text-secondary)',
                fontSize: 10.5,
                fontWeight: 500,
              }}
              dy={4}
            />

            <YAxis
              domain={[0, summary.yMax]}
              axisLine={false}
              tickLine={false}
              width={42}
              tickCount={3}
              tickFormatter={(val: number) => (val === 0 ? '0' : `${val}`)}
              tick={{
                fill: 'var(--text-secondary)',
                fontSize: 10,
              }}
            />

            <Tooltip
              cursor={{
                stroke: 'var(--accent)',
                strokeWidth: 1,
                strokeDasharray: '3 3',
              }}
              content={<FlowRateTooltip />}
            />

            <ReferenceLine
              y={goalFlowMlPerHr}
              stroke="var(--accent)"
              strokeDasharray="4 4"
              strokeOpacity={0.65}
            />

            <Area
              type="monotone"
              dataKey="flowMlPerHr"
              name="Flow Rate (ml/hr)"
              stroke="var(--accent)"
              strokeWidth={2}
              fill={`url(#fastflow-fill-${gradientId})`}
              dot={{ r: 2.5, fill: 'var(--accent)', strokeWidth: 0 }}
              activeDot={{ r: 4.5, fill: 'var(--accent)', stroke: '#ffffff', strokeWidth: 1.5 }}
              isAnimationActive
              animationDuration={400}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>

      <div className="fastflow-efficiency-metrics tabular-nums">
        <div className="fastflow-metric">
          <span>Weekly Avg</span>
          <strong>{(summary.dailyAvgMl / 1000).toFixed(2)} L/day</strong>
        </div>
        <div className="fastflow-metric">
          <span>Refills ({vesselCapacityLabel})</span>
          <strong>~{summary.refillsPerDay.toFixed(1)}× / day</strong>
        </div>
        <div className="fastflow-metric">
          <span>Today&apos;s Logs</span>
          <strong>
            {summary.todayEntryCount}{' '}
            {summary.todayEntryCount === 1 ? 'entry' : 'entries'}
          </strong>
        </div>
      </div>
    </section>
  );
}
