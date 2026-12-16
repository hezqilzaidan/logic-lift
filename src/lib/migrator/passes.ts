import {
  builtin,
  calleeName,
  flattenString,
  printExpr,
  sqlShape,
  str,
  transform,
  walk,
  type Dialect,
  type Expr,
  type ExprOf,
  type Stmt,
} from '@/lib/lang';
import {
  SHELL_CALLS,
  assignmentsOf,
  classifyDivisions,
  hasMarkup,
  isHtmlSafe,
  jsHtmlSinkOfAssign,
  jsHtmlSinkOfExpr,
  looksLikeSecretName,
  type HtmlEnv,
  type ProjectContext,
} from '@/lib/analyzer';
import type { TargetInfo } from '@/lib/types';
import type { FixLog } from './fixes';
import { INTERNAL, awaitOf, become, cloneExpr, commentStmt, envName, internalCall } from './util';

/** One file on its way through the migration passes. */
export interface Unit {
  path: string;
  dialect: Dialect;
  body: Stmt[];
  log: FixLog;
}

export interface PassEnv {
  ctx: ProjectContext;
  units: Unit[];
  target: TargetInfo;
}

const callName = (e: Expr): string | null => (e.k === 'call' && e.callee.k === 'var' ? e.callee.name : null);
const unwrapOr = (e: Expr): Expr => (e.k === 'binary' && e.op === 'or' ? e.left : e);

// ---- secrets -------------------------------------------------------------------------------------

const SECRET_LITERAL = /^(sk_(live|test)_|AKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{20,}|xox[bp]-)/;

function secretsPass(unit: Unit): void {
  const toEnv = (name: string, value: Expr) => {
    if (value.k !== 'str' || value.value.length < 4) return;
    if (!looksLikeSecretName(name) && !SECRET_LITERAL.test(value.value)) return;
    unit.log.add('secret', value.line);
    become(value, { k: 'env', name: envName(name), line: value.line });
  };
  walk(unit.body, {
    stmt: (s) => {
      if (s.k === 'assign' && s.op === '=' && s.target.k === 'var') toEnv(s.target.name, s.value);
    },
    expr: (e) => {
      if (e.k === 'kwarg') toEnv(e.name, e.value);
      if (e.k === 'dict') for (const en of e.entries) if (en.key.k === 'str') toEnv(en.key.value, en.value);
    },
  });
}

// ---- SQL -----------------------------------------------------------------------------------------

const SQL_CONFIRM: Record<string, RegExp> = {
  select: /\bFROM\b|^SELECT\s+[\d@(]/i,
  insert: /\bVALUES\b|\bSELECT\b|\bSET\b/i,
  update: /\bSET\b/i,
  delete: /\bFROM\b/i,
  other: /$^/,
};

function toQuery(e: Expr): ExprOf<'query'> | null {
  if (e.k !== 'str' && e.k !== 'tpl' && e.k !== 'binary') return null;
  const shape = sqlShape(e);
  if (!shape || !SQL_CONFIRM[shape.operation].test(shape.text)) return null;
  const sql: string[] = [''];
  const params: Expr[] = [];
  for (const part of shape.parts) {
    if (typeof part === 'string') sql[sql.length - 1] += part;
    else {
      params.push(part);
      sql.push('');
    }
  }
  // the driver quotes values itself: drop the quotes (and LIKE wildcards) wrapped around a placeholder
  for (let i = 0; i < params.length; i++) {
    const open = /(['"])(%?)$/.exec(sql[i]);
    if (!open) continue;
    const close = new RegExp(`^(%?)${open[1]}`).exec(sql[i + 1]);
    if (!close) continue;
    sql[i] = sql[i].slice(0, -open[0].length);
    sql[i + 1] = sql[i + 1].slice(close[0].length);
    if (open[2] || close[1]) {
      const parts: Array<string | Expr> = [];
      if (open[2]) parts.push('%');
      parts.push(params[i]);
      if (close[1]) parts.push('%');
      params[i] = { k: 'tpl', parts, line: params[i].line };
    }
  }
  return { k: 'query', sql: sql.map((s) => s.replace(/\s+/g, ' ')), params, mode: shape.operation === 'select' ? 'read' : 'write', line: e.line };
}

function sqlPass(unit: Unit): void {
  const queryVars = new Set<string>();
  walk(unit.body, {
    expr: (e) => {
      const query = toQuery(e);
      if (!query) return;
      if (query.params.length > 0) unit.log.add('sql', e.line);
      become(e, query);
    },
  });
  walk(unit.body, {
    stmt: (s) => {
      if (s.k !== 'assign' || s.target.k !== 'var') return;
      if (s.op === '=' && s.value.k === 'query') queryVars.add(s.target.name);
      else if ((s.op === '.=' || s.op === '+=') && queryVars.has(s.target.name)) {
        unit.log.unresolved('manual', s.line, `SQL text is extended at runtime (${s.target.name}); move the appended condition into the parameterised query.`);
      }
    },
  });
}

// ---- PHP mysql_* extension -----------------------------------------------------------------------

const CONNECT = new Set(['mysql_connect', 'mysql_pconnect']);
const CONNECTION_SETUP = new Set(['mysql_select_db', 'mysql_close', 'mysql_set_charset']);
const FETCH = new Set(['mysql_fetch_assoc', 'mysql_fetch_array', 'mysql_fetch_row', 'mysql_fetch_object']);
const ESCAPE = new Set(['mysql_real_escape_string', 'mysql_escape_string', 'addslashes']);

/** Returns the names of variables that only existed to open the connection. */
function mysqlPass(unit: Unit): Set<string> {
  const settings = new Set<string>();
  if (unit.dialect !== 'php') return settings;
  const noteArgs = (e: Expr) => {
    if (e.k === 'call') for (const a of e.args) if (a.k === 'var') settings.add(a.name);
  };
  const resultVars = new Set<string>();
  walk(unit.body, {
    stmt: (s) => {
      if (s.k === 'assign' && s.target.k === 'var' && callName(s.value) === 'mysql_query') resultVars.add(s.target.name);
    },
  });

  unit.body = transform(unit.body, {
    stmt: (s) => {
      if (s.k === 'assign' && s.target.k === 'var' && CONNECT.has(callName(unwrapOr(s.value)) ?? '')) {
        settings.add(s.target.name);
        noteArgs(unwrapOr(s.value));
        unit.log.add('deprecated', s.line);
        return commentStmt('The database connection is configured through DATABASE_URL.', s.line);
      }
      if (s.k === 'expr' && CONNECTION_SETUP.has(callName(unwrapOr(s.expr)) ?? '')) {
        noteArgs(unwrapOr(s.expr));
        unit.log.add('deprecated', s.line);
        return [];
      }
      if (s.k === 'while' && s.cond.k === 'assignx' && s.cond.target.k === 'var' && FETCH.has(callName(s.cond.value) ?? '')) {
        const fetch = s.cond.value as ExprOf<'call'>;
        unit.log.add('deprecated', s.line);
        return { k: 'foreach', value: s.cond.target.name, iter: fetch.args[0] ?? { k: 'array', items: [], line: s.line }, body: s.body, line: s.line, endLine: s.endLine };
      }
      return s;
    },
  });

  walk(unit.body, {
    expr: (e) => {
      if (e.k === 'unary' && e.op === '!' && e.arg.k === 'var' && resultVars.has(e.arg.name)) {
        become(e, { k: 'binary', op: '===', left: e.arg, right: { k: 'null', line: e.line }, line: e.line });
        return;
      }
      const name = callName(e);
      if (!name || e.k !== 'call' || !name.startsWith('mysql_') && !ESCAPE.has(name)) return;
      const line = e.line;
      const first = e.args[0];
      if (name === 'mysql_query' && first) become(e, awaitOf(internalCall(INTERNAL.dbQuery, [first], line)));
      else if (name === 'mysql_insert_id') become(e, awaitOf(internalCall(INTERNAL.lastInsertId, [], line)));
      else if (name === 'mysql_error') become(e, str('database error', line));
      else if (name === 'mysql_num_rows' && first) become(e, builtin('len', [first], line));
      else if (name === 'mysql_affected_rows') become(e, internalCall(INTERNAL.affectedRows, [], line));
      else if (ESCAPE.has(name) && first) become(e, first);
      else if (FETCH.has(name) && first) become(e, internalCall(INTERNAL.fetchRow, [first], line));
      else return;
      unit.log.add('deprecated', line);
    },
  });
  return settings;
}

/** Drops connection settings nothing reads any more, and stale `global` declarations. */
function pruneSettings(units: Unit[], settings: Set<string>): void {
  if (settings.size === 0) return;
  const reads = new Map<string, number>();
  for (const unit of units) {
    walk(unit.body, {
      expr: (e) => {
        if (e.k === 'var' && settings.has(e.name)) reads.set(e.name, (reads.get(e.name) ?? 0) + 1);
      },
    });
    // the left-hand side of a plain assignment is visited as an expression too
    walk(unit.body, {
      stmt: (s) => {
        if (s.k === 'assign' && s.op === '=' && s.target.k === 'var' && settings.has(s.target.name)) reads.set(s.target.name, (reads.get(s.target.name) ?? 0) - 1);
      },
    });
  }
  const dead = new Set([...settings].filter((name) => (reads.get(name) ?? 0) <= 0));
  for (const unit of units) {
    unit.body = transform(unit.body, {
      stmt: (s) => {
        if (s.k === 'assign' && s.op === '=' && s.target.k === 'var' && dead.has(s.target.name)) return [];
        if (s.k === 'global') {
          const names = s.names.filter((n) => !dead.has(n));
          return names.length ? { ...s, names } : [];
        }
        return s;
      },
    });
  }
}

// ---- request input -------------------------------------------------------------------------------

const REQUEST_SOURCES: Record<string, string> = {
  _POST: 'body',
  _GET: 'query',
  _REQUEST: 'body',
  _COOKIE: 'cookies',
  _SESSION: 'session',
  _SERVER: 'server',
};

const isSuperglobalRead = (e: Expr): boolean =>
  e.k === 'index' && e.obj.k === 'var' && Object.hasOwn(REQUEST_SOURCES, e.obj.name) && e.key.k === 'str';

function inputPass(unit: Unit): void {
  if (unit.dialect !== 'php') return;
  // fields used as lists: `$_POST['sku'][$i]`, `count($skus)`, `foreach ($skus as ...)`
  const listVars = new Set<string>();
  const lists = new WeakSet<Expr>();
  const asList = (e: Expr) => {
    if (e.k === 'var') listVars.add(e.name);
    else if (isSuperglobalRead(e)) lists.add(e);
  };
  walk(unit.body, {
    stmt: (s) => {
      if (s.k === 'foreach') asList(s.iter);
    },
    expr: (e) => {
      if (e.k === 'index' && !isSuperglobalRead(e)) asList(e.obj);
      if (e.k === 'builtin' && e.name === 'len' && e.args[0]) asList(e.args[0]);
    },
  });
  walk(unit.body, {
    stmt: (s) => {
      if (s.k === 'assign' && s.target.k === 'var' && listVars.has(s.target.name) && isSuperglobalRead(s.value)) lists.add(s.value);
    },
  });
  walk(unit.body, {
    expr: (e) => {
      if (e.k !== 'index' || e.obj.k !== 'var' || e.key.k !== 'str' || !isSuperglobalRead(e)) return;
      const base = REQUEST_SOURCES[e.obj.name];
      const field = e.key.value;
      if (base === 'body' || base === 'query' || base === 'cookies') unit.log.add('input', e.line);
      become(e, { k: 'input', field, source: lists.has(e) ? `${base}[]` : base, line: e.line });
    },
  });
}

// ---- eval ----------------------------------------------------------------------------------------

function evalPass(unit: Unit): void {
  unit.body = transform(unit.body, {
    stmt: (s) => {
      if (s.k !== 'expr' || s.expr.k !== 'builtin' || s.expr.name !== 'eval') return s;
      unit.log.add('eval', s.line);
      const source = s.expr.args[0] ? printExpr(s.expr.args[0]) : 'external text';
      unit.log.unresolved('manual', s.line, `eval(${source}) was removed. If the feature is still needed, replace it with an explicit list of allowed actions.`);
      return commentStmt(`Removed: eval(${source}) executed arbitrary text as code.`, s.line);
    },
  });
  walk(unit.body, {
    expr: (e) => {
      if (e.k === 'builtin' && e.name === 'eval') {
        e.name = 'safeNum';
        unit.log.add('eval', e.line);
      } else if (e.k === 'new' && e.callee.k === 'var' && e.callee.name === 'Function') {
        unit.log.unresolved('manual', e.line, 'new Function(...) builds code from text; rewrite it as a normal function.');
      }
    },
  });
}

// ---- shell commands ------------------------------------------------------------------------------

const SHELL_META = /[|&;<>$`*?(){}"'\\\n]/;

function argvOf(e: Expr): Expr[] | null {
  const parts: Array<string | Expr> | null = e.k === 'str' ? [e.value] : flattenString(e);
  if (!parts) return null;
  const argv: Expr[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (typeof part !== 'string') {
      if (i > 0 && typeof parts[i - 1] !== 'string') return null;
      argv.push(part);
      continue;
    }
    if (SHELL_META.test(part)) return null;
    // a dynamic value glued to static text would be part of a larger word: not safe to split
    if (i > 0 && !/^\s/.test(part)) return null;
    if (i < parts.length - 1 && !/\s$/.test(part)) return null;
    for (const word of part.trim().split(/\s+/).filter(Boolean)) argv.push(str(word, e.line));
  }
  return argv.length > 0 && argv[0].k === 'str' ? argv : null;
}

function commandPass(unit: Unit): void {
  const shell = new Set(SHELL_CALLS[unit.dialect] ?? []);
  walk(unit.body, {
    expr: (e) => {
      if (e.k !== 'call' || !shell.has(calleeName(e.callee) ?? '') || !e.args[0]) return;
      const argv = argvOf(e.args[0]);
      if (!argv) {
        unit.log.unresolved('manual', e.line, 'This shell command is assembled from text and could not be split into safe arguments; review it by hand.');
        return;
      }
      unit.log.add('command', e.line);
      become(e, internalCall(INTERNAL.run, [{ k: 'array', items: argv, line: e.line }], e.line));
    },
  });
}

// ---- HTML output ---------------------------------------------------------------------------------

function escapeLeaves(e: Expr, env: HtmlEnv, seen: Set<string>): boolean {
  if (isHtmlSafe(e, env)) return false;
  switch (e.k) {
    case 'tpl': {
      let changed = false;
      for (const p of e.parts) if (typeof p !== 'string' && escapeLeaves(p, env, seen)) changed = true;
      return changed;
    }
    case 'binary':
      if (e.op === 'concat' || (e.op === '+' && flattenString(e))) {
        const left = escapeLeaves(e.left, env, seen);
        const right = escapeLeaves(e.right, env, seen);
        return left || right;
      }
      break;
    case 'ternary': {
      const then = escapeLeaves(e.then, env, seen);
      const otherwise = escapeLeaves(e.otherwise, env, seen);
      return then || otherwise;
    }
    case 'var':
      if (!env.opaque?.has(e.name) && hasMarkup(e, env.vars)) {
        if (seen.has(e.name)) return false;
        seen.add(e.name);
        let changed = false;
        for (const value of env.vars.get(e.name) ?? []) if (escapeLeaves(value, env, seen)) changed = true;
        return changed;
      }
      break;
    default:
      break;
  }
  become(e, builtin('escapeHtml', [cloneExpr(e)], e.line));
  return true;
}

function opaqueNames(params: string[], body: Stmt[]): Set<string> {
  const names = new Set(params);
  walk(body, {
    stmt: (s) => {
      if (s.k === 'foreach') {
        names.add(s.value);
        if (s.key) names.add(s.key);
      } else if (s.k === 'func') s.params.forEach((p) => names.add(p.name));
      else if (s.k === 'try') s.handlers.forEach((h) => h.name && names.add(h.name));
    },
    expr: (e) => {
      if (e.k === 'func') e.params.forEach((p) => names.add(p.name));
    },
  });
  return names;
}

function xssPass(unit: Unit, ctx: ProjectContext): void {
  if (unit.dialect === 'py') return;
  const scopes: Array<{ params: string[]; body: Stmt[] }> = [{ params: [], body: unit.body.filter((s) => s.k !== 'func') }];
  for (const s of unit.body) if (s.k === 'func') scopes.push({ params: s.params.map((p) => p.name), body: s.body });

  for (const scope of scopes) {
    const env: HtmlEnv = { ctx, vars: assignmentsOf(scope.body), opaque: opaqueNames(scope.params, scope.body) };
    const seen = new Set<string>();
    if (unit.dialect === 'php') {
      walk(scope.body, {
        stmt: (s) => {
          if (s.k !== 'echo' || s.via !== 'echo') return;
          for (const value of s.values) if (escapeLeaves(value, env, seen)) unit.log.add('xss', s.line);
        },
      });
      continue;
    }
    walk(scope.body, {
      stmt: (s) => {
        const sink = jsHtmlSinkOfAssign(s);
        if (!sink || s.k !== 'assign' || s.target.k !== 'member' || isHtmlSafe(sink.value, env)) return;
        if (hasMarkup(sink.value, env.vars)) escapeLeaves(sink.value, env, seen);
        else if (s.target.prop === 'innerHTML') s.target.prop = 'textContent';
        else escapeLeaves(sink.value, env, seen);
        unit.log.add('xss', s.line);
      },
      expr: (e) => {
        const sink = jsHtmlSinkOfExpr(e);
        if (!sink || e.k !== 'call' || e.callee.k !== 'member' || isHtmlSafe(sink.value, env)) return;
        if (hasMarkup(sink.value, env.vars)) escapeLeaves(sink.value, env, seen);
        else if (e.callee.prop === 'html') e.callee.prop = 'text';
        else escapeLeaves(sink.value, env, seen);
        unit.log.add('xss', e.line);
      },
    });
  }
}

// ---- comparisons and arithmetic ------------------------------------------------------------------

function equalityPass(unit: Unit, env: PassEnv): void {
  // Python `==` never converts between text and numbers, which is what `===` does in TypeScript
  const python = unit.dialect === 'py';
  if (python && env.target.language === 'python') return;
  walk(unit.body, {
    expr: (e) => {
      if (e.k !== 'binary' || (e.op !== '==' && e.op !== '!=')) return;
      // `x == null` deliberately matches both null and undefined: keep it
      if (e.left.k === 'null' || e.right.k === 'null') return;
      e.op = e.op === '==' ? '===' : '!==';
      if (!python) unit.log.add('equality', e.line);
    },
  });
}

function arithmeticPass(unit: Unit, env: PassEnv): void {
  const kinds = classifyDivisions({ dialect: unit.dialect, body: unit.body }, env.ctx);
  for (const e of kinds.integer) {
    if (e.k !== 'binary') continue;
    unit.log.add('division', e.line);
    become(e, builtin('intdiv', [e.left, e.right], e.line));
  }
  for (const e of kinds.unknown) {
    unit.log.unresolved('manual', e.line, `Division ${printExpr(e)}: Python 2 floors the result when both values are whole numbers. Confirm which behaviour is intended.`);
  }
  const python = env.target.language === 'python';
  walk(unit.body, {
    expr: (e) => {
      if (e.k !== 'builtin') return;
      if (e.name === 'round' && unit.dialect !== 'js') unit.log.add('rounding', e.line);
      if (e.name === 'jsround' && python) unit.log.add('rounding', e.line);
    },
  });
}

/** Security and correctness rewrites that look at one file at a time. */
export function runLocalPasses(env: PassEnv): void {
  const settings = new Set<string>();
  for (const unit of env.units) {
    secretsPass(unit);
    sqlPass(unit);
    for (const name of mysqlPass(unit)) settings.add(name);
    inputPass(unit);
    evalPass(unit);
    commandPass(unit);
    xssPass(unit, env.ctx);
    equalityPass(unit, env);
    arithmeticPass(unit, env);
  }
  pruneSettings(env.units, settings);
}
