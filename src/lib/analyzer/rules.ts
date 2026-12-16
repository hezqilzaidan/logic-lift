import { calleeName, flattenString, printExpr, walk, type Expr, type ParsedFile, type Stmt } from '@/lib/lang';
import type { BusinessRule, FunctionInfo, LocalizedText, Locale } from '@/lib/types';
import { SUPERGLOBALS, numericValue, rootVar, type ProjectContext } from './context';
import { looksLikeSecretName } from './security';
import { enclosingFunction } from './structure';

const WORDS: Record<Locale, Record<string, string>> = {
  en: {
    '>': 'is greater than', '>=': 'is at least', '<': 'is less than', '<=': 'is at most',
    '==': 'is', '===': 'is', '!=': 'is not', '!==': 'is not', in: 'is one of', notin: 'is not one of',
    and: 'and', or: 'or', not: 'not', when: 'When', returns: 'returns', stops: 'stops here', error: 'stops with an error',
    calls: 'calls', shows: 'shows a message', skips: 'skips this item', more: 'runs further checks',
    calc: 'is calculated as', fixed: 'is fixed at', table: 'lookup table',
  },
  id: {
    '>': 'lebih dari', '>=': 'minimal', '<': 'kurang dari', '<=': 'maksimal',
    '==': 'adalah', '===': 'adalah', '!=': 'bukan', '!==': 'bukan', in: 'salah satu dari', notin: 'bukan salah satu dari',
    and: 'dan', or: 'atau', not: 'bukan', when: 'Jika', returns: 'menghasilkan', stops: 'berhenti di sini', error: 'berhenti dengan error',
    calls: 'memanggil', shows: 'menampilkan pesan', skips: 'melewati item ini', more: 'menjalankan pemeriksaan lanjutan',
    calc: 'dihitung sebagai', fixed: 'ditetapkan sebesar', table: 'tabel acuan',
  },
};

const COMPARISONS = new Set(['>', '>=', '<', '<=', '==', '===', '!=', '!==']);
const ORDERING = new Set(['>', '>=', '<', '<=']);

function fmt(n: number): string {
  return String(Number(n.toPrecision(12)));
}

function pct(n: number): string {
  return `${Number((n * 100).toPrecision(10))}%`;
}

const isRate = (n: number) => n > 0 && n < 1;

/** Rewrites constants as `500 (GOLD_MIN_SPEND)` and rates inside a multiplication as `15%`. */
function annotate(e: Expr, ctx: ProjectContext, inMul = false): Expr {
  const go = (x: Expr, mul = false) => annotate(x, ctx, mul);
  switch (e.k) {
    case 'var': {
      const value = ctx.constants.get(e.name);
      if (value === undefined) return e;
      return { k: 'rawx', text: `${inMul && isRate(value) ? pct(value) : fmt(value)} (${e.name})`, line: e.line };
    }
    case 'num':
      return inMul && isRate(e.value) ? { k: 'rawx', text: pct(e.value), line: e.line } : e;
    case 'binary': {
      const mul = e.op === '*';
      return { ...e, left: go(e.left, mul), right: go(e.right, mul) };
    }
    case 'unary':
      return { ...e, arg: go(e.arg) };
    case 'ternary':
      return { ...e, cond: go(e.cond), then: go(e.then), otherwise: go(e.otherwise) };
    case 'builtin':
      return { ...e, args: e.args.map((a) => go(a)) };
    case 'call':
      return { ...e, args: e.args.map((a) => go(a)) };
    case 'index':
      return { ...e, obj: go(e.obj), key: go(e.key) };
    case 'array':
      return { ...e, items: e.items.map((a) => go(a)) };
    default:
      return e;
  }
}

function show(e: Expr, ctx: ProjectContext): string {
  return printExpr(annotate(e, ctx));
}

function humanCondition(e: Expr, ctx: ProjectContext, locale: Locale): string {
  const w = WORDS[locale];
  const h = (x: Expr) => humanCondition(x, ctx, locale);
  if (e.k === 'binary') {
    if (e.op === 'and' || e.op === 'or') return `${h(e.left)} ${w[e.op]} ${h(e.right)}`;
    if (COMPARISONS.has(e.op) || e.op === 'in' || e.op === 'notin') return `${show(e.left, ctx)} ${w[e.op]} ${show(e.right, ctx)}`;
  }
  if (e.k === 'unary' && e.op === '!') return `${w.not} ${h(e.arg)}`;
  return show(e, ctx);
}

function isBusinessOperand(e: Expr): boolean {
  if (e.k === 'null' || e.k === 'bool' || e.k === 'call' || e.k === 'func') return false;
  if (e.k === 'builtin' && e.name !== 'toInt' && e.name !== 'toFloat' && e.name !== 'upper' && e.name !== 'lower') return false;
  const root = rootVar(e);
  if (root && (SUPERGLOBALS.has(root) || root.startsWith('__'))) return false;
  let ok = true;
  const check = (x: Expr) => {
    if (x.k === 'call' || (x.k === 'builtin' && x.name === 'len')) ok = false;
  };
  check(e);
  if (e.k === 'binary') [e.left, e.right].forEach(check);
  if (e.k === 'index' || e.k === 'member') check(e.obj);
  return ok;
}

interface ConditionFacts {
  qualifies: boolean;
  ordering: boolean;
  thresholds: number[];
}

function conditionFacts(cond: Expr, ctx: ProjectContext): ConditionFacts {
  const facts: ConditionFacts = { qualifies: false, ordering: false, thresholds: [] };
  const literal = (e: Expr): number | string | null => {
    const n = numericValue(e);
    if (n !== null) return n;
    if (e.k === 'var' && ctx.constants.has(e.name)) return ctx.constants.get(e.name)!;
    if (e.k === 'str' && e.value !== '') return e.value;
    return null;
  };
  const visit = (e: Expr) => {
    if (e.k === 'unary' && e.op === '!') return visit(e.arg);
    if (e.k !== 'binary') return;
    if (e.op === 'and' || e.op === 'or') {
      visit(e.left);
      visit(e.right);
      return;
    }
    if ((e.op === 'in' || e.op === 'notin') && e.right.k === 'array' && e.right.items.every((i) => i.k === 'str' || i.k === 'num') && isBusinessOperand(e.left)) {
      facts.qualifies = true;
      return;
    }
    if (!COMPARISONS.has(e.op)) return;
    const l = literal(e.left);
    const r = literal(e.right);
    const other = l !== null ? e.right : e.left;
    const value = l ?? r;
    if (value === null) {
      // `qty > product.stock`: a limit that lives in data rather than in code
      if (ORDERING.has(e.op) && isBusinessOperand(e.left) && isBusinessOperand(e.right) && e.left.k !== 'num' && e.right.k !== 'num') {
        facts.qualifies = true;
        facts.ordering = true;
      }
      return;
    }
    if (l !== null && r !== null) return;
    if (!isBusinessOperand(other) || value === -1) return;
    facts.qualifies = true;
    if (typeof value === 'number') {
      facts.thresholds.push(value);
      if (ORDERING.has(e.op)) facts.ordering = true;
    }
  };
  visit(cond);
  return facts;
}

function outcomeOf(body: Stmt[], ctx: ProjectContext, locale: Locale): { text: string; lines: number[] } {
  const w = WORDS[locale];
  const parts: string[] = [];
  const lines: number[] = [];
  for (const s of body) {
    if (s.k === 'comment') continue;
    if (parts.length === 2) break;
    lines.push(s.line);
    if (s.k === 'assign') parts.push(`${printExpr(s.target)} ${s.op} ${show(s.value, ctx)}`);
    else if (s.k === 'return') parts.push(s.value ? `${w.returns} ${show(s.value, ctx)}` : w.stops);
    else if (s.k === 'throw') parts.push(w.error);
    else if (s.k === 'echo' || s.k === 'html') parts.push(w.shows);
    else if (s.k === 'continue' || s.k === 'break') parts.push(w.skips);
    else if (s.k === 'expr' && s.expr.k === 'call') parts.push(`${w.calls} ${calleeName(s.expr.callee) ?? '?'}()`);
    else if (s.k === 'expr') parts.push(show(s.expr, ctx));
    else parts.push(w.more);
  }
  return { text: [...new Set(parts)].join('; '), lines };
}

function hasRate(e: Expr, ctx: ProjectContext): boolean {
  let found = false;
  const isFactor = (x: Expr) => {
    const n = numericValue(x);
    if (n !== null) return n !== 0 && n !== 1 && n !== 100;
    return x.k === 'var' && ctx.constants.has(x.name);
  };
  const visit = (x: Expr) => {
    if (x.k === 'binary') {
      if ((x.op === '*' || x.op === '/' || x.op === '%') && (isFactor(x.left) || isFactor(x.right))) found = true;
      visit(x.left);
      visit(x.right);
    } else if (x.k === 'builtin') {
      if (x.name === 'intdiv' && x.args.some(isFactor)) found = true;
      x.args.forEach(visit);
    } else if (x.k === 'unary') visit(x.arg);
    else if (x.k === 'ternary') [x.cond, x.then, x.otherwise].forEach(visit);
  };
  visit(e);
  return found;
}

function both(make: (locale: Locale) => string): LocalizedText {
  return { en: make('en'), id: make('id') };
}

export function extractRules(file: ParsedFile, ctx: ProjectContext, functions: FunctionInfo[]): BusinessRule[] {
  const rules: BusinessRule[] = [];
  const add = (r: Omit<BusinessRule, 'id' | 'file'>) => rules.push({ ...r, file: file.path, id: `${r.kind}:${file.path}:${r.line}:${rules.length}` });
  const fnAt = (line: number) => enclosingFunction(functions, line)?.name ?? null;

  // 1. named constants and lookup tables
  for (const g of ctx.globals.values()) {
    if (g.file !== file.path || ctx.mutatedGlobals.has(g.name) || looksLikeSecretName(g.name)) continue;
    const value = numericValue(g.value);
    if (value !== null && g.isConst) {
      const text = isRate(value) ? `${fmt(value)} (${pct(value)})` : fmt(value);
      add({
        line: g.line, functionName: null, kind: 'constant', expression: g.name, outcome: fmt(value), thresholds: [value],
        summary: both((l) => `${g.name} ${WORDS[l].fixed} ${text}.`),
      });
    } else if (g.value.k === 'dict' && g.value.entries.length > 0 && g.value.entries.every((en) => numericValue(en.value) !== null)) {
      const entries = g.value.entries.map((en) => `${en.key.k === 'str' ? en.key.value : printExpr(en.key)} = ${fmt(numericValue(en.value)!)}`).join(', ');
      add({
        line: g.line, functionName: null, kind: 'constant', expression: g.name, outcome: entries,
        thresholds: g.value.entries.map((en) => numericValue(en.value)!),
        summary: { en: `${g.name} ${WORDS.en.table}: ${entries}.`, id: `${g.name} (${WORDS.id.table}): ${entries}.` },
      });
    }
  }

  // 2. conditions and thresholds
  const outcomeLines = new Set<number>();
  walk(file.body, {
    stmt: (s) => {
      if (s.k !== 'if') return;
      for (const branch of s.branches) {
        const facts = conditionFacts(branch.cond, ctx);
        if (!facts.qualifies) continue;
        const en = outcomeOf(branch.body, ctx, 'en');
        if (!en.text) continue;
        en.lines.forEach((l) => outcomeLines.add(l));
        const line = branch.cond.line || branch.line;
        add({
          line, functionName: fnAt(line), kind: facts.ordering ? 'threshold' : 'condition',
          expression: printExpr(branch.cond), outcome: en.text, thresholds: [...new Set(facts.thresholds)],
          summary: both((l) => `${WORDS[l].when} ${humanCondition(branch.cond, ctx, l)}: ${outcomeOf(branch.body, ctx, l).text}.`),
        });
      }
    },
  });

  // 3. formulas that carry a rate or multiplier
  const formula = (line: number, target: string | null, value: Expr, key?: string) => {
    if (outcomeLines.has(line) || !hasRate(value, ctx) || flattenString(value)) return;
    const fn = fnAt(line);
    const text = show(value, ctx);
    const label = target ?? `${fn ?? 'script'}()`;
    add({
      line, functionName: fn, kind: 'formula', expression: key ? `${label} → ${key}` : label, outcome: text, thresholds: [],
      summary: both((l) => (target ? `${target} ${WORDS[l].calc} ${text}.` : `${label} ${WORDS[l].returns} ${key ? `${key} = ` : ''}${text}.`)),
    });
  };
  walk(file.body, {
    stmt: (s) => {
      if (s.k === 'assign' && !(s.decl === 'const' && ctx.constants.has(rootVar(s.target) ?? ''))) formula(s.line, printExpr(s.target), s.value);
      else if (s.k === 'return' && s.value) {
        if (s.value.k === 'dict') {
          for (const en of s.value.entries) formula(en.value.line, null, en.value, en.key.k === 'str' ? en.key.value : printExpr(en.key));
        } else formula(s.line, null, s.value);
      }
    },
  });

  return rules.sort((a, b) => a.line - b.line);
}
