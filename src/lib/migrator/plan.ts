import { collectFunctions, walk, type Expr, type Stmt } from '@/lib/lang';
import { ownNames } from './decls';
import { fnScope, scriptScope, tyKey, type Ty, type Types } from './infer';
import type { PassEnv, Unit } from './passes';
import { isPageScript } from './restructure';
import { INTERNAL, baseName, toKebab, toPascal, toSnake } from './util';

export const SUPPORT_DIR = 'support';

export interface ModuleInfo {
  /** Import name: `cart-totals` (TypeScript) or `cart_totals` (Python). */
  name: string;
  outputPath: string;
}

/** Project-wide facts both emitters need before they can print a single file. */
export interface EmitPlan {
  env: PassEnv;
  types: Types;
  asyncFns: Set<string>;
  python: boolean;
  modules: Map<string, ModuleInfo>;
  /** Top-level name → path of the unit that defines it. */
  exports: Map<string, string>;
  /** PHP files whose top-level statements run on every request. */
  pages: Set<string>;
  /** Functions that write page output or read the request, directly or through a callee. */
  pageFns: Set<string>;
}

function moduleNames(units: Unit[], python: boolean): Map<string, ModuleInfo> {
  const out = new Map<string, ModuleInfo>();
  const taken = new Set<string>();
  for (const unit of units) {
    const convert = (text: string) => {
      const name = python ? toSnake(text).replace(/\W+/g, '_') : toKebab(text);
      return /^[0-9]/.test(name) ? `m_${name}` : name || 'module';
    };
    let name = convert(baseName(unit.path));
    if (taken.has(name)) name = convert(unit.path.replace(/\.[^./]+$/, ''));
    for (let i = 2; taken.has(name); i++) name = `${convert(baseName(unit.path))}${python ? '_' : '-'}${i}`;
    taken.add(name);
    out.set(unit.path, { name, outputPath: python ? `app/${name}.py` : `src/lib/${name}.ts` });
  }
  return out;
}

function touchesPage(body: Stmt[]): boolean {
  let found = false;
  walk(body, {
    stmt: (s) => {
      if (s.k === 'html' || (s.k === 'echo' && s.via === 'echo')) found = true;
    },
    expr: (e) => {
      if (e.k === 'input') found = true;
      if (e.k === 'call' && e.callee.k === 'var' && (e.callee.name === INTERNAL.pageHeader || e.callee.name === INTERNAL.endSession)) found = true;
    },
  });
  return found;
}

export function buildPlan(env: PassEnv, types: Types, asyncFns: Set<string>): EmitPlan {
  const python = env.target.language === 'python';
  const exports = new Map<string, string>();
  const pages = new Set<string>();
  const pageFns = new Set<string>();
  const calls = new Map<string, Set<string>>();

  for (const unit of env.units) {
    const page = isPageScript(unit);
    if (page) pages.add(unit.path);
    for (const s of unit.body) {
      if (s.k === 'func' && !exports.has(s.name)) exports.set(s.name, unit.path);
      else if (s.k === 'assign' && s.target.k === 'var' && (!page || s.decl === 'const') && !exports.has(s.target.name)) exports.set(s.target.name, unit.path);
    }
    if (unit.dialect !== 'php') continue;
    for (const fn of collectFunctions(unit.body)) {
      if (touchesPage(fn.body)) pageFns.add(fn.name);
      const called = new Set<string>();
      walk(fn.body, {
        expr: (e) => {
          if (e.k === 'call' && e.callee.k === 'var') called.add(e.callee.name);
        },
      });
      calls.set(fn.name, called);
    }
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, called] of calls) {
      if (pageFns.has(name) || ![...called].some((c) => pageFns.has(c))) continue;
      pageFns.add(name);
      changed = true;
    }
  }
  return { env, types, asyncFns, python, modules: moduleNames(env.units, python), exports, pages, pageFns };
}

// ---- record type names ---------------------------------------------------------------------------

/** Gives every distinct record shape of a file one stable, readable type name. */
export class TypeNames {
  readonly decls: Array<{ name: string; ty: Extract<Ty, { t: 'rec' }> }> = [];
  private readonly byShape = new Map<string, string>();
  private readonly taken = new Set<string>();

  constructor(reserved: Iterable<string>) {
    for (const name of reserved) this.taken.add(name);
  }

  nameFor(ty: Extract<Ty, { t: 'rec' }>, hint: string, owner: string): string {
    const key = tyKey({ ...ty, nullable: false });
    const known = this.byShape.get(key);
    if (known) return known;
    let name = toPascal(hint) || 'Row';
    if (this.taken.has(name)) name = `${toPascal(owner)}${name}`;
    for (let i = 2; this.taken.has(name); i++) name = `${toPascal(owner)}${toPascal(hint)}${i}`;
    this.taken.add(name);
    this.byShape.set(key, name);
    this.decls.push({ name, ty });
    return name;
  }
}

// ---- shared emitter state ------------------------------------------------------------------------

export interface Uses {
  runtime: Map<string, string>;
  db: Map<string, string>;
  legacy: Set<string>;
  modules: Map<string, Set<string>>;
  /** Free-form flags the emitter turns into platform imports (`child_process`, `jquery`, `logging`). */
  flags: Set<string>;
}

export interface EmittedFile {
  code: string;
  /** Names this file takes from the generated legacy stub module. */
  legacy: string[];
  /** The file calls into the generated database module. */
  db: boolean;
  flags: string[];
}

/** Every identifier a unit binds anywhere: used to keep generated helper names from colliding. */
function boundNames(unit: Unit): Set<string> {
  const names = new Set<string>();
  const add = (fn: { params: Array<{ name: string }>; body: Stmt[] }) => ownNames(fn, unit.dialect).forEach((n) => names.add(n));
  add({ params: [], body: unit.body });
  walk(unit.body, {
    stmt: (s) => {
      if (s.k === 'func') {
        names.add(s.name);
        add(s);
      } else if (s.k === 'assign' && s.target.k === 'var') names.add(s.target.name);
    },
    expr: (e) => {
      if (e.k === 'func') add(e);
    },
  });
  return names;
}

export abstract class Emitter {
  readonly uses: Uses = { runtime: new Map(), db: new Map(), legacy: new Set(), modules: new Map(), flags: new Set() };
  protected readonly bound: Set<string>;
  protected readonly boundConverted: Set<string>;
  protected readonly top: Set<string>;
  protected readonly isPage: boolean;
  protected readonly pageVar: string;
  protected scopes: Array<ReadonlySet<string>> = [];
  protected typeScope: string;

  constructor(protected readonly plan: EmitPlan, protected readonly unit: Unit) {
    this.bound = boundNames(unit);
    this.isPage = plan.pages.has(unit.path);
    this.top = new Set<string>();
    for (const s of unit.body) {
      if (s.k === 'func') this.top.add(s.name);
      else if (s.k === 'assign' && s.target.k === 'var' && (!this.isPage || s.decl === 'const')) this.top.add(s.target.name);
    }
    this.pageVar = this.bound.has('page') ? 'pageCtx' : 'page';
    this.typeScope = scriptScope(unit.path);
    this.boundConverted = new Set<string>();
  }

  protected init(): void {
    for (const name of this.bound) this.boundConverted.add(this.convert(name));
    // names other files export can be imported here under the same spelling
    for (const name of this.plan.exports.keys()) this.boundConverted.add(this.convert(name));
  }

  /** Target-language spelling of a project identifier. */
  abstract convert(name: string): string;
  /** Identifiers the target platform provides. */
  protected abstract readonly platform: ReadonlySet<string>;

  protected get source() {
    return this.unit.dialect;
  }

  protected isLocal(name: string): boolean {
    return this.scopes.some((s) => s.has(name));
  }

  /** Runtime helper, aliased when the file already uses that name for something else. */
  protected rt(name: string): string {
    const known = this.uses.runtime.get(name);
    if (known) return known;
    const alias = this.boundConverted.has(name) ? `${name}_` : name;
    this.uses.runtime.set(name, alias);
    return alias;
  }

  protected db(name: string): string {
    const known = this.uses.db.get(name);
    if (known) return known;
    const alias = this.boundConverted.has(name) ? `${name}_` : name;
    this.uses.db.set(name, alias);
    return alias;
  }

  /** Resolves a variable reference and records the import it needs. */
  protected ref(name: string, line: number): string {
    if (this.isLocal(name)) return this.convert(name);
    if (this.top.has(name)) return this.convert(name);
    const from = this.plan.exports.get(name);
    if (from && from !== this.unit.path) {
      const names = this.uses.modules.get(from) ?? new Set<string>();
      names.add(this.convert(name));
      this.uses.modules.set(from, names);
      return this.convert(name);
    }
    if (this.bound.has(name)) return this.convert(name);
    if (this.platform.has(name)) return name;
    return this.legacy(name, line);
  }

  protected legacy(name: string, line: number): string {
    const safe = this.legacyName(name);
    if (!this.uses.legacy.has(safe)) {
      this.uses.legacy.add(safe);
      this.unit.log.unresolved('runtime-call', line, `${name} is provided by the legacy runtime and has no automatic replacement; it is imported from the generated legacy stub and must be ported by hand.`);
    }
    return safe;
  }

  protected legacyName(name: string): string {
    return name === '$' ? 'jq' : name.replace(/\W/g, '_');
  }

  /**
   * `tax_calc.compute` where `tax_calc` is another file of the project: the module prefix goes away
   * and the name is imported directly. Returns null for every other member access.
   */
  protected viaModule(obj: Expr, prop: string, line: number): string | null {
    if (obj.k !== 'var' || this.isLocal(obj.name) || this.bound.has(obj.name)) return null;
    const from = this.plan.exports.get(prop);
    if (!from || from === this.unit.path || baseName(from) !== obj.name) return null;
    return this.ref(prop, line);
  }

  protected enter<T>(names: ReadonlySet<string>, typeScope: string | null, run: () => T): T {
    const before = this.typeScope;
    this.scopes.push(names);
    if (typeScope) this.typeScope = typeScope;
    try {
      return run();
    } finally {
      this.scopes.pop();
      this.typeScope = before;
    }
  }

  protected typeOf(e: Expr): Ty {
    return this.plan.types.typeOf(e, this.typeScope, this.source);
  }

  protected varType(name: string): Ty {
    return this.plan.types.vars.get(this.typeScope)?.get(name) ?? this.plan.types.globals.get(name) ?? { t: 'unknown' };
  }

  protected fnScopeOf(name: string): string {
    return fnScope(name);
  }

  protected isAwait(e: Expr): boolean {
    return e.k === 'call' && e.callee.k === 'var' && e.callee.name === INTERNAL.await;
  }

  protected needsPage(e: Expr): boolean {
    return e.k === 'call' && e.callee.k === 'var' && this.plan.pageFns.has(e.callee.name) && !this.isLocal(e.callee.name);
  }
}

/** True when the function body awaits something itself (nested functions do not count). */
export function awaits(body: Stmt[]): boolean {
  let found = false;
  walk(body, {
    enterFunctions: false,
    expr: (e) => {
      if (e.k === 'call' && e.callee.k === 'var' && e.callee.name === INTERNAL.await) found = true;
    },
  });
  return found;
}

export function usesThis(body: Stmt[]): boolean {
  let found = false;
  walk(body, {
    enterFunctions: false,
    expr: (e) => {
      if (e.k === 'var' && e.name === 'this') found = true;
    },
  });
  return found;
}

/** Splits top-level statements into module declarations and the statements a page handler runs. */
export function splitPage(body: Stmt[]): { decls: Stmt[]; script: Stmt[] } {
  const decls: Stmt[] = [];
  const script: Stmt[] = [];
  for (const s of body) {
    if (s.k === 'func' || s.k === 'include' || s.k === 'import' || (s.k === 'assign' && s.decl === 'const')) decls.push(s);
    else script.push(s);
  }
  return { decls, script };
}
