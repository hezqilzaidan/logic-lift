import { collectFunctions, type CatchClause, type Dialect, type Expr, type ExprOf, type Stmt, type StmtOf } from '@/lib/lang';
import { callBuiltin, callMethod, contains } from './library';
import {
  Closure,
  Fault,
  PyFloat,
  Unsupported,
  arith,
  compare,
  copyValue,
  display,
  equals,
  getIndex,
  isPy,
  jsNumber,
  keyOf,
  listIndex,
  phpNumber,
  phpString,
  pyNumber,
  setIndex,
  truthy,
  typeName,
  type Mode,
  type Value,
} from './values';

/**
 * Tree-walking interpreter for the shared IR.
 *
 * One machine runs one program under one set of language rules. The parity runner builds two: the
 * legacy files under the legacy language, and the migrated IR under the rules of the target. A
 * construct the machine cannot model raises `Unsupported`, so a case is reported as not executable
 * instead of being given an invented result.
 */

export interface Unit {
  path: string;
  dialect: Dialect;
  body: Stmt[];
}

/** An error the program raised with its own throw / raise statement. */
export class Thrown extends Fault {
  constructor(
    type: string,
    message: string,
    readonly value: Value,
  ) {
    super(type, message);
  }
}

class Scope {
  readonly vars = new Map<string, Value>();
  readonly globals = new Set<string>();

  constructor(readonly parent: Scope | null) {}
}

class Return {
  constructor(readonly value: Value) {}
}

const BREAK = Symbol('break');
const CONTINUE = Symbol('continue');
type Completion = null | typeof BREAK | typeof CONTINUE | Return;

interface Ref {
  get: () => Value;
  set: (value: Value) => void;
}

const MAX_DEPTH = 200;
const CATCH_ALL = new Set(['Exception', 'BaseException', 'StandardError', 'Error', 'Throwable']);
const FAMILIES: Record<string, string[]> = {
  ArithmeticError: ['ZeroDivisionError', 'OverflowError'],
  LookupError: ['KeyError', 'IndexError'],
};

const isNullish = (value: Value): value is null | undefined => value === null || value === undefined;

/** Names a function body declares, and the functions it nests: JavaScript hoists both. */
function hoisted(body: Stmt[], names: Set<string>, funcs: Array<StmtOf<'func'>>): void {
  for (const stmt of body) {
    switch (stmt.k) {
      case 'assign':
        if (stmt.decl && stmt.target.k === 'var') names.add(stmt.target.name);
        break;
      case 'func':
        funcs.push(stmt);
        break;
      case 'if':
        stmt.branches.forEach((branch) => hoisted(branch.body, names, funcs));
        if (stmt.orelse) hoisted(stmt.orelse, names, funcs);
        break;
      case 'foreach':
        names.add(stmt.value);
        if (stmt.key) names.add(stmt.key);
        hoisted(stmt.body, names, funcs);
        break;
      case 'for':
        hoisted(stmt.init, names, funcs);
        hoisted(stmt.body, names, funcs);
        break;
      case 'while':
      case 'with':
        hoisted(stmt.body, names, funcs);
        break;
      case 'try':
        hoisted(stmt.body, names, funcs);
        stmt.handlers.forEach((handler) => hoisted(handler.body, names, funcs));
        if (stmt.finalizer) hoisted(stmt.finalizer, names, funcs);
        break;
    }
  }
}

export class Machine {
  /** Everything the program printed. */
  output = '';
  /** Told about every call one project function makes to another. */
  onCall: ((name: string, args: Value[]) => void) | null = null;
  /** Fingerprint of every decision taken so far: runs that end on the same number took the same route through the code. */
  route = 0;

  private steps = 0;
  private depth = 0;
  private readonly world = new Scope(null);
  private readonly functions = new Map<string, Closure>();
  private readonly constants = new Set<string>();
  private readonly hoists = new WeakMap<Stmt[], { names: Set<string>; funcs: Array<StmtOf<'func'>> }>();

  constructor(
    units: Unit[],
    private readonly mode: Mode,
    private readonly budget = 200_000,
  ) {
    // PHP includes and browser scripts share one global namespace; modules keep their own
    const shared = !mode.modern && mode.lib !== 'py';
    const scopes = units.map(() => (shared ? this.world : new Scope(this.world)));
    units.forEach((unit, i) => {
      for (const fn of collectFunctions(unit.body)) {
        if (!this.functions.has(fn.name)) this.functions.set(fn.name, new Closure(fn.name, fn.params, fn.body, scopes[i]));
      }
    });
    units.forEach((unit, i) => {
      for (const stmt of unit.body) {
        if (stmt.k !== 'assign') continue;
        try {
          this.steps = 0;
          this.step(stmt, scopes[i]);
        } catch {
          // the value depends on a request, a database or a library: it only exists at run time
        }
        if (stmt.decl === 'const' && stmt.target.k === 'var') this.constants.add(stmt.target.name);
      }
      // what a module defines is visible to the modules that import it
      if (scopes[i] !== this.world) {
        for (const [name, value] of scopes[i].vars) if (!this.world.vars.has(name)) this.world.vars.set(name, value);
      }
    });
    this.steps = 0;
    this.output = '';
  }

  has(name: string): boolean {
    return this.functions.has(name);
  }

  call(name: string, args: Value[]): Value {
    const fn = this.functions.get(name);
    if (!fn) throw new Unsupported(`Function ${name}() was not found in the program.`);
    this.steps = 0;
    this.depth = 0;
    return this.invoke(fn, args, new Map());
  }

  // ---- scopes ------------------------------------------------------------------------------------

  private get ops() {
    return this.mode.ops;
  }

  private lookup(name: string, start: Scope, lenient = false): Value {
    const scope = start.globals.has(name) ? this.world : start;
    if (this.ops === 'php') {
      // a PHP function sees its own variables, what it declared global, and constants
      if (scope.vars.has(name)) return scope.vars.get(name);
      return this.constants.has(name) ? this.world.vars.get(name) : null;
    }
    for (let s: Scope | null = scope; s; s = s.parent) {
      if (s.vars.has(name)) return s.vars.get(name);
    }
    const fn = this.functions.get(name);
    if (fn) return fn;
    if (lenient) return undefined;
    if (this.ops === 'js') {
      if (name === 'undefined') return undefined;
      if (name === 'NaN') return NaN;
      if (name === 'Infinity') return Infinity;
    }
    // a name nobody in the project defines belongs to a library or the host page: reporting it as
    // "both sides raise an error" would call two unknowns equal
    throw new Unsupported(`${name} is not defined in this project, so the parity runner cannot execute code that reads it.`);
  }

  private assignVar(name: string, value: Value, scope: Scope, declare: boolean): void {
    if (scope.globals.has(name)) {
      this.world.vars.set(name, value);
      return;
    }
    if (this.mode.lib === 'js' && !declare) {
      // JavaScript writes to the nearest scope that knows the name, and to the global object otherwise
      for (let s: Scope | null = scope; s; s = s.parent) {
        if (s.vars.has(name)) {
          s.vars.set(name, value);
          return;
        }
      }
      this.world.vars.set(name, value);
      return;
    }
    scope.vars.set(name, value);
  }

  private ref(target: Expr, scope: Scope, declare = false): Ref {
    if (target.k === 'var') {
      return { get: () => this.lookup(target.name, scope, true), set: (value) => this.assignVar(target.name, value, scope, declare) };
    }
    if (target.k !== 'index' && target.k !== 'member') {
      throw new Unsupported('This kind of assignment target is outside what the parity runner models.');
    }
    let container = this.ev(target.obj, scope);
    if (isNullish(container) && this.ops === 'php') {
      // PHP creates the array on first write
      container = [];
      this.ref(target.obj, scope).set(container);
    }
    const key = target.k === 'member' ? target.prop : this.ev(target.key, scope);
    return {
      get: () => getIndex(container, key, this.ops),
      set: (value) => {
        if (this.mode.lib === 'php' && Array.isArray(container) && container.length === 0) {
          const at = listIndex(key);
          if (at !== 0) {
            // a PHP array that receives a name or a sparse number as its first key is a keyed collection
            container = new Map<string, Value>();
            this.ref(target.obj, scope).set(container);
          }
        }
        setIndex(container, key, value, this.ops);
      },
    };
  }

  // ---- calls -------------------------------------------------------------------------------------

  /** Evaluates a condition that steers the program, and folds the decision into the route. */
  private decide(cond: Expr, scope: Scope): boolean {
    const taken = truthy(this.ev(cond, scope), this.ops);
    this.route = (Math.imul(this.route, 31) + cond.line * 2 + (taken ? 1 : 0)) | 0;
    return taken;
  }

  private invoke(fn: Closure, args: Value[], named: Map<string, Value>): Value {
    if (++this.depth > MAX_DEPTH) throw new Unsupported(`Stopped: more than ${MAX_DEPTH} nested calls.`);
    if (this.depth > 1) this.onCall?.(fn.name, args);
    try {
      const php = this.ops === 'php';
      const py = isPy(this.ops);
      const scope = new Scope(fn.scope as Scope);
      if (py && args.length > fn.params.length) {
        throw new Fault('TypeError', `${fn.name}() takes ${fn.params.length} positional arguments but ${args.length} were given`);
      }
      fn.params.forEach((param, i) => {
        let value: Value;
        if (i < args.length && !(this.ops === 'js' && args[i] === undefined)) value = args[i];
        else if (named.has(param.name)) value = named.get(param.name);
        else if (param.default) value = this.ev(param.default, scope);
        else if (py) throw new Fault('TypeError', `${fn.name}() missing required argument: '${param.name}'`);
        else value = php ? null : undefined;
        scope.vars.set(param.name, php ? copyValue(value) : value);
      });
      if (this.mode.lib === 'js') this.hoist(fn.body, scope);
      const done = this.exec(fn.body, scope);
      if (done instanceof Return) return done.value;
      return this.ops === 'js' ? undefined : null;
    } finally {
      this.depth--;
    }
  }

  private hoist(body: Stmt[], scope: Scope): void {
    let plan = this.hoists.get(body);
    if (!plan) {
      plan = { names: new Set(), funcs: [] };
      hoisted(body, plan.names, plan.funcs);
      this.hoists.set(body, plan);
    }
    for (const name of plan.names) if (!scope.vars.has(name)) scope.vars.set(name, undefined);
    for (const fn of plan.funcs) scope.vars.set(fn.name, new Closure(fn.name, fn.params, fn.body, scope));
  }

  private callExpr(e: ExprOf<'call'>, scope: Scope): Value {
    const positional: Value[] = [];
    const named = new Map<string, Value>();
    const evalArgs = (): void => {
      for (const arg of e.args) {
        if (arg.k === 'kwarg') named.set(arg.name, this.ev(arg.value, scope));
        else positional.push(this.ev(arg, scope));
      }
    };
    const callee = e.callee;
    if (callee.k === 'var') {
      // awaiting a value that is already there changes nothing
      if (callee.name === '__await') return e.args[0] ? this.ev(e.args[0], scope) : undefined;
      const local = this.ops === 'php' ? undefined : this.lookup(callee.name, scope, true);
      const fn = local instanceof Closure ? local : this.functions.get(callee.name);
      if (!fn) throw new Unsupported(`${callee.name}() is not defined in this project, so the parity runner cannot execute it.`);
      evalArgs();
      return this.invoke(fn, positional, named);
    }
    if (callee.k === 'member') {
      const obj = this.ev(callee.obj, scope);
      evalArgs();
      const own = obj instanceof Map ? obj.get(callee.prop) : undefined;
      return own instanceof Closure ? this.invoke(own, positional, named) : callMethod(callee.prop, obj, positional, this.mode);
    }
    const value = this.ev(callee, scope);
    if (!(value instanceof Closure)) throw new Fault('TypeError', 'The called value is not a function');
    evalArgs();
    return this.invoke(value, positional, named);
  }

  // ---- expressions -------------------------------------------------------------------------------

  private builtin(e: ExprOf<'builtin'>, scope: Scope): Value {
    const [first] = e.args;
    if (e.name === 'isset') {
      // isset() never complains about what is missing: that is the reason it exists
      return e.args.every((arg) => {
        let value: Value;
        if (arg.k === 'var') value = this.lookup(arg.name, scope, !this.mode.modern);
        else if (arg.k === 'index' && this.ops === 'py3') {
          const obj = this.ev(arg.obj, scope);
          const key = this.ev(arg.key, scope);
          try {
            value = getIndex(obj, key, this.ops);
          } catch (error) {
            if (error instanceof Fault && ['KeyError', 'IndexError', 'TypeError'].includes(error.type)) return false;
            throw error;
          }
        } else value = this.ev(arg, scope);
        return !isNullish(value);
      });
    }
    if (e.name === 'push' && first && this.ops === 'php' && e.args.length === 2) {
      const target = this.ref(first, scope);
      let list = target.get();
      if (isNullish(list)) {
        list = [];
        target.set(list);
      }
      return callBuiltin('push', [list, copyValue(this.ev(e.args[1], scope))], this.mode);
    }
    const args = e.args.map((arg) => this.ev(arg.k === 'kwarg' ? arg.value : arg, scope));
    return callBuiltin(e.name, args, this.mode);
  }

  private binary(e: ExprOf<'binary'>, scope: Scope): Value {
    const { ops } = this;
    const { op } = e;
    if (op === 'and' || op === 'or') {
      const left = this.ev(e.left, scope);
      const decided = truthy(left, ops) === (op === 'or');
      // PHP gives a boolean; JavaScript and Python give back one of the operands
      if (ops === 'php') return decided ? op === 'or' : truthy(this.ev(e.right, scope), ops);
      return decided ? left : this.ev(e.right, scope);
    }
    if (op === '??') {
      const left = e.left.k === 'var' ? this.lookup(e.left.name, scope, true) : this.ev(e.left, scope);
      return isNullish(left) ? this.ev(e.right, scope) : left;
    }
    const left = this.ev(e.left, scope);
    const right = this.ev(e.right, scope);
    switch (op) {
      case 'concat':
        // once migrated, joining text is the target's own `+`
        return this.mode.modern ? arith('+', left, right, ops) : ops === 'php' ? phpString(left) + phpString(right) : display(left, ops) + display(right, ops);
      case '%':
        if (this.mode.modern && ops === 'js' && this.mode.lib === 'py') {
          // pyMod() of the generated runtime
          const [x, y] = [jsNumber(left), jsNumber(right)];
          if (y === 0) throw new Fault('Error', 'integer division or modulo by zero');
          const rest = ((x % y) + y) % y;
          return rest === 0 ? 0 : rest;
        }
        if (this.mode.modern && ops === 'py3' && this.mode.lib !== 'py') {
          // trunc_mod() of the generated runtime: math.fmod()
          const [x, y] = [pyNumber(left), pyNumber(right)];
          if (x === null || y === null) throw new Fault('TypeError', `must be real number, not ${typeName(x === null ? left : right)}`);
          if (y === 0) throw new Fault('ValueError', 'math domain error');
          return left instanceof PyFloat || right instanceof PyFloat ? new PyFloat(x % y) : (x % y) + 0;
        }
        return arith(op, left, right, ops);
      case '+':
      case '-':
      case '*':
      case '/':
      case '**':
        return arith(op, left, right, ops);
      case '==':
      case '===':
        return equals(left, right, op === '===', ops);
      case '!=':
      case '!==':
        return !equals(left, right, op === '!==', ops);
      case '<':
      case '<=':
      case '>':
      case '>=':
        return compare(op, left, right, ops);
      case 'in':
        return contains(left, right, this.mode);
      case 'notin':
        return !contains(left, right, this.mode);
      case '&':
      case '|':
      case '^':
      case '<<':
      case '>>': {
        const x = this.number(left);
        const y = this.number(right);
        return op === '&' ? x & y : op === '|' ? x | y : op === '^' ? x ^ y : op === '<<' ? x << y : x >> y;
      }
      default:
        throw new Unsupported(`The ${op} operator is outside what the parity runner models.`);
    }
  }

  private number(value: Value): number {
    if (this.ops === 'js') return jsNumber(value);
    if (this.ops === 'php') return phpNumber(value);
    const n = pyNumber(value);
    if (n === null) throw new Fault('TypeError', `bad operand type: '${typeName(value)}'`);
    return n;
  }

  private ev(e: Expr, scope: Scope): Value {
    const { ops } = this;
    switch (e.k) {
      case 'num':
        return isPy(ops) && !e.isInt ? new PyFloat(e.value) : e.value;
      case 'str':
        return e.value;
      case 'tpl':
        return e.parts.map((part) => (typeof part === 'string' ? part : display(this.ev(part, scope), ops))).join('');
      case 'bool':
        return e.value;
      case 'null':
        return null;
      case 'var':
        return this.lookup(e.name, scope);
      case 'member': {
        const obj = this.ev(e.obj, scope);
        // Python keeps attributes and dictionary entries apart
        if (isPy(ops) && this.mode.lib === 'py') throw new Fault('AttributeError', `'${typeName(obj)}' object has no attribute '${e.prop}'`);
        return getIndex(obj, e.prop, ops);
      }
      case 'index':
        return getIndex(this.ev(e.obj, scope), this.ev(e.key, scope), ops);
      case 'call':
        return this.callExpr(e, scope);
      case 'builtin':
        return this.builtin(e, scope);
      case 'unary': {
        if (e.op === 'typeof') {
          if (ops !== 'js') throw new Unsupported('typeof has no meaning outside JavaScript.');
          const value = e.arg.k === 'var' ? this.lookup(e.arg.name, scope, true) : this.ev(e.arg, scope);
          if (value === undefined) return 'undefined';
          if (value instanceof Closure) return 'function';
          return value === null || typeof value === 'object' ? 'object' : typeof value;
        }
        const value = this.ev(e.arg, scope);
        if (e.op === '!') return !truthy(value, ops);
        if (value instanceof PyFloat) return e.op === '~' ? ~value.v : new PyFloat(e.op === '-' ? -value.v : value.v);
        const n = this.number(value);
        return e.op === '-' ? -n : e.op === '~' ? ~n : n;
      }
      case 'binary':
        return this.binary(e, scope);
      case 'ternary':
        return this.decide(e.cond, scope) ? this.ev(e.then, scope) : this.ev(e.otherwise, scope);
      case 'array':
        return e.items.map((item) => this.ev(item, scope));
      case 'dict':
        return new Map(e.entries.map((entry): [string, Value] => [keyOf(this.ev(entry.key, scope), ops), this.ev(entry.value, scope)]));
      case 'func':
        return new Closure('(anonymous)', e.params, e.body, scope);
      case 'kwarg':
        return this.ev(e.value, scope);
      case 'assignx': {
        const value = this.ev(e.value, scope);
        this.ref(e.target, scope).set(ops === 'php' ? copyValue(value) : value);
        return value;
      }
      case 'env':
        return `env:${e.name}`;
      case 'new':
        throw new Unsupported('Creating objects is outside what the parity runner executes.');
      case 'query':
        throw new Unsupported('Database statements are not executed by the parity runner.');
      case 'input':
        throw new Unsupported('Request input is not available to the parity runner.');
      case 'rawx':
        throw new Unsupported('This expression could not be parsed, so it cannot be executed.');
    }
  }

  // ---- statements --------------------------------------------------------------------------------

  private tick(): void {
    if (++this.steps > this.budget) throw new Unsupported(`Stopped after ${this.budget} steps: the code may loop forever on this input.`);
  }

  private exec(body: Stmt[], scope: Scope): Completion {
    for (const stmt of body) {
      const done = this.step(stmt, scope);
      if (done) return done;
    }
    return null;
  }

  private assign(stmt: StmtOf<'assign'>, scope: Scope): void {
    const { ops } = this;
    const value = this.ev(stmt.value, scope);
    const target = this.ref(stmt.target, scope, Boolean(stmt.decl));
    if (stmt.op === '=') {
      // PHP arrays are values: the variable receives its own copy
      target.set(ops === 'php' ? copyValue(value) : value);
      return;
    }
    const current = target.get();
    if (stmt.op === '.=') {
      target.set(ops === 'php' ? phpString(current) + phpString(value) : arith('+', current, value, ops));
      return;
    }
    const op = stmt.op.slice(0, -1) as '+' | '-' | '*' | '/' | '%';
    target.set(arith(op, current, value, ops));
  }

  private foreach(stmt: StmtOf<'foreach'>, scope: Scope): Completion {
    const { ops } = this;
    const { lib } = this.mode;
    const iter = this.ev(stmt.iter, scope);
    let pairs: Array<[Value, Value]>;
    if (Array.isArray(iter)) pairs = iter.map((item, i): [Value, Value] => [i, item]);
    else if (iter instanceof Map) {
      if (!stmt.key && lib === 'js') throw new Fault('TypeError', 'object is not iterable');
      // PHP hands back keys that look like whole numbers as integers
      pairs = [...iter].map(([key, item]): [Value, Value] => [ops === 'php' && /^(0|-?[1-9]\d*)$/.test(key) ? Number(key) : key, item]);
      // without a key variable Python walks the keys, PHP the values
      if (!stmt.key && lib === 'py') pairs = pairs.map(([key]): [Value, Value] => [key, key]);
    } else if (typeof iter === 'string' && lib !== 'php') pairs = [...iter].map((char, i): [Value, Value] => [i, char]);
    else if (lib === 'php') pairs = []; // PHP warns and skips the loop; the migrated code reads through valuesOf()
    else throw new Fault('TypeError', isPy(ops) ? `'${typeName(iter)}' object is not iterable` : 'value is not iterable');

    for (const [key, item] of pairs) {
      this.tick();
      if (stmt.key) this.assignVar(stmt.key, key, scope, true);
      this.assignVar(stmt.value, ops === 'php' ? copyValue(item) : item, scope, true);
      const done = this.exec(stmt.body, scope);
      if (done === BREAK) break;
      if (done instanceof Return) return done;
    }
    return null;
  }

  private thrown(value: Expr, scope: Scope): Thrown {
    // `throw new RangeError("...")` and `raise ValueError("...")`: the class name is the error type
    if ((value.k === 'new' || value.k === 'call') && value.callee.k === 'var' && /(Error|Exception)$/.test(value.callee.name)) {
      const message = value.args[0] ? display(this.ev(value.args[0], scope), this.ops) : '';
      return new Thrown(value.callee.name, message, new Map<string, Value>([['name', value.callee.name], ['message', message]]));
    }
    const payload = this.ev(value, scope);
    return new Thrown('Thrown', display(payload, this.ops), payload);
  }

  private handlerFor(stmt: StmtOf<'try'>, fault: Fault): CatchClause | undefined {
    const { ops } = this;
    // PHP 5 cannot catch its own warnings and fatal errors, only what the program threw
    if (ops === 'php' && !(fault instanceof Thrown)) return undefined;
    // a JavaScript catch block takes everything, and the TypeScript emitter keeps one handler
    if (ops === 'js') return stmt.handlers[0];
    return stmt.handlers.find((handler) => {
      if (!handler.type) return true;
      return handler.type.split(/[^A-Za-z0-9_.]+/).some((type) => CATCH_ALL.has(type) || type === fault.type || FAMILIES[type]?.includes(fault.type));
    });
  }

  private attempt(stmt: StmtOf<'try'>, scope: Scope): Completion {
    let done: Completion = null;
    let failure: { error: unknown } | null = null;
    try {
      done = this.exec(stmt.body, scope);
    } catch (error) {
      const handler = error instanceof Fault ? this.handlerFor(stmt, error) : undefined;
      if (!handler || !(error instanceof Fault)) failure = { error };
      else {
        if (handler.name) {
          const caught = error instanceof Thrown ? error.value : new Map<string, Value>([['name', error.type], ['message', error.message]]);
          this.assignVar(handler.name, caught, scope, true);
        }
        try {
          done = this.exec(handler.body, scope);
        } catch (inner) {
          failure = { error: inner };
        }
      }
    }
    if (stmt.finalizer) {
      // a return inside finally wins over whatever the block was about to do
      const last = this.exec(stmt.finalizer, scope);
      if (last) return last;
    }
    if (failure) throw failure.error;
    return done;
  }

  private step(stmt: Stmt, scope: Scope): Completion {
    this.tick();
    const { ops } = this;
    switch (stmt.k) {
      case 'assign':
        this.assign(stmt, scope);
        return null;
      case 'if': {
        for (const branch of stmt.branches) {
          if (this.decide(branch.cond, scope)) return this.exec(branch.body, scope);
        }
        return stmt.orelse ? this.exec(stmt.orelse, scope) : null;
      }
      case 'foreach':
        return this.foreach(stmt, scope);
      case 'for': {
        const started = this.exec(stmt.init, scope);
        if (started) return started;
        while (!stmt.cond || this.decide(stmt.cond, scope)) {
          this.tick();
          const done = this.exec(stmt.body, scope);
          if (done === BREAK) break;
          if (done instanceof Return) return done;
          this.exec(stmt.update, scope);
        }
        return null;
      }
      case 'while': {
        while (this.decide(stmt.cond, scope)) {
          this.tick();
          const done = this.exec(stmt.body, scope);
          if (done === BREAK) break;
          if (done instanceof Return) return done;
        }
        return null;
      }
      case 'return': {
        const value = stmt.value ? this.ev(stmt.value, scope) : ops === 'js' ? undefined : null;
        return new Return(ops === 'php' ? copyValue(value) : value);
      }
      case 'expr':
        this.ev(stmt.expr, scope);
        return null;
      case 'echo':
        this.output += stmt.values.map((value) => display(this.ev(value, scope), ops)).join(stmt.via === 'echo' ? '' : ' ') + (stmt.via === 'echo' ? '' : '\n');
        return null;
      case 'html':
        this.output += stmt.text;
        return null;
      case 'func':
        // function declarations of a JavaScript body were hoisted when the call started
        if (this.mode.lib !== 'js' || !scope.vars.has(stmt.name)) scope.vars.set(stmt.name, new Closure(stmt.name, stmt.params, stmt.body, scope));
        return null;
      case 'global':
        stmt.names.forEach((name) => scope.globals.add(name));
        return null;
      case 'include':
      case 'import':
      case 'comment':
        return null;
      case 'break':
        return BREAK;
      case 'continue':
        return CONTINUE;
      case 'throw':
        throw this.thrown(stmt.value, scope);
      case 'try':
        return this.attempt(stmt, scope);
      case 'with':
        throw new Unsupported('Context managers open files or connections, which the parity runner does not have.');
      case 'raw':
        throw new Unsupported(`A statement could not be parsed, so it cannot be executed: ${stmt.reason}`);
    }
  }
}
