import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, MapPin, Share2 } from 'lucide-react';
import {
  buildWeeklyHydrationRoute,
  shareHydrationRouteMapWithWebShare,
  type HydrationRouteWaypoint,
} from '../utils/hydrationRouteMapShare';
import { triggerMicroHapticTick } from '../utils/hapticFeedback';

interface HydrationMapProps {
  memberName: string;
  dailyTotals: Record<string, number>;
  todayKey: string;
  todayConsumedMl: number;
  dailyGoalMl: number;
  streakDays: number;
}

const SVG_W = 400;
const SVG_H = 186;

function buildSmoothSvgPath(points: Array<{ x: number; y: number }>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;
  let d = `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const curr = points[i];
    const next = points[i + 1];
    const cpX = ((curr.x + next.x) / 2).toFixed(1);
    d += ` C ${cpX} ${curr.y.toFixed(1)}, ${cpX} ${next.y.toFixed(1)}, ${next.x.toFixed(1)} ${next.y.toFixed(1)}`;
  }
  return d;
}

export function HydrationMap({
  memberName,
  dailyTotals,
  todayKey,
  todayConsumedMl,
  dailyGoalMl,
  streakDays,
}: HydrationMapProps) {
  const uid = useId().replace(/:/g, '');
  const [selectedIndex, setSelectedIndex] = useState<number>(6);
  const [sharing, setSharing] = useState<boolean>(false);
  const [shareStatus, setShareStatus] = useState<string | null>(null);
  const statusTimerRef = useRef<number | null>(null);

  const safeGoal = Math.max(500, dailyGoalMl || 2500);

  const routeData = useMemo(
    () =>
      buildWeeklyHydrationRoute(
        dailyTotals,
        todayKey,
        todayConsumedMl,
        safeGoal
      ),
    [dailyTotals, todayKey, todayConsumedMl, safeGoal]
  );

  useEffect(() => {
    return () => {
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  const showStatus = (msg: string) => {
    setShareStatus(msg);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setShareStatus(null);
      statusTimerRef.current = null;
    }, 3600);
  };

  const handleShareMap = async () => {
    if (sharing) return;
    triggerMicroHapticTick();
    setSharing(true);
    try {
      const result = await shareHydrationRouteMapWithWebShare({
        memberName,
        dailyGoalMl: safeGoal,
        streakDays,
        todayKey,
        routeData,
      });
      if (result.status !== 'aborted') {
        showStatus(result.message);
      }
    } finally {
      setSharing(false);
    }
  };

  const svgPoints = useMemo(
    () =>
      routeData.waypoints.map((wp) => ({
        wp,
        x: wp.nx * SVG_W,
        y: wp.ny * SVG_H,
      })),
    [routeData]
  );

  const routePathD = useMemo(
    () => buildSmoothSvgPath(svgPoints.map(({ x, y }) => ({ x, y }))),
    [svgPoints]
  );

  const areaPathD = useMemo(() => {
    if (svgPoints.length < 2) return '';
    const first = svgPoints[0];
    const last = svgPoints[svgPoints.length - 1];
    return `${routePathD} L ${last.x.toFixed(1)} ${SVG_H} L ${first.x.toFixed(1)} ${SVG_H} Z`;
  }, [routePathD, svgPoints]);

  const goalNorm = Math.min(1.12, safeGoal / Math.max(500, routeData.peakMl));
  const goalLineY = SVG_H * Math.max(0.18, Math.min(0.8, 0.76 - goalNorm * 0.5));

  const activeWaypoint: HydrationRouteWaypoint =
    routeData.waypoints[selectedIndex] ??
    routeData.waypoints[routeData.waypoints.length - 1];

  return (
    <section
      className="profile-card hydration-map-card"
      data-testid="hydration-map"
      aria-label="Weekly Hydration Route Map"
    >
      <div className="profile-card-head hydration-map-head">
        <div>
          <div className="hydration-map-title-row">
            <MapPin size={15} className="hydration-map-pin" aria-hidden="true" />
            <h3>Hydration Map</h3>
          </div>
          <p className="profile-muted tabular-nums">
            Weekly route · {routeData.dateRangeLabel}
          </p>
        </div>

        <button
          type="button"
          className="btn-card-primary hydration-map-share-btn"
          data-testid="share-hydration-map-btn"
          disabled={sharing}
          onClick={() => void handleShareMap()}
        >
          <Share2 size={13} aria-hidden="true" />
          {sharing ? 'Preparing...' : 'Share Map'}
        </button>
      </div>

      {/* Interactive Topographic 7-Day Route Canvas */}
      <div className="hydration-map-stage">
        <svg
          className="hydration-map-svg"
          viewBox={`0 0 ${SVG_W} ${SVG_H}`}
          role="img"
          aria-label={`Weekly hydration route map plotting ${(routeData.weeklyTotalMl / 1000).toFixed(1)} liters across 7 daily checkpoints`}
        >
          <defs>
            <linearGradient
              id={`hmap-route-${uid}`}
              x1="0%"
              y1="0%"
              x2="100%"
              y2="0%"
            >
              <stop offset="0%" stopColor="#38bdf8" />
              <stop offset="60%" stopColor="#60a5fa" />
              <stop offset="100%" stopColor="#34d399" />
            </linearGradient>
            <linearGradient
              id={`hmap-area-${uid}`}
              x1="0%"
              y1="0%"
              x2="0%"
              y2="100%"
            >
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.26" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Subtle Cartographic Contour Lines */}
          <path
            d={`M -10 38 C 110 14, 270 64, ${SVG_W + 10} 32`}
            className="hydration-map-contour"
            fill="none"
          />
          <path
            d={`M -10 92 C 125 68, 255 118, ${SVG_W + 10} 84`}
            className="hydration-map-contour"
            fill="none"
          />
          <path
            d={`M -10 146 C 115 126, 275 166, ${SVG_W + 10} 138`}
            className="hydration-map-contour"
            fill="none"
          />

          {/* Daily Target Elevation Reference Line */}
          <line
            x1="14"
            y1={goalLineY}
            x2={SVG_W - 14}
            y2={goalLineY}
            className="hydration-map-goal-line"
          />

          {/* Elevation Shimmer & Continuous Route Polyline */}
          {areaPathD && (
            <path d={areaPathD} fill={`url(#hmap-area-${uid})`} />
          )}
          {routePathD && (
            <>
              <path
                d={routePathD}
                fill="none"
                stroke="#38bdf8"
                strokeOpacity="0.24"
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <path
                d={routePathD}
                fill="none"
                stroke={`url(#hmap-route-${uid})`}
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </>
          )}

          {/* Interactive 7-Day Checkpoints */}
          {svgPoints.map(({ wp, x, y }) => {
            const isSelected = wp.index === activeWaypoint.index;
            const toneClass = wp.metGoal
              ? 'is-goal'
              : wp.metStreak
                ? 'is-active'
                : 'is-low';
            return (
              <g
                key={wp.dateKey}
                className={`hydration-map-node ${toneClass}${isSelected ? ' is-selected' : ''}`}
                transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}
                onClick={() => setSelectedIndex(wp.index)}
                onMouseEnter={() => setSelectedIndex(wp.index)}
                role="button"
                tabIndex={0}
                aria-label={`${wp.fullDate}: ${wp.ml.toLocaleString()} ml (${wp.goalPct}% of goal)`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedIndex(wp.index);
                  }
                }}
              >
                {(wp.isToday || isSelected) && (
                  <circle r="12" className="hydration-map-node-halo" />
                )}
                <circle
                  r={wp.isToday ? 6.5 : 5.2}
                  className="hydration-map-node-dot"
                />
                <text
                  y={y > SVG_H - 36 ? -12 : 19}
                  textAnchor="middle"
                  className="hydration-map-node-label"
                >
                  {wp.dayLabel}
                </text>
              </g>
            );
          })}
        </svg>

        {/* Active Checkpoint Readout */}
        <div className="hydration-map-checkpoint tabular-nums">
          <div className="hydration-map-checkpoint-main">
            <strong>{activeWaypoint.checkpointName}</strong>
            <span aria-hidden="true">·</span>
            <span>
              {activeWaypoint.isToday
                ? `Today (${activeWaypoint.fullDate})`
                : activeWaypoint.fullDate}
            </span>
          </div>
          <div className="hydration-map-checkpoint-val">
            <strong>{activeWaypoint.ml.toLocaleString()} ml</strong>
            <span>({activeWaypoint.goalPct}%)</span>
          </div>
        </div>
      </div>

      {/* Compact Route Summary Footer */}
      <div className="hydration-map-stats tabular-nums">
        <span>{(routeData.weeklyTotalMl / 1000).toFixed(1)} L total</span>
        <span aria-hidden="true">·</span>
        <span>{routeData.dailyAvgMl.toLocaleString()} ml avg/day</span>
        <span aria-hidden="true">·</span>
        <span>{routeData.daysMetGoal}/7 goals met</span>
      </div>

      {shareStatus && (
        <div
          className="hydration-map-status"
          role="status"
          aria-live="polite"
        >
          <Check size={13} aria-hidden="true" />
          <span>{shareStatus}</span>
        </div>
      )}
    </section>
  );
}
