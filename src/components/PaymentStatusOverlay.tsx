import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { Lock } from 'lucide-react';

export type PaymentAnimationStage = 'idle' | 'processing' | 'success';

interface PaymentStatusOverlayProps {
  stage: PaymentAnimationStage;
  methodLabel: string;
  amountFormatted: string;
  orderNumber?: string;
  onSuccessComplete: () => void;
}

const PROCESSING_STEPS = [
  'Connecting to payment gateway',
  'Authorizing payment method',
  'Verifying order details',
];

const SPARK_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315];

export function PaymentStatusOverlay({
  stage,
  methodLabel,
  amountFormatted,
  orderNumber,
  onSuccessComplete,
}: PaymentStatusOverlayProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const progressFillRef = useRef<HTMLDivElement | null>(null);
  const onCompleteRef = useRef(onSuccessComplete);
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    onCompleteRef.current = onSuccessComplete;
  }, [onSuccessComplete]);

  // Cycle subtle processing status caption while awaiting payment SDK response
  useEffect(() => {
    if (stage !== 'processing') {
      setStepIdx(0);
      return;
    }
    const t1 = window.setTimeout(() => setStepIdx(1), 480);
    const t2 = window.setTimeout(() => setStepIdx(2), 1100);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [stage]);

  // GSAP choreography for Payment Processing -> Success Confirmation Transition
  useLayoutEffect(() => {
    if (stage === 'idle' || !overlayRef.current) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion) {
      if (stage === 'success') {
        const timer = window.setTimeout(() => {
          onCompleteRef.current();
        }, 700);
        return () => window.clearTimeout(timer);
      }
      return;
    }

    const ctx = gsap.context(() => {
      if (stage === 'processing') {
        // Entrance of full-drawer processing overlay
        gsap.fromTo(
          overlayRef.current,
          { opacity: 0 },
          { opacity: 1, duration: 0.22, ease: 'power2.out' }
        );
        gsap.fromTo(
          '.payment-overlay-card',
          { opacity: 0, y: 14, scale: 0.96 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: 0.32,
            ease: 'power3.out',
          }
        );

        // Counter-rotating precision orbital rings (compositor-only)
        gsap.to('.payment-ring-outer', {
          rotation: 360,
          transformOrigin: '50% 50%',
          duration: 1.55,
          repeat: -1,
          ease: 'none',
        });
        gsap.to('.payment-ring-inner', {
          rotation: -360,
          transformOrigin: '50% 50%',
          duration: 2.3,
          repeat: -1,
          ease: 'none',
        });

        // Soft breathing ambient halo
        gsap.fromTo(
          '.payment-orb-halo',
          { scale: 0.9, opacity: 0.42 },
          {
            scale: 1.18,
            opacity: 0.14,
            duration: 1.15,
            repeat: -1,
            yoyo: true,
            ease: 'sine.inOut',
          }
        );

        // Smooth liquid progress sweep
        if (progressFillRef.current) {
          gsap.fromTo(
            progressFillRef.current,
            { scaleX: 0.08 },
            { scaleX: 0.84, duration: 1.4, ease: 'power2.out' }
          );
        }
      } else if (stage === 'success') {
        const tl = gsap.timeline({
          onComplete: () => {
            onCompleteRef.current();
          },
        });

        // Finish progress bar cleanly
        if (progressFillRef.current) {
          tl.to(
            progressFillRef.current,
            { scaleX: 1, duration: 0.18, ease: 'power2.out' },
            0
          );
        }

        // Morph processing emblem into luminous emerald success disc
        tl.fromTo(
          '.payment-success-disc',
          { scale: 0.45, opacity: 0 },
          {
            scale: 1,
            opacity: 1,
            duration: 0.42,
            ease: 'back.out(2.2)',
          },
          0.04
        );

        // Self-drawing SVG checkmark path
        tl.fromTo(
          '.payment-check-path',
          { strokeDashoffset: 56 },
          {
            strokeDashoffset: 0,
            duration: 0.36,
            ease: 'power2.out',
          },
          0.16
        );

        // Expanding ripple halo
        tl.fromTo(
          '.payment-burst-ring',
          { scale: 0.82, opacity: 0.65 },
          {
            scale: 1.85,
            opacity: 0,
            duration: 0.64,
            ease: 'power2.out',
          },
          0.14
        );

        // Crisp geometric spark ticks radiating outward
        const sparks = gsap.utils.toArray<HTMLElement>('.payment-spark-dot');
        sparks.forEach((spark, idx) => {
          const rad = (SPARK_ANGLES[idx % SPARK_ANGLES.length] * Math.PI) / 180;
          const dist = 48;
          tl.fromTo(
            spark,
            { x: 0, y: 0, scale: 0.5, opacity: 0.95 },
            {
              x: Math.cos(rad) * dist,
              y: Math.sin(rad) * dist,
              scale: 0,
              opacity: 0,
              duration: 0.56,
              ease: 'power3.out',
            },
            0.16
          );
        });

        // Stagger confirmation copy
        tl.fromTo(
          '.payment-success-copy',
          { y: 12, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.34,
            stagger: 0.07,
            ease: 'power3.out',
          },
          0.24
        );

        // Brief readable hold, then smoothly transition out into the confirmed receipt
        tl.to(
          '.payment-overlay-card',
          {
            opacity: 0,
            y: -10,
            scale: 0.98,
            duration: 0.26,
            ease: 'power2.in',
          },
          '+=0.78'
        ).to(
          overlayRef.current,
          {
            opacity: 0,
            duration: 0.2,
            ease: 'power2.in',
          },
          '-=0.14'
        );
      }
    }, overlayRef);

    return () => ctx.revert();
  }, [stage]);

  if (stage === 'idle') return null;

  return (
    <div
      ref={overlayRef}
      className={`payment-overlay${stage === 'success' ? ' is-success' : ''}`}
      role="status"
      aria-live="polite"
      aria-busy={stage === 'processing'}
    >
      <div className="payment-overlay-card">
        <div className="payment-orb-stage" aria-hidden="true">
          {stage === 'processing' ? (
            <>
              <span className="payment-orb-halo" />
              <svg
                className="payment-orb-svg"
                viewBox="0 0 96 96"
                width="96"
                height="96"
                fill="none"
              >
                <circle
                  cx="48"
                  cy="48"
                  r="42"
                  stroke="currentColor"
                  strokeOpacity="0.14"
                  strokeWidth="2.5"
                />
                <circle
                  className="payment-ring-outer"
                  cx="48"
                  cy="48"
                  r="42"
                  stroke="currentColor"
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeDasharray="78 188"
                />
                <circle
                  className="payment-ring-inner"
                  cx="48"
                  cy="48"
                  r="31"
                  stroke="currentColor"
                  strokeOpacity="0.55"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeDasharray="46 150"
                />
              </svg>
              <span className="payment-orb-center">
                <Lock size={20} strokeWidth={2.2} />
              </span>
            </>
          ) : (
            <>
              <span className="payment-burst-ring" />
              {SPARK_ANGLES.map((angle) => (
                <span key={angle} className="payment-spark-dot" />
              ))}
              <div className="payment-success-disc">
                <svg
                  width="34"
                  height="34"
                  viewBox="0 0 36 36"
                  fill="none"
                >
                  <path
                    className="payment-check-path"
                    d="M8.5 18.8L15 25.2L27.8 11.5"
                    stroke="#ffffff"
                    strokeWidth="3.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray="56"
                    strokeDashoffset="0"
                  />
                </svg>
              </div>
            </>
          )}
        </div>

        {stage === 'processing' ? (
          <div className="payment-copy-block">
            <h3 className="payment-overlay-title">Payment Processing</h3>
            <p className="payment-overlay-sub">
              {PROCESSING_STEPS[stepIdx]}
            </p>
            <div className="payment-overlay-meta tabular-nums">
              <span>{methodLabel}</span>
              <span aria-hidden="true">·</span>
              <strong>{amountFormatted}</strong>
            </div>
            <div className="payment-progress-track" aria-hidden="true">
              <div ref={progressFillRef} className="payment-progress-fill" />
            </div>
          </div>
        ) : (
          <div className="payment-copy-block">
            <h3 className="payment-overlay-title payment-success-copy">
              Payment Confirmed
            </h3>
            <p className="payment-overlay-sub payment-success-copy">
              {orderNumber
                ? `Order #${orderNumber} verified and queued for dispatch`
                : 'Your order is verified and queued for dispatch'}
            </p>
            <div className="payment-overlay-meta payment-success-copy tabular-nums">
              <span>{methodLabel}</span>
              <span aria-hidden="true">·</span>
              <strong>{amountFormatted}</strong>
            </div>
            <div className="payment-progress-track" aria-hidden="true">
              <div
                ref={progressFillRef}
                className="payment-progress-fill is-success"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
