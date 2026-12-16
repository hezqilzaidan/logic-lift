import type { ReactNode } from 'react';
import { cx } from '@/components/ui';

/**
 * Editorial numbered eyebrow: `01 — ARCHITECTURE` with a short hairline rule.
 * Uses `onDark` for sections placed inside the midnight showcase bands.
 */
export function SectionEyebrow({ number, onDark = false, children }: { number: string; onDark?: boolean; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span
        className={cx(
          'shrink-0 font-mono text-[11px] font-medium uppercase tracking-[0.14em]',
          onDark ? 'text-white/60' : 'text-ink-3',
        )}
      >
        {number} — {children}
      </span>
      <span aria-hidden="true" className={cx('h-px w-12 shrink-0', onDark ? 'bg-white/20' : 'bg-line-strong')} />
    </div>
  );
}
