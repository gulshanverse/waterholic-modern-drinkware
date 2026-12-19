export interface SavedCustomColorway {
  id: string;
  label: string;
  finishId: string;
  finishLabel: string;
  finishHex: string;
  isGlass?: boolean;
  sizeLabel: string;
  engravingText?: string;
  engravingFont?: 'sans' | 'serif' | 'mono';
  engravingOrientation?: 'vertical' | 'horizontal';
  showBoot?: boolean;
  chillMist?: boolean;
  priceUsd: number;
  createdAt: string;
}

const STORAGE_KEY = 'waterholic_saved_colorways_v1';
export const COLORWAYS_UPDATED_EVENT = 'waterholic:colorways-updated';

export function loadSavedColorways(): SavedCustomColorway[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedCustomColorway =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.finishId === 'string' &&
        typeof item.finishHex === 'string' &&
        typeof item.sizeLabel === 'string'
    );
  } catch {
    return [];
  }
}

export function saveCustomColorway(
  entry: Omit<SavedCustomColorway, 'id' | 'createdAt'>
): SavedCustomColorway[] {
  const existing = loadSavedColorways();
  const signature = `${entry.finishId}|${entry.sizeLabel}|${(entry.engravingText ?? '').trim().toUpperCase()}|${entry.engravingFont ?? 'sans'}|${entry.engravingOrientation ?? 'vertical'}|${Boolean(entry.showBoot)}`;
  const deduped = existing.filter(
    (c) =>
      `${c.finishId}|${c.sizeLabel}|${(c.engravingText ?? '').trim().toUpperCase()}|${c.engravingFont ?? 'sans'}|${c.engravingOrientation ?? 'vertical'}|${Boolean(c.showBoot)}` !==
      signature
  );
  const nextItem: SavedCustomColorway = {
    ...entry,
    id: `cw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
    }),
  };
  const nextList = [nextItem, ...deduped].slice(0, 12);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextList));
      window.dispatchEvent(new CustomEvent(COLORWAYS_UPDATED_EVENT));
    } catch {
      // Ignore storage quota errors
    }
  }
  return nextList;
}

export function deleteSavedColorway(id: string): SavedCustomColorway[] {
  const nextList = loadSavedColorways().filter((item) => item.id !== id);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(nextList));
      window.dispatchEvent(new CustomEvent(COLORWAYS_UPDATED_EVENT));
    } catch {
      // Ignore storage quota errors
    }
  }
  return nextList;
}
