import { tierRank } from '@/lib/analyzer';
import type {
  FileAnalysis,
  FindingCategory,
  Locale,
  LocalizedText,
  ParityReport,
  ProjectAnalysis,
  ProjectMigration,
  RiskTier,
  Severity,
} from '@/lib/types';

/**
 * Everything the readiness report shows, derived from the three engines: the KPI row, the chart
 * series, the strangler-fig plan and the downloadable blueprint.
 */

export const CATEGORY_LABEL: Record<FindingCategory, LocalizedText> = {
  'sql-injection': { en: 'SQL injection', id: 'Injeksi SQL' },
  xss: { en: 'Cross-site scripting', id: 'Cross-site scripting' },
  secret: { en: 'Hardcoded secret', id: 'Rahasia tertanam' },
  'code-injection': { en: 'Code injection', id: 'Injeksi kode' },
  'command-injection': { en: 'Command injection', id: 'Injeksi perintah' },
  'unvalidated-input': { en: 'Unvalidated input', id: 'Input tanpa validasi' },
  'weak-crypto': { en: 'Weak hashing', id: 'Hash lemah' },
  complexity: { en: 'Complexity', id: 'Kompleksitas' },
  nesting: { en: 'Deep nesting', id: 'Percabangan dalam' },
  'global-state': { en: 'Global state', id: 'State global' },
  'dead-code': { en: 'Dead code', id: 'Kode mati' },
  'deprecated-api': { en: 'Deprecated API', id: 'API usang' },
  'mixed-concerns': { en: 'Mixed concerns', id: 'Tanggung jawab tercampur' },
  'long-function': { en: 'Long function', id: 'Fungsi panjang' },
  'magic-number': { en: 'Magic number', id: 'Angka ajaib' },
  'callback-nesting': { en: 'Callback nesting', id: 'Callback bersarang' },
  unparsed: { en: 'Unparsed code', id: 'Kode tidak terurai' },
};

export const TIER_LABEL: Record<RiskTier, LocalizedText> = {
  low: { en: 'Low', id: 'Rendah' },
  medium: { en: 'Medium', id: 'Sedang' },
  high: { en: 'High', id: 'Tinggi' },
  critical: { en: 'Critical', id: 'Kritis' },
};

const SEVERITIES: Severity[] = ['critical', 'high', 'medium', 'low'];
const passed = (status: string): boolean => status === 'match' || status === 'hardened';

// ---- KPIs ----------------------------------------------------------------------------------------

export interface Kpis {
  health: number;
  tier: RiskTier;
  critical: number;
  high: number;
  rulesTotal: number;
  /** Rules inside functions whose parity cases all passed. */
  rulesVerified: number;
  parityScore: number | null;
  parityPassed: number;
  parityTotal: number;
  skipped: number;
}

/** `file::function` of every function whose parity cases all passed. */
function verifiedFunctions(parity: ParityReport | null): Set<string> {
  const state = new Map<string, boolean>();
  for (const result of parity?.results ?? []) {
    const key = `${result.case.file}::${result.case.functionName}`;
    state.set(key, (state.get(key) ?? true) && passed(result.status));
  }
  return new Set([...state].filter(([, ok]) => ok).map(([key]) => key));
}

export function buildKpis(analysis: ProjectAnalysis, parity: ParityReport | null): Kpis {
  const verified = verifiedFunctions(parity);
  return {
    health: analysis.healthScore,
    tier: analysis.riskTier,
    critical: analysis.totals.bySeverity.critical,
    high: analysis.totals.bySeverity.high,
    rulesTotal: analysis.rules.length,
    rulesVerified: analysis.rules.filter((rule) => rule.functionName !== null && verified.has(`${rule.file}::${rule.functionName}`)).length,
    parityScore: parity?.score ?? null,
    parityPassed: parity?.passed ?? 0,
    parityTotal: parity?.total ?? 0,
    skipped: parity?.skipped.length ?? 0,
  };
}

// ---- chart series --------------------------------------------------------------------------------

export type RiskRow = { file: string } & Record<Severity, number>;

/** Findings per file, split by severity, riskiest file first. */
export function riskByFile(analysis: ProjectAnalysis): RiskRow[] {
  return [...analysis.files]
    .sort((a, b) => b.riskScore - a.riskScore || a.path.localeCompare(b.path))
    .map((file) => {
      const row: RiskRow = { file: file.path, critical: 0, high: 0, medium: 0, low: 0 };
      for (const finding of file.findings) row[finding.severity] += 1;
      return row;
    });
}

export interface DebtRow {
  category: FindingCategory;
  label: string;
  count: number;
}

/** Technical-debt findings per category, most frequent first. */
export function debtByCategory(analysis: ProjectAnalysis, locale: Locale): DebtRow[] {
  const counts = new Map<FindingCategory, number>();
  for (const finding of analysis.findings) {
    if (finding.kind === 'debt') counts.set(finding.category, (counts.get(finding.category) ?? 0) + 1);
  }
  return [...counts]
    .map(([category, count]) => ({ category, label: CATEGORY_LABEL[category][locale], count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

// ---- strangler-fig plan --------------------------------------------------------------------------

export type Phase = 1 | 2 | 3;
export type Effort = 'S' | 'M' | 'L';

export interface PlanItem {
  file: string;
  phase: Phase;
  riskTier: RiskTier;
  riskScore: number;
  loc: number;
  findings: number;
  critical: number;
  rules: number;
  /** Open items the migrator left for a person. */
  manual: number;
  /** Project files this one depends on: they are migrated first, or put behind an interface. */
  dependsOn: string[];
  parityPassed: number;
  parityTotal: number;
  effort: Effort;
  reason: LocalizedText;
}

export interface PlanPhase {
  id: Phase;
  title: LocalizedText;
  goal: LocalizedText;
  items: PlanItem[];
}

const PHASES: Array<Omit<PlanPhase, 'items'>> = [
  {
    id: 1,
    title: { en: 'Phase 1 · Safe quick wins', id: 'Fase 1 · Kemenangan cepat yang aman' },
    goal: {
      en: 'Self-contained, low-risk modules. Migrate them first, run old and new side by side, and let the parity suite become the regression net for everything that follows.',
      id: 'Modul mandiri berisiko rendah. Migrasikan lebih dulu, jalankan versi lama dan baru berdampingan, dan jadikan uji paritas sebagai jaring pengaman untuk tahap berikutnya.',
    },
  },
  {
    id: 2,
    title: { en: 'Phase 2 · Core logic', id: 'Fase 2 · Logika inti' },
    goal: {
      en: 'Shared logic and presentation that other files lean on. Route calls through the new modules one caller at a time and keep the legacy path as a fallback.',
      id: 'Logika bersama dan tampilan yang diandalkan file lain. Alihkan pemanggilan ke modul baru satu per satu dan pertahankan jalur legacy sebagai cadangan.',
    },
  },
  {
    id: 3,
    title: { en: 'Phase 3 · High-risk critical', id: 'Fase 3 · Kritis berisiko tinggi' },
    goal: {
      en: 'Entry points with critical findings, database writes and credentials. Cut over last, behind a feature switch, with integration tests against a copy of production data.',
      id: 'Titik masuk dengan temuan kritis, penulisan database, dan kredensial. Alihkan terakhir, di balik feature switch, dengan uji integrasi terhadap salinan data produksi.',
    },
  },
];

function dependencies(analysis: ProjectAnalysis): Map<string, Set<string>> {
  const fileOf = new Map(analysis.graph.nodes.map((node) => [node.id, node.file]));
  const deps = new Map<string, Set<string>>(analysis.files.map((file) => [file.path, new Set<string>()]));
  for (const edge of analysis.graph.edges) {
    const from = fileOf.get(edge.source);
    const to = fileOf.get(edge.target);
    if (from && to && from !== to) deps.get(from)?.add(to);
  }
  return deps;
}

function phaseOf(file: FileAnalysis, inCycle: boolean): Phase {
  if (file.riskTier === 'critical') return 3;
  return tierRank(file.riskTier) <= tierRank('medium') && !inCycle ? 1 : 2;
}

function effortOf(file: FileAnalysis, manual: number): Effort {
  if (manual > 3 || file.loc > 150 || file.complexity > 20) return 'L';
  return manual > 0 || file.loc > 60 || file.complexity > 8 ? 'M' : 'S';
}

function reasonOf(file: FileAnalysis, phase: Phase, inCycle: boolean, critical: number): LocalizedText {
  const tables = file.tables.join(', ');
  if (phase === 3) {
    return {
      en: `${critical} critical finding${critical === 1 ? '' : 's'}${tables ? `; reads or writes ${tables}` : ''}. A mistake here loses money or data.`,
      id: `${critical} temuan kritis${tables ? `; membaca atau menulis ${tables}` : ''}. Kesalahan di sini berarti kehilangan uang atau data.`,
    };
  }
  if (phase === 2) {
    return inCycle
      ? {
          en: `Part of a circular dependency, used by ${file.fanIn} file${file.fanIn === 1 ? '' : 's'}. Break the cycle before moving it.`,
          id: `Bagian dari dependensi melingkar, dipakai oleh ${file.fanIn} file. Putuskan siklusnya sebelum dipindahkan.`,
        }
      : {
          en: `${file.findings.length} findings and ${file.fanIn} dependent file${file.fanIn === 1 ? '' : 's'}. Needs review, but no critical exposure.`,
          id: `${file.findings.length} temuan dan ${file.fanIn} file yang bergantung. Perlu ditinjau, tetapi tanpa paparan kritis.`,
        };
  }
  return {
    en: `No critical findings and ${file.rules.length} business rule${file.rules.length === 1 ? '' : 's'} that can be checked by parity tests.`,
    id: `Tanpa temuan kritis dan ${file.rules.length} aturan bisnis yang dapat diperiksa dengan uji paritas.`,
  };
}

/**
 * Orders the files of a project for an incremental (strangler-fig) migration: safe leaves first,
 * shared logic next, critical entry points last. Within a phase, files with fewer dependencies go first.
 */
export function buildMigrationPlan(analysis: ProjectAnalysis, migration: ProjectMigration | null = null, parity: ParityReport | null = null): PlanPhase[] {
  const deps = dependencies(analysis);
  const inCycle = new Set(analysis.graph.cycles.flat());
  const items = analysis.files.map((file): PlanItem => {
    const critical = file.findings.filter((f) => f.severity === 'critical').length;
    const manual = migration?.results.find((r) => r.file === file.path)?.unresolved.length ?? 0;
    const cases = parity?.results.filter((r) => r.case.file === file.path) ?? [];
    const phase = phaseOf(file, inCycle.has(file.path));
    return {
      file: file.path,
      phase,
      riskTier: file.riskTier,
      riskScore: file.riskScore,
      loc: file.loc,
      findings: file.findings.length,
      critical,
      rules: file.rules.length,
      manual,
      dependsOn: [...(deps.get(file.path) ?? [])].sort(),
      parityPassed: cases.filter((r) => passed(r.status)).length,
      parityTotal: cases.length,
      effort: effortOf(file, manual),
      reason: reasonOf(file, phase, inCycle.has(file.path), critical),
    };
  });
  return PHASES.map((phase) => ({
    ...phase,
    items: items
      .filter((item) => item.phase === phase.id)
      .sort((a, b) => a.dependsOn.length - b.dependsOn.length || a.riskScore - b.riskScore || a.file.localeCompare(b.file)),
  }));
}

// ---- blueprint -----------------------------------------------------------------------------------

const TEXT = {
  title: { en: 'Migration Blueprint', id: 'Cetak Biru Migrasi' },
  summary: { en: 'Summary', id: 'Ringkasan' },
  health: { en: 'Health score', id: 'Skor kesehatan' },
  risk: { en: 'Overall risk', id: 'Risiko keseluruhan' },
  critical: { en: 'Critical findings', id: 'Temuan kritis' },
  rules: { en: 'Business rules found', id: 'Aturan bisnis ditemukan' },
  verified: { en: 'verified by parity tests', id: 'terverifikasi uji paritas' },
  parity: { en: 'Test parity', id: 'Paritas uji' },
  notRun: { en: 'not run', id: 'belum dijalankan' },
  target: { en: 'Target stack', id: 'Stack tujuan' },
  files: { en: 'Risk by file', id: 'Risiko per file' },
  findings: { en: 'Critical and high findings', id: 'Temuan kritis dan tinggi' },
  why: { en: 'Why this matters', id: 'Mengapa ini penting' },
  ruleList: { en: 'Business rules to preserve', id: 'Aturan bisnis yang harus dipertahankan' },
  plan: { en: 'Recommended strangler-fig migration plan', id: 'Rencana migrasi strangler-fig yang disarankan' },
  open: { en: 'Not verified automatically', id: 'Tidak terverifikasi otomatis' },
  skipped: { en: 'Functions the parity runner does not execute', id: 'Fungsi yang tidak dijalankan oleh uji paritas' },
  manual: { en: 'Items left for manual work', id: 'Butir yang perlu dikerjakan manual' },
  none: { en: 'None.', id: 'Tidak ada.' },
  method: { en: 'How these numbers were produced', id: 'Cara angka-angka ini dihasilkan' },
  methodBody: {
    en: 'All figures come from deterministic static analysis of the source files. Parity tests interpret the legacy and the migrated program under the rules of their own languages; they do not run the generated files in Node or Python, and they do not touch a database, the DOM or the file system. Treat the migrated code as a reviewed first draft, and cover I/O paths with integration tests.',
    id: 'Semua angka berasal dari analisis statis deterministik atas file sumber. Uji paritas menginterpretasikan program legacy dan hasil migrasi menurut aturan bahasanya masing-masing; uji ini tidak menjalankan file hasil di Node atau Python, dan tidak menyentuh database, DOM, atau sistem berkas. Perlakukan kode hasil migrasi sebagai draf pertama yang perlu ditinjau, dan lindungi jalur I/O dengan uji integrasi.',
  },
} satisfies Record<string, LocalizedText>;

const COLUMNS = {
  file: { en: 'File', id: 'File' },
  tier: { en: 'Risk', id: 'Risiko' },
  score: { en: 'Score', id: 'Skor' },
  findings: { en: 'Findings', id: 'Temuan' },
  rules: { en: 'Rules', id: 'Aturan' },
  effort: { en: 'Effort', id: 'Upaya' },
  parity: { en: 'Parity', id: 'Paritas' },
  after: { en: 'Depends on', id: 'Bergantung pada' },
  reason: { en: 'Why this phase', id: 'Alasan fase' },
} satisfies Record<string, LocalizedText>;

const table = (head: string[], rows: string[][]): string[] => [
  `| ${head.join(' | ')} |`,
  `| ${head.map(() => '---').join(' | ')} |`,
  ...rows.map((row) => `| ${row.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ')} |`),
];

/** The readiness report as a Markdown document. */
export function buildBlueprint(analysis: ProjectAnalysis, migration: ProjectMigration | null, parity: ParityReport | null, locale: Locale): string {
  const t = (text: LocalizedText): string => text[locale];
  const kpis = buildKpis(analysis, parity);
  const plan = buildMigrationPlan(analysis, migration, parity);
  const out: string[] = [];

  out.push(`# ${t(TEXT.title)} — ${analysis.project.name}`, '', `${analysis.project.stack} · ${analysis.totals.files} files · ${analysis.totals.loc} LOC`, '');
  out.push(`## ${t(TEXT.summary)}`, '');
  out.push(`- ${t(TEXT.health)}: **${kpis.health} / 100**`);
  out.push(`- ${t(TEXT.risk)}: **${t(TIER_LABEL[kpis.tier])}**`);
  out.push(`- ${t(TEXT.critical)}: **${kpis.critical}**`);
  out.push(`- ${t(TEXT.rules)}: **${kpis.rulesTotal}** (${kpis.rulesVerified} ${t(TEXT.verified)})`);
  out.push(`- ${t(TEXT.parity)}: **${kpis.parityScore === null ? t(TEXT.notRun) : `${kpis.parityScore}% (${kpis.parityPassed}/${kpis.parityTotal})`}**`);
  if (migration) out.push(`- ${t(TEXT.target)}: **${migration.target.label}**`);

  out.push('', `## ${t(TEXT.files)}`, '');
  out.push(
    ...table(
      [t(COLUMNS.file), t(COLUMNS.tier), t(COLUMNS.score), ...SEVERITIES.map((s) => t(TIER_LABEL[s])), t(COLUMNS.rules)],
      riskByFile(analysis).map((row) => {
        const file = analysis.files.find((f) => f.path === row.file);
        return [row.file, file ? t(TIER_LABEL[file.riskTier]) : '', String(file?.riskScore ?? ''), ...SEVERITIES.map((s) => String(row[s])), String(file?.rules.length ?? 0)];
      }),
    ),
  );

  out.push('', `## ${t(TEXT.findings)}`, '');
  // grouped by severity, then by file, so that the list reads file by file instead of jumping around
  const fileOrder = new Map(analysis.files.map((f, i) => [f.path, i]));
  const serious = analysis.findings
    .filter((f) => f.severity === 'critical' || f.severity === 'high')
    .sort(
      (a, b) =>
        (a.severity === b.severity ? 0 : a.severity === 'critical' ? -1 : 1) ||
        (fileOrder.get(a.file) ?? 0) - (fileOrder.get(b.file) ?? 0) ||
        a.line - b.line,
    );
  if (serious.length === 0) out.push(t(TEXT.none));
  for (const finding of serious) {
    out.push(`- **${t(finding.title)}** — \`${finding.file}:${finding.line}\` (${t(TIER_LABEL[finding.severity])})`);
    out.push(`  - ${t(TEXT.why)}: ${t(finding.why)}`);
  }

  out.push('', `## ${t(TEXT.ruleList)}`, '');
  if (analysis.rules.length === 0) out.push(t(TEXT.none));
  for (const rule of analysis.rules) out.push(`- \`${rule.file}:${rule.line}\` — ${t(rule.summary)}`);

  out.push('', `## ${t(TEXT.plan)}`);
  for (const phase of plan) {
    out.push('', `### ${t(phase.title)}`, '', t(phase.goal), '');
    if (phase.items.length === 0) {
      out.push(t(TEXT.none));
      continue;
    }
    out.push(
      ...table(
        [t(COLUMNS.file), t(COLUMNS.tier), t(COLUMNS.findings), t(COLUMNS.rules), t(COLUMNS.parity), t(COLUMNS.effort), t(COLUMNS.after), t(COLUMNS.reason)],
        phase.items.map((item) => [
          item.file,
          t(TIER_LABEL[item.riskTier]),
          String(item.findings),
          String(item.rules),
          item.parityTotal ? `${item.parityPassed}/${item.parityTotal}` : '—',
          item.effort,
          item.dependsOn.join(', ') || '—',
          t(item.reason),
        ]),
      ),
    );
  }

  out.push('', `## ${t(TEXT.open)}`, '', `### ${t(TEXT.skipped)}`, '');
  const skipped = parity?.skipped ?? [];
  if (skipped.length === 0) out.push(t(TEXT.none));
  for (const fn of skipped) out.push(`- \`${fn.file}\` · \`${fn.functionName}()\` — ${fn.reason}`);
  out.push('', `### ${t(TEXT.manual)}`, '');
  const manual = migration?.results.flatMap((r) => r.unresolved.map((u) => `- \`${r.file}:${u.line}\` — ${u.detail}`)) ?? [];
  out.push(...(manual.length ? manual : [t(TEXT.none)]));

  out.push('', `## ${t(TEXT.method)}`, '', t(TEXT.methodBody), '');
  return out.join('\n');
}
