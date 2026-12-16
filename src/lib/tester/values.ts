import type { Dialect, Param, Stmt } from '@/lib/lang';
import type { Json } from '@/lib/types';

/**
 * Value model and operator semantics for the parity runner.
 *
 * The same program is interpreted twice: once under the rules of the legacy language and once
 * under the rules of the migration target. Everything that differs between PHP 5, JavaScript,
 * Python 2 and Python 3 at the operator level lives in this file.
 */

export type OpsMode = 'php' | 'js' | 'py2' | 'py3';

export interface Mode {
  /** Language whose operators, truthiness and lookups apply. */
  ops: OpsMode;
  /** Dialect of the legacy source: decides which library helpers the code calls. */
  lib: Dialect;
  modern: boolean;
}

export const isPy = (ops: OpsMode): boolean => ops === 'py2' || ops === 'py3';

/** A Python float. Whole numbers stay plain, so `7 / 2` and `7.0 / 2` can give different results. */
export class PyFloat {
  constructor(readonly v: number) {}
}

export class Closure {
  constructor(
    readonly name: string,
    readonly params: Param[],
    readonly body: Stmt[],
    readonly scope: unknown,
  ) {}
}

export type Value = undefined | null | boolean | number | string | PyFloat | Closure | Value[] | Map<string, Value>;

/** An error the program raises in its own language: a TypeError, a KeyError, a thrown exception. */
export class Fault extends Error {
  constructor(
    readonly type: string,
    message: string,
  ) {
    super(message);
  }
}

/** The runner does not model this construct. The case is reported as not executable, never guessed. */
export class Unsupported extends Error {}

export const raw = (value: Value): Exclude<Value, PyFloat> => (value instanceof PyFloat ? value.v : value);

const isContainer = (value: Value): value is Value[] | Map<string, Value> => Array.isArray(value) || value instanceof Map;

// ---- JSON boundary -------------------------------------------------------------------------------

export function fromJson(json: Json, ops: OpsMode): Value {
  if (typeof json === 'number') return isPy(ops) && !Number.isInteger(json) ? new PyFloat(json) : json;
  if (json === null || typeof json !== 'object') return json;
  if (Array.isArray(json)) return json.map((item) => fromJson(item, ops));
  return new Map(Object.entries(json).map(([key, value]) => [key, fromJson(value, ops)]));
}

export function toJson(value: Value, depth = 0): Json {
  if (value === undefined || value === null) return null;
  if (value instanceof PyFloat) return toJson(value.v);
  // JSON has no NaN or Infinity: keep them readable instead of turning them into null
  if (typeof value === 'number') return Number.isFinite(value) ? value + 0 : String(value);
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (value instanceof Closure) return `[function ${value.name}]`;
  if (depth > 40) return '[nested too deeply]';
  if (Array.isArray(value)) return value.map((item) => toJson(item, depth + 1));
  return Object.fromEntries([...value].map(([key, item]) => [key, toJson(item, depth + 1)]));
}

/** Structural equality of two results. Numbers may differ by floating-point noise only. */
export function sameJson(a: Json, b: Json): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => sameJson(item, b[i]));
  }
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && sameJson(a[key], b[key]));
}

/** PHP arrays are values: assigning or passing one copies it. */
export function copyValue(value: Value): Value {
  if (Array.isArray(value)) return value.map(copyValue);
  if (value instanceof Map) return new Map([...value].map(([key, item]) => [key, copyValue(item)]));
  return value;
}

/** Python type name, used in error messages. */
export function typeName(value: Value): string {
  if (value === null || value === undefined) return 'NoneType';
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'number') return 'int';
  if (value instanceof PyFloat) return 'float';
  if (typeof value === 'string') return 'str';
  if (Array.isArray(value)) return 'list';
  return value instanceof Map ? 'dict' : 'function';
}

// ---- conversions ---------------------------------------------------------------------------------

const NUMERIC_PREFIX = /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/;
export const isNumericText = (text: string): boolean => /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text);

export function jsString(value: Value): string {
  const v = raw(value);
  if (Array.isArray(v)) return v.map((item) => (item === null || item === undefined ? '' : jsString(item))).join(',');
  if (v instanceof Map) return '[object Object]';
  if (v instanceof Closure) return `function ${v.name}() { [code] }`;
  return String(v);
}

export function jsNumber(value: Value): number {
  const v = raw(value);
  if (typeof v === 'number') return v;
  if (v === undefined) return NaN;
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return Number(v);
  return Array.isArray(v) ? Number(jsString(v)) : NaN;
}

/** PHP 5 numeric conversion: text contributes its leading number, anything else in it is ignored. */
export function phpNumber(value: Value): number {
  const v = raw(value);
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') {
    const match = NUMERIC_PREFIX.exec(v);
    return match ? Number(match[0]) : 0;
  }
  if (v === null || v === undefined) return 0;
  throw new Fault('Fatal error', 'Unsupported operand types');
}

/** Python number, or null when the value is not one. Booleans count as 0 and 1. */
export function pyNumber(value: Value): number | null {
  const v = raw(value);
  if (typeof v === 'number') return v;
  return typeof v === 'boolean' ? Number(v) : null;
}

/** PHP string conversion. `plainObject` is what a keyed array turns into. */
export function phpString(value: Value, plainObject = 'Array'): string {
  const v = raw(value);
  if (v === null || v === undefined || v === false) return '';
  if (v === true) return '1';
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return 'NAN';
    if (!Number.isFinite(v)) return v > 0 ? 'INF' : '-INF';
    return String(Number(v.toPrecision(14)));
  }
  if (Array.isArray(v)) return 'Array';
  return v instanceof Map ? plainObject : jsString(v);
}

/** Python float text. `digits` 12 is Python 2 str(); null is repr(), the shortest exact form. */
function pyFloatText(x: number, digits: number | null): string {
  if (Number.isNaN(x)) return 'nan';
  if (!Number.isFinite(x)) return x > 0 ? 'inf' : '-inf';
  if (Object.is(x, -0)) return '-0.0';
  const shown = digits === null ? x : Number(x.toPrecision(digits));
  const [mantissa, exponent] = shown.toExponential().split('e');
  const exp = Number(exponent);
  if (exp < -4 || exp >= (digits ?? 16)) return `${mantissa}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  const text = shown.toFixed(Math.max(0, (mantissa.split('.')[1] ?? '').length - exp));
  return text.includes('.') ? text : `${text}.0`;
}

const pyQuote = (text: string): string => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export function pyString(value: Value, ops: OpsMode, nested = false): string {
  if (value === null || value === undefined) return 'None';
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : pyFloatText(value, null);
  if (value instanceof PyFloat) return pyFloatText(value.v, ops === 'py2' && !nested ? 12 : null);
  if (typeof value === 'string') return nested ? pyQuote(value) : value;
  if (Array.isArray(value)) return `[${value.map((item) => pyString(item, ops, true)).join(', ')}]`;
  if (value instanceof Map) return `{${[...value].map(([key, item]) => `${pyQuote(key)}: ${pyString(item, ops, true)}`).join(', ')}}`;
  return `<function ${value.name}>`;
}

/** How the language itself turns a value into text (interpolation, concatenation, printing). */
export function display(value: Value, ops: OpsMode): string {
  if (ops === 'php') return phpString(value);
  return ops === 'js' ? jsString(value) : pyString(value, ops);
}

// ---- truthiness and equality ---------------------------------------------------------------------

export function truthy(value: Value, rules: OpsMode | Dialect): boolean {
  const v = raw(value);
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (rules === 'js') return !(typeof v === 'number' && Number.isNaN(v));
  if (v === '0') return rules !== 'php';
  if (Array.isArray(v)) return v.length > 0;
  return v instanceof Map ? v.size > 0 : true;
}

const entriesOf = (value: Value[] | Map<string, Value>): Array<[string, Value]> =>
  Array.isArray(value) ? value.map((item, i): [string, Value] => [String(i), item]) : [...value];

function pyEquals(a: Value, b: Value): boolean {
  const x = pyNumber(a) ?? raw(a);
  const y = pyNumber(b) ?? raw(b);
  if (typeof x === 'number' || typeof y === 'number') return x === y;
  if (Array.isArray(x)) return Array.isArray(y) && x.length === y.length && x.every((item, i) => pyEquals(item, y[i]));
  if (x instanceof Map) return y instanceof Map && x.size === y.size && [...x].every(([key, item]) => y.has(key) && pyEquals(item, y.get(key)));
  return x === y || ((x === null || x === undefined) && (y === null || y === undefined));
}

function jsLoose(a: Value, b: Value): boolean {
  const x = raw(a);
  const y = raw(b);
  const emptyX = x === null || x === undefined;
  const emptyY = y === null || y === undefined;
  if (emptyX || emptyY) return emptyX && emptyY;
  if (typeof x === typeof y) return x === y;
  if (typeof x === 'object') return jsLoose(jsString(x), y);
  if (typeof y === 'object') return jsLoose(x, jsString(y));
  return jsNumber(x) === jsNumber(y);
}

function phpEquals(a: Value, b: Value, strict: boolean): boolean {
  const x = raw(a) ?? null;
  const y = raw(b) ?? null;
  if (isContainer(x) || isContainer(y)) {
    if (!isContainer(x) || !isContainer(y)) return !strict && (x === null || typeof x === 'boolean' || y === null || typeof y === 'boolean') && truthy(x, 'php') === truthy(y, 'php');
    const left = entriesOf(x);
    const right = new Map(entriesOf(y));
    return left.length === right.size && left.every(([key, item]) => right.has(key) && phpEquals(item, right.get(key), strict));
  }
  if (strict) return x === y;
  if (typeof x === 'string' && typeof y === 'string') return isNumericText(x) && isNumericText(y) ? Number(x) === Number(y) : x === y;
  // null compares to text as the empty string, and to everything else as a boolean
  if (x === null && typeof y === 'string') return y === '';
  if (y === null && typeof x === 'string') return x === '';
  if (x === null || y === null || typeof x === 'boolean' || typeof y === 'boolean') return truthy(x, 'php') === truthy(y, 'php');
  // PHP 5: text that is not a number counts as 0, so 0 == "abc" is true
  return phpNumber(x) === phpNumber(y);
}

export function equals(a: Value, b: Value, strict: boolean, ops: OpsMode): boolean {
  if (isPy(ops)) return pyEquals(a, b);
  if (ops === 'php') return phpEquals(a, b, strict);
  return strict ? raw(a) === raw(b) : jsLoose(a, b);
}

// ---- ordering ------------------------------------------------------------------------------------

export type OrderOp = '<' | '<=' | '>' | '>=';

const byNumber = (p: number, q: number): number => (p < q ? -1 : p > q ? 1 : p === q ? 0 : NaN);
const byText = (p: string, q: string): number => (p < q ? -1 : p > q ? 1 : 0);

function order(a: Value, b: Value, ops: OpsMode, op: OrderOp): number {
  const x = raw(a);
  const y = raw(b);
  if (ops === 'js') {
    const p = typeof x === 'object' && x !== null ? jsString(x) : x;
    const q = typeof y === 'object' && y !== null ? jsString(y) : y;
    return typeof p === 'string' && typeof q === 'string' ? byText(p, q) : byNumber(jsNumber(p), jsNumber(q));
  }
  if (ops === 'php') {
    if (typeof x === 'string' && typeof y === 'string' && !(isNumericText(x) && isNumericText(y))) return byText(x, y);
    if (isContainer(x) || isContainer(y)) {
      if (isContainer(x) && isContainer(y)) return byNumber(entriesOf(x).length, entriesOf(y).length);
      return isContainer(x) ? 1 : -1;
    }
    if (x === null || x === undefined || y === null || y === undefined || typeof x === 'boolean' || typeof y === 'boolean') {
      return byNumber(Number(truthy(x, 'php')), Number(truthy(y, 'php')));
    }
    return byNumber(phpNumber(x), phpNumber(y));
  }
  const p = pyNumber(x) ?? x;
  const q = pyNumber(y) ?? y;
  if (typeof p === 'number' && typeof q === 'number') return byNumber(p, q);
  if (typeof p === 'string' && typeof q === 'string') return byText(p, q);
  if (Array.isArray(p) && Array.isArray(q)) {
    for (let i = 0; i < Math.min(p.length, q.length); i++) {
      if (!pyEquals(p[i], q[i])) return order(p[i], q[i], ops, op);
    }
    return byNumber(p.length, q.length);
  }
  if (ops === 'py3') throw new Fault('TypeError', `'${op}' not supported between instances of '${typeName(a)}' and '${typeName(b)}'`);
  // Python 2 orders mixed types without complaint: None first, then numbers, then the rest by type name
  const rank = (v: Value): number => (v === null || v === undefined ? 0 : typeof v === 'number' ? 1 : v instanceof Map ? 2 : Array.isArray(v) ? 3 : 4);
  return byNumber(rank(p), rank(q));
}

export function compare(op: OrderOp, a: Value, b: Value, ops: OpsMode): boolean {
  const result = order(a, b, ops, op);
  if (Number.isNaN(result)) return false;
  if (op === '<') return result < 0;
  if (op === '<=') return result <= 0;
  return op === '>' ? result > 0 : result >= 0;
}

// ---- arithmetic ----------------------------------------------------------------------------------

export type ArithOp = '+' | '-' | '*' | '/' | '%' | '**';

function calc(op: ArithOp, x: number, y: number): number {
  if (op === '+') return x + y;
  if (op === '-') return x - y;
  if (op === '*') return x * y;
  if (op === '/') return x / y;
  return op === '%' ? x % y : x ** y;
}

function jsArith(op: ArithOp, a: Value, b: Value): Value {
  if (op === '+') {
    const x = raw(a);
    const y = raw(b);
    const p = typeof x === 'object' && x !== null ? jsString(x) : x;
    const q = typeof y === 'object' && y !== null ? jsString(y) : y;
    if (typeof p === 'string' || typeof q === 'string') return jsString(p) + jsString(q);
  }
  return calc(op, jsNumber(a), jsNumber(b));
}

function phpArith(op: ArithOp, a: Value, b: Value): Value {
  const x = phpNumber(a);
  const y = phpNumber(b);
  // PHP 5 warns "Division by zero" and carries on with false
  if (op === '/') return y === 0 ? false : x / y;
  if (op === '%') {
    const divisor = Math.trunc(y);
    return divisor === 0 ? false : (Math.trunc(x) % divisor) + 0;
  }
  return calc(op, x, y);
}

function pyArith(op: ArithOp, a: Value, b: Value, py2: boolean): Value {
  if (op === '+') {
    if (typeof a === 'string' && typeof b === 'string') return a + b;
    if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
  }
  if (op === '*') {
    const [seq, times] = typeof a === 'string' || Array.isArray(a) ? [a, b] : [b, a];
    if (typeof times === 'number') {
      if (typeof seq === 'string') return seq.repeat(Math.max(0, times));
      if (Array.isArray(seq)) return Array.from({ length: Math.max(0, times) }).flatMap(() => seq);
    }
  }
  const x = pyNumber(a);
  const y = pyNumber(b);
  if (x === null || y === null) throw new Fault('TypeError', `unsupported operand type(s) for ${op}: '${typeName(a)}' and '${typeName(b)}'`);
  const float = a instanceof PyFloat || b instanceof PyFloat;
  if ((op === '/' || op === '%') && y === 0) {
    throw new Fault('ZeroDivisionError', float ? 'float division by zero' : 'integer division or modulo by zero');
  }
  // Python 2 drops the remainder when both sides are whole numbers; Python 3 never does
  if (op === '/') return float || !py2 ? new PyFloat(x / y) : Math.floor(x / y);
  if (op === '%') {
    let rest = x % y;
    if (rest !== 0 && rest < 0 !== y < 0) rest += y;
    return float ? new PyFloat(rest) : rest + 0;
  }
  const result = calc(op, x, y);
  return float || (op === '**' && y < 0) ? new PyFloat(result) : result;
}

export function arith(op: ArithOp, a: Value, b: Value, ops: OpsMode): Value {
  if (ops === 'js') return jsArith(op, a, b);
  return ops === 'php' ? phpArith(op, a, b) : pyArith(op, a, b, ops === 'py2');
}

// ---- lookups -------------------------------------------------------------------------------------

export function keyOf(key: Value, ops: OpsMode): string {
  const k = raw(key);
  if (typeof k === 'string') return k;
  if (typeof k === 'number') return String(ops === 'php' ? Math.trunc(k) : k);
  if (ops === 'php') return k === true ? '1' : k === false ? '0' : '';
  return ops === 'js' ? jsString(k) : pyString(k, ops);
}

/** Position in a list for PHP and JavaScript, where "2" and 2 name the same slot. */
export function listIndex(key: Value): number | null {
  const k = raw(key);
  if (typeof k === 'number') return Number.isInteger(k) && k >= 0 ? k : null;
  return typeof k === 'string' && /^(0|[1-9]\d*)$/.test(k) ? Number(k) : null;
}

function pyPosition(obj: Value[] | string, key: Value, what: string): number {
  const kind = Array.isArray(obj) ? 'list' : 'string';
  if ((typeof key !== 'number' && typeof key !== 'boolean') || !Number.isInteger(Number(key))) {
    throw new Fault('TypeError', `${kind} indices must be integers, not ${typeName(key)}`);
  }
  const at = Number(key) < 0 ? obj.length + Number(key) : Number(key);
  if (at < 0 || at >= obj.length) throw new Fault('IndexError', `${kind} ${what} out of range`);
  return at;
}

export function getIndex(obj: Value, key: Value, ops: OpsMode): Value {
  if (isPy(ops)) {
    if (obj instanceof Map) {
      const k = keyOf(key, ops);
      if (!obj.has(k)) throw new Fault('KeyError', pyString(key, ops, true));
      return obj.get(k);
    }
    if (Array.isArray(obj) || typeof obj === 'string') return obj[pyPosition(obj, key, 'index')];
    throw new Fault('TypeError', `'${typeName(obj)}' object is not subscriptable`);
  }
  // a missing entry is undefined in JavaScript and null (with a notice) in PHP
  const missing = ops === 'js' ? undefined : null;
  if (obj instanceof Map) {
    const k = keyOf(key, ops);
    return obj.has(k) ? obj.get(k) : missing;
  }
  if (Array.isArray(obj) || typeof obj === 'string') {
    if (ops === 'js' && key === 'length') return obj.length;
    const at = listIndex(key);
    if (at === null || at >= obj.length) return typeof obj === 'string' && ops === 'php' ? '' : missing;
    return obj[at];
  }
  if (ops === 'js' && (obj === null || obj === undefined)) {
    throw new Fault('TypeError', `Cannot read properties of ${String(obj)} (reading '${jsString(key)}')`);
  }
  return missing;
}

export function setIndex(obj: Value, key: Value, value: Value, ops: OpsMode): void {
  if (obj instanceof Map) {
    obj.set(keyOf(key, ops), value);
    return;
  }
  if (Array.isArray(obj)) {
    if (isPy(ops)) {
      obj[pyPosition(obj, key, 'assignment index')] = value;
      return;
    }
    const at = listIndex(key);
    if (at === null || at > obj.length) throw new Unsupported('Lists with gaps or text keys are outside what the parity runner models.');
    obj[at] = value;
    return;
  }
  if (isPy(ops)) throw new Fault('TypeError', `'${typeName(obj)}' object does not support item assignment`);
  if (ops === 'js' && (obj === null || obj === undefined)) {
    throw new Fault('TypeError', `Cannot set properties of ${String(obj)} (setting '${jsString(key)}')`);
  }
  throw new Unsupported('Writing into a value that is not a list or a keyed collection is outside what the parity runner models.');
}
