import { useCallback, useEffect, useMemo, useRef } from 'react';
import gsap from 'gsap';
import { Award, Droplets, Flame, Sparkles, Trophy, X } from 'lucide-react';
import { triggerMicroHapticTick } from '../utils/hapticFeedback';

export interface AchievementCelebration {
  id: string;
  eyebrow: string;
  title: string;
  subtitle: string;
  tierLabel?: string;
  consumedMl: number;
  dailyGoalMl: number;
  streakDays: number;
  badgeTitles?: string[];
}

interface AchievementUnlockedOverlayProps {
  celebration: AchievementCelebration | null;
  onDismiss: () => void;
  onViewMedals: () => void;
}

type ConfettiShape = 'ribbon' | 'circle' | 'diamond' | 'droplet';

interface ConfettiPieceSpec {
  id: number;
  origin: 'center' | 'left' | 'right';
  shape: ConfettiShape;
  color: string;
  width: number;
  height: number;
  apexX: number;
  apexY: number;
  swayX: number;
  fallY: number;
  rotZ: number;
  rotX: number;
  rotY: number;
  delay: number;
  burstDur: number;
  fallDur: number;
}

const CONFETTI_PALETTE = [
  '#38BDF8', // Glacial Sky
  '#0EA5E9', // Pure Cyan
  '#6366F1', // Cobalt Indigo
  '#F59E0B', // Sunlit Gold
  '#FBBF24', // Warm Amber
  '#34D399', // Mint Spring
  '#F472B6', // Rose Quartz
  '#E0F2FE', // Frost White
];

const SHAPES: ConfettiShape[] = ['ribbon', 'ribbon', 'circle', 'diamond', 'droplet'];

function createConfettiSpecs(seed: number): ConfettiPieceSpec[] {
  // Deterministic lightweight PRNG so each celebration has a lively, balanced distribution
  let state = (seed ^ 0x9e3779b9) >>> 0;
  const rand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 0xffffffff;
  };

  const pieces: ConfettiPieceSpec[] = [];
  const total = 64;

  for (let i = 0; i < total; i += 1) {
    const origin: ConfettiPieceSpec['origin'] =
      i < 26 ? 'center' : i < 45 ? 'left' : 'right';
    const shape = SHAPES[Math.floor(rand() * SHAPES.length)];
    const color = CONFETTI_PALETTE[Math.floor(rand() * CONFETTI_PALETTE.length)];

    let width = 8 + rand() * 6;
    let height = shape === 'ribbon' ? 14 + rand() * 10 : width;
    if (shape === 'droplet') {
      width = 9 + rand() * 4;
      height = 13 + rand() * 5;
    }

    let apexX = 0;
    let apexY = 0;
    let delay = 0;

    if (origin === 'center') {
      const angle = rand() * Math.PI * 2;
      const speed = 120 + rand() * 260;
      apexX = Math.cos(angle) * speed;
      apexY = Math.sin(angle) * speed - (90 + rand() * 110);
      delay = rand() * 0.14;
    } else if (origin === 'left') {
      apexX = 140 + rand() * 320;
      apexY = -(180 + rand() * 260);
      delay = 0.08 + rand() * 0.24;
    } else {
      apexX = -(140 + rand() * 320);
      apexY = -(180 + rand() * 260);
      delay = 0.08 + rand() * 0.24;
    }

    pieces.push({
      id: i,
      origin,
      shape,
      color,
      width: Math.round(width),
      height: Math.round(height),
      apexX: Math.round(apexX),
      apexY: Math.round(apexY),
      swayX: Math.round((rand() - 0.5) * 160),
      fallY: Math.round(320 + rand() * 360),
      rotZ: Math.round((rand() > 0.5 ? 1 : -1) * (240 + rand() * 520)),
      rotX: Math.round((rand() > 0.5 ? 1 : -1) * (180 + rand() * 420)),
      rotY: Math.round((rand() > 0.5 ? 1 : -1) * (180 + rand() * 420)),
      delay,
      burstDur: 0.62 + rand() * 0.34,
      fallDur: 1.55 + rand() * 0.95,
    });
  }

  return pieces;
}

export function AchievementUnlockedOverlay({
  celebration,
  onDismiss,
  onViewMedals,
}: AchievementUnlockedOverlayProps) {
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const confettiLayerRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLDivElement | null>(null);
  const dismissingRef = useRef<boolean>(false);
  const confettiTimelineRef = useRef<gsap.core.Timeline | null>(null);

  const confettiSpecs = useMemo(() => {
    if (!celebration) return [];
    let hash = 2166136261;
    for (let i = 0; i < celebration.id.length; i += 1) {
      hash ^= celebration.id.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return createConfettiSpecs(hash >>> 0);
  }, [celebration]);

  const launchConfettiBurst = useCallback(() => {
    const layer = confettiLayerRef.current;
    if (!layer) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReducedMotion) return;

    confettiTimelineRef.current?.kill();
    const nodes = layer.querySelectorAll<HTMLElement>('[data-confetti-idx]');
    const tl = gsap.timeline();

    nodes.forEach((node) => {
      const idx = Number(node.dataset.confettiIdx);
      const spec = confettiSpecs[idx];
      if (!spec) return;

      gsap.set(node, {
        x: 0,
        y: 0,
        scale: 0,
        opacity: 0,
        rotation: 0,
        rotationX: 0,
        rotationY: 0,
      });

      // Phase 1: Celebratory upward / radial cannon burst
      tl.to(
        node,
        {
          x: spec.apexX,
          y: spec.apexY,
          scale: 1,
          opacity: 1,
          rotation: spec.rotZ * 0.45,
          rotationX: spec.rotX * 0.45,
          rotationY: spec.rotY * 0.45,
          duration: spec.burstDur,
          ease: 'power3.out',
        },
        spec.delay
      );

      // Phase 2: Gravity flutter drift & smooth fade-out
      tl.to(
        node,
        {
          x: spec.apexX + spec.swayX,
          y: spec.apexY + spec.fallY,
          rotation: spec.rotZ,
          rotationX: spec.rotX,
          rotationY: spec.rotY,
          opacity: 0,
          duration: spec.fallDur,
          ease: 'sine.in',
        },
        spec.delay + spec.burstDur * 0.78
      );
    });

    confettiTimelineRef.current = tl;
  }, [confettiSpecs]);

  const animateClose = useCallback(
    (afterClose: () => void) => {
      if (dismissingRef.current) return;
      dismissingRef.current = true;

      const overlay = overlayRef.current;
      const card = cardRef.current;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (!overlay || !card || prefersReducedMotion) {
        afterClose();
        return;
      }

      gsap
        .timeline({
          onComplete: () => {
            afterClose();
          },
        })
        .to(card, {
          y: 16,
          scale: 0.94,
          opacity: 0,
          duration: 0.22,
          ease: 'power2.in',
        })
        .to(
          overlay,
          {
            opacity: 0,
            duration: 0.2,
            ease: 'power2.in',
          },
          0.04
        );
    },
    []
  );

  useEffect(() => {
    if (!celebration) return;
    dismissingRef.current = false;
    triggerMicroHapticTick();

    const overlay = overlayRef.current;
    if (!overlay) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const ctx = gsap.context(() => {
      if (prefersReducedMotion) {
        gsap.fromTo(
          overlay,
          { opacity: 0 },
          { opacity: 1, duration: 0.2, ease: 'power1.out' }
        );
        return;
      }

      const tl = gsap.timeline();

      tl.fromTo(
        overlay,
        { opacity: 0 },
        { opacity: 1, duration: 0.26, ease: 'power2.out' }
      )
        .fromTo(
          '.achievement-card',
          { y: 36, scale: 0.9, opacity: 0 },
          { y: 0, scale: 1, opacity: 1, duration: 0.48, ease: 'back.out(1.45)' },
          0.06
        )
        .fromTo(
          '.achievement-ring-1',
          { scale: 0.35, opacity: 0.78 },
          { scale: 2.15, opacity: 0, duration: 1.05, ease: 'power2.out' },
          0.14
        )
        .fromTo(
          '.achievement-ring-2',
          { scale: 0.35, opacity: 0.55 },
          { scale: 2.6, opacity: 0, duration: 1.25, ease: 'power2.out' },
          0.26
        )
        .fromTo(
          '.achievement-emblem',
          { scale: 0, rotation: -18 },
          { scale: 1, rotation: 0, duration: 0.58, ease: 'back.out(1.85)' },
          0.14
        )
        .fromTo(
          '.achievement-emblem-shine',
          { xPercent: -160, opacity: 0 },
          { xPercent: 180, opacity: 0.85, duration: 0.75, ease: 'power2.inOut' },
          0.42
        )
        .fromTo(
          '.achievement-stagger',
          { y: 14, opacity: 0 },
          {
            y: 0,
            opacity: 1,
            duration: 0.36,
            stagger: 0.06,
            ease: 'power2.out',
          },
          0.28
        );
    }, overlay);

    launchConfettiBurst();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        animateClose(onDismiss);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      confettiTimelineRef.current?.kill();
      confettiTimelineRef.current = null;
      ctx.revert();
    };
  }, [celebration, launchConfettiBurst, animateClose, onDismiss]);

  if (!celebration) return null;

  const safeGoal = Math.max(500, celebration.dailyGoalMl);
  const pct = Math.min(
    999,
    Math.round((celebration.consumedMl / safeGoal) * 100)
  );

  return (
    <div
      ref={overlayRef}
      className="achievement-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="achievement-unlocked-title"
      aria-describedby="achievement-unlocked-subtitle"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          animateClose(onDismiss);
        }
      }}
    >
      {/* GSAP Confetti Celebration Stage */}
      <div
        ref={confettiLayerRef}
        className="achievement-confetti-layer"
        aria-hidden="true"
      >
        {confettiSpecs.map((spec) => (
          <span
            key={spec.id}
            data-confetti-idx={spec.id}
            className={`achievement-confetti-piece is-origin-${spec.origin} is-shape-${spec.shape}`}
            style={{
              width: `${spec.width}px`,
              height: `${spec.height}px`,
              backgroundColor: spec.color,
            }}
          />
        ))}
      </div>

      {/* Achievement Unlocked Card */}
      <div ref={cardRef} className="achievement-card">
        <button
          type="button"
          className="achievement-close-btn"
          aria-label="Close achievement celebration"
          onClick={() => animateClose(onDismiss)}
        >
          <X size={17} aria-hidden="true" />
        </button>

        <div className="achievement-emblem-stage" aria-hidden="true">
          <span className="achievement-ring achievement-ring-1" />
          <span className="achievement-ring achievement-ring-2" />
          <div className="achievement-emblem">
            <span className="achievement-emblem-shine" />
            <Trophy size={32} className="achievement-emblem-trophy" />
            <span className="achievement-emblem-drop">
              <Droplets size={13} />
            </span>
          </div>
        </div>

        <p className="achievement-eyebrow achievement-stagger">
          {celebration.eyebrow}
        </p>

        <h2
          id="achievement-unlocked-title"
          className="achievement-title achievement-stagger"
        >
          {celebration.title}
        </h2>

        <p
          id="achievement-unlocked-subtitle"
          className="achievement-subtitle achievement-stagger"
        >
          {celebration.subtitle}
        </p>

        {celebration.badgeTitles && celebration.badgeTitles.length > 0 && (
          <div className="achievement-unlocked-list achievement-stagger">
            <Award size={14} aria-hidden="true" />
            <span>
              Unlocked: {celebration.badgeTitles.join(' · ')}
            </span>
          </div>
        )}

        <div className="achievement-metrics achievement-stagger tabular-nums">
          <div className="achievement-metric">
            <span>Today&apos;s Intake</span>
            <strong>{celebration.consumedMl.toLocaleString()} ml</strong>
          </div>
          <div className="achievement-metric">
            <span>Daily Target</span>
            <strong>{pct}%</strong>
          </div>
          <div className="achievement-metric">
            <span>Active Streak</span>
            <strong>
              <Flame size={13} aria-hidden="true" />
              {celebration.streakDays}{' '}
              {celebration.streakDays === 1 ? 'Day' : 'Days'}
            </strong>
          </div>
        </div>

        <div className="achievement-actions achievement-stagger">
          <button
            type="button"
            className="btn btn-primary achievement-primary-btn"
            onClick={() => animateClose(onDismiss)}
          >
            Keep Hydrating
          </button>
          <button
            type="button"
            className="btn btn-ghost achievement-secondary-btn"
            onClick={() => animateClose(onViewMedals)}
          >
            <Award size={15} aria-hidden="true" />
            View Medals
          </button>
          <button
            type="button"
            className="achievement-replay-btn"
            aria-label="Replay celebratory confetti"
            title="Replay confetti"
            onClick={() => {
              triggerMicroHapticTick();
              launchConfettiBurst();
            }}
          >
            <Sparkles size={15} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
