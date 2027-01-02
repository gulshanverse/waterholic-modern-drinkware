import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Car,
  CheckCircle2,
  Droplets,
  Ruler,
  Scale,
  X,
  XCircle,
} from 'lucide-react';
import { triggerMicroHapticTick } from '../utils/hapticFeedback';

export interface BottleSizeSpec {
  id: string;
  label: string;
  ml: number;
  oz: number;
  heightMm: number;
  diameterMm: number;
  emptyWeightG: number;
  cupHolderFit: boolean;
  refillsFor2L: number;
  bestFor: string;
  accent: string;
}

const SIZE_SPECS: readonly BottleSizeSpec[] = [
  {
    id: '350ml',
    label: '350 ml',
    ml: 350,
    oz: 12,
    heightMm: 168,
    diameterMm: 68,
    emptyWeightG: 210,
    cupHolderFit: true,
    refillsFor2L: 6,
    bestFor: 'Espresso runs, pocket carry & kids',
    accent: '#38bdf8',
  },
  {
    id: '500ml',
    label: '500 ml',
    ml: 500,
    oz: 17,
    heightMm: 215,
    diameterMm: 70,
    emptyWeightG: 275,
    cupHolderFit: true,
    refillsFor2L: 4,
    bestFor: 'Commute, lectures & light gym sessions',
    accent: '#0ea5e9',
  },
  {
    id: '750ml',
    label: '750 ml',
    ml: 750,
    oz: 25,
    heightMm: 258,
    diameterMm: 72,
    emptyWeightG: 345,
    cupHolderFit: true,
    refillsFor2L: 3,
    bestFor: 'Daily desk driver & all-day errands',
    accent: '#14b8a6',
  },
  {
    id: '1000ml',
    label: '1.0 L',
    ml: 1000,
    oz: 34,
    heightMm: 276,
    diameterMm: 86,
    emptyWeightG: 430,
    cupHolderFit: false,
    refillsFor2L: 2,
    bestFor: 'Trail days, sports & long shifts',
    accent: '#f97316',
  },
  {
    id: '1500ml',
    label: '1.5 L',
    ml: 1500,
    oz: 50,
    heightMm: 302,
    diameterMm: 98,
    emptyWeightG: 560,
    cupHolderFit: false,
    refillsFor2L: 2,
    bestFor: 'Road trips & full-day outdoor hikes',
    accent: '#8b5cf6',
  },
  {
    id: '2000ml',
    label: '2.0 L',
    ml: 2000,
    oz: 68,
    heightMm: 328,
    diameterMm: 112,
    emptyWeightG: 710,
    cupHolderFit: false,
    refillsFor2L: 1,
    bestFor: 'Base camp, studio desk & full-day goal',
    accent: '#0284c7',
  },
] as const;

interface BottleSizeGuideModalProps {
  open: boolean;
  onClose: () => void;
  initialSizeLabel?: string;
}

export function BottleSizeGuideModal({
  open,
  onClose,
  initialSizeLabel,
}: BottleSizeGuideModalProps) {
  const [unit, setUnit] = useState<'metric' | 'imperial'>('metric');
  const [activeId, setActiveId] = useState<string>('750ml');

  useEffect(() => {
    if (!open || !initialSizeLabel) return;
    const norm = initialSizeLabel.toLowerCase();
    const match = SIZE_SPECS.find(
      (s) =>
        norm.includes(String(s.ml)) ||
        norm.includes(`${s.oz}oz`) ||
        norm.includes(`${s.oz} oz`) ||
        norm.includes(s.label.toLowerCase())
    );
    if (match) setActiveId(match.id);
  }, [open, initialSizeLabel]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const active =
    SIZE_SPECS.find((s) => s.id === activeId) ?? SIZE_SPECS[2];

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="size-guide-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="size-guide-title"
          data-testid="bottle-size-guide-modal"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onClick={onClose}
        >
          <motion.div
            className="size-guide-panel"
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.97 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="size-guide-head">
              <div>
                <p className="size-guide-eyebrow">Precision Sizing</p>
                <h2 id="size-guide-title">Bottle Size &amp; Cup-Holder Guide</h2>
              </div>
              <div className="size-guide-head-actions">
                <div className="size-guide-unit-toggle" role="group" aria-label="Measurement unit">
                  <button
                    type="button"
                    aria-pressed={unit === 'metric'}
                    className={unit === 'metric' ? 'is-active' : ''}
                    onClick={() => {
                      triggerMicroHapticTick();
                      setUnit('metric');
                    }}
                  >
                    ml / mm
                  </button>
                  <button
                    type="button"
                    aria-pressed={unit === 'imperial'}
                    className={unit === 'imperial' ? 'is-active' : ''}
                    onClick={() => {
                      triggerMicroHapticTick();
                      setUnit('imperial');
                    }}
                  >
                    oz / in
                  </button>
                </div>
                <button
                  type="button"
                  className="size-guide-close"
                  aria-label="Close size guide"
                  data-testid="size-guide-close"
                  onClick={onClose}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="size-guide-stage" aria-label="Visual silhouette scale comparison">
              {SIZE_SPECS.map((spec) => {
                const isSelected = spec.id === active.id;
                const heightPct = Math.round((spec.heightMm / 340) * 100);
                const widthPx = Math.round((spec.diameterMm / 112) * 58);
                return (
                  <button
                    key={spec.id}
                    type="button"
                    className={`size-guide-bottle-col${isSelected ? ' is-selected' : ''}`}
                    style={{ '--spec-accent': spec.accent } as React.CSSProperties}
                    aria-pressed={isSelected}
                    data-testid={`size-guide-option-${spec.id}`}
                    onClick={() => {
                      triggerMicroHapticTick();
                      setActiveId(spec.id);
                    }}
                  >
                    <div className="size-guide-silhouette-wrap">
                      <div
                        className="size-guide-silhouette"
                        style={{
                          height: `${heightPct}%`,
                          width: `${widthPx}px`,
                        }}
                      >
                        <span className="size-guide-cap" />
                        <span className="size-guide-body" />
                      </div>
                    </div>
                    <span className="size-guide-col-label tabular-nums">
                      {unit === 'metric' ? spec.label : `${spec.oz} oz`}
                    </span>
                  </button>
                );
              })}
            </div>

            <div
              className="size-guide-detail"
              style={{ '--spec-accent': active.accent } as React.CSSProperties}
            >
              <div className="size-guide-detail-head">
                <strong>
                  {unit === 'metric' ? active.label : `${active.oz} oz`}
                </strong>
                <span>{active.bestFor}</span>
              </div>

              <div className="size-guide-metrics">
                <div className="size-guide-metric">
                  <Ruler size={14} aria-hidden="true" />
                  <div>
                    <span>Height × Dia</span>
                    <strong className="tabular-nums">
                      {unit === 'metric'
                        ? `${active.heightMm} × ${active.diameterMm} mm`
                        : `${(active.heightMm / 25.4).toFixed(1)} × ${(active.diameterMm / 25.4).toFixed(1)} in`}
                    </strong>
                  </div>
                </div>
                <div className="size-guide-metric">
                  <Scale size={14} aria-hidden="true" />
                  <div>
                    <span>Empty Weight</span>
                    <strong className="tabular-nums">
                      {unit === 'metric'
                        ? `${active.emptyWeightG} g`
                        : `${(active.emptyWeightG / 28.3495).toFixed(1)} oz`}
                    </strong>
                  </div>
                </div>
                <div className="size-guide-metric">
                  <Droplets size={14} aria-hidden="true" />
                  <div>
                    <span>Refills for 2L Goal</span>
                    <strong className="tabular-nums">
                      {active.refillsFor2L} refill{active.refillsFor2L === 1 ? '' : 's'}/day
                    </strong>
                  </div>
                </div>
                <div className="size-guide-metric">
                  <Car size={14} aria-hidden="true" />
                  <div>
                    <span>72mm Cup Holder</span>
                    <strong
                      className={
                        active.cupHolderFit ? 'is-fit-yes' : 'is-fit-no'
                      }
                    >
                      {active.cupHolderFit ? (
                        <>
                          <CheckCircle2 size={12} aria-hidden="true" /> Fits
                        </>
                      ) : (
                        <>
                          <XCircle size={12} aria-hidden="true" /> Wide base
                        </>
                      )}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
