import type { FileAnalysis, Finding, FunctionInfo, Project, ProjectAnalysis, ProjectTotals, Severity } from '@/lib/types';
import { buildContext, scriptBody, type ProjectContext } from './context';
import { scanDebt } from './debt';
import { dedupe } from './finding';
import { buildGraph, couplingOf, linkProject, type FileStructure } from './graph';
import { extractRules } from './rules';
import { scoreFile, scoreProject } from './score';
import { scanSecurity } from './security';
import { functionsOf, importsOf, linkFunctions, measure, queriesOf } from './structure';

export { buildContext, type ProjectContext } from './context';
export { CATALOG, type RuleId } from './catalog';
export { classifyDivisions, constantNumTypes, integerDivisions } from './debt';
export { EXTERNAL_SYSTEMS, fileNodeId, filterGraph, findCycles, functionNodeId, tableNodeId, type GraphFilter } from './graph';
export { SEVERITY_WEIGHT, maxTier, tierOf, tierRank } from './score';
export { SHELL_CALLS, looksLikeSecretName } from './security';
export { enclosingFunction, queriesOf, type QueryHit } from './structure';
export { assignmentsOf, hasMarkup, isHtmlSafe, jsHtmlSinkOfAssign, jsHtmlSinkOfExpr, type HtmlEnv, type HtmlSink } from './taint';

const SEVERITY_ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];

const contexts = new WeakMap<ProjectAnalysis, ProjectContext>();

/** The parse context an analysis was built from (rebuilt if the analysis was copied or revived). */
export function contextOf(analysis: ProjectAnalysis): ProjectContext {
  let ctx = contexts.get(analysis);
  if (!ctx) {
    ctx = buildContext(analysis.project);
    contexts.set(analysis, ctx);
  }
  return ctx;
}

function sortFindings(findings: Finding[]): Finding[] {
  return [...findings].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) || a.line - b.line);
}

function totalsOf(files: FileAnalysis[], tables: number): ProjectTotals {
  const findings = files.flatMap((f) => f.findings);
  const bySeverity: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  const byCategory: ProjectTotals['byCategory'] = {};
  for (const f of findings) {
    bySeverity[f.severity] += 1;
    byCategory[f.category] = (byCategory[f.category] ?? 0) + 1;
  }
  return {
    files: files.length,
    loc: files.reduce((sum, f) => sum + f.loc, 0),
    functions: files.reduce((sum, f) => sum + f.functions.length, 0),
    findings: findings.length,
    bySeverity,
    byCategory,
    security: findings.filter((f) => f.kind === 'security').length,
    debt: findings.filter((f) => f.kind === 'debt').length,
    rules: files.reduce((sum, f) => sum + f.rules.length, 0),
    tables,
    unparsed: files.reduce((sum, f) => sum + f.unparsed, 0),
  };
}

export function analyzeProject(project: Project): ProjectAnalysis {
  const ctx = buildContext(project);

  const functions = new Map<string, FunctionInfo[]>();
  for (const file of ctx.parsed) functions.set(file.path, functionsOf(file, ctx));
  linkFunctions([...functions.values()].flat(), ctx);

  const structures: FileStructure[] = ctx.parsed.map((file) => ({
    path: file.path,
    functions: functions.get(file.path) ?? [],
    imports: importsOf(file, ctx),
    queries: queriesOf(file),
  }));
  const structure = linkProject(ctx, structures);

  const files: FileAnalysis[] = ctx.parsed.map((file, i) => {
    const { functions: fns, imports, queries } = structures[i];
    const findings = sortFindings(dedupe([...scanSecurity(file, ctx), ...scanDebt(file, ctx, fns)]));
    const script = measure(scriptBody(file));
    const complexity = script.complexity + fns.reduce((sum, f) => sum + f.complexity - 1, 0);
    const lines = ctx.lines.get(file.path) ?? [];
    const { fanIn, fanOut } = couplingOf(structure, file.path);
    return {
      path: file.path,
      language: file.language,
      loc: lines.filter((l) => l.trim() !== '').length,
      functions: fns,
      imports,
      tables: [...new Set(queries.flatMap((q) => q.tables))],
      queries: queries.map(({ line, sql, tables, operation, dynamic }) => ({ line, sql, tables, operation, dynamic })),
      globals: [...ctx.globals.values()].filter((g) => g.file === file.path).map((g) => g.name),
      findings,
      rules: extractRules(file, ctx, fns),
      complexity,
      maxDepth: Math.max(script.maxDepth, ...fns.map((f) => f.maxDepth)),
      fanIn,
      fanOut,
      unparsed: file.rawCount,
      ...scoreFile({ findings, complexity, fanIn, fanOut, unparsed: file.rawCount }),
    };
  });

  const analysis: ProjectAnalysis = {
    project,
    parsed: ctx.parsed,
    files,
    graph: buildGraph(files, structure),
    findings: sortFindings(files.flatMap((f) => f.findings)),
    rules: files.flatMap((f) => f.rules),
    totals: totalsOf(files, structure.tables.size),
    complexity: files.reduce((sum, f) => sum + f.complexity, 0),
    ...scoreProject(files, structure.cycles.length),
  };
  contexts.set(analysis, ctx);
  return analysis;
}
