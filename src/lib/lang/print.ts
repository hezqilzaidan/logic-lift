import type { Expr } from './ast';

const PREC: Record<string, number> = {
  or: 1, '??': 1, and: 2,
  '==': 4, '!=': 4, '===': 4, '!==': 4, '<': 4, '<=': 4, '>': 4, '>=': 4, in: 4, notin: 4, instanceof: 4,
  '|': 5, '^': 5, '&': 5, '<<': 6, '>>': 6,
  '+': 7, '-': 7, concat: 7,
  '*': 8, '/': 8, '%': 8,
  '**': 10,
};

const OP_TEXT: Record<string, string> = {
  '===': '==', '!==': '!=', concat: '+', notin: 'not in', '??': 'or',
};

const BUILTIN_TEXT: Record<string, string> = {
  len: 'count', toInt: 'int', toFloat: 'number', toStr: 'text', fixed: 'format', numfmt: 'money',
  jsround: 'round', intdiv: 'floor_div', inArray: 'contains', has: 'has_key', isset: 'is_set', empty: 'is_empty',
  safeNum: 'number', escapeHtml: 'escape', isNumeric: 'is_numeric', strRepeat: 'repeat',
  padLeft: 'pad_left', padRight: 'pad_right',
};

function quote(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
}

function formatNumber(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(12)));
}

/**
 * Renders an expression in a neutral, human-readable notation that is the same for every source
 * dialect: `member_type == 'gold' and subtotal > 500`.
 */
export function printExpr(e: Expr, parentPrec = 0): string {
  switch (e.k) {
    case 'num':
      return formatNumber(e.value);
    case 'str':
      return quote(e.value);
    case 'tpl':
      return `'${e.parts.map((p) => (typeof p === 'string' ? p.replace(/\n/g, '\\n') : `{${printExpr(p)}}`)).join('')}'`;
    case 'bool':
      return e.value ? 'true' : 'false';
    case 'null':
      return 'null';
    case 'var':
      return e.name;
    case 'member':
      return `${printExpr(e.obj, 20)}.${e.prop}`;
    case 'index':
      if (e.key.k === 'str' && /^[A-Za-z_]\w*$/.test(e.key.value)) return `${printExpr(e.obj, 20)}.${e.key.value}`;
      return `${printExpr(e.obj, 20)}[${printExpr(e.key)}]`;
    case 'call':
      return `${printExpr(e.callee, 20)}(${e.args.map((a) => printExpr(a)).join(', ')})`;
    case 'new':
      return `new ${printExpr(e.callee, 20)}(${e.args.map((a) => printExpr(a)).join(', ')})`;
    case 'builtin': {
      if (e.name === 'intdiv' && e.args.length === 2) {
        const text = `${printExpr(e.args[0], 8)} // ${printExpr(e.args[1], 9)}`;
        return parentPrec > 8 ? `(${text})` : text;
      }
      return `${BUILTIN_TEXT[e.name] ?? e.name}(${e.args.map((a) => printExpr(a)).join(', ')})`;
    }
    case 'unary': {
      const op = e.op === '!' ? 'not ' : e.op === 'typeof' ? 'typeof ' : e.op;
      const text = `${op}${printExpr(e.arg, 9)}`;
      return parentPrec > 9 ? `(${text})` : text;
    }
    case 'binary': {
      const prec = PREC[e.op] ?? 3;
      const text = `${printExpr(e.left, prec)} ${OP_TEXT[e.op] ?? e.op} ${printExpr(e.right, prec + 1)}`;
      return prec < parentPrec ? `(${text})` : text;
    }
    case 'ternary': {
      const text = `${printExpr(e.then, 1)} if ${printExpr(e.cond, 1)} else ${printExpr(e.otherwise, 1)}`;
      return parentPrec > 0 ? `(${text})` : text;
    }
    case 'array':
      return `[${e.items.map((i) => printExpr(i)).join(', ')}]`;
    case 'dict':
      return `{${e.entries.map((en) => `${en.key.k === 'str' ? en.key.value : printExpr(en.key)}: ${printExpr(en.value)}`).join(', ')}}`;
    case 'func':
      return `function(${e.params.map((p) => p.name).join(', ')})`;
    case 'kwarg':
      return `${e.name}=${printExpr(e.value)}`;
    case 'assignx':
      return `${printExpr(e.target)} = ${printExpr(e.value)}`;
    case 'query':
      return `query(${quote(e.sql.join('?'))})`;
    case 'env':
      return `env.${e.name}`;
    case 'input':
      return `input.${e.field}`;
    case 'rawx':
      return e.text;
  }
}
