import type { Expr, Stmt } from './ast';

export interface Transform {
  /** Called bottom-up on every expression. */
  expr?: (e: Expr) => Expr;
  /** Called bottom-up on every statement; may expand into several statements or none. */
  stmt?: (s: Stmt) => Stmt | Stmt[];
}

function mapExpr(e: Expr, t: Transform): Expr {
  const fx = (x: Expr) => mapExpr(x, t);
  let out: Expr;
  switch (e.k) {
    case 'tpl':
      out = { ...e, parts: e.parts.map((p) => (typeof p === 'string' ? p : fx(p))) };
      break;
    case 'member':
      out = { ...e, obj: fx(e.obj) };
      break;
    case 'index':
      out = { ...e, obj: fx(e.obj), key: fx(e.key) };
      break;
    case 'call':
    case 'new':
      out = { ...e, callee: fx(e.callee), args: e.args.map(fx) };
      break;
    case 'builtin':
      out = { ...e, args: e.args.map(fx) };
      break;
    case 'unary':
      out = { ...e, arg: fx(e.arg) };
      break;
    case 'binary':
      out = { ...e, left: fx(e.left), right: fx(e.right) };
      break;
    case 'ternary':
      out = { ...e, cond: fx(e.cond), then: fx(e.then), otherwise: fx(e.otherwise) };
      break;
    case 'array':
      out = { ...e, items: e.items.map(fx) };
      break;
    case 'dict':
      out = { ...e, entries: e.entries.map((en) => ({ key: fx(en.key), value: fx(en.value) })) };
      break;
    case 'func':
      out = { ...e, params: e.params.map((p) => (p.default ? { ...p, default: fx(p.default) } : p)), body: transform(e.body, t) };
      break;
    case 'kwarg':
      out = { ...e, value: fx(e.value) };
      break;
    case 'assignx':
      out = { ...e, target: fx(e.target), value: fx(e.value) };
      break;
    case 'query':
      out = { ...e, params: e.params.map(fx) };
      break;
    default:
      out = e;
  }
  return t.expr ? t.expr(out) : out;
}

function mapStmt(s: Stmt, t: Transform): Stmt | Stmt[] {
  const fx = (x: Expr) => mapExpr(x, t);
  const fb = (b: Stmt[]) => transform(b, t);
  let out: Stmt;
  switch (s.k) {
    case 'assign':
      out = { ...s, target: fx(s.target), value: fx(s.value) };
      break;
    case 'if':
      out = {
        ...s,
        branches: s.branches.map((b) => ({ ...b, cond: fx(b.cond), body: fb(b.body) })),
        orelse: s.orelse ? fb(s.orelse) : undefined,
      };
      break;
    case 'foreach':
      out = { ...s, iter: fx(s.iter), body: fb(s.body) };
      break;
    case 'for':
      out = { ...s, init: fb(s.init), cond: s.cond ? fx(s.cond) : undefined, update: fb(s.update), body: fb(s.body) };
      break;
    case 'while':
      out = { ...s, cond: fx(s.cond), body: fb(s.body) };
      break;
    case 'return':
      out = { ...s, value: s.value ? fx(s.value) : undefined };
      break;
    case 'expr':
      out = { ...s, expr: fx(s.expr) };
      break;
    case 'echo':
      out = { ...s, values: s.values.map(fx) };
      break;
    case 'func':
      out = { ...s, params: s.params.map((p) => (p.default ? { ...p, default: fx(p.default) } : p)), body: fb(s.body) };
      break;
    case 'throw':
      out = { ...s, value: fx(s.value) };
      break;
    case 'try':
      out = {
        ...s,
        body: fb(s.body),
        handlers: s.handlers.map((h) => ({ ...h, body: fb(h.body) })),
        finalizer: s.finalizer ? fb(s.finalizer) : undefined,
      };
      break;
    case 'with':
      out = { ...s, expr: fx(s.expr), body: fb(s.body) };
      break;
    default:
      out = s;
  }
  return t.stmt ? t.stmt(out) : out;
}

/** Rebuilds a statement list bottom-up. Input nodes are never mutated. */
export function transform(stmts: Stmt[], t: Transform): Stmt[] {
  const out: Stmt[] = [];
  for (const s of stmts) {
    const mapped = mapStmt(s, t);
    if (Array.isArray(mapped)) out.push(...mapped);
    else out.push(mapped);
  }
  return out;
}

export function transformExpr(e: Expr, t: Transform): Expr {
  return mapExpr(e, t);
}

export interface Visitor {
  /** `depth` is the control-flow nesting depth inside the nearest function. */
  stmt?: (s: Stmt, depth: number) => void;
  expr?: (e: Expr, owner: Stmt | null) => void;
  /** When false, nested function declarations and function expressions are not entered. */
  enterFunctions?: boolean;
}

export function walkExpr(e: Expr, v: Visitor, owner: Stmt | null = null): void {
  v.expr?.(e, owner);
  const go = (x: Expr) => walkExpr(x, v, owner);
  switch (e.k) {
    case 'tpl':
      e.parts.forEach((p) => typeof p !== 'string' && go(p));
      break;
    case 'member':
      go(e.obj);
      break;
    case 'index':
      go(e.obj);
      go(e.key);
      break;
    case 'call':
    case 'new':
      go(e.callee);
      e.args.forEach(go);
      break;
    case 'builtin':
      e.args.forEach(go);
      break;
    case 'unary':
      go(e.arg);
      break;
    case 'binary':
      go(e.left);
      go(e.right);
      break;
    case 'ternary':
      go(e.cond);
      go(e.then);
      go(e.otherwise);
      break;
    case 'array':
      e.items.forEach(go);
      break;
    case 'dict':
      e.entries.forEach((en) => {
        go(en.key);
        go(en.value);
      });
      break;
    case 'func':
      if (v.enterFunctions !== false) walk(e.body, v, 1);
      break;
    case 'kwarg':
      go(e.value);
      break;
    case 'assignx':
      go(e.target);
      go(e.value);
      break;
    case 'query':
      e.params.forEach(go);
      break;
    default:
      break;
  }
}

export function walk(stmts: Stmt[], v: Visitor, depth = 0): void {
  for (const s of stmts) {
    v.stmt?.(s, depth);
    const fx = (x: Expr) => walkExpr(x, v, s);
    switch (s.k) {
      case 'assign':
        fx(s.target);
        fx(s.value);
        break;
      case 'if':
        for (const b of s.branches) {
          fx(b.cond);
          walk(b.body, v, depth + 1);
        }
        if (s.orelse) walk(s.orelse, v, depth + 1);
        break;
      case 'foreach':
        fx(s.iter);
        walk(s.body, v, depth + 1);
        break;
      case 'for':
        walk(s.init, v, depth);
        if (s.cond) fx(s.cond);
        walk(s.update, v, depth);
        walk(s.body, v, depth + 1);
        break;
      case 'while':
        fx(s.cond);
        walk(s.body, v, depth + 1);
        break;
      case 'return':
        if (s.value) fx(s.value);
        break;
      case 'expr':
        fx(s.expr);
        break;
      case 'echo':
        s.values.forEach(fx);
        break;
      case 'func':
        if (v.enterFunctions !== false) walk(s.body, v, 0);
        break;
      case 'throw':
        fx(s.value);
        break;
      case 'try':
        walk(s.body, v, depth + 1);
        s.handlers.forEach((h) => walk(h.body, v, depth + 1));
        if (s.finalizer) walk(s.finalizer, v, depth + 1);
        break;
      case 'with':
        fx(s.expr);
        walk(s.body, v, depth + 1);
        break;
      default:
        break;
    }
  }
}

/** Collects every function declaration, including nested ones, in source order. */
export function collectFunctions(stmts: Stmt[]): Array<Extract<Stmt, { k: 'func' }>> {
  const out: Array<Extract<Stmt, { k: 'func' }>> = [];
  walk(stmts, {
    stmt: (s) => {
      if (s.k === 'func') out.push(s);
    },
  });
  return out;
}

/** Name of a plain call target: `foo(...)` → "foo", `a.b(...)` → "a.b". */
export function calleeName(e: Expr): string | null {
  if (e.k === 'var') return e.name;
  if (e.k === 'member') {
    const base = calleeName(e.obj);
    return base ? `${base}.${e.prop}` : `.${e.prop}`;
  }
  if (e.k === 'call') {
    const base = calleeName(e.callee);
    return base ? `${base}()` : null;
  }
  return null;
}
