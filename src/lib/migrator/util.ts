import { ident, type Expr, type ExprOf, type Stmt } from '@/lib/lang';

/** Replaces `node` in place so every parent that points at it sees the new shape. */
export function become(node: Expr | Stmt, replacement: Expr | Stmt): void {
  const line = node.line;
  const target = node as unknown as Record<string, unknown>;
  const source = { ...(replacement as unknown as Record<string, unknown>) };
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, source);
  if (!target.line) target.line = line;
}

export function cloneBody(body: Stmt[]): Stmt[] {
  return structuredClone(body);
}

export function cloneExpr<T extends Expr>(e: T): T {
  return structuredClone(e);
}

/** Internal call names the passes introduce; the emitters map them onto the runtime module. */
export const INTERNAL = {
  await: '__await',
  dbQuery: '__dbQuery',
  lastInsertId: '__dbLastInsertId',
  affectedRows: '__dbAffectedRows',
  fetchRow: '__dbFetchRow',
  run: '__run',
  request: '__requestJson',
  pageHeader: '__pageHeader',
  endSession: '__pageEndSession',
} as const;

export function internalCall(name: string, args: Expr[], line: number): ExprOf<'call'> {
  return { k: 'call', callee: ident(name, line), args, line };
}

export function awaitOf(e: Expr): ExprOf<'call'> {
  return internalCall(INTERNAL.await, [e], e.line);
}

export function isInternal(e: Expr, name: string): e is ExprOf<'call'> {
  return e.k === 'call' && e.callee.k === 'var' && e.callee.name === name;
}

export function commentStmt(text: string, line: number): Stmt {
  return { k: 'comment', text, line, endLine: line };
}

// ---- names ---------------------------------------------------------------------------------------

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
}

const isConstantName = (name: string) => /^_*[A-Z][A-Z0-9_]*$/.test(name);

export function toCamel(name: string): string {
  if (isConstantName(name) || !/[_-]/.test(name.replace(/^_+/, ''))) return name;
  const lead = /^_+/.exec(name)?.[0] ?? '';
  const [first, ...rest] = words(name);
  if (!first) return name;
  return lead + first.charAt(0).toLowerCase() + first.slice(1) + rest.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
}

export function toSnake(name: string): string {
  if (isConstantName(name)) return name;
  const lead = /^_+/.exec(name)?.[0] ?? '';
  const parts = words(name);
  return parts.length ? lead + parts.map((w) => w.toLowerCase()).join('_') : name;
}

export function toKebab(name: string): string {
  return words(name).map((w) => w.toLowerCase()).join('-') || 'module';
}

export function toPascal(name: string): string {
  const text = words(name).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  return /^[A-Za-z_]/.test(text) ? text : `T${text}`;
}

export function envName(name: string): string {
  return words(name).map((w) => w.toUpperCase()).join('_') || 'SECRET';
}

/** `includes/db.php` → "db". */
export function baseName(path: string): string {
  const file = path.split('/').pop() ?? path;
  const dot = file.lastIndexOf('.');
  return dot > 0 ? file.slice(0, dot) : file;
}

export function singular(name: string): string {
  if (/ies$/i.test(name)) return name.replace(/ies$/i, 'y');
  if (/sses$/i.test(name)) return name.replace(/es$/i, '');
  if (/s$/i.test(name) && !/ss$/i.test(name) && name.length > 2) return name.slice(0, -1);
  return `${name}_entry`;
}

export function uniqueSorted(values: number[]): number[] {
  return [...new Set(values)].sort((a, b) => a - b);
}
