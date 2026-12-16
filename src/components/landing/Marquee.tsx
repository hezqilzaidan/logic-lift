'use client';

import { Fragment } from 'react';
import { cx } from '@/components/ui';
import type { LandingCopy } from './copy';

type Tone = 'safe' | 'info' | 'warning' | 'critical';

const TONE_DOT: Record<Tone, string> = {
  safe: 'bg-[#059669]',
  info: 'bg-[#2563EB]',
  warning: 'bg-[#D97706]',
  critical: 'bg-[#E11D48]',
};

/**
 * Slow infinite capability marquee with edge fade masks. Pauses on hover;
 * `prefers-reduced-motion` freezes it via the global motion rules.
 */
export function CapabilityMarquee({ copy }: { copy: LandingCopy }) {
  const items = copy.marquee.items;

  const track = (ariaHidden: boolean) => (
    <div aria-hidden={ariaHidden || undefined} className="flex shrink-0 items-center gap-10 pr-10">
      {items.map((item, index) => (
        <Fragment key={`${item.text}-${index}`}>
          <span className="flex items-center gap-2.5 whitespace-nowrap font-mono text-[12px] text-ink-2">
            <span className={cx('h-1.5 w-1.5 shrink-0 rounded-full', TONE_DOT[item.tone])} aria-hidden="true" />
            {item.text}
          </span>
          <span className="h-1 w-1 shrink-0 rounded-full bg-zinc-300 dark:bg-zinc-700" aria-hidden="true" />
        </Fragment>
      ))}
    </div>
  );

  return (
    <section
      aria-label={copy.marquee.label}
      data-nav-theme="light"
      className="relative overflow-hidden border-y border-zinc-200 bg-canvas py-3 dark:border-zinc-800"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 z-10 w-16 bg-gradient-to-r from-canvas to-transparent sm:w-28"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 right-0 z-10 w-16 bg-gradient-to-l from-canvas to-transparent sm:w-28"
      />
      <div className="marquee flex w-max">
        {track(false)}
        {track(true)}
      </div>
    </section>
  );
}
