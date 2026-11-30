import { useState } from 'react';
import {
  Bell,
  BellOff,
  Clock,
  Play,
  Plus,
  Square,
  Sun,
  Sunrise,
  Sunset,
  Volume2,
  X,
} from 'lucide-react';
import {
  REMINDER_INTERVAL_OPTIONS,
  formatDateToClock,
  formatTime24To12,
  isValidTimeString,
  type DaypartWindowId,
  type HydrationVoiceReminderConfig,
} from '../utils/hydrationVoiceReminders';
import { triggerMicroHapticTick } from '../utils/hapticFeedback';

interface HydrationVoiceRemindersPanelProps {
  config: HydrationVoiceReminderConfig;
  speechSynthesisSupported: boolean;
  voices: SpeechSynthesisVoice[];
  isSpeaking: boolean;
  nextAlert: { nextDate: Date; source: 'periodic' | 'custom' } | null;
  lastAlertAt: Date | null;
  onUpdateConfig: (next: HydrationVoiceReminderConfig) => void;
  onToggleEnabled: (enabled: boolean) => void;
  onTestSpeak: () => void;
  onStopSpeak: () => void;
}

function getWindowIcon(id: DaypartWindowId) {
  if (id === 'morning') return <Sunrise size={14} aria-hidden="true" />;
  if (id === 'afternoon') return <Sun size={14} aria-hidden="true" />;
  return <Sunset size={14} aria-hidden="true" />;
}

export function HydrationVoiceRemindersPanel({
  config,
  speechSynthesisSupported,
  voices,
  isSpeaking,
  nextAlert,
  lastAlertAt,
  onUpdateConfig,
  onToggleEnabled,
  onTestSpeak,
  onStopSpeak,
}: HydrationVoiceRemindersPanelProps) {
  const [newTimeInput, setNewTimeInput] = useState<string>('10:30');

  const enabledWindowCount = config.windows.filter((w) => w.enabled).length;

  const handleToggleWindow = (id: DaypartWindowId) => {
    triggerMicroHapticTick();
    onUpdateConfig({
      ...config,
      windows: config.windows.map((w) =>
        w.id === id ? { ...w, enabled: !w.enabled } : w
      ),
    });
  };

  const handleWindowTimeChange = (
    id: DaypartWindowId,
    field: 'startTime' | 'endTime',
    value: string
  ) => {
    if (!isValidTimeString(value)) return;
    onUpdateConfig({
      ...config,
      windows: config.windows.map((w) =>
        w.id === id ? { ...w, [field]: value } : w
      ),
    });
  };

  const handleAddCustomTime = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidTimeString(newTimeInput)) return;
    if (config.customTimes.includes(newTimeInput)) return;
    triggerMicroHapticTick();
    onUpdateConfig({
      ...config,
      customTimes: [...config.customTimes, newTimeInput].sort(),
    });
  };

  const handleRemoveCustomTime = (timeStr: string) => {
    triggerMicroHapticTick();
    onUpdateConfig({
      ...config,
      customTimes: config.customTimes.filter((t) => t !== timeStr),
    });
  };

  return (
    <div className="concierge-reminders-pane" data-lenis-prevent>
      {!speechSynthesisSupported && (
        <div className="concierge-reminder-notice" role="alert">
          Your browser does not support the Speech Synthesis API. Visual toast
          reminders will still appear while this tab stays open.
        </div>
      )}

      {/* Master Schedule Toggle & Live Next-Alert Status */}
      <section className="concierge-reminder-card concierge-reminder-hero">
        <div className="concierge-reminder-hero-top">
          <div className="concierge-reminder-heading">
            <span
              className={`concierge-reminder-icon${config.enabled ? ' is-active' : ''}`}
              aria-hidden="true"
            >
              {config.enabled ? <Bell size={16} /> : <BellOff size={16} />}
            </span>
            <div>
              <h3>Voice Hydration Alerts</h3>
              <p>
                Spoken reminders via browser Speech Synthesis while Waterholic
                is open.
              </p>
            </div>
          </div>

          <label className="concierge-switch" aria-label="Enable voice hydration reminders">
            <input
              type="checkbox"
              checked={config.enabled}
              onChange={(e) => {
                triggerMicroHapticTick();
                onToggleEnabled(e.target.checked);
              }}
            />
            <span className="concierge-switch-track" aria-hidden="true">
              <span className="concierge-switch-thumb" />
            </span>
          </label>
        </div>

        <div className="concierge-reminder-status-row">
          <div className="concierge-reminder-meta tabular-nums">
            {config.enabled ? (
              nextAlert ? (
                <>
                  <span className="concierge-reminder-next">
                    Next alert at {formatDateToClock(nextAlert.nextDate)}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Every {config.intervalMinutes} min</span>
                </>
              ) : (
                <span>Enable a time-of-day window or add a clock time</span>
              )
            ) : (
              <span>Schedule paused · Turn on to receive spoken alerts</span>
            )}
            {lastAlertAt && (
              <>
                <span aria-hidden="true">·</span>
                <span>Last spoken {formatDateToClock(lastAlertAt)}</span>
              </>
            )}
          </div>

          <button
            type="button"
            className={`concierge-reminder-test-btn${isSpeaking ? ' is-speaking' : ''}`}
            disabled={!speechSynthesisSupported}
            onClick={() => {
              triggerMicroHapticTick();
              if (isSpeaking) {
                onStopSpeak();
              } else {
                onTestSpeak();
              }
            }}
          >
            {isSpeaking ? (
              <>
                <Square size={12} aria-hidden="true" />
                Stop Voice
              </>
            ) : (
              <>
                <Play size={12} aria-hidden="true" />
                Test Voice
              </>
            )}
          </button>
        </div>
      </section>

      {/* Time-of-Day Windows */}
      <section className="concierge-reminder-card">
        <div className="concierge-reminder-sec-head">
          <div>
            <h4>Time-of-Day Windows</h4>
            <p>
              Choose which parts of the day periodic voice alerts are allowed to
              speak ({enabledWindowCount}/3 active).
            </p>
          </div>
        </div>

        <div className="concierge-window-list">
          {config.windows.map((win) => (
            <div
              key={win.id}
              className={`concierge-window-row${win.enabled ? '' : ' is-disabled'}`}
            >
              <label className="concierge-window-toggle">
                <input
                  type="checkbox"
                  checked={win.enabled}
                  onChange={() => handleToggleWindow(win.id)}
                />
                <span className="concierge-window-icon">
                  {getWindowIcon(win.id)}
                </span>
                <span className="concierge-window-label">{win.label}</span>
              </label>

              <div className="concierge-window-times">
                <input
                  type="time"
                  aria-label={`${win.label} start time`}
                  className="concierge-time-input tabular-nums"
                  value={win.startTime}
                  disabled={!win.enabled}
                  onChange={(e) =>
                    handleWindowTimeChange(win.id, 'startTime', e.target.value)
                  }
                />
                <span className="concierge-time-sep" aria-hidden="true">
                  to
                </span>
                <input
                  type="time"
                  aria-label={`${win.label} end time`}
                  className="concierge-time-input tabular-nums"
                  value={win.endTime}
                  disabled={!win.enabled}
                  onChange={(e) =>
                    handleWindowTimeChange(win.id, 'endTime', e.target.value)
                  }
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Periodic Interval & Specific Clock Times */}
      <section className="concierge-reminder-card">
        <div className="concierge-reminder-sec-head">
          <div>
            <h4>Periodic Frequency</h4>
            <p>How often to speak during your active time-of-day windows.</p>
          </div>
        </div>

        <div
          className="concierge-interval-grid"
          role="group"
          aria-label="Reminder interval"
        >
          {REMINDER_INTERVAL_OPTIONS.map((mins) => (
            <button
              key={mins}
              type="button"
              className={`concierge-interval-btn tabular-nums${
                config.intervalMinutes === mins ? ' is-active' : ''
              }`}
              aria-pressed={config.intervalMinutes === mins}
              onClick={() => {
                triggerMicroHapticTick();
                onUpdateConfig({ ...config, intervalMinutes: mins });
              }}
            >
              {mins >= 60
                ? mins % 60 === 0
                  ? `${mins / 60}h`
                  : `${mins}m`
                : `${mins}m`}
            </button>
          ))}
        </div>

        <div className="concierge-custom-times-block">
          <div className="concierge-custom-times-head">
            <Clock size={13} aria-hidden="true" />
            <span>Exact Clock Alerts (optional)</span>
          </div>

          <form
            className="concierge-custom-time-form"
            onSubmit={handleAddCustomTime}
          >
            <input
              type="time"
              aria-label="Add specific reminder time"
              className="concierge-time-input tabular-nums"
              value={newTimeInput}
              onChange={(e) => setNewTimeInput(e.target.value)}
            />
            <button
              type="submit"
              className="btn-card-secondary concierge-add-time-btn"
              disabled={config.customTimes.includes(newTimeInput)}
            >
              <Plus size={13} aria-hidden="true" />
              Add Time
            </button>
          </form>

          {config.customTimes.length > 0 && (
            <div className="concierge-custom-time-list">
              {config.customTimes.map((timeStr) => (
                <div
                  key={timeStr}
                  className="concierge-custom-time-item tabular-nums"
                >
                  <span>{formatTime24To12(timeStr)}</span>
                  <button
                    type="button"
                    className="concierge-custom-time-remove"
                    aria-label={`Remove ${formatTime24To12(timeStr)} reminder`}
                    onClick={() => handleRemoveCustomTime(timeStr)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Voice Synthesis Settings */}
      <section className="concierge-reminder-card">
        <div className="concierge-reminder-sec-head">
          <div>
            <h4>Voice &amp; Alert Script</h4>
            <p>Customize the browser Speech Synthesis voice and phrasing.</p>
          </div>
          <Volume2 size={15} className="concierge-reminder-sec-icon" aria-hidden="true" />
        </div>

        <div className="concierge-voice-field">
          <label htmlFor="concierge-tts-voice">Browser Voice</label>
          <select
            id="concierge-tts-voice"
            className="concierge-select"
            value={config.voiceURI}
            disabled={!speechSynthesisSupported}
            onChange={(e) =>
              onUpdateConfig({ ...config, voiceURI: e.target.value })
            }
          >
            <option value="">Default System Voice</option>
            {voices.map((voice) => (
              <option key={voice.voiceURI} value={voice.voiceURI}>
                {voice.name} ({voice.lang})
              </option>
            ))}
          </select>
        </div>

        <div className="concierge-voice-sliders">
          <div className="concierge-voice-field">
            <div className="concierge-slider-head">
              <label htmlFor="concierge-tts-rate">Speech Rate</label>
              <span className="tabular-nums">{config.rate.toFixed(1)}×</span>
            </div>
            <input
              id="concierge-tts-rate"
              type="range"
              min={0.8}
              max={1.3}
              step={0.1}
              value={config.rate}
              disabled={!speechSynthesisSupported}
              onChange={(e) =>
                onUpdateConfig({ ...config, rate: Number(e.target.value) })
              }
            />
          </div>

          <div className="concierge-voice-field">
            <div className="concierge-slider-head">
              <label htmlFor="concierge-tts-volume">Volume</label>
              <span className="tabular-nums">
                {Math.round(config.volume * 100)}%
              </span>
            </div>
            <input
              id="concierge-tts-volume"
              type="range"
              min={0.2}
              max={1.0}
              step={0.1}
              value={config.volume}
              disabled={!speechSynthesisSupported}
              onChange={(e) =>
                onUpdateConfig({ ...config, volume: Number(e.target.value) })
              }
            />
          </div>
        </div>

        <label className="concierge-reminder-check">
          <input
            type="checkbox"
            checked={config.includeProgress}
            onChange={(e) =>
              onUpdateConfig({ ...config, includeProgress: e.target.checked })
            }
          />
          <span>Speak my remaining daily water goal with each alert</span>
        </label>

        <div className="concierge-voice-field">
          <label htmlFor="concierge-tts-phrase">
            Custom Alert Phrase (optional)
          </label>
          <input
            id="concierge-tts-phrase"
            type="text"
            maxLength={180}
            className="concierge-input concierge-phrase-input"
            placeholder="Auto-adapts to Morning, Afternoon & Evening if left blank"
            value={config.customMessage}
            onChange={(e) =>
              onUpdateConfig({ ...config, customMessage: e.target.value })
            }
          />
        </div>
      </section>
    </div>
  );
}
