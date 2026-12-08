import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  Clock,
  Cloud,
  Package,
  Truck,
} from 'lucide-react';

export type OrderStatusStep = 1 | 2 | 3 | 4;

export interface OrderStatusStageMeta {
  step: OrderStatusStep;
  label: string;
  shortLabel: string;
}

export const ACTIVE_ORDER_STAGES: readonly OrderStatusStageMeta[] = [
  { step: 1, label: 'Processing', shortLabel: 'Processing' },
  { step: 2, label: 'Shipped', shortLabel: 'Shipped' },
  { step: 3, label: 'Out for Delivery', shortLabel: 'Out for Delivery' },
  { step: 4, label: 'Delivered', shortLabel: 'Delivered' },
] as const;

interface OrderStatusTrackerProps {
  orderNumber: string;
  statusStep: OrderStatusStep;
  compact?: boolean;
  isCloudSynced?: boolean;
}

function renderStageIcon(
  step: OrderStatusStep,
  isCompletedPast: boolean,
  size: number
) {
  if (isCompletedPast) {
    return <Check size={size} strokeWidth={2.5} aria-hidden="true" />;
  }
  switch (step) {
    case 1:
      return <Clock size={size} aria-hidden="true" />;
    case 2:
      return <Package size={size} aria-hidden="true" />;
    case 3:
      return <Truck size={size} aria-hidden="true" />;
    case 4:
      return <CheckCircle2 size={size} aria-hidden="true" />;
  }
}

export function OrderStatusTracker({
  orderNumber,
  statusStep,
  compact = false,
  isCloudSynced = false,
}: OrderStatusTrackerProps) {
  const prevRef = useRef<{ orderNumber: string; step: OrderStatusStep }>({
    orderNumber,
    step: statusStep,
  });
  const [cloudUpdatedStep, setCloudUpdatedStep] =
    useState<OrderStatusStep | null>(null);
  const [pulseKey, setPulseKey] = useState(0);

  // Detect live cloud status transitions for this order and play a subtle animation
  useEffect(() => {
    const prev = prevRef.current;
    if (prev.orderNumber === orderNumber && prev.step !== statusStep) {
      setCloudUpdatedStep(statusStep);
      setPulseKey((k) => k + 1);
      prevRef.current = { orderNumber, step: statusStep };

      const timer = window.setTimeout(() => {
        setCloudUpdatedStep(null);
      }, 2800);
      return () => window.clearTimeout(timer);
    }

    prevRef.current = { orderNumber, step: statusStep };
    return undefined;
  }, [orderNumber, statusStep]);

  const progressPct =
    ((Math.max(1, Math.min(4, statusStep)) - 1) /
      (ACTIVE_ORDER_STAGES.length - 1)) *
    100;
  const currentStage =
    ACTIVE_ORDER_STAGES.find((s) => s.step === statusStep) ??
    ACTIVE_ORDER_STAGES[0];
  const iconSize = compact ? 13 : 14;

  return (
    <div
      className={`visual-status-tracker${compact ? ' is-compact' : ''}${cloudUpdatedStep !== null ? ' is-cloud-updated' : ''}`}
      role="group"
      aria-label={`Order #${orderNumber} status: ${currentStage.label}`}
      data-testid={`order-status-tracker-${orderNumber}`}
    >
      <AnimatePresence>
        {cloudUpdatedStep !== null && (
          <motion.div
            key={`cloud-pill-${pulseKey}`}
            className="visual-status-cloud-toast"
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: -5, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.96 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <Cloud size={11} aria-hidden="true" />
            <span>
              {isCloudSynced ? 'Cloud update:' : 'Status updated:'}{' '}
              <strong>{currentStage.label}</strong>
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="visual-status-steps" role="list">
        {/* Background track & spring-animated progress rail */}
        <div className="visual-status-rail" aria-hidden="true">
          <motion.div
            className={`visual-status-rail-fill${statusStep === 4 ? ' is-delivered' : ''}`}
            initial={false}
            animate={{ width: `${progressPct}%` }}
            transition={{
              type: 'spring',
              stiffness: 240,
              damping: 26,
              mass: 0.85,
            }}
          />
        </div>

        {ACTIVE_ORDER_STAGES.map((stage) => {
          const isDone = stage.step <= statusStep;
          const isCurrent = stage.step === statusStep;
          const isCompletedPast = stage.step < statusStep;
          const isJustUpdated = cloudUpdatedStep === stage.step;

          return (
            <div
              key={stage.step}
              role="listitem"
              aria-current={isCurrent ? 'step' : undefined}
              className={`visual-status-node${isDone ? ' is-done' : ''}${isCurrent ? ' is-current' : ''}${stage.step === 4 && isDone ? ' is-delivered' : ''}`}
            >
              <motion.span
                className="visual-status-icon-wrap"
                animate={
                  isJustUpdated
                    ? { scale: [1, 1.24, 0.95, 1.06, 1] }
                    : { scale: isCurrent ? 1.05 : 1 }
                }
                transition={
                  isJustUpdated
                    ? { duration: 0.62, ease: [0.22, 1, 0.36, 1] }
                    : { type: 'spring', stiffness: 320, damping: 24 }
                }
              >
                {/* Live pulsing halo for active in-progress stage */}
                {isCurrent && statusStep < 4 && (
                  <span
                    className="visual-status-active-pulse"
                    aria-hidden="true"
                  />
                )}

                {/* Expanding ripple ring when a cloud status update arrives */}
                <AnimatePresence>
                  {isJustUpdated && (
                    <motion.span
                      key={`ripple-${pulseKey}`}
                      className="visual-status-cloud-ripple"
                      aria-hidden="true"
                      initial={{ scale: 0.8, opacity: 0.8 }}
                      animate={{ scale: 1.95, opacity: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.85, ease: 'easeOut' }}
                    />
                  )}
                </AnimatePresence>

                <span className="visual-status-icon-core">
                  {renderStageIcon(stage.step, isCompletedPast, iconSize)}
                </span>
              </motion.span>

              <span className="visual-status-label">
                {compact ? stage.shortLabel : stage.label}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
