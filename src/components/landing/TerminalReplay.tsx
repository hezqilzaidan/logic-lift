'use client';

import { useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { LandingCopy } from './copy';

interface ScriptLine {
  kind: 'cmd' | 'ok' | 'warn';
  /** Leading symbol for ok/warn lines (✓ / !). */
  glyph: string;
  text: string;
  /** Trailing muted segment (paths / timings), rendered in slate. */
  dim?: string;
  /** ms per typed character */
  speed: number;
  /** pause after the line completes */
  pause: number;
}

const SCRIPT: ScriptLine[] = [
  { kind: 'cmd', glyph: '', text: 'npx logiclift audit ./pos-cashier-php --target nextjs', speed: 30, pause: 480 },
  { kind: 'ok', glyph: '✓', text: 'Parsed 5 files, 14 functions, 5 database sinks', dim: 'in 140ms', speed: 7, pause: 420 },
  { kind: 'warn', glyph: '!', text: '4 critical vulnerabilities', dim: '(index.php, checkout.php)', speed: 7, pause: 560 },
  { kind: 'ok', glyph: '✓', text: 'Extracted 4 hidden business rules', dim: 'from discount_rules.php', speed: 7, pause: 420 },
  { kind: 'ok', glyph: '✓', text: 'Generated parameterized Next.js + Prisma migration', speed: 7, pause: 420 },
  { kind: 'ok', glyph: '✓', text: 'Behavioral parity verified: 12/12 test cases matched', speed: 7, pause: 420 },
  { kind: 'cmd', glyph: '', text: 'logiclift open --studio', speed: 40, pause: 0 },
];

const PROMPT = '~ > ';

const FALLBACK_LINE: ScriptLine = { kind: 'cmd', glyph: '', text: '', speed: 0, pause: 0 };

/** Full display string of a script line (body + muted tail). */
const fullText = (line: ScriptLine) => (line.dim ? `${line.text} ${line.dim}` : line.text);

/**
 * Splits a typed prefix of the display string into its colored segments:
 * glyph (✓ emerald / ! amber), body text, and the muted slate tail.
 */
function LineSegments({ line, typed }: { line: ScriptLine; typed: string }) {
  const body = typed.length <= line.text.length ? typed : line.text;
  const dim = typed.length > line.text.length ? typed.slice(line.text.length + 1) : '';
  return (
    <>
      {line.glyph && (
        <span className={line.kind === 'ok' ? 'text-[#4ADE80]' : 'text-[#FBBF24]'}>{line.glyph} </span>
      )}
      <span
        className={
          line.kind === 'ok' ? 'text-[#E2E8F0]' : line.kind === 'warn' ? 'text-[#FDE68A]' : 'text-[#F8FAFC]'
        }
      >
        {body}
      </span>
      {line.dim && <span className="text-[#94A3B8]">{dim ? ` ${dim}` : ''}</span>}
    </>
  );
}

interface TelemetryRow {
  label: string;
  value: string;
  pill: string;
  dot: string;
  /** Lights up once this many script lines have completed. */
  step: number;
}

/** Right pane: live audit telemetry synced to the terminal typing progress. */
function TelemetryPane({ copy, step }: { copy: LandingCopy; step: number }) {
  const t = copy.hero.terminal.telemetry;
  const rows: TelemetryRow[] = [
    {
      label: t.scopeLabel,
      value: t.scopeValue,
      pill: 'border-white/10 bg-white/[0.05] text-zinc-300',
      dot: 'bg-zinc-300',
      step: 1,
    },
    {
      label: t.securityLabel,
      value: t.securityValue,
      pill: 'border-rose-400/25 bg-rose-400/10 text-rose-300',
      dot: 'bg-rose-400',
      step: 2,
    },
    {
      label: t.businessLabel,
      value: t.businessValue,
      pill: 'border-amber-400/25 bg-amber-400/10 text-amber-300',
      dot: 'bg-amber-400',
      step: 3,
    },
    {
      label: t.parityLabel,
      value: t.parityValue,
      pill: 'border-emerald-400/25 bg-emerald-400/10 text-emerald-300',
      dot: 'bg-emerald-400',
      step: 5,
    },
  ];
  return (
    <div className="flex flex-col justify-between border-t border-white/[0.07] bg-white/[0.02] p-5 md:border-l md:border-t-0">
      <div className="flex flex-col gap-3">
        {rows.map((row) => {
          const active = step >= row.step;
          return (
            <div
              key={row.label}
              className={`flex items-center justify-between gap-3 transition-opacity duration-500 ease-out ${
                active ? 'opacity-100' : 'opacity-35'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 font-mono text-[11px] tracking-tight text-zinc-400">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 shrink-0 rounded-full transition-colors duration-500 ${
                    active ? row.dot : 'bg-zinc-700'
                  }`}
                />
                <span className="truncate">{row.label}</span>
              </span>
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-[10.5px] leading-4 ${row.pill}`}
              >
                {row.value}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-5 flex items-center gap-2 border-t border-white/[0.07] pt-3.5 font-mono text-[11px] text-zinc-400">
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]"
        />
        <span>{t.target}</span>
        <span className="ml-auto text-emerald-300">{t.ready}</span>
      </div>
    </div>
  );
}

/**
 * A scripted CLI replay in a dark workbench window: character-by-character
 * typing, a blinking block cursor, a replay button, and a live telemetry pane
 * that illuminates each audit stage as its terminal line completes.
 * Respects `prefers-reduced-motion` by revealing the whole transcript instantly.
 */
export function TerminalReplay({ copy }: { copy: LandingCopy }) {
  const [runId, setRunId] = useState(0);
  const [lines, setLines] = useState<string[]>([]);
  const [current, setCurrent] = useState('');
  const [finished, setFinished] = useState(false);
  const [step, setStep] = useState(0);
  const timers = useRef<number[]>([]);

  useEffect(() => {
    const reduced = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setLines(SCRIPT.map(fullText));
      setCurrent('');
      setFinished(true);
      setStep(SCRIPT.length);
      return;
    }

    let cancelled = false;
    const schedule = (fn: () => void, ms: number) => {
      const id = window.setTimeout(fn, ms);
      timers.current.push(id);
    };

    setLines([]);
    setCurrent('');
    setFinished(false);
    setStep(0);

    const typeLine = (index: number) => {
      if (cancelled) return;
      if (index >= SCRIPT.length) {
        schedule(() => {
          if (!cancelled) setFinished(true);
        }, 60);
        return;
      }
      const target = SCRIPT[index];
      const full = fullText(target);
      for (let char = 1; char <= full.length; char += 1) {
        schedule(() => {
          if (!cancelled) setCurrent(full.slice(0, char));
        }, char * target.speed);
      }
      schedule(
        () => {
          if (cancelled) return;
          setLines((previous) => [...previous, full]);
          setCurrent('');
          setStep(index + 1);
          schedule(() => typeLine(index + 1), target.pause);
        },
        full.length * target.speed + 40,
      );
    };

    schedule(() => typeLine(0), 350);

    return () => {
      cancelled = true;
      for (const id of timers.current) window.clearTimeout(id);
      timers.current = [];
    };
  }, [runId]);

  return (
    <figure
      aria-label={copy.hero.terminal.windowTitle}
      className="overflow-hidden rounded-[16px] border border-white/[0.08] bg-[#0B0E14]"
    >
      {/* window chrome: dots + title on the left, subtle replay on the right */}
      <div className="flex h-10 items-center justify-between border-b border-white/[0.07] px-4">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex items-center gap-1.5" aria-hidden="true">
            <span className="h-3 w-3 rounded-full bg-zinc-600" />
            <span className="h-3 w-3 rounded-full bg-zinc-700" />
            <span className="h-3 w-3 rounded-full bg-zinc-700" />
          </div>
          <figcaption className="truncate font-mono text-[11px] tracking-tight text-zinc-400">
            {copy.hero.terminal.windowTitle}
          </figcaption>
        </div>
        <button
          type="button"
          onClick={() => setRunId((id) => id + 1)}
          aria-label={copy.hero.terminal.replay}
          title={copy.hero.terminal.replay}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 font-mono text-[11px] text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-200"
        >
          <RotateCcw size={12} strokeWidth={1.75} aria-hidden="true" />
          <span>{copy.hero.terminal.replayShort}</span>
        </button>
      </div>

      {/* two-pane synchronized body */}
      <div className="grid md:grid-cols-[1.45fr_0.95fr]">
        {/* left: crisp high-contrast transcript */}
        <div className="min-h-[208px] p-5 font-mono text-[12.5px] leading-6" aria-live="off">
          {lines.map((line, index) => {
            const spec = SCRIPT[index] ?? FALLBACK_LINE;
            return (
              <div key={`${index}-${line}`} className="whitespace-pre-wrap break-words">
                {spec.kind === 'cmd' && <span className="text-[#64748B]">{PROMPT}</span>}
                <LineSegments line={spec} typed={line} />
              </div>
            );
          })}
          {!finished && (
            <div className="whitespace-pre-wrap break-words">
              {(SCRIPT[lines.length] ?? FALLBACK_LINE).kind === 'cmd' && (
                <span className="text-[#64748B]">{PROMPT}</span>
              )}
              <LineSegments line={SCRIPT[lines.length] ?? FALLBACK_LINE} typed={current} />
              <span className="terminal-cursor ml-px inline-block h-[13px] w-[7px] translate-y-[2px] bg-zinc-300" aria-hidden="true" />
            </div>
          )}
          {finished && (
            <div>
              <span className="text-[#64748B]">{PROMPT}</span>
              <span className="terminal-cursor ml-px inline-block h-[13px] w-[7px] translate-y-[2px] bg-zinc-300" aria-hidden="true" />
            </div>
          )}
        </div>

        {/* right: live audit telemetry */}
        <TelemetryPane copy={copy} step={step} />
      </div>
    </figure>
  );
}
