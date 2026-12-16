'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { X } from 'lucide-react';
import type { Token, TokenKind } from '@/lib/highlight';
import type { RiskTier, Severity } from '@/lib/types';

/** Shared look of every lucide icon in the studio. */
export const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const;
export const ICON_LG = { ...ICON, size: 18 } as const;

export const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ');

// ---- buttons -------------------------------------------------------------------------------------

type Variant = 'primary' | 'secondary' | 'ghost';
type Size = 'sm' | 'md';

const VARIANT: Record<Variant, string> = {
  primary: 'bg-primary text-primary-fg hover:opacity-90',
  secondary: 'border border-line bg-canvas text-ink hover:bg-subtle',
  ghost: 'text-ink-2 hover:bg-subtle hover:text-ink',
};

const SIZE: Record<Size, string> = {
  sm: 'h-8 px-2.5 text-[13px]',
  md: 'h-9 px-3.5 text-sm',
};

const buttonClass = (variant: Variant, size: Size, className?: string): string =>
  cx(
    'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition-colors disabled:pointer-events-none disabled:opacity-50',
    VARIANT[variant],
    SIZE[size],
    className,
  );

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export function Button({ variant = 'secondary', size = 'md', className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={buttonClass(variant, size, className)} {...rest} />;
}

export function LinkButton({
  href,
  variant = 'secondary',
  size = 'md',
  className,
  children,
  onClick,
}: {
  href: string;
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <Link href={href} onClick={onClick} className={buttonClass(variant, size, className)}>
      {children}
    </Link>
  );
}

export function IconButton({ label, className, children, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-ink-2 transition-colors hover:bg-subtle hover:text-ink disabled:pointer-events-none disabled:opacity-50',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ---- semantic colour -----------------------------------------------------------------------------

export type Tone = 'critical' | 'warning' | 'safe' | 'neutral';

export const SEVERITY_TONE: Record<Severity, Tone> = { critical: 'critical', high: 'warning', medium: 'neutral', low: 'neutral' };
export const TIER_TONE: Record<RiskTier, Tone> = { critical: 'critical', high: 'warning', medium: 'neutral', low: 'safe' };

const BADGE: Record<Tone, string> = {
  critical: 'bg-critical-soft text-critical-ink',
  warning: 'bg-warning-soft text-warning-ink',
  safe: 'bg-safe-soft text-safe-ink',
  neutral: 'bg-subtle text-ink-2',
};

const DOT: Record<Tone, string> = {
  critical: 'bg-critical',
  warning: 'bg-warning',
  safe: 'bg-safe',
  neutral: 'bg-ink-3',
};

export function Badge({ tone = 'neutral', className, children }: { tone?: Tone; className?: string; children: ReactNode }) {
  return <span className={cx('inline-flex h-5 shrink-0 items-center rounded px-1.5 text-[11px] font-medium leading-none', BADGE[tone], className)}>{children}</span>;
}

/** A risk dot. Colour is never the only signal: the label is exposed as a tooltip and to screen readers. */
export function Dot({ tone, label, className }: { tone: Tone; label: string; className?: string }) {
  return (
    <span title={label} className={cx('inline-block h-2 w-2 shrink-0 rounded-full', DOT[tone], className)}>
      <span className="sr-only">{label}</span>
    </span>
  );
}

// ---- segmented control ---------------------------------------------------------------------------

export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; count?: number }>;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cx('inline-flex rounded-md border border-line bg-subtle p-0.5', className)}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cx(
              'inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded px-2.5 text-[13px] font-medium transition-colors',
              active ? 'bg-canvas text-ink ring-1 ring-line' : 'text-ink-2 hover:text-ink',
            )}
          >
            {option.label}
            {option.count !== undefined && <span className="tabular-nums text-ink-3">{option.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ---- select --------------------------------------------------------------------------------------

/** A native select with its label in front: the platform handles keyboard, touch and dark mode. */
export function Select<T extends string>({
  label,
  value,
  onChange,
  options,
  mono,
}: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string }>;
  mono?: boolean;
}) {
  return (
    <label className="flex min-w-0 items-center gap-2 text-[13px] text-ink-2">
      <span className="shrink-0">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as T)}
        className={cx('h-8 min-w-0 max-w-[18rem] rounded-md border border-line bg-canvas px-2 text-ink', mono ? 'font-mono text-xs' : 'text-[13px]')}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

// ---- modal ---------------------------------------------------------------------------------------

/** A native dialog: focus is trapped and Escape closes it without extra code. */
export function Modal({ open, onClose, title, closeLabel, children }: { open: boolean; onClose: () => void; title: string; closeLabel: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className="w-[min(34rem,calc(100vw-2rem))] rounded-lg border border-line bg-canvas p-0 text-ink shadow-pop backdrop:bg-black/40"
    >
      {open && (
        <div>
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <h2 id={titleId} className="text-base font-semibold">
              {title}
            </h2>
            <IconButton label={closeLabel} onClick={onClose}>
              <X {...ICON} />
            </IconButton>
          </div>
          <div className="p-6">{children}</div>
        </div>
      )}
    </dialog>
  );
}

// ---- small pieces --------------------------------------------------------------------------------

export function Logo({ size = 24, invert = false }: { size?: number; invert?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect width="24" height="24" rx="5" fill={invert ? '#FFFFFF' : 'var(--primary)'} />
      <path
        d="M8 10.5 12 6.5l4 4M7 14.25h10M7 17.75h10"
        stroke={invert ? '#0B1224' : 'var(--primary-fg)'}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** The plain-language sentence that accompanies every technical finding. */
export function Explain({ label, children }: { label: string; children: ReactNode }) {
  return (
    <p className="text-[13px] leading-5 text-ink-2">
      <span className="font-medium text-ink">{label}: </span>
      {children}
    </p>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="px-6 py-10 text-center text-sm text-ink-3">{children}</p>;
}

/** Title row of a view. The one primary action of the view goes in as a child. */
export function PageHeader({ title, meta, children }: { title: string; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line px-6 py-4">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
        {meta && <p className="mt-0.5 text-[13px] text-ink-2">{meta}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

const TOKEN_CLASS: Partial<Record<TokenKind, string>> = {
  keyword: 'tok-keyword',
  string: 'tok-string',
  number: 'tok-number',
  comment: 'tok-comment',
  variable: 'tok-variable',
  markup: 'tok-markup',
};

/** One highlighted line of code. */
export function Tokens({ tokens }: { tokens: Token[] | undefined }) {
  return (
    <>
      {tokens?.map((token, index) => (
        <span key={index} className={TOKEN_CLASS[token.kind]}>
          {token.text}
        </span>
      ))}
    </>
  );
}
