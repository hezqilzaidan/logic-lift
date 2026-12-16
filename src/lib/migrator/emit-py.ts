import { walk, type Expr, type ExprOf, type Stmt, type StmtOf } from '@/lib/lang';
import { freeNames, ownNames } from './decls';
import type { Ty } from './infer';
import type { Unit } from './passes';
import { Emitter, SUPPORT_DIR, TypeNames, splitPage, type EmitPlan, type EmittedFile } from './plan';
import { INTERNAL, baseName, singular, toSnake } from './util';

const RESERVED = new Set([
  'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del', 'elif', 'else', 'except', 'finally', 'for', 'from',
  'global', 'if', 'import', 'in', 'is', 'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield',
  'None', 'True', 'False',
  // names the generated code itself relies on
  'len', 'str', 'int', 'float', 'bool', 'list', 'dict', 'set', 'sum', 'min', 'max', 'abs', 'round', 'range', 'pow', 'type', 'format',
  'print', 'input', 'id', 'object', 'map', 'filter', 'all', 'any', 'next', 'open', 'math', 'os', 'logging', 'logger', 'subprocess',
  'enumerate', 'isinstance', 'Any', 'Optional',
]);

const PLATFORM = new Set([
  'len', 'str', 'int', 'float', 'bool', 'list', 'dict', 'set', 'tuple', 'range', 'enumerate', 'sorted', 'reversed', 'sum', 'min', 'max',
  'abs', 'round', 'print', 'open', 'isinstance', 'zip', 'map', 'filter', 'any', 'all', 'repr', 'type', 'hasattr', 'getattr', 'setattr',
  'Exception', 'ValueError', 'KeyError', 'TypeError', 'RuntimeError', 'IOError', 'OSError', 'IndexError', 'ZeroDivisionError',
  'ArithmeticError', 'AttributeError', 'NotImplementedError', 'StopIteration', '__name__', '__file__', 'object', 'super',
]);

const DRIVER_METHODS = new Set(['execute', 'query', 'executemany']);
const JS_METHODS: Record<string, string> = { startsWith: 'startswith', endsWith: 'endswith', toString: '__str__' };
const TEXT_BUILTINS = new Set(['toStr', 'fixed', 'numfmt', 'upper', 'lower', 'trim', 'escapeHtml', 'join', 'strRepeat', 'padLeft', 'padRight']);

/** Standard-library modules legacy scripts commonly import; anything else is treated as a third-party package. */
const STDLIB = new Set([
  'argparse', 'base64', 'collections', 'copy', 'csv', 'datetime', 'decimal', 'email', 'functools', 'glob', 'gzip', 'hashlib', 'io',
  'itertools', 'json', 'logging', 'math', 'operator', 'os', 'pathlib', 'pickle', 'random', 're', 'shutil', 'smtplib', 'socket',
  'sqlite3', 'string', 'subprocess', 'sys', 'tempfile', 'time', 'traceback', 'typing', 'urllib', 'uuid', 'zipfile',
]);

/** isort order: plain `import x` lines first, then `from x import y`, each alphabetical. */
function sortImports(lines: string[]): string[] {
  const moduleOf = (line: string) => line.split(' ')[1].toLowerCase();
  const sorted = (group: string[]) => [...new Set(group)].sort((a, b) => moduleOf(a).localeCompare(moduleOf(b)));
  return [...sorted(lines.filter((l) => l.startsWith('import '))), ...sorted(lines.filter((l) => l.startsWith('from ')))];
}

const OPS: Record<string, [string, number]> = {
  or: ['or', 3], and: ['and', 4],
  '==': ['==', 6], '!=': ['!=', 6], '===': ['==', 6], '!==': ['!=', 6], '<': ['<', 6], '<=': ['<=', 6], '>': ['>', 6], '>=': ['>=', 6],
  in: ['in', 6], notin: ['not in', 6],
  '|': ['|', 7], '^': ['^', 8], '&': ['&', 9], '<<': ['<<', 10], '>>': ['>>', 10],
  '+': ['+', 11], '-': ['-', 11], concat: ['+', 11], '*': ['*', 12], '/': ['/', 12], '%': ['%', 12], '**': ['**', 14],
};

function quote(text: string, q = '"'): string {
  const body = text.replace(/\\/g, '\\\\').split(q).join(`\\${q}`).replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
  return `${q}${body}${q}`;
}

const lineCount = (text: string) => text.split('\n').length - 1;

function rootName(e: Expr): string | null {
  let node = e;
  while (node.k === 'index' || node.k === 'member') node = node.obj;
  return node.k === 'var' ? node.name : null;
}

/**
 * A parameter can be validated into a model only when the function reads fields from it and does
 * nothing else: validation makes a copy, so writes or passing the value on would change behaviour.
 */
function readOnlyParams(fn: StmtOf<'func'>): Set<string> {
  const aliases = new Set(fn.params.map((p) => p.name));
  const from = new Map<string, string>();
  walk(fn.body, {
    stmt: (s) => {
      if (s.k === 'foreach' && s.iter.k === 'var' && aliases.has(s.iter.name)) {
        aliases.add(s.value);
        from.set(s.value, s.iter.name);
      }
    },
  });
  const broken = new Set<string>();
  const allowed = new WeakSet<Expr>();
  const reject = (name: string | null) => {
    for (let n = name; n; n = from.get(n) ?? null) broken.add(n);
  };
  walk(fn.body, {
    stmt: (s) => {
      if (s.k === 'assign') {
        const root = rootName(s.target);
        if (root && aliases.has(root)) reject(root);
      } else if (s.k === 'foreach' && s.iter.k === 'var') allowed.add(s.iter);
    },
    expr: (e) => {
      if ((e.k === 'index' || e.k === 'member') && e.obj.k === 'var') allowed.add(e.obj);
      else if (e.k === 'builtin' && (e.name === 'len' || e.name === 'has' || e.name === 'isset') && e.args[0]?.k === 'var') allowed.add(e.args[0]);
      else if (e.k === 'builtin' && e.name === 'push') reject(rootName(e.args[0]));
      // calling a method means the value is a live object (connection, cursor), not plain data
      else if (e.k === 'call' && e.callee.k === 'member') reject(rootName(e.callee.obj));
      else if (e.k === 'var' && aliases.has(e.name) && !allowed.has(e)) reject(e.name);
    },
  });
  return new Set(fn.params.map((p) => p.name).filter((n) => !broken.has(n)));
}

class PyEmitter extends Emitter {
  protected readonly platform: Set<string>;
  private readonly typeNames: TypeNames;
  private readonly external: string[] = [];
  private depth = 0;
  private pre: string[] = [];
  private inF = 0;
  private callbacks = 0;
  private inHandler = false;

  constructor(plan: EmitPlan, unit: Unit) {
    super(plan, unit);
    this.platform = new Set(PLATFORM);
    this.init();
    this.typeNames = new TypeNames([...this.boundConverted, 'Page', 'Record', 'Query', 'Number']);
    if (unit.dialect === 'py') this.keepExternalImports();
  }

  convert(name: string): string {
    const text = toSnake(name).replace(/\$/g, 'jq');
    return RESERVED.has(text) ? `${text}_` : text;
  }

  private keepExternalImports(): void {
    const project = new Set(this.plan.env.units.map((u) => baseName(u.path)));
    for (const s of this.unit.body) {
      if (s.k !== 'import' || project.has(s.module.split('.')[0])) continue;
      this.external.push(s.names.length ? `from ${s.module} import ${s.names.join(', ')}` : `import ${s.module}`);
      this.platform.add(s.module.split('.')[0]);
      s.names.forEach((n) => this.platform.add(n));
    }
  }

  // ---- types -------------------------------------------------------------------------------------

  private typeText(ty: Ty, hint: string, owner: string, models: boolean): string {
    let text: string;
    switch (ty.t) {
      case 'num':
        text = this.rt('Number');
        break;
      case 'str':
        text = 'str';
        break;
      case 'bool':
        text = 'bool';
        break;
      case 'null':
      case 'void':
        return 'None';
      case 'query':
        text = this.rt('Query');
        break;
      case 'arr':
        text = `list[${this.typeText(ty.of, singular(hint), owner, models)}]`;
        break;
      case 'map':
        text = `dict[str, ${this.typeText(ty.of, singular(hint), owner, false)}]`;
        break;
      case 'rec':
        if (models) text = this.typeNames.nameFor(ty, hint, owner);
        else {
          this.uses.flags.add('Any');
          text = 'dict[str, Any]';
        }
        break;
      default:
        this.uses.flags.add('Any');
        return 'Any';
    }
    if (!ty.nullable) return text;
    this.uses.flags.add('Optional');
    return `Optional[${text}]`;
  }

  private models(): string[] {
    const out: string[] = [];
    for (const { name, ty } of this.typeNames.decls) {
      out.push(`class ${name}(${this.rt('Record')}):`);
      for (const [key, field] of ty.fields) {
        if (!/^[A-Za-z_]\w*$/.test(key) || RESERVED.has(key)) continue;
        const primitive = field.t === 'num' || field.t === 'str' || field.t === 'bool';
        if (!primitive) this.uses.flags.add('Any');
        out.push(`    ${key}: ${primitive ? this.typeText(field, key, name, false) : 'Any = None'}`);
      }
      out.push('', '');
    }
    return out;
  }

  // ---- expressions -------------------------------------------------------------------------------

  private pad(extra = 0): string {
    return '    '.repeat(this.depth + extra);
  }

  private list(open: string, items: string[], close: string): string {
    const flat = `${open}${items.join(', ')}${close}`;
    if (flat.length + this.depth * 4 <= 110 || items.length < 2 || flat.includes('\n') || this.inF > 0) return flat;
    return `${open}\n${items.map((item) => `${this.pad(1)}${item},`).join('\n')}\n${this.pad()}${close}`;
  }

  private expr(e: Expr, min = 0): string {
    const [text, prec] = this.print(e);
    return prec < min ? `(${text})` : text;
  }

  private args(args: Expr[], lead: string[] = []): string {
    return this.list('(', [...lead, ...args.map((a) => this.expr(a, 2))], ')');
  }

  private text(value: string): string {
    if (this.inF > 0) return quote(value, "'");
    if (lineCount(value) >= 2) return `"""${value.replace(/\\/g, '\\\\').replace(/"""/g, '\\"\\"\\"').replace(/"$/, '\\"')}"""`;
    return quote(value);
  }

  private isText(e: Expr): boolean {
    return e.k === 'str' || e.k === 'tpl' || e.k === 'env' || (e.k === 'builtin' && TEXT_BUILTINS.has(e.name)) || this.typeOf(e).t === 'str';
  }

  private template(parts: Array<string | Expr>): string {
    const nested = this.inF > 0;
    const multiline = parts.some((p) => typeof p === 'string' && lineCount(p) >= 2);
    const literal = (text: string) => {
      const body = text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\{/g, '{{').replace(/\}/g, '}}').replace(/\r/g, '').replace(/\t/g, '\\t');
      return multiline ? body : body.replace(/\n/g, '\\n');
    };
    let plain = !nested;
    const pieces: string[] = [];
    this.inF++;
    try {
      for (const p of parts) {
        if (typeof p === 'string') {
          pieces.push(literal(p));
          continue;
        }
        let value = p;
        let spec = '';
        if (this.source === 'py' && value.k === 'builtin' && value.name === 'toStr' && value.args.length === 1) value = value.args[0];
        if (this.source === 'py' && value.k === 'builtin' && value.name === 'fixed' && value.args[1]?.k === 'num') {
          spec = `:.${value.args[1].value}f`;
          value = value.args[0];
        }
        let inner = this.expr(value);
        if (/["\\\n]/.test(inner)) plain = false;
        if (spec && /[:!{]/.test(inner)) inner = `(${inner})`;
        pieces.push(`{${inner.startsWith('{') ? ` ${inner}` : inner}${spec}}`);
      }
    } finally {
      this.inF--;
    }
    if (plain) return multiline ? `f"""${pieces.join('')}"""` : `f"${pieces.join('')}"`;
    // an expression that needs quotes or backslashes cannot sit inside an f-string on every Python 3
    const saved = this.inF;
    this.inF = 0;
    try {
      const chain = parts.map((p) => (typeof p === 'string' ? quote(p) : this.isText(p) ? this.expr(p, 12) : `str(${this.expr(p)})`));
      return nested ? `(${chain.join(' + ')})` : chain.join(' + ');
    } finally {
      this.inF = saved;
    }
  }

  private subscript(obj: Expr, key: string): string {
    return `${this.expr(obj, 18)}[${key}]`;
  }

  private input(e: ExprOf<'input'>, mode: 'read' | 'raw' | 'isset'): string {
    const list = e.source.endsWith('[]');
    const source = list ? e.source.slice(0, -2) : e.source;
    const bag = `${this.pageVar}.${source}`;
    if (mode === 'isset') return `${bag}.get(${this.text(e.field)}) is not None`;
    if (mode === 'raw') return `${bag}[${this.text(e.field)}]`;
    if (source === 'session' || source === 'server') return `${bag}.get(${this.text(e.field)})`;
    return `${this.rt(list ? 'field_list' : 'field')}(${bag}, ${this.text(e.field)})`;
  }

  private query(e: ExprOf<'query'>, driver: boolean): string {
    const sql = quote(e.sql.map((s) => (e.params.length ? s.replace(/%/g, '%%') : s)).join('%s'));
    if (e.params.length === 0) return driver ? sql : `${this.rt('Query')}(${sql})`;
    const params = `(${e.params.map((p) => this.expr(p, 2)).join(', ')}${e.params.length === 1 ? ',' : ''})`;
    return driver ? `${sql}, ${params}` : `${this.rt('Query')}(${sql}, ${params})`;
  }

  /** Python has no multi-statement lambdas: a callback becomes a named local function. */
  private funcExpr(e: ExprOf<'func'>): string {
    const name = `_callback_${++this.callbacks}`;
    const saved = { pre: this.pre, inF: this.inF };
    this.pre = [];
    this.inF = 0;
    const lines = this.def(name, e.params.map((p) => this.convert(p.name)), e, null);
    this.pre = [...saved.pre, ...lines];
    this.inF = saved.inF;
    return name;
  }

  private method(e: ExprOf<'call'>, callee: ExprOf<'member'>): [string, number] | null {
    if (this.source !== 'js') return null;
    const a = e.args;
    const obj = () => this.expr(callee.obj, 18);
    const arg = (i: number, min = 0) => this.expr(a[i], min);
    switch (callee.prop) {
      case 'indexOf':
        return a.length === 1 ? [`${this.rt('index_of')}(${this.expr(callee.obj, 2)}, ${arg(0, 2)})`, 18] : null;
      case 'substring':
      case 'slice':
        return a.length >= 1 && a.length <= 2 ? [`${obj()}[${arg(0)}:${a[1] ? arg(1) : ''}]`, 18] : null;
      case 'substr':
        return a.length === 2 ? [`${obj()}[${arg(0)}:${arg(0, 11)} + ${arg(1, 12)}]`, 18] : a.length === 1 ? [`${obj()}[${arg(0)}:]`, 18] : null;
      case 'charAt':
        return a.length === 1 ? [`${obj()}[${arg(0)}]`, 18] : null;
      case 'includes':
        return a.length === 1 ? [`${arg(0, 7)} in ${this.expr(callee.obj, 7)}`, 6] : null;
      case 'replace':
        return a.length === 2 ? [`${obj()}.replace(${arg(0, 2)}, ${arg(1, 2)}, 1)`, 18] : null;
      case 'concat':
        return a.length === 1 ? [`${this.expr(callee.obj, 11)} + ${arg(0, 12)}`, 11] : null;
      case 'splice':
        return a.length === 2 && a[1].k === 'num' && a[1].value === 1 ? [`${obj()}.pop(${arg(0)})`, 18] : null;
      default:
        return null;
    }
  }

  private call(e: ExprOf<'call'>): [string, number] {
    const { callee, args } = e;
    if (callee.k === 'var' && !this.isLocal(callee.name)) {
      switch (callee.name) {
        case INTERNAL.await:
          return this.print(args[0]);
        case INTERNAL.dbQuery:
          return [`${this.db('db_query')}${this.args(args)}`, 18];
        case INTERNAL.lastInsertId:
          return [`${this.db('last_insert_id')}()`, 18];
        case INTERNAL.affectedRows:
          return [`${this.db('affected_rows')}()`, 18];
        case INTERNAL.fetchRow:
          return [`${this.db('fetch_row')}${this.args(args)}`, 18];
        case INTERNAL.request:
          return [`${this.rt('request_json')}${this.args(args)}`, 18];
        case INTERNAL.pageHeader:
          return [`${this.pageVar}.header${this.args(args)}`, 18];
        case INTERNAL.endSession:
          return [`${this.pageVar}.end_session()`, 18];
        case INTERNAL.run:
          this.uses.flags.add('subprocess');
          return [`subprocess.run(${this.expr(args[0], 2)}, check=True)`, 18];
        default:
          break;
      }
    }
    const lead = this.needsPage(e) ? [this.pageVar] : [];
    if (callee.k === 'member') {
      const mapped = this.method(e, callee);
      if (mapped) return mapped;
      const viaModule = this.viaModule(callee.obj, callee.prop, e.line);
      if (viaModule) return [`${viaModule}${this.args(args, lead)}`, 18];
      const prop = this.source === 'js' ? (JS_METHODS[callee.prop] ?? callee.prop) : callee.prop;
      const target = `${this.expr(callee.obj, 18)}.${prop}`;
      if (DRIVER_METHODS.has(prop) && args[0]?.k === 'query') {
        return [`${target}(${[this.query(args[0], true), ...args.slice(1).map((a) => this.expr(a, 2))].join(', ')})`, 18];
      }
      return [`${target}${this.args(args, lead)}`, 18];
    }
    return [`${this.expr(callee, 18)}${this.args(args, lead)}`, 18];
  }

  private builtin(e: ExprOf<'builtin'>): [string, number] {
    const a = e.args;
    const src = this.source;
    const all = () => a.map((x) => this.expr(x, 2)).join(', ');
    const fn = (name: string): [string, number] => [`${name}(${all()})`, 18];
    const helper = (name: string): [string, number] => fn(this.rt(name));
    const bySource = (php: string, js: string, native: string) => (src === 'php' ? helper(php) : src === 'js' ? helper(js) : fn(native));
    const method = (name: string, rest: Expr[] = []): [string, number] => [`${this.expr(a[0], 18)}.${name}(${rest.map((x) => this.expr(x, 2)).join(', ')})`, 18];
    const math = (name: string): [string, number] => {
      this.uses.flags.add('math');
      return fn(`math.${name}`);
    };
    switch (e.name) {
      case 'len':
      case 'abs':
      case 'pow':
      case 'min':
      case 'max':
      case 'sum':
      case 'range':
        return fn(e.name);
      case 'round':
        return helper(src === 'py' ? 'py2_round' : 'round_half_up');
      case 'jsround':
        return helper('js_round');
      case 'floor':
      case 'ceil':
      case 'sqrt':
        return math(e.name);
      case 'toInt':
        if (src === 'py' && a[0]?.k === 'builtin' && a[0].name === 'len') return this.print(a[0]);
        return bySource('php_int', 'js_parse_int', 'int');
      case 'toFloat':
        return bySource('php_float', 'js_parse_float', 'float');
      case 'toStr':
        return bySource('php_str', 'js_str', 'str');
      case 'fixed':
        if (src === 'py' && a[1]?.k === 'num') return [`format(${this.expr(a[0], 2)}, ${this.text(`.${a[1].value}f`)})`, 18];
        return helper(src === 'php' ? 'php_fixed' : src === 'js' ? 'js_fixed' : 'format_fixed');
      case 'numfmt':
        return helper('format_number');
      case 'upper':
        return method('upper');
      case 'lower':
        return method('lower');
      case 'trim':
        return method('strip');
      case 'push':
        return method('append', a.slice(1));
      case 'has':
        return [`${this.expr(a[1], 7)} in ${this.expr(a[0], 7)}`, 6];
      case 'isset': {
        const x = a[0];
        if (x.k === 'input') return [this.input(x, 'isset'), 6];
        if (x.k === 'index') return [`${this.rt('is_set')}(${this.expr(x.obj, 2)}, ${this.expr(x.key, 2)})`, 18];
        return [`${this.expr(x, 7)} is not None`, 6];
      }
      case 'empty':
        return [`not ${src === 'py' ? `bool(${all()})` : `${this.rt('php_truthy')}(${all()})`}`, 5];
      case 'inArray':
        return [`${this.expr(a[0], 7)} in ${this.expr(a[1], 7)}`, 6];
      case 'join':
        return src === 'py' ? [`${this.expr(a[0], 18)}.join(${this.expr(a[1], 2)})`, 18] : helper('join');
      case 'keys':
      case 'values':
        return [`list(${this.expr(a[0], 18)}.${e.name}())`, 18];
      case 'eval':
      case 'safeNum':
        // Python 2 evaluated "7 / 2" as 3: the helper keeps that when asked to
        return src === 'py' ? [`${this.rt('safe_arithmetic')}(${all()}, python2=True)`, 18] : helper('safe_arithmetic');
      case 'intdiv':
        return [`${this.expr(a[0], 12)} // ${this.expr(a[1], 13)}`, 12];
      case 'escapeHtml':
        return helper('escape_html');
      case 'isNumeric':
        // JavaScript isNaN() converts first, so NaN itself and unparseable text are the only failures
        return src === 'js' ? [`not ${this.rt('js_is_nan')}(${all()})`, 5] : helper('is_numeric');
      case 'strRepeat':
        return [`${this.expr(a[0], 12)} * ${this.expr(a[1], 13)}`, 12];
      case 'padLeft':
      case 'padRight':
        return [`str(${this.expr(a[0], 2)}).${e.name === 'padLeft' ? 'rjust' : 'ljust'}(${a.slice(1).map((x) => this.expr(x, 2)).join(', ')})`, 18];
      case 'truthy':
        return bySource('php_truthy', 'js_truthy', 'bool');
    }
  }

  private print(e: Expr): [string, number] {
    switch (e.k) {
      case 'num': {
        const text = !e.isInt && Number.isInteger(e.value) ? e.value.toFixed(1) : String(e.value);
        return [text, e.value < 0 ? 13 : 18];
      }
      case 'str':
        return [this.text(e.value), 18];
      case 'tpl': {
        const text = this.template(e.parts);
        return [text, /^f?"/.test(text) ? 18 : 11];
      }
      case 'bool':
        return [e.value ? 'True' : 'False', 18];
      case 'null':
        return ['None', 18];
      case 'var':
        return [this.ref(e.name, e.line), 18];
      case 'member': {
        const viaModule = this.viaModule(e.obj, e.prop, e.line);
        if (viaModule) return [viaModule, 18];
        if (this.source === 'js') return [this.subscript(e.obj, this.text(e.prop)), 18];
        return [`${this.expr(e.obj, 18)}.${e.prop}`, 18];
      }
      case 'index':
        return [this.subscript(e.obj, this.expr(e.key)), 18];
      case 'call':
        return this.call(e);
      case 'new': {
        const error = e.callee.k === 'var' && e.callee.name === 'Error';
        return [`${error ? 'RuntimeError' : this.expr(e.callee, 18)}${this.args(e.args)}`, 18];
      }
      case 'builtin':
        return this.builtin(e);
      case 'unary':
        if (e.op === '!') {
          const x = e.arg;
          if (x.k === 'builtin' && x.name === 'has') return [`${this.expr(x.args[1], 7)} not in ${this.expr(x.args[0], 7)}`, 6];
          if (x.k === 'builtin' && x.name === 'inArray') return [`${this.expr(x.args[0], 7)} not in ${this.expr(x.args[1], 7)}`, 6];
          if (x.k === 'builtin' && x.name === 'isNumeric' && this.source === 'js') {
            return [`${this.rt('js_is_nan')}(${x.args.map((y) => this.expr(y, 2)).join(', ')})`, 18];
          }
          const [inner, prec] = this.print(e.arg);
          if (prec === 6 && inner.endsWith(' is not None')) return [`${inner.slice(0, -' is not None'.length)} is None`, 6];
          return [`not ${this.expr(e.arg, 5)}`, 5];
        }
        if (e.op === 'typeof') return [`type(${this.expr(e.arg)}).__name__`, 18];
        return [`${e.op}${this.expr(e.arg, 13)}`, 13];
      case 'binary': {
        const isNull = e.left.k === 'null' || e.right.k === 'null';
        if (isNull && ['==', '===', '!=', '!=='].includes(e.op)) {
          const other = e.left.k === 'null' ? e.right : e.left;
          return [`${this.expr(other, 7)} is ${e.op.startsWith('!') ? 'not ' : ''}None`, 6];
        }
        if (e.op === '??') {
          const left = this.expr(e.left, 7);
          return [`${left} if ${left} is not None else ${this.expr(e.right, 3)}`, 2];
        }
        if (e.op === 'instanceof') return [`isinstance(${this.expr(e.left, 2)}, ${this.expr(e.right, 2)})`, 18];
        if (e.op === '%' && this.source !== 'py') return [`${this.rt('trunc_mod')}(${this.expr(e.left, 2)}, ${this.expr(e.right, 2)})`, 18];
        const [op, prec] = OPS[e.op];
        // comparisons chain in Python (`a < b < c`), so nested ones always get parentheses
        const tight = prec === 6 ? 7 : prec;
        const left = this.expr(e.left, e.op === '**' ? prec + 1 : tight);
        const right = this.expr(e.right, e.op === '**' ? prec : prec === 6 ? 7 : prec + 1);
        return [`${left} ${op} ${right}`, prec];
      }
      case 'ternary':
        return [`${this.expr(e.then, 3)} if ${this.expr(e.cond, 3)} else ${this.expr(e.otherwise, 2)}`, 2];
      case 'array':
        return [this.list('[', e.items.map((i) => this.expr(i, 2)), ']'), 18];
      case 'dict':
        return [this.list('{', e.entries.map((en) => `${this.expr(en.key, 2)}: ${this.expr(en.value, 2)}`), '}'), 18];
      case 'func':
        return [this.funcExpr(e), 18];
      case 'kwarg':
        return [`${e.name}=${this.expr(e.value, 2)}`, 18];
      case 'assignx':
        return [`(${this.target(e.target)} := ${this.expr(e.value, 2)})`, 18];
      case 'query':
        return [this.query(e, false), 18];
      case 'env':
        this.uses.flags.add('os');
        return [`os.environ[${this.text(e.name)}]`, 18];
      case 'input':
        return [this.input(e, 'read'), 18];
      case 'rawx':
        return [e.text, 18];
    }
  }

  private target(e: Expr): string {
    return e.k === 'input' ? this.input(e, 'raw') : this.expr(e, 18);
  }

  // ---- statements --------------------------------------------------------------------------------

  private block(stmts: Stmt[]): string[] {
    this.depth++;
    try {
      const lines = stmts.flatMap((s) => this.stmt(s));
      return lines.some((l) => !l.trimStart().startsWith('#')) ? lines : [...lines, `${this.pad()}pass`];
    } finally {
      this.depth--;
    }
  }

  /** Prints a function definition; `fn` supplies the body and, for declarations, the legacy name. */
  private def(name: string, params: string[], fn: { params: Array<{ name: string }>; body: Stmt[] }, legacyName: string | null, decorators: string[] = [], ret = ''): string[] {
    const pad = this.pad();
    const own = ownNames(fn, this.source);
    const free = freeNames(fn, this.source);
    const outer = [...free.writes].filter((n) => !own.has(n));
    const nonlocal = outer.filter((n) => this.isLocal(n)).map((n) => this.convert(n));
    const globals = outer.filter((n) => !this.isLocal(n) && this.top.has(n)).map((n) => this.convert(n));
    const names = new Set([...own, ...(legacyName && this.plan.pageFns.has(legacyName) ? [this.pageVar] : [])]);
    const before = this.inHandler;
    this.inHandler = false;
    const body = this.enter(names, legacyName ? this.fnScopeOf(legacyName) : null, () => {
      this.depth++;
      try {
        const head: string[] = [];
        if (globals.length) head.push(`${this.pad()}global ${globals.join(', ')}`);
        if (nonlocal.length) head.push(`${this.pad()}nonlocal ${nonlocal.join(', ')}`);
        const lines = fn.body.flatMap((s) => this.stmt(s));
        return lines.some((l) => !l.trimStart().startsWith('#')) || head.length ? [...head, ...lines] : [...lines, `${this.pad()}pass`];
      } finally {
        this.depth--;
      }
    });
    this.inHandler = before;
    return [...decorators.map((d) => `${pad}${d}`), `${pad}def ${name}${this.list('(', params, ')')}${ret}:`, ...body];
  }

  private func(s: StmtOf<'func'>): string[] {
    const sig = this.plan.types.fns.get(s.name);
    const readOnly = readOnlyParams(s);
    let validated = false;
    const params = s.params.map((p, i) => {
      const ty = sig?.params[i] ?? { t: 'unknown' as const };
      const models = readOnly.has(p.name);
      const before = this.typeNames.decls.length;
      const type = ty.t === 'unknown' ? '' : `: ${this.typeText(ty, p.name, s.name, models)}`;
      if (this.typeNames.decls.length > before || (models && type !== '' && /\b[A-Z]\w*\b/.test(type.replace(/Any|Optional|Number|Query/g, '')))) validated = true;
      return `${this.convert(p.name)}${type}${p.default ? `${type ? ' = ' : '='}${this.expr(p.default, 2)}` : ''}`;
    });
    if (this.source === 'php' && this.plan.pageFns.has(s.name)) params.unshift(`${this.pageVar}: ${this.rt('Page')}`);
    const ret = sig && sig.ret.t !== 'unknown' ? ` -> ${this.typeText(sig.ret, `${s.name}_result`, s.name, false)}` : '';
    if (sig && [...sig.params, sig.ret].some((ty) => ty.t !== 'unknown' && ty.t !== 'any' && ty.t !== 'void')) this.unit.log.add('types', s.line);
    if (validated) this.uses.flags.add('validate_call');
    return this.def(this.convert(s.name), params, s, s.name, validated ? ['@validate_call'] : [], ret);
  }

  private logCall(values: Expr[]): string {
    this.uses.flags.add('logging');
    let format = '';
    const args: string[] = [];
    const add = (part: string | Expr) => {
      if (typeof part === 'string') format += part.replace(/%/g, '%%');
      else {
        format += '%s';
        const value = this.source === 'py' && part.k === 'builtin' && part.name === 'toStr' && part.args.length === 1 ? part.args[0] : part;
        args.push(this.expr(value, 2));
      }
    };
    values.forEach((value, i) => {
      if (i > 0) format += ' ';
      if (value.k === 'str') add(value.value);
      else if (value.k === 'tpl') value.parts.forEach(add);
      else add(value);
    });
    const level = /^\s*\[?(error|fatal|fail)/i.test(format) ? 'error' : /^\s*\[?warn/i.test(format) ? 'warning' : 'info';
    return `logger.${level}(${[quote(format), ...args].join(', ')})`;
  }

  private rangeLoop(s: StmtOf<'for'>): string | null {
    const [init] = s.init;
    const [update] = s.update;
    if (s.init.length !== 1 || s.update.length !== 1 || !s.cond) return null;
    if (init.k !== 'assign' || init.op !== '=' || init.target.k !== 'var') return null;
    const name = init.target.name;
    if (update.k !== 'assign' || update.op !== '+=' || update.target.k !== 'var' || update.target.name !== name) return null;
    if (update.value.k !== 'num' || update.value.value !== 1) return null;
    const cond = s.cond;
    if (cond.k !== 'binary' || (cond.op !== '<' && cond.op !== '<=') || cond.left.k !== 'var' || cond.left.name !== name) return null;
    const end = cond.op === '<' ? this.expr(cond.right, 2) : `${this.expr(cond.right, 11)} + 1`;
    const from = init.value.k === 'num' && init.value.value === 0 ? '' : `${this.expr(init.value, 2)}, `;
    return `for ${this.convert(name)} in range(${from}${end}):`;
  }

  private thrown(value: Expr): string {
    if (value.k === 'var') return this.expr(value);
    if ((value.k === 'call' || value.k === 'new') && value.callee.k === 'var' && /(Error|Exception)$/.test(value.callee.name)) {
      const name = this.platform.has(value.callee.name) ? value.callee.name : 'RuntimeError';
      return `${name}${this.args(value.args)}`;
    }
    return `RuntimeError(${this.isText(value) ? this.expr(value, 2) : `str(${this.expr(value, 2)})`})`;
  }

  private stmt(s: Stmt): string[] {
    const saved = this.pre;
    this.pre = [];
    try {
      const lines = this.plain(s);
      return [...this.pre, ...lines];
    } finally {
      this.pre = saved;
    }
  }

  private simple(s: Stmt): string {
    if (s.k === 'assign') return `${this.target(s.target)} ${s.op === '.=' ? '+=' : s.op} ${this.expr(s.value, 2)}`;
    if (s.k === 'expr') return this.expr(s.expr);
    return 'pass';
  }

  private plain(s: Stmt): string[] {
    const pad = this.pad();
    const one = (text: string) => [`${pad}${text}`];
    switch (s.k) {
      case 'assign':
        return one(this.simple(s));
      case 'if': {
        const out: string[] = [];
        s.branches.forEach((b, i) => out.push(`${pad}${i === 0 ? 'if' : 'elif'} ${this.expr(b.cond)}:`, ...this.block(b.body)));
        if (s.orelse) out.push(`${pad}else:`, ...this.block(s.orelse));
        return out;
      }
      case 'foreach': {
        const ty = this.typeOf(s.iter).t;
        const keyed = ty === 'map' || ty === 'rec';
        let head: string;
        if (s.key) {
          const iter = ty === 'arr' ? `enumerate(${this.expr(s.iter)})` : keyed ? `${this.expr(s.iter, 18)}.items()` : `${this.rt('entries_of')}(${this.expr(s.iter)})`;
          head = `for ${this.convert(s.key)}, ${this.convert(s.value)} in ${iter}:`;
        } else {
          const iter = this.source === 'py' || ty === 'arr' || ty === 'str' ? this.expr(s.iter) : keyed ? `${this.expr(s.iter, 18)}.values()` : `${this.rt('values_of')}(${this.expr(s.iter)})`;
          head = `for ${this.convert(s.value)} in ${iter}:`;
        }
        return [`${pad}${head}`, ...this.block(s.body)];
      }
      case 'for': {
        const range = this.rangeLoop(s);
        if (range) return [`${pad}${range}`, ...this.block(s.body)];
        let skips = false;
        walk(s.body, {
          enterFunctions: false,
          stmt: (x) => {
            if (x.k === 'continue') skips = true;
          },
        });
        if (skips) this.unit.log.unresolved('manual', s.line, 'A counting loop with `continue` became a while loop; make sure the counter still advances before each `continue`.');
        const update = s.update.map((x) => ({ ...x }));
        return [...s.init.map((x) => `${pad}${this.simple(x)}`), `${pad}while ${s.cond ? this.expr(s.cond) : 'True'}:`, ...this.block([...s.body, ...update])];
      }
      case 'while':
        return [`${pad}while ${this.expr(s.cond)}:`, ...this.block(s.body)];
      case 'return':
        if (this.inHandler) return one(`return ${this.pageVar}.render()`);
        return one(s.value ? `return ${this.expr(s.value)}` : 'return');
      case 'expr':
        return one(this.expr(s.expr));
      case 'echo':
        if (s.via === 'echo') return one(`${this.pageVar}.write(${s.values.map((v) => this.expr(v, 2)).join(', ')})`);
        return one(this.logCall(s.values));
      case 'html':
        return s.text.trim() === '' ? [] : one(`${this.pageVar}.write(${this.text(s.text)})`);
      case 'func':
        return this.func(s);
      case 'global':
      case 'include':
      case 'import':
        return [];
      case 'break':
        return one('break');
      case 'continue':
        return one('continue');
      case 'throw':
        return one(`raise ${this.thrown(s.value)}`);
      case 'try': {
        const out = [`${pad}try:`, ...this.block(s.body)];
        for (const h of s.handlers) {
          const type = (h.type ?? 'Exception').replace(/^MySQLdb\./, 'pymysql.').replace(/^StandardError$/, 'Exception');
          out.push(`${pad}except ${type}${h.name ? ` as ${this.convert(h.name)}` : ''}:`, ...this.block(h.body));
        }
        if (s.finalizer) out.push(`${pad}finally:`, ...this.block(s.finalizer));
        return out;
      }
      case 'with':
        return [`${pad}with ${this.expr(s.expr)}${s.name ? ` as ${this.convert(s.name)}` : ''}:`, ...this.block(s.body)];
      case 'comment':
        return s.text.split('\n').map((line) => `${pad}# ${line}`.trimEnd());
      case 'raw':
        this.unit.log.unresolved('unparsed', s.line, `This statement could not be parsed (${s.reason}) and was left as a comment.`);
        return [`${pad}# TODO(migration): not converted automatically`, ...s.text.split('\n').map((line) => `${pad}# ${line}`.trimEnd())];
    }
  }

  // ---- file --------------------------------------------------------------------------------------

  private imports(): string[] {
    const flags = this.uses.flags;
    const std: string[] = [];
    const third: string[] = [];
    for (const name of ['logging', 'math', 'os', 'subprocess']) if (flags.has(name)) std.push(`import ${name}`);
    const typing = ['Any', 'Optional'].filter((n) => flags.has(n));
    if (typing.length) std.push(`from typing import ${typing.join(', ')}`);
    for (const line of this.external) (STDLIB.has(line.split(' ')[1].split('.')[0]) ? std : third).push(line);
    if (flags.has('validate_call')) third.push('from pydantic import validate_call');
    const out = sortImports(std);
    if (third.length) out.push(...(out.length ? [''] : []), ...sortImports(third));
    const local: string[] = [];
    for (const [path, names] of [...this.uses.modules].sort((a, b) => a[0].localeCompare(b[0]))) {
      local.push(`from .${this.plan.modules.get(path)?.name} import ${[...names].sort().join(', ')}`);
    }
    if (this.uses.db.size) {
      const names = [...this.uses.db].sort((a, b) => a[0].localeCompare(b[0])).map(([name, alias]) => (alias === name ? name : `${name} as ${alias}`));
      local.push(`from .${SUPPORT_DIR}.db import ${names.join(', ')}`);
    }
    if (this.uses.legacy.size) local.push(`from .${SUPPORT_DIR}.legacy import ${[...this.uses.legacy].sort().join(', ')}`);
    if (this.uses.runtime.size) {
      const names = [...this.uses.runtime].sort((a, b) => a[0].localeCompare(b[0])).map(([name, alias]) => (alias === name ? name : `${name} as ${alias}`));
      local.push(`from .${SUPPORT_DIR}.runtime import ${names.join(', ')}`);
    }
    if (local.length) out.push(...(out.length ? [''] : []), ...local);
    if (flags.has('logging')) out.push('', 'logger = logging.getLogger(__name__)');
    return out;
  }

  emit(): EmittedFile {
    const { decls, script } = this.isPage ? splitPage(this.unit.body) : { decls: this.unit.body, script: [] };
    const lines: string[] = [];
    for (const s of decls) {
      const printed = this.stmt(s);
      if (printed.length === 0) continue;
      if (s.k === 'func') lines.push('', '', ...printed, '', '');
      else lines.push(...spaced(printed));
    }
    if (this.isPage) {
      const fn = { params: [{ name: this.pageVar }], body: script };
      this.inHandler = true;
      const names = ownNames(fn, this.source);
      this.depth = 1;
      const body = this.enter(names, null, () => script.flatMap((s) => this.stmt(s)));
      this.depth = 0;
      this.inHandler = false;
      const last = script[script.length - 1];
      if (!last || (last.k !== 'return' && last.k !== 'throw')) body.push(`    return ${this.pageVar}.render()`);
      lines.push('', '', `def handle_${toSnake(baseName(this.unit.path))}(${this.pageVar}: ${this.rt('Page')}) -> str:`, ...body);
    }
    const models = this.models();
    const imports = this.imports();
    const header = `"""Migrated from ${this.unit.path} by LogicLift (${this.plan.env.target.label})."""`;
    const parts = [header, ...(imports.length ? ['', ...imports] : []), ...(models.length ? ['', '', ...models] : ['']), ...lines];
    const code = parts.join('\n').replace(/\n{4,}/g, '\n\n\n').trimEnd() + '\n';
    return { code, legacy: [...this.uses.legacy].sort(), db: this.uses.db.size > 0, flags: [...this.uses.flags] };
  }
}

/** Top-level statements that carry a hoisted callback: PEP 8 wants two blank lines around each `def`. */
function spaced(printed: string[]): string[] {
  if (!printed.some((line) => line.startsWith('def ')) || printed.some((line) => line.includes('"""'))) return printed;
  const out: string[] = [];
  let afterDef = false;
  for (const line of printed) {
    const top = line !== '' && !line.startsWith(' ');
    if (top && (line.startsWith('def ') || afterDef)) out.push('', '');
    if (top) afterDef = line.startsWith('def ');
    out.push(line);
  }
  return out;
}

export function emitPython(plan: EmitPlan, unit: Unit): EmittedFile {
  return new PyEmitter(plan, unit).emit();
}
