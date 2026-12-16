'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, LoaderCircle, Play } from 'lucide-react';
import { Badge, Button, Explain, ICON, Segmented, cx, type Tone } from '@/components/ui';
import { useStudio } from '@/lib/store';
import { runCase, summarize } from '@/lib/tester';
import type { Json, Outcome, ParityCase, ParityResult, ParityStatus, ProjectMigration } from '@/lib/types';

type Scope = 'file' | 'project';
type RowStatus = ParityStatus | 'pending' | 'running';

const STATUS_TONE: Record<RowStatus, Tone> = {
  match: 'safe',
  hardened: 'safe',
  mismatch: 'critical',
  error: 'warning',
  pending: 'neutral',
  running: 'neutral',
};

const NO_RESULTS: ParityResult[] = [];

const isPass = (result: ParityResult): boolean => result.status === 'match' || result.status === 'hardened';
const compact = (value: Json): string => JSON.stringify(value) ?? 'null';

function OutcomeCell({ outcome }: { outcome: Outcome | undefined }) {
  if (!outcome) return <span className="text-ink-3">—</span>;
  return outcome.ok ? <>{compact(outcome.value)}</> : <span className="text-ink-2">{outcome.error}</span>;
}

function Payload({ label, children }: { label: string; children: string }) {
  return (
    <div className="min-w-0">
      <p className="mb-1 font-sans text-xs text-ink-3">{label}</p>
      <pre className="code max-h-56 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-canvas p-3 [overflow-wrap:anywhere]">{children}</pre>
    </div>
  );
}

const pretty = (value: Json): string => JSON.stringify(value, null, 2) ?? 'null';

function OutcomePayload({ label, outcome }: { label: string; outcome: Outcome }) {
  const { t } = useStudio();
  return <Payload label={outcome.ok ? label : `${label} · ${t.migrate.raised}`}>{outcome.ok ? pretty(outcome.value) : (outcome.error ?? '')}</Payload>;
}

function CaseRow({ testCase, result, status, open, onToggle }: { testCase: ParityCase; result: ParityResult | undefined; status: RowStatus; open: boolean; onToggle: () => void }) {
  const { t, tx } = useStudio();
  const call = `${testCase.functionName}(${testCase.args.map(compact).join(', ')})`;
  const printed = result ? [result.legacy.output, result.modern.output] : ['', ''];
  return (
    <Fragment>
      <tr className="border-t border-line align-top">
        <td className="py-2 pl-4 pr-2">
          <button
            type="button"
            disabled={!result}
            aria-expanded={open}
            aria-label={t.migrate.inspect(testCase.functionName)}
            onClick={onToggle}
            className="inline-flex h-6 w-6 items-center justify-center rounded text-ink-2 hover:bg-subtle hover:text-ink disabled:opacity-40"
          >
            {open ? <ChevronDown {...ICON} /> : <ChevronRight {...ICON} />}
          </button>
        </td>
        <td className="py-2 pr-4">
          <p className="leading-6">{tx(testCase.name)}</p>
          <p className="text-xs text-ink-3">
            {t.migrate.kind[testCase.kind]} · {testCase.curated ? t.migrate.curated : t.migrate.generated}
          </p>
        </td>
        <td className="truncate py-2 pr-4 font-mono text-xs leading-6" title={call}>
          {call}
        </td>
        <td className="truncate py-2 pr-4 font-mono text-xs leading-6">
          <OutcomeCell outcome={result?.legacy} />
        </td>
        <td className="truncate py-2 pr-4 font-mono text-xs leading-6">
          <OutcomeCell outcome={result?.modern} />
        </td>
        <td className="py-2 pr-4">
          <Badge tone={STATUS_TONE[status]} className="mt-0.5 gap-1">
            {status === 'running' && <LoaderCircle size={12} strokeWidth={1.75} aria-hidden className="animate-spin" />}
            {t.migrate.status[status]}
          </Badge>
        </td>
      </tr>
      {open && result && (
        <tr className="bg-panel">
          <td />
          <td colSpan={5} className="space-y-3 pb-4 pr-4 pt-1">
            {result.note && <Explain label={t.common.whyItMatters}>{tx(result.note)}</Explain>}
            <div className="grid gap-3 md:grid-cols-3">
              <Payload label={t.migrate.input}>{pretty(testCase.args)}</Payload>
              <OutcomePayload label={t.migrate.legacyOut} outcome={result.legacy} />
              <OutcomePayload label={t.migrate.modernOut} outcome={result.modern} />
            </div>
            {(printed[0] !== '' || printed[1] !== '') && (
              <div className="grid gap-3 md:grid-cols-3">
                <div className="hidden md:block" />
                <Payload label={`${t.migrate.printed} · ${t.migrate.legacy}`}>{printed[0]}</Payload>
                <Payload label={`${t.migrate.printed} · ${t.migrate.modern}`}>{printed[1]}</Payload>
              </div>
            )}
            <p className="text-xs tabular-nums text-ink-3">
              {testCase.file} · {result.durationMs.toFixed(2)} ms
            </p>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

/** Runs every case through the legacy and the migrated code, one after the other, and shows both outputs. */
export function ParitySuite({ file }: { file: string }) {
  const { t, analysis, migration, plan, parity, saveParity } = useStudio();
  const [choice, setChoice] = useState<{ file: string; scope: Scope } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [live, setLive] = useState<{ migration: ProjectMigration; results: ParityResult[] } | null>(null);
  const timer = useRef<number | null>(null);
  const runs = useRef(0);

  useEffect(
    () => () => {
      runs.current += 1;
      if (timer.current !== null) window.clearTimeout(timer.current);
    },
    [],
  );

  // a run belongs to the migration it was started for; switching the target leaves it behind
  const current = live && live.migration === migration ? live : null;
  const running = current !== null;
  const results = current ? current.results : (parity?.results ?? NO_RESULTS);
  const byCase = useMemo(() => new Map(results.map((result) => [result.case.id, result])), [results]);

  const start = () => {
    const run = (runs.current += 1);
    if (timer.current !== null) window.clearTimeout(timer.current);
    const cases = plan.cases;
    const done: ParityResult[] = [];
    // long suites move faster, so the whole run stays around two seconds
    const pause = Math.max(12, Math.min(70, Math.round(1800 / Math.max(1, cases.length))));
    setOpen(null);
    setLive({ migration, results: [] });
    const step = () => {
      if (run !== runs.current) return;
      if (done.length === cases.length) {
        timer.current = null;
        saveParity(migration, summarize(done, plan.skipped, done.reduce((sum, result) => sum + result.durationMs, 0)));
        setLive(null);
        return;
      }
      done.push(runCase(analysis, migration, cases[done.length]));
      setLive({ migration, results: [...done] });
      timer.current = window.setTimeout(step, pause);
    };
    timer.current = window.setTimeout(step, pause);
  };

  const fileCases = useMemo(() => plan.cases.filter((testCase) => testCase.file === file), [plan, file]);
  // a file with nothing to run opens on the whole project, until the reader picks a scope for it
  const scope: Scope = choice?.file === file ? choice.scope : fileCases.length > 0 ? 'file' : 'project';
  const cases = scope === 'file' ? fileCases : plan.cases;
  const skipped = scope === 'file' ? plan.skipped.filter((entry) => entry.file === file) : plan.skipped;
  const finished = cases.map((testCase) => byCase.get(testCase.id)).filter((result): result is ParityResult => result !== undefined);
  const passed = finished.filter(isPass).length;
  const score = finished.length > 0 ? Math.round((passed / finished.length) * 100) : null;
  const allPassed = score === 100 && finished.length === cases.length;

  const statusOf = (testCase: ParityCase): RowStatus => {
    const result = byCase.get(testCase.id);
    if (result) return result.status;
    return running && plan.cases[results.length]?.id === testCase.id ? 'running' : 'pending';
  };

  return (
    <section aria-labelledby="suite-title" className="rounded-md border border-line">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4 p-6">
        <div className="min-w-0 max-w-2xl">
          <h2 id="suite-title" className="text-base font-semibold">
            {t.migrate.suiteTitle}
          </h2>
          <p className="mt-1 text-[13px] leading-5 text-ink-2">{t.migrate.suiteSubtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div aria-live="polite">
            <p className="text-xs text-ink-3">{t.migrate.score}</p>
            <p className="flex items-baseline gap-2">
              <span className={cx('text-2xl tabular-nums tracking-tight', score === null ? 'text-ink-3' : 'font-semibold', allPassed && !running && 'text-safe-ink')}>{score === null ? '–' : `${score}%`}</span>
              <span className="text-[13px] tabular-nums text-ink-2">
                {running ? t.migrate.progress(results.length, plan.cases.length) : finished.length > 0 ? t.migrate.passed(passed, finished.length) : cases.length > 0 ? t.migrate.notRun : ''}
              </span>
            </p>
          </div>
          <Button variant="primary" disabled={running || plan.cases.length === 0} onClick={start}>
            {running ? <LoaderCircle {...ICON} className="animate-spin" /> : <Play {...ICON} />}
            {running ? t.migrate.running : parity ? t.migrate.rerun : t.migrate.run}
          </Button>
        </div>
      </div>

      <div className="h-0.5 bg-subtle" aria-hidden="true">
        {running && <div className="h-full bg-ink transition-[width] duration-100" style={{ width: `${(results.length / Math.max(1, plan.cases.length)) * 100}%` }} />}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-6 py-3">
        <Segmented
          label={t.migrate.scopeLabel}
          value={scope}
          onChange={(next) => setChoice({ file, scope: next })}
          options={[
            { value: 'file', label: t.migrate.scopeFile, count: fileCases.length },
            { value: 'project', label: t.migrate.scopeProject, count: plan.cases.length },
          ]}
        />
        {scope === 'file' && <span className="truncate font-mono text-xs text-ink-3">{file}</span>}
      </div>

      {cases.length === 0 ? (
        <p className="px-6 py-8 text-center text-sm text-ink-3">{t.migrate.noCases}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] table-fixed border-collapse text-left text-[13px]">
            <colgroup>
              <col className="w-12" />
              <col className="w-[26%]" />
              <col />
              <col className="w-[17%]" />
              <col className="w-[17%]" />
              <col className="w-36" />
            </colgroup>
            <thead>
              <tr className="text-xs text-ink-3">
                <th />
                <th className="py-2 pr-4 font-medium">{t.migrate.colCase}</th>
                <th className="py-2 pr-4 font-medium">{t.migrate.input}</th>
                <th className="py-2 pr-4 font-medium">{t.migrate.legacyOut}</th>
                <th className="py-2 pr-4 font-medium">{t.migrate.modernOut}</th>
                <th className="py-2 pr-4 font-medium">{t.migrate.colResult}</th>
              </tr>
            </thead>
            <tbody>
              {cases.map((testCase) => (
                <CaseRow
                  key={testCase.id}
                  testCase={testCase}
                  result={byCase.get(testCase.id)}
                  status={statusOf(testCase)}
                  open={open === testCase.id}
                  onToggle={() => setOpen(open === testCase.id ? null : testCase.id)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {skipped.length > 0 && (
        <details className="border-t border-line px-6 py-4">
          <summary className="cursor-pointer text-[13px] font-medium">
            {t.migrate.skippedTitle} <span className="font-normal text-ink-3">{t.migrate.skippedCount(skipped.length)}</span>
          </summary>
          <p className="mt-2 text-[13px] leading-5 text-ink-2">{t.migrate.skippedWhy}</p>
          <ul className="mt-3 space-y-1.5">
            {skipped.map((entry) => (
              <li key={`${entry.file}#${entry.functionName}`} className="flex flex-wrap gap-x-3 text-xs">
                <span className="font-mono text-ink">{entry.functionName}()</span>
                <span className="text-ink-3">{entry.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="border-t border-line px-6 py-3 text-xs leading-5 text-ink-3">{t.migrate.method}</p>
    </section>
  );
}
