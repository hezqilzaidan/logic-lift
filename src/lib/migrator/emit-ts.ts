import { walk, type Expr, type ExprOf, type Param, type Stmt, type StmtOf } from '@/lib/lang';
import { planDecls, type DeclPlan } from './decls';
import type { Ty } from './infer';
import type { Unit } from './passes';
import { Emitter, SUPPORT_DIR, TypeNames, awaits, splitPage, usesThis, type EmitPlan, type EmittedFile } from './plan';
import { INTERNAL, baseName, singular, toCamel, toPascal } from './util';

const RESERVED = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends',
  'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'return', 'super', 'switch', 'throw', 'try', 'typeof',
  'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'await', 'package', 'private', 'protected', 'public', 'interface', 'implements',
]);

const PLATFORM = new Set([
  'console', 'Math', 'JSON', 'Object', 'Array', 'String', 'Number', 'Boolean', 'Date', 'Error', 'RegExp', 'Promise', 'Map', 'Set',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'undefined', 'NaN', 'Infinity', 'document', 'window', 'localStorage', 'sessionStorage',
  'navigator', 'location', 'history', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'alert', 'confirm', 'prompt', 'fetch',
  'encodeURIComponent', 'decodeURIComponent', 'process', 'this', 'arguments', 'globalThis', 'FormData', 'URLSearchParams',
]);

const TYPE_ONLY = new Set(['Loose']);
const DRIVER_METHODS = new Set(['execute', 'query', 'executemany']);
const DOM_LOOKUPS = new Set(['getElementById', 'querySelector']);
const PY_METHODS: Record<string, string> = { startswith: 'startsWith', endswith: 'endsWith', find: 'indexOf', replace: 'replaceAll' };

const OPS: Record<string, [string, number]> = {
  or: ['||', 4], and: ['&&', 5], '??': ['??', 3], '|': ['|', 6], '^': ['^', 7], '&': ['&', 8],
  '==': ['==', 9], '!=': ['!=', 9], '===': ['===', 9], '!==': ['!==', 9],
  '<': ['<', 10], '<=': ['<=', 10], '>': ['>', 10], '>=': ['>=', 10], instanceof: ['instanceof', 10],
  '<<': ['<<', 11], '>>': ['>>', 11], '+': ['+', 12], '-': ['-', 12], concat: ['+', 12],
  '*': ['*', 13], '/': ['/', 13], '%': ['%', 13], '**': ['**', 14],
};

const isIdent = (text: string) => /^[A-Za-z_$][\w$]*$/.test(text);

function quote(text: string): string {
  const body = text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
  return `'${body}'`;
}

function templateText(text: string, multiline: boolean): string {
  let body = text.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${').replace(/\r/g, '');
  if (!multiline) body = body.replace(/\n/g, '\\n');
  return body.replace(/\t/g, '\\t');
}

const lineCount = (text: string) => text.split('\n').length - 1;

class TsEmitter extends Emitter {
  protected readonly platform = PLATFORM;
  private readonly typeNames: TypeNames;
  private depth = 0;
  private decl: DeclPlan = { kind: new Map(), loops: new Map(), hoisted: [], names: new Set() };
  private inHandler = false;
  /** Variables that are read with a computed key somewhere in the project: lookup tables, not records. */
  private readonly lookups = new Set<string>();

  constructor(plan: EmitPlan, unit: Unit) {
    super(plan, unit);
    this.init();
    for (const other of plan.env.units) {
      walk(other.body, {
        expr: (e) => {
          if (e.k === 'index' && e.obj.k === 'var' && e.key.k !== 'str' && e.key.k !== 'num') this.lookups.add(e.obj.name);
          if (e.k === 'builtin' && e.name === 'has' && e.args[0]?.k === 'var') this.lookups.add(e.args[0].name);
        },
      });
    }
    this.typeNames = new TypeNames([...this.boundConverted, 'Page', 'Loose', 'SqlQuery']);
  }

  convert(name: string): string {
    const text = toCamel(name);
    return RESERVED.has(text) ? `${text}_` : text;
  }

  protected ref(name: string, line: number): string {
    if ((name === '$' || name === 'jQuery') && !this.isLocal(name)) {
      if (!this.uses.flags.has('jquery')) {
        this.unit.log.unresolved('manual', line, 'jQuery DOM code was kept as is. Move it into components (or keep jQuery as a dependency) when the page is rebuilt.');
      }
      this.uses.flags.add('jquery');
      return '$';
    }
    return super.ref(name, line);
  }

  // ---- types -------------------------------------------------------------------------------------

  private typeText(ty: Ty, hint: string, owner: string): string {
    let text: string;
    switch (ty.t) {
      case 'num':
        text = 'number';
        break;
      case 'str':
        text = 'string';
        break;
      case 'bool':
        text = 'boolean';
        break;
      case 'null':
        return 'null';
      case 'void':
        return 'void';
      case 'query':
        text = this.rt('SqlQuery');
        break;
      case 'arr': {
        const inner = this.typeText(ty.of, singular(hint), owner);
        text = inner.includes(' ') ? `Array<${inner}>` : `${inner}[]`;
        break;
      }
      case 'map':
        text = `Record<string, ${this.typeText(ty.of, singular(hint), owner)}>`;
        break;
      case 'rec':
        text = this.typeNames.nameFor(ty, hint, owner);
        break;
      default:
        text = this.rt('Loose');
    }
    return ty.nullable ? `${text} | null` : text;
  }

  private interfaces(): string[] {
    const out: string[] = [];
    // printing a record can register the records nested inside it
    for (let i = 0; i < this.typeNames.decls.length; i++) {
      const { name, ty } = this.typeNames.decls[i];
      out.push(`export interface ${name} {`);
      for (const [key, field] of ty.fields) out.push(`  ${isIdent(key) ? key : quote(key)}: ${field.t === 'null' ? this.rt('Loose') : this.typeText(field, key, name)};`);
      out.push('}', '');
    }
    return out;
  }

  // ---- expressions -------------------------------------------------------------------------------

  private pad(extra = 0): string {
    return '  '.repeat(this.depth + extra);
  }

  private list(open: string, items: string[], close: string): string {
    const flat = `${open}${items.join(', ')}${close}`;
    if (flat.length + this.depth * 2 <= 110 || items.length < 2 || flat.includes('\n')) return flat;
    return `${open.trimEnd()}\n${items.map((item) => `${this.pad(1)}${item},`).join('\n')}\n${this.pad()}${close.trimStart()}`;
  }

  private expr(e: Expr, min = 0): string {
    const [text, prec] = this.print(e);
    return prec < min ? `(${text})` : text;
  }

  private args(args: Expr[], extra: string[] = []): string {
    const plain = args.filter((a) => a.k !== 'kwarg').map((a) => this.expr(a, 2));
    const named = args.filter((a): a is ExprOf<'kwarg'> => a.k === 'kwarg');
    if (named.length > 0) plain.push(`{ ${named.map((a) => `${a.name}: ${this.expr(a.value, 2)}`).join(', ')} }`);
    return this.list('(', [...plain, ...extra], ')');
  }

  private template(parts: Array<string | Expr>): string {
    const multiline = parts.some((p) => typeof p === 'string' && lineCount(p) >= 2);
    return `\`${parts.map((p) => (typeof p === 'string' ? templateText(p, multiline) : `\${${this.expr(p)}}`)).join('')}\``;
  }

  private text(value: string): string {
    return lineCount(value) >= 2 ? `\`${templateText(value, true)}\`` : quote(value);
  }

  private access(obj: Expr, key: string): string {
    let base = obj.k === 'num' ? `(${this.expr(obj)})` : this.expr(obj, 18);
    // legacy DOM code assumed the element exists; `!` keeps that assumption visible
    if (obj.k === 'call' && obj.callee.k === 'member' && DOM_LOOKUPS.has(obj.callee.prop) && obj.callee.obj.k === 'var' && obj.callee.obj.name === 'document') base += '!';
    return isIdent(key) ? `${base}.${key}` : `${base}[${quote(key)}]`;
  }

  private input(e: ExprOf<'input'>, raw: boolean): string {
    const list = e.source.endsWith('[]');
    const source = list ? e.source.slice(0, -2) : e.source;
    const bag = `${this.pageVar}.${source}`;
    if (raw || source === 'session' || source === 'server') return isIdent(e.field) ? `${bag}.${e.field}` : `${bag}[${quote(e.field)}]`;
    return `${this.rt(list ? 'fieldList' : 'field')}(${bag}, ${quote(e.field)})`;
  }

  private query(e: ExprOf<'query'>, driver: boolean): string {
    if (driver) {
      const sql = quote(e.sql.join('?'));
      return e.params.length ? `${sql}, [${e.params.map((p) => this.expr(p, 2)).join(', ')}]` : sql;
    }
    const body = e.sql.map((s, i) => templateText(s, false) + (i < e.params.length ? `\${${this.expr(e.params[i])}}` : '')).join('');
    return `${this.rt('sql')}\`${body}\``;
  }

  private funcExpr(e: ExprOf<'func'>): string {
    const names = e.params.map((p) => p.name);
    const plan = planDecls(names, e.body, this.source, this.decl.names);
    const isAsync = awaits(e.body) ? 'async ' : '';
    const params = e.params.map((p) => this.param(p, { t: 'unknown' }, ''));
    const self = usesThis(e.body);
    if (self) params.unshift(`this: ${this.rt('Loose')}`);
    const head = self ? `${isAsync}function (${params.join(', ')})` : `${isAsync}(${params.join(', ')}) =>`;
    const body = this.scoped(plan, null, false, () => this.body(e.body));
    return body.length ? `${head} {\n${body.join('\n')}\n${this.pad()}}` : `${head} {}`;
  }

  private call(e: ExprOf<'call'>): [string, number] {
    const { callee, args } = e;
    if (callee.k === 'var' && !this.isLocal(callee.name)) {
      switch (callee.name) {
        case INTERNAL.await:
          return [`await ${this.expr(args[0], 15)}`, 15];
        case INTERNAL.dbQuery:
          return [`${this.db('dbQuery')}${this.args(args)}`, 18];
        case INTERNAL.lastInsertId:
          return [`${this.db('lastInsertId')}()`, 18];
        case INTERNAL.affectedRows:
          return [`${this.db('affectedRows')}()`, 18];
        case INTERNAL.fetchRow:
          return [`${this.db('fetchRow')}${this.args(args)}`, 18];
        case INTERNAL.request:
          return [`${this.rt('requestJson')}${this.args(args)}`, 18];
        case INTERNAL.pageHeader:
          return [`${this.pageVar}.header${this.args(args)}`, 18];
        case INTERNAL.endSession:
          return [`${this.pageVar}.endSession()`, 18];
        case INTERNAL.run: {
          const argv = args[0]?.k === 'array' ? args[0].items : [];
          this.uses.flags.add('child_process');
          return [`execFileSync(${this.expr(argv[0], 2)}, [${argv.slice(1).map((a) => this.expr(a, 2)).join(', ')}])`, 18];
        }
        default:
          break;
      }
    }
    const extra = this.needsPage(e) ? [this.pageVar] : [];
    if (callee.k === 'member') {
      const viaModule = this.viaModule(callee.obj, callee.prop, e.line);
      if (viaModule) return [`${viaModule}${this.args(args, extra)}`, 18];
      const prop = this.source === 'py' ? (PY_METHODS[callee.prop] ?? callee.prop) : callee.prop;
      if (DRIVER_METHODS.has(prop) && args[0]?.k === 'query') {
        const rest = args.slice(1).map((a) => this.expr(a, 2));
        return [`${this.access(callee.obj, prop)}(${[this.query(args[0], true), ...rest].join(', ')})`, 18];
      }
      return [`${this.access(callee.obj, prop)}${this.args(args, extra)}`, 18];
    }
    return [`${this.expr(callee, 18)}${this.args(args, extra)}`, 18];
  }

  private builtin(e: ExprOf<'builtin'>): [string, number] {
    const a = e.args;
    const src = this.source;
    const all = () => a.map((x) => this.expr(x, 2)).join(', ');
    const helper = (name: string): [string, number] => [`${this.rt(name)}(${all()})`, 18];
    const method = (name: string, rest: Expr[] = []): [string, number] => [
      `${a[0].k === 'num' ? `(${this.expr(a[0])})` : this.expr(a[0], 18)}.${name}(${rest.map((x) => this.expr(x, 2)).join(', ')})`,
      18,
    ];
    const first = a[0] ? this.typeOf(a[0]).t : 'unknown';
    switch (e.name) {
      case 'len':
        return src === 'js' || first === 'arr' || first === 'str' ? [`${this.expr(a[0], 18)}.length`, 18] : helper('count');
      case 'round':
        return helper(src === 'py' ? 'pyRound' : 'roundHalfUp');
      case 'jsround':
        return [`Math.round(${all()})`, 18];
      case 'floor':
      case 'ceil':
      case 'abs':
      case 'pow':
      case 'sqrt':
        return [`Math.${e.name}(${all()})`, 18];
      case 'min':
      case 'max':
        return [`Math.${e.name}(${a.length === 1 ? `...${this.expr(a[0], 18)}` : all()})`, 18];
      case 'toInt':
        return src === 'js' ? [`parseInt(${this.expr(a[0], 2)}, 10)`, 18] : helper(src === 'php' ? 'phpInt' : 'pyInt');
      case 'toFloat':
        return src === 'js' ? [`parseFloat(${all()})`, 18] : helper(src === 'php' ? 'phpFloat' : 'pyFloat');
      case 'toStr':
        return src === 'js' ? [`String(${all()})`, 18] : helper(src === 'php' ? 'phpStr' : 'pyStr');
      case 'fixed':
        return src === 'js' ? method('toFixed', a.slice(1)) : helper(src === 'php' ? 'phpFixed' : 'formatFixed');
      case 'numfmt':
        return helper('formatNumber');
      case 'upper':
        return method('toUpperCase');
      case 'lower':
        return method('toLowerCase');
      case 'trim':
        return method('trim');
      case 'push':
        return method('push', a.slice(1));
      case 'has':
        return helper('hasKey');
      case 'isset':
        return [`${this.rt('isSet')}(${a[0].k === 'input' ? this.input(a[0], true) : this.expr(a[0], 2)})`, 18];
      case 'empty':
        return [`!${this.rt(src === 'py' ? 'pyTruthy' : 'phpTruthy')}(${all()})`, 15];
      case 'sum':
        return helper('sum');
      case 'inArray':
        return [`${this.expr(a[1], 18)}.includes(${this.expr(a[0], 2)})`, 18];
      case 'join':
        return [`${this.expr(a[1], 18)}.join(${this.expr(a[0], 2)})`, 18];
      case 'keys':
      case 'values':
        return [`Object.${e.name}(${all()})`, 18];
      case 'range':
        return helper('range');
      case 'eval':
      case 'safeNum':
        // Python 2 evaluated "7 / 2" as 3: the helper keeps that when asked to
        return src === 'py' ? [`${this.rt('safeArithmetic')}(${all()}, true)`, 18] : helper('safeArithmetic');
      case 'intdiv':
        return [`Math.floor(${this.expr(a[0], 13)} / ${this.expr(a[1], 14)})`, 18];
      case 'escapeHtml':
        return helper('escapeHtml');
      case 'isNumeric':
        // JavaScript isNaN() converts first, so NaN itself and unparseable text are the only failures
        return src === 'js' ? [`!Number.isNaN(Number(${all()}))`, 15] : helper('isNumeric');
      case 'strRepeat':
        return first === 'str' ? method('repeat', a.slice(1)) : [`String(${this.expr(a[0], 2)}).repeat(${this.expr(a[1], 2)})`, 18];
      case 'padLeft':
      case 'padRight':
        return [`String(${this.expr(a[0], 2)}).${e.name === 'padLeft' ? 'padStart' : 'padEnd'}(${a.slice(1).map((x) => this.expr(x, 2)).join(', ')})`, 18];
      case 'truthy':
        return src === 'js' ? [`Boolean(${all()})`, 18] : helper(src === 'php' ? 'phpTruthy' : 'pyTruthy');
    }
  }

  private membership(e: ExprOf<'binary'>): [string, number] {
    const right = this.typeOf(e.right).t;
    const negate = e.op === 'notin' ? '!' : '';
    const native = (): [string, number] =>
      negate ? [`!(${this.expr(e.left, 11)} in ${this.expr(e.right, 11)})`, 15] : [`${this.expr(e.left, 11)} in ${this.expr(e.right, 11)}`, 10];
    // JavaScript `in` asks about keys and indexes, never about the values of an array: it stays as written
    if (this.source === 'js') return native();
    if (e.right.k === 'array' || right === 'arr' || right === 'str') return [`${negate}${this.expr(e.right, 18)}.includes(${this.expr(e.left, 2)})`, negate ? 15 : 18];
    if (right === 'map' || right === 'rec') return native();
    return [`${negate}${this.rt('contains')}(${this.expr(e.right, 2)}, ${this.expr(e.left, 2)})`, negate ? 15 : 18];
  }

  private print(e: Expr): [string, number] {
    switch (e.k) {
      case 'num': {
        const text = !e.isInt && Number.isInteger(e.value) ? e.value.toFixed(1) : String(e.value);
        return [text, e.value < 0 ? 15 : 18];
      }
      case 'str':
        return [this.text(e.value), 18];
      case 'tpl':
        return [this.template(e.parts), 18];
      case 'bool':
        return [e.value ? 'true' : 'false', 18];
      case 'null':
        return ['null', 18];
      case 'var':
        return [this.ref(e.name, e.line), 18];
      case 'member': {
        const viaModule = this.viaModule(e.obj, e.prop, e.line);
        return [viaModule ?? this.access(e.obj, e.prop), 18];
      }
      case 'index':
        if (e.key.k === 'str' && isIdent(e.key.value)) return [this.access(e.obj, e.key.value), 18];
        return [`${this.expr(e.obj, 18)}[${this.expr(e.key)}]`, 18];
      case 'call':
        return this.call(e);
      case 'new':
        return [`new ${this.expr(e.callee, 18)}${this.args(e.args)}`, 18];
      case 'builtin':
        return this.builtin(e);
      case 'unary': {
        if (e.op === '!' && this.source === 'js' && e.arg.k === 'builtin' && e.arg.name === 'isNumeric') {
          return [`Number.isNaN(Number(${e.arg.args.map((x) => this.expr(x, 2)).join(', ')}))`, 18];
        }
        const op = e.op === 'typeof' ? 'typeof ' : e.op;
        const arg = this.expr(e.arg, 15);
        return [`${op}${(op === '-' || op === '+') && arg.startsWith(op) ? ' ' : ''}${arg}`, 15];
      }
      case 'binary': {
        if (e.op === 'in' || e.op === 'notin') return this.membership(e);
        if (e.op === '%' && this.source === 'py') return [`${this.rt('pyMod')}(${this.expr(e.left, 2)}, ${this.expr(e.right, 2)})`, 18];
        const [op, prec] = OPS[e.op];
        // `**` is right-associative and `??` cannot be mixed with `||` / `&&` without parentheses
        const left = this.expr(e.left, e.op === '**' ? prec + 1 : e.op === '??' ? 6 : prec);
        const right = this.expr(e.right, e.op === '**' ? prec : e.op === '??' ? 6 : prec + 1);
        return [`${left} ${op} ${right}`, prec];
      }
      case 'ternary':
        return [`${this.expr(e.cond, 3)} ? ${this.expr(e.then, 2)} : ${this.expr(e.otherwise, 2)}`, 2];
      case 'array':
        return [this.list('[', e.items.map((i) => this.expr(i, 2)), ']'), 18];
      case 'dict': {
        if (e.entries.length === 0) return ['{}', 18];
        const entries = e.entries.map((en) => {
          const key = en.key.k === 'str' ? (isIdent(en.key.value) ? en.key.value : quote(en.key.value)) : en.key.k === 'num' ? String(en.key.value) : `[${this.expr(en.key)}]`;
          return `${key}: ${this.expr(en.value, 2)}`;
        });
        return [this.list('{ ', entries, ' }'), 18];
      }
      case 'func':
        return [this.funcExpr(e), 2];
      case 'kwarg':
        return [`{ ${e.name}: ${this.expr(e.value, 2)} }`, 18];
      case 'assignx':
        return [`${this.target(e.target)} = ${this.expr(e.value, 2)}`, 1];
      case 'query':
        return [this.query(e, false), 18];
      case 'env':
        return [`${this.rt('requireEnv')}(${quote(e.name)})`, 18];
      case 'input':
        return [this.input(e, false), 18];
      case 'rawx':
        return [e.text, 18];
    }
  }

  private target(e: Expr): string {
    return e.k === 'input' ? this.input(e, true) : this.expr(e, 18);
  }

  // ---- statements --------------------------------------------------------------------------------

  private scoped<T>(plan: DeclPlan, typeScope: string | null, handler: boolean, run: () => T): T {
    const before = { decl: this.decl, inHandler: this.inHandler };
    this.decl = plan;
    this.inHandler = handler;
    this.depth++;
    try {
      return this.enter(plan.names, typeScope, run);
    } finally {
      this.depth--;
      this.decl = before.decl;
      this.inHandler = before.inHandler;
    }
  }

  private declared(name: string): string {
    const ty = this.varType(name);
    return ty.t === 'unknown' ? this.rt('Loose') : this.typeText(ty, name, name);
  }

  /** Statements of a function body, already indented, with hoisted declarations first. */
  private body(stmts: Stmt[]): string[] {
    const hoisted = this.decl.hoisted.map((name) => `${this.pad()}let ${this.convert(name)}: ${this.declared(name)};`);
    return [...hoisted, ...stmts.flatMap((s) => this.stmt(s))];
  }

  private block(stmts: Stmt[]): string[] {
    this.depth++;
    try {
      return stmts.flatMap((s) => this.stmt(s));
    } finally {
      this.depth--;
    }
  }

  private param(p: Param, ty: Ty, owner: string): string {
    const name = this.convert(p.name);
    const type = owner ? `: ${this.typeText(ty, p.name, owner)}` : '';
    return p.default ? `${name}${type} = ${this.expr(p.default, 2)}` : `${name}${type}`;
  }

  private func(s: StmtOf<'func'>, exported: boolean): string[] {
    const sig = this.plan.types.fns.get(s.name);
    const isAsync = this.plan.asyncFns.has(s.name) || awaits(s.body);
    const wantsPage = this.source === 'php' && this.plan.pageFns.has(s.name);
    const params = s.params.map((p, i) => this.param(p, sig?.params[i] ?? { t: 'unknown' }, s.name));
    if (wantsPage) params.push(`${this.pageVar}: ${this.rt('Page')}`);
    let ret = sig && sig.ret.t !== 'unknown' ? this.typeText(sig.ret, `${s.name}_result`, s.name) : '';
    if (ret && isAsync) ret = `Promise<${ret}>`;
    if (sig && [...sig.params, sig.ret].some((ty) => ty.t !== 'unknown' && ty.t !== 'any' && ty.t !== 'void')) this.unit.log.add('types', s.line);
    const names = [...s.params.map((p) => p.name), ...(wantsPage ? [this.pageVar] : [])];
    const plan = planDecls(names, s.body, this.source, this.decl.names);
    const head = `${this.pad()}${exported ? 'export ' : ''}${isAsync ? 'async ' : ''}function ${this.convert(s.name)}${this.list('(', params, ')')}${ret ? `: ${ret}` : ''} {`;
    const body = this.scoped(plan, this.fnScopeOf(s.name), false, () => this.body(s.body));
    return [head, ...body, `${this.pad()}}`];
  }

  private assign(s: StmtOf<'assign'>, exported: boolean): string {
    const kind = this.decl.kind.get(s);
    const value = this.expr(s.value, 2);
    if (s.target.k === 'var' && kind) {
      const name = s.target.name;
      const bare = (v: Expr) => v.k === 'null' || (v.k === 'array' && v.items.length === 0) || (v.k === 'dict' && v.entries.length === 0);
      const empty = bare(s.value);
      let type = '';
      if (empty) {
        const ty = this.varType(name);
        type = ty.t !== 'unknown' && ty.t !== 'null' ? `: ${this.typeText(ty, name, name)}`
          : s.value.k === 'array' ? `: ${this.rt('Loose')}[]`
          : s.value.k === 'dict' ? `: Record<string, ${this.rt('Loose')}>`
          : `: ${this.rt('Loose')}`;
      } else if (s.value.k === 'dict' && this.lookups.has(name)) {
        const kinds = new Set(s.value.entries.map((en) => en.value.k));
        const only = kinds.size === 1 ? [...kinds][0] : '';
        type = `: Record<string, ${only === 'num' ? 'number' : only === 'str' ? 'string' : only === 'bool' ? 'boolean' : this.rt('Loose')}>`;
      } else if (s.value.k === 'dict' && s.value.entries.some((en) => bare(en.value))) {
        // an empty list or a null inside a literal would otherwise be typed as `never[]` / `null`
        const ty = this.varType(name);
        type = ty.t === 'rec' ? `: ${this.typeText(ty, name, name)}` : `: Record<string, ${this.rt('Loose')}>`;
      }
      return `${exported ? 'export ' : ''}${kind} ${this.convert(name)}${type} = ${value};`;
    }
    return `${this.target(s.target)} ${s.op === '.=' ? '+=' : s.op} ${value};`;
  }

  private inline(s: Stmt): string {
    if (s.k === 'assign') return this.assign(s, false).replace(/;$/, '');
    if (s.k === 'expr') return this.expr(s.expr);
    return '';
  }

  private foreach(s: StmtOf<'foreach'>): string[] {
    const kind = this.decl.loops.get(s);
    const prefix = kind ? `${kind} ` : '';
    const ty = this.typeOf(s.iter).t;
    const value = this.convert(s.value);
    let head: string;
    if (s.key) {
      const pair = `[${this.convert(s.key)}, ${value}]`;
      const iter = ty === 'arr' ? `${this.expr(s.iter, 18)}.entries()` : ty === 'map' || ty === 'rec' ? `Object.entries(${this.expr(s.iter)})` : `${this.rt('entriesOf')}(${this.expr(s.iter)})`;
      head = `for (${prefix}${pair} of ${iter})`;
    } else {
      const keyed = ty === 'map' || ty === 'rec';
      const iter = keyed ? `Object.${this.source === 'py' ? 'keys' : 'values'}(${this.expr(s.iter)})` : ty === 'arr' || ty === 'str' || this.source === 'py' ? this.expr(s.iter, 2) : `${this.rt('valuesOf')}(${this.expr(s.iter)})`;
      head = `for (${prefix}${value} of ${iter})`;
    }
    return [`${this.pad()}${head} {`, ...this.block(s.body), `${this.pad()}}`];
  }

  private thrown(value: Expr): string {
    if (value.k === 'new' || value.k === 'var') return this.expr(value);
    if (value.k === 'call' && value.callee.k === 'var' && /(Error|Exception)$/.test(value.callee.name) && !this.plan.exports.has(value.callee.name)) {
      return `new Error${this.args(value.args)}`;
    }
    const text = this.typeOf(value).t === 'str' || value.k === 'str' || value.k === 'tpl';
    return `new Error(${text ? this.expr(value, 2) : `String(${this.expr(value, 2)})`})`;
  }

  private logLevel(values: Expr[]): string {
    const first = values[0];
    const head = !first ? '' : first.k === 'str' ? first.value : first.k === 'tpl' && typeof first.parts[0] === 'string' ? first.parts[0] : '';
    return /^\s*\[?(error|fatal|fail)/i.test(head) ? 'error' : /^\s*\[?warn/i.test(head) ? 'warn' : 'info';
  }

  private stmt(s: Stmt, exported = false): string[] {
    const pad = this.pad();
    const one = (text: string) => [`${pad}${text}`];
    switch (s.k) {
      case 'assign':
        return one(this.assign(s, exported));
      case 'if': {
        const out: string[] = [];
        s.branches.forEach((b, i) => {
          out.push(`${pad}${i === 0 ? '' : '} else '}if (${this.expr(b.cond)}) {`, ...this.block(b.body));
        });
        if (s.orelse) out.push(`${pad}} else {`, ...this.block(s.orelse));
        out.push(`${pad}}`);
        return out;
      }
      case 'foreach':
        return this.foreach(s);
      case 'for': {
        const head = `for (${s.init.map((x) => this.inline(x)).join(', ')}; ${s.cond ? this.expr(s.cond) : ''}; ${s.update.map((x) => this.inline(x)).join(', ')})`;
        return [`${pad}${head} {`, ...this.block(s.body), `${pad}}`];
      }
      case 'while':
        return [`${pad}while (${this.expr(s.cond)}) {`, ...this.block(s.body), `${pad}}`];
      case 'return':
        if (this.inHandler) return one(`return ${this.pageVar}.render();`);
        return one(s.value ? `return ${this.expr(s.value)};` : 'return;');
      case 'expr': {
        const text = this.expr(s.expr);
        return one(/^(\{|function\b|async function\b)/.test(text) ? `(${text});` : `${text};`);
      }
      case 'echo':
        if (s.via === 'echo') return one(`${this.pageVar}.write(${s.values.map((v) => this.expr(v, 2)).join(', ')});`);
        return one(`console.${this.logLevel(s.values)}(${s.values.map((v) => this.expr(v, 2)).join(', ')});`);
      case 'html':
        return s.text.trim() === '' ? [] : one(`${this.pageVar}.write(${this.text(s.text)});`);
      case 'func':
        return this.func(s, exported);
      case 'global':
      case 'include':
      case 'import':
        return [];
      case 'break':
        return one('break;');
      case 'continue':
        return one('continue;');
      case 'throw':
        return one(`throw ${this.thrown(s.value)};`);
      case 'try': {
        const out = [`${pad}try {`, ...this.block(s.body)];
        const [handler, ...others] = s.handlers;
        if (handler) {
          out.push(`${pad}} catch${handler.name ? ` (${this.convert(handler.name)}: ${this.rt('Loose')})` : ''} {`, ...this.block(handler.body));
          for (const other of others) {
            this.unit.log.unresolved('manual', other.line, `A second error handler${other.type ? ` (${other.type})` : ''} was merged away; check which errors should reach it.`);
          }
        }
        if (s.finalizer) out.push(`${pad}} finally {`, ...this.block(s.finalizer));
        out.push(`${pad}}`);
        return out;
      }
      case 'with': {
        if (!s.name) return [`${pad}${this.expr(s.expr)};`, ...s.body.flatMap((x) => this.stmt(x))];
        const name = this.convert(s.name);
        return [
          `${pad}${this.decl.kind.get(s) ?? 'const'} ${name} = ${this.expr(s.expr, 2)};`,
          `${pad}try {`,
          ...this.block(s.body),
          `${pad}} finally {`,
          `${pad}  ${name}.close();`,
          `${pad}}`,
        ];
      }
      case 'comment':
        return s.text.split('\n').map((line) => `${pad}// ${line}`.trimEnd());
      case 'raw':
        this.unit.log.unresolved('unparsed', s.line, `This statement could not be parsed (${s.reason}) and was left as a comment.`);
        return [`${pad}// TODO(migration): not converted automatically`, ...s.text.split('\n').map((line) => `${pad}// ${line}`.trimEnd())];
    }
  }

  // ---- file --------------------------------------------------------------------------------------

  private topLevel(stmts: Stmt[]): string[] {
    const out: string[] = [];
    for (const s of stmts) {
      const lines = this.stmt(s, s.k === 'func' || (s.k === 'assign' && this.decl.kind.has(s)));
      if (lines.length === 0) continue;
      if (s.k === 'func' && out.length > 0 && out[out.length - 1] !== '') out.push('');
      out.push(...lines);
      if (s.k === 'func') out.push('');
    }
    return out;
  }

  private imports(): string[] {
    const out: string[] = [];
    const named = (names: string[], from: string) => `import { ${names.join(', ')} } from '${from}';`;
    if (this.uses.flags.has('child_process')) out.push(named(['execFileSync'], 'node:child_process'));
    if (this.uses.flags.has('jquery')) out.push(`import $ from 'jquery';`);
    for (const [path, names] of [...this.uses.modules].sort((a, b) => a[0].localeCompare(b[0]))) {
      out.push(named([...names].sort(), `./${this.plan.modules.get(path)?.name}`));
    }
    if (this.uses.db.size) {
      const names = [...this.uses.db].sort((a, b) => a[0].localeCompare(b[0])).map(([name, alias]) => (alias === name ? name : `${name} as ${alias}`));
      out.push(named(names, `./${SUPPORT_DIR}/db`));
    }
    if (this.uses.legacy.size) out.push(named([...this.uses.legacy].sort(), `./${SUPPORT_DIR}/legacy`));
    if (this.uses.runtime.size) {
      const names = [...this.uses.runtime].sort((a, b) => a[0].localeCompare(b[0])).map(([name, alias]) => `${TYPE_ONLY.has(name) ? 'type ' : ''}${name}${alias === name ? '' : ` as ${alias}`}`);
      out.push(named(names, `./${SUPPORT_DIR}/runtime`));
    }
    return out;
  }

  emit(): EmittedFile {
    const { decls, script } = this.isPage ? splitPage(this.unit.body) : { decls: this.unit.body, script: [] };
    this.decl = planDecls([], decls, this.source);
    this.depth = 0;
    const lines = this.enter(new Set<string>(), null, () => {
      const out = this.decl.hoisted.map((name) => `export let ${this.convert(name)}: ${this.declared(name)};`);
      out.push(...this.topLevel(decls));
      if (!this.isPage) return out;
      const plan = planDecls([this.pageVar], script, this.source, this.decl.names);
      const body = this.scoped(plan, null, true, () => this.body(script));
      const last = script[script.length - 1];
      if (!last || (last.k !== 'return' && last.k !== 'throw')) body.push(`  return ${this.pageVar}.render();`);
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      out.push(`export async function handle${toPascal(baseName(this.unit.path))}(${this.pageVar}: ${this.rt('Page')}): Promise<string> {`, ...body, '}');
      return out;
    });
    const interfaces = this.interfaces();
    const imports = this.imports();
    const header = `// Migrated from ${this.unit.path} by LogicLift (${this.plan.env.target.label}).`;
    const parts = [header, ...(imports.length ? ['', ...imports] : []), '', ...interfaces, ...lines];
    const code = parts.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
    return { code, legacy: [...this.uses.legacy].sort(), db: this.uses.db.size > 0, flags: [...this.uses.flags] };
  }
}

export function emitTypeScript(plan: EmitPlan, unit: Unit): EmittedFile {
  return new TsEmitter(plan, unit).emit();
}
