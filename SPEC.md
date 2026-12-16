# LogicLift — Specification

Legacy Code Archaeologist & Migration Studio. A Next.js (App Router, TypeScript, Tailwind CSS) application that
analyses legacy PHP 5, jQuery-era JavaScript and Python 2 codebases, maps their dependencies and risk, migrates them
to a modern typed stack, and verifies behavioural parity — entirely in the browser.

## 1. Constraints

| Constraint | How it is met |
| --- | --- |
| Runs 100% locally, zero API keys | Every engine is pure TypeScript executed client-side. No network calls. |
| Zero-config Vercel deploy | No database, no SQLite, no native `.node` add-ons, no server state. All routes prerender statically. |
| Persistence | `localStorage` only (custom workspace, preferences, last test run). |
| Deterministic | Same input always produces the same analysis, migration, diff and test result. No randomness, no clock in outputs (durations are measured, not asserted). |

## 2. Architecture

```
            ┌──────────────────────────────────────────────────────────────┐
 source  ─► │ lang/   tokenizer ─► parser (PHP · JS/TS · Python) ─► IR     │
 files      └───────────────┬──────────────────────────────────────────────┘
                            │ one shared IR (expressions + statements, with line numbers)
        ┌───────────────────┼─────────────────────────┐
        ▼                   ▼                         ▼
  analyzer/            migrator/                  tester/
  structure            migration passes           interpreter(IR, legacy semantics)
  security + debt      type inference             interpreter(migrated IR, modern semantics)
  business rules       emit TypeScript / Python   case generator + comparator
  dependency graph     diff (`diff`), zip
  complexity, health
```

The key design decision is a **shared intermediate representation (IR)**. Each legacy file is tokenised and parsed
into a small statement/expression tree. Language-specific library calls (`count`, `strlen`, `len`, `.length`,
`number_format`, `toFixed`, `intval`, `parseInt`, …) are lowered to a canonical set of builtins. Everything downstream
works on that IR:

- the **analyzer** walks it for functions, calls, queries, branches, thresholds and formulas;
- the **migrator** rewrites it (security + modernisation passes) and prints it as TypeScript or Python 3;
- the **tester** *executes* it twice — the original IR under the legacy language's semantics, and the migrated IR
  under the target language's semantics — and compares the observable results.

Statements the parser cannot understand become `raw` nodes. They are never silently dropped: the analyzer still scans
their text, the migrator emits them as clearly marked `TODO(logiclift)` comments, and the tester refuses to execute a
function that contains one (it is reported as "not auto-verifiable").

### 2.1 What "parity" means here (and what it does not)

The browser cannot run a PHP or Python 2 runtime. Parity tests therefore run the **IR interpreter** with an explicit
model of the semantics that differ between the legacy language and the target:

| Semantic | Legacy model | Modern model |
| --- | --- | --- |
| `/` on two integers | Python 2: floor division. PHP/JS: true division | true division; floor division only where the migrator emitted an explicit integer division |
| `==` | PHP / JS loose comparison (type juggling) | strict equality |
| `round()` | PHP and Python 2: half away from zero. JS `Math.round`: half toward +∞ | whichever explicit helper the migrator emitted |
| truthiness | per language (`"0"` and `[]` are falsy in PHP, `[]` is truthy in JS, …) | per target language |
| number → string | PHP 14-digit float precision, Python 2 `str()` 12-digit | target language default |

This is a faithful model, not the real runtime. Known gaps are listed in §8. Functions that perform I/O (database,
DOM, files, network) are not executed; they are listed as requiring an integration test.

## 3. Folder structure

```
src/
  app/
    layout.tsx              fonts (Inter, JetBrains Mono), theme bootstrap, providers
    globals.css             design tokens (CSS variables), print stylesheet
    page.tsx                redirects to /explore
    (studio)/
      layout.tsx            top bar + stepper shell
      explore/page.tsx      Step 1 — Codebase Explorer
      map/page.tsx          Step 2 — Dependency & Risk Map
      migrate/page.tsx      Step 3 — Migration Studio
      report/page.tsx       Step 4 — Readiness Report
  components/
    shell/                  TopBar, Stepper, ProjectSwitcher, SettingsModal, GuidedTour, Logo
    ui/                     Button, Badge, Tabs, Modal, EmptyState, SeverityPill
    explore/                FileTree, CodeViewer, Inspector, CustomWorkspace
    map/                    DependencyGraph, GraphNode, NodeDetailPanel
    migrate/                DiffView, FixList, ParityPanel
    report/                 KpiRow, RiskChart, DebtChart, MigrationPlanTable
  data/fixtures/            pos.ts, portal.ts, payroll.ts, index.ts
  lib/
    types.ts                shared data models
    lang/                   ast.ts, tokenizer.ts, expr.ts, clike.ts, python.ts, lower.ts, walk.ts, print.ts, index.ts
    analyzer/               structure.ts, security.ts, debt.ts, rules.ts, complexity.ts, graph.ts, score.ts, index.ts
    migrator/               targets.ts, passes.ts, infer.ts, emit-ts.ts, emit-py.ts, diff.ts, bundle.ts, index.ts
    tester/                 values.ts, interp.ts, cases.ts, runner.ts, index.ts
    report/                 plan.ts, blueprint.ts
    highlight/              syntax highlighter (token → class)
    i18n/                   en.ts, id.ts, index.ts
    store/                  workspace context + localStorage persistence
    __tests__/              Vitest suites
```

## 4. Data models (`src/lib/types.ts`)

```ts
type SourceLang = 'php' | 'javascript' | 'typescript' | 'python';
type Severity   = 'critical' | 'high' | 'medium' | 'low';
type RiskTier   = 'low' | 'medium' | 'high' | 'critical';

interface SourceFile { path: string; language: SourceLang; content: string }
interface Project    { id: string; name: string; stack: string; description: string; files: SourceFile[]; builtin: boolean }

interface Finding {
  id: string; ruleId: string;               // e.g. "sec.sqli"
  kind: 'security' | 'debt';
  category: string;                          // stable key used for charts and i18n
  severity: Severity;
  file: string; line: number; endLine: number;
  snippet: string;                           // the offending source line
  title: LocalizedText; why: LocalizedText;  // "Why this matters" — one plain sentence
  fix: LocalizedText;                        // what the migrator does about it
}

interface BusinessRule {
  id: string; file: string; line: number; functionName: string | null;
  kind: 'condition' | 'threshold' | 'formula' | 'constant';
  expression: string;                        // normalised, human readable: "member_type == 'gold' and subtotal > 500"
  outcome: string;                           // "discount = subtotal * 0.15"
  summary: LocalizedText;                    // plain-language sentence
  thresholds: number[];                      // numeric literals driving the rule
}

interface FunctionInfo { name; file; line; endLine; params; complexity; calls: string[]; pure: boolean; loc }
interface FileAnalysis  { path; language; loc; functions; imports; tables; queries; findings; rules;
                          complexity; riskTier; riskScore; healthScore }
interface GraphNode     { id; kind: 'file' | 'function' | 'table' | 'external'; label; file?; riskTier; metrics }
interface GraphEdge     { id; source; target; kind: 'include' | 'call' | 'query' | 'global' | 'io'; circular: boolean }
interface ProjectAnalysis { project; files: FileAnalysis[]; graph: { nodes; edges; cycles }; findings; rules;
                            totals; healthScore; riskTier }

type TargetStack = 'nextjs-prisma' | 'react-ts' | 'fastapi-pydantic';
interface AppliedFix   { id; ruleId; title: LocalizedText; detail: LocalizedText; legacyLine: number; category }
interface MigrationResult { file; target; outputPath; code; fixes: AppliedFix[]; unresolved: number;
                            diff: DiffModel; ir: MigratedUnit }

interface ParityCase   { id; file; functionName; name; kind: 'normal' | 'edge' | 'security'; args: Json[] }
interface ParityResult { case; status: 'match' | 'mismatch' | 'error'; legacy: Outcome; modern: Outcome; durationMs }
interface ParityReport { results; passed; failed; total; score; skipped: { functionName; reason }[] }
```

## 5. Engines

### 5.1 Language core (`lib/lang`)
- **Tokenizer** — one scanner with three dialects. Handles strings and escapes, PHP `$variables`, PHP inline HTML
  (`?> … <?php`, `<?= … ?>`), `//`, `#` and `/* */` comments, and Python `INDENT` / `DEDENT` / `NEWLINE` synthesis.
- **Expression parser** — Pratt parser. PHP `.` concatenation, `->`, `array(k => v)`, casts, interpolated strings;
  JS object/array literals, function expressions, `typeof`, `new`; Python `and/or/not`, `in`, `x if c else y`,
  `%` string formatting, tuples, keyword arguments.
- **Statement parsers** — recursive descent for the brace languages, indentation based for Python (including the
  Python 2 `print` statement and `except X, e`). Error recovery produces `raw` nodes with exact line spans.
- **Lowering** — maps library calls to canonical builtins so that analysis, emission and execution share one vocabulary.

### 5.2 Analyzer (`lib/analyzer`)
- **Structure** — functions (params, span, calls), includes/imports, SQL statements with the tables they touch,
  cross-file call resolution.
- **Security** — SQL injection (query built from variables), XSS (`.html()`, `innerHTML`, unescaped `echo`),
  hardcoded secrets, `eval`/`exec`, unvalidated request input, weak hashing, shell execution.
- **Debt** — high cyclomatic complexity, deep nesting, global mutable state, dead code (functions never called,
  statements after `return`), deprecated APIs (`mysql_*`, Python 2 idioms), mixed presentation/data access, long
  functions, magic numbers, callback nesting.
- **Business rules** — every branch whose condition compares against a literal, every arithmetic formula assigned or
  returned, and every named numeric constant, rendered as normalised expressions plus an EN/ID sentence.
- **Scores** — cyclomatic complexity per function and file; risk score from severity-weighted findings, complexity
  and fan-in/fan-out; risk tier; health score `0–100`.
- **Graph** — nodes for files, functions, tables and external sinks; edges for include/call/query/global/io; cycle
  detection via Tarjan SCC; coupling metrics.

### 5.3 Migrator (`lib/migrator`)
Passes over the IR, each recording an `AppliedFix` tied to the legacy line:
parameterise SQL · externalise secrets · replace `eval` · escape or text-bind output · validate request input ·
strict equality · explicit integer division · explicit rounding mode · structured logging instead of `print` ·
block-scoped declarations · deprecated API replacement · typed signatures.

Emitters: **TypeScript** (Next.js route handlers + Prisma tagged-template queries, or React + typed API client) and
**Python 3** (FastAPI + Pydantic models + SQLAlchemy bound parameters). Types for parameters, returns and record
shapes are inferred from usage. Diffs use the `diff` package (`diffLines`, `createTwoFilesPatch`). The project bundle
is produced with `jszip`.

### 5.4 Tester (`lib/tester`)
- **Interpreter** — executes IR functions with a step budget, a semantics profile (PHP 5, browser JavaScript,
  Python 2 for the legacy side; TypeScript or Python 3 plus the generated runtime helpers for the migrated side),
  captured output and no host access. Only functions without I/O are executed; the rest are listed as skipped with
  the reason. Anything the interpreter cannot model is reported as `error`, never as a pass.
- **Cases** — curated named scenarios for the fixtures plus generated boundary cases (`t-1`, `t`, `t+1` for every
  threshold, each string literal a parameter is compared against, and an "other" value). The legacy version is
  tried while planning: a boundary case starts from arguments under which the boundary sends the code down a
  different branch, and functions without a scenario reuse arguments seen while a scenario of a caller ran.
- **Security cases** — for each function that evaluates text as code, a code payload is planted where a number is
  expected; the case is `hardened` when the legacy version would execute it and the migrated version rejects it.
  Database statements are not executed, so SQL fixes are shown in the fix list and the diff, not in the runner.
- **Runner** — `runCase` per case (so the UI can animate), duration per case, `summarize` for the parity score.
- **Limit** — the runner interprets the migrated program; it does not launch Node or Python on the generated files.

## 6. Views

1. **Explore** — file tree with risk dots · highlighted code with clickable gutter markers · inspector tabs
   (Business Rules / Security & Debt). Primary action: *Inspect Dependency Map*.
2. **Map** — `@xyflow/react` graph on a dotted canvas, filters (All, High-Risk, Security Sinks, Circular/Tight
   Coupling), slide-over node detail. Primary action: *Migrate This File*.
3. **Migrate** — file + target selectors, side-by-side / unified diff, fixes list, parity panel. Primary action:
   *Run Parity Tests*. Secondary: Copy Modern Code, Download Migrated Project (.zip).
4. **Report** — KPI row, two `recharts` charts, strangler-fig plan table. Actions: Download Blueprint (.md),
   Print / Save PDF.

Shell: logo, project switcher, 4-step stepper, EN/ID toggle, light/dark toggle, guided tour, settings modal.

## 7. Design system

Light by default; dark via `class="dark"`. Tokens are CSS variables consumed through Tailwind.

| Token | Light | Use |
| --- | --- | --- |
| canvas | `#FFFFFF` | page |
| panel | `#F8FAFC` / `#F4F4F5` | sidebars, toolbars |
| border | `#E4E4E7` | every divider, 1px |
| text | `#09090B` / `#52525B` / `#71717A` | primary / secondary / muted |
| primary | `#18181B` on white text | exactly one solid button per view |
| critical | `#E11D48` on `#FFF1F2` | critical risk, errors |
| warning | `#D97706` on `#FFFBEB` | debt, warnings |
| safe | `#059669` on `#ECFDF5` | parity passed, safe |

No gradients, glows, blur, emoji or decorative icons. Shadows only on modals and popovers. Icons are `lucide-react`
outlines at `strokeWidth 1.75`, 16/18px.

## 8. Known limits (stated, not hidden)

- The parsers cover the procedural subset typical of legacy scripts. Classes, generators, decorators, closures that
  capture by reference and metaprogramming degrade to `raw` nodes.
- The semantic model does not reproduce PHP's pre-rounding in `round()`, locale-dependent formatting, or integer
  overflow.
- Parity covers functions free of I/O. Database, DOM and file behaviour needs integration tests against real systems.
- Migrated code is a strong first draft for review, not a guaranteed drop-in replacement.

## 9. Test plan (`src/lib/__tests__`, Vitest)

| Suite | Covers |
| --- | --- |
| `lang.test.ts` | tokenizer and parsers for all three dialects, inline HTML, Python indentation, error recovery to `raw` |
| `analyzer.test.ts` | functions/imports/tables per fixture, complexity, risk tier ordering, health score bounds, determinism |
| `security.test.ts` | each detector fires on the fixture line it should and stays quiet on safe code |
| `rules.test.ts` | the documented hidden rules of each fixture are extracted with correct file and line |
| `graph.test.ts` | nodes, include/call/query edges, cycle detection, filter helpers |
| `migrator.test.ts` | every fixture × every target: emitted TypeScript has zero syntax diagnostics, no concatenated SQL, no hardcoded secret, no `eval`; fixes carry line numbers; diffs are consistent |
| `tester.test.ts` | interpreter semantics (Py2 division, rounding, loose equality), curated scenarios return the expected money values, full parity across fixtures, a deliberately wrong migration is caught as a mismatch |
| `custom.test.ts` | pasted PHP / JS / Python / TS code flows through analyse → migrate → test, including unparseable input |
| `report.test.ts` | migration plan phase ordering, blueprint markdown content, zip bundle contents |

Exit criteria: `npm test`, `npm run lint` and `npm run build` all exit with code 0.
