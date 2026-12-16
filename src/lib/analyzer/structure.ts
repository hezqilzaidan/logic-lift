import { PURE_METHODS, calleeName, collectFunctions, sqlShape, walk, type Expr, type ParsedFile, type Stmt } from '@/lib/lang';
import type { FunctionInfo, ImportInfo, QueryInfo } from '@/lib/types';
import { SUPERGLOBALS, descendants, scriptBody, type ProjectContext } from './context';

export interface BlockMetrics {
  complexity: number;
  maxDepth: number;
  /** Deepest chain of function expressions nested inside each other. */
  callbackDepth: number;
}

/** Cyclomatic complexity and nesting of one block; nested named functions are not counted. */
export function measure(body: Stmt[]): BlockMetrics {
  let complexity = 1;
  let maxDepth = 0;
  let callbackDepth = 0;
  const visit = (stmts: Stmt[], depth: number, cb: number) => {
    walk(stmts, {
      enterFunctions: false,
      stmt: (s, d) => {
        const here = depth + d;
        if (s.k === 'if') complexity += s.branches.length;
        else if (s.k === 'foreach' || s.k === 'for' || s.k === 'while') complexity += 1;
        else if (s.k === 'try') complexity += s.handlers.length;
        if (s.k === 'if' || s.k === 'foreach' || s.k === 'for' || s.k === 'while' || s.k === 'try' || s.k === 'with') {
          maxDepth = Math.max(maxDepth, here + 1);
        }
      },
      expr: (e) => {
        if (e.k === 'ternary') complexity += 1;
        else if (e.k === 'binary' && (e.op === 'and' || e.op === 'or')) complexity += 1;
        else if (e.k === 'func') {
          callbackDepth = Math.max(callbackDepth, cb + 1);
          visit(e.body, 0, cb + 1);
        }
      },
    });
  };
  visit(body, 0, 0);
  return { complexity, maxDepth, callbackDepth };
}

export interface CallSummary {
  calls: string[];
  externalCalls: string[];
}

const IGNORED_CALLEES = new Set(['__await']);

/** Project and external calls made by a block (closures included, nested named functions excluded). */
export function callsOf(body: Stmt[], ctx: ProjectContext, locals: Set<string> = new Set()): CallSummary {
  const calls = new Set<string>();
  const external = new Set<string>();
  walk(body, {
    expr: (e) => {
      if (e.k === 'new') {
        external.add(`new ${calleeName(e.callee) ?? '?'}`);
        return;
      }
      if (e.k !== 'call') return;
      if (e.callee.k === 'var') {
        const name = e.callee.name;
        if (IGNORED_CALLEES.has(name)) return;
        if (ctx.functions.has(name) && !locals.has(name)) calls.add(name);
        else external.add(name);
        return;
      }
      if (e.callee.k === 'member' && PURE_METHODS.has(e.callee.prop)) return;
      external.add(calleeName(e.callee) ?? '(dynamic call)');
    },
  });
  return { calls: [...calls], externalCalls: [...external] };
}

function containsKind(body: Stmt[], kinds: Array<Stmt['k']>): boolean {
  let found = false;
  walk(body, {
    stmt: (s) => {
      if (kinds.includes(s.k)) found = true;
    },
  });
  return found;
}

function readsRequest(body: Stmt[]): boolean {
  let found = false;
  walk(body, {
    expr: (e) => {
      if (e.k === 'var' && SUPERGLOBALS.has(e.name)) found = true;
    },
  });
  return found;
}

export function functionsOf(file: ParsedFile, ctx: ProjectContext): FunctionInfo[] {
  return collectFunctions(file.body).map((node) => {
    const scope = ctx.scopes.get(node);
    const { complexity, maxDepth } = measure(node.body);
    const { calls, externalCalls } = callsOf(node.body, ctx, scope?.locals);
    const written = [...(scope?.globalsWritten ?? [])];
    let impureReason: string | null = null;
    if (containsKind(node.body, ['raw'])) impureReason = 'contains statements the engine could not parse';
    else if (externalCalls.length > 0) impureReason = `calls external code: ${externalCalls.slice(0, 3).join(', ')}`;
    else if (written.length > 0) impureReason = `writes shared state: ${written.slice(0, 3).join(', ')}`;
    else if (containsKind(node.body, ['echo', 'html'])) impureReason = 'writes output directly';
    else if (readsRequest(node.body)) impureReason = 'reads request data';
    return {
      name: node.name,
      file: file.path,
      line: node.line,
      endLine: node.endLine,
      loc: node.endLine - node.line + 1,
      params: node.params.map((p) => p.name),
      complexity,
      maxDepth,
      calls,
      externalCalls,
      pure: impureReason === null,
      impureReason,
      callers: 0,
    };
  });
}

/** Marks functions impure when they call an impure project function, and counts callers. */
export function linkFunctions(all: FunctionInfo[], ctx: ProjectContext): void {
  const byName = new Map<string, FunctionInfo>();
  for (const f of all) if (!byName.has(f.name)) byName.set(f.name, f);
  for (let changed = true; changed; ) {
    changed = false;
    for (const f of all) {
      if (!f.pure) continue;
      const bad = f.calls.find((c) => byName.get(c) && !byName.get(c)!.pure);
      if (bad) {
        f.pure = false;
        f.impureReason = `calls ${bad}(), which has side effects`;
        changed = true;
      }
    }
  }
  const refs = referenceCounts(ctx);
  for (const f of all) f.callers = refs.get(f.name) ?? 0;
}

/** How often each project function is referenced (called or passed around) outside its own body. */
export function referenceCounts(ctx: ProjectContext): Map<string, number> {
  const counts = new Map<string, number>();
  for (const file of ctx.parsed) {
    const visit = (body: Stmt[], self: string | null) => {
      walk(body, {
        enterFunctions: false,
        expr: (e) => {
          if (e.k === 'var' && ctx.functions.has(e.name) && e.name !== self) counts.set(e.name, (counts.get(e.name) ?? 0) + 1);
          if (e.k === 'func') visit(e.body, self);
        },
        stmt: (s) => {
          if (s.k === 'func') visit(s.body, s.name);
        },
      });
    };
    visit(file.body, null);
  }
  return counts;
}

export function importsOf(file: ParsedFile, ctx: ProjectContext): ImportInfo[] {
  const out: ImportInfo[] = [];
  const paths = [...ctx.byPath.keys()];
  walk(file.body, {
    stmt: (s) => {
      if (s.k === 'include') {
        const wanted = s.path.replace(/^\.\//, '');
        const resolved = paths.find((p) => p === wanted || p.endsWith(`/${wanted}`) || wanted.endsWith(`/${p}`)) ?? null;
        out.push({ line: s.line, target: s.path, resolved });
      } else if (s.k === 'import') {
        const base = s.module.replace(/^\.\//, '').replace(/\./g, '/');
        const resolved = paths.find((p) => p.replace(/\.(py|js|ts|php)$/, '') === base) ?? null;
        out.push({ line: s.line, target: s.module, resolved });
      }
    },
  });
  return out;
}

export interface QueryHit extends QueryInfo {
  expr: Expr;
  endLine: number;
}

/** Every SQL statement assembled in the file, static or dynamic. */
export function queriesOf(file: ParsedFile): QueryHit[] {
  const hits: QueryHit[] = [];
  const covered = new WeakSet<Expr>();
  walk(file.body, {
    expr: (e, owner) => {
      if (covered.has(e)) return;
      const shape = sqlShape(e);
      if (!shape) return;
      for (const d of descendants(e)) covered.add(d);
      hits.push({
        expr: e,
        line: e.line,
        endLine: owner?.endLine ?? e.line,
        sql: shape.text,
        tables: shape.tables,
        operation: shape.operation,
        dynamic: shape.dynamic,
      });
    },
  });
  return hits;
}

/** Name of the function that contains `line`, or null for module-level code. */
export function enclosingFunction(functions: FunctionInfo[], line: number): FunctionInfo | null {
  let best: FunctionInfo | null = null;
  for (const f of functions) {
    if (line >= f.line && line <= f.endLine && (!best || f.line >= best.line)) best = f;
  }
  return best;
}

export { scriptBody };
