import { collectFunctions, walk, type Dialect, type Expr, type Param, type Stmt } from '@/lib/lang';
import { INTERNAL } from './util';

/** Static type of a value, as far as usage and assignments reveal it. */
export type Ty = { nullable?: boolean } & (
  | { t: 'unknown' | 'any' | 'num' | 'str' | 'bool' | 'null' | 'void' | 'query' }
  | { t: 'arr'; of: Ty }
  | { t: 'map'; of: Ty }
  | { t: 'rec'; fields: Map<string, Ty> }
);

export const UNKNOWN: Ty = { t: 'unknown' };
const ANY: Ty = { t: 'any' };
const NUM: Ty = { t: 'num' };
const STR: Ty = { t: 'str' };
const BOOL: Ty = { t: 'bool' };
const arr = (of: Ty): Ty => ({ t: 'arr', of });
const rec = (key: string, ty: Ty): Ty => ({ t: 'rec', fields: new Map([[key, ty]]) });

export const isKnown = (ty: Ty): boolean => ty.t !== 'unknown' && ty.t !== 'any';

export function join(a: Ty, b: Ty, depth = 0): Ty {
  if (a.t === 'unknown') return b;
  if (b.t === 'unknown') return a;
  const aEmpty = a.t === 'null' || a.t === 'void';
  const bEmpty = b.t === 'null' || b.t === 'void';
  if (aEmpty) return bEmpty ? a : { ...b, nullable: true };
  if (bEmpty) return { ...a, nullable: true };
  const nullable = a.nullable || b.nullable;
  const done = (ty: Ty): Ty => (nullable ? { ...ty, nullable: true } : ty);
  if (a.t === 'any' || b.t === 'any' || depth > 6) return done(ANY);
  if (a.t === 'arr' && b.t === 'arr') return done(arr(join(a.of, b.of, depth + 1)));
  if (a.t === 'rec' && b.t === 'rec') {
    const fields = new Map(a.fields);
    for (const [key, ty] of b.fields) fields.set(key, join(fields.get(key) ?? UNKNOWN, ty, depth + 1));
    return done({ t: 'rec', fields });
  }
  if ((a.t === 'rec' || a.t === 'map') && (b.t === 'rec' || b.t === 'map')) {
    const all = [a, b].flatMap((x) => (x.t === 'rec' ? [...x.fields.values()] : x.t === 'map' ? [x.of] : []));
    return done({ t: 'map', of: all.reduce((acc, ty) => join(acc, ty, depth + 1), UNKNOWN) });
  }
  if (a.t === b.t) return done({ t: a.t } as Ty);
  return done(ANY);
}

/** Structural signature, used to recognise the same record shape twice. */
export function tyKey(ty: Ty): string {
  const base =
    ty.t === 'arr' ? `${tyKey(ty.of)}[]`
    : ty.t === 'map' ? `map<${tyKey(ty.of)}>`
    : ty.t === 'rec' ? `{${[...ty.fields].map(([k, v]) => `${k}:${tyKey(v)}`).sort().join(',')}}`
    : ty.t;
  return ty.nullable ? `${base}?` : base;
}

export interface FnSig {
  params: Ty[];
  ret: Ty;
}

export interface Types {
  fns: Map<string, FnSig>;
  globals: Map<string, Ty>;
  /** Variable types per scope: `fn:<name>` or `script:<path>`. */
  vars: Map<string, Map<string, Ty>>;
  typeOf(e: Expr, scope: string, dialect: Dialect): Ty;
}

export const fnScope = (name: string): string => `fn:${name}`;
export const scriptScope = (path: string): string => `script:${path}`;

const NUM_BUILTINS = new Set(['len', 'round', 'jsround', 'floor', 'ceil', 'abs', 'min', 'max', 'pow', 'sqrt', 'toInt', 'toFloat', 'sum', 'intdiv', 'safeNum']);
const STR_BUILTINS = new Set(['toStr', 'fixed', 'numfmt', 'upper', 'lower', 'trim', 'join', 'escapeHtml', 'strRepeat', 'padLeft', 'padRight']);
const BOOL_BUILTINS = new Set(['has', 'isset', 'empty', 'inArray', 'isNumeric', 'truthy']);
const STR_ARG = new Set(['upper', 'lower', 'trim', 'padLeft', 'padRight', 'strRepeat']);
const NUM_ARG = new Set(['round', 'jsround', 'floor', 'ceil', 'abs', 'fixed', 'numfmt', 'sqrt', 'pow']);
const STR_METHODS = new Set(['substring', 'substr', 'charAt', 'replace', 'toUpperCase', 'toLowerCase', 'trim', 'strip', 'upper', 'lower']);
const BOOL_METHODS = new Set(['startsWith', 'endsWith', 'includes', 'startswith', 'endswith']);
const ARITHMETIC = new Set(['-', '*', '/', '%', '**', '&', '|', '^', '<<', '>>']);
const ORDERING = new Set(['<', '<=', '>', '>=']);
const EQUALITY = new Set(['==', '!=', '===', '!==']);

type Lookup = (name: string) => Ty;

function elementOf(ty: Ty): Ty {
  if (ty.t === 'arr' || ty.t === 'map') return ty.of;
  if (ty.t === 'str') return STR;
  return UNKNOWN;
}

function typeOfExpr(e: Expr, get: Lookup, dialect: Dialect, fns: Map<string, FnSig>): Ty {
  const of = (x: Expr) => typeOfExpr(x, get, dialect, fns);
  switch (e.k) {
    case 'num':
      return NUM;
    case 'str':
    case 'tpl':
    case 'env':
      return STR;
    case 'bool':
      return BOOL;
    case 'null':
      return { t: 'null' };
    case 'var':
      return get(e.name);
    case 'member': {
      const obj = of(e.obj);
      return obj.t === 'rec' ? (obj.fields.get(e.prop) ?? UNKNOWN) : UNKNOWN;
    }
    case 'index': {
      const obj = of(e.obj);
      if (obj.t === 'rec') return e.key.k === 'str' ? (obj.fields.get(e.key.value) ?? UNKNOWN) : UNKNOWN;
      return elementOf(obj);
    }
    case 'call': {
      if (e.callee.k === 'var') {
        const name = e.callee.name;
        if (name === INTERNAL.await) return e.args[0] ? of(e.args[0]) : UNKNOWN;
        if (name === INTERNAL.dbQuery) return arr({ t: 'map', of: ANY });
        if (name === INTERNAL.lastInsertId || name === INTERNAL.affectedRows) return NUM;
        if (name === INTERNAL.run) return { t: 'void' };
        if (name.startsWith('__')) return ANY;
        return fns.get(name)?.ret ?? UNKNOWN;
      }
      if (e.callee.k === 'member') {
        const prop = e.callee.prop;
        if (prop === 'indexOf' || prop === 'find') return NUM;
        if (BOOL_METHODS.has(prop)) return BOOL;
        if (prop === 'split') return arr(STR);
        if (prop === 'toFixed') return STR;
        if (STR_METHODS.has(prop) || prop === 'slice' || prop === 'concat') {
          const obj = of(e.callee.obj);
          if (obj.t === 'str') return STR;
          if (obj.t === 'arr' && (prop === 'slice' || prop === 'concat')) return obj;
        }
      }
      return UNKNOWN;
    }
    case 'builtin':
      if (NUM_BUILTINS.has(e.name)) return NUM;
      if (STR_BUILTINS.has(e.name)) return STR;
      if (BOOL_BUILTINS.has(e.name)) return BOOL;
      if (e.name === 'keys') return arr(STR);
      if (e.name === 'range') return arr(NUM);
      if (e.name === 'values') return arr(e.args[0] ? elementOf(of(e.args[0])) : UNKNOWN);
      if (e.name === 'push') return { t: 'void' };
      return UNKNOWN;
    case 'unary':
      return e.op === '!' ? BOOL : e.op === 'typeof' ? STR : NUM;
    case 'binary': {
      if (ARITHMETIC.has(e.op)) return NUM;
      if (e.op === 'concat') return STR;
      if (ORDERING.has(e.op) || EQUALITY.has(e.op) || e.op === 'in' || e.op === 'notin' || e.op === 'instanceof') return BOOL;
      const left = of(e.left);
      const right = of(e.right);
      if (e.op === '+') {
        if (dialect === 'php') return NUM;
        if (left.t === 'str' || right.t === 'str') return STR;
        if (left.t === 'num' && right.t === 'num') return NUM;
        return UNKNOWN;
      }
      if (e.op === 'and' || e.op === 'or') return dialect === 'php' ? BOOL : join(left, right);
      if (e.op === '??') return join(left.nullable ? { ...left, nullable: false } : left, right);
      return UNKNOWN;
    }
    case 'ternary':
      return join(of(e.then), of(e.otherwise));
    case 'array':
      return arr(e.items.reduce<Ty>((acc, item) => join(acc, of(item)), UNKNOWN));
    case 'dict': {
      if (e.entries.every((en) => en.key.k === 'str')) {
        return { t: 'rec', fields: new Map(e.entries.map((en) => [(en.key as { value: string }).value, of(en.value)])) };
      }
      return { t: 'map', of: e.entries.reduce<Ty>((acc, en) => join(acc, of(en.value)), UNKNOWN) };
    }
    case 'kwarg':
    case 'assignx':
      return of(e.value);
    case 'query':
      return { t: 'query' };
    case 'input':
      return e.source.endsWith('[]') ? arr(STR) : STR;
    case 'func':
    case 'new':
    case 'rawx':
      return ANY;
  }
}

interface ScopeDef {
  id: string;
  dialect: Dialect;
  params: Param[];
  body: Stmt[];
  fn: string | null;
}

export interface TypedUnit {
  path: string;
  dialect: Dialect;
  body: Stmt[];
}

/** Infers parameter, variable and return types for a whole project. */
export function inferTypes(units: TypedUnit[]): Types {
  const fns = new Map<string, FnSig>();
  const globals = new Map<string, Ty>();
  const vars = new Map<string, Map<string, Ty>>();
  const callHints = new Map<string, Ty[]>();

  const scopes: ScopeDef[] = [];
  for (const unit of units) {
    scopes.push({ id: scriptScope(unit.path), dialect: unit.dialect, params: [], body: unit.body.filter((s) => s.k !== 'func'), fn: null });
    for (const fn of collectFunctions(unit.body)) {
      if (fns.has(fn.name)) continue;
      fns.set(fn.name, { params: fn.params.map(() => UNKNOWN), ret: UNKNOWN });
      scopes.push({ id: fnScope(fn.name), dialect: unit.dialect, params: fn.params, body: fn.body, fn: fn.name });
    }
  }

  const analyze = (scope: ScopeDef): void => {
    const { dialect, body } = scope;
    const sig = scope.fn ? fns.get(scope.fn) : undefined;
    const local = new Map<string, Ty>();
    scope.params.forEach((p, i) => local.set(p.name, join(sig?.params[i] ?? UNKNOWN, callHints.get(scope.fn ?? '')?.[i] ?? UNKNOWN)));

    // which names belong to this scope
    const declared = new Set(scope.params.map((p) => p.name));
    const released = new Set<string>();
    walk(body, {
      stmt: (s) => {
        if (s.k === 'assign' && s.target.k === 'var' && (dialect !== 'js' || s.decl || scope.fn === null)) declared.add(s.target.name);
        else if (s.k === 'foreach') {
          declared.add(s.value);
          if (s.key) declared.add(s.key);
        } else if (s.k === 'global') s.names.forEach((n) => released.add(n));
        else if (s.k === 'try') s.handlers.forEach((h) => h.name && declared.add(h.name));
        else if (s.k === 'with' && s.name) declared.add(s.name);
      },
      expr: (e) => {
        if (e.k === 'func') e.params.forEach((p) => declared.add(p.name));
        if (e.k === 'assignx' && e.target.k === 'var' && dialect !== 'js') declared.add(e.target.name);
      },
    });
    for (const n of released) declared.delete(n);

    const get: Lookup = (name) => local.get(name) ?? globals.get(name) ?? UNKNOWN;
    const of = (e: Expr) => typeOfExpr(e, get, dialect, fns);
    const set = (name: string, ty: Ty) => {
      if (declared.has(name)) local.set(name, ty);
      else globals.set(name, ty);
    };
    const selfConversion = (name: string, value: Expr) =>
      value.k === 'builtin' && (value.name === 'toInt' || value.name === 'toFloat') && value.args[0]?.k === 'var' && value.args[0].name === name;

    const forward = () => {
      walk(body, {
        stmt: (s) => {
          if (s.k === 'assign' && s.target.k === 'var') {
            const name = s.target.name;
            const current = get(name);
            const value = of(s.value);
            if (s.op === '=') set(name, selfConversion(name, s.value) ? ANY : join(current, value));
            else if (s.op === '.=') set(name, STR);
            else if (s.op === '+=') set(name, dialect !== 'php' && (current.t === 'str' || value.t === 'str') ? STR : join(current, NUM));
            else set(name, join(current, NUM));
          } else if (s.k === 'foreach') {
            const iter = of(s.iter);
            set(s.value, join(get(s.value), elementOf(iter)));
            if (s.key) set(s.key, iter.t === 'arr' ? NUM : iter.t === 'map' || iter.t === 'rec' ? STR : get(s.key));
          } else if (s.k === 'try') {
            for (const h of s.handlers) if (h.name) set(h.name, ANY);
          }
        },
        expr: (e) => {
          if (e.k === 'assignx' && e.target.k === 'var') set(e.target.name, join(get(e.target.name), of(e.value)));
        },
      });
    };

    const hints = new Map<string, Ty>();
    const expect = (e: Expr, ty: Ty): void => {
      if (ty.t === 'unknown' || ty.t === 'null' || ty.t === 'void') return;
      if (e.k === 'var') hints.set(e.name, join(hints.get(e.name) ?? UNKNOWN, ty));
      else if (e.k === 'member') {
        // a Python attribute belongs to an object (connection, cursor, module), never to a dict
        if (dialect !== 'py') expect(e.obj, rec(e.prop, ty));
      } else if (e.k === 'index') {
        if (e.key.k === 'str') expect(e.obj, rec(e.key.value, ty));
        else {
          const key = of(e.key);
          if (key.t === 'num') expect(e.obj, arr(ty));
          else if (key.t === 'str') expect(e.obj, { t: 'map', of: ty });
        }
      } else if (e.k === 'call' && e.callee.k === 'var' && e.callee.name === INTERNAL.await && e.args[0]) expect(e.args[0], ty);
    };
    const primitive = (ty: Ty) => ty.t === 'num' || ty.t === 'str' || ty.t === 'bool';

    const gather = () => {
      walk(body, {
        stmt: (s) => {
          if (s.k === 'foreach') {
            const item = join(get(s.value), hints.get(s.value) ?? UNKNOWN);
            expect(s.iter, s.key && dialect !== 'js' && of(s.iter).t !== 'arr' && get(s.key).t === 'str' ? { t: 'map', of: item } : arr(item));
          } else if (s.k === 'assign' && s.op === '=' && s.target.k === 'var' && (s.value.k === 'index' || s.value.k === 'member' || s.value.k === 'var')) {
            expect(s.value, hints.get(s.target.name) ?? UNKNOWN);
          } else if (s.k === 'assign' && s.target.k !== 'var') {
            // writing `x['field'] = value` tells us x is a record with that field
            const value = of(s.value);
            expect(s.target, isKnown(value) ? value : UNKNOWN);
            if (s.target.k === 'index' && s.target.key.k === 'str') expect(s.target.obj, rec(s.target.key.value, UNKNOWN));
            if (s.target.k === 'member' && dialect !== 'py') expect(s.target.obj, rec(s.target.prop, UNKNOWN));
          }
        },
        expr: (e) => {
          if (e.k === 'binary') {
            const left = of(e.left);
            const right = of(e.right);
            if (ARITHMETIC.has(e.op) || (e.op === '+' && dialect === 'php')) {
              expect(e.left, NUM);
              expect(e.right, NUM);
            } else if (e.op === '+' || ORDERING.has(e.op)) {
              if (right.t === 'num') expect(e.left, NUM);
              if (left.t === 'num') expect(e.right, NUM);
            } else if (EQUALITY.has(e.op)) {
              if (primitive(right)) expect(e.left, { t: right.t } as Ty);
              if (primitive(left)) expect(e.right, { t: left.t } as Ty);
            } else if ((e.op === 'in' || e.op === 'notin') && right.t === 'arr' && primitive(right.of)) {
              expect(e.left, { t: right.of.t } as Ty);
            }
          } else if (e.k === 'builtin') {
            const first = e.args[0];
            if (!first) return;
            if (STR_ARG.has(e.name)) expect(first, STR);
            else if (NUM_ARG.has(e.name)) expect(first, NUM);
            else if (e.name === 'push' && e.args[1]) expect(first, arr(of(e.args[1])));
            else if (e.name === 'has' && e.args[1]?.k === 'str') expect(first, rec(e.args[1].value, UNKNOWN));
          } else if (e.k === 'index' || e.k === 'member') {
            // reading a field or element at all is a hint about the container
            if (e.k === 'member') {
              if (dialect !== 'py') expect(e.obj, rec(e.prop, UNKNOWN));
            } else if (e.key.k === 'str') expect(e.obj, rec(e.key.value, UNKNOWN));
            else if (of(e.key).t === 'num') expect(e.obj, arr(UNKNOWN));
          } else if (e.k === 'call' && e.callee.k === 'var') {
            const callee = fns.get(e.callee.name);
            if (!callee) return;
            const seen = callHints.get(e.callee.name) ?? [];
            e.args.forEach((arg, i) => {
              if (callee.params[i]) expect(arg, callee.params[i]);
              const given = of(arg);
              if (isKnown(given)) seen[i] = join(seen[i] ?? UNKNOWN, given);
            });
            callHints.set(e.callee.name, seen);
          } else if (e.k === 'call' && e.callee.k === 'member' && (STR_METHODS.has(e.callee.prop) || BOOL_METHODS.has(e.callee.prop))) {
            expect(e.callee.obj, STR);
          }
        },
      });
    };

    forward();
    for (let round = 0; round < 3; round++) {
      gather();
      for (const [name, hint] of hints) set(name, join(get(name), hint));
      forward();
    }

    vars.set(scope.id, local);
    if (scope.fn && sig) {
      let ret: Ty = UNKNOWN;
      let bare = false;
      walk(body, {
        enterFunctions: false,
        stmt: (s) => {
          if (s.k !== 'return') return;
          if (s.value) ret = join(ret, of(s.value));
          else bare = true;
        },
      });
      const returned: Ty = ret;
      sig.ret = returned.t === 'unknown' && !hasReturnValue(body) ? { t: 'void' } : bare && isKnown(returned) ? { ...returned, nullable: true } : returned;
      sig.params = scope.params.map((p) => local.get(p.name) ?? UNKNOWN);
    } else {
      for (const s of body) if (s.k === 'assign' && s.target.k === 'var') globals.set(s.target.name, local.get(s.target.name) ?? UNKNOWN);
    }
  };

  for (let round = 0; round < 4; round++) for (const scope of scopes) analyze(scope);

  const scopeDialect = new Map(scopes.map((s) => [s.id, s.dialect]));
  return {
    fns,
    globals,
    vars,
    typeOf: (e, scope, dialect) => {
      const local = vars.get(scope);
      return typeOfExpr(e, (name) => local?.get(name) ?? globals.get(name) ?? UNKNOWN, dialect ?? scopeDialect.get(scope) ?? 'js', fns);
    },
  };
}

function hasReturnValue(body: Stmt[]): boolean {
  let found = false;
  walk(body, {
    enterFunctions: false,
    stmt: (s) => {
      if (s.k === 'return' && s.value) found = true;
    },
  });
  return found;
}
