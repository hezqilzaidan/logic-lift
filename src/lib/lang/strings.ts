import type { Expr } from './ast';

/** String/array methods the parity interpreter can execute; calling them does not make a function impure. */
export const PURE_METHODS = new Set([
  'indexOf', 'substring', 'substr', 'slice', 'split', 'charAt', 'startsWith', 'endsWith', 'includes', 'replace',
  'concat', 'startswith', 'endswith',
]);

/** Direct sub-expressions of a node (function-expression bodies are not included). */
export function childExprs(e: Expr): Expr[] {
  switch (e.k) {
    case 'tpl':
      return e.parts.filter((p): p is Expr => typeof p !== 'string');
    case 'member':
      return [e.obj];
    case 'index':
      return [e.obj, e.key];
    case 'call':
    case 'new':
      return [e.callee, ...e.args];
    case 'builtin':
      return e.args;
    case 'unary':
      return [e.arg];
    case 'binary':
      return [e.left, e.right];
    case 'ternary':
      return [e.cond, e.then, e.otherwise];
    case 'array':
      return e.items;
    case 'dict':
      return e.entries.flatMap((en) => [en.key, en.value]);
    case 'kwarg':
      return [e.value];
    case 'assignx':
      return [e.target, e.value];
    case 'query':
      return e.params;
    default:
      return [];
  }
}

/**
 * Flattens string building (`"a" . $b`, `'a' + b`, interpolation) into literal and dynamic parts.
 * Returns null when the expression is not recognisably a string under construction.
 */
export function flattenString(e: Expr): Array<string | Expr> | null {
  const parts = flatten(e);
  return parts.some((p) => typeof p === 'string') ? merge(parts) : null;
}

function flatten(e: Expr): Array<string | Expr> {
  if (e.k === 'str') return [e.value];
  if (e.k === 'tpl') return e.parts.flatMap((p) => (typeof p === 'string' ? [p] : flatten(p)));
  if (e.k === 'binary' && (e.op === 'concat' || e.op === '+')) {
    const left = flatten(e.left);
    const right = flatten(e.right);
    // `a + b` with no literal on either side is arithmetic, not string building
    if (e.op === '+' && !left.some((p) => typeof p === 'string') && !right.some((p) => typeof p === 'string')) return [e];
    return [...left, ...right];
  }
  if (e.k === 'builtin' && e.name === 'toStr' && e.args.length === 1) return flatten(e.args[0]);
  return [e];
}

function merge(parts: Array<string | Expr>): Array<string | Expr> {
  const out: Array<string | Expr> = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (typeof p === 'string' && typeof last === 'string') out[out.length - 1] = last + p;
    else out.push(p);
  }
  return out;
}

const SQL_START = /^\s*(SELECT\b|INSERT\s+INTO\b|UPDATE\s+\w|DELETE\s+FROM\b|REPLACE\s+INTO\b)/i;

export interface SqlShape {
  parts: Array<string | Expr>;
  /** Statement text with `?` standing in for every dynamic part. */
  text: string;
  dynamic: boolean;
  operation: 'select' | 'insert' | 'update' | 'delete' | 'other';
  tables: string[];
}

/** Recognises an expression that builds a SQL statement. */
export function sqlShape(e: Expr): SqlShape | null {
  const parts = flattenString(e);
  if (!parts || typeof parts[0] !== 'string' || !SQL_START.test(parts[0])) return null;
  const text = parts.map((p) => (typeof p === 'string' ? p : '?')).join('').replace(/\s+/g, ' ').trim();
  const verb = text.slice(0, 6).toLowerCase();
  const operation =
    verb === 'select' ? 'select' : verb === 'insert' || verb === 'replac' ? 'insert' : verb === 'update' ? 'update' : verb === 'delete' ? 'delete' : 'other';
  const tables = new Set<string>();
  const re = /\b(?:FROM|JOIN|INTO|UPDATE)\s+`?([A-Za-z_][\w.]*)`?/gi;
  for (let m = re.exec(text); m; m = re.exec(text)) tables.add(m[1].toLowerCase());
  return { parts, text, dynamic: parts.some((p) => typeof p !== 'string'), operation, tables: [...tables] };
}
