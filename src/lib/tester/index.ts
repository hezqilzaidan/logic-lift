import type { Dialect } from '@/lib/lang';
import type {
  Json,
  LocalizedText,
  Outcome,
  ParityCase,
  ParityReport,
  ParityResult,
  ParityStatus,
  ProjectAnalysis,
  ProjectMigration,
  SkippedFunction,
} from '@/lib/types';
import { planCases, type CasePlan } from './cases';
import { Machine, type Unit } from './interp';
import { Fault, fromJson, sameJson, toJson, type Mode, type Value } from './values';

/**
 * Behavioural parity runner.
 *
 * Each case calls one function twice with the same arguments: the legacy source under the rules
 * of its own language (PHP 5, browser JavaScript, Python 2), and the migrated program under the
 * rules of the target (TypeScript or Python 3) with the generated runtime helpers standing in for
 * the legacy library calls. Only functions without I/O are executed; the rest are listed as skipped.
 *
 * The runner interprets the migrated program, it does not launch Node or Python. What it cannot
 * model is reported as `error`, never as a pass.
 */

export type { CasePlan };

interface Run {
  outcome: Outcome;
  /** `blocked`: the runner itself could not execute the code. */
  kind: 'value' | 'fault' | 'blocked';
  faultType: string | null;
  /** Fingerprint of the decisions taken on the way. */
  route: number;
}

const now = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());

function execute(units: Unit[], mode: Mode, testCase: Pick<ParityCase, 'functionName' | 'args'>, onCall?: (name: string, args: Value[]) => void): Run {
  let machine: Machine | null = null;
  try {
    machine = new Machine(units, mode);
    machine.onCall = onCall ?? null;
    const value = machine.call(
      testCase.functionName,
      testCase.args.map((arg) => fromJson(arg, mode.ops)),
    );
    return { kind: 'value', faultType: null, route: machine.route, outcome: { ok: true, value: toJson(value), output: machine.output, error: null } };
  } catch (error) {
    const route = machine?.route ?? 0;
    if (error instanceof Fault) {
      return { kind: 'fault', faultType: error.type, route, outcome: { ok: false, value: null, output: '', error: `${error.type}: ${error.message}` } };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { kind: 'blocked', faultType: null, route, outcome: { ok: false, value: null, output: '', error: message } };
  }
}

function judge(testCase: ParityCase, legacy: Run, modern: Run): { status: ParityStatus; note: LocalizedText | null } {
  const blocked = legacy.kind === 'blocked' ? legacy : modern.kind === 'blocked' ? modern : null;
  if (blocked) {
    const side = blocked === legacy ? { en: 'legacy', id: 'legacy' } : { en: 'migrated', id: 'hasil migrasi' };
    return {
      status: 'error',
      note: {
        en: `The runner could not execute the ${side.en} version: ${blocked.outcome.error}`,
        id: `Runner tidak dapat menjalankan versi ${side.id}: ${blocked.outcome.error}`,
      },
    };
  }
  if (legacy.faultType === 'CodeExecution') {
    if (testCase.kind !== 'security') {
      return {
        status: 'error',
        note: {
          en: 'The legacy code passes this text to eval(). The runner only evaluates plain arithmetic, so the legacy result is unknown.',
          id: 'Kode legacy meneruskan teks ini ke eval(). Runner hanya menghitung aritmetika biasa, jadi hasil legacy tidak diketahui.',
        },
      };
    }
    if (modern.faultType === 'ValidationError') {
      return {
        status: 'hardened',
        note: {
          en: 'The legacy code would run this input as code. The migrated code rejects it with a validation error.',
          id: 'Kode legacy akan menjalankan input ini sebagai kode. Kode hasil migrasi menolaknya dengan galat validasi.',
        },
      };
    }
    return {
      status: 'mismatch',
      note: {
        en: 'The legacy code would run this input as code, and the migrated code did not reject it.',
        id: 'Kode legacy akan menjalankan input ini sebagai kode, dan kode hasil migrasi tidak menolaknya.',
      },
    };
  }
  if (legacy.kind === 'fault' && modern.kind === 'fault') {
    return {
      status: 'match',
      note: {
        en: `Both versions reject this input (${legacy.faultType} before, ${modern.faultType} after).`,
        id: `Kedua versi menolak input ini (${legacy.faultType} sebelumnya, ${modern.faultType} sesudahnya).`,
      },
    };
  }
  if (legacy.kind === 'fault' || modern.kind === 'fault') {
    const legacyFails = legacy.kind === 'fault';
    return {
      status: 'mismatch',
      note: legacyFails
        ? {
            en: `The legacy code fails on this input (${legacy.outcome.error}) while the migrated code returns a result.`,
            id: `Kode legacy gagal pada input ini (${legacy.outcome.error}) sedangkan kode hasil migrasi mengembalikan hasil.`,
          }
        : {
            en: `The migrated code fails on this input (${modern.outcome.error}) while the legacy code returns a result.`,
            id: `Kode hasil migrasi gagal pada input ini (${modern.outcome.error}) sedangkan kode legacy mengembalikan hasil.`,
          },
    };
  }
  if (!sameJson(legacy.outcome.value, modern.outcome.value)) {
    return { status: 'mismatch', note: { en: 'The two versions return different results.', id: 'Kedua versi mengembalikan hasil yang berbeda.' } };
  }
  if (legacy.outcome.output !== modern.outcome.output) {
    return { status: 'mismatch', note: { en: 'The two versions print different text.', id: 'Kedua versi mencetak teks yang berbeda.' } };
  }
  return { status: 'match', note: null };
}

function dialectOf(analysis: ProjectAnalysis, file: string): Dialect {
  return analysis.parsed.find((parsed) => parsed.path === file)?.dialect ?? 'js';
}

// a function can only call code written in its own language
const legacyUnits = (analysis: ProjectAnalysis, dialect: Dialect): Unit[] =>
  analysis.parsed.filter((file) => file.dialect === dialect).map((file) => ({ path: file.path, dialect, body: file.body }));

const legacyMode = (dialect: Dialect): Mode => ({ ops: dialect === 'py' ? 'py2' : dialect, lib: dialect, modern: false });

/**
 * The cases for a project. The legacy version is tried while planning, so that boundary cases start
 * from arguments under which the boundary sends the code down a different branch.
 */
export function buildCases(analysis: ProjectAnalysis): CasePlan {
  return planCases(analysis, (file, functionName, args) => {
    const dialect = dialectOf(analysis, file);
    const calls: Array<{ functionName: string; args: Json[] }> = [];
    const run = execute(legacyUnits(analysis, dialect), legacyMode(dialect), { functionName, args }, (name, values) => {
      try {
        calls.push({ functionName: name, args: values.map(toJson) });
      } catch {
        // an argument that is not plain data cannot become a test input
      }
    });
    return { route: `${run.kind}:${run.faultType}:${run.route}`, calls };
  });
}

export function runCase(analysis: ProjectAnalysis, migration: ProjectMigration, testCase: ParityCase): ParityResult {
  const started = now();
  const dialect = dialectOf(analysis, testCase.file);
  const modernUnits: Unit[] = migration.results.filter((result) => result.unit.dialect === dialect).map((result) => result.unit);

  const legacy = execute(legacyUnits(analysis, dialect), legacyMode(dialect), testCase);
  const modern = execute(modernUnits, { ops: migration.target.language === 'python' ? 'py3' : 'js', lib: dialect, modern: true }, testCase);
  const { status, note } = judge(testCase, legacy, modern);
  return { case: testCase, status, legacy: legacy.outcome, modern: modern.outcome, durationMs: now() - started, note };
}

/** Totals for a set of results. A hardened security probe counts as passed; an error never does. */
export function summarize(results: ParityResult[], skipped: SkippedFunction[] = [], durationMs?: number): ParityReport {
  const total = results.length;
  const passed = results.filter((result) => result.status === 'match' || result.status === 'hardened').length;
  return {
    results,
    total,
    passed,
    failed: total - passed,
    score: total === 0 ? null : Math.round((passed / total) * 1000) / 10,
    skipped,
    durationMs: durationMs ?? results.reduce((sum, result) => sum + result.durationMs, 0),
  };
}

export function runParity(analysis: ProjectAnalysis, migration: ProjectMigration, plan: CasePlan = buildCases(analysis)): ParityReport {
  const started = now();
  const results = plan.cases.map((testCase) => runCase(analysis, migration, testCase));
  return summarize(results, plan.skipped, now() - started);
}
