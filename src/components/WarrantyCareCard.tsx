import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Circle,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { triggerMicroHapticTick } from '../utils/hapticFeedback';

interface CareTask {
  id: string;
  label: string;
  interval: string;
  done: boolean;
}

interface RegisteredBottle {
  id: string;
  productName: string;
  serialCode: string;
  registeredAt: string;
  coverageLabel: string;
  tasks: CareTask[];
}

const STORAGE_KEY = 'wh_care_registry_v1';

const DEFAULT_TASKS = (): CareTask[] => [
  { id: 'rinse', label: 'Warm soapy rinse & lid threads', interval: 'Daily', done: false },
  { id: 'gasket', label: 'Inspect & sanitize silicone gasket', interval: 'Weekly', done: false },
  { id: 'descale', label: 'Deep descale with baking soda soak', interval: 'Monthly', done: false },
];

function loadRegistry(): RegisteredBottle[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RegisteredBottle[]) : [];
  } catch {
    return [];
  }
}

function saveRegistry(entries: RegisteredBottle[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

export function WarrantyCareCard() {
  const [entries, setEntries] = useState<RegisteredBottle[]>(() => loadRegistry());
  const [formOpen, setFormOpen] = useState<boolean>(false);
  const [bottleName, setBottleName] = useState<string>('');
  const [serialCode, setSerialCode] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    saveRegistry(entries);
  }, [entries]);

  const handleRegister = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = bottleName.trim();
    const cleanSerial = serialCode.trim().toUpperCase();
    if (cleanName.length < 2) {
      setErrorMsg('Enter your bottle or vessel name.');
      return;
    }
    if (cleanSerial.length < 4) {
      setErrorMsg('Enter at least 4 characters for the base serial/SKU code.');
      return;
    }
    setErrorMsg(null);
    const next: RegisteredBottle = {
      id: `reg_${Date.now()}`,
      productName: cleanName.slice(0, 64),
      serialCode: cleanSerial.slice(0, 24),
      registeredAt: new Date().toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
      coverageLabel: 'Lifetime Thermal Warranty',
      tasks: DEFAULT_TASKS(),
    };
    triggerMicroHapticTick();
    setEntries((prev) => [next, ...prev]);
    setBottleName('');
    setSerialCode('');
    setFormOpen(false);
  };

  const toggleTask = (entryId: string, taskId: string) => {
    triggerMicroHapticTick();
    setEntries((prev) =>
      prev.map((entry) =>
        entry.id !== entryId
          ? entry
          : {
              ...entry,
              tasks: entry.tasks.map((t) =>
                t.id === taskId ? { ...t, done: !t.done } : t
              ),
            }
      )
    );
  };

  const removeEntry = (entryId: string) => {
    triggerMicroHapticTick();
    setEntries((prev) => prev.filter((entry) => entry.id !== entryId));
  };

  return (
    <div
      className="warranty-care-card"
      data-testid="warranty-care-card"
    >
      <div className="warranty-care-head">
        <div>
          <span className="warranty-care-eyebrow">
            <ShieldCheck size={13} aria-hidden="true" /> Lifetime Coverage
          </span>
          <h4>Warranty Registry &amp; Care Schedule</h4>
        </div>
        <button
          type="button"
          className="warranty-add-btn"
          data-testid="warranty-register-toggle"
          onClick={() => {
            triggerMicroHapticTick();
            setFormOpen((v) => !v);
            setErrorMsg(null);
          }}
        >
          <Plus size={13} aria-hidden="true" />
          {formOpen ? 'Cancel' : 'Register Bottle'}
        </button>
      </div>

      {formOpen && (
        <form
          className="warranty-form"
          onSubmit={handleRegister}
          data-testid="warranty-register-form"
        >
          <input
            type="text"
            placeholder="Bottle name (e.g., Glacier Summit 750ml)"
            value={bottleName}
            onChange={(e) => setBottleName(e.target.value)}
            aria-label="Bottle name"
            data-testid="warranty-name-input"
          />
          <input
            type="text"
            placeholder="Base serial / SKU (e.g., WH-2026-AX91)"
            value={serialCode}
            onChange={(e) => setSerialCode(e.target.value)}
            aria-label="Base serial or SKU code"
            data-testid="warranty-serial-input"
          />
          {errorMsg && <p className="warranty-error">{errorMsg}</p>}
          <button
            type="submit"
            className="warranty-submit-btn"
            data-testid="warranty-submit-btn"
          >
            Activate Warranty
          </button>
        </form>
      )}

      {entries.length === 0 ? (
        <div className="warranty-empty">
          <Sparkles size={15} aria-hidden="true" />
          <p>
            Register your Waterholic gear to activate lifetime thermal coverage
            and track gasket &amp; descaling care routines.
          </p>
        </div>
      ) : (
        <div className="warranty-list">
          {entries.map((entry) => {
            const doneCount = entry.tasks.filter((t) => t.done).length;
            const pct = Math.round((doneCount / entry.tasks.length) * 100);
            return (
              <article key={entry.id} className="warranty-entry">
                <div className="warranty-entry-top">
                  <div>
                    <strong>{entry.productName}</strong>
                    <div className="warranty-meta tabular-nums">
                      <span>{entry.serialCode}</span>
                      <span>•</span>
                      <span className="is-active-badge">{entry.coverageLabel}</span>
                      <span>•</span>
                      <span>Since {entry.registeredAt}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="warranty-delete-btn"
                    aria-label={`Remove ${entry.productName} from registry`}
                    onClick={() => removeEntry(entry.id)}
                  >
                    <Trash2 size={13} aria-hidden="true" />
                  </button>
                </div>

                <div className="warranty-care-progress">
                  <div className="warranty-care-bar">
                    <span style={{ width: `${pct}%` }} />
                  </div>
                  <span className="tabular-nums">
                    {doneCount}/{entry.tasks.length} care tasks
                  </span>
                </div>

                <ul className="warranty-tasks">
                  {entry.tasks.map((task) => (
                    <li key={task.id}>
                      <button
                        type="button"
                        className={task.done ? 'is-done' : ''}
                        aria-pressed={task.done}
                        onClick={() => toggleTask(entry.id, task.id)}
                      >
                        {task.done ? (
                          <CheckCircle2 size={14} aria-hidden="true" />
                        ) : (
                          <Circle size={14} aria-hidden="true" />
                        )}
                        <span className="warranty-task-label">{task.label}</span>
                        <span className="warranty-task-interval">{task.interval}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
