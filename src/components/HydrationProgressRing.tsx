import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';

interface HydrationProgressRingProps {
  consumedMl: number;
  dailyGoalMl: number;
  selectedCapacityMl?: number;
  interactionSignal?: number;
  size?: number;
  strokeWidth?: number;
  variant?: 'on-primary' | 'surface';
  showTooltipTitle?: boolean;
  /** When provided (e.g. inside a drawer), replays the clockwise sweep when becoming visible */
  isVisible?: boolean;
  /** Optional subtitle rendered inside larger rings (e.g. "GOAL") */
  subLabel?: string;
}

/**
 * Dynamic circular SVG progress indicator displaying the user's daily hydration
 * progress percentage. Uses GSAP to smoothly fill the arc clockwise on hydration
 * updates and plays a celebratory elastic bounce + halo pulse upon hitting 100%.
 */
export function HydrationProgressRing({
  consumedMl,
  dailyGoalMl,
  selectedCapacityMl,
  interactionSignal = 0,
  size = 34,
  strokeWidth,
  variant = 'on-primary',
  showTooltipTitle = true,
  isVisible = true,
  subLabel,
}: HydrationProgressRingProps) {
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const fillCircleRef = useRef<SVGCircleElement | null>(null);
  const pulseCircleRef = useRef<SVGCircleElement | null>(null);
  const pctLabelRef = useRef<HTMLSpanElement | null>(null);

  const prevSignalRef = useRef<number>(interactionSignal);
  const prevVisibleRef = useRef<boolean>(isVisible);
  const animatedPctRef = useRef<number>(0);
  const hasInitializedRef = useRef<boolean>(false);
  const fillTimelineRef = useRef<gsap.core.Timeline | null>(null);

  const safeGoal = Math.max(250, dailyGoalMl || 2500);
  const rawPct = Math.round((Math.max(0, consumedMl) / safeGoal) * 100);
  const pct = Math.min(100, Math.max(0, rawPct));
  const projectedPct = selectedCapacityMl
    ? Math.min(
        100,
        Math.round(((Math.max(0, consumedMl) + selectedCapacityMl) / safeGoal) * 100)
      )
    : pct;

  const [displayPct, setDisplayPct] = useState<number>(pct);

  // SVG circle geometry (36x36 viewBox)
  const effectiveStroke = strokeWidth ?? (size >= 64 ? 3.2 : 3);
  const radius = 14.5;
  const circumference = 2 * Math.PI * radius;
  const projectedOffset = circumference * (1 - projectedPct / 100);
  const hasRefillPreview = Boolean(selectedCapacityMl && projectedPct > pct);

  // GSAP clockwise arc fill & 100% completion bounce
  useEffect(() => {
    const circleEl = fillCircleRef.current;
    const wrapEl = wrapRef.current;
    if (!circleEl || !wrapEl) return;

    const justBecameVisible = isVisible && !prevVisibleRef.current;
    prevVisibleRef.current = isVisible;

    if (!isVisible) return;

    const targetOffset = circumference * (1 - pct / 100);
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    fillTimelineRef.current?.kill();

    if (prefersReducedMotion) {
      gsap.set(circleEl, { strokeDashoffset: targetOffset });
      animatedPctRef.current = pct;
      hasInitializedRef.current = true;
      setDisplayPct(pct);
      return;
    }

    const fromPct =
      !hasInitializedRef.current || justBecameVisible
        ? 0
        : animatedPctRef.current;
    const fromOffset = circumference * (1 - fromPct / 100);
    const reachedFullNow = pct >= 100 && fromPct < 100;
    const delta = Math.abs(pct - fromPct);

    // Ensure starting offset is applied before tweening clockwise
    if (!hasInitializedRef.current || justBecameVisible) {
      gsap.set(circleEl, { strokeDashoffset: fromOffset });
      setDisplayPct(Math.round(fromPct));
    }
    hasInitializedRef.current = true;

    if (delta === 0) {
      gsap.set(circleEl, { strokeDashoffset: targetOffset });
      animatedPctRef.current = pct;
      setDisplayPct(pct);
      return;
    }

    const duration = Math.min(0.95, Math.max(0.42, 0.36 + (delta / 100) * 0.54));
    const counterProxy = { value: fromPct };

    const tl = gsap.timeline({
      onComplete: () => {
        animatedPctRef.current = pct;
        setDisplayPct(pct);
      },
    });

    // Smooth clockwise arc sweep
    tl.to(
      circleEl,
      {
        strokeDashoffset: targetOffset,
        duration,
        ease: reachedFullNow ? 'power3.out' : 'power2.out',
      },
      0
    );

    // Sync percentage readout smoothly with the sweeping arc
    tl.to(
      counterProxy,
      {
        value: pct,
        duration,
        ease: reachedFullNow ? 'power3.out' : 'power2.out',
        onUpdate: () => {
          animatedPctRef.current = counterProxy.value;
          setDisplayPct(Math.round(counterProxy.value));
        },
      },
      0
    );

    // Subtle celebratory bounce + expanding ring halo when hitting 100%
    if (reachedFullNow) {
      const bounceAt = Math.max(0.18, duration - 0.08);
      tl.to(
        wrapEl,
        {
          scale: 1.13,
          duration: 0.16,
          ease: 'power2.out',
        },
        bounceAt
      ).to(wrapEl, {
        scale: 1,
        duration: 0.56,
        ease: 'elastic.out(1.15, 0.42)',
        onComplete: () => {
          gsap.set(wrapEl, { clearProps: 'transform' });
        },
      });

      if (pctLabelRef.current) {
        tl.fromTo(
          pctLabelRef.current,
          { scale: 1 },
          {
            scale: 1.16,
            duration: 0.15,
            ease: 'power2.out',
            yoyo: true,
            repeat: 1,
          },
          bounceAt
        );
      }

      if (pulseCircleRef.current) {
        tl.fromTo(
          pulseCircleRef.current,
          {
            scale: 1,
            opacity: 0.72,
            transformOrigin: '50% 50%',
          },
          {
            scale: 1.24,
            opacity: 0,
            duration: 0.65,
            ease: 'power2.out',
          },
          bounceAt
        );
      }
    }

    fillTimelineRef.current = tl;

    return () => {
      tl.kill();
    };
  }, [pct, isVisible, circumference]);

  // Crisp GSAP pulse on configurator interaction
  useEffect(() => {
    if (interactionSignal === prevSignalRef.current) return;
    prevSignalRef.current = interactionSignal;

    const el = wrapRef.current;
    if (!el || typeof window === 'undefined') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    gsap.killTweensOf(el, 'scale');
    gsap
      .timeline({
        onComplete: () => {
          gsap.set(el, { clearProps: 'transform' });
        },
      })
      .to(el, {
        scale: 1.15,
        duration: 0.14,
        ease: 'power2.out',
      })
      .to(el, {
        scale: 1,
        duration: 0.28,
        ease: 'back.out(2.2)',
      });
  }, [interactionSignal]);

  const titleText = showTooltipTitle
    ? `Daily hydration: ${pct}% (${consumedMl.toLocaleString()} / ${safeGoal.toLocaleString()} ml)${
        hasRefillPreview && selectedCapacityMl
          ? ` · +1 refill (${selectedCapacityMl} ml) reaches ${projectedPct}%`
          : ''
      }`
    : undefined;

  const isLarge = size >= 64;
  const pctFontSize = isLarge
    ? Math.max(15, Math.round(size * 0.21))
    : Math.max(9.5, Math.round(size * 0.27));

  return (
    <span
      ref={wrapRef}
      className={`hydration-ring-wrap hydration-ring--${variant}${
        pct >= 100 ? ' is-complete' : ''
      }${isLarge ? ' is-large' : ''}`}
      style={{ width: size, height: size }}
      title={titleText}
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={`Daily hydration progress ${pct} percent`}
    >
      <svg
        className="hydration-ring-svg"
        viewBox="0 0 36 36"
        width={size}
        height={size}
        aria-hidden="true"
      >
        {/* Expanding 100% completion celebration halo */}
        <circle
          ref={pulseCircleRef}
          className="hydration-ring-pulse"
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          strokeWidth={Math.max(1.6, effectiveStroke - 0.8)}
          opacity={0}
        />

        {/* Base track */}
        <circle
          className="hydration-ring-track"
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          strokeWidth={Math.max(2.4, effectiveStroke - 0.2)}
        />

        {/* Subtle projected refill arc for currently selected bottle capacity */}
        {hasRefillPreview && (
          <circle
            className="hydration-ring-projected"
            cx="18"
            cy="18"
            r={radius}
            fill="none"
            strokeWidth={Math.max(2.4, effectiveStroke - 0.2)}
            strokeDasharray={circumference}
            strokeDashoffset={projectedOffset}
            strokeLinecap="round"
            transform="rotate(-90 18 18)"
          />
        )}

        {/* Active daily hydration progress arc (GSAP-driven clockwise fill) */}
        <circle
          ref={fillCircleRef}
          className="hydration-ring-fill"
          cx="18"
          cy="18"
          r={radius}
          fill="none"
          strokeWidth={effectiveStroke}
          strokeDasharray={circumference}
          strokeDashoffset={circumference}
          strokeLinecap="round"
          transform="rotate(-90 18 18)"
        />
      </svg>
      <span className="hydration-ring-center">
        <span
          ref={pctLabelRef}
          className="hydration-ring-pct tabular-nums"
          style={{ fontSize: `${pctFontSize}px` }}
        >
          {displayPct}%
        </span>
        {isLarge && subLabel && (
          <span className="hydration-ring-sublabel">{subLabel}</span>
        )}
      </span>
    </span>
  );
}
