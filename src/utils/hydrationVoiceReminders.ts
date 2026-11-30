export type DaypartWindowId = 'morning' | 'afternoon' | 'evening';

export interface TimeOfDayWindow {
  id: DaypartWindowId;
  label: string;
  enabled: boolean;
  startTime: string; // HH:MM (24h)
  endTime: string; // HH:MM (24h)
}

export interface HydrationVoiceReminderConfig {
  enabled: boolean;
  intervalMinutes: number;
  windows: TimeOfDayWindow[];
  customTimes: string[]; // exact HH:MM alerts
  voiceURI: string; // '' = browser default
  rate: number; // 0.8 - 1.3
  volume: number; // 0.2 - 1.0
  includeProgress: boolean;
  customMessage: string;
}

export const REMINDER_INTERVAL_OPTIONS = [15, 30, 45, 60, 90, 120] as const;

const STORAGE_KEY = 'waterholic_voice_reminders_v1';

export const DEFAULT_VOICE_REMINDER_CONFIG: HydrationVoiceReminderConfig = {
  enabled: false,
  intervalMinutes: 60,
  windows: [
    {
      id: 'morning',
      label: 'Morning',
      enabled: true,
      startTime: '08:00',
      endTime: '12:00',
    },
    {
      id: 'afternoon',
      label: 'Afternoon',
      enabled: true,
      startTime: '12:00',
      endTime: '17:00',
    },
    {
      id: 'evening',
      label: 'Evening',
      enabled: true,
      startTime: '17:00',
      endTime: '21:00',
    },
  ],
  customTimes: [],
  voiceURI: '',
  rate: 1.0,
  volume: 0.9,
  includeProgress: true,
  customMessage: '',
};

export function isSpeechSynthesisSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function isValidTimeString(value: string): boolean {
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);
}

export function timeStringToMinutes(value: string): number {
  const [hStr, mStr] = value.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

export function formatTime24To12(value: string): string {
  if (!isValidTimeString(value)) return value;
  const [hStr, mStr] = value.split(':');
  const h = Number(hStr);
  const period = h >= 12 ? 'PM' : 'AM';
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12}:${mStr} ${period}`;
}

export function formatDateToClock(date: Date): string {
  return date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function getDaypartGreeting(now: Date = new Date()): {
  daypart: DaypartWindowId;
  greeting: string;
} {
  const hour = now.getHours();
  if (hour < 12) {
    return { daypart: 'morning', greeting: 'Good morning' };
  }
  if (hour < 17) {
    return { daypart: 'afternoon', greeting: 'Good afternoon' };
  }
  return { daypart: 'evening', greeting: 'Good evening' };
}

export function isTimeInsideWindow(
  minutesOfDay: number,
  win: TimeOfDayWindow
): boolean {
  if (!win.enabled) return false;
  if (!isValidTimeString(win.startTime) || !isValidTimeString(win.endTime)) {
    return false;
  }
  const start = timeStringToMinutes(win.startTime);
  const end = timeStringToMinutes(win.endTime);
  if (start === end) return false;
  if (start < end) {
    return minutesOfDay >= start && minutesOfDay < end;
  }
  // Overnight wrap (e.g. 22:00 to 02:00)
  return minutesOfDay >= start || minutesOfDay < end;
}

export function getActiveWindowForDate(
  config: HydrationVoiceReminderConfig,
  date: Date = new Date()
): TimeOfDayWindow | null {
  const mins = date.getHours() * 60 + date.getMinutes();
  for (const win of config.windows) {
    if (isTimeInsideWindow(mins, win)) {
      return win;
    }
  }
  return null;
}

export function buildHydrationAlertScript(params: {
  config: HydrationVoiceReminderConfig;
  consumedMl: number;
  dailyGoalMl: number;
  now?: Date;
}): string {
  const { config, consumedMl, dailyGoalMl, now = new Date() } = params;
  const custom = config.customMessage.trim();
  const { daypart, greeting } = getDaypartGreeting(now);

  let lead = custom;
  if (!lead) {
    if (daypart === 'morning') {
      lead = `${greeting}! Time for a refreshing sip from your Waterholic bottle to kick off your morning hydration.`;
    } else if (daypart === 'afternoon') {
      lead = `${greeting}! Quick hydration check. Take a few steady sips of water to stay energized this afternoon.`;
    } else {
      lead = `${greeting}! Evening hydration reminder. Take a calm sip of water as you wrap up your day.`;
    }
  }

  if (!config.includeProgress) {
    return lead;
  }

  const safeGoal = Math.max(500, Math.round(dailyGoalMl));
  const safeConsumed = Math.max(0, Math.round(consumedMl));
  const remaining = Math.max(0, safeGoal - safeConsumed);

  if (remaining === 0) {
    return `${lead} You have already reached your daily goal of ${safeGoal} milliliters. Keep sipping lightly.`;
  }

  return `${lead} You are at ${safeConsumed} of ${safeGoal} milliliters today, with ${remaining} milliliters left to go.`;
}

export function computeNextReminderTime(
  config: HydrationVoiceReminderConfig,
  lastPeriodicAnchorMs: number,
  now: Date = new Date()
): { nextDate: Date; source: 'periodic' | 'custom' } | null {
  if (!config.enabled) return null;

  const candidates: { nextDate: Date; source: 'periodic' | 'custom' }[] = [];

  // 1. Check custom exact time-of-day alerts (today and tomorrow)
  for (const timeStr of config.customTimes) {
    if (!isValidTimeString(timeStr)) continue;
    const [h, m] = timeStr.split(':').map(Number);
    const todaySlot = new Date(now);
    todaySlot.setHours(h, m, 0, 0);
    if (todaySlot.getTime() > now.getTime() + 5_000) {
      candidates.push({ nextDate: todaySlot, source: 'custom' });
    } else {
      const tomorrowSlot = new Date(todaySlot);
      tomorrowSlot.setDate(tomorrowSlot.getDate() + 1);
      candidates.push({ nextDate: tomorrowSlot, source: 'custom' });
    }
  }

  // 2. Check next periodic alert inside enabled time-of-day windows
  const enabledWindows = config.windows.filter(
    (w) =>
      w.enabled &&
      isValidTimeString(w.startTime) &&
      isValidTimeString(w.endTime) &&
      w.startTime !== w.endTime
  );

  if (enabledWindows.length > 0) {
    const intervalMs = Math.max(15, config.intervalMinutes) * 60_000;
    const baseMs = Math.max(now.getTime(), lastPeriodicAnchorMs + intervalMs);
    const activeNow = getActiveWindowForDate(config, now);

    if (activeNow) {
      const candidate = new Date(baseMs);
      if (getActiveWindowForDate(config, candidate)) {
        candidates.push({ nextDate: candidate, source: 'periodic' });
      }
    }

    // Also find the earliest upcoming window start (today or tomorrow)
    for (const win of enabledWindows) {
      const [sh, sm] = win.startTime.split(':').map(Number);
      const startToday = new Date(now);
      startToday.setHours(sh, sm, 0, 0);
      if (startToday.getTime() > now.getTime() + 5_000) {
        candidates.push({ nextDate: startToday, source: 'periodic' });
      } else {
        const startTomorrow = new Date(startToday);
        startTomorrow.setDate(startTomorrow.getDate() + 1);
        candidates.push({ nextDate: startTomorrow, source: 'periodic' });
      }
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.nextDate.getTime() - b.nextDate.getTime());
  return candidates[0];
}

export function loadVoiceReminderConfig(): HydrationVoiceReminderConfig {
  if (typeof window === 'undefined') return DEFAULT_VOICE_REMINDER_CONFIG;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_VOICE_REMINDER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<HydrationVoiceReminderConfig>;

    const windows: TimeOfDayWindow[] = DEFAULT_VOICE_REMINDER_CONFIG.windows.map(
      (defWin) => {
        const found = Array.isArray(parsed.windows)
          ? parsed.windows.find((w) => w?.id === defWin.id)
          : undefined;
        if (!found) return defWin;
        return {
          id: defWin.id,
          label: defWin.label,
          enabled: Boolean(found.enabled),
          startTime: isValidTimeString(String(found.startTime ?? ''))
            ? String(found.startTime)
            : defWin.startTime,
          endTime: isValidTimeString(String(found.endTime ?? ''))
            ? String(found.endTime)
            : defWin.endTime,
        };
      }
    );

    const customTimes = Array.isArray(parsed.customTimes)
      ? Array.from(
          new Set(
            parsed.customTimes.filter(
              (t): t is string => typeof t === 'string' && isValidTimeString(t)
            )
          )
        ).sort()
      : [];

    const intervalMinutes = Number(parsed.intervalMinutes);
    const validInterval = REMINDER_INTERVAL_OPTIONS.includes(
      intervalMinutes as (typeof REMINDER_INTERVAL_OPTIONS)[number]
    )
      ? intervalMinutes
      : DEFAULT_VOICE_REMINDER_CONFIG.intervalMinutes;

    const rate = Number(parsed.rate);
    const volume = Number(parsed.volume);

    return {
      enabled: Boolean(parsed.enabled),
      intervalMinutes: validInterval,
      windows,
      customTimes,
      voiceURI: typeof parsed.voiceURI === 'string' ? parsed.voiceURI : '',
      rate:
        Number.isFinite(rate) && rate >= 0.8 && rate <= 1.3
          ? rate
          : DEFAULT_VOICE_REMINDER_CONFIG.rate,
      volume:
        Number.isFinite(volume) && volume >= 0.2 && volume <= 1.0
          ? volume
          : DEFAULT_VOICE_REMINDER_CONFIG.volume,
      includeProgress:
        typeof parsed.includeProgress === 'boolean'
          ? parsed.includeProgress
          : DEFAULT_VOICE_REMINDER_CONFIG.includeProgress,
      customMessage:
        typeof parsed.customMessage === 'string'
          ? parsed.customMessage.slice(0, 180)
          : '',
    };
  } catch {
    return DEFAULT_VOICE_REMINDER_CONFIG;
  }
}

export function saveVoiceReminderConfig(
  config: HydrationVoiceReminderConfig
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
  } catch {
    // ignore storage quota errors
  }
}

export function speakHydrationVoiceAlert(params: {
  text: string;
  voiceURI: string;
  rate: number;
  volume: number;
  voices: SpeechSynthesisVoice[];
  onStart?: () => void;
  onEnd?: () => void;
  onError?: () => void;
}): boolean {
  if (!isSpeechSynthesisSupported()) return false;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();

    const utterance = new SpeechSynthesisUtterance(params.text);
    utterance.rate = Math.max(0.8, Math.min(1.3, params.rate));
    utterance.volume = Math.max(0.2, Math.min(1.0, params.volume));
    utterance.pitch = 1.0;

    if (params.voiceURI) {
      const matched = params.voices.find((v) => v.voiceURI === params.voiceURI);
      if (matched) {
        utterance.voice = matched;
        utterance.lang = matched.lang;
      }
    } else {
      utterance.lang =
        typeof navigator !== 'undefined' && navigator.language
          ? navigator.language
          : 'en-US';
    }

    utterance.onstart = () => params.onStart?.();
    utterance.onend = () => params.onEnd?.();
    utterance.onerror = () => params.onError?.();

    synth.speak(utterance);
    return true;
  } catch {
    params.onError?.();
    return false;
  }
}

export function stopHydrationVoiceAlert(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}
