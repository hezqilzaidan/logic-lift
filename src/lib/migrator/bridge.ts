import { builtin, transform, walk, type Expr, type Stmt } from '@/lib/lang';
import { fnScope, scriptScope, type Types } from './infer';
import type { PassEnv, Unit } from './passes';
import { INTERNAL, become, commentStmt, internalCall } from './util';

const STRING_BUILTINS = new Set(['toStr', 'fixed', 'numfmt', 'upper', 'lower', 'trim', 'escapeHtml', 'join', 'strRepeat', 'padLeft', 'padRight']);
const BOOL_BUILTINS = new Set(['has', 'isset', 'empty', 'inArray', 'isNumeric', 'truthy']);
const COMPARISONS = new Set(['==', '!=', '===', '!==', '<', '<=', '>', '>=', 'in', 'notin', 'instanceof']);

/** Visits every statement and expression together with the type scope it belongs to. */
function eachScope(unit: Unit, visit: (body: Stmt[], scope: string) => void): void {
  const enter = (body: Stmt[], scope: string) => {
    visit(body, scope);
    walk(body, {
      enterFunctions: false,
      stmt: (s) => {
        if (s.k === 'func') enter(s.body, fnScope(s.name));
      },
      expr: (e) => {
        if (e.k === 'func') enter(e.body, scope);
      },
    });
  };
  enter(unit.body, scriptScope(unit.path));
}

/**
 * Makes the places where the source and target languages disagree explicit: what counts as "true",
 * and how numbers turn into text. Everything it adds is a call into the generated runtime module,
 * which keeps the legacy behaviour.
 */
export function bridgePass(env: PassEnv, types: Types): void {
  const python = env.target.language === 'python';
  for (const unit of env.units) {
    const source = unit.dialect;
    const differs = source === 'php' || (source === 'js' && python) || (source === 'py' && !python);
    if (!differs) continue;
    // types for which `if (x)` means the same thing on both sides
    const sameTruth = new Set(source === 'php' ? ['bool', 'num'] : ['bool', 'num', 'str']);

    eachScope(unit, (body, scope) => {
      const typeOf = (e: Expr) => types.typeOf(e, scope, source).t;

      const isBoolean = (e: Expr): boolean =>
        e.k === 'bool' ||
        (e.k === 'binary' && COMPARISONS.has(e.op)) ||
        (e.k === 'unary' && e.op === '!') ||
        (e.k === 'builtin' && BOOL_BUILTINS.has(e.name)) ||
        sameTruth.has(typeOf(e));

      const condition = (e: Expr): void => {
        if (e.k === 'binary' && (e.op === 'and' || e.op === 'or')) {
          condition(e.left);
          condition(e.right);
        } else if (e.k === 'unary' && e.op === '!') condition(e.arg);
        else if (!isBoolean(e)) become(e, builtin('truthy', [{ ...e }], e.line));
      };

      const isText = (e: Expr): boolean => {
        if (e.k === 'str' || e.k === 'tpl' || e.k === 'env') return true;
        if (e.k === 'num') return e.isInt && source !== 'py';
        if (e.k === 'input') return !e.source.endsWith('[]');
        if (e.k === 'builtin') return STRING_BUILTINS.has(e.name);
        if (e.k === 'binary' && e.op === 'concat') return true;
        if (e.k === 'ternary') return isText(e.then) && isText(e.otherwise);
        return typeOf(e) === 'str';
      };
      const asText = (e: Expr): Expr => (isText(e) ? e : builtin('toStr', [e], e.line));
      const unwrap = (e: Expr): Expr => (e.k === 'builtin' && e.name === 'toStr' && e.args.length === 1 ? e.args[0] : e);

      /** Operands of a string-building chain, or null when `e` is arithmetic. */
      const chain = (e: Expr): Array<string | Expr> | null => {
        const flat = (x: Expr): Array<string | Expr> => {
          if (x.k === 'str') return [x.value];
          if (x.k === 'tpl') return x.parts;
          if (x.k === 'binary' && (x.op === 'concat' || (x.op === '+' && source === 'js' && python && textual(x)))) return [...flat(x.left), ...flat(x.right)];
          return [x];
        };
        if (e.k !== 'binary') return null;
        if (e.op !== 'concat' && !(e.op === '+' && source === 'js' && python && textual(e))) return null;
        return flat(e);
      };
      /** JavaScript `+` concatenates as soon as one side is text. */
      const textual = (e: Expr): boolean => {
        if (e.k === 'binary' && e.op === '+') return textual(e.left) || textual(e.right);
        return e.k === 'str' || e.k === 'tpl' || (e.k === 'builtin' && STRING_BUILTINS.has(e.name)) || typeOf(e) === 'str';
      };

      walk(body, {
        enterFunctions: false,
        stmt: (s) => {
          if (s.k === 'if') s.branches.forEach((b) => condition(b.cond));
          else if (s.k === 'while') condition(s.cond);
          else if (s.k === 'for' && s.cond) condition(s.cond);
          else if (s.k === 'echo' && s.via === 'echo') s.values = s.values.map(asText);
          else if (s.k === 'assign' && s.op === '.=') s.value = asText(s.value);
          else if (s.k === 'assign' && s.op === '+=' && source === 'js' && python && typeOf(s.target) === 'str') s.value = asText(s.value);
        },
        expr: (e) => {
          if (e.k === 'ternary') condition(e.cond);
          else if (e.k === 'unary' && e.op === '!') condition(e.arg);
          else if (e.k === 'builtin' && e.name === 'empty' && e.args.length === 1) {
            become(e, { k: 'unary', op: '!', arg: builtin('truthy', [e.args[0]], e.line), line: e.line });
          } else if (e.k === 'tpl') {
            e.parts = e.parts.map((p) => (typeof p === 'string' ? p : asText(unwrap(p))));
          } else {
            const parts = chain(e);
            if (!parts) return;
            const merged: Array<string | Expr> = [];
            for (const p of parts) {
              const last = merged[merged.length - 1];
              if (typeof p === 'string' && typeof last === 'string') merged[merged.length - 1] = last + p;
              else merged.push(typeof p === 'string' ? p : asText(unwrap(p)));
            }
            if (merged.every((p) => typeof p === 'string')) become(e, { k: 'str', value: merged.join(''), line: e.line });
            else if (merged.length === 1 && typeof merged[0] !== 'string') become(e, merged[0]);
            else become(e, { k: 'tpl', parts: merged, line: e.line });
          }
        },
      });
    });
  }
}

/** PHP's session and response-header calls become methods of the request's `Page`. */
function phpPagePass(unit: Unit): void {
  let sessionNoted = false;
  unit.body = transform(unit.body, {
    stmt: (s) => {
      if (s.k !== 'expr' || s.expr.k !== 'call' || s.expr.callee.k !== 'var') return s;
      const { callee, args } = s.expr;
      if (callee.name === 'session_start') {
        if (!sessionNoted) {
          unit.log.unresolved('manual', s.line, 'session_start() was removed: the session now arrives as the second argument of Page.fromRequest / Page.from_request. Connect it to your session store in the route.');
          sessionNoted = true;
        }
        return commentStmt('The session is passed in with the request (page.session).', s.line);
      }
      if (callee.name === 'session_destroy') return { ...s, expr: internalCall(INTERNAL.endSession, [], s.line) };
      if (callee.name === 'header' && args.length === 1) return { ...s, expr: internalCall(INTERNAL.pageHeader, args, s.line) };
      return s;
    },
  });
}

/** A browser bundle cannot keep secrets or start processes; say so where the legacy code relied on either. */
function browserNotes(unit: Unit): void {
  let envLine = 0;
  let serverLine = 0;
  walk(unit.body, {
    expr: (e) => {
      if (e.k === 'env' && !envLine) envLine = e.line;
      const run = e.k === 'call' && e.callee.k === 'var' && e.callee.name === INTERNAL.run;
      const argv = e.k === 'member' && e.prop === 'argv' && e.obj.k === 'var' && (e.obj.name === 'sys' || e.obj.name === 'process');
      if ((run || argv) && !serverLine) serverLine = e.line;
    },
  });
  if (envLine) unit.log.unresolved('manual', envLine, 'Values read from the environment are compiled into the browser bundle, where anyone can read them. Keep real secrets behind a server endpoint.');
  if (serverLine) unit.log.unresolved('manual', serverLine, 'This file starts a process or reads the command line, which a browser cannot do. Run it on a server (choose the Next.js or FastAPI target) or move it behind an API.');
}

/** Browser code has no counterpart in a Python service; one clear note beats a list of missing globals. */
function domNote(unit: Unit): void {
  let line = 0;
  walk(unit.body, {
    expr: (e) => {
      if (e.k === 'var' && !line && ['$', 'jQuery', 'document', 'window'].includes(e.name)) line = e.line;
    },
  });
  if (line) unit.log.unresolved('manual', line, 'This file drives the browser page (DOM / jQuery). It does not belong in a Python service: keep it in the front end and let it call the migrated business rules through an API endpoint.');
}

/** Runtime- and driver-level replacements that depend on the target platform. */
export function platformPass(env: PassEnv): void {
  const python = env.target.language === 'python';
  for (const unit of env.units) {
    if (python && unit.dialect === 'js') domNote(unit);
    if (env.target.id === 'react-ts') browserNotes(unit);
    if (unit.dialect === 'php') phpPagePass(unit);
    walk(unit.body, {
      stmt: (s) => {
        if (s.k === 'echo' && s.via !== 'echo') unit.log.add('logging', s.line);
        if (unit.dialect !== 'py') return;
        if (s.k === 'echo' && s.via === 'print') unit.log.add('deprecated', s.line);
        if (s.k === 'try' && s.handlers.some((h) => h.name)) unit.log.add('deprecated', s.line);
      },
    });
    if (unit.dialect !== 'py') continue;

    if (python) {
      // MySQLdb never reached Python 3; PyMySQL exposes the same DB-API
      let usesMySQLdb = false;
      walk(unit.body, {
        stmt: (s) => {
          if (s.k === 'import' && s.module === 'MySQLdb') {
            s.module = 'pymysql';
            usesMySQLdb = true;
            unit.log.add('deprecated', s.line);
          }
        },
      });
      if (usesMySQLdb) {
        walk(unit.body, {
          expr: (e) => {
            if (e.k === 'var' && e.name === 'MySQLdb') e.name = 'pymysql';
            if (e.k === 'call' && e.callee.k === 'member' && e.callee.prop === 'connect' && e.callee.obj.k === 'var' && e.callee.obj.name === 'MySQLdb') {
              for (const arg of e.args) {
                if (arg.k !== 'kwarg') continue;
                if (arg.name === 'passwd') arg.name = 'password';
                if (arg.name === 'db') arg.name = 'database';
              }
            }
          },
        });
      }
      // Python 2 opened CSV files in binary mode; the Python 3 csv module needs text mode without newline translation
      if (unit.body.some((s) => s.k === 'import' && s.module === 'csv')) {
        walk(unit.body, {
          expr: (e) => {
            if (e.k !== 'call' || e.callee.k !== 'var' || e.callee.name !== 'open') return;
            const mode = e.args[1];
            if (mode?.k !== 'str' || !/^[rwa]b$/.test(mode.value)) return;
            mode.value = mode.value[0];
            e.args.push({ k: 'kwarg', name: 'newline', value: { k: 'str', value: '', line: e.line }, line: e.line });
            unit.log.add('deprecated', e.line);
          },
        });
      }
      continue;
    }

    walk(unit.body, {
      expr: (e) => {
        if (e.k === 'member' && e.prop === 'argv' && e.obj.k === 'var' && e.obj.name === 'sys') {
          become(e, { k: 'rawx', text: 'process.argv.slice(1)', line: e.line });
        }
      },
    });
    unit.body = unit.body.flatMap((s): Stmt[] => {
      const cond = s.k === 'if' && s.branches.length === 1 && !s.orelse ? s.branches[0].cond : null;
      const isMain = cond && cond.k === 'binary' && cond.left.k === 'var' && cond.left.name === '__name__';
      if (!isMain) return [s];
      unit.log.unresolved('manual', s.line, 'The `if __name__ == "__main__"` entry point was not carried over; call the exported function from your job runner or route handler.');
      return [commentStmt('Entry point removed: call the exported functions from a job runner or route handler.', s.line)];
    });
  }
}
