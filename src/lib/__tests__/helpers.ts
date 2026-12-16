import { posix } from 'node:path';
import ts from 'typescript';
import { emptyCustomProject, payrollProject, portalProject, posProject } from '@/data/fixtures';
import { analyzeProject } from '@/lib/analyzer';
import { detectLanguage } from '@/lib/lang';
import type { Finding, Project, ProjectAnalysis, ProjectMigration, SourceFile } from '@/lib/types';

/** Shared builders for the engine suites. Not a test file: Vitest only collects `*.test.ts`. */

// ---- projects ------------------------------------------------------------------------------------

const analyses = new Map<Project, ProjectAnalysis>();

export function analysisOf(project: Project): ProjectAnalysis {
  let analysis = analyses.get(project);
  if (!analysis) {
    analysis = analyzeProject(project);
    analyses.set(project, analysis);
  }
  return analysis;
}

export const starterProject = emptyCustomProject();

export const pos = (): ProjectAnalysis => analysisOf(posProject);
export const portal = (): ProjectAnalysis => analysisOf(portalProject);
export const payroll = (): ProjectAnalysis => analysisOf(payrollProject);
export const starter = (): ProjectAnalysis => analysisOf(starterProject);

export const ALL_PROJECTS: Project[] = [posProject, portalProject, payrollProject, starterProject];

export const file = (path: string, content: string): SourceFile => ({ path, language: detectLanguage(path, content), content });

export const project = (id: string, files: SourceFile[]): Project => ({
  id,
  name: id,
  stack: 'custom',
  description: { en: '', id: '' },
  files,
  builtin: false,
});

export const analyze = (id: string, files: SourceFile[]): ProjectAnalysis => analyzeProject(project(id, files));

/** `RULE@file:line` for every finding, in a stable order, so whole sets can be compared at once. */
export function signatures(findings: Finding[]): string[] {
  return findings.map((f) => `${f.ruleId}@${f.file}:${f.line}`).sort();
}

export function fileOf(analysis: ProjectAnalysis, path: string) {
  const found = analysis.files.find((f) => f.path === path);
  if (!found) throw new Error(`No analysed file ${path}`);
  return found;
}

// ---- pasted code used by several suites ------------------------------------------------------------

export const PHP_SNIPPET = `<?php
$limit = 100;
function fee($amount) {
    if ($amount > 100) {
        return round($amount * 0.02, 2);
    }
    return 0;
}
$id = $_GET['id'];
$r = mysql_query("SELECT * FROM users WHERE id = $id");
echo $_GET['name'];
echo htmlspecialchars($_GET['name']);
`;

export const JS_SNIPPET = `var password = "hunter2hunter2";
function total(items) {
  var sum = 0;
  for (var i = 0; i < items.length; i++) {
    sum += items[i].price * items[i].qty;
  }
  if (sum > 250) {
    sum = sum * 0.9;
  }
  return Math.round(sum * 100) / 100;
}
function show(msg) {
  document.getElementById('out').innerHTML = msg;
}
eval(location.hash.slice(1));
`;

export const PY_SNIPPET = `import os

API_TOKEN = "sk_live_abcdef123456"
RATE = 0.2

def bonus(sales):
    if sales > 1000:
        return sales * RATE
    return 0

def half(n):
    return n / 2

def cleanup(path):
    os.system("rm -rf " + path)

print "done"
`;

export const TS_SNIPPET = `export function vat(amount: number): number {
  if (amount > 50) {
    return amount * 0.11;
  }
  return 0;
}
`;

export const GARBAGE = `<<<<< %%% not code at all @@@
function ( {{{
)))) ]] "unterminated
`;

// ---- generated projects ----------------------------------------------------------------------------

/** Every file of a generated project, keyed by its path inside the bundle. */
export function generatedFiles(migration: ProjectMigration): Map<string, string> {
  const files = new Map<string, string>();
  for (const result of migration.results) files.set(result.outputPath, result.code);
  for (const support of migration.support) files.set(support.path, support.content);
  return files;
}

export const toCamel = (name: string): string => name.replace(/_+([a-z0-9])/g, (_, letter: string) => letter.toUpperCase());

/**
 * Strict type check of a generated TypeScript project held in memory. Third-party packages are not
 * installed here, so "cannot find module" is ignored for bare specifiers and reported for every
 * relative or `@/` import, which is what the migrator is responsible for.
 */
export function typeCheck(files: Map<string, string>): string[] {
  const root = 'c:/virt/';
  const options: ts.CompilerOptions = {
    strict: true,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    jsx: ts.JsxEmit.ReactJSX,
    skipLibCheck: true,
    types: [],
    baseUrl: root,
    paths: { '@/*': ['src/*'] },
  };
  const host = ts.createCompilerHost(options);
  const virtual = (name: string): string | null => {
    const normal = name.replace(/\\/g, '/');
    return normal.toLowerCase().startsWith(root) ? normal.slice(root.length) : null;
  };
  const base = { fileExists: host.fileExists.bind(host), readFile: host.readFile.bind(host), getSourceFile: host.getSourceFile.bind(host) };
  const directoryExists = host.directoryExists?.bind(host);
  host.fileExists = (name) => {
    const path = virtual(name);
    return path !== null ? files.has(path) : base.fileExists(name);
  };
  host.readFile = (name) => {
    const path = virtual(name);
    return path !== null ? files.get(path) : base.readFile(name);
  };
  host.directoryExists = (name) => virtual(name) !== null || (directoryExists ? directoryExists(name) : true);
  host.getSourceFile = (name, version) => {
    const path = virtual(name);
    if (path === null) return base.getSourceFile(name, version);
    const text = files.get(path);
    return text === undefined ? undefined : ts.createSourceFile(name, text, version, true);
  };
  const roots = [...files.keys()].filter((p) => /\.tsx?$/.test(p) && !/vite\.config/.test(p)).map((p) => root + p);
  const program = ts.createProgram(roots, options, host);
  const problems: string[] = [];
  for (const diagnostic of ts.getPreEmitDiagnostics(program)) {
    const text = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
    // 7016/2875/7026/2591: typings of packages that are not installed in this repository
    if ([7016, 2875, 7026, 2591].includes(diagnostic.code)) continue;
    if (diagnostic.code === 2307 && !/'(\.|@\/)/.test(text)) continue;
    const where =
      diagnostic.file && diagnostic.start !== undefined
        ? `${virtual(diagnostic.file.fileName)}:${diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start).line + 1}`
        : '';
    problems.push(`${where} TS${diagnostic.code} ${text}`);
  }
  return problems;
}

export interface DbCall {
  method: 'query' | 'execute';
  text: string;
  params: unknown[];
}

export interface SandboxOptions {
  /** Environment the generated code sees. The real process.env is never read or written. */
  env?: Record<string, string>;
  /** Rows the fake database returns for a read. */
  rows?: (text: string, params: unknown[]) => unknown[];
}

export interface Sandbox {
  /** Exports of one generated module, e.g. `src/lib/pricing.ts`. */
  load(path: string): Record<string, unknown>;
  /** Calls an exported function of a generated module. */
  call(path: string, name: string, ...args: unknown[]): unknown;
  /** Statements the generated code sent to the (fake) database. */
  db: DbCall[];
  /** Argument lists of every execFileSync call; nothing is ever executed. */
  shell: unknown[][];
  /** Lines written through console.*. */
  logs: string[];
}

/**
 * Runs the generated TypeScript for real: each file is transpiled to CommonJS and evaluated with a
 * private `require`, `process` and `console`. Imports inside the generated project resolve to the
 * generated files; the only outside modules available are inert stand-ins for the database client,
 * the shell and jQuery, so a test can observe what the code tried to do without it happening.
 */
export function sandbox(migration: ProjectMigration, options: SandboxOptions = {}): Sandbox {
  const sources = generatedFiles(migration);
  const modules = new Map<string, { exports: Record<string, unknown> }>();
  const db: DbCall[] = [];
  const shell: unknown[][] = [];
  const logs: string[] = [];

  // NODE_ENV=production keeps the generated db module from parking its client on globalThis
  const fakeProcess = { env: { NODE_ENV: 'production', ...options.env } as Record<string, string | undefined>, argv: [] as string[] };
  const record = (...parts: unknown[]) => void logs.push(parts.map(String).join(' '));
  const fakeConsole = { log: record, info: record, warn: record, error: record, debug: record };

  class PrismaClient {
    async $queryRawUnsafe(text: string, ...params: unknown[]): Promise<unknown[]> {
      db.push({ method: 'query', text, params });
      return options.rows ? options.rows(text, params) : [];
    }
    async $executeRawUnsafe(text: string, ...params: unknown[]): Promise<number> {
      db.push({ method: 'execute', text, params });
      return 1;
    }
  }

  const chain: unknown = new Proxy(function () {}, {
    get: (_target, key) => (key === '__esModule' || key === 'then' ? undefined : key === Symbol.toPrimitive ? () => '' : chain),
    apply: () => chain,
  });

  const outside: Record<string, unknown> = {
    jquery: chain,
    '@prisma/client': { PrismaClient },
    'node:child_process': {
      execFileSync: (...args: unknown[]) => {
        shell.push(args);
        return '';
      },
    },
  };

  const resolve = (from: string, specifier: string): string | null => {
    let target: string;
    if (specifier.startsWith('@/')) target = `src/${specifier.slice(2)}`;
    else if (specifier.startsWith('.')) target = posix.normalize(posix.join(posix.dirname(from), specifier));
    else return null;
    const hit = [target, `${target}.ts`, `${target}.tsx`, `${target}/index.ts`].find((candidate) => sources.has(candidate));
    if (!hit) throw new Error(`${from} imports ${specifier}, which is not part of the generated project`);
    return hit;
  };

  const load = (path: string): Record<string, unknown> => {
    const loaded = modules.get(path);
    if (loaded) return loaded.exports;
    const source = sources.get(path);
    if (source === undefined) throw new Error(`The generated project has no file ${path}`);
    const js = ts.transpileModule(source, {
      fileName: path,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    const mod = { exports: {} as Record<string, unknown> };
    modules.set(path, mod);
    const require = (specifier: string): unknown => {
      const target = resolve(path, specifier);
      if (target !== null) return load(target);
      if (specifier in outside) return outside[specifier];
      throw new Error(`${path} imports ${specifier}, which the test sandbox does not provide`);
    };
    new Function('exports', 'require', 'module', 'process', 'console', js)(mod.exports, require, mod, fakeProcess, fakeConsole);
    return mod.exports;
  };

  const call = (path: string, name: string, ...args: unknown[]): unknown => {
    const fn = load(path)[name];
    if (typeof fn !== 'function') throw new Error(`${path} does not export a function named ${name}`);
    return (fn as (...values: unknown[]) => unknown)(...args);
  };

  return { load, call, db, shell, logs };
}
