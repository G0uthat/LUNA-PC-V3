import React, { useEffect, useMemo, useRef } from 'react';
import lottie, { AnimationItem } from 'lottie-web';
import { LOTTIE_PRESETS, LottieJsonPayload, LumaLottiePreset } from '../data/lottieAnimations';

export interface LottieAnimationViewProps {
  /** Built-in Luma animation preset */
  preset?: LumaLottiePreset;
  /** Optional custom Bodymovin / Lottie JSON payload */
  animationData?: LottieJsonPayload | Record<string, unknown>;
  /** Square viewport size in px (default: 64) */
  size?: number;
  loop?: boolean;
  autoplay?: boolean;
  speed?: number;
  /** Primary title displayed beside or below the animation */
  label?: string;
  /** Secondary helper line displayed under the label */
  caption?: string;
  /** Horizontal (inline) vs vertical (centered) layout */
  layout?: 'inline' | 'stacked';
  ariaLabel?: string;
  className?: string;
}

function cloneLottiePayload(
  payload: LottieJsonPayload | Record<string, unknown>
): Record<string, unknown> {
  if (typeof structuredClone === 'function') {
    return structuredClone(payload) as Record<string, unknown>;
  }
  return JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
}

export const LottieAnimationView: React.FC<LottieAnimationViewProps> = ({
  preset = 'library_loading',
  animationData,
  size = 64,
  loop = true,
  autoplay = true,
  speed = 1,
  label,
  caption,
  layout = 'inline',
  ariaLabel,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const animRef = useRef<AnimationItem | null>(null);

  const sourcePayload = useMemo(
    () => animationData ?? LOTTIE_PRESETS[preset],
    [animationData, preset]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const anim = lottie.loadAnimation({
      container,
      renderer: 'svg',
      loop: prefersReducedMotion ? false : loop,
      autoplay: prefersReducedMotion ? false : autoplay,
      animationData: cloneLottiePayload(sourcePayload),
      rendererSettings: {
        preserveAspectRatio: 'xMidYMid meet',
        progressiveLoad: false,
      },
    });

    anim.setSpeed(speed);

    if (prefersReducedMotion) {
      const restFrame = Math.max(0, Math.round((anim.totalFrames || 60) * 0.35));
      anim.goToAndStop(restFrame, true);
    }

    animRef.current = anim;

    return () => {
      anim.destroy();
      animRef.current = null;
    };
  }, [sourcePayload, loop, autoplay, speed]);

  const effectiveAria = ariaLabel || label || 'Animación de estado';

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={effectiveAria}
      className={`${
        layout === 'stacked'
          ? 'flex flex-col items-center justify-center text-center gap-2.5'
          : 'flex items-center gap-3'
      } ${className}`}
    >
      <div
        ref={containerRef}
        aria-hidden="true"
        style={{ width: size, height: size }}
        className="shrink-0 select-none pointer-events-none"
      />
      {(label || caption) && (
        <div className={layout === 'stacked' ? 'space-y-1 max-w-sm' : 'min-w-0 space-y-0.5'}>
          {label && (
            <div className="text-xs font-semibold text-[var(--luma-ink)] leading-snug">
              {label}
            </div>
          )}
          {caption && (
            <div className="text-[11px] text-[var(--luma-ink-muted)] leading-snug">
              {caption}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
