import { collectFunctions, inferNumTypes, numTypeOf, walk, type Expr, type NumType, type ParsedFile, type Stmt } from '@/lib/lang';
import type { Finding, FunctionInfo } from '@/lib/types';
import { numericValue, scriptBody, type ProjectContext } from './context';
import { makeFinding } from './finding';
import { measure, queriesOf } from './structure';

const COMPLEXITY_MEDIUM = 7;
const COMPLEXITY_HIGH = 12;
const NESTING_LIMIT = 4;
const CALLBACK_LIMIT = 3;
const LONG_FUNCTION = 40;

interface DeprecatedPattern {
  re: RegExp;
  name: string;
}

const DEPRECATED: Record<string, DeprecatedPattern[]> = {
  php: [
    { re: /\bmysql_\w+\s*\(/, name: 'mysql_* extension (removed in PHP 7)' },
    { re: /\b(ereg|eregi|split|create_function|each)\s*\(/, name: 'PHP 5 function removed in PHP 7/8' },
    { re: /\bmagic_quotes|register_globals/, name: 'magic quotes / register_globals' },
  ],
  py: [
    { re: /^\s*print\s+(?![=(])\S/, name: 'print statement (Python 2 only)' },
    { re: /\bexcept\s+[\w.]+\s*,\s*\w+\s*:/, name: '`except X, e` syntax (Python 2 only)' },
    { re: /\.has_key\(/, name: 'dict.has_key() (Python 2 only)' },
    { re: /\b(xrange|raw_input|unicode)\(/, name: 'Python 2 built-in removed in Python 3' },
    { re: /\.(iteritems|itervalues|iterkeys)\(/, name: 'dict.iter*() (Python 2 only)' },
    { re: /^\s*import\s+MySQLdb\b/, name: 'MySQLdb driver (Python 2 only)' },
  ],
  js: [
    { re: /\$\.(ajax|get|post|getJSON)\s*\(/, name: 'jQuery callback-style AJAX' },
    { re: /\.(live|bind|delegate)\s*\(/, name: 'jQuery event API removed in 3.x' },
    { re: /\bdocument\.write\s*\(/, name: 'document.write()' },
  ],
};

const COMMENT_LINE: Record<string, RegExp> = { php: /^\s*(\/\/|#|\*|\/\*)/, py: /^\s*#/, js: /^\s*(\/\/|\*|\/\*)/ };

function complexityFindings(file: ParsedFile, ctx: ProjectContext, functions: FunctionInfo[]): Finding[] {
  const out: Finding[] = [];
  const report = (name: string, line: number, endLine: number, complexity: number, depth: number, loc: number) => {
    if (complexity >= COMPLEXITY_MEDIUM) {
      out.push(
        makeFinding(ctx, 'DEBT-COMPLEXITY', file.path, line, {
          endLine,
          vars: { name, n: complexity },
          severity: complexity >= COMPLEXITY_HIGH ? 'high' : 'medium',
        }),
      );
    }
    if (depth >= NESTING_LIMIT) out.push(makeFinding(ctx, 'DEBT-NESTING', file.path, line, { endLine, vars: { name, n: depth } }));
    if (loc > LONG_FUNCTION) out.push(makeFinding(ctx, 'DEBT-LONG', file.path, line, { endLine, vars: { name, n: loc } }));
  };
  for (const f of functions) report(`${f.name}()`, f.line, f.endLine, f.complexity, f.maxDepth, f.loc);
  const script = scriptBody(file).filter((s) => s.k !== 'comment' && s.k !== 'include' && s.k !== 'import');
  if (script.length > 0) {
    const m = measure(script);
    const first = script.find((s) => s.k === 'if' || s.k === 'for' || s.k === 'foreach' || s.k === 'while' || s.k === 'expr') ?? script[0];
    report('top-level script', first.line, first.endLine, m.complexity, m.maxDepth, 0);
  }
  return out;
}

function callbackFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  const deepest = (body: Stmt[]): number => measure(body).callbackDepth;
  const visit = (body: Stmt[], depth: number) => {
    walk(body, {
      enterFunctions: false,
      expr: (e, owner) => {
        if (e.k !== 'func') return;
        const here = depth + 1;
        if (here === CALLBACK_LIMIT) {
          const total = here + deepest(e.body);
          out.push(makeFinding(ctx, 'DEBT-CALLBACK', file.path, e.line, { endLine: owner?.endLine, vars: { n: total } }));
        } else visit(e.body, here);
      },
    });
  };
  visit(scriptBody(file), 0);
  for (const fn of collectFunctions(file.body)) visit(fn.body, 0);
  return out;
}

function globalFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  for (const g of ctx.globals.values()) {
    if (g.file === file.path && ctx.mutatedGlobals.has(g.name)) out.push(makeFinding(ctx, 'DEBT-GLOBAL', file.path, g.line, { vars: { name: g.name } }));
  }
  if (file.dialect !== 'js') {
    for (const fn of collectFunctions(file.body)) {
      for (const s of fn.body) {
        if (s.k !== 'global') continue;
        const unreported = s.names.filter((n) => !ctx.mutatedGlobals.has(n) || ctx.globals.get(n)?.file !== file.path);
        if (unreported.length > 0) out.push(makeFinding(ctx, 'DEBT-GLOBAL', file.path, s.line, { vars: { name: unreported.join(', ') } }));
      }
    }
  }
  return out;
}

function deadCodeFindings(file: ParsedFile, ctx: ProjectContext, functions: FunctionInfo[]): Finding[] {
  const out: Finding[] = [];
  // "never called" is only evidence when the project holds other files that could call in: with a
  // single file, or when every other file is written in another language, it would be a guess
  if (ctx.parsed.some((other) => other !== file && other.dialect === file.dialect)) {
    for (const f of functions) {
      if (f.callers === 0 && f.name !== 'main' && !f.name.startsWith('__')) {
        out.push(makeFinding(ctx, 'DEBT-DEAD', file.path, f.line, { endLine: f.endLine, vars: { name: `${f.name}()` } }));
      }
    }
  }
  const scanBlock = (body: Stmt[]) => {
    let terminated = false;
    for (const s of body) {
      if (terminated && s.k !== 'comment' && s.k !== 'func' && s.k !== 'html') {
        out.push(makeFinding(ctx, 'DEBT-UNREACHABLE', file.path, s.line, { endLine: s.endLine }));
        break;
      }
      if (s.k === 'return' || s.k === 'throw' || s.k === 'break' || s.k === 'continue') terminated = true;
    }
  };
  const blocks: Stmt[][] = [file.body];
  walk(file.body, {
    stmt: (s) => {
      if (s.k === 'if') {
        s.branches.forEach((b) => blocks.push(b.body));
        if (s.orelse) blocks.push(s.orelse);
      } else if (s.k === 'foreach' || s.k === 'for' || s.k === 'while' || s.k === 'func' || s.k === 'with') blocks.push(s.body);
      else if (s.k === 'try') {
        blocks.push(s.body);
        s.handlers.forEach((h) => blocks.push(h.body));
      }
    },
    expr: (e) => {
      if (e.k === 'func') blocks.push(e.body);
    },
  });
  blocks.forEach(scanBlock);
  return out;
}

function deprecatedFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  const lines = ctx.lines.get(file.path) ?? [];
  const comment = COMMENT_LINE[file.dialect];
  for (const pattern of DEPRECATED[file.dialect]) {
    const index = lines.findIndex((text) => !comment.test(text) && pattern.re.test(text));
    if (index >= 0) {
      const finding = makeFinding(ctx, 'DEBT-DEPRECATED', file.path, index + 1, { vars: { name: pattern.name } });
      out.push({ ...finding, id: `${finding.id}:${pattern.name}` });
    }
  }
  return out;
}

/** Module-level numeric constants typed as int or float, for division analysis. */
export function constantNumTypes(ctx: ProjectContext): Map<string, NumType> {
  const seed = new Map<string, NumType>();
  for (const g of ctx.globals.values()) {
    if (ctx.mutatedGlobals.has(g.name)) continue;
    const t = numTypeOf(g.value, seed);
    if (t !== 'unknown') seed.set(g.name, t);
  }
  return seed;
}

export interface DivisionKinds {
  /** Both operands are integers: Python 2 floors the result. */
  integer: Expr[];
  /** No operand is known to be a float: the result depends on the values passed at runtime. */
  unknown: Expr[];
}

/** Sorts every Python 2 `/` by what is statically known about its operands. */
export function classifyDivisions(file: Pick<ParsedFile, 'dialect' | 'body'>, ctx: ProjectContext): DivisionKinds {
  const kinds: DivisionKinds = { integer: [], unknown: [] };
  if (file.dialect !== 'py') return kinds;
  const seed = constantNumTypes(ctx);
  const scan = (body: Stmt[], params: string[]) => {
    const vars = inferNumTypes(body, seed, params);
    walk(body, {
      enterFunctions: false,
      expr: (e) => {
        if (e.k !== 'binary' || e.op !== '/') return;
        const left = numTypeOf(e.left, vars);
        const right = numTypeOf(e.right, vars);
        if (left === 'int' && right === 'int') kinds.integer.push(e);
        else if (left !== 'float' && right !== 'float') kinds.unknown.push(e);
      },
    });
  };
  scan(file.body.filter((s) => s.k !== 'func'), []);
  for (const fn of collectFunctions(file.body)) scan(fn.body, fn.params.map((p) => p.name));
  return kinds;
}

/** Python 2 `/` between two integers: the divisions whose result silently floors. */
export function integerDivisions(file: ParsedFile, ctx: ProjectContext): Expr[] {
  return classifyDivisions(file, ctx).integer;
}

function mixedConcernFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  if (file.dialect !== 'php') return [];
  let htmlLine = 0;
  walk(file.body, {
    stmt: (s) => {
      if (!htmlLine && s.k === 'html' && /<\w/.test(s.text)) htmlLine = s.line;
    },
  });
  if (!htmlLine || queriesOf(file).length === 0) return [];
  return [makeFinding(ctx, 'DEBT-MIXED', file.path, htmlLine)];
}

const PLAIN_NUMBERS = new Set([0, 1, 2, -1, 100]);
const POSITIONAL = new Set(['round', 'fixed', 'numfmt', 'padLeft', 'padRight', 'strRepeat', 'pow']);

/** Numeric literals that take part in a comparison or calculation inside a block. */
export function businessNumbers(body: Stmt[]): Array<{ value: number; line: number }> {
  const out: Array<{ value: number; line: number }> = [];
  const skip = new WeakSet<Expr>();
  walk(body, {
    enterFunctions: false,
    expr: (e) => {
      if (e.k === 'builtin' && POSITIONAL.has(e.name)) e.args.slice(1).forEach((a) => skip.add(a));
      if (e.k === 'index') skip.add(e.key);
      if (e.k === 'call') e.args.forEach((a) => skip.add(a));
      if (e.k !== 'binary') return;
      if (!['+', '-', '*', '/', '%', '<', '<=', '>', '>=', '==', '===', '!=', '!=='].includes(e.op)) return;
      for (const side of [e.left, e.right]) {
        if (skip.has(side)) continue;
        const value = numericValue(side);
        if (value !== null && !PLAIN_NUMBERS.has(value)) out.push({ value, line: side.line });
      }
    },
  });
  return out;
}

function magicNumberFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  for (const fn of collectFunctions(file.body)) {
    const numbers = businessNumbers(fn.body);
    if (numbers.length === 0) continue;
    const values = [...new Set(numbers.map((n) => n.value))].slice(0, 6).join(', ');
    out.push(makeFinding(ctx, 'DEBT-MAGIC', file.path, numbers[0].line, { vars: { name: `${fn.name}()`, values } }));
  }
  return out;
}

function unparsedFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  walk(file.body, {
    stmt: (s) => {
      if (s.k === 'raw') out.push(makeFinding(ctx, 'DEBT-UNPARSED', file.path, s.line, { endLine: s.endLine }));
    },
  });
  return out;
}

export function scanDebt(file: ParsedFile, ctx: ProjectContext, functions: FunctionInfo[]): Finding[] {
  const intdiv = integerDivisions(file, ctx).map((e) => makeFinding(ctx, 'DEBT-INTDIV', file.path, e.line));
  return [
    ...complexityFindings(file, ctx, functions),
    ...callbackFindings(file, ctx),
    ...globalFindings(file, ctx),
    ...deadCodeFindings(file, ctx, functions),
    ...deprecatedFindings(file, ctx),
    ...intdiv,
    ...mixedConcernFindings(file, ctx),
    ...magicNumberFindings(file, ctx),
    ...unparsedFindings(file, ctx),
  ];
}
