import type { HydrationMilestoneStats, UserProfile } from '../types/profile';
import {
  evaluateMilestones,
  type EvaluatedMilestone,
  type MilestoneBadgeId,
} from './hydrationMilestones';

export type AchievementAspect = 'square' | 'portrait';
export type AchievementPaletteId = 'glacial' | 'ocean' | 'rose';

export interface AchievementPaletteTokens {
  id: AchievementPaletteId;
  name: string;
  swatch: string;
  bgStart: string;
  bgEnd: string;
  radialGlow: string;
  cardBg: string;
  cardBorder: string;
  textPrimary: string;
  textSecondary: string;
  accent: string;
  accentSoft: string;
  ringTrack: string;
  waveStroke: string;
  isDark: boolean;
}

export const ACHIEVEMENT_CARD_PALETTES: Record<
  AchievementPaletteId,
  AchievementPaletteTokens
> = {
  glacial: {
    id: 'glacial',
    name: 'Glacial Ice',
    swatch: '#0284c7',
    bgStart: '#f5fafd',
    bgEnd: '#d9eefb',
    radialGlow: 'rgba(2, 132, 199, 0.14)',
    cardBg: 'rgba(255, 255, 255, 0.88)',
    cardBorder: 'rgba(10, 34, 57, 0.12)',
    textPrimary: '#0a2239',
    textSecondary: '#44627d',
    accent: '#0284c7',
    accentSoft: 'rgba(2, 132, 199, 0.12)',
    ringTrack: 'rgba(10, 34, 57, 0.11)',
    waveStroke: 'rgba(2, 132, 199, 0.15)',
    isDark: false,
  },
  ocean: {
    id: 'ocean',
    name: 'Deep Ocean',
    swatch: '#0c2338',
    bgStart: '#06131f',
    bgEnd: '#0f2d47',
    radialGlow: 'rgba(56, 189, 248, 0.18)',
    cardBg: 'rgba(12, 31, 49, 0.84)',
    cardBorder: 'rgba(186, 224, 255, 0.16)',
    textPrimary: '#eff8ff',
    textSecondary: '#94b8d4',
    accent: '#38bdf8',
    accentSoft: 'rgba(56, 189, 248, 0.16)',
    ringTrack: 'rgba(186, 224, 255, 0.16)',
    waveStroke: 'rgba(56, 189, 248, 0.18)',
    isDark: true,
  },
  rose: {
    id: 'rose',
    name: 'Rose Quartz',
    swatch: '#db6b97',
    bgStart: '#fff5f8',
    bgEnd: '#f9dce8',
    radialGlow: 'rgba(219, 107, 151, 0.16)',
    cardBg: 'rgba(255, 255, 255, 0.9)',
    cardBorder: 'rgba(112, 36, 67, 0.12)',
    textPrimary: '#361322',
    textSecondary: '#73445a',
    accent: '#c94b7d',
    accentSoft: 'rgba(201, 75, 125, 0.12)',
    ringTrack: 'rgba(112, 36, 67, 0.11)',
    waveStroke: 'rgba(201, 75, 125, 0.15)',
    isDark: false,
  },
};

interface MedalCanvasPalette {
  rimStart: string;
  rimMid: string;
  rimEnd: string;
  coreStart: string;
  coreEnd: string;
  glow: string;
  accent: string;
  code: string;
}

const MEDAL_CANVAS_PALETTES: Record<MilestoneBadgeId, MedalCanvasPalette> = {
  'first-liter': {
    rimStart: '#f5cfa0',
    rimMid: '#c98849',
    rimEnd: '#7d4b20',
    coreStart: '#0e3c52',
    coreEnd: '#061f2d',
    glow: 'rgba(56, 189, 248, 0.34)',
    accent: '#7dd3fc',
    code: '1L',
  },
  'three-day-streak': {
    rimStart: '#f8fafc',
    rimMid: '#94a3b8',
    rimEnd: '#475569',
    coreStart: '#102a44',
    coreEnd: '#091727',
    glow: 'rgba(96, 165, 250, 0.34)',
    accent: '#bae6fd',
    code: '3D',
  },
  'seven-day-streak': {
    rimStart: '#fef3c7',
    rimMid: '#f59e0b',
    rimEnd: '#b45309',
    coreStart: '#3d2207',
    coreEnd: '#1c0f03',
    glow: 'rgba(251, 191, 36, 0.38)',
    accent: '#fde68a',
    code: '7D',
  },
  'ten-liters': {
    rimStart: '#dbeafe',
    rimMid: '#38bdf8',
    rimEnd: '#0369a1',
    coreStart: '#082f49',
    coreEnd: '#041628',
    glow: 'rgba(14, 165, 233, 0.38)',
    accent: '#7dd3fc',
    code: '10L',
  },
  'daily-summit': {
    rimStart: '#fce7f3',
    rimMid: '#e495a6',
    rimEnd: '#9d4d63',
    coreStart: '#391524',
    coreEnd: '#1b0911',
    glow: 'rgba(244, 114, 182, 0.36)',
    accent: '#fbcfe8',
    code: '100%',
  },
  'twenty-five-liters': {
    rimStart: '#e0e7ff',
    rimMid: '#818cf8',
    rimEnd: '#4338ca',
    coreStart: '#161442',
    coreEnd: '#090922',
    glow: 'rgba(165, 180, 252, 0.38)',
    accent: '#c7d2fe',
    code: '25L',
  },
};

export interface AchievementCardOptions {
  profile: UserProfile;
  milestoneStats: HydrationMilestoneStats;
  bottlesSaved: number;
  memberTier: string;
  aspect?: AchievementAspect;
  paletteId?: AchievementPaletteId;
  caption?: string;
}

export interface AchievementSharePayload {
  title: string;
  text: string;
  fileName: string;
  url: string;
  unlockedCount: number;
  totalCount: number;
}

export type AchievementWebShareResult =
  | { status: 'shared-file'; message: string }
  | { status: 'shared-text'; message: string }
  | { status: 'aborted' }
  | { status: 'fallback'; blob: Blob | null; payload: AchievementSharePayload };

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

function drawWaterholicDroplet(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string
) {
  const s = size / 28;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.4;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(12, 1.8);
  ctx.bezierCurveTo(12, 1.8, 3.2, 12.1, 3.2, 18.2);
  ctx.bezierCurveTo(3.2, 23.06, 7.14, 27, 12, 27);
  ctx.bezierCurveTo(16.86, 27, 20.8, 23.06, 20.8, 18.2);
  ctx.bezierCurveTo(20.8, 12.1, 12, 1.8, 12, 1.8);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(8.5, 18.8);
  ctx.quadraticCurveTo(9.4, 22.2, 12.8, 23.1);
  ctx.stroke();

  ctx.restore();
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 2
): number {
  const words = text.trim().split(/\s+/);
  if (words.length === 0 || !text.trim()) return y;

  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const rest = words.slice(i).join(' ');
        let clipped = rest;
        while (
          clipped.length > 3 &&
          ctx.measureText(`${clipped}...`).width > maxWidth
        ) {
          clipped = clipped.slice(0, -1);
        }
        lines.push(clipped === rest ? rest : `${clipped.trim()}...`);
        current = '';
        break;
      }
    }
  }
  if (current) lines.push(current);

  lines.forEach((line, idx) => {
    ctx.fillText(line, x, y + idx * lineHeight);
  });

  return y + lines.length * lineHeight;
}

function drawMedalEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  item: EvaluatedMilestone,
  pal: AchievementPaletteTokens
) {
  const mp = MEDAL_CANVAS_PALETTES[item.badge.id];

  ctx.save();
  if (item.unlocked) {
    // Soft luminous halo behind earned medal
    const halo = ctx.createRadialGradient(
      cx,
      cy,
      radius * 0.5,
      cx,
      cy,
      radius * 1.38
    );
    halo.addColorStop(0, mp.glow);
    halo.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // Sculpted metallic bezel
    const rimGrad = ctx.createLinearGradient(
      cx - radius,
      cy - radius,
      cx + radius,
      cy + radius
    );
    rimGrad.addColorStop(0, mp.rimStart);
    rimGrad.addColorStop(0.52, mp.rimMid);
    rimGrad.addColorStop(1, mp.rimEnd);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = rimGrad;
    ctx.fill();

    // Subtle crisp white highlight ring
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Engraved inner core
    const innerR = radius * 0.84;
    const coreGrad = ctx.createRadialGradient(
      cx - innerR * 0.25,
      cy - innerR * 0.3,
      innerR * 0.1,
      cx,
      cy,
      innerR
    );
    coreGrad.addColorStop(0, mp.coreStart);
    coreGrad.addColorStop(1, mp.coreEnd);
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.fillStyle = coreGrad;
    ctx.fill();

    // Fine engraved dashed bezel ring
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.91, 0, Math.PI * 2);
    ctx.setLineDash([3, 5]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);

    // Subtle glossy diagonal specular sheen clipped inside core
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.clip();
    const sheen = ctx.createLinearGradient(
      cx - innerR,
      cy - innerR,
      cx + innerR * 0.4,
      cy + innerR * 0.4
    );
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
    sheen.addColorStop(0.45, 'rgba(255, 255, 255, 0.05)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(cx - innerR, cy - innerR, innerR * 2, innerR * 1.15);
    ctx.restore();

    // Medal emblem numeral / code
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';
    const fontSize = mp.code.length >= 4 ? Math.round(radius * 0.43) : Math.round(radius * 0.56);
    ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", "IBM Plex Sans", -apple-system, sans-serif`;
    ctx.fillText(mp.code, cx, cy - 3);

    // Subtle tier micro-label inside medallion
    ctx.fillStyle = mp.accent;
    ctx.font = `700 ${Math.max(10, Math.round(radius * 0.19))}px "IBM Plex Sans", -apple-system, sans-serif`;
    ctx.fillText('EARNED', cx, cy + radius * 0.42);
  } else {
    // Locked / in-progress etched medallion with live radial progress ring
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.strokeStyle = pal.ringTrack;
    ctx.lineWidth = 5;
    ctx.stroke();

    const pct = Math.max(0, Math.min(100, item.progressPct));
    if (pct > 0) {
      const endAngle = (pct / 100) * Math.PI * 2 - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, -Math.PI / 2, endAngle);
      ctx.strokeStyle = mp.rimMid;
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.stroke();
    }

    // Inner etched dashed disc
    const innerR = radius * 0.8;
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.fillStyle = pal.isDark
      ? 'rgba(255, 255, 255, 0.04)'
      : 'rgba(10, 34, 57, 0.04)';
    ctx.fill();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = pal.textSecondary;
    const fontSize = mp.code.length >= 4 ? Math.round(radius * 0.38) : Math.round(radius * 0.48);
    ctx.font = `700 ${fontSize}px "Plus Jakarta Sans", "IBM Plex Sans", -apple-system, sans-serif`;
    ctx.fillText(mp.code, cx, cy - 6);

    ctx.fillStyle = pal.textSecondary;
    ctx.font = `600 ${Math.max(11, Math.round(radius * 0.24))}px "IBM Plex Sans", -apple-system, sans-serif`;
    ctx.fillText(`${pct}%`, cx, cy + radius * 0.36);
  }
  ctx.restore();
}

export function renderAchievementCardToCanvas(
  canvas: HTMLCanvasElement,
  options: AchievementCardOptions
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const aspect = options.aspect ?? 'square';
  const paletteId = options.paletteId ?? 'glacial';
  const pal = ACHIEVEMENT_CARD_PALETTES[paletteId];
  const isTall = aspect === 'portrait';

  const width = 1080;
  const height = isTall ? 1350 : 1080;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const pad = 72;
  const evaluated = evaluateMilestones(options.milestoneStats);
  const unlockedCount = evaluated.filter((m) => m.unlocked).length;
  const totalLiters = (options.milestoneStats.totalMlAllTime / 1000).toFixed(1);
  const safeCaption = (options.caption ?? '').trim();

  // 1. Background gradient
  const bgGrad = ctx.createLinearGradient(0, 0, width * 0.85, height);
  bgGrad.addColorStop(0, pal.bgStart);
  bgGrad.addColorStop(1, pal.bgEnd);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Ambient top-right hydro glow
  const glow = ctx.createRadialGradient(
    width * 0.82,
    height * 0.14,
    30,
    width * 0.82,
    height * 0.14,
    width * 0.62
  );
  glow.addColorStop(0, pal.radialGlow);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // 3. Subtle alpine wave contours in background
  ctx.save();
  ctx.strokeStyle = pal.waveStroke;
  ctx.lineWidth = 2;
  for (let wIdx = 0; wIdx < 4; wIdx += 1) {
    const baseY = height - 180 + wIdx * 40;
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    ctx.bezierCurveTo(
      width * 0.28,
      baseY - 46 + wIdx * 8,
      width * 0.62,
      baseY + 48 - wIdx * 6,
      width,
      baseY - 16
    );
    ctx.stroke();
  }
  ctx.restore();

  // 4. Outer editorial hairline frame
  ctx.save();
  drawRoundedRect(ctx, 30, 30, width - 60, height - 60, 28);
  ctx.strokeStyle = pal.cardBorder;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // 5. Header row: Waterholic droplet + wordmark + date stamp
  drawWaterholicDroplet(ctx, pad, pad - 4, 40, pal.accent);

  ctx.fillStyle = pal.textPrimary;
  ctx.font =
    '600 30px "Plus Jakarta Sans", "IBM Plex Sans", -apple-system, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText('WATERHOLIC', pad + 48, pad + 16);

  const todayStr = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  ctx.fillStyle = pal.textSecondary;
  ctx.font = '500 22px "IBM Plex Sans", -apple-system, sans-serif';
  ctx.textAlign = 'right';
  ctx.fillText(todayStr, width - pad, pad + 16);

  // Header divider
  ctx.beginPath();
  ctx.moveTo(pad, pad + 56);
  ctx.lineTo(width - pad, pad + 56);
  ctx.strokeStyle = pal.cardBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 6. Achievement Title Block + Unlocked Counter Badge
  const heroTop = pad + 106;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = pal.accent;
  ctx.font = '700 21px "IBM Plex Sans", -apple-system, sans-serif';
  ctx.fillText('HYDRATION ACHIEVEMENTS', pad, heroTop);

  ctx.fillStyle = pal.textPrimary;
  ctx.font =
    '700 48px "Plus Jakarta Sans", "IBM Plex Sans", -apple-system, sans-serif';
  ctx.fillText(options.profile.name, pad, heroTop + 56);

  ctx.fillStyle = pal.textSecondary;
  ctx.font = '500 23px "IBM Plex Sans", -apple-system, sans-serif';
  const subLine = options.profile.university
    ? `${options.memberTier}  ·  ${options.profile.university}`
    : `${options.memberTier}  ·  ${options.profile.preferredColor} Finish`;
  ctx.fillText(subLine, pad, heroTop + 94);

  // Right-aligned unlocked medal summary box
  const badgeBoxW = 248;
  const badgeBoxH = 92;
  const badgeBoxX = width - pad - badgeBoxW;
  const badgeBoxY = heroTop - 16;
  ctx.save();
  drawRoundedRect(ctx, badgeBoxX, badgeBoxY, badgeBoxW, badgeBoxH, 20);
  ctx.fillStyle = pal.cardBg;
  ctx.fill();
  ctx.strokeStyle = pal.cardBorder;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = pal.accent;
  ctx.font =
    '700 40px "Plus Jakarta Sans", "IBM Plex Sans", -apple-system, sans-serif';
  ctx.fillText(
    `${unlockedCount} / ${evaluated.length}`,
    badgeBoxX + badgeBoxW / 2,
    badgeBoxY + 50
  );
  ctx.fillStyle = pal.textSecondary;
  ctx.font = '600 16px "IBM Plex Sans", -apple-system, sans-serif';
  ctx.fillText('MEDALS UNLOCKED', badgeBoxX + badgeBoxW / 2, badgeBoxY + 76);

  // 7. 3-Column Milestone Telemetry Strip
  const statsTop = heroTop + (isTall ? 132 : 120);
  const statsH = isTall ? 124 : 108;
  const statGap = 20;
  const statW = (width - pad * 2 - statGap * 2) / 3;
  const telemetryItems = [
    {
      value: `${totalLiters} L`,
      label: 'TOTAL HYDRATION',
    },
    {
      value: `${options.milestoneStats.currentStreakDays}d`,
      label: `ACTIVE STREAK · BEST ${options.milestoneStats.bestStreakDays}D`,
    },
    {
      value: `${options.bottlesSaved}`,
      label: 'PLASTIC SAVED',
    },
  ];

  telemetryItems.forEach((st, idx) => {
    const sx = pad + idx * (statW + statGap);
    ctx.save();
    drawRoundedRect(ctx, sx, statsTop, statW, statsH, 18);
    ctx.fillStyle = pal.cardBg;
    ctx.fill();
    ctx.strokeStyle = pal.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = pal.textPrimary;
    ctx.font =
      '700 38px "Plus Jakarta Sans", "IBM Plex Sans", -apple-system, sans-serif';
    ctx.fillText(st.value, sx + statW / 2, statsTop + (isTall ? 60 : 54));

    ctx.fillStyle = pal.textSecondary;
    ctx.font = '600 15px "IBM Plex Sans", -apple-system, sans-serif';
    ctx.fillText(st.label, sx + statW / 2, statsTop + (isTall ? 94 : 84));
  });

  // 8. 3x2 Visual Metallic Medal Showcase Grid
  const gridTop = statsTop + statsH + (isTall ? 32 : 24);
  const cols = 3;
  const rows = 2;
  const tileGapX = 20;
  const tileGapY = isTall ? 24 : 18;
  const tileW = (width - pad * 2 - tileGapX * (cols - 1)) / cols;
  const tileH = isTall
    ? safeCaption
      ? 282
      : 314
    : safeCaption
      ? 206
      : 224;

  evaluated.forEach((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const tx = pad + col * (tileW + tileGapX);
    const ty = gridTop + row * (tileH + tileGapY);

    ctx.save();
    drawRoundedRect(ctx, tx, ty, tileW, tileH, 22);
    ctx.fillStyle = pal.cardBg;
    ctx.fill();
    ctx.strokeStyle = item.unlocked
      ? pal.accent
      : pal.cardBorder;
    ctx.globalAlpha = item.unlocked ? 0.42 : 1;
    ctx.lineWidth = item.unlocked ? 2 : 1.5;
    ctx.stroke();
    ctx.restore();

    const medalR = isTall ? 64 : safeCaption ? 49 : 54;
    const medalCx = tx + tileW / 2;
    const medalCy = ty + (isTall ? tileH * 0.4 : tileH * 0.41);
    drawMedalEmblem(ctx, medalCx, medalCy, medalR, item, pal);

    // Badge title
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = item.unlocked ? pal.textPrimary : pal.textSecondary;
    ctx.font = `700 ${isTall ? 23 : 20}px "Plus Jakarta Sans", "IBM Plex Sans", -apple-system, sans-serif`;
    ctx.fillText(
      item.badge.shortTitle,
      tx + tileW / 2,
      medalCy + medalR + (isTall ? 40 : 31)
    );

    // Status line (Tier name when unlocked, or current/target readout when locked)
    ctx.fillStyle = item.unlocked ? pal.accent : pal.textSecondary;
    ctx.font = `600 ${isTall ? 17 : 15}px "IBM Plex Sans", -apple-system, sans-serif`;
    ctx.fillText(
      item.unlocked
        ? item.badge.tierLabel
        : `${item.currentDisplay} / ${item.targetDisplay}`,
      tx + tileW / 2,
      medalCy + medalR + (isTall ? 68 : 54)
    );
  });

  // 9. Optional custom personal note
  if (safeCaption) {
    const gridBottom = gridTop + rows * tileH + (rows - 1) * tileGapY;
    const capY = gridBottom + (isTall ? 56 : 40);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = pal.textPrimary;
    ctx.font = `500 ${isTall ? 26 : 22}px "IBM Plex Sans", -apple-system, sans-serif`;
    drawWrappedText(
      ctx,
      `"${safeCaption}"`,
      pad,
      capY,
      width - pad * 2,
      isTall ? 36 : 30,
      isTall ? 2 : 1
    );
  }

  // 10. Quiet Bottom Brand Sign-Off
  const footerY = height - 62;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = pal.textSecondary;
  ctx.font = '500 21px "IBM Plex Sans", -apple-system, sans-serif';
  ctx.fillText('Hydration milestones, carried daily.', pad, footerY);

  ctx.textAlign = 'right';
  ctx.fillStyle = pal.accent;
  ctx.font = '700 22px "IBM Plex Sans", -apple-system, sans-serif';
  ctx.fillText('#Waterholic', width - pad, footerY);
}

export function buildAchievementSharePayload(
  options: AchievementCardOptions
): AchievementSharePayload {
  const evaluated = evaluateMilestones(options.milestoneStats);
  const unlocked = evaluated.filter((m) => m.unlocked);
  const totalLiters = (options.milestoneStats.totalMlAllTime / 1000).toFixed(1);
  const unlockedNames = unlocked.map((m) => m.badge.title);

  const badgeSummary =
    unlockedNames.length > 0
      ? `Unlocked ${unlocked.length}/${evaluated.length} badges (${unlockedNames.join(', ')})`
      : `Working toward my first Waterholic hydration badge`;

  const streakText =
    options.milestoneStats.currentStreakDays > 0
      ? ` on a ${options.milestoneStats.currentStreakDays}-day streak`
      : '';

  const text = `${badgeSummary} with ${totalLiters} L logged${streakText} and ${options.bottlesSaved} single-use bottles saved on Waterholic. #Waterholic`;

  const url =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}`
      : 'https://waterholic.app/';

  return {
    title: `${options.profile.name}'s Waterholic Achievements`,
    text,
    fileName: `waterholic-achievements-${unlocked.length}of${evaluated.length}.png`,
    url,
    unlockedCount: unlocked.length,
    totalCount: evaluated.length,
  };
}

export function generateAchievementCardBlob(
  options: AchievementCardOptions
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined') {
      resolve(null);
      return;
    }
    const canvas = document.createElement('canvas');
    renderAchievementCardToCanvas(canvas, options);
    if (canvas.toBlob) {
      canvas.toBlob((blob) => resolve(blob), 'image/png', 1.0);
    } else {
      resolve(null);
    }
  });
}

export async function shareAchievementWithWebShare(
  options: AchievementCardOptions
): Promise<AchievementWebShareResult> {
  const payload = buildAchievementSharePayload(options);
  const blob = await generateAchievementCardBlob(options);

  try {
    if (
      blob &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      const file = new File([blob], payload.fileName, { type: 'image/png' });
      if (
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] })
      ) {
        await navigator.share({
          title: payload.title,
          text: payload.text,
          files: [file],
        });
        return {
          status: 'shared-file',
          message: 'Shared your Waterholic achievement card.',
        };
      }

      await navigator.share({
        title: payload.title,
        text: payload.text,
        url: payload.url,
      });
      return {
        status: 'shared-text',
        message: 'Shared your hydration milestones.',
      };
    }

    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      await navigator.share({
        title: payload.title,
        text: payload.text,
        url: payload.url,
      });
      return {
        status: 'shared-text',
        message: 'Shared your hydration milestones.',
      };
    }
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { status: 'aborted' };
    }
  }

  return {
    status: 'fallback',
    blob,
    payload,
  };
}
