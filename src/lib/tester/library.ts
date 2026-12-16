import type { BuiltinName } from '@/lib/lang';
import {
  Fault,
  PyFloat,
  Unsupported,
  arith,
  compare,
  display,
  equals,
  getIndex,
  isNumericText,
  isPy,
  jsNumber,
  jsString,
  keyOf,
  phpNumber,
  phpString,
  pyNumber,
  pyString,
  raw,
  truthy,
  typeName,
  type Mode,
  type OpsMode,
  type Value,
} from './values';

/**
 * Library semantics for the parity runner: what each built-in operation and string method does in
 * the legacy language, and what the helper the migrator emits in its place does on each target.
 *
 * The functions in the first section restate the helpers of the generated runtime modules. A unit
 * test runs the generated TypeScript helpers against them, so the two cannot drift apart silently.
 */

export type Target = 'legacy' | 'ts' | 'py';

export const targetOf = (mode: Mode): Target => (!mode.modern ? 'legacy' : mode.ops === 'js' ? 'ts' : 'py');

// ---- restated runtime helpers --------------------------------------------------------------------

export function roundHalfUp(value: number, digits = 0): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  const rounded = (Math.sign(value) * Math.round(scaled)) / factor;
  return rounded === 0 ? 0 : rounded;
}

export function pyRound(value: number, digits = 0): number {
  if (!Number.isFinite(value) || digits < 0 || digits > 20 || Math.abs(value) >= 1e21) return roundHalfUp(value, digits);
  const rounded = Number(Math.abs(value).toFixed(digits));
  return value < 0 ? -rounded : rounded;
}

function isExactTie(value: number, digits: number): boolean {
  const tail = Math.abs(value).toFixed(Math.min(100, digits + 40)).split('.')[1].slice(digits);
  return /^50*$/.test(tail);
}

/** Python "%.2f": exact halves go to the even digit. */
export function formatFixed(value: number, digits = 0): string {
  if (!Number.isFinite(value) || Math.abs(value) >= 1e21) return String(value);
  const text = value.toFixed(digits);
  if (Object.is(value, -0)) return `-${text}`;
  const last = Number(text[text.length - 1]);
  if (last % 2 === 0 || !isExactTie(value, digits)) return text;
  return text.slice(0, -1) + String(last - 1);
}

export function phpFixed(value: number, digits = 0): string {
  return roundHalfUp(value, digits).toFixed(digits);
}

const group = (whole: string, separator: string): string => whole.replace(/\B(?=(\d{3})+(?!\d))/g, separator);

/** PHP number_format(). */
export function formatNumber(value: number, digits = 0, decimalPoint = '.', thousands = ','): string {
  const fixed = phpFixed(Math.abs(value), digits);
  const [whole, fraction] = fixed.split('.');
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return sign + group(whole, thousands) + (fraction ? decimalPoint + fraction : '');
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
}

/** Python 2 and 3 "{:,.2f}".format(): the same rounding as "%.2f", and a negative zero keeps its sign. */
function pyGrouped(value: number, digits: number): string {
  const text = formatFixed(value, digits);
  if (!/\d/.test(text)) return text.toLowerCase();
  const [whole, fraction] = text.replace('-', '').split('.');
  return (text.startsWith('-') ? '-' : '') + group(whole, ',') + (fraction === undefined ? '' : `.${fraction}`);
}

const valuesOf = (container: Value): Value[] => (Array.isArray(container) ? container : container instanceof Map ? [...container.values()] : []);

function count(value: Value): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'string' || Array.isArray(value)) return value.length;
  return value instanceof Map ? value.size : 1;
}

function hasKey(container: Value, key: Value, ops: OpsMode): boolean {
  if (Array.isArray(container)) {
    const index = ops === 'php' ? phpNumber(key) : jsNumber(key);
    return Number.isInteger(index) && index >= 0 && index < container.length;
  }
  return container instanceof Map && container.has(keyOf(key, ops));
}

// ---- conversions ---------------------------------------------------------------------------------

const PY_INT = /^\s*[+-]?\d+\s*$/;
const PY_FLOAT = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/;
const LEADING_INT = /^\s*[+-]?\d+/;
const LEADING_NUMBER = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/;

/** A number argument, converted the way the running language converts it. */
function numeric(value: Value, mode: Mode): number {
  if (mode.ops === 'js') return jsNumber(value);
  if (mode.ops === 'php') return phpNumber(value);
  const n = pyNumber(value);
  if (n === null) throw new Fault('TypeError', `a number is required, not ${typeName(value)}`);
  return n;
}

/** Python int() / float(), and the TypeScript helpers that stand in for them. */
function strict(kind: 'int' | 'float', value: Value, target: Target): number {
  const v = raw(value);
  if (typeof v === 'boolean') return Number(v);
  if (typeof v === 'number') {
    if (kind === 'float') return v;
    if (Number.isFinite(v)) return Math.trunc(v) + 0;
    if (target !== 'ts') throw new Fault(Number.isNaN(v) ? 'ValueError' : 'OverflowError', 'cannot convert float to integer');
  }
  if (typeof v === 'string') {
    if (kind === 'int' && PY_INT.test(v)) return parseInt(v, 10);
    if (kind === 'float' && PY_FLOAT.test(v)) return Number(v);
    if (target !== 'ts') throw new Fault('ValueError', `invalid literal for ${kind}(): ${pyString(v, 'py3', true)}`);
  }
  if (target !== 'ts') throw new Fault('TypeError', `${kind}() argument must be a string or a number, not '${typeName(value)}'`);
  throw new Fault('Error', `invalid literal for ${kind}(): ${jsString(value)}`);
}

function phpInt(value: Value, target: Target): number {
  const v = raw(value);
  if (typeof v === 'number') return Number.isFinite(v) ? Math.trunc(v) + 0 : 0;
  if (typeof v === 'boolean') return Number(v);
  if (typeof v === 'string') {
    const match = LEADING_INT.exec(v);
    return match ? parseInt(match[0], 10) : 0;
  }
  if (Array.isArray(v)) return v.length > 0 ? 1 : 0;
  // an empty keyed array is 0 in PHP and Python, while an empty JavaScript object counts as 1
  if (v instanceof Map) return target === 'ts' || v.size > 0 ? 1 : 0;
  return v === null || v === undefined ? 0 : 1;
}

function phpFloat(value: Value, target: Target): number {
  const v = raw(value);
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const match = LEADING_NUMBER.exec(v);
    return match ? Number(match[0]) : 0;
  }
  return phpInt(v, target);
}

/** Text of a value the way the helper for the legacy dialect produces it on this target. */
function libString(value: Value, mode: Mode): string {
  if (mode.lib === 'js') return jsString(value);
  if (mode.lib === 'php') return phpString(value, targetOf(mode) === 'ts' ? '[object Object]' : 'Array');
  if (isPy(mode.ops)) return pyString(value, mode.ops);
  const v = raw(value);
  if (v === null || v === undefined) return 'None';
  return typeof v === 'boolean' ? (v ? 'True' : 'False') : jsString(v);
}

function textReceiver(value: Value, method: string, ops: OpsMode): string {
  if (typeof value === 'string') return value;
  if (ops === 'php') return phpString(value);
  if (ops === 'js') throw new Fault('TypeError', `${jsString(value)}.${method} is not a function`);
  throw new Fault('AttributeError', `'${typeName(value)}' object has no attribute '${method}'`);
}

// ---- membership ----------------------------------------------------------------------------------

function pyIn(needle: Value, container: Value, ops: OpsMode): boolean {
  if (container instanceof Map) return container.has(keyOf(needle, ops));
  if (Array.isArray(container)) return container.some((item) => equals(item, needle, false, ops));
  if (typeof container === 'string') {
    if (typeof needle !== 'string') throw new Fault('TypeError', `'in <string>' requires string as left operand, not ${typeName(needle)}`);
    return container.includes(needle);
  }
  throw new Fault('TypeError', `argument of type '${typeName(container)}' is not iterable`);
}

const sameValueZero = (a: Value, b: Value): boolean => {
  const x = raw(a);
  const y = raw(b);
  return x === y || (typeof x === 'number' && typeof y === 'number' && Number.isNaN(x) && Number.isNaN(y));
};

/** The `in` operator of the IR: `needle in container`. */
export function contains(needle: Value, container: Value, mode: Mode): boolean {
  if (isPy(mode.ops)) return pyIn(needle, container, mode.ops);
  if (mode.ops === 'php') throw new Unsupported('The "in" operator has no PHP meaning.');
  if (mode.lib === 'js') {
    // JavaScript `in` asks whether a key or an index exists
    if (Array.isArray(container)) return needle === 'length' || hasKey(container, needle, 'js');
    if (container instanceof Map) return container.has(keyOf(needle, 'js'));
    throw new Fault('TypeError', `Cannot use 'in' operator to search for '${jsString(needle)}' in ${jsString(container)}`);
  }
  if (Array.isArray(container)) return container.some((item) => sameValueZero(item, needle));
  if (typeof container === 'string') return container.includes(jsString(needle));
  return hasKey(container, needle, 'js');
}

// ---- arithmetic text -----------------------------------------------------------------------------

const SYNTAX = new Error('not arithmetic');

type Divide = (op: '/' | '%', left: number, right: number, whole: boolean) => number;

/**
 * Evaluates text made of numbers, + - * / % and parentheses. Returns the value and whether it was
 * written with whole numbers only, or null when the text is anything else.
 */
function arithmetic(text: string, divide: Divide): [number, boolean] | null {
  let at = 0;
  let depth = 0;
  const skip = (): void => {
    while (text[at] === ' ' || text[at] === '\t') at++;
  };
  const primary = (): [number, boolean] => {
    skip();
    if (text[at] === '(') {
      if (++depth > 100) throw SYNTAX;
      at++;
      const inner = total();
      skip();
      if (text[at] !== ')') throw SYNTAX;
      at++;
      depth--;
      return inner;
    }
    if (text[at] === '-' || text[at] === '+') {
      if (++depth > 100) throw SYNTAX;
      const negative = text[at++] === '-';
      const [value, whole] = primary();
      depth--;
      return [negative ? -value : value, whole];
    }
    const match = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(at));
    if (!match) throw SYNTAX;
    at += match[0].length;
    return [Number(match[0]), /^\d+$/.test(match[0])];
  };
  const product = (): [number, boolean] => {
    let [value, whole] = primary();
    for (;;) {
      skip();
      const op = text[at];
      if (op !== '*' && op !== '/' && op !== '%') return [value, whole];
      at++;
      const [right, rightWhole] = primary();
      whole = whole && rightWhole;
      value = op === '*' ? value * right : divide(op, value, right, whole);
    }
  };
  function total(): [number, boolean] {
    let [value, whole] = product();
    for (;;) {
      skip();
      const op = text[at];
      if (op !== '+' && op !== '-') return [value, whole];
      at++;
      const [right, rightWhole] = product();
      value = op === '+' ? value + right : value - right;
      whole = whole && rightWhole;
    }
  }
  try {
    const result = total();
    skip();
    return at < text.length ? null : result;
  } catch (error) {
    if (error === SYNTAX) return null;
    throw error;
  }
}

const pyMod = (left: number, right: number): number => {
  const result = ((left % right) + right) % right;
  return result === 0 ? 0 : result;
};

const PHP_ZERO = new Error('division by zero');

/** eval() in the legacy program: arithmetic is computed by the legacy rules, anything else would run as code. */
function legacyEval(source: Value, mode: Mode): Value {
  const py = isPy(mode.ops);
  if (typeof source !== 'string') {
    if (py) throw new Fault('TypeError', 'eval() arg 1 must be a string or code object');
    return source;
  }
  let float = false;
  let result: [number, boolean] | null;
  try {
    result = arithmetic(source.trim(), (op, left, right, whole) => {
      if (py) {
        if (right === 0) throw new Fault('ZeroDivisionError', 'integer division or modulo by zero');
        if (op === '%') return pyMod(left, right);
        if (whole) return Math.floor(left / right);
        float = true;
        return left / right;
      }
      if (mode.ops === 'php' && right === 0) throw PHP_ZERO;
      return op === '/' ? left / right : left % right;
    });
  } catch (error) {
    if (error === PHP_ZERO) return false;
    throw error;
  }
  if (!result) throw new Fault('CodeExecution', 'eval() runs this text as code: whoever controls the input controls the server.');
  return py && (float || !result[1]) ? new PyFloat(result[0]) : result[0];
}

/** The calculator that replaces eval() in migrated code. */
function safeArithmetic(source: Value, mode: Mode): Value {
  const python2 = mode.lib === 'py';
  const invalid = (text: string) => new Fault('ValidationError', `Only numbers and + - * / % ( ) are allowed: ${text.slice(0, 80)}`);
  if (mode.ops === 'js') {
    const text = jsString(source);
    const result = arithmetic(text, (op, left, right, whole) => {
      if (!python2) return op === '/' ? left / right : left % right;
      if (right === 0) throw new Fault('ValidationError', `Division by zero: ${text.slice(0, 80)}`);
      if (op === '%') return pyMod(left, right);
      return whole ? Math.floor(left / right) : left / right;
    });
    if (!result) throw invalid(text);
    return result[0];
  }
  const text = pyString(source, mode.ops).trim();
  let float = false;
  const result = arithmetic(text, (op, left, right, whole) => {
    if (right === 0) throw new Fault(op === '/' || python2 ? 'ZeroDivisionError' : 'ValueError', op === '/' ? 'division by zero' : 'math domain error');
    if (python2 && op === '%') return pyMod(left, right);
    if (python2 && whole) return Math.floor(left / right);
    // true division and math.fmod() always give a float
    float = true;
    return op === '/' ? left / right : left % right;
  });
  if (!result) throw invalid(text);
  return float || !result[1] ? new PyFloat(result[0]) : result[0];
}

// ---- built-in operations -------------------------------------------------------------------------

export function callBuiltin(name: BuiltinName, args: Value[], mode: Mode): Value {
  const { ops, lib } = mode;
  const target = targetOf(mode);
  const py = isPy(ops);
  const [a, b, c] = args;
  const n = (value: Value): number => numeric(value, mode);
  const float = (x: number): Value => (py ? new PyFloat(x) : x);
  const digits = (value: Value): number => (value === undefined ? 0 : n(value));
  /** float(value) inside a Python helper; Number(value) inside a TypeScript one. */
  const loose = (value: Value): number => (target === 'py' ? strict('float', value, 'py') : n(value));

  switch (name) {
    case 'len':
      if (py) {
        if (typeof a === 'string' || Array.isArray(a)) return a.length;
        if (a instanceof Map) return a.size;
        throw new Fault('TypeError', `object of type '${typeName(a)}' has no len()`);
      }
      return ops === 'js' && lib === 'js' ? getIndex(a, 'length', 'js') : count(a);

    case 'round': {
      // the TypeScript helpers hand back anything that is not a finite number untouched
      if (ops === 'js' && (typeof a !== 'number' || !Number.isFinite(a))) return a;
      return float((lib === 'py' ? pyRound : roundHalfUp)(n(a), digits(b)));
    }

    case 'jsround': {
      if (!py) return Math.round(n(a));
      const x = n(a);
      if (!Number.isFinite(x)) throw new Fault(Number.isNaN(x) ? 'ValueError' : 'OverflowError', 'cannot convert float to integer');
      return Math.floor(x + 0.5);
    }

    case 'floor':
    case 'ceil': {
      const x = n(a);
      if (ops === 'py3' && !Number.isFinite(x)) throw new Fault(Number.isNaN(x) ? 'ValueError' : 'OverflowError', 'cannot convert float to integer');
      const result = name === 'floor' ? Math.floor(x) : Math.ceil(x);
      // math.floor() returns a float in Python 2 and an int in Python 3
      return ops === 'py2' ? new PyFloat(result) : result;
    }

    case 'abs':
      return a instanceof PyFloat ? new PyFloat(Math.abs(a.v)) : Math.abs(n(a));

    case 'sqrt': {
      const x = n(a);
      if (py && x < 0) throw new Fault('ValueError', 'math domain error');
      return float(Math.sqrt(x));
    }

    case 'pow':
      return py ? arith('**', a, b, ops) : n(a) ** n(b);

    case 'min':
    case 'max': {
      const items = args.length === 1 && Array.isArray(a) ? a : args;
      if (ops === 'js') return (name === 'min' ? Math.min : Math.max)(...items.map(jsNumber));
      if (items.length === 0) {
        if (py) throw new Fault('ValueError', `${name}() arg is an empty sequence`);
        return false;
      }
      return items.reduce((best, item) => (compare(name === 'min' ? '<' : '>', item, best, ops) ? item : best));
    }

    case 'toInt': {
      if (lib === 'php') return phpInt(a, target);
      if (lib === 'py') return strict('int', a, target);
      const match = LEADING_INT.exec(jsString(a));
      return match ? parseInt(match[0], 10) : float(NaN);
    }

    case 'toFloat': {
      if (lib === 'php') return float(phpFloat(a, target));
      if (lib === 'py') return float(strict('float', a, target));
      return float(target === 'py' ? Number(LEADING_NUMBER.exec(jsString(a))?.[0] ?? NaN) : parseFloat(jsString(a)));
    }

    case 'toStr':
      return libString(a, mode);

    case 'fixed': {
      const places = digits(b);
      if (lib === 'js') {
        if (target === 'py') {
          const x = strict('float', a, 'py');
          if (!Number.isFinite(x)) throw new Fault('InvalidOperation', 'cannot format a value that is not a finite number');
          return x.toFixed(places);
        }
        if (typeof a !== 'number') throw new Fault('TypeError', `${jsString(a)}.toFixed is not a function`);
        return a.toFixed(places);
      }
      if (lib === 'php') return phpFixed(loose(a), places);
      if (!py) return formatFixed(n(a), places);
      const x = pyNumber(a);
      if (x === null) throw new Fault('TypeError', `a float is required, not ${typeName(a)}`);
      return Number.isFinite(x) ? formatFixed(x, places) : String(x).toLowerCase().replace('infinity', 'inf');
    }

    case 'numfmt': {
      const places = digits(b);
      if (target === 'legacy' && lib === 'py') {
        const x = pyNumber(a);
        if (x === null) throw new Fault('ValueError', `Unknown format code 'f' for object of type '${typeName(a)}'`);
        return pyGrouped(x, places);
      }
      return formatNumber(loose(a), places, c === undefined ? '.' : display(c, ops), args[3] === undefined ? ',' : display(args[3], ops));
    }

    case 'upper':
      return textReceiver(a, 'upper', ops).toUpperCase();
    case 'lower':
      return textReceiver(a, 'lower', ops).toLowerCase();
    case 'trim': {
      const text = textReceiver(a, 'trim', ops);
      return ops === 'php' ? text.replace(/^[ \t\n\r\0\x0B]+|[ \t\n\r\0\x0B]+$/g, '') : text.trim();
    }

    case 'push': {
      if (!Array.isArray(a)) {
        if (ops === 'js') throw new Fault('TypeError', `${jsString(a)}.push is not a function`);
        if (py) throw new Fault('AttributeError', `'${typeName(a)}' object has no attribute 'append'`);
        throw new Unsupported('Appending to a keyed PHP array is outside what the parity runner models.');
      }
      a.push(b);
      return ops === 'js' ? a.length : null;
    }

    case 'has':
      // Python asks the container itself, so a list is searched by value; the others ask about keys
      return py ? pyIn(b, a, ops) : hasKey(a, b, ops);

    case 'isset':
      return a !== null && a !== undefined;

    case 'empty':
      return !truthy(a, lib);

    case 'truthy':
      return truthy(a, lib);

    case 'sum': {
      if (ops === 'php') return valuesOf(a).reduce<number>((total, item) => total + phpNumber(item), 0);
      if (!Array.isArray(a) && !(ops === 'js' && typeof a === 'string')) {
        throw new Fault('TypeError', py ? `'${typeName(a)}' object is not a list of numbers` : `${jsString(a)} is not iterable`);
      }
      let total: Value = 0;
      for (const item of a) total = arith('+', total, item, ops);
      return total;
    }

    case 'inArray': {
      if (py) return pyIn(a, b, ops);
      if (ops === 'php') return valuesOf(b).some((item) => equals(item, a, false, 'php'));
      if (Array.isArray(b)) return b.some((item) => sameValueZero(item, a));
      if (typeof b === 'string') return b.includes(jsString(a));
      throw new Fault('TypeError', `${jsString(b)}.includes is not a function`);
    }

    case 'join': {
      if (ops === 'php') return valuesOf(b).map((item) => phpString(item)).join(phpString(a));
      if (ops === 'js') {
        if (!Array.isArray(b)) throw new Fault('TypeError', `${jsString(b)}.join is not a function`);
        return b.map((item) => (item === null || item === undefined ? '' : jsString(item))).join(a === undefined ? ',' : jsString(a));
      }
      if (typeof a !== 'string') throw new Fault('AttributeError', `'${typeName(a)}' object has no attribute 'join'`);
      const items = b instanceof Map ? [...b.keys()] : b;
      if (!Array.isArray(items)) throw new Fault('TypeError', 'can only join an iterable');
      return items
        .map((item, i) => {
          if (typeof item === 'string') return item;
          if (lib === 'py') throw new Fault('TypeError', `sequence item ${i}: expected string, ${typeName(item)} found`);
          return phpString(item);
        })
        .join(a);
    }

    case 'keys': {
      if (py) {
        if (!(a instanceof Map)) throw new Fault('AttributeError', `'${typeName(a)}' object has no attribute 'keys'`);
        return [...a.keys()];
      }
      if (ops === 'php') {
        if (Array.isArray(a)) return a.map((_, i) => i);
        // PHP turns keys that look like whole numbers into integers
        return a instanceof Map ? [...a.keys()].map((key) => (/^(0|-?[1-9]\d*)$/.test(key) ? Number(key) : key)) : null;
      }
      if (a === null || a === undefined) throw new Fault('TypeError', 'Cannot convert undefined or null to object');
      if (Array.isArray(a) || typeof a === 'string') return Array.from(a, (_, i) => String(i));
      return a instanceof Map ? [...a.keys()] : [];
    }

    case 'values': {
      if (py) {
        if (!(a instanceof Map)) throw new Fault('AttributeError', `'${typeName(a)}' object has no attribute 'values'`);
        return [...a.values()];
      }
      if (ops === 'js') {
        if (a === null || a === undefined) throw new Fault('TypeError', 'Cannot convert undefined or null to object');
        if (typeof a === 'string') return [...a];
      }
      return Array.isArray(a) ? [...a] : a instanceof Map ? [...a.values()] : ops === 'js' ? [] : null;
    }

    case 'range': {
      if (py && args.some((arg) => arg instanceof PyFloat || pyNumber(arg) === null)) {
        throw new Fault('TypeError', 'range() integer argument expected');
      }
      const from = b === undefined ? 0 : n(a);
      const to = b === undefined ? n(a) : n(b);
      const step = c === undefined ? 1 : n(c);
      if (py && step === 0) throw new Fault('ValueError', 'range() arg 3 must not be zero');
      if ((to - from) / (step || 1) > 100000) throw new Unsupported('Ranges this long are outside what the parity runner executes.');
      const out: Value[] = [];
      if (step > 0) for (let i = from; i < to; i += step) out.push(i);
      else if (step < 0) for (let i = from; i > to; i += step) out.push(i);
      return out;
    }

    case 'eval':
    case 'safeNum':
      return mode.modern ? safeArithmetic(a, mode) : legacyEval(a, mode);

    case 'intdiv': {
      if (ops === 'js') return Math.floor(n(a) / n(b));
      const divisor = n(b);
      if (divisor === 0) {
        if (py) throw new Fault('ZeroDivisionError', 'integer division or modulo by zero');
        return false;
      }
      const result = Math.floor(n(a) / divisor);
      return a instanceof PyFloat || b instanceof PyFloat ? new PyFloat(result) : result;
    }

    case 'escapeHtml':
      return escapeHtml(typeof a === 'string' ? a : phpString(a, target === 'ts' ? '[object Object]' : 'Array'));

    case 'isNumeric': {
      const v = raw(a);
      if (lib === 'js') {
        if (target !== 'py') return !Number.isNaN(jsNumber(v));
        // js_is_nan() of the Python runtime
        if (v === null || v === undefined || typeof v === 'boolean') return true;
        if (typeof v === 'number') return !Number.isNaN(v);
        return typeof v === 'string' && (v.trim() === '' || isNumericText(v.trim()));
      }
      return typeof v === 'number' || (typeof v === 'string' && isNumericText(v));
    }

    case 'strRepeat': {
      if (py) return arith('*', a, b, ops);
      const times = n(b);
      if (times < 0 && ops === 'js') throw new Fault('RangeError', `Invalid count value: ${times}`);
      return display(a, ops).repeat(Math.max(0, Math.trunc(times)));
    }

    case 'padLeft':
    case 'padRight': {
      const text = display(a, ops);
      const pad = c === undefined ? ' ' : display(c, ops);
      if (py && pad.length !== 1) throw new Fault('TypeError', 'The fill character must be exactly one character long');
      const width = Math.trunc(n(b));
      return name === 'padLeft' ? text.padStart(width, pad) : text.padEnd(width, pad);
    }
  }
}

// ---- methods -------------------------------------------------------------------------------------

/** Names a Python method takes when the TypeScript emitter writes it. */
const PY_ON_JS: Record<string, string> = { startswith: 'startsWith', endswith: 'endsWith', find: 'indexOf', replace: 'replaceAll' };

function jsMethod(name: string, obj: Value, args: Value[]): Value {
  if (obj === null || obj === undefined) throw new Fault('TypeError', `Cannot read properties of ${String(obj)} (reading '${name}')`);
  const at = (i: number): number | undefined => (args[i] === undefined ? undefined : jsNumber(args[i]));
  const text = (i: number): string => jsString(args[i]);
  if (typeof obj === 'string') {
    switch (name) {
      case 'indexOf':
        return obj.indexOf(text(0), at(1));
      case 'substring':
        return obj.substring(at(0) ?? 0, at(1));
      case 'substr': {
        // String.prototype.substr(from, length), written out because the method itself is deprecated
        const size = obj.length;
        const first = Math.trunc(at(0) ?? 0) || 0;
        const from = first < 0 ? Math.max(size + first, 0) : Math.min(first, size);
        const length = at(1) === undefined ? size - from : Math.min(Math.max(Math.trunc(at(1) ?? 0) || 0, 0), size - from);
        return obj.slice(from, from + length);
      }
      case 'slice':
        return obj.slice(at(0), at(1));
      case 'split':
        return args[0] === undefined ? [obj] : obj.split(text(0), at(1));
      case 'charAt':
        return obj.charAt(at(0) ?? 0);
      case 'startsWith':
        return obj.startsWith(text(0), at(1));
      case 'endsWith':
        return obj.endsWith(text(0), at(1));
      case 'includes':
        return obj.includes(text(0), at(1));
      case 'replace':
        return obj.replace(text(0), text(1));
      case 'replaceAll':
        return obj.replaceAll(text(0), text(1));
      case 'concat':
        return obj + args.map(jsString).join('');
    }
  }
  if (Array.isArray(obj)) {
    switch (name) {
      case 'indexOf':
        return obj.findIndex((item) => raw(item) === raw(args[0]));
      case 'includes':
        return obj.some((item) => sameValueZero(item, args[0]));
      case 'slice':
        return obj.slice(at(0), at(1));
      case 'concat':
        return [...obj, ...args.flatMap((arg) => (Array.isArray(arg) ? arg : [arg]))];
    }
  }
  throw new Fault('TypeError', `${jsString(obj)}.${name} is not a function`);
}

function pySlice(obj: Value, from: Value, to: Value): Value {
  if (typeof obj !== 'string' && !Array.isArray(obj)) throw new Fault('TypeError', `'${typeName(obj)}' object is not subscriptable`);
  const bound = (value: Value, fallback: number): number => {
    if (value === undefined || value === null) return fallback;
    if (typeof value !== 'number' || !Number.isInteger(value)) throw new Fault('TypeError', 'slice indices must be integers or None');
    return value;
  };
  return obj.slice(bound(from, 0), bound(to, obj.length));
}

function pyText(value: Value, what: string): string {
  if (typeof value !== 'string') throw new Fault('TypeError', `${what} must be str, not ${typeName(value)}`);
  return value;
}

/** Python str methods. `limit` caps the number of replacements, the way the third argument of replace() does. */
function pyMethod(name: string, obj: Value, args: Value[], limit: number | null = null): Value {
  if (typeof obj !== 'string') throw new Fault('AttributeError', `'${typeName(obj)}' object has no attribute '${name}'`);
  const [a, b] = args;
  switch (name) {
    case 'startswith':
      return obj.startsWith(pyText(a, 'startswith first arg'));
    case 'endswith':
      return obj.endsWith(pyText(a, 'endswith first arg'));
    case 'split': {
      if (a === undefined || a === null) return obj.trim() === '' ? [] : obj.trim().split(/\s+/);
      const separator = pyText(a, 'separator');
      if (separator === '') throw new Fault('ValueError', 'empty separator');
      const parts = obj.split(separator);
      if (typeof b !== 'number' || b < 0 || parts.length <= b + 1) return parts;
      return [...parts.slice(0, b), parts.slice(b).join(separator)];
    }
    case 'replace': {
      const search = pyText(a, 'replace() argument 1');
      const replacement = pyText(b, 'replace() argument 2');
      if (limit === 1) {
        const found = obj.indexOf(search);
        return found < 0 ? obj : obj.slice(0, found) + replacement + obj.slice(found + search.length);
      }
      // Python also places the replacement before the first and after the last character of the text
      return search === '' ? replacement + [...obj].join(replacement) + (obj === '' ? '' : replacement) : obj.split(search).join(replacement);
    }
  }
  throw new Fault('AttributeError', `'str' object has no attribute '${name}'`);
}

/** A JavaScript method call as the Python emitter writes it. */
function jsMethodOnPython(name: string, obj: Value, args: Value[], ops: OpsMode): Value {
  const [a, b] = args;
  const count = args.length;
  switch (name) {
    case 'indexOf':
      if (count !== 1) break;
      // index_of() of the Python runtime
      if (typeof obj === 'string') return obj.indexOf(pyString(a, ops));
      if (obj instanceof Map) return [...obj.keys()].indexOf(keyOf(a, ops));
      if (Array.isArray(obj)) return obj.findIndex((item) => equals(item, a, false, ops));
      throw new Fault('TypeError', `'${typeName(obj)}' object is not iterable`);
    case 'substring':
    case 'slice':
      if (count < 1 || count > 2) break;
      return pySlice(obj, a, b);
    case 'substr':
      if (count !== 2) break;
      return pySlice(obj, a, arith('+', a, b, ops));
    case 'charAt':
      if (count !== 1) break;
      return getIndex(obj, a, ops);
    case 'includes':
      if (count !== 1) break;
      return pyIn(a, obj, ops);
    case 'replace':
      if (count !== 2) break;
      return pyMethod('replace', obj, args, 1);
    case 'concat':
      if (count !== 1) break;
      return arith('+', obj, a, ops);
    case 'startsWith':
      return pyMethod('startswith', obj, args);
    case 'endsWith':
      return pyMethod('endswith', obj, args);
    case 'split':
      return pyMethod('split', obj, args);
  }
  throw new Fault('AttributeError', `'${typeName(obj)}' object has no attribute '${name}'`);
}

export function callMethod(name: string, obj: Value, args: Value[], mode: Mode): Value {
  if (mode.ops === 'php') throw new Unsupported(`Method call ${name}() has no PHP 5 meaning the parity runner can execute.`);
  if (mode.ops === 'js') return jsMethod(mode.lib === 'py' ? (PY_ON_JS[name] ?? name) : name, obj, args);
  return mode.lib === 'js' ? jsMethodOnPython(name, obj, args, mode.ops) : pyMethod(name, obj, args);
}
