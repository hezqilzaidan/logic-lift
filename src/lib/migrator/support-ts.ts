import type { GeneratedFile, TargetStack } from '@/lib/types';
import { SUPPORT_DIR } from './plan';
import { toKebab } from './util';

/** A migrated source file as the project scaffolding needs to know it. */
export interface SupportModule {
  source: string;
  name: string;
  outputPath: string;
  /** Name of the request handler when the legacy file was a page script. */
  handler: string | null;
}

export interface SupportInput {
  target: TargetStack;
  projectName: string;
  modules: SupportModule[];
  legacy: string[];
  usesDb: boolean;
  usesJquery: boolean;
  envNames: string[];
}

// The generated sources below are plain text: they must not contain backticks or `${`.

const RUNTIME_HEAD = String.raw`/**
 * Runtime helpers for code migrated by LogicLift.
 *
 * Legacy PHP, JavaScript and Python disagree on rounding, truthiness and number formatting. Each
 * helper pins one legacy behaviour down so the migrated business rules keep producing the same
 * results. Replace a helper with the native operation once the behaviour is no longer needed.
 */

/** A value whose shape the migrator could not prove. Narrow it as the module gets real types. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Loose = any;

type Bag = Record<string, Loose>;

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

// ---- database queries ----------------------------------------------------------------------------

/** SQL text with placeholders plus the values bound to them. Values never become part of the text. */
export class SqlQuery {
  constructor(
    readonly text: string,
    readonly params: readonly unknown[] = [],
  ) {}
}

export function sql(strings: TemplateStringsArray, ...params: unknown[]): SqlQuery {
  return new SqlQuery(strings.join('?'), params);
}

// ---- request and page output ---------------------------------------------------------------------

export interface PageInit {
  body?: Bag;
  query?: Bag;
  cookies?: Bag;
  session?: Bag;
  server?: Bag;
}

function collect(source: { forEach(callback: (value: unknown, key: string) => void): void }): Bag {
  const bag: Bag = {};
  source.forEach((value, key) => {
    const text = typeof value === 'string' ? value : '';
    if (key.endsWith('[]')) {
      const name = key.slice(0, -2);
      bag[name] = [...(Array.isArray(bag[name]) ? bag[name] : []), text];
    } else {
      bag[key] = text;
    }
  });
  return bag;
}

/** One request: the submitted values going in and the page text going out. */
export class Page {
  readonly body: Bag;
  readonly query: Bag;
  readonly cookies: Bag;
  readonly session: Bag;
  readonly server: Bag;
  /** Response headers the page asked for, keyed by lower-case name. */
  readonly headers: Record<string, string> = {};
  private readonly chunks: string[] = [];

  constructor(init: PageInit = {}) {
    this.body = init.body ?? {};
    this.query = init.query ?? {};
    this.cookies = init.cookies ?? {};
    this.session = init.session ?? {};
    this.server = init.server ?? {};
  }

  static async fromRequest(request: Request, session: Bag = {}): Promise<Page> {
    const url = new URL(request.url);
    let body: Bag = {};
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const type = request.headers.get('content-type') ?? '';
      body = type.includes('application/json') ? ((await request.json()) as Bag) : collect(await request.formData());
    }
    const cookies: Bag = {};
    for (const part of (request.headers.get('cookie') ?? '').split(';')) {
      const at = part.indexOf('=');
      if (at > 0) cookies[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
    }
    const server: Bag = {
      REQUEST_METHOD: request.method,
      REQUEST_URI: url.pathname + url.search,
      HTTP_HOST: url.host,
      HTTP_USER_AGENT: request.headers.get('user-agent') ?? '',
    };
    return new Page({ body, query: collect(url.searchParams), cookies, session, server });
  }

  write(...parts: unknown[]): void {
    for (const part of parts) this.chunks.push(phpStr(part));
  }

  render(): string {
    return this.chunks.join('');
  }

  /** Records a response header given as one 'Name: value' line, as PHP's header() took it. */
  header(line: string): void {
    const at = line.indexOf(':');
    if (at > 0) this.headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }

  /** Forgets everything stored in the session. */
  endSession(): void {
    for (const key of Object.keys(this.session)) delete this.session[key];
  }
}

const MAX_FIELD_LENGTH = 10000;

function scalar(value: unknown, name: string): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'object') throw new ValidationError(name + ' must be a single value');
  const text = String(value);
  if (text.length > MAX_FIELD_LENGTH) throw new ValidationError(name + ' is too long');
  return text;
}

/** A submitted value as text. Missing fields read as an empty string; nested values are rejected. */
export function field(bag: Bag, name: string): string {
  return scalar(bag[name], name);
}

/** A submitted list such as the values of name="sku[]" inputs. */
export function fieldList(bag: Bag, name: string): string[] {
  const value = bag[name];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(name + ' must be a list');
  return value.map((item) => scalar(item, name));
}
`;

const ENV_NODE = String.raw`
/** Configuration that used to be written into the source code. */
export function requireEnv(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === '') throw new Error('Missing environment variable ' + name);
  return value;
}
`;

const ENV_BROWSER = String.raw`
/**
 * Configuration that used to be written into the source code. Only variables prefixed with VITE_
 * reach the browser, and anything shipped to the browser is public: keep real secrets on a server.
 */
export function requireEnv(name: string): string {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env ?? {};
  const value = env['VITE_' + name];
  if (value === undefined || value === '') throw new Error('Missing environment variable VITE_' + name);
  return value;
}
`;

const RUNTIME_BODY = String.raw`
export interface RequestOptions {
  method?: string;
  /** Appended to the URL. */
  query?: Bag | string;
  /** Sent form-encoded, the way jQuery sent it. */
  body?: Bag | string;
}

function encode(data: Bag | string): string {
  if (typeof data === 'string') return data;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(data)) search.append(key, String(value));
  return search.toString();
}

export async function requestJson(url: string, options: RequestOptions = {}): Promise<Loose> {
  let target = url;
  if (options.query !== undefined) target += (target.includes('?') ? '&' : '?') + encode(options.query);
  const init: RequestInit = { method: (options.method ?? 'GET').toUpperCase(), headers: { accept: 'application/json' } };
  if (options.body !== undefined) {
    init.headers = { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' };
    init.body = encode(options.body);
  }
  const response = await fetch(target, init);
  if (!response.ok) throw new Error('Request to ' + target + ' failed with status ' + response.status);
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

// ---- numbers -------------------------------------------------------------------------------------

/** Rounds halves away from zero, like PHP round(). Math.round(-2.5) gives -2. */
export function roundHalfUp(value: number, digits = 0): number {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  // 1.005 * 100 is 100.49999999999999 in binary; fifteen significant digits bring it back to 100.5
  const scaled = Number((Math.abs(value) * factor).toPrecision(15));
  const rounded = (Math.sign(value) * Math.round(scaled)) / factor;
  return rounded === 0 ? 0 : rounded;
}

/**
 * Python 2 round(): exact halves move away from zero, and the decision is made on the value the
 * float really holds, so round(2.675, 2) is 2.67 (2.675 is stored as 2.67499999...).
 */
export function pyRound(value: number, digits = 0): number {
  if (!Number.isFinite(value) || digits < 0 || digits > 20 || Math.abs(value) >= 1e21) return roundHalfUp(value, digits);
  const rounded = Number(Math.abs(value).toFixed(digits));
  return value < 0 ? -rounded : rounded;
}

/** PHP intval(): the leading whole number of a text, 0 when there is none. */
export function phpInt(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) + 0 : 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const match = /^\s*[+-]?\d+/.exec(value);
    return match ? parseInt(match[0], 10) : 0;
  }
  if (Array.isArray(value)) return value.length > 0 ? 1 : 0;
  return value === null || value === undefined ? 0 : 1;
}

/** PHP floatval(): the leading number of a text, 0 when there is none. */
export function phpFloat(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string') {
    const parsed = parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (Array.isArray(value)) return value.length > 0 ? 1 : 0;
  return value === null || value === undefined ? 0 : 1;
}

/** Python int(): truncates numbers and rejects text that is not a whole number. */
export function pyInt(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value) + 0;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string' && /^\s*[+-]?\d+\s*$/.test(value)) return parseInt(value, 10);
  throw new Error('invalid literal for int(): ' + pyStr(value));
}

/** Python float(): rejects text that is not a number. */
export function pyFloat(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*$/.test(value)) return Number(value);
  throw new Error('could not convert string to float: ' + pyStr(value));
}

/** Python % takes the sign of the divisor: -7 % 3 is 2, while JavaScript gives -1. */
export function pyMod(left: number, right: number): number {
  if (right === 0) throw new Error('integer division or modulo by zero');
  const result = ((left % right) + right) % right;
  return result === 0 ? 0 : result;
}

export function sum(values: Iterable<number>): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

/** Python range(): range(3) is [0, 1, 2], range(2, 5) is [2, 3, 4]. */
export function range(start: number, stop?: number, step = 1): number[] {
  const from = stop === undefined ? 0 : start;
  const to = stop === undefined ? start : stop;
  const out: number[] = [];
  if (step > 0) for (let i = from; i < to; i += step) out.push(i);
  else if (step < 0) for (let i = from; i > to; i += step) out.push(i);
  return out;
}

export function isNumeric(value: unknown): boolean {
  if (typeof value === 'number') return true;
  return typeof value === 'string' && /^\s*[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(value);
}

/**
 * Replaces eval() for calculator-style input: accepts numbers, + - * / % and parentheses, and
 * rejects everything else instead of running it. With python2 set, "/" between whole numbers drops
 * the remainder and "%" takes the sign of the divisor, the way Python 2 evaluated the same text.
 */
export function safeArithmetic(source: unknown, python2 = false): number {
  const text = String(source);
  let at = 0;
  const fail = (): never => {
    throw new ValidationError('Only numbers and + - * / % ( ) are allowed: ' + text.slice(0, 80));
  };
  const skip = (): void => {
    while (text[at] === ' ' || text[at] === '\t') at++;
  };
  // every step returns the value and whether it was written with whole numbers only
  const primary = (): [number, boolean] => {
    skip();
    if (text[at] === '(') {
      at++;
      const inner = total();
      skip();
      if (text[at] !== ')') fail();
      at++;
      return inner;
    }
    if (text[at] === '-') {
      at++;
      const [value, whole] = primary();
      return [-value, whole];
    }
    if (text[at] === '+') {
      at++;
      return primary();
    }
    const match = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(at));
    if (!match) return fail();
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
      if (op === '*') value *= right;
      else if (!python2) value = op === '/' ? value / right : value % right;
      else if (right === 0) throw new ValidationError('Division by zero: ' + text.slice(0, 80));
      else if (op === '%') value = pyMod(value, right);
      else value = whole ? Math.floor(value / right) : value / right;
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
  const [result] = total();
  skip();
  if (at < text.length) fail();
  return result;
}

// ---- text ----------------------------------------------------------------------------------------

/** PHP string conversion: null and false are empty, true is "1", floats print 14 significant digits. */
export function phpStr(value: unknown): string {
  if (value === null || value === undefined || value === false) return '';
  if (value === true) return '1';
  if (typeof value === 'number') {
    if (Number.isNaN(value)) return 'NAN';
    if (!Number.isFinite(value)) return value > 0 ? 'INF' : '-INF';
    return String(Number(value.toPrecision(14)));
  }
  if (Array.isArray(value)) return 'Array';
  return String(value);
}

/** Python str(). Whole floats print without ".0" because JavaScript has a single number type. */
export function pyStr(value: unknown): string {
  if (value === null || value === undefined) return 'None';
  if (value === true) return 'True';
  if (value === false) return 'False';
  return String(value);
}

function isExactTie(value: number, digits: number): boolean {
  const tail = Math.abs(value).toFixed(Math.min(100, digits + 40)).split('.')[1].slice(digits);
  return /^50*$/.test(tail);
}

/** Python "%.2f" formatting: exact halves go to the even digit, toFixed() rounds them up. */
export function formatFixed(value: number | string, digits = 0): string {
  const number = Number(value);
  if (!Number.isFinite(number) || Math.abs(number) >= 1e21) return String(number);
  const text = number.toFixed(digits);
  if (Object.is(number, -0)) return '-' + text;
  const last = Number(text[text.length - 1]);
  if (last % 2 === 0 || !isExactTie(number, digits)) return text;
  return text.slice(0, -1) + String(last - 1);
}

/** PHP sprintf("%.2f"): rounds halves away from zero before formatting, so 1.005 prints as 1.01. */
export function phpFixed(value: number | string, digits = 0): string {
  return roundHalfUp(Number(value), digits).toFixed(digits);
}

/** PHP number_format(). */
export function formatNumber(value: number | string, digits = 0, decimalPoint = '.', thousands = ','): string {
  const number = Number(value);
  const fixed = phpFixed(Math.abs(number), digits);
  const [whole, fraction] = fixed.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousands);
  const sign = number < 0 && Number(fixed) !== 0 ? '-' : '';
  return sign + grouped + (fraction ? decimalPoint + fraction : '');
}

/** PHP htmlspecialchars() with ENT_QUOTES: makes a value safe to place inside HTML. */
export function escapeHtml(value: unknown): string {
  return (typeof value === 'string' ? value : phpStr(value))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

// ---- collections and truthiness ------------------------------------------------------------------

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** PHP count() / strlen(). */
export function count(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'string' || Array.isArray(value)) return value.length;
  if (typeof value === 'object') return Object.keys(value).length;
  return 1;
}

export function hasKey(container: unknown, key: unknown): boolean {
  if (container === null || container === undefined) return false;
  if (Array.isArray(container)) {
    const index = Number(key);
    return Number.isInteger(index) && index >= 0 && index < container.length;
  }
  return typeof container === 'object' && Object.prototype.hasOwnProperty.call(container, String(key));
}

/** PHP isset(): the value exists and is not null. */
export function isSet(value: unknown): boolean {
  return value !== undefined && value !== null;
}

/** PHP truthiness: 0, "", "0", null and empty arrays are false. */
export function phpTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false || value === 0 || value === '' || value === '0') return false;
  if (Array.isArray(value)) return value.length > 0;
  return isPlainObject(value) ? Object.keys(value).length > 0 : true;
}

/** Python truthiness: 0, "", None and empty lists or dicts are false. */
export function pyTruthy(value: unknown): boolean {
  if (value === null || value === undefined || value === false || value === 0 || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  return isPlainObject(value) ? Object.keys(value).length > 0 : true;
}

/** Python "in": membership in a list, a substring of a text, or a key of a dict. */
export function contains(container: unknown, needle: unknown): boolean {
  if (Array.isArray(container)) return container.includes(needle);
  if (typeof container === 'string') return container.includes(String(needle));
  return hasKey(container, needle);
}

export function entriesOf(container: unknown): Array<[Loose, Loose]> {
  if (Array.isArray(container)) return container.map((value, index) => [index, value]);
  return container !== null && typeof container === 'object' ? Object.entries(container) : [];
}

export function valuesOf(container: unknown): Loose[] {
  if (Array.isArray(container)) return container;
  return container !== null && typeof container === 'object' ? Object.values(container) : [];
}
`;

const DB_PRISMA = String.raw`/**
 * Database access for migrated code. Every statement goes through Prisma with bound parameters:
 * the SQL text is fixed at build time, and values travel separately so they cannot change it.
 */
import { PrismaClient } from '@prisma/client';
import type { Loose, SqlQuery } from './runtime';

export type Row = Record<string, Loose>;

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };
export const prisma = globalForPrisma.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma;

const READS = /^\s*(select|show|describe|explain|with)\b/i;
const cursors = new WeakMap<Row[], number>();
let lastId = 0;
let affected = 0;

export async function dbQuery(query: SqlQuery | string): Promise<Row[]> {
  const text = typeof query === 'string' ? query : query.text;
  const params = typeof query === 'string' ? [] : [...query.params];
  if (READS.test(text)) return prisma.$queryRawUnsafe<Row[]>(text, ...params);
  affected = await prisma.$executeRawUnsafe(text, ...params);
  if (/^\s*insert\b/i.test(text)) {
    // Connections are pooled: run the insert and this lookup inside prisma.$transaction when the id matters.
    const rows = await prisma.$queryRawUnsafe<Array<{ id: bigint | number }>>('SELECT LAST_INSERT_ID() AS id');
    lastId = Number(rows[0]?.id ?? 0);
  }
  return [];
}

export async function lastInsertId(): Promise<number> {
  return lastId;
}

export function affectedRows(): number {
  return affected;
}

/** Reads a result one row at a time, like mysql_fetch_assoc(); null when there are no rows left. */
export function fetchRow(rows: Row[]): Row | null {
  const at = cursors.get(rows) ?? 0;
  cursors.set(rows, at + 1);
  return rows[at] ?? null;
}
`;

const DB_BROWSER = String.raw`/**
 * Database access for migrated code. A browser cannot (and must not) talk to a database directly:
 * register a function that sends the statement and its bound values to your own API.
 */
import type { Loose, SqlQuery } from './runtime';

export type Row = Record<string, Loose>;

export interface QueryResult {
  rows: Row[];
  insertId?: number;
  affectedRows?: number;
}

export type QueryExecutor = (text: string, params: readonly unknown[]) => Promise<QueryResult>;

const cursors = new WeakMap<Row[], number>();
let executor: QueryExecutor | null = null;
let lastId = 0;
let affected = 0;

export function setQueryExecutor(next: QueryExecutor): void {
  executor = next;
}

export async function dbQuery(query: SqlQuery | string): Promise<Row[]> {
  if (!executor) throw new Error('No query executor configured: call setQueryExecutor() with a function that reaches your API.');
  const text = typeof query === 'string' ? query : query.text;
  const result = await executor(text, typeof query === 'string' ? [] : query.params);
  lastId = result.insertId ?? lastId;
  affected = result.affectedRows ?? 0;
  return result.rows;
}

export async function lastInsertId(): Promise<number> {
  return lastId;
}

export function affectedRows(): number {
  return affected;
}

/** Reads a result one row at a time, like mysql_fetch_assoc(); null when there are no rows left. */
export function fetchRow(rows: Row[]): Row | null {
  const at = cursors.get(rows) ?? 0;
  cursors.set(rows, at + 1);
  return rows[at] ?? null;
}
`;

const LEGACY_HEAD = String.raw`/**
 * Stand-ins for functions the legacy runtime provided and the migration could not replace.
 * Each one fails loudly when used, so nothing silently does the wrong thing. Port them one by one.
 */
import type { Loose } from './runtime';

function legacyStub(name: string): Loose {
  const fail = (): never => {
    throw new Error(name + ' comes from the legacy runtime and has not been ported yet.');
  };
  return new Proxy(fail, { get: fail, apply: fail });
}
`;

export function tsRuntime(target: TargetStack): string {
  return RUNTIME_HEAD + (target === 'react-ts' ? ENV_BROWSER : ENV_NODE) + RUNTIME_BODY;
}

export function tsDb(target: TargetStack): string {
  return target === 'react-ts' ? DB_BROWSER : DB_PRISMA;
}

export function tsLegacy(names: string[]): string {
  return `${LEGACY_HEAD}\n${names.map((name) => `export const ${name} = legacyStub('${name}');`).join('\n')}\n`;
}

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function nextFiles(input: SupportInput, pkg: string): GeneratedFile[] {
  const dependencies: Record<string, string> = { next: '^15.0.0', react: '^19.0.0', 'react-dom': '^19.0.0' };
  const devDependencies: Record<string, string> = { '@types/node': '^20.0.0', '@types/react': '^19.0.0', typescript: '^5.6.0' };
  const scripts: Record<string, string> = { dev: 'next dev', build: 'next build', start: 'next start', typecheck: 'tsc --noEmit' };
  if (input.usesDb) {
    dependencies['@prisma/client'] = '^6.0.0';
    devDependencies.prisma = '^6.0.0';
    scripts.postinstall = 'prisma generate';
  }
  if (input.usesJquery) {
    dependencies.jquery = '^3.7.1';
    devDependencies['@types/jquery'] = '^3.5.30';
  }
  const files: GeneratedFile[] = [
    { path: 'package.json', content: json({ name: pkg, version: '0.1.0', private: true, scripts, dependencies, devDependencies }) },
    {
      path: 'tsconfig.json',
      content: json({
        compilerOptions: {
          target: 'ES2022',
          lib: ['dom', 'dom.iterable', 'esnext'],
          strict: true,
          noEmit: true,
          esModuleInterop: true,
          module: 'esnext',
          moduleResolution: 'bundler',
          resolveJsonModule: true,
          isolatedModules: true,
          jsx: 'preserve',
          incremental: true,
          skipLibCheck: true,
          plugins: [{ name: 'next' }],
          paths: { '@/*': ['./src/*'] },
        },
        include: ['next-env.d.ts', '**/*.ts', '**/*.tsx', '.next/types/**/*.ts'],
        exclude: ['node_modules'],
      }),
    },
    {
      path: 'src/app/layout.tsx',
      content: [
        `import type { ReactNode } from 'react';`,
        '',
        `export const metadata = { title: ${JSON.stringify(input.projectName)} };`,
        '',
        'export default function RootLayout({ children }: { children: ReactNode }) {',
        '  return (',
        '    <html lang="en">',
        '      <body>{children}</body>',
        '    </html>',
        '  );',
        '}',
        '',
      ].join('\n'),
    },
    {
      path: 'src/app/page.tsx',
      content: [
        `const modules = ${JSON.stringify(input.modules.map((m) => ({ from: m.source, to: m.outputPath })), null, 2)};`,
        '',
        'export default function Home() {',
        '  return (',
        '    <main>',
        `      <h1>{${JSON.stringify(input.projectName)}}</h1>`,
        '      <p>Migrated modules. See MIGRATION_NOTES.md for what changed and what still needs a person.</p>',
        '      <ul>',
        '        {modules.map((m) => (',
        '          <li key={m.to}>',
        '            {m.from} → {m.to}',
        '          </li>',
        '        ))}',
        '      </ul>',
        '    </main>',
        '  );',
        '}',
        '',
      ].join('\n'),
    },
  ];
  for (const m of input.modules) {
    if (!m.handler) continue;
    files.push({
      path: `src/app/${m.name}/route.ts`,
      content: [
        `import { ${m.handler} } from '@/lib/${m.name}';`,
        `import { Page, ValidationError } from '@/lib/${SUPPORT_DIR}/runtime';`,
        '',
        `/** Serves what ${m.source} used to serve. */`,
        'async function respond(request: Request): Promise<Response> {',
        '  try {',
        `    const page = await Page.fromRequest(request);`,
        `    const html = await ${m.handler}(page);`,
        `    const headers = { 'content-type': 'text/html; charset=utf-8', ...page.headers };`,
        `    return new Response(html, { status: page.headers.location ? 302 : 200, headers });`,
        '  } catch (error) {',
        '    if (error instanceof ValidationError) return new Response(error.message, { status: 400 });',
        '    throw error;',
        '  }',
        '}',
        '',
        'export const GET = respond;',
        'export const POST = respond;',
        '',
      ].join('\n'),
    });
  }
  return files;
}

function viteFiles(input: SupportInput, pkg: string): GeneratedFile[] {
  const dependencies: Record<string, string> = { react: '^19.0.0', 'react-dom': '^19.0.0' };
  const devDependencies: Record<string, string> = {
    '@types/react': '^19.0.0',
    '@types/react-dom': '^19.0.0',
    '@vitejs/plugin-react': '^4.3.0',
    typescript: '^5.6.0',
    vite: '^6.0.0',
  };
  if (input.usesJquery) {
    dependencies.jquery = '^3.7.1';
    devDependencies['@types/jquery'] = '^3.5.30';
  }
  const scripts = { dev: 'vite', build: 'tsc --noEmit && vite build', preview: 'vite preview', typecheck: 'tsc --noEmit' };
  return [
    { path: 'package.json', content: json({ name: pkg, version: '0.1.0', private: true, type: 'module', scripts, dependencies, devDependencies }) },
    {
      path: 'tsconfig.json',
      content: json({
        compilerOptions: {
          target: 'ES2022',
          lib: ['ES2022', 'DOM', 'DOM.Iterable'],
          module: 'ESNext',
          moduleResolution: 'bundler',
          jsx: 'react-jsx',
          strict: true,
          noEmit: true,
          isolatedModules: true,
          skipLibCheck: true,
          types: ['vite/client'],
        },
        include: ['src'],
      }),
    },
    {
      path: 'vite.config.ts',
      content: `import react from '@vitejs/plugin-react';\nimport { defineConfig } from 'vite';\n\nexport default defineConfig({ plugins: [react()] });\n`,
    },
    {
      path: 'index.html',
      content: [
        '<!doctype html>',
        '<html lang="en">',
        '  <head>',
        '    <meta charset="UTF-8" />',
        '    <meta name="viewport" content="width=device-width, initial-scale=1.0" />',
        `    <title>${input.projectName.replace(/[<>&]/g, '')}</title>`,
        '  </head>',
        '  <body>',
        '    <div id="root"></div>',
        '    <script type="module" src="/src/main.tsx"></script>',
        '  </body>',
        '</html>',
        '',
      ].join('\n'),
    },
    {
      path: 'src/main.tsx',
      content: [
        `import { StrictMode } from 'react';`,
        `import { createRoot } from 'react-dom/client';`,
        `import { App } from './App';`,
        '',
        `createRoot(document.getElementById('root')!).render(`,
        '  <StrictMode>',
        '    <App />',
        '  </StrictMode>,',
        ');',
        '',
      ].join('\n'),
    },
    {
      path: 'src/App.tsx',
      content: [
        `const modules = ${JSON.stringify(input.modules.map((m) => ({ from: m.source, to: m.outputPath })), null, 2)};`,
        '',
        '/** Starting point: import the migrated functions from src/lib into your components. */',
        'export function App() {',
        '  return (',
        '    <main>',
        `      <h1>{${JSON.stringify(input.projectName)}}</h1>`,
        '      <ul>',
        '        {modules.map((m) => (',
        '          <li key={m.to}>',
        '            {m.from} → {m.to}',
        '          </li>',
        '        ))}',
        '      </ul>',
        '    </main>',
        '  );',
        '}',
        '',
      ].join('\n'),
    },
  ];
}

/** Everything a TypeScript target needs around the migrated modules to be a runnable project. */
export function tsSupportFiles(input: SupportInput): GeneratedFile[] {
  const pkg = `${toKebab(input.projectName).replace(/[^a-z0-9-]/g, '') || 'legacy'}-migrated`;
  const dir = `src/lib/${SUPPORT_DIR}`;
  const files: GeneratedFile[] = [{ path: `${dir}/runtime.ts`, content: tsRuntime(input.target) }];
  if (input.usesDb) files.push({ path: `${dir}/db.ts`, content: tsDb(input.target) });
  if (input.legacy.length) files.push({ path: `${dir}/legacy.ts`, content: tsLegacy(input.legacy) });
  files.push(...(input.target === 'react-ts' ? viteFiles(input, pkg) : nextFiles(input, pkg)));
  const prefix = input.target === 'react-ts' ? 'VITE_' : '';
  const env = [...(input.usesDb && input.target !== 'react-ts' ? ['DATABASE_URL="mysql://user:password@localhost:3306/database"'] : []), ...input.envNames.map((n) => `${prefix}${n}=`)];
  if (env.length) files.push({ path: '.env.example', content: `${env.join('\n')}\n` });
  return files;
}
