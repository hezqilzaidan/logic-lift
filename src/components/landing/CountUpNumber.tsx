'use client';

import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { cx } from '@/components/ui';
import { useRectVisibility } from './MotionPrimitives';

/** easeOutExpo — fast takeoff, gentle landing. */
const easeOutExpo = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));

/** Splits '100%' into 100 + '%'; non-numeric values are returned untouched. */
function parseValue(value: string): { target: number | null; suffix: string } {
  const match = value.trim().match(/^(\d+(?:[.,]\d+)?)(.*)$/);
  if (!match) return { target: null, suffix: value };
  return { target: Number(match[1].replace(',', '.')), suffix: match[2] };
}

/**
 * Smooth count-up for metric digits. Animates 0 -> target (or `from` -> target
 * for values like 1% -> 100%) over ~1.2s with easeOutExpo once scrolled into
 * view. Renders the final value immediately under reduced motion. Digits use
 * `tabular-nums` so the width never jitters mid-count.
 */
export function CountUpNumber({
  value,
  from = 0,
  duration = 1.2,
  className,
}: {
  value: string;
  from?: number;
  duration?: number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  const { ref, visible } = useRectVisibility<HTMLSpanElement>();
  const started = useRef(false);
  const { target, suffix } = parseValue(value);
  const [display, setDisplay] = useState(reduced || target === null || target <= from ? String(target ?? '') : String(from));

  useEffect(() => {
    if (reduced || target === null || target <= from) return;
    if (!visible || started.current) return;
    started.current = true;
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min((now - start) / (duration * 1000), 1);
      const current = from + (target - from) * easeOutExpo(progress);
      setDisplay(Number.isInteger(target) ? String(Math.round(current)) : current.toFixed(1));
      if (progress < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visible, target, from, duration, reduced]);

  if (target === null) {
    return (
      <span ref={ref} className={cx('tabular-nums', className)}>
        {value}
      </span>
    );
  }

  return (
    <span ref={ref} className={cx('tabular-nums', className)}>
      {display}
      {suffix}
    </span>
  );
}
