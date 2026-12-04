import { useState } from 'react';
import { Bell, BellRing, Check, Shield, Snowflake } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import type { UserProfile } from '../types/profile';
import {
  activateStreakFreezeInCloud,
  saveHydrationReminderSettingsInCloud,
} from '../services/firestoreCommerceSuite';

interface HydrationRemindersCardProps {
  profile: UserProfile;
  todayDateKey: string;
  streakDays: number;
  onUpdateProfile: (next: UserProfile) => void;
  onShowToast?: (message: string) => void;
}

const INTERVAL_OPTIONS: Array<{ value: 60 | 90 | 120; label: string }> = [
  { value: 60, label: 'Every 60m' },
  { value: 90, label: 'Every 90m' },
  { value: 120, label: 'Every 2h' },
];

export function HydrationRemindersCard({
  profile,
  todayDateKey,
  streakDays,
  onUpdateProfile,
  onShowToast,
}: HydrationRemindersCardProps) {
  const { user } = useAuth();
  const [savingReminder, setSavingReminder] = useState(false);
  const [freezing, setFreezing] = useState(false);

  const enabled = Boolean(profile.reminderEnabled);
  const interval = profile.reminderIntervalMinutes ?? 90;
  const startHour = profile.reminderStartHour ?? 8;
  const endHour = profile.reminderEndHour ?? 20;
  const freezesRemaining = profile.streakFreezesRemaining ?? 2;
  const isFreezeActiveToday = profile.streakFreezeActiveDate === todayDateKey;

  const commitReminderSettings = async (next: {
    reminderEnabled: boolean;
    reminderIntervalMinutes: 60 | 90 | 120;
    reminderStartHour: number;
    reminderEndHour: number;
  }) => {
    onUpdateProfile({
      ...profile,
      ...next,
    });
    if (
      next.reminderEnabled &&
      typeof window !== 'undefined' &&
      'Notification' in window &&
      Notification.permission === 'default'
    ) {
      try {
        await Notification.requestPermission();
      } catch {
        // Fallback to in-app toast reminders seamlessly
      }
    }
    if (user) {
      setSavingReminder(true);
      try {
        await saveHydrationReminderSettingsInCloud(user, next);
      } finally {
        setSavingReminder(false);
      }
    }
    onShowToast?.(
      next.reminderEnabled
        ? `Smart sip reminders active every ${next.reminderIntervalMinutes}m (${next.reminderStartHour}:00–${next.reminderEndHour}:00).`
        : 'Hydration reminders paused.'
    );
  };

  const handleActivateStreakFreeze = async () => {
    if (isFreezeActiveToday) {
      onShowToast?.('Your Glacier Streak Freeze is already protecting today.');
      return;
    }
    if (freezesRemaining <= 0) {
      onShowToast?.('No streak freezes left this month — refer a friend to earn more.');
      return;
    }
    const nextRemaining = Math.max(0, freezesRemaining - 1);
    setFreezing(true);
    try {
      onUpdateProfile({
        ...profile,
        streakFreezesRemaining: nextRemaining,
        streakFreezeActiveDate: todayDateKey,
      });
      if (user) {
        await activateStreakFreezeInCloud(user, todayDateKey, nextRemaining);
      }
      onShowToast?.(
        `Glacier Streak Freeze active for today! Your ${streakDays}-day streak is protected.`
      );
    } finally {
      setFreezing(false);
    }
  };

  return (
    <div
      className="profile-card hydration-reminders-card"
      data-testid="hydration-reminders-card"
    >
      <div className="profile-card-head">
        <div>
          <h3>Smart Sip Reminders &amp; Streak Freeze</h3>
          <p className="profile-muted">
            Gentle daytime nudges and Glacier Elite streak protection.
          </p>
        </div>
        <button
          type="button"
          className={`reminder-toggle-pill${enabled ? ' is-on' : ''}`}
          disabled={savingReminder}
          aria-pressed={enabled}
          data-testid="toggle-hydration-reminders-btn"
          onClick={() =>
            void commitReminderSettings({
              reminderEnabled: !enabled,
              reminderIntervalMinutes: interval,
              reminderStartHour: startHour,
              reminderEndHour: endHour,
            })
          }
        >
          {enabled ? (
            <>
              <BellRing size={13} aria-hidden="true" />
              On
            </>
          ) : (
            <>
              <Bell size={13} aria-hidden="true" />
              Off
            </>
          )}
        </button>
      </div>

      <div className="reminder-controls-row">
        <div className="reminder-intervals" role="group" aria-label="Reminder cadence">
          {INTERVAL_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`sub-cadence-pill${interval === opt.value ? ' is-active' : ''}`}
              onClick={() =>
                void commitReminderSettings({
                  reminderEnabled: true,
                  reminderIntervalMinutes: opt.value,
                  reminderStartHour: startHour,
                  reminderEndHour: endHour,
                })
              }
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="reminder-window-selects">
          <label className="reminder-hour-label">
            <span>From</span>
            <select
              aria-label="Reminder start hour"
              value={startHour}
              onChange={(e) =>
                void commitReminderSettings({
                  reminderEnabled: enabled,
                  reminderIntervalMinutes: interval,
                  reminderStartHour: Number(e.target.value),
                  reminderEndHour: endHour,
                })
              }
            >
              {[6, 7, 8, 9, 10, 11].map((h) => (
                <option key={h} value={h}>
                  {h}:00 AM
                </option>
              ))}
            </select>
          </label>
          <label className="reminder-hour-label">
            <span>To</span>
            <select
              aria-label="Reminder end hour"
              value={endHour}
              onChange={(e) =>
                void commitReminderSettings({
                  reminderEnabled: enabled,
                  reminderIntervalMinutes: interval,
                  reminderStartHour: startHour,
                  reminderEndHour: Number(e.target.value),
                })
              }
            >
              {[18, 19, 20, 21, 22].map((h) => (
                <option key={h} value={h}>
                  {h - 12}:00 PM
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Glacier Elite Streak Freeze Row */}
      <div
        className={`streak-freeze-box${isFreezeActiveToday ? ' is-active' : ''}`}
      >
        <div className="streak-freeze-info">
          <span className="streak-freeze-icon" aria-hidden="true">
            {isFreezeActiveToday ? <Shield size={15} /> : <Snowflake size={15} />}
          </span>
          <div>
            <strong>
              Glacier Streak Freeze{' '}
              <span className="tabular-nums">({freezesRemaining} left)</span>
            </strong>
            <p className="profile-muted">
              {isFreezeActiveToday
                ? `Active today — your ${streakDays}-day hydration streak is locked safe.`
                : 'Busy travel day? Shield your streak without resetting your medal chain.'}
            </p>
          </div>
        </div>
        <button
          type="button"
          className={
            isFreezeActiveToday ? 'btn-card-ghost' : 'btn-card-secondary'
          }
          disabled={freezing || isFreezeActiveToday || freezesRemaining <= 0}
          data-testid="activate-streak-freeze-btn"
          onClick={() => void handleActivateStreakFreeze()}
        >
          {isFreezeActiveToday ? (
            <>
              <Check size={12} aria-hidden="true" />
              Protected
            </>
          ) : freezing ? (
            'Shielding...'
          ) : (
            'Use Freeze'
          )}
        </button>
      </div>
    </div>
  );
}
