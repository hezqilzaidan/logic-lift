import { walk, type Expr, type Stmt } from '@/lib/lang';
import type { ProjectContext } from './context';

const SAFE_BUILTINS = new Set([
  'len', 'round', 'jsround', 'floor', 'ceil', 'abs', 'min', 'max', 'pow', 'sqrt', 'toInt', 'toFloat', 'fixed', 'numfmt',
  'escapeHtml', 'sum', 'intdiv', 'isNumeric', 'has', 'isset', 'empty', 'inArray', 'safeNum', 'truthy',
]);
const PASS_THROUGH = new Set(['toStr', 'upper', 'lower', 'trim', 'padLeft', 'padRight', 'strRepeat']);

/** Assignments per variable inside one function body (closures included). */
export function assignmentsOf(body: Stmt[]): Map<string, Expr[]> {
  const out = new Map<string, Expr[]>();
  const add = (name: string, value: Expr) => out.set(name, [...(out.get(name) ?? []), value]);
  walk(body, {
    stmt: (s) => {
      if (s.k === 'assign' && s.target.k === 'var') add(s.target.name, s.value);
    },
    expr: (e) => {
      if (e.k === 'assignx' && e.target.k === 'var') add(e.target.name, e.value);
    },
  });
  return out;
}

export interface HtmlEnv {
  ctx: ProjectContext;
  vars: Map<string, Expr[]>;
  /** Parameters and loop variables: values we know nothing about. */
  opaque?: Set<string>;
}

/**
 * True when the expression cannot carry attacker-controlled markup: it is built only from literals,
 * numbers, escaped values, or project functions that themselves return such values.
 */
export function isHtmlSafe(e: Expr, env: HtmlEnv, seen: Set<string> = new Set()): boolean {
  const safe = (x: Expr) => isHtmlSafe(x, env, seen);
  switch (e.k) {
    case 'num':
    case 'str':
    case 'bool':
    case 'null':
      return true;
    case 'tpl':
      return e.parts.every((p) => typeof p === 'string' || safe(p));
    case 'unary':
      return true;
    case 'binary':
      if (e.op === '+' || e.op === 'concat' || e.op === 'or' || e.op === 'and' || e.op === '??') return safe(e.left) && safe(e.right);
      return true; // arithmetic and comparisons produce numbers or booleans
    case 'ternary':
      return safe(e.then) && safe(e.otherwise);
    case 'builtin':
      if (SAFE_BUILTINS.has(e.name)) return true;
      if (PASS_THROUGH.has(e.name)) return e.args.length > 0 && safe(e.args[0]);
      if (e.name === 'join') return e.args.every(safe);
      return false;
    case 'var': {
      if (env.opaque?.has(e.name)) return false;
      const key = `v:${e.name}`;
      if (seen.has(key)) return true;
      const values = env.vars.get(e.name);
      if (!values || values.length === 0) return false;
      seen.add(key);
      return values.every(safe);
    }
    case 'call': {
      if (e.callee.k !== 'var') return false;
      const fn = env.ctx.functions.get(e.callee.name);
      if (!fn) return false;
      const key = `f:${fn.name}`;
      if (seen.has(key)) return true;
      seen.add(key);
      const returns: Expr[] = [];
      walk(fn.node.body, {
        enterFunctions: false,
        stmt: (s) => {
          if (s.k === 'return' && s.value) returns.push(s.value);
        },
      });
      const inner: HtmlEnv = { ctx: env.ctx, vars: assignmentsOf(fn.node.body), opaque: new Set(fn.node.params.map((p) => p.name)) };
      return returns.length > 0 && returns.every((r) => isHtmlSafe(r, inner, seen));
    }
    default:
      return false;
  }
}

const JQ_HTML_METHODS = new Set(['html', 'append', 'prepend', 'after', 'before', 'replaceWith']);
const DOM_HTML_PROPS = new Set(['innerHTML', 'outerHTML']);

export interface HtmlSink {
  /** Expression that ends up as markup. */
  value: Expr;
  line: number;
  via: 'jquery' | 'dom' | 'write';
}

/** HTML sinks of a JavaScript expression statement or assignment. */
export function jsHtmlSinkOfExpr(e: Expr): HtmlSink | null {
  if (e.k !== 'call' || e.callee.k !== 'member' || e.args.length !== 1) return null;
  const { obj, prop } = e.callee;
  if (JQ_HTML_METHODS.has(prop) && e.args[0].k !== 'func') return { value: e.args[0], line: e.line, via: 'jquery' };
  if ((prop === 'write' || prop === 'writeln') && obj.k === 'var' && obj.name === 'document') return { value: e.args[0], line: e.line, via: 'write' };
  return null;
}

export function jsHtmlSinkOfAssign(s: Stmt): HtmlSink | null {
  if (s.k === 'assign' && s.target.k === 'member' && DOM_HTML_PROPS.has(s.target.prop)) return { value: s.value, line: s.line, via: 'dom' };
  return null;
}

/** True when a literal fragment of the expression contains markup (`<`), so it must stay HTML. */
export function hasMarkup(e: Expr, vars: Map<string, Expr[]>, seen: Set<string> = new Set()): boolean {
  const rec = (x: Expr): boolean => hasMarkup(x, vars, seen);
  switch (e.k) {
    case 'str':
      return e.value.includes('<');
    case 'tpl':
      return e.parts.some((p) => (typeof p === 'string' ? p.includes('<') : rec(p)));
    case 'binary':
      return rec(e.left) || rec(e.right);
    case 'ternary':
      return rec(e.then) || rec(e.otherwise);
    case 'var': {
      if (seen.has(e.name)) return false;
      seen.add(e.name);
      return (vars.get(e.name) ?? []).some(rec);
    }
    default:
      return false;
  }
}
