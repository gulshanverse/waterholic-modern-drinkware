import type { GlacierEliteTier } from '../types/profile';

export const PENDING_REFERRAL_STORAGE_KEY = 'waterholic_pending_ref_v1';

export const GLACIER_ELITE_TIERS: GlacierEliteTier[] = [
  {
    id: 'explorer',
    level: 0,
    name: 'Glacier Explorer',
    shortLabel: 'Explorer',
    minReferrals: 0,
    perkTitle: 'Ready to Unlock Tier I',
    perkDescription:
      'Share your unique invite link. Your very first friend unlock activates Glacier Elite status and 15% off.',
    accentColor: '#64748B',
  },
  {
    id: 'frost',
    level: 1,
    name: 'Glacier Elite · Frost',
    shortLabel: 'Glacier Frost',
    minReferrals: 1,
    perkTitle: '15% Off Referral Reward',
    perkDescription:
      'Unlocks your Glacier Elite Frost crest and exclusive checkout code GLACIER15 for 15% off storewide.',
    rewardCode: 'GLACIER15',
    accentColor: '#0284C7',
  },
  {
    id: 'permafrost',
    level: 2,
    name: 'Glacier Elite · Permafrost',
    shortLabel: 'Permafrost',
    minReferrals: 3,
    perkTitle: 'Priority Express Dispatch',
    perkDescription:
      'Complimentary express dispatch upgrades and early previews on Frost & Cobalt vacuum finishes.',
    rewardCode: 'FREESHIP',
    accentColor: '#0EA5E9',
  },
  {
    id: 'summit',
    level: 3,
    name: 'Glacier Elite · Summit',
    shortLabel: 'Summit',
    minReferrals: 5,
    perkTitle: 'VIP Bottle Care & Engraving',
    perkDescription:
      'Unlocks priority laser-engraving studio queue and complimentary replacement gasket & care kit perks.',
    rewardCode: 'HYDRATE20',
    accentColor: '#0369A1',
  },
  {
    id: 'sovereign',
    level: 4,
    name: 'Glacier Elite · Sovereign',
    shortLabel: 'Sovereign',
    minReferrals: 10,
    perkTitle: 'Lifetime Alpine Ambassador',
    perkDescription:
      'Top-tier Glacier Elite Sovereign crest with private limited-run colourway drops and ambassador privileges.',
    rewardCode: 'HYDRATE20',
    accentColor: '#0F172A',
  },
];

export interface GlacierEliteStatus {
  referralCount: number;
  currentTier: GlacierEliteTier;
  nextTier: GlacierEliteTier | null;
  unlockedEliteTiers: GlacierEliteTier[];
  referralsToNext: number;
  progressPct: number;
  isGlacierElite: boolean;
}

export function evaluateGlacierEliteStatus(
  referralCount: number
): GlacierEliteStatus {
  const safeCount = Math.max(0, Math.floor(referralCount));
  let currentTier = GLACIER_ELITE_TIERS[0];
  for (const tier of GLACIER_ELITE_TIERS) {
    if (safeCount >= tier.minReferrals) {
      currentTier = tier;
    }
  }

  const nextTier =
    GLACIER_ELITE_TIERS.find((t) => t.minReferrals > safeCount) ?? null;

  const unlockedEliteTiers = GLACIER_ELITE_TIERS.filter(
    (t) => t.level > 0 && safeCount >= t.minReferrals
  );

  let progressPct = 100;
  let referralsToNext = 0;

  if (nextTier) {
    const floor = currentTier.minReferrals;
    const span = Math.max(1, nextTier.minReferrals - floor);
    progressPct = Math.max(
      0,
      Math.min(100, Math.round(((safeCount - floor) / span) * 100))
    );
    referralsToNext = Math.max(0, nextTier.minReferrals - safeCount);
  }

  return {
    referralCount: safeCount,
    currentTier,
    nextTier,
    unlockedEliteTiers,
    referralsToNext,
    progressPct,
    isGlacierElite: currentTier.level >= 1,
  };
}

export function normalizeReferralCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '')
    .slice(0, 20);
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/**
 * Generates a deterministic, URL-friendly unique referral code for a Firebase UID
 * (e.g. "WH-7K4M9P") without exposing the raw UID.
 */
export function generateReferralCodeForUid(uid: string, salt = ''): string {
  const input = `${uid}:${salt}:waterholic-glacier-v1`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + ((i + 1) * 31);
    h2 = Math.imul(h2, 0x85ebca6b);
  }

  let body = '';
  let state = (h1 >>> 0) ^ (h2 >>> 0);
  for (let i = 0; i < 6; i++) {
    const idx = Math.abs(state) % CODE_ALPHABET.length;
    body += CODE_ALPHABET[idx];
    state = Math.imul(state ^ (h2 >>> (i * 3)), 0x27d4eb2d) >>> 0;
  }

  return `WH-${body}`;
}

export function buildReferralShareUrl(code: string): string {
  const clean = normalizeReferralCode(code);
  if (!clean) return '';
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://waterholic.shop';
  return `${origin}/?ref=${encodeURIComponent(clean)}`;
}

export function readPendingReferralCode(): string | null {
  try {
    const raw = window.localStorage.getItem(PENDING_REFERRAL_STORAGE_KEY);
    if (!raw) return null;
    const normalized = normalizeReferralCode(raw);
    return normalized.length >= 4 ? normalized : null;
  } catch {
    return null;
  }
}

export function savePendingReferralCode(code: string): void {
  try {
    const normalized = normalizeReferralCode(code);
    if (normalized.length >= 4) {
      window.localStorage.setItem(PENDING_REFERRAL_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore restricted storage environments
  }
}

export function clearPendingReferralCode(): void {
  try {
    window.localStorage.removeItem(PENDING_REFERRAL_STORAGE_KEY);
  } catch {
    // Ignore restricted storage environments
  }
}
