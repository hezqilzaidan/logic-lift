import type { Dialect, ParsedFile, SourceLang, Stmt } from './lang/ast';

export type { SourceLang } from './lang/ast';

export type Locale = 'en' | 'id';
export interface LocalizedText {
  en: string;
  id: string;
}

export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type RiskTier = 'low' | 'medium' | 'high' | 'critical';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

// ---- projects ------------------------------------------------------------------------------------

export interface SourceFile {
  path: string;
  language: SourceLang;
  content: string;
}

export interface Scenario {
  file: string;
  functionName: string;
  name: LocalizedText;
  kind: 'normal' | 'edge';
  args: Json[];
}

export interface Project {
  id: string;
  name: string;
  stack: string;
  description: LocalizedText;
  files: SourceFile[];
  builtin: boolean;
  /** Curated, named parity scenarios. Generated boundary cases are added on top. */
  scenarios?: Scenario[];
}

// ---- analysis ------------------------------------------------------------------------------------

export type FindingKind = 'security' | 'debt';

export type FindingCategory =
  | 'sql-injection'
  | 'xss'
  | 'secret'
  | 'code-injection'
  | 'command-injection'
  | 'unvalidated-input'
  | 'weak-crypto'
  | 'complexity'
  | 'nesting'
  | 'global-state'
  | 'dead-code'
  | 'deprecated-api'
  | 'mixed-concerns'
  | 'long-function'
  | 'magic-number'
  | 'callback-nesting'
  | 'unparsed';

export interface Finding {
  id: string;
  ruleId: string;
  kind: FindingKind;
  category: FindingCategory;
  severity: Severity;
  file: string;
  line: number;
  endLine: number;
  snippet: string;
  title: LocalizedText;
  /** One plain-language sentence a non-technical stakeholder can act on. */
  why: LocalizedText;
  /** What the migration does about it (or that it needs manual work). */
  fix: LocalizedText;
  /** True when the migrator resolves this automatically. */
  autoFixable: boolean;
}

export type RuleKind = 'condition' | 'threshold' | 'formula' | 'constant';

export interface BusinessRule {
  id: string;
  file: string;
  line: number;
  functionName: string | null;
  kind: RuleKind;
  /** Normalised condition or name, e.g. `tier == 'gold' and subtotal > 500`. */
  expression: string;
  /** What happens when the rule applies, e.g. `discount = subtotal * 0.15`. */
  outcome: string;
  summary: LocalizedText;
  thresholds: number[];
}

export interface FunctionInfo {
  name: string;
  file: string;
  line: number;
  endLine: number;
  loc: number;
  params: string[];
  complexity: number;
  maxDepth: number;
  /** Names of project functions this function calls. */
  calls: string[];
  /** Names called that are neither project functions nor canonical builtins. */
  externalCalls: string[];
  /** Free of I/O, global writes and unparsed statements — safe to execute in the parity runner. */
  pure: boolean;
  impureReason: string | null;
  callers: number;
}

export interface QueryInfo {
  line: number;
  sql: string;
  tables: string[];
  operation: 'select' | 'insert' | 'update' | 'delete' | 'other';
  /** Built by concatenating or interpolating variables. */
  dynamic: boolean;
}

export interface ImportInfo {
  line: number;
  /** As written in the source. */
  target: string;
  /** Resolved project file path, if the import points inside the project. */
  resolved: string | null;
}

export interface FileAnalysis {
  path: string;
  language: SourceLang;
  loc: number;
  functions: FunctionInfo[];
  imports: ImportInfo[];
  tables: string[];
  queries: QueryInfo[];
  globals: string[];
  findings: Finding[];
  rules: BusinessRule[];
  complexity: number;
  maxDepth: number;
  fanIn: number;
  fanOut: number;
  riskScore: number;
  riskTier: RiskTier;
  healthScore: number;
  unparsed: number;
}

export type GraphNodeKind = 'file' | 'function' | 'table' | 'external';
/** `state`: code in one file reads or writes a module-level variable owned by another file. */
export type GraphEdgeKind = 'include' | 'call' | 'query' | 'io' | 'state';

export interface GraphNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  /** Owning file for file and function nodes. */
  file: string | null;
  riskTier: RiskTier;
  /** Security sink: database table or external system reached by unsafe code. */
  sink: boolean;
  metrics: {
    loc?: number;
    complexity?: number;
    findings?: number;
    critical?: number;
    fanIn: number;
    fanOut: number;
  };
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: GraphEdgeKind;
  /** Part of a dependency cycle. */
  circular: boolean;
  weight: number;
}

export interface DependencyGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** Each cycle is the list of file paths that depend on each other. */
  cycles: string[][];
}

export interface ProjectTotals {
  files: number;
  loc: number;
  functions: number;
  findings: number;
  bySeverity: Record<Severity, number>;
  byCategory: Partial<Record<FindingCategory, number>>;
  security: number;
  debt: number;
  rules: number;
  tables: number;
  unparsed: number;
}

export interface ProjectAnalysis {
  project: Project;
  parsed: ParsedFile[];
  files: FileAnalysis[];
  graph: DependencyGraph;
  findings: Finding[];
  rules: BusinessRule[];
  totals: ProjectTotals;
  complexity: number;
  healthScore: number;
  riskTier: RiskTier;
}

// ---- migration -----------------------------------------------------------------------------------

export type TargetStack = 'nextjs-prisma' | 'react-ts' | 'fastapi-pydantic';

export interface TargetInfo {
  id: TargetStack;
  label: string;
  language: 'typescript' | 'python';
  extension: string;
  description: LocalizedText;
}

export type FixCategory =
  | 'sql'
  | 'secret'
  | 'eval'
  | 'xss'
  | 'input'
  | 'equality'
  | 'division'
  | 'rounding'
  | 'logging'
  | 'scope'
  | 'deprecated'
  | 'types'
  | 'async'
  | 'command';

export interface AppliedFix {
  id: string;
  category: FixCategory;
  security: boolean;
  title: LocalizedText;
  detail: LocalizedText;
  /** Lines in the legacy file this fix was applied to. */
  lines: number[];
}

export interface UnresolvedItem {
  line: number;
  kind: 'unparsed' | 'runtime-call' | 'manual';
  detail: string;
}

export interface DiffLine {
  type: 'context' | 'add' | 'remove';
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffRow {
  left: { line: number; text: string } | null;
  right: { line: number; text: string } | null;
  type: 'context' | 'add' | 'remove' | 'change';
}

export interface DiffModel {
  unified: DiffLine[];
  rows: DiffRow[];
  added: number;
  removed: number;
  patch: string;
}

export interface MigratedUnit {
  path: string;
  /** Dialect of the legacy source; library helpers keep its semantics. */
  dialect: Dialect;
  body: Stmt[];
}

export interface MigrationResult {
  file: string;
  target: TargetStack;
  outputPath: string;
  code: string;
  fixes: AppliedFix[];
  unresolved: UnresolvedItem[];
  diff: DiffModel;
  unit: MigratedUnit;
}

/** A file of the migrated project that has no legacy counterpart (runtime helpers, config, notes). */
export interface GeneratedFile {
  path: string;
  content: string;
}

export interface ProjectMigration {
  projectId: string;
  target: TargetInfo;
  results: MigrationResult[];
  support: GeneratedFile[];
}

// ---- parity --------------------------------------------------------------------------------------

export type ParityKind = 'normal' | 'edge' | 'security';

export interface ParityCase {
  id: string;
  file: string;
  functionName: string;
  name: LocalizedText;
  kind: ParityKind;
  args: Json[];
  curated: boolean;
}

export interface Outcome {
  ok: boolean;
  value: Json;
  /** Text written by echo / print / console.log, if any. */
  output: string;
  error: string | null;
}

/** `hardened`: a security probe where the legacy code is exploitable and the migrated code is not. */
export type ParityStatus = 'match' | 'mismatch' | 'error' | 'hardened';

export interface ParityResult {
  case: ParityCase;
  status: ParityStatus;
  legacy: Outcome;
  modern: Outcome;
  durationMs: number;
  note: LocalizedText | null;
}

export interface SkippedFunction {
  file: string;
  functionName: string;
  reason: string;
}

export interface ParityReport {
  results: ParityResult[];
  total: number;
  passed: number;
  failed: number;
  /** 0–100; null when nothing could be executed. */
  score: number | null;
  skipped: SkippedFunction[];
  durationMs: number;
}
