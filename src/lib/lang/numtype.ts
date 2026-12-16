import type { Expr, Stmt } from './ast';
import { walk } from './walk';

/** Static numeric kind of an expression, used to tell Python 2 floor division from true division. */
export type NumType = 'int' | 'float' | 'unknown';

const INT_BUILTINS = new Set(['len', 'toInt', 'intdiv', 'floor', 'ceil']);
const FLOAT_BUILTINS = new Set(['toFloat', 'round', 'sqrt']);

export function numTypeOf(e: Expr, vars: ReadonlyMap<string, NumType>): NumType {
  switch (e.k) {
    case 'num':
      return e.isInt ? 'int' : 'float';
    case 'var':
      return vars.get(e.name) ?? 'unknown';
    case 'unary':
      return e.op === '-' || e.op === '+' ? numTypeOf(e.arg, vars) : 'unknown';
    case 'builtin':
      if (INT_BUILTINS.has(e.name)) return 'int';
      if (FLOAT_BUILTINS.has(e.name)) return 'float';
      if ((e.name === 'abs' || e.name === 'min' || e.name === 'max') && e.args.length > 0) {
        const kinds = e.args.map((a) => numTypeOf(a, vars));
        if (kinds.every((t) => t === 'int')) return 'int';
        if (kinds.every((t) => t !== 'unknown')) return 'float';
      }
      return 'unknown';
    case 'binary': {
      if (!['+', '-', '*', '/', '%', '**'].includes(e.op)) return 'unknown';
      const l = numTypeOf(e.left, vars);
      const r = numTypeOf(e.right, vars);
      if (l === 'float' || r === 'float') return 'float';
      if (l === 'int' && r === 'int') return 'int';
      return 'unknown';
    }
    case 'ternary': {
      const a = numTypeOf(e.then, vars);
      return a === numTypeOf(e.otherwise, vars) ? a : 'unknown';
    }
    default:
      return 'unknown';
  }
}

/**
 * Infers the numeric kind of local variables from their assignments. A variable is only typed when
 * every assignment to it agrees; `seed` carries module-level constants and anything known up front.
 */
export function inferNumTypes(body: Stmt[], seed: ReadonlyMap<string, NumType>, params: string[] = []): Map<string, NumType> {
  const assigned = new Map<string, Expr[]>();
  const opaque = new Set<string>(params);
  walk(body, {
    enterFunctions: false,
    stmt: (s) => {
      if (s.k === 'assign' && s.target.k === 'var') {
        if (s.op === '=') assigned.set(s.target.name, [...(assigned.get(s.target.name) ?? []), s.value]);
        else if (s.op === '/=') opaque.add(s.target.name);
        else assigned.set(s.target.name, [...(assigned.get(s.target.name) ?? []), s.value]);
      } else if (s.k === 'foreach') {
        opaque.add(s.value);
        if (s.key) opaque.add(s.key);
      } else if (s.k === 'global') {
        s.names.forEach((n) => opaque.add(n));
      }
    },
  });
  const vars = new Map<string, NumType>(seed);
  for (const name of opaque) vars.delete(name);
  for (const name of assigned.keys()) if (!opaque.has(name)) vars.delete(name);
  // iterate to a fixed point so chains like `a = 1; b = a * 2` resolve
  for (let round = 0; round < 4; round++) {
    let changed = false;
    for (const [name, values] of assigned) {
      if (opaque.has(name)) continue;
      const kinds = values.map((v) => numTypeOf(v, vars));
      const next: NumType = kinds.every((t) => t === 'int') ? 'int' : kinds.every((t) => t !== 'unknown') ? 'float' : 'unknown';
      if (next !== 'unknown' && vars.get(name) !== next) {
        vars.set(name, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return vars;
}
