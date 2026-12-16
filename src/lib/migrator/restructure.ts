import { collectFunctions, ident, str, transform, walk, type Expr, type ExprOf, type Stmt } from '@/lib/lang';
import { assignmentsOf } from '@/lib/analyzer';
import type { PassEnv, Unit } from './passes';
import { INTERNAL, awaitOf, baseName, become, internalCall, isInternal } from './util';

// ---- shared mutable state ------------------------------------------------------------------------

const isLiteral = (e: Expr): boolean =>
  e.k === 'num' || e.k === 'str' || e.k === 'bool' || e.k === 'null' ||
  (e.k === 'array' && e.items.every(isLiteral)) ||
  (e.k === 'dict' && e.entries.every((en) => isLiteral(en.value))) ||
  (e.k === 'unary' && isLiteral(e.arg));

/** Names declared inside a JavaScript function body (not inside nested functions). */
function declaredIn(body: Stmt[]): string[] {
  const names: string[] = [];
  walk(body, {
    enterFunctions: false,
    stmt: (s) => {
      if (s.k === 'assign' && s.decl && s.target.k === 'var') names.push(s.target.name);
      else if (s.k === 'foreach') names.push(s.value, ...(s.key ? [s.key] : []));
      else if (s.k === 'func') names.push(s.name);
    },
  });
  return names;
}

/**
 * Module variables that functions write to move into one explicit state object per file
 * (`cartState.cart`), so every mutation of shared state is visible at the call site.
 */
export function statePass(env: PassEnv): void {
  const owner = new Map<string, string>();
  for (const unit of env.units) {
    const names = new Set([...env.ctx.mutatedGlobals].filter((n) => env.ctx.globals.get(n)?.file === unit.path));
    if (names.size === 0) continue;
    const stateName = `${baseName(unit.path)}State`;
    const entries: Array<{ key: Expr; value: Expr }> = [];
    const moved = new Set<Stmt>();
    const seen = new Set<string>();
    let anchor: Stmt | null = null;
    for (const s of unit.body) {
      if (s.k !== 'assign' || s.op !== '=' || s.target.k !== 'var' || !names.has(s.target.name) || seen.has(s.target.name)) continue;
      seen.add(s.target.name);
      anchor ??= s;
      unit.log.add('scope', s.line);
      if (isLiteral(s.value)) {
        entries.push({ key: str(s.target.name, s.line), value: s.value });
        moved.add(s);
      } else {
        // the initial value is computed: keep the assignment where it is
        entries.push({ key: str(s.target.name, s.line), value: { k: 'null', line: s.line } });
        delete s.decl;
      }
    }
    if (!anchor) continue;
    const first = anchor;
    const decl: Stmt = {
      k: 'assign',
      op: '=',
      decl: 'const',
      target: ident(stateName, first.line),
      value: { k: 'dict', entries, line: first.line },
      line: first.line,
      endLine: first.endLine,
    };
    unit.body = unit.body.flatMap((s) => (s === first ? (moved.has(s) ? [decl] : [decl, s]) : moved.has(s) ? [] : [s]));
    for (const name of seen) owner.set(name, stateName);
  }
  if (owner.size === 0) return;

  for (const unit of env.units) {
    const rewrite = (body: Stmt[], shadow: ReadonlySet<string>) => {
      walk(body, {
        enterFunctions: false,
        stmt: (s) => {
          if (s.k === 'func') {
            const locals = env.ctx.scopes.get(env.ctx.functions.get(s.name)?.node as never)?.locals;
            rewrite(s.body, new Set([...shadow, ...(locals ?? s.params.map((p) => p.name))]));
          } else if (s.k === 'global' && s.names.some((n) => owner.has(n))) {
            unit.log.add('scope', s.line);
            s.names = s.names.filter((n) => !owner.has(n));
          }
        },
        expr: (e) => {
          if (e.k === 'func') {
            const own = [...e.params.map((p) => p.name), ...(unit.dialect === 'js' ? declaredIn(e.body) : [])];
            rewrite(e.body, new Set([...shadow, ...own]));
          } else if (e.k === 'var' && owner.has(e.name) && !shadow.has(e.name)) {
            const stateName = owner.get(e.name) as string;
            become(e, { k: 'index', obj: ident(stateName, e.line), key: str(e.name, e.line), line: e.line });
          }
        },
      });
    };
    // the state object itself is declared with plain keys, so it is not touched by the rewrite
    rewrite(unit.body, new Set());
    unit.body = transform(unit.body, { stmt: (s) => (s.k === 'global' && s.names.length === 0 ? [] : s) });
  }
}

/** `var` has function scope and hoisting; the emitters print block-scoped declarations instead. */
export function declarationPass(env: PassEnv): void {
  for (const unit of env.units) {
    if (unit.dialect !== 'js') continue;
    walk(unit.body, {
      stmt: (s) => {
        if (s.k === 'assign' && s.decl === 'var') unit.log.add('scope', s.line);
      },
    });
  }
}

// ---- jQuery callbacks → async/await --------------------------------------------------------------

type FuncExpr = ExprOf<'func'>;

function jqueryCall(s: Stmt): { method: string; call: ExprOf<'call'> } | null {
  if (s.k !== 'expr' || s.expr.k !== 'call') return null;
  const callee = s.expr.callee;
  if (callee.k !== 'member' || callee.obj.k !== 'var' || (callee.obj.name !== '$' && callee.obj.name !== 'jQuery')) return null;
  return { method: callee.prop, call: s.expr };
}

const endsFlow = (s: Stmt | undefined): boolean => !!s && (s.k === 'return' || s.k === 'throw');

interface Request {
  url: Expr;
  options: Array<{ key: Expr; value: Expr }>;
  success?: FuncExpr;
  error?: FuncExpr;
}

const AJAX_KEYS = new Set(['url', 'type', 'method', 'data', 'dataType', 'success', 'error']);

function requestOf(method: string, call: ExprOf<'call'>): Request | null {
  const line = call.line;
  const option = (key: string, value: Expr) => ({ key: str(key, line), value });
  if (method === 'get' || method === 'getJSON' || method === 'post') {
    const args = [...call.args];
    const url = args.shift();
    if (!url) return null;
    const last = args[args.length - 1];
    const success = last && last.k === 'func' ? (args.pop() as FuncExpr) : undefined;
    if (args.length > 1 || args.some((a) => a.k === 'func')) return null;
    const options: Request['options'] = [];
    if (method === 'post') options.push(option('method', str('POST', line)));
    if (args[0]) options.push(option(method === 'post' ? 'body' : 'query', args[0]));
    return { url, options, success };
  }
  if (method !== 'ajax' || call.args.length !== 1 || call.args[0].k !== 'dict') return null;
  const settings = new Map<string, Expr>();
  for (const en of call.args[0].entries) {
    if (en.key.k !== 'str' || !AJAX_KEYS.has(en.key.value)) return null;
    settings.set(en.key.value, en.value);
  }
  const url = settings.get('url');
  const success = settings.get('success');
  const error = settings.get('error');
  if (!url || (success && success.k !== 'func') || (error && error.k !== 'func')) return null;
  const verb = settings.get('type') ?? settings.get('method');
  const options: Request['options'] = [];
  if (verb) options.push(option('method', verb));
  const data = settings.get('data');
  const isGet = !verb || (verb.k === 'str' && verb.value.toUpperCase() === 'GET');
  if (data) options.push(option(isGet ? 'query' : 'body', data));
  return { url, options, success: success as FuncExpr | undefined, error: error as FuncExpr | undefined };
}

function requestStmts(req: Request, line: number, endLine: number, taken: Set<string>): Stmt[] | null {
  const { success, error } = req;
  if ((success && success.params.length > 1) || (error && error.params.length > 1)) return null;
  const name = success?.params[0]?.name;
  if (name && taken.has(name)) return null;
  const args: Expr[] = [req.url];
  if (req.options.length > 0) args.push({ k: 'dict', entries: req.options, line });
  const request = awaitOf(internalCall(INTERNAL.request, args, line));
  const at = { line, endLine: line };
  const out: Stmt[] = [];
  if (!error) {
    out.push(name ? { k: 'assign', op: '=', decl: 'const', target: ident(name, line), value: request, ...at } : { k: 'expr', expr: request, ...at });
  } else {
    const failed = [...error.body];
    if (!endsFlow(failed[failed.length - 1])) failed.push({ k: 'return', line: error.line, endLine: error.line });
    if (name) out.push({ k: 'assign', op: '=', decl: 'let', target: ident(name, line), value: { k: 'null', line }, ...at });
    out.push({
      k: 'try',
      body: [name ? { k: 'assign', op: '=', target: ident(name, line), value: request, ...at } : { k: 'expr', expr: request, ...at }],
      handlers: [{ name: error.params[0]?.name, body: failed, line: error.line }],
      line,
      endLine,
    });
  }
  if (name) taken.add(name);
  if (success) out.push(...success.body);
  return out;
}

function hasOwnReturn(body: Stmt[]): boolean {
  let found = false;
  walk(body, {
    enterFunctions: false,
    stmt: (s) => {
      if (s.k === 'return') found = true;
    },
  });
  return found;
}

function usesName(body: Stmt[], name: string): boolean {
  let found = false;
  walk(body, {
    expr: (e) => {
      if (e.k === 'var' && e.name === name) found = true;
    },
  });
  return found;
}

export function asyncPass(env: PassEnv): void {
  for (const unit of env.units) {
    if (unit.dialect !== 'js') continue;

    // $.each(list, function (i, item) { ... })  →  for (const item of list) { ... }
    unit.body = transform(unit.body, {
      stmt: (s) => {
        const jq = jqueryCall(s);
        if (!jq || jq.method !== 'each' || jq.call.args.length !== 2) return s;
        const [list, fn] = jq.call.args;
        if (fn.k !== 'func' || fn.params.length !== 2 || hasOwnReturn(fn.body)) return s;
        unit.log.add('async', s.line);
        const key = usesName(fn.body, fn.params[0].name) ? fn.params[0].name : undefined;
        return { k: 'foreach', key, value: fn.params[1].name, iter: list, body: fn.body, line: s.line, endLine: s.endLine };
      },
    });

    const functions: Array<{ params: string[]; body: Stmt[] }> = [];
    walk(unit.body, {
      stmt: (s) => {
        if (s.k === 'func') functions.push({ params: s.params.map((p) => p.name), body: s.body });
      },
      expr: (e) => {
        if (e.k === 'func') functions.push({ params: e.params.map((p) => p.name), body: e.body });
      },
    });
    const inlined = new WeakSet<Stmt[]>();
    for (const fn of functions) {
      if (inlined.has(fn.body)) continue;
      const taken = new Set([...fn.params, ...assignmentsOf(fn.body).keys()]);
      for (;;) {
        const last = fn.body[fn.body.length - 1];
        const jq = last ? jqueryCall(last) : null;
        if (!last || !jq || !['get', 'getJSON', 'post', 'ajax'].includes(jq.method)) break;
        const request = requestOf(jq.method, jq.call);
        const stmts = request && requestStmts(request, last.line, last.endLine, taken);
        if (!request || !stmts) {
          unit.log.unresolved('manual', last.line, `$.${jq.method}(...) uses options or callbacks that could not be converted to async/await automatically.`);
          break;
        }
        if (request.success) inlined.add(request.success.body);
        if (request.error) inlined.add(request.error.body);
        unit.log.add('async', last.line);
        fn.body.splice(fn.body.length - 1, 1, ...stmts);
      }
    }
    // requests that are not the last statement of their function keep their callbacks
    walk(unit.body, {
      stmt: (s) => {
        const jq = jqueryCall(s);
        if (jq && ['get', 'getJSON', 'post', 'ajax'].includes(jq.method)) {
          unit.log.unresolved('manual', s.line, `$.${jq.method}(...) is followed by more code, so its callbacks were kept; convert it to await by hand.`);
        }
      },
    });
  }
}

// ---- await propagation ---------------------------------------------------------------------------

function awaitsDirectly(body: Stmt[]): boolean {
  let found = false;
  walk(body, {
    enterFunctions: false,
    expr: (e) => {
      if (isInternal(e, INTERNAL.await)) found = true;
    },
  });
  return found;
}

/**
 * A function that awaits is async, so its callers must await it too. Returns the names of every
 * function that ended up async.
 */
export function awaitPass(env: PassEnv): Set<string> {
  const asyncFns = new Set<string>();
  const named = env.units.flatMap((unit) => collectFunctions(unit.body));
  for (const fn of named) if (awaitsDirectly(fn.body)) asyncFns.add(fn.name);

  const wrapped = new WeakSet<Expr>();
  const wrapCalls = (body: Stmt[]): boolean => {
    let changed = false;
    walk(body, {
      enterFunctions: false,
      expr: (e) => {
        if (e.k === 'func') {
          if (wrapCalls(e.body)) changed = true;
          return;
        }
        if (e.k !== 'call' || e.callee.k !== 'var' || !asyncFns.has(e.callee.name) || wrapped.has(e)) return;
        const inner: ExprOf<'call'> = { ...e };
        wrapped.add(inner);
        become(e, awaitOf(inner));
        changed = true;
      },
    });
    return changed;
  };

  for (let changed = true; changed; ) {
    changed = false;
    for (const fn of named) {
      if (wrapCalls(fn.body)) changed = true;
      if (!asyncFns.has(fn.name) && awaitsDirectly(fn.body)) {
        asyncFns.add(fn.name);
        changed = true;
      }
    }
  }
  for (const unit of env.units) wrapCalls(unit.body.filter((s) => s.k !== 'func'));
  return asyncFns;
}

/** True when the unit is a PHP page script: it has statements that run on every request. */
export function isPageScript(unit: Unit): boolean {
  if (unit.dialect !== 'php') return false;
  return unit.body.some((s) => {
    if (s.k === 'func' || s.k === 'include' || s.k === 'comment' || s.k === 'global') return false;
    if (s.k === 'assign' && s.decl === 'const') return false;
    if (s.k === 'html' && s.text.trim() === '') return false;
    return true;
  });
}
