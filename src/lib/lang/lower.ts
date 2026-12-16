import type { BuiltinName, Dialect, Expr, ExprOf, Stmt } from './ast';
import { transform } from './walk';

type Renames = Record<string, BuiltinName>;

const PHP_FUNCS: Renames = {
  count: 'len', sizeof: 'len', strlen: 'len', round: 'round', floor: 'floor', ceil: 'ceil', abs: 'abs',
  min: 'min', max: 'max', pow: 'pow', sqrt: 'sqrt', intval: 'toInt', floatval: 'toFloat', doubleval: 'toFloat',
  strval: 'toStr', strtoupper: 'upper', strtolower: 'lower', empty: 'empty', array_sum: 'sum', implode: 'join',
  join: 'join', array_keys: 'keys', array_values: 'values', array_push: 'push', is_numeric: 'isNumeric',
  str_repeat: 'strRepeat', intdiv: 'intdiv', eval: 'eval',
};

const JS_FUNCS: Renames = { parseFloat: 'toFloat', Number: 'toFloat', String: 'toStr', eval: 'eval' };

const JS_MATH: Renames = {
  round: 'jsround', floor: 'floor', ceil: 'ceil', abs: 'abs', min: 'min', max: 'max', pow: 'pow', sqrt: 'sqrt',
};

const PY_FUNCS: Renames = {
  len: 'len', round: 'round', int: 'toInt', long: 'toInt', float: 'toFloat', str: 'toStr', unicode: 'toStr',
  repr: 'toStr', abs: 'abs', min: 'min', max: 'max', sum: 'sum', range: 'range', xrange: 'range', eval: 'eval',
  pow: 'pow',
};

const PY_MATH: Renames = { floor: 'floor', ceil: 'ceil', sqrt: 'sqrt', pow: 'pow', fabs: 'abs' };

/** Turns printf-style formats (`%s`, `%d`, `%.2f`) into an interpolated template. */
function lowerPrintf(fmt: string, args: Expr[], line: number): Expr | null {
  const parts: Array<string | Expr> = [];
  const re = /%(%|\(|([-+0 #]*)(\d+)?(?:\.(\d+))?([a-zA-Z]))/g;
  let last = 0;
  let used = 0;
  let text = '';
  for (let m = re.exec(fmt); m; m = re.exec(fmt)) {
    text += fmt.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[1] === '%') {
      text += '%';
      continue;
    }
    if (m[1] === '(') return null; // %(name)s
    const flags = m[2] ?? '';
    const width = m[3] ? Number(m[3]) : 0;
    const conv = m[5];
    if (width > 1 || (flags !== '' && flags !== '0')) return null;
    const arg = args[used++];
    if (!arg) return null;
    if (text) parts.push(text);
    text = '';
    if (conv === 's' || conv === 'r') parts.push(arg);
    else if (conv === 'd' || conv === 'i') parts.push({ k: 'builtin', name: 'toInt', args: [arg], line });
    else if (conv === 'f' || conv === 'F') {
      const digits: Expr = { k: 'num', value: m[4] ? Number(m[4]) : 6, isInt: true, line };
      parts.push({ k: 'builtin', name: 'fixed', args: [arg, digits], line });
    } else return null;
  }
  text += fmt.slice(last);
  if (text) parts.push(text);
  if (used !== args.length) return null;
  return finishTemplate(parts, line);
}

/** Turns `"{} and {:.2f}".format(a, b)` into an interpolated template. */
function lowerStrFormat(fmt: string, args: Expr[], line: number): Expr | null {
  if (fmt.includes('{{') || fmt.includes('}}')) return null;
  const parts: Array<string | Expr> = [];
  const re = /\{(\d*)(?::([^}]*))?\}/g;
  let last = 0;
  let auto = 0;
  for (let m = re.exec(fmt); m; m = re.exec(fmt)) {
    const before = fmt.slice(last, m.index);
    if (before) parts.push(before);
    last = m.index + m[0].length;
    const arg = args[m[1] === '' ? auto++ : Number(m[1])];
    if (!arg) return null;
    const spec = m[2] ?? '';
    const fixed = /^(,)?\.(\d+)f$/.exec(spec);
    if (spec === '' || spec === 's') parts.push(arg);
    else if (spec === 'd') parts.push({ k: 'builtin', name: 'toInt', args: [arg], line });
    else if (fixed) {
      const digits: Expr = { k: 'num', value: Number(fixed[2]), isInt: true, line };
      parts.push({ k: 'builtin', name: fixed[1] ? 'numfmt' : 'fixed', args: [arg, digits], line });
    } else return null;
  }
  const tail = fmt.slice(last);
  if (tail) parts.push(tail);
  return finishTemplate(parts, line);
}

function finishTemplate(parts: Array<string | Expr>, line: number): Expr {
  if (parts.length === 0) return { k: 'str', value: '', line };
  if (parts.every((p) => typeof p === 'string')) return { k: 'str', value: parts.join(''), line };
  if (parts.length === 1 && typeof parts[0] !== 'string') {
    const only = parts[0];
    if (only.k === 'builtin' && (only.name === 'fixed' || only.name === 'numfmt')) return only;
    return { k: 'builtin', name: 'toStr', args: [only], line };
  }
  return { k: 'tpl', parts, line };
}

function lowerCall(e: ExprOf<'call'>, d: Dialect): Expr {
  const { callee, args, line } = e;
  const b = (name: BuiltinName, a: Expr[]): Expr => ({ k: 'builtin', name, args: a, line });
  const zero: Expr = { k: 'num', value: 0, isInt: true, line };

  if (callee.k === 'var') {
    const name = d === 'php' ? callee.name.toLowerCase() : callee.name;
    if (d === 'php') {
      if (name === 'number_format' && args.length >= 1 && args.length <= 2) return b('numfmt', [args[0], args[1] ?? zero]);
      if (name === 'isset' && args.length >= 1) {
        return args
          .map((a) => b('isset', [a]))
          .reduce((l, r) => ({ k: 'binary', op: 'and', left: l, right: r, line }));
      }
      if (name === 'in_array' && args.length >= 2) return b('inArray', [args[0], args[1]]);
      if (name === 'array_key_exists' && args.length === 2) return b('has', [args[1], args[0]]);
      if ((name === 'htmlspecialchars' || name === 'htmlentities') && args.length >= 1) return b('escapeHtml', [args[0]]);
      if (name === 'trim' && args.length === 1) return b('trim', args);
      if (name === 'sprintf' && args[0]?.k === 'str') return lowerPrintf(args[0].value, args.slice(1), line) ?? e;
      if (name === 'str_pad' && args.length >= 2) {
        const pad = args[2] ?? { k: 'str', value: ' ', line };
        const left = args[3]?.k === 'var' && args[3].name === 'STR_PAD_LEFT';
        return b(left ? 'padLeft' : 'padRight', [args[0], args[1], pad]);
      }
      if (PHP_FUNCS[name]) return b(PHP_FUNCS[name], args);
    } else if (d === 'js') {
      if (name === 'parseInt' && args.length >= 1) return b('toInt', [args[0]]);
      if (name === 'isNaN' && args.length === 1) return { k: 'unary', op: '!', arg: b('isNumeric', args), line };
      if (JS_FUNCS[name] && args.length === 1) return b(JS_FUNCS[name], args);
    } else {
      if (PY_FUNCS[name]) return b(PY_FUNCS[name], args);
    }
    return e;
  }

  if (callee.k === 'member') {
    const { obj, prop } = callee;
    const ns = obj.k === 'var' ? obj.name : null;
    if (d === 'js') {
      if (ns === 'Math' && JS_MATH[prop]) return b(JS_MATH[prop], args);
      if (ns === 'Object' && prop === 'keys' && args.length === 1) return b('keys', args);
      if (ns === 'Object' && prop === 'values' && args.length === 1) return b('values', args);
      if ((ns === '$' || ns === 'jQuery') && prop === 'trim' && args.length === 1) return b('trim', args);
      if (ns === '$' || ns === 'jQuery') return e;
      if (prop === 'toFixed') return b('fixed', [obj, args[0] ?? zero]);
      if (prop === 'toUpperCase' && args.length === 0) return b('upper', [obj]);
      if (prop === 'toLowerCase' && args.length === 0) return b('lower', [obj]);
      if (prop === 'trim' && args.length === 0) return b('trim', [obj]);
      if (prop === 'push' && args.length === 1) return b('push', [obj, args[0]]);
      if (prop === 'join') return b('join', [args[0] ?? { k: 'str', value: ',', line }, obj]);
      if (prop === 'hasOwnProperty' && args.length === 1) return b('has', [obj, args[0]]);
      if (prop === 'toString' && args.length === 0) return b('toStr', [obj]);
    } else if (d === 'py') {
      if (ns === 'math' && PY_MATH[prop]) return b(PY_MATH[prop], args);
      if (prop === 'upper' && args.length === 0) return b('upper', [obj]);
      if (prop === 'lower' && args.length === 0) return b('lower', [obj]);
      if (prop === 'strip' && args.length === 0) return b('trim', [obj]);
      if (prop === 'append' && args.length === 1) return b('push', [obj, args[0]]);
      if (prop === 'has_key' && args.length === 1) return b('has', [obj, args[0]]);
      if (prop === 'keys' && args.length === 0) return b('keys', [obj]);
      if (prop === 'values' && args.length === 0) return b('values', [obj]);
      if (prop === 'join' && args.length === 1) return b('join', [obj, args[0]]);
      if (prop === 'format' && obj.k === 'str') return lowerStrFormat(obj.value, args, line) ?? e;
      if (prop === 'get' && (args.length === 1 || args.length === 2)) {
        return {
          k: 'ternary',
          cond: b('has', [obj, args[0]]),
          then: { k: 'index', obj, key: args[0], line },
          otherwise: args[1] ?? { k: 'null', line },
          line,
        };
      }
    }
  }
  return e;
}

function lowerExpr(e: Expr, d: Dialect): Expr {
  if (e.k === 'call') return lowerCall(e, d);
  if (e.k === 'member' && d === 'js' && e.prop === 'length') {
    return { k: 'builtin', name: 'len', args: [e.obj], line: e.line };
  }
  if (e.k === 'binary' && d === 'py' && e.op === '%' && e.left.k === 'str') {
    const args = e.right.k === 'array' ? e.right.items : [e.right];
    return lowerPrintf(e.left.value, args, e.line) ?? e;
  }
  return e;
}

function isCallTo(e: Expr, ...names: string[]): e is ExprOf<'call'> {
  return e.k === 'call' && e.callee.k === 'var' && names.includes(e.callee.name.toLowerCase());
}

function lowerStmt(s: Stmt, d: Dialect): Stmt | Stmt[] {
  if (d === 'php' && s.k === 'expr') {
    const e = s.expr;
    if (isCallTo(e, 'define') && e.args.length === 2 && e.args[0].k === 'str') {
      const target: Expr = { k: 'var', name: e.args[0].value, line: s.line };
      return { k: 'assign', target, op: '=', value: e.args[1], decl: 'const', line: s.line, endLine: s.endLine };
    }
    if (isCallTo(e, 'printf') && e.args[0]?.k === 'str') {
      const value = lowerPrintf(e.args[0].value, e.args.slice(1), s.line);
      if (value) return { k: 'echo', values: [value], via: 'echo', line: s.line, endLine: s.endLine };
    }
    if (isCallTo(e, 'die', 'exit')) {
      const value = e.args[0] ?? { k: 'str', value: 'Request terminated', line: s.line };
      return { k: 'throw', value, line: s.line, endLine: s.endLine };
    }
    // a bare `exit;` ends the request normally
    if (e.k === 'var' && (e.name === 'exit' || e.name === 'die')) {
      return { k: 'return', line: s.line, endLine: s.endLine };
    }
  }
  if (d === 'js') {
    if (s.k === 'assign' && s.decl && s.target.k === 'var' && s.value.k === 'func') {
      return { k: 'func', name: s.target.name, params: s.value.params, body: s.value.body, line: s.line, endLine: s.endLine };
    }
    if (s.k === 'expr' && s.expr.k === 'call' && s.expr.callee.k === 'member') {
      const c = s.expr.callee;
      if (c.obj.k === 'var' && c.obj.name === 'console' && ['log', 'info', 'warn', 'error', 'debug'].includes(c.prop)) {
        return { k: 'echo', values: s.expr.args, via: 'log', line: s.line, endLine: s.endLine };
      }
    }
  }
  return s;
}

/** Maps library calls of each dialect onto the canonical builtin vocabulary. */
export function lower(body: Stmt[], dialect: Dialect): Stmt[] {
  return transform(body, {
    expr: (e) => lowerExpr(e, dialect),
    stmt: (s) => lowerStmt(s, dialect),
  });
}
