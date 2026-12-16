import {
  childExprs,
  collectFunctions,
  parseSource,
  walk,
  walkExpr,
  type Dialect,
  type Expr,
  type ParsedFile,
  type Stmt,
  type StmtOf,
} from '@/lib/lang';
import type { Project } from '@/lib/types';

export interface FnEntry {
  name: string;
  file: string;
  dialect: Dialect;
  node: StmtOf<'func'>;
}

export interface GlobalEntry {
  name: string;
  file: string;
  line: number;
  value: Expr;
  isConst: boolean;
}

export interface Scope {
  /** Names that belong to the function: parameters and local variables. */
  locals: Set<string>;
  globalsRead: Set<string>;
  globalsWritten: Set<string>;
}

export interface ProjectContext {
  project: Project;
  parsed: ParsedFile[];
  byPath: Map<string, ParsedFile>;
  lines: Map<string, string[]>;
  /** Named functions by name; the first definition wins. */
  functions: Map<string, FnEntry>;
  /** Module-level variables by name. */
  globals: Map<string, GlobalEntry>;
  /** Module-level numeric values that are never reassigned. */
  constants: Map<string, number>;
  /** Module-level variables that are written from inside functions or from other files. */
  mutatedGlobals: Set<string>;
  scopes: Map<StmtOf<'func'>, Scope>;
}

export const SUPERGLOBALS = new Set(['_GET', '_POST', '_REQUEST', '_COOKIE', '_SESSION', '_SERVER', '_FILES', 'GLOBALS']);

/** Base variable of an assignment target: `a`, `a.b`, `a[i].c` → "a". */
export function rootVar(e: Expr): string | null {
  if (e.k === 'var') return e.name;
  if (e.k === 'member') return rootVar(e.obj);
  if (e.k === 'index') return rootVar(e.obj);
  return null;
}

export function numericValue(e: Expr): number | null {
  if (e.k === 'num') return e.value;
  if (e.k === 'unary' && e.op === '-' && e.arg.k === 'num') return -e.arg.value;
  return null;
}

/** Names declared by a block, including inside nested function expressions. */
function declaredNames(params: string[], body: Stmt[], dialect: Dialect): Set<string> {
  const names = new Set<string>(params);
  const released = new Set<string>();
  walk(body, {
    stmt: (s) => {
      if (s.k === 'assign' && s.target.k === 'var' && (dialect !== 'js' || s.decl)) names.add(s.target.name);
      else if (s.k === 'foreach') {
        names.add(s.value);
        if (s.key) names.add(s.key);
      } else if (s.k === 'try') s.handlers.forEach((h) => h.name && names.add(h.name));
      else if (s.k === 'with' && s.name) names.add(s.name);
      else if (s.k === 'global') s.names.forEach((n) => released.add(n));
      else if (s.k === 'func') names.add(s.name);
    },
    expr: (e) => {
      if (e.k === 'func') e.params.forEach((p) => names.add(p.name));
      if (e.k === 'assignx' && e.target.k === 'var' && dialect !== 'js') names.add(e.target.name);
    },
  });
  for (const n of released) names.delete(n);
  return names;
}

/** Variable reads and writes of a block that reach outside it. */
function scopeOf(params: string[], body: Stmt[], dialect: Dialect, globals: Map<string, GlobalEntry>): Scope {
  const locals = declaredNames(params, body, dialect);
  const globalsRead = new Set<string>();
  const globalsWritten = new Set<string>();
  const write = (target: Expr) => {
    const name = rootVar(target);
    if (!name || locals.has(name)) return;
    if (globals.has(name) || dialect === 'js') globalsWritten.add(name);
  };
  walk(body, {
    stmt: (s) => {
      if (s.k === 'assign') write(s.target);
      // PHP and Python only reach module variables through an explicit `global`
      if (s.k === 'global') s.names.forEach((n) => globalsRead.add(n));
    },
    expr: (e) => {
      if (e.k === 'assignx') write(e.target);
      if (e.k === 'builtin' && e.name === 'push' && e.args[0]) write(e.args[0]);
      if (e.k === 'var' && !locals.has(e.name) && globals.has(e.name)) globalsRead.add(e.name);
    },
  });
  if (dialect !== 'js') {
    // without `global`, an assignment creates a local: only declared names count as written
    for (const name of [...globalsWritten]) if (!globalsRead.has(name) || !assignsName(body, name)) globalsWritten.delete(name);
    // ...but in-place mutation (`errors.append(x)`) of a module variable still reaches it
    walk(body, {
      expr: (e) => {
        if (e.k === 'builtin' && e.name === 'push' && e.args[0]) {
          const name = rootVar(e.args[0]);
          if (name && !locals.has(name) && globals.has(name)) globalsWritten.add(name);
        }
      },
    });
  }
  return { locals, globalsRead, globalsWritten };
}

function assignsName(body: Stmt[], name: string): boolean {
  let found = false;
  walk(body, {
    stmt: (s) => {
      if (s.k === 'assign' && rootVar(s.target) === name) found = true;
    },
  });
  return found;
}

export function buildContext(project: Project): ProjectContext {
  const parsed = project.files.map((f) => parseSource(f.path, f.language, f.content));
  const byPath = new Map(parsed.map((p) => [p.path, p]));
  const lines = new Map(project.files.map((f) => [f.path, f.content.replace(/\r\n?/g, '\n').split('\n')]));

  const functions = new Map<string, FnEntry>();
  const globals = new Map<string, GlobalEntry>();
  for (const file of parsed) {
    for (const node of collectFunctions(file.body)) {
      if (!functions.has(node.name)) functions.set(node.name, { name: node.name, file: file.path, dialect: file.dialect, node });
    }
    for (const s of file.body) {
      if (s.k !== 'assign' || s.target.k !== 'var' || s.op !== '=') continue;
      if (SUPERGLOBALS.has(s.target.name) || globals.has(s.target.name)) continue;
      const isConst = s.decl === 'const' || /^[A-Z][A-Z0-9_]*$/.test(s.target.name);
      // PHP functions cannot see script variables; only define()d constants are truly global there
      if (file.dialect === 'php' && s.decl !== 'const') {
        const viaGlobal = collectFunctions(file.body).some((fn) => fn.body.some((b) => b.k === 'global' && b.names.includes((s.target as { name: string }).name)));
        if (!viaGlobal) continue;
      }
      globals.set(s.target.name, { name: s.target.name, file: file.path, line: s.line, value: s.value, isConst });
    }
  }

  const scopes = new Map<StmtOf<'func'>, Scope>();
  const mutatedGlobals = new Set<string>();
  for (const file of parsed) {
    for (const node of collectFunctions(file.body)) {
      const scope = scopeOf(node.params.map((p) => p.name), node.body, file.dialect, globals);
      scopes.set(node, scope);
      for (const name of scope.globalsWritten) if (globals.has(name)) mutatedGlobals.add(name);
    }
    // module-level code: handlers registered at the top level, and writes to another file's variables
    for (const s of file.body) {
      if (s.k === 'func') continue;
      const defines = s.k === 'assign' && s.target.k === 'var' && globals.get(s.target.name)?.line === s.line && globals.get(s.target.name)?.file === file.path;
      const inner: Stmt[] = defines && s.k === 'assign' ? [{ k: 'expr', expr: s.value, line: s.line, endLine: s.endLine }] : [s];
      if (file.dialect === 'js') {
        const scope = scopeOf([], inner, 'js', globals);
        for (const name of scope.globalsWritten) if (globals.has(name)) mutatedGlobals.add(name);
      } else if (s.k === 'assign' && !defines) {
        const name = rootVar(s.target);
        if (name && globals.has(name)) mutatedGlobals.add(name);
      }
    }
  }

  const constants = new Map<string, number>();
  for (const g of globals.values()) {
    const value = numericValue(g.value);
    if (value !== null && !mutatedGlobals.has(g.name)) constants.set(g.name, value);
  }

  return { project, parsed, byPath, lines, functions, globals, constants, mutatedGlobals, scopes };
}

/** Every expression of a block, visited once, without entering named function declarations. */
export function eachExpr(body: Stmt[], visit: (e: Expr, owner: Stmt | null) => void, enterFunctions = true): void {
  walk(body, { expr: visit, enterFunctions });
}

/** All nodes below `e`, including `e` itself (function-expression bodies excluded). */
export function descendants(e: Expr, out: Expr[] = []): Expr[] {
  out.push(e);
  for (const c of childExprs(e)) descendants(c, out);
  return out;
}

export function sourceLine(ctx: ProjectContext, file: string, line: number): string {
  return (ctx.lines.get(file)?.[line - 1] ?? '').trim();
}

/** Top-level statements of a file that are not function declarations. */
export function scriptBody(file: ParsedFile): Stmt[] {
  return file.body.filter((s) => s.k !== 'func');
}

export function isCallNamed(e: Expr, ...names: string[]): boolean {
  if (e.k !== 'call') return false;
  let found = false;
  walkExpr(e.callee, {
    expr: (c) => {
      if (c === e.callee) {
        if (c.k === 'var' && names.includes(c.name)) found = true;
        if (c.k === 'member' && c.obj.k === 'var' && names.includes(`${c.obj.name}.${c.prop}`)) found = true;
      }
    },
    enterFunctions: false,
  });
  return found;
}
