import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Bell,
  Compass,
  Droplets,
  ExternalLink,
  Globe,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Volume2,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { triggerMicroHapticTick } from '../utils/hapticFeedback';
import { HydrationVoiceRemindersPanel } from './HydrationVoiceRemindersPanel';
import {
  buildHydrationAlertScript,
  computeNextReminderTime,
  getActiveWindowForDate,
  isSpeechSynthesisSupported,
  loadVoiceReminderConfig,
  saveVoiceReminderConfig,
  speakHydrationVoiceAlert,
  stopHydrationVoiceAlert,
  type HydrationVoiceReminderConfig,
} from '../utils/hydrationVoiceReminders';

type ChatModelId = 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
type GroundingMode = 'none' | 'search' | 'maps';

interface GroundingCitation {
  title: string;
  uri: string;
  kind: 'web' | 'maps';
  snippet?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  model: string;
  groundingMode: GroundingMode;
  citations?: GroundingCitation[];
}

interface LiveTranscriptLine {
  id: string;
  speaker: 'you' | 'concierge';
  text: string;
}

interface AiConciergeDrawerProps {
  open: boolean;
  onClose: () => void;
  dailyGoalMl: number;
  consumedMl: number;
  preferredColor: string;
  onLogWater?: (label: string, ml: number) => void;
  onShowToast: (msg: string) => void;
}

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
  confidence: number;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  length: number;
  [index: number]: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionResultList {
  length: number;
  [index: number]: BrowserSpeechRecognitionResult;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: BrowserSpeechRecognitionResultList;
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as Window & {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SPOKEN_NUMBER_WORDS: Record<string, number> = {
  half: 0.5,
  quarter: 0.25,
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
};

function parseWaterLogCommand(
  transcript: string
): { ml: number; label: string } | null {
  const normalized = transcript.trim().toLowerCase();
  if (!normalized) return null;

  // Avoid misclassifying hydration questions as water logs
  if (
    normalized.endsWith('?') ||
    /^(how|what|why|when|where|should|can|could|would|is|are|do|does|tell me|give me|recommend|suggest|find)\b/.test(
      normalized
    )
  ) {
    return null;
  }

  // Require an explicit water-logging or drinking action
  const hasLogIntent =
    /\b(log|add|record|track|drank|drink|drinking|had|finished|consumed|chugged|sipped|refilled)\b/.test(
      normalized
    );
  if (!hasLogIntent) return null;

  // Match explicit numeric units: ml, liters, oz
  const unitMatch = normalized.match(
    /(\d+(?:\.\d+)?)\s*(ml|milliliters?|millilitres?|l|liters?|litres?|oz|fl\.?\s*oz|ounces?)\b/
  );
  if (unitMatch) {
    const rawVal = parseFloat(unitMatch[1]);
    const unit = unitMatch[2];
    if (!Number.isFinite(rawVal) || rawVal <= 0) return null;

    let ml = rawVal;
    if (/^(l|liters?|litres?)$/.test(unit)) {
      ml = Math.round(rawVal * 1000);
    } else if (/oz|ounces?/.test(unit)) {
      ml = Math.round(rawVal * 29.5735);
    } else {
      ml = Math.round(rawVal);
    }

    if (ml >= 30 && ml <= 3500) {
      return { ml, label: 'Voice Log' };
    }
    return null;
  }

  // Match spoken word quantities with liters (e.g. "half a liter", "one liter")
  const spokenLiterMatch = normalized.match(
    /\b(half|quarter|a|an|one|two|three)\s+(?:a\s+)?(liters?|litres?)\b/
  );
  if (spokenLiterMatch) {
    const qty = SPOKEN_NUMBER_WORDS[spokenLiterMatch[1]] ?? 1;
    const ml = Math.round(qty * 1000);
    if (ml >= 50 && ml <= 3500) {
      return { ml, label: 'Voice Log' };
    }
  }

  // Match natural containers: glass, cup, bottle, flask, sip
  const containerMatch = normalized.match(
    /\b(\d+(?:\.\d+)?|half|a|an|one|two|three|four|five|six)?\s*(?:full\s+|large\s+|small\s+)?(glasses?|cups?|bottles?|flasks?|sips?)\b/
  );
  if (containerMatch) {
    const rawQty = containerMatch[1];
    const container = containerMatch[2];
    let qty = 1;
    if (rawQty) {
      qty =
        SPOKEN_NUMBER_WORDS[rawQty] !== undefined
          ? SPOKEN_NUMBER_WORDS[rawQty]
          : parseFloat(rawQty);
    }
    if (!Number.isFinite(qty) || qty <= 0) qty = 1;

    let perUnit = 250;
    let label = 'Voice Log · Glass';
    if (/bottles?|flasks?/.test(container)) {
      perUnit = 750;
      label = 'Voice Log · Bottle';
    } else if (/cups?/.test(container)) {
      perUnit = 250;
      label = 'Voice Log · Cup';
    } else if (/sips?/.test(container)) {
      perUnit = 100;
      label = 'Voice Log · Sip';
    }

    const ml = Math.round(qty * perUnit);
    if (ml >= 50 && ml <= 3500) {
      return { ml, label };
    }
  }

  // Match bare ml number when clearly referencing water (e.g. "log 500 water")
  const bareMatch = normalized.match(/\b(\d{2,4})\b/);
  if (bareMatch && /\b(water|hydration|hydrate)\b/.test(normalized)) {
    const ml = parseInt(bareMatch[1], 10);
    if (ml >= 50 && ml <= 3000) {
      return { ml, label: 'Voice Log' };
    }
  }

  return null;
}

const QUICK_PROMPTS: { label: string; prompt: string; mode: GroundingMode }[] = [
  {
    label: 'Refill stations near me',
    prompt: 'Find nearby public water refill stations, parks, or scenic trails where I can refill my bottle.',
    mode: 'maps',
  },
  {
    label: 'Hydration & electrolyte science',
    prompt: 'What does recent sports nutrition research say about optimal daily hydration and electrolytes?',
    mode: 'search',
  },
  {
    label: 'Pick my bottle',
    prompt: 'Help me choose the best Waterholic bottle size and finish for college classes plus evening gym workouts.',
    mode: 'none',
  },
  {
    label: 'Check my daily hydration',
    prompt: 'Review my current daily hydration progress and suggest a simple schedule for the rest of today.',
    mode: 'none',
  },
];

function float32ToBase64Pcm16(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function decodeBase64Pcm24k(base64: string, audioCtx: AudioContext): AudioBuffer {
  const binary = atob(base64);
  const byteLen = binary.length;
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  const buffer = audioCtx.createBuffer(1, float32.length, 24000);
  buffer.getChannelData(0).set(float32);
  return buffer;
}

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(new Error('Audio encoding failed.'));
    reader.readAsDataURL(blob);
  });
}

export function AiConciergeDrawer({
  open,
  onClose,
  dailyGoalMl,
  consumedMl,
  preferredColor,
  onLogWater,
  onShowToast,
}: AiConciergeDrawerProps) {
  const { user, cloudChatHistory, saveChatTurnToCloud } = useAuth();

  const [activeTab, setActiveTab] = useState<'chat' | 'voice' | 'reminders'>('chat');
  const [model, setModel] = useState<ChatModelId>('gemini-4-hydrogen');
  const [groundingMode, setGroundingMode] = useState<GroundingMode>('none');
  const [input, setInput] = useState<string>('');
  const [sending, setSending] = useState<boolean>(false);

  // Browser Speech Synthesis Hydration Reminder state (persists & runs even when drawer is closed)
  const [speechSynthesisSupported] = useState<boolean>(() =>
    isSpeechSynthesisSupported()
  );
  const [reminderConfig, setReminderConfig] =
    useState<HydrationVoiceReminderConfig>(() => loadVoiceReminderConfig());
  const [ttsVoices, setTtsVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [isSpeakingReminder, setIsSpeakingReminder] = useState<boolean>(false);
  const [lastReminderAt, setLastReminderAt] = useState<Date | null>(null);
  const [reminderAnchorMs, setReminderAnchorMs] = useState<number>(() =>
    Date.now()
  );
  const [reminderClockTick, setReminderClockTick] = useState<number>(0);

  const reminderAnchorRef = useRef<number>(reminderAnchorMs);
  const firedCustomSlotsRef = useRef<Set<string>>(new Set());
  const hydrationProgressRef = useRef<{ consumedMl: number; dailyGoalMl: number }>({
    consumedMl,
    dailyGoalMl,
  });
  const voiceBusyRef = useRef<boolean>(false);
  const ttsVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-1',
      role: 'assistant',
      text: 'Welcome to the Waterholic Hydration Concierge. Ask me to match your ideal flask, research live hydration science with Google Search, locate nearby water refill stations on Google Maps, or switch to Live Voice for a real-time spoken conversation.',
      model: 'gemini-4-hydrogen',
      groundingMode: 'none',
    },
  ]);
  const [userCoords, setUserCoords] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [locating, setLocating] = useState<boolean>(false);

  // Audio Transcription state (gemini-3.5-transcribe)
  const [isRecordingNote, setIsRecordingNote] = useState<boolean>(false);
  const [isTranscribing, setIsTranscribing] = useState<boolean>(false);
  const noteRecRef = useRef<MediaRecorder | null>(null);
  const noteChunksRef = useRef<Blob[]>([]);

  // Hands-Free Web Speech API Voice Activation state
  const [speechSupported] = useState<boolean>(
    () => getSpeechRecognitionCtor() !== null
  );
  const [speechListening, setSpeechListening] = useState<boolean>(false);
  const [speechInterim, setSpeechInterim] = useState<string>('');
  const [speechStatusMsg, setSpeechStatusMsg] = useState<string | null>(null);
  const speechRecRef = useRef<BrowserSpeechRecognition | null>(null);
  const speechInterimRef = useRef<string>('');
  const speechProcessedRef = useRef<boolean>(false);
  const speechCancelledRef = useRef<boolean>(false);
  const voiceTranscriptHandlerRef = useRef<(spokenText: string) => void>(
    () => undefined
  );

  // Live Voice Session state (gemini-3.8-live via WS /api/live)
  const [voiceState, setVoiceState] = useState<
    'idle' | 'connecting' | 'live' | 'error'
  >('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [micMuted, setMicMuted] = useState<boolean>(false);
  const [micLevel, setMicLevel] = useState<number>(0);
  const [liveTranscripts, setLiveTranscripts] = useState<LiveTranscriptLine[]>([]);

  const micMutedRef = useRef<boolean>(false);
  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const threadEndRef = useRef<HTMLDivElement | null>(null);
  const hydratedFromCloudRef = useRef<boolean>(false);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  // Hydrate persisted chat history when a signed-in user opens the drawer
  useEffect(() => {
    if (user && cloudChatHistory.length > 0 && !hydratedFromCloudRef.current) {
      hydratedFromCloudRef.current = true;
      setMessages(
        cloudChatHistory.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.text,
          model: m.model,
          groundingMode: m.groundingMode,
        }))
      );
    }
    if (!user) {
      hydratedFromCloudRef.current = false;
    }
  }, [user, cloudChatHistory]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending, liveTranscripts]);

  // Clean up Live Voice when drawer closes or unmounts
  const stopLiveVoice = () => {
    try {
      wsRef.current?.close();
    } catch {
      // ignore
    }
    wsRef.current = null;

    try {
      processorRef.current?.disconnect();
    } catch {
      // ignore
    }
    processorRef.current = null;

    mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    mediaStreamRef.current = null;

    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;

    if (inputCtxRef.current && inputCtxRef.current.state !== 'closed') {
      void inputCtxRef.current.close();
    }
    inputCtxRef.current = null;

    if (outputCtxRef.current && outputCtxRef.current.state !== 'closed') {
      void outputCtxRef.current.close();
    }
    outputCtxRef.current = null;

    setMicLevel(0);
    setVoiceState('idle');
  };

  const stopVoiceActivation = (cancel = false) => {
    speechCancelledRef.current = cancel;
    if (speechRecRef.current) {
      try {
        if (cancel) {
          speechRecRef.current.abort();
        } else {
          speechRecRef.current.stop();
        }
      } catch {
        // ignore if already stopped
      }
      speechRecRef.current = null;
    }
    setSpeechListening(false);
    setSpeechInterim('');
    speechInterimRef.current = '';
  };

  useEffect(() => {
    if (!open) {
      if (voiceState !== 'idle') {
        stopLiveVoice();
      }
      if (speechRecRef.current) {
        stopVoiceActivation(true);
      }
    }
  }, [open, voiceState]);

  useEffect(() => {
    hydrationProgressRef.current = { consumedMl, dailyGoalMl };
  }, [consumedMl, dailyGoalMl]);

  useEffect(() => {
    voiceBusyRef.current = voiceState === 'live' || speechListening;
  }, [voiceState, speechListening]);

  useEffect(() => {
    reminderAnchorRef.current = reminderAnchorMs;
  }, [reminderAnchorMs]);

  useEffect(() => {
    ttsVoicesRef.current = ttsVoices;
  }, [ttsVoices]);

  // Load available Browser Speech Synthesis voices
  useEffect(() => {
    if (!speechSynthesisSupported) return;
    const synth = window.speechSynthesis;

    const loadVoices = () => {
      const list = synth.getVoices();
      if (!list || list.length === 0) return;
      const userLang = (
        typeof navigator !== 'undefined' && navigator.language
          ? navigator.language
          : 'en'
      )
        .toLowerCase()
        .slice(0, 2);

      const sorted = [...list].sort((a, b) => {
        const aMatch = a.lang.toLowerCase().startsWith(userLang) ? 0 : 1;
        const bMatch = b.lang.toLowerCase().startsWith(userLang) ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        if (a.default !== b.default) return a.default ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      setTtsVoices(sorted);
    };

    loadVoices();
    synth.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      synth.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, [speechSynthesisSupported]);

  const speakScheduledOrTestReminder = useCallback(
    (cfg: HydrationVoiceReminderConfig, mode: 'test' | 'scheduled') => {
      const now = new Date();
      const { consumedMl: currentConsumed, dailyGoalMl: currentGoal } =
        hydrationProgressRef.current;
      const script = buildHydrationAlertScript({
        config: cfg,
        consumedMl: currentConsumed,
        dailyGoalMl: currentGoal,
        now,
      });

      const started = speakHydrationVoiceAlert({
        text: script,
        voiceURI: cfg.voiceURI,
        rate: cfg.rate,
        volume: cfg.volume,
        voices: ttsVoicesRef.current,
        onStart: () => setIsSpeakingReminder(true),
        onEnd: () => setIsSpeakingReminder(false),
        onError: () => setIsSpeakingReminder(false),
      });

      if (mode === 'scheduled') {
        setLastReminderAt(now);
        onShowToast('Hydration Reminder: Time to take a sip of water!');
      } else if (!started) {
        onShowToast('Speech Synthesis is unavailable in this browser');
      }
    },
    [onShowToast]
  );

  // Background periodic & exact-time Hydration Voice Alert scheduler
  useEffect(() => {
    if (!reminderConfig.enabled) return;

    const checkSchedule = () => {
      const now = new Date();
      setReminderClockTick((t) => t + 1);

      if (voiceBusyRef.current) return;

      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const currentHHMM = `${hh}:${mm}`;
      const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
      const slotKey = `${dateKey} ${currentHHMM}`;

      // 1. Exact custom clock-time alerts
      if (
        reminderConfig.customTimes.includes(currentHHMM) &&
        !firedCustomSlotsRef.current.has(slotKey)
      ) {
        firedCustomSlotsRef.current.add(slotKey);
        const nowMs = now.getTime();
        reminderAnchorRef.current = nowMs;
        setReminderAnchorMs(nowMs);
        speakScheduledOrTestReminder(reminderConfig, 'scheduled');
        return;
      }

      // 2. Periodic interval alerts within enabled time-of-day windows
      const activeWin = getActiveWindowForDate(reminderConfig, now);
      if (!activeWin) return;

      const intervalMs = Math.max(15, reminderConfig.intervalMinutes) * 60_000;
      if (now.getTime() - reminderAnchorRef.current >= intervalMs) {
        const nowMs = now.getTime();
        reminderAnchorRef.current = nowMs;
        setReminderAnchorMs(nowMs);
        speakScheduledOrTestReminder(reminderConfig, 'scheduled');
      }
    };

    const timerId = window.setInterval(checkSchedule, 15_000);
    return () => {
      window.clearInterval(timerId);
    };
  }, [reminderConfig, speakScheduledOrTestReminder]);

  const handleUpdateReminderConfig = useCallback(
    (next: HydrationVoiceReminderConfig) => {
      setReminderConfig((prev) => {
        if (prev.intervalMinutes !== next.intervalMinutes && next.enabled) {
          const nowMs = Date.now();
          reminderAnchorRef.current = nowMs;
          setReminderAnchorMs(nowMs);
        }
        saveVoiceReminderConfig(next);
        return next;
      });
    },
    []
  );

  const handleToggleReminders = useCallback(
    (enabled: boolean) => {
      const nowMs = Date.now();
      reminderAnchorRef.current = nowMs;
      setReminderAnchorMs(nowMs);

      setReminderConfig((prev) => {
        const next = { ...prev, enabled };
        saveVoiceReminderConfig(next);
        return next;
      });

      if (!enabled) {
        stopHydrationVoiceAlert();
        setIsSpeakingReminder(false);
        onShowToast('Hydration voice reminders paused');
      } else {
        onShowToast('Hydration voice reminders scheduled');
      }
    },
    [onShowToast]
  );

  const nextScheduledAlert = useMemo(() => {
    void reminderClockTick;
    return computeNextReminderTime(reminderConfig, reminderAnchorMs, new Date());
  }, [reminderConfig, reminderAnchorMs, reminderClockTick]);

  useEffect(() => {
    return () => {
      stopLiveVoice();
      stopVoiceActivation(true);
      stopHydrationVoiceAlert();
    };
  }, []);

  const requestLocationIfNeeded = async (): Promise<{
    latitude: number;
    longitude: number;
  } | null> => {
    if (userCoords) return userCoords;
    if (!('geolocation' in navigator)) return null;
    setLocating(true);
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
          };
          setUserCoords(coords);
          setLocating(false);
          resolve(coords);
        },
        () => {
          setLocating(false);
          resolve(null);
        },
        { enableHighAccuracy: false, timeout: 5500, maximumAge: 300000 }
      );
    });
  };

  const sendMessage = async (
    overrideText?: string,
    overrideMode?: GroundingMode
  ) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending) return;

    const activeMode = overrideMode ?? groundingMode;
    if (overrideMode) setGroundingMode(overrideMode);

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text,
      model: activeMode === 'none' ? model : 'gemini-4-hydrogen',
      groundingMode: activeMode,
    };

    const nextThread = [...messages, userMsg];
    setMessages(nextThread);
    if (!overrideText) setInput('');
    setSending(true);

    if (user) {
      void saveChatTurnToCloud({
        role: 'user',
        text,
        model: userMsg.model,
        groundingMode: activeMode,
      });
    }

    try {
      let coords = userCoords;
      if (activeMode === 'maps' && !coords) {
        coords = await requestLocationIfNeeded();
      }

      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: nextThread.map((m) => ({ role: m.role, text: m.text })),
          model,
          groundingMode: activeMode,
          userLocation: coords,
          userContext: {
            dailyGoalMl,
            consumedMl,
            preferredColor,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not reach Waterholic Concierge.');
      }

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        text: data.text,
        model: data.model,
        groundingMode: data.groundingMode ?? activeMode,
        citations: Array.isArray(data.citations) ? data.citations : [],
      };
      setMessages((prev) => [...prev, assistantMsg]);

      if (user) {
        void saveChatTurnToCloud({
          role: 'assistant',
          text: assistantMsg.text,
          model: assistantMsg.model,
          groundingMode: assistantMsg.groundingMode,
        });
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Something went wrong.';
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          text: `I hit a snag: ${message}`,
          model,
          groundingMode: activeMode,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  // Handle finalized hands-free Web Speech API transcript
  const handleVoiceTranscript = (spokenText: string) => {
    const cleaned = spokenText.trim();
    if (!cleaned) return;

    const waterCmd = parseWaterLogCommand(cleaned);
    if (waterCmd && onLogWater) {
      onLogWater(waterCmd.label, waterCmd.ml);
      triggerMicroHapticTick();
      const updatedTotal = consumedMl + waterCmd.ml;
      const safeGoal = Math.max(250, dailyGoalMl);
      const pct = Math.min(100, Math.round((updatedTotal / safeGoal) * 100));
      const remaining = Math.max(0, safeGoal - updatedTotal);

      const userMsg: ChatMessage = {
        id: `u-voice-${Date.now()}`,
        role: 'user',
        text: cleaned,
        model: 'web-speech',
        groundingMode: 'none',
      };
      const assistantText =
        remaining === 0
          ? `Logged +${waterCmd.ml} ml via voice! You have reached ${updatedTotal.toLocaleString()} / ${safeGoal.toLocaleString()} ml (100% of your daily hydration goal). Great work staying hydrated today.`
          : `Logged +${waterCmd.ml} ml via voice. You are now at ${updatedTotal.toLocaleString()} / ${safeGoal.toLocaleString()} ml (${pct}% of today's goal), with ${remaining.toLocaleString()} ml to go.`;
      const assistantMsg: ChatMessage = {
        id: `a-voice-${Date.now() + 1}`,
        role: 'assistant',
        text: assistantText,
        model: 'web-speech',
        groundingMode: 'none',
      };

      setMessages((prev) => [...prev, userMsg, assistantMsg]);
      setInput('');

      if (user) {
        void saveChatTurnToCloud({
          role: 'user',
          text: userMsg.text,
          model: userMsg.model,
          groundingMode: 'none',
        });
        void saveChatTurnToCloud({
          role: 'assistant',
          text: assistantMsg.text,
          model: assistantMsg.model,
          groundingMode: 'none',
        });
      }
      return;
    }

    // Otherwise submit directly as a hands-free hydration question
    const lower = cleaned.toLowerCase();
    const inferredMode: GroundingMode | undefined =
      /\b(refill station|water fountain|near me|nearby)\b/.test(lower)
        ? 'maps'
        : undefined;
    setInput('');
    void sendMessage(cleaned, inferredMode);
  };

  voiceTranscriptHandlerRef.current = handleVoiceTranscript;

  // Toggle hands-free Web Speech API voice activation
  const toggleVoiceActivation = () => {
    if (speechListening) {
      stopVoiceActivation(false);
      return;
    }

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      onShowToast(
        'Voice activation requires Web Speech API support (Chrome, Edge, or Safari)'
      );
      return;
    }

    if (voiceState !== 'idle') {
      stopLiveVoice();
    }
    if (isRecordingNote) {
      noteRecRef.current?.stop();
      setIsRecordingNote(false);
    }

    setActiveTab('chat');
    setSpeechStatusMsg(null);
    setSpeechInterim('');
    speechInterimRef.current = '';
    speechProcessedRef.current = false;
    speechCancelledRef.current = false;

    try {
      const recognition = new SpeechCtor();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      recognition.lang =
        typeof navigator !== 'undefined' && navigator.language
          ? navigator.language
          : 'en-US';

      recognition.onstart = () => {
        setSpeechListening(true);
        triggerMicroHapticTick();
      };

      recognition.onresult = (event: BrowserSpeechRecognitionEvent) => {
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result?.[0]?.transcript ?? '';
          if (result.isFinal) {
            finalText += text;
          } else {
            interim += text;
          }
        }

        const liveText = (finalText || interim).trim();
        if (liveText) {
          speechInterimRef.current = liveText;
          setSpeechInterim(liveText);
        }

        if (finalText.trim() && !speechProcessedRef.current) {
          speechProcessedRef.current = true;
          const captured = finalText.trim();
          setSpeechInterim('');
          speechInterimRef.current = '';
          voiceTranscriptHandlerRef.current(captured);
        }
      };

      recognition.onerror = (event: BrowserSpeechRecognitionErrorEvent) => {
        if (event.error === 'aborted') return;
        if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
          setSpeechStatusMsg('Microphone permission was blocked. Allow mic access to use voice.');
          onShowToast('Allow microphone permission for voice activation');
        } else if (event.error === 'no-speech') {
          setSpeechStatusMsg('No speech detected. Tap Voice and try speaking again.');
        } else {
          setSpeechStatusMsg('Voice recognition interrupted. Please try again.');
        }
        setSpeechListening(false);
        speechRecRef.current = null;
      };

      recognition.onend = () => {
        const leftover = speechInterimRef.current.trim();
        setSpeechListening(false);
        setSpeechInterim('');
        speechInterimRef.current = '';
        speechRecRef.current = null;

        if (
          leftover &&
          !speechProcessedRef.current &&
          !speechCancelledRef.current
        ) {
          speechProcessedRef.current = true;
          voiceTranscriptHandlerRef.current(leftover);
        }
      };

      speechRecRef.current = recognition;
      recognition.start();
    } catch {
      setSpeechListening(false);
      speechRecRef.current = null;
      onShowToast('Unable to start voice recognition right now');
    }
  };

  // Voice Note Transcription into Chat Composer (gemini-3.5-transcribe)
  const toggleAudioTranscribe = async () => {
    if (isRecordingNote) {
      noteRecRef.current?.stop();
      setIsRecordingNote(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : 'audio/mp4';
      const rec = new MediaRecorder(stream, { mimeType });
      noteChunksRef.current = [];

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) noteChunksRef.current.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(noteChunksRef.current, { type: mimeType });
        if (blob.size < 200) return;
        setIsTranscribing(true);
        try {
          const audioBase64 = await blobToBase64(blob);
          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audioBase64, mimeType }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Transcription failed');
          if (data.transcript) {
            setInput((prev) =>
              prev.trim() ? `${prev.trim()} ${data.transcript}` : data.transcript
            );
            onShowToast('Audio transcribed to message box');
          }
        } catch (err) {
          onShowToast(
            err instanceof Error ? err.message : 'Audio transcription failed'
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      noteRecRef.current = rec;
      rec.start();
      setIsRecordingNote(true);
    } catch {
      onShowToast('Allow microphone access to transcribe voice notes');
    }
  };

  // Start Real-Time Bidirectional Voice Session (gemini-3.8-live)
  const startLiveVoice = async () => {
    setVoiceError(null);
    setVoiceState('connecting');
    setLiveTranscripts([]);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const inputCtx = new AudioContext({ sampleRate: 16000 });
      const outputCtx = new AudioContext({ sampleRate: 24000 });
      await inputCtx.resume();
      await outputCtx.resume();
      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      nextStartTimeRef.current = 0;

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/api/live`);
      wsRef.current = ws;

      const source = inputCtx.createMediaStreamSource(stream);
      const processor = inputCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;

      processor.onaudioprocess = (event) => {
        if (micMutedRef.current) {
          setMicLevel(0);
          return;
        }
        const channel = event.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < channel.length; i += 16) {
          sum += Math.abs(channel[i]);
        }
        setMicLevel(Math.min(1, (sum / (channel.length / 16)) * 6));

        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          const base64 = float32ToBase64Pcm16(channel);
          wsRef.current.send(JSON.stringify({ audio: base64 }));
        }
      };

      source.connect(processor);
      processor.connect(inputCtx.destination);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            audio?: string;
            text?: string;
            message?: string;
          };

          if (msg.type === 'ready') {
            setVoiceState('live');
          } else if (msg.type === 'audio' && msg.audio && outputCtxRef.current) {
            const ctx = outputCtxRef.current;
            const audioBuf = decodeBase64Pcm24k(msg.audio, ctx);
            const srcNode = ctx.createBufferSource();
            srcNode.buffer = audioBuf;
            srcNode.connect(ctx.destination);

            const now = ctx.currentTime;
            if (nextStartTimeRef.current < now) {
              nextStartTimeRef.current = now + 0.03;
            }
            srcNode.start(nextStartTimeRef.current);
            nextStartTimeRef.current += audioBuf.duration;

            activeSourcesRef.current.add(srcNode);
            srcNode.onended = () => {
              activeSourcesRef.current.delete(srcNode);
            };
          } else if (msg.type === 'interrupted') {
            for (const src of activeSourcesRef.current) {
              try {
                src.stop();
              } catch {
                // ignore
              }
            }
            activeSourcesRef.current.clear();
            nextStartTimeRef.current = 0;
          } else if (msg.type === 'inputTranscript' && msg.text) {
            setLiveTranscripts((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.speaker === 'you') {
                return [
                  ...prev.slice(0, -1),
                  { ...last, text: `${last.text}${msg.text}` },
                ];
              }
              return [
                ...prev,
                { id: `in-${Date.now()}`, speaker: 'you', text: msg.text! },
              ];
            });
          } else if (msg.type === 'outputTranscript' && msg.text) {
            setLiveTranscripts((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.speaker === 'concierge') {
                return [
                  ...prev.slice(0, -1),
                  { ...last, text: `${last.text}${msg.text}` },
                ];
              }
              return [
                ...prev,
                {
                  id: `out-${Date.now()}`,
                  speaker: 'concierge',
                  text: msg.text!,
                },
              ];
            });
          } else if (msg.type === 'error') {
            setVoiceError(msg.message || 'Voice session encountered an error.');
            setVoiceState('error');
          } else if (msg.type === 'closed') {
            setVoiceState('idle');
          }
        } catch {
          // ignore malformed messages
        }
      };

      ws.onerror = () => {
        setVoiceError('Could not connect to live voice server.');
        setVoiceState('error');
      };

      ws.onclose = () => {
        setVoiceState((prev) => (prev === 'error' ? 'error' : 'idle'));
      };
    } catch (err) {
      stopLiveVoice();
      setVoiceError(
        err instanceof Error
          ? err.message
          : 'Microphone access is required for Live Voice.'
      );
      setVoiceState('error');
    }
  };

  if (!open) return null;

  return (
    <div
      className="concierge-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Waterholic AI Hydration Concierge"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="concierge-drawer">
        <div className="concierge-head">
          <div className="concierge-title-wrap">
            <span className="concierge-icon-badge" aria-hidden="true">
              <span className="concierge-icon-ring" aria-hidden="true" />
              <span className="concierge-icon-core" aria-hidden="true">
                <svg
                  className="concierge-icon-emblem"
                  viewBox="0 0 32 32"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <defs>
                    <linearGradient
                      id="whConciergeDrawerGrad"
                      x1="6"
                      y1="4"
                      x2="26"
                      y2="28"
                      gradientUnits="userSpaceOnUse"
                    >
                      <stop offset="0%" stopColor="#7DD3FC" />
                      <stop offset="52%" stopColor="#A5B4FC" />
                      <stop offset="100%" stopColor="#F0F9FF" />
                    </linearGradient>
                  </defs>
                  <path
                    d="M16 4.2C16 4.2 8.2 13.1 8.2 19.2C8.2 23.62 11.69 27.2 16 27.2C20.31 27.2 23.8 23.62 23.8 19.2C23.8 13.1 16 4.2 16 4.2Z"
                    stroke="url(#whConciergeDrawerGrad)"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M12.6 19.4V17.4M16 21.8V14.8M19.4 19.4V17.4"
                    stroke="url(#whConciergeDrawerGrad)"
                    strokeWidth="2.1"
                    strokeLinecap="round"
                  />
                  <path
                    d="M5.4 14.2C4.6 16.8 5.2 19.8 6.8 22.1M26.6 14.2C27.4 16.8 26.8 19.8 25.2 22.1"
                    stroke="url(#whConciergeDrawerGrad)"
                    strokeOpacity="0.65"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
            </span>
            <div>
              <h2>Waterholic AI Concierge</h2>
              <p>Hydration Coach · Live Voice · Voice Alerts</p>
            </div>
          </div>
          <div className="concierge-head-actions">
            <button
              type="button"
              className={`concierge-voice-activate-btn${
                speechListening ? ' is-listening' : ''
              }`}
              data-testid="concierge-voice-activate-btn"
              aria-pressed={speechListening}
              aria-label={
                speechListening
                  ? 'Stop voice activation'
                  : 'Activate hands-free voice command to log water or ask hydration tips'
              }
              title={
                speechSupported
                  ? speechListening
                    ? 'Listening via Web Speech API, click to finish'
                    : 'Hands-free voice command (Web Speech API): log water or ask hydration tips'
                  : 'Web Speech API unavailable in this browser'
              }
              onClick={toggleVoiceActivation}
              disabled={sending}
            >
              <AudioLines size={15} aria-hidden="true" />
              <span>{speechListening ? 'Listening' : 'Voice'}</span>
            </button>
            <button
              type="button"
              className="icon-btn"
              aria-label="Close AI Concierge"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {/* Mode Switcher Tabs: Smart Chat, Live Voice, Hydration Voice Reminders */}
        <div className="concierge-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chat'}
            className={`concierge-tab${activeTab === 'chat' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('chat')}
          >
            <MessageSquare size={15} aria-hidden="true" />
            Smart Chat
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'voice'}
            className={`concierge-tab${activeTab === 'voice' ? ' is-active' : ''}`}
            onClick={() => setActiveTab('voice')}
          >
            <Volume2 size={15} aria-hidden="true" />
            Live Voice
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'reminders'}
            className={`concierge-tab${activeTab === 'reminders' ? ' is-active' : ''}${
              reminderConfig.enabled ? ' has-active-reminders' : ''
            }`}
            onClick={() => setActiveTab('reminders')}
          >
            <Bell size={15} aria-hidden="true" />
            Reminders
          </button>
        </div>

        {activeTab === 'chat' ? (
          <>
            {/* Model & Grounding Controls */}
            <div className="concierge-toolbar">
              <div className="concierge-grounding-group" role="group" aria-label="Grounding mode">
                <button
                  type="button"
                  className={`concierge-chip${groundingMode === 'none' ? ' is-active' : ''}`}
                  onClick={() => setGroundingMode('none')}
                >
                  <Compass size={13} aria-hidden="true" />
                  Concierge
                </button>
                <button
                  type="button"
                  className={`concierge-chip${groundingMode === 'search' ? ' is-active' : ''}`}
                  onClick={() => setGroundingMode('search')}
                >
                  <Globe size={13} aria-hidden="true" />
                  Web Search
                </button>
                <button
                  type="button"
                  className={`concierge-chip${groundingMode === 'maps' ? ' is-active' : ''}`}
                  onClick={() => setGroundingMode('maps')}
                >
                  <MapPin size={13} aria-hidden="true" />
                  Refill Maps
                </button>
              </div>

              <div className="concierge-model-select">
                <button
                  type="button"
                  className={`concierge-model-btn${model === 'gemini-4-hydrogen' ? ' is-active' : ''}`}
                  onClick={() => setModel('gemini-4-hydrogen')}
                  title="Balanced intelligence & grounding"
                >
                  Hydrogen
                </button>
                <button
                  type="button"
                  className={`concierge-model-btn${model === 'gemini-3.1-flash-lite' ? ' is-active' : ''}`}
                  onClick={() => setModel('gemini-3.1-flash-lite')}
                  title="Fastest response mode"
                  disabled={groundingMode !== 'none'}
                >
                  <Zap size={12} aria-hidden="true" />
                  Fast
                </button>
              </div>
            </div>

            {/* Scrollable Conversation Thread */}
            <div className="concierge-thread">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`concierge-msg concierge-msg-${msg.role}`}
                >
                  <div className="concierge-bubble">
                    {msg.role === 'assistant' && msg.groundingMode !== 'none' && (
                      <span className="concierge-source-tag">
                        {msg.groundingMode === 'maps'
                          ? 'Grounded with Google Maps'
                          : 'Grounded with Google Search'}
                      </span>
                    )}
                    <div className="concierge-text">{msg.text}</div>

                    {/* Grounding Citations & Maps Place Links */}
                    {msg.citations && msg.citations.length > 0 && (
                      <div className="concierge-citations">
                        <span className="concierge-citations-label">
                          {msg.groundingMode === 'maps'
                            ? 'Verified Places on Google Maps'
                            : 'Verified Web Sources'}
                        </span>
                        <div className="concierge-citation-list">
                          {msg.citations.map((cit, i) => (
                            <a
                              key={`${cit.uri}-${i}`}
                              href={cit.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="concierge-citation-link"
                            >
                              {cit.kind === 'maps' ? (
                                <MapPin size={13} aria-hidden="true" />
                              ) : (
                                <Globe size={13} aria-hidden="true" />
                              )}
                              <span>{cit.title}</span>
                              <ExternalLink size={12} aria-hidden="true" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}

              {sending && (
                <div className="concierge-msg concierge-msg-assistant">
                  <div className="concierge-bubble concierge-thinking">
                    {locating
                      ? 'Checking your location for nearby refill stations...'
                      : groundingMode === 'search'
                        ? 'Searching live hydration sources...'
                        : groundingMode === 'maps'
                          ? 'Finding verified places on Google Maps...'
                          : 'Thinking...'}
                  </div>
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            {/* Quick Prompt Suggestions */}
            <div className="concierge-quick-row">
              {QUICK_PROMPTS.map((q) => (
                <button
                  key={q.label}
                  type="button"
                  className="concierge-quick-btn"
                  disabled={sending}
                  onClick={() => void sendMessage(q.prompt, q.mode)}
                >
                  {q.label}
                </button>
              ))}
            </div>

            {/* Live Web Speech API Transcription Banner */}
            {(speechListening || speechStatusMsg) && (
              <div
                className={`concierge-speech-bar${
                  speechListening ? ' is-listening' : ''
                }`}
                role="status"
                aria-live="polite"
              >
                <div className="concierge-speech-body">
                  {speechListening ? (
                    <>
                      <span className="concierge-speech-waves" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                      <div className="concierge-speech-copy">
                        <span className="concierge-speech-status">
                          {speechInterim
                            ? `"${speechInterim}"`
                            : 'Listening hands-free...'}
                        </span>
                        {!speechInterim && (
                          <span className="concierge-speech-hint">
                            <Droplets size={11} aria-hidden="true" />
                            Say &ldquo;Log 500 ml of water&rdquo; or ask a hydration tip
                          </span>
                        )}
                      </div>
                    </>
                  ) : (
                    <span className="concierge-speech-status">
                      {speechStatusMsg}
                    </span>
                  )}
                </div>
                <div className="concierge-speech-controls">
                  {speechListening ? (
                    <>
                      <button
                        type="button"
                        className="concierge-speech-action"
                        onClick={() => stopVoiceActivation(false)}
                      >
                        Done
                      </button>
                      <button
                        type="button"
                        className="concierge-speech-dismiss"
                        aria-label="Cancel voice activation"
                        onClick={() => stopVoiceActivation(true)}
                      >
                        <X size={14} aria-hidden="true" />
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="concierge-speech-dismiss"
                      aria-label="Dismiss voice notice"
                      onClick={() => setSpeechStatusMsg(null)}
                    >
                      <X size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Composer with Inline Audio Transcription (gemini-3.5-transcribe) */}
            <form
              className="concierge-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage();
              }}
            >
              <button
                type="button"
                className={`concierge-mic-btn${isRecordingNote ? ' is-recording' : ''}`}
                onClick={toggleAudioTranscribe}
                disabled={isTranscribing || sending}
                aria-label={
                  isRecordingNote
                    ? 'Stop voice recording'
                    : 'Record voice message to transcribe'
                }
                title="Speak your question (Audio Transcription)"
              >
                {isRecordingNote ? <MicOff size={17} /> : <Mic size={17} />}
              </button>

              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={
                  isRecordingNote
                    ? 'Listening... tap mic again to transcribe'
                    : isTranscribing
                      ? 'Transcribing your audio...'
                      : groundingMode === 'maps'
                        ? 'Ask for refill stations, trails, or parks nearby...'
                        : groundingMode === 'search'
                          ? 'Ask a live web hydration question...'
                          : 'Ask about bottles, finishes, or hydration...'
                }
                className="concierge-input"
              />

              <button
                type="submit"
                className="concierge-send-btn"
                disabled={sending || !input.trim()}
                aria-label="Send message"
              >
                <Send size={16} />
              </button>
            </form>
          </>
        ) : activeTab === 'reminders' ? (
          <HydrationVoiceRemindersPanel
            config={reminderConfig}
            speechSynthesisSupported={speechSynthesisSupported}
            voices={ttsVoices}
            isSpeaking={isSpeakingReminder}
            nextAlert={nextScheduledAlert}
            lastAlertAt={lastReminderAt}
            onUpdateConfig={handleUpdateReminderConfig}
            onToggleEnabled={handleToggleReminders}
            onTestSpeak={() =>
              speakScheduledOrTestReminder(reminderConfig, 'test')
            }
            onStopSpeak={() => {
              stopHydrationVoiceAlert();
              setIsSpeakingReminder(false);
            }}
          />
        ) : (
          /* Real-Time Bidirectional Live Voice Interface (gemini-3.8-live) */
          <div className="concierge-voice-pane">
            <div className="concierge-voice-hero">
              <div
                className={`concierge-voice-orb${voiceState === 'live' ? ' is-live' : ''}`}
                style={{
                  transform: `scale(${1 + micLevel * 0.28})`,
                }}
              >
                <Volume2 size={32} aria-hidden="true" />
              </div>

              <h3>
                {voiceState === 'idle' && 'Talk Live with Waterholic'}
                {voiceState === 'connecting' && 'Connecting live voice...'}
                {voiceState === 'live' &&
                  (micMuted ? 'Microphone Muted' : 'Listening · Speak Naturally')}
                {voiceState === 'error' && 'Voice Connection Paused'}
              </h3>
              <p>
                Real-time bidirectional voice coaching. Ask about bottle sizes,
                campus hydration habits, thermal specs, or gift picks hands-free.
              </p>

              {voiceError && (
                <div className="creativelab-error" role="alert">
                  {voiceError}
                </div>
              )}

              <div className="concierge-voice-actions">
                {voiceState === 'idle' || voiceState === 'error' ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={startLiveVoice}
                  >
                    <Mic size={16} aria-hidden="true" />
                    Start Live Voice Conversation
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className={`btn btn-ghost${micMuted ? ' is-active' : ''}`}
                      onClick={() => setMicMuted((m) => !m)}
                    >
                      {micMuted ? (
                        <>
                          <MicOff size={16} aria-hidden="true" /> Unmute
                        </>
                      ) : (
                        <>
                          <Mic size={16} aria-hidden="true" /> Mute Mic
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn concierge-end-btn"
                      onClick={stopLiveVoice}
                    >
                      <PhoneOff size={16} aria-hidden="true" />
                      End Call
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Live Transcript Feed */}
            <div className="concierge-voice-transcript">
              <span className="config-label">Live Transcript</span>
              {liveTranscripts.length === 0 ? (
                <p className="concierge-voice-placeholder">
                  {voiceState === 'live'
                    ? 'Say "Hey Waterholic, help me pick an insulated bottle for hiking."'
                    : 'Start a live call to see real-time speech captions here.'}
                </p>
              ) : (
                <div className="concierge-voice-lines">
                  {liveTranscripts.map((line) => (
                    <div
                      key={line.id}
                      className={`concierge-voice-line is-${line.speaker}`}
                    >
                      <strong>
                        {line.speaker === 'you' ? 'You' : 'Waterholic'}
                      </strong>
                      <span>{line.text}</span>
                    </div>
                  ))}
                  <div ref={threadEndRef} />
                </div>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
