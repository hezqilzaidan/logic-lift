import type { Finding, Severity } from '@/lib/types';
import { CATALOG, fill, type RuleId, type RuleSpec } from './catalog';
import { sourceLine, type ProjectContext } from './context';

export interface FindingOptions {
  endLine?: number;
  vars?: Record<string, string | number>;
  severity?: Severity;
}

export function makeFinding(ctx: ProjectContext, ruleId: RuleId, file: string, line: number, opts: FindingOptions = {}): Finding {
  const spec: RuleSpec = CATALOG[ruleId];
  const vars = opts.vars ?? {};
  return {
    id: `${ruleId}:${file}:${line}`,
    ruleId,
    kind: spec.kind,
    category: spec.category,
    severity: opts.severity ?? spec.severity,
    file,
    line,
    endLine: Math.max(line, opts.endLine ?? line),
    snippet: sourceLine(ctx, file, line),
    title: fill(spec.title, vars),
    why: spec.why,
    fix: spec.fix,
    autoFixable: spec.autoFixable,
  };
}

/** Keeps the first finding per id and returns them in source order. */
export function dedupe(findings: Finding[]): Finding[] {
  const seen = new Map<string, Finding>();
  for (const f of findings) if (!seen.has(f.id)) seen.set(f.id, f);
  const rank: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };
  return [...seen.values()].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || rank[a.severity] - rank[b.severity]);
}
