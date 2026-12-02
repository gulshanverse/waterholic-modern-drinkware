import {
  ACTIVE_STREAK_DAY_THRESHOLD_ML,
  getDateKeyOffset,
} from './hydrationMilestones';

export interface HydrationRouteWaypoint {
  index: number;
  dateKey: string;
  dayLabel: string;
  fullDate: string;
  checkpointName: string;
  ml: number;
  goalPct: number;
  metGoal: boolean;
  metStreak: boolean;
  isToday: boolean;
  /** Normalized route coordinates (0..1) */
  nx: number;
  ny: number;
}

export interface HydrationRouteMapData {
  waypoints: HydrationRouteWaypoint[];
  weeklyTotalMl: number;
  dailyAvgMl: number;
  daysMetGoal: number;
  peakMl: number;
  dateRangeLabel: string;
  bottlesSavedWeek: number;
}

export interface HydrationRouteShareOptions {
  memberName: string;
  dailyGoalMl: number;
  streakDays: number;
  todayKey: string;
  routeData: HydrationRouteMapData;
}

export type HydrationMapShareResult =
  | { status: 'shared-file'; message: string }
  | { status: 'shared-text'; message: string }
  | { status: 'downloaded'; message: string }
  | { status: 'aborted' }
  | { status: 'error'; message: string };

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

const CHECKPOINT_NAMES = [
  'Springhead',
  'Creek Bend',
  'Ridge Pass',
  'Glacier Basin',
  'Alpine Overlook',
  'High Camp',
  'Today Summit',
];

function formatWaypointDate(dateKey: string, isToday: boolean) {
  const parsed = new Date(`${dateKey}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return {
      dayLabel: isToday ? 'Today' : dateKey.slice(5),
      fullDate: dateKey,
      shortDate: dateKey.slice(5),
    };
  }
  const weekday = SHORT_WEEKDAYS[parsed.getUTCDay()];
  const month = SHORT_MONTHS[parsed.getUTCMonth()];
  const dayNum = parsed.getUTCDate();
  return {
    dayLabel: isToday ? 'Today' : weekday,
    fullDate: `${weekday}, ${month} ${dayNum}`,
    shortDate: `${month} ${dayNum}`,
  };
}

export function buildWeeklyHydrationRoute(
  dailyTotals: Record<string, number>,
  todayKey: string,
  todayConsumedMl: number,
  dailyGoalMl: number
): HydrationRouteMapData {
  const safeGoal = Math.max(500, dailyGoalMl || 2500);
  const base = new Date(`${todayKey}T12:00:00Z`);
  const rawPoints: Array<{
    index: number;
    dateKey: string;
    dayLabel: string;
    fullDate: string;
    shortDate: string;
    ml: number;
    goalPct: number;
    metGoal: boolean;
    metStreak: boolean;
    isToday: boolean;
  }> = [];

  for (let offset = -6; offset <= 0; offset += 1) {
    const idx = offset + 6;
    const key = getDateKeyOffset(offset, base);
    const isToday = offset === 0;
    const rawMl = isToday ? todayConsumedMl : (dailyTotals[key] ?? 0);
    const ml = Math.max(0, Math.round(Number(rawMl) || 0));
    const goalPct = Math.round((ml / safeGoal) * 100);
    const { dayLabel, fullDate, shortDate } = formatWaypointDate(key, isToday);
    rawPoints.push({
      index: idx,
      dateKey: key,
      dayLabel,
      fullDate,
      shortDate,
      ml,
      goalPct,
      metGoal: ml >= safeGoal,
      metStreak: ml >= ACTIVE_STREAK_DAY_THRESHOLD_ML,
      isToday,
    });
  }

  const peakMl = Math.max(safeGoal, ...rawPoints.map((p) => p.ml));

  // Map each day along a scenic left-to-right topographic route with gentle horizontal weave
  // and elevation directly reflecting hydration progress toward (or beyond) daily goal.
  const xStops = [0.08, 0.22, 0.36, 0.5, 0.64, 0.78, 0.92];
  const waypoints: HydrationRouteWaypoint[] = rawPoints.map((pt, i) => {
    const normalizedFill = Math.min(1.12, pt.ml / Math.max(500, peakMl));
    // Higher hydration -> higher elevation (smaller ny), clamped cleanly in [0.18, 0.80]
    const waveBias = Math.sin(i * 0.95) * 0.045;
    const ny = Math.max(
      0.18,
      Math.min(0.8, 0.76 - normalizedFill * 0.5 + waveBias)
    );
    return {
      index: pt.index,
      dateKey: pt.dateKey,
      dayLabel: pt.dayLabel,
      fullDate: pt.fullDate,
      checkpointName: CHECKPOINT_NAMES[i] ?? `Day ${i + 1}`,
      ml: pt.ml,
      goalPct: pt.goalPct,
      metGoal: pt.metGoal,
      metStreak: pt.metStreak,
      isToday: pt.isToday,
      nx: xStops[i],
      ny,
    };
  });

  const weeklyTotalMl = waypoints.reduce((sum, wp) => sum + wp.ml, 0);
  const dailyAvgMl = Math.round(weeklyTotalMl / 7);
  const daysMetGoal = waypoints.filter((wp) => wp.metGoal).length;
  const dateRangeLabel =
    rawPoints.length >= 2
      ? `${rawPoints[0].shortDate} – ${rawPoints[rawPoints.length - 1].shortDate}`
      : todayKey;

  return {
    waypoints,
    weeklyTotalMl,
    dailyAvgMl,
    daysMetGoal,
    peakMl,
    dateRangeLabel,
    bottlesSavedWeek: Math.max(1, Math.round(weeklyTotalMl / 500)),
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function renderHydrationRouteMapToCanvas(
  canvas: HTMLCanvasElement,
  options: HydrationRouteShareOptions
): void {
  const W = 1200;
  const H = 840;
  canvas.width = W;
  canvas.height = H;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const { memberName, dailyGoalMl, streakDays, routeData } = options;
  const safeGoal = Math.max(500, dailyGoalMl);

  // 1. Deep Alpine Cartographic Background
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#071526');
  bgGrad.addColorStop(0.55, '#0b2239');
  bgGrad.addColorStop(1, '#081b2e');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Soft glacial glow accents
  const glowA = ctx.createRadialGradient(260, 180, 20, 260, 180, 420);
  glowA.addColorStop(0, 'rgba(56, 189, 248, 0.2)');
  glowA.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glowA;
  ctx.fillRect(0, 0, W, H);

  const glowB = ctx.createRadialGradient(960, 620, 20, 960, 620, 400);
  glowB.addColorStop(0, 'rgba(16, 185, 129, 0.16)');
  glowB.addColorStop(1, 'rgba(16, 185, 129, 0)');
  ctx.fillStyle = glowB;
  ctx.fillRect(0, 0, W, H);

  // 2. Outer editorial frame
  drawRoundedRect(ctx, 28, 28, W - 56, H - 56, 28);
  ctx.strokeStyle = 'rgba(148, 196, 232, 0.18)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 3. Header row
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 15px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText('WATERHOLIC · WEEKLY HYDRATION ROUTE MAP', 68, 86);

  ctx.fillStyle = '#f0f9ff';
  ctx.font = '700 38px Inter, system-ui, -apple-system, sans-serif';
  const cleanName = memberName.trim() || 'Waterholic Member';
  ctx.fillText(`${cleanName}'s 7-Day Hydration Route`, 68, 134);

  ctx.fillStyle = '#94b8d4';
  ctx.font = '500 18px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `${routeData.dateRangeLabel}  ·  Daily Goal: ${safeGoal.toLocaleString()} ml`,
    68,
    166
  );

  // Top-right weekly total readout
  ctx.textAlign = 'right';
  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 40px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(`${(routeData.weeklyTotalMl / 1000).toFixed(1)} L`, W - 68, 132);

  ctx.fillStyle = '#34d399';
  ctx.font = '600 16px Inter, system-ui, -apple-system, sans-serif';
  ctx.fillText(
    `${routeData.daysMetGoal}/7 Daily Goals Hit`,
    W - 68,
    162
  );
  ctx.textAlign = 'left';

  // 4. Map Viewport Canvas
  const mapX = 68;
  const mapY = 198;
  const mapW = W - 136;
  const mapH = 446;

  ctx.save();
  drawRoundedRect(ctx, mapX, mapY, mapW, mapH, 22);
  ctx.fillStyle = 'rgba(6, 17, 30, 0.72)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(125, 211, 252, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.clip();

  // Coordinate gridlines
  ctx.strokeStyle = 'rgba(148, 196, 232, 0.08)';
  ctx.lineWidth = 1;
  for (let gx = mapX + 80; gx < mapX + mapW; gx += 110) {
    ctx.beginPath();
    ctx.moveTo(gx, mapY);
    ctx.lineTo(gx, mapY + mapH);
    ctx.stroke();
  }
  for (let gy = mapY + 64; gy < mapY + mapH; gy += 76) {
    ctx.beginPath();
    ctx.moveTo(mapX, gy);
    ctx.lineTo(mapX + mapW, gy);
    ctx.stroke();
  }

  // Topographic elevation contours
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.1)';
  ctx.lineWidth = 1.25;
  for (let c = 0; c < 5; c += 1) {
    ctx.beginPath();
    const baseY = mapY + 70 + c * 82;
    ctx.moveTo(mapX - 20, baseY);
    ctx.bezierCurveTo(
      mapX + mapW * 0.28,
      baseY - 46 + c * 8,
      mapX + mapW * 0.68,
      baseY + 52 - c * 6,
      mapX + mapW + 20,
      baseY - 18
    );
    ctx.stroke();
  }

  // Daily goal elevation reference line
  const goalNorm = Math.min(1.12, safeGoal / Math.max(500, routeData.peakMl));
  const goalLineY = mapY + mapH * Math.max(0.18, Math.min(0.8, 0.76 - goalNorm * 0.5));
  ctx.save();
  ctx.setLineDash([7, 7]);
  ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(mapX + 24, goalLineY);
  ctx.lineTo(mapX + mapW - 24, goalLineY);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = 'rgba(52, 211, 153, 0.85)';
  ctx.font = '600 13px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillText(
    `DAILY TARGET · ${safeGoal.toLocaleString()} ML`,
    mapX + 28,
    goalLineY - 9
  );

  // Compute screen coordinates for each waypoint
  const coords = routeData.waypoints.map((wp) => ({
    wp,
    x: mapX + wp.nx * mapW,
    y: mapY + wp.ny * mapH,
  }));

  // Draw smooth route path (area shimmer + glowing trail + core line)
  if (coords.length > 1) {
    const buildPath = () => {
      ctx.beginPath();
      ctx.moveTo(coords[0].x, coords[0].y);
      for (let i = 0; i < coords.length - 1; i += 1) {
        const curr = coords[i];
        const next = coords[i + 1];
        const cpX = (curr.x + next.x) / 2;
        ctx.bezierCurveTo(cpX, curr.y, cpX, next.y, next.x, next.y);
      }
    };

    // Subtle elevation fill beneath route
    buildPath();
    ctx.lineTo(coords[coords.length - 1].x, mapY + mapH);
    ctx.lineTo(coords[0].x, mapY + mapH);
    ctx.closePath();
    const fillGrad = ctx.createLinearGradient(0, mapY + 60, 0, mapY + mapH);
    fillGrad.addColorStop(0, 'rgba(56, 189, 248, 0.22)');
    fillGrad.addColorStop(1, 'rgba(56, 189, 248, 0.01)');
    ctx.fillStyle = fillGrad;
    ctx.fill();

    // Outer glow stroke
    buildPath();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.34)';
    ctx.lineWidth = 12;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Primary route gradient stroke
    const lineGrad = ctx.createLinearGradient(
      coords[0].x,
      0,
      coords[coords.length - 1].x,
      0
    );
    lineGrad.addColorStop(0, '#38bdf8');
    lineGrad.addColorStop(0.6, '#60a5fa');
    lineGrad.addColorStop(1, '#34d399');
    buildPath();
    ctx.strokeStyle = lineGrad;
    ctx.lineWidth = 5;
    ctx.stroke();
  }

  // Draw daily waypoint nodes & labels
  coords.forEach(({ wp, x, y }) => {
    const nodeColor = wp.metGoal
      ? '#34d399'
      : wp.metStreak
        ? '#38bdf8'
        : '#64748b';
    const nodeRadius = wp.isToday ? 14 : wp.metGoal ? 11 : 9;

    // Beacon halo for Today or goal-met waypoints
    if (wp.isToday || wp.metGoal) {
      ctx.beginPath();
      ctx.arc(x, y, nodeRadius + 10, 0, Math.PI * 2);
      ctx.fillStyle = wp.metGoal
        ? 'rgba(52, 211, 153, 0.22)'
        : 'rgba(56, 189, 248, 0.24)';
      ctx.fill();
    }

    // Main node circle
    ctx.beginPath();
    ctx.arc(x, y, nodeRadius, 0, Math.PI * 2);
    ctx.fillStyle = '#071526';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = nodeColor;
    ctx.stroke();

    // Inner dot
    ctx.beginPath();
    ctx.arc(x, y, Math.max(3.5, nodeRadius - 6), 0, Math.PI * 2);
    ctx.fillStyle = nodeColor;
    ctx.fill();

    // Volume callout above node
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 15px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`${wp.ml.toLocaleString()} ml`, x, y - nodeRadius - 14);

    // Day label below node
    ctx.fillStyle = wp.isToday ? '#38bdf8' : '#cbd5e1';
    ctx.font = wp.isToday
      ? '700 15px Inter, system-ui, -apple-system, sans-serif'
      : '600 14px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText(wp.dayLabel, x, y + nodeRadius + 24);

    ctx.fillStyle = '#7ea2bf';
    ctx.font = '500 12px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText(wp.checkpointName, x, y + nodeRadius + 42);
  });

  ctx.textAlign = 'left';
  ctx.restore();

  // 5. Footer Metrics Strip
  const footerY = 676;
  const metrics = [
    {
      label: 'DAILY AVERAGE',
      value: `${routeData.dailyAvgMl.toLocaleString()} ml`,
    },
    {
      label: 'ACTIVE STREAK',
      value: `${streakDays} ${streakDays === 1 ? 'Day' : 'Days'}`,
    },
    {
      label: 'PEAK DAY',
      value: `${routeData.peakMl.toLocaleString()} ml`,
    },
    {
      label: 'BOTTLES SAVED',
      value: `${routeData.bottlesSavedWeek} Plastic`,
    },
  ];

  const colW = (W - 136) / metrics.length;
  metrics.forEach((metric, idx) => {
    const mx = 68 + idx * colW;
    drawRoundedRect(ctx, mx, footerY, colW - 16, 102, 16);
    ctx.fillStyle = 'rgba(15, 39, 63, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 196, 232, 0.16)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#89acc8';
    ctx.font = '600 12.5px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillText(metric.label, mx + 20, footerY + 36);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 26px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(metric.value, mx + 20, footerY + 76);
  });
}

function generateHydrationRouteMapBlob(
  options: HydrationRouteShareOptions
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const canvas = document.createElement('canvas');
    renderHydrationRouteMapToCanvas(canvas, options);
    if (canvas.toBlob) {
      canvas.toBlob((blob) => resolve(blob), 'image/png', 1.0);
    } else {
      resolve(null);
    }
  });
}

function triggerPngDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function shareHydrationRouteMapWithWebShare(
  options: HydrationRouteShareOptions
): Promise<HydrationMapShareResult> {
  const { memberName, routeData, streakDays, todayKey } = options;
  const fileName = `waterholic-hydration-route-${todayKey}.png`;
  const title = `${memberName.trim() || 'My'} Weekly Hydration Route Map · Waterholic`;
  const text = `Logged ${(routeData.weeklyTotalMl / 1000).toFixed(1)} L over the past 7 days (${routeData.dailyAvgMl.toLocaleString()} ml/day avg, ${routeData.daysMetGoal}/7 goals hit, ${streakDays}-day streak) on Waterholic.`;
  const shareUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://waterholic.app';

  const blob = await generateHydrationRouteMapBlob(options);

  try {
    if (
      blob &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      const file = new File([blob], fileName, { type: 'image/png' });

      if (
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          title,
          text,
          files: [file],
        });
        return {
          status: 'shared-file',
          message: 'Shared your weekly hydration route map image.',
        };
      }

      // Browser supports navigator.share but not image files: share text/link + save image locally
      await navigator.share({
        title,
        text,
        url: shareUrl,
      });
      triggerPngDownload(blob, fileName);
      return {
        status: 'shared-text',
        message: 'Shared route summary & saved your route map PNG.',
      };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { status: 'aborted' };
    }
  }

  if (blob) {
    triggerPngDownload(blob, fileName);
    return {
      status: 'downloaded',
      message: 'Web Share unavailable here — saved your route map PNG.',
    };
  }

  return {
    status: 'error',
    message: 'Could not generate route map image right now.',
  };
}
