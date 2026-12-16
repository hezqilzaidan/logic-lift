import { walk, type Dialect, type Expr, type Stmt } from '@/lib/lang';

/**
 * Legacy PHP, Python and `var`-style JavaScript all have function-scoped variables. This module
 * decides where each one can become a block-scoped `const` / `let`, and which ones have to be
 * declared up front because they are used across blocks.
 */
export interface DeclPlan {
  /** Assignments (and `with` blocks) that declare their variable. */
  kind: Map<Stmt, 'const' | 'let'>;
  /** `for ... of` loops that declare their own loop variables. */
  loops: Map<Stmt, 'const' | 'let'>;
  /** Variables declared with a bare `let` at the top of the scope. */
  hoisted: string[];
  /** Every name that belongs to this scope, parameters included. */
  names: Set<string>;
}

interface Occurrence {
  name: string;
  kind: 'read' | 'write' | 'assign' | 'loop';
  path: number[];
  stmt?: Stmt;
}

interface FuncLike {
  params: Array<{ name: string }>;
  body: Stmt[];
}

/** Names a function body declares for itself (nested functions excluded). */
export function ownNames(fn: FuncLike, dialect: Dialect): Set<string> {
  const names = new Set(fn.params.map((p) => p.name));
  const released = new Set<string>();
  walk(fn.body, {
    enterFunctions: false,
    stmt: (s) => {
      if (s.k === 'assign' && s.target.k === 'var' && (dialect !== 'js' || s.decl)) names.add(s.target.name);
      else if (s.k === 'foreach') {
        names.add(s.value);
        if (s.key) names.add(s.key);
      } else if (s.k === 'try') s.handlers.forEach((h) => h.name && names.add(h.name));
      else if (s.k === 'with' && s.name) names.add(s.name);
      else if (s.k === 'func') names.add(s.name);
      else if (s.k === 'global') s.names.forEach((n) => released.add(n));
    },
    expr: (e) => {
      if (e.k === 'assignx' && e.target.k === 'var' && dialect !== 'js') names.add(e.target.name);
    },
  });
  for (const n of released) names.delete(n);
  return names;
}

/** Outer variables a nested function reads and writes. */
export function freeNames(fn: FuncLike, dialect: Dialect): { reads: Set<string>; writes: Set<string> } {
  const own = ownNames(fn, dialect);
  const reads = new Set<string>();
  const writes = new Set<string>();
  const nested = (inner: FuncLike) => {
    const free = freeNames(inner, dialect);
    for (const n of free.reads) if (!own.has(n)) reads.add(n);
    for (const n of free.writes) if (!own.has(n)) writes.add(n);
  };
  walk(fn.body, {
    enterFunctions: false,
    stmt: (s) => {
      if (s.k === 'assign' && s.target.k === 'var' && !own.has(s.target.name)) writes.add(s.target.name);
      if (s.k === 'func') nested(s);
    },
    expr: (e) => {
      if (e.k === 'var' && !own.has(e.name)) reads.add(e.name);
      else if (e.k === 'assignx' && e.target.k === 'var' && !own.has(e.target.name)) writes.add(e.target.name);
      else if (e.k === 'func') nested(e);
    },
  });
  return { reads, writes };
}

const isPrefix = (prefix: number[], path: number[]): boolean => prefix.length <= path.length && prefix.every((id, i) => path[i] === id);

export function planDecls(params: string[], body: Stmt[], dialect: Dialect, inherited: ReadonlySet<string> = new Set()): DeclPlan {
  const own = ownNames({ params: params.map((name) => ({ name })), body }, dialect);
  const fixed = new Set(params);
  // function declarations are hoisted by the language itself and never need a `let`
  walk(body, {
    enterFunctions: false,
    stmt: (s) => {
      if (s.k === 'func') fixed.add(s.name);
    },
  });
  const occurrences: Occurrence[] = [];
  let nextId = 1;
  const shadowed: string[] = [];

  const note = (name: string, kind: Occurrence['kind'], path: number[], stmt?: Stmt) => {
    if (!own.has(name) || fixed.has(name) || shadowed.includes(name)) return;
    occurrences.push({ name, kind, path, stmt });
  };

  const scanExpr = (e: Expr, path: number[]): void => {
    if (e.k === 'var') note(e.name, 'read', path);
    else if (e.k === 'func') {
      const free = freeNames(e, dialect);
      for (const n of free.reads) note(n, 'read', path);
      for (const n of free.writes) note(n, 'write', path);
    } else if (e.k === 'assignx') {
      scanExpr(e.value, path);
      if (e.target.k === 'var') note(e.target.name, 'write', path);
      else scanExpr(e.target, path);
    } else {
      walkChildren(e, (c) => scanExpr(c, path));
    }
  };

  const scan = (stmts: Stmt[], path: number[]): void => {
    for (const s of stmts) {
      const ex = (e: Expr) => scanExpr(e, path);
      switch (s.k) {
        case 'assign':
          ex(s.value);
          if (s.target.k !== 'var') ex(s.target);
          else if (s.op === '=') note(s.target.name, 'assign', path, s);
          else {
            note(s.target.name, 'read', path);
            note(s.target.name, 'write', path);
          }
          break;
        case 'if':
          for (const b of s.branches) {
            ex(b.cond);
            scan(b.body, [...path, nextId++]);
          }
          if (s.orelse) scan(s.orelse, [...path, nextId++]);
          break;
        case 'foreach': {
          ex(s.iter);
          const inner = [...path, nextId++];
          note(s.value, 'loop', inner, s);
          if (s.key) note(s.key, 'loop', inner, s);
          scan(s.body, inner);
          break;
        }
        case 'for': {
          const inner = [...path, nextId++];
          scan(s.init, inner);
          if (s.cond) scanExpr(s.cond, inner);
          scan(s.update, inner);
          scan(s.body, [...inner, nextId++]);
          break;
        }
        case 'while':
          ex(s.cond);
          scan(s.body, [...path, nextId++]);
          break;
        case 'return':
          if (s.value) ex(s.value);
          break;
        case 'expr':
          ex(s.expr);
          break;
        case 'echo':
          s.values.forEach(ex);
          break;
        case 'throw':
          ex(s.value);
          break;
        case 'try':
          scan(s.body, [...path, nextId++]);
          for (const h of s.handlers) {
            if (h.name) shadowed.push(h.name);
            scan(h.body, [...path, nextId++]);
            if (h.name) shadowed.pop();
          }
          if (s.finalizer) scan(s.finalizer, [...path, nextId++]);
          break;
        case 'with': {
          ex(s.expr);
          const inner = [...path, nextId++];
          if (s.name) note(s.name, 'assign', inner, s);
          scan(s.body, inner);
          break;
        }
        case 'func': {
          const free = freeNames(s, dialect);
          for (const n of free.reads) note(n, 'read', path);
          for (const n of free.writes) note(n, 'write', path);
          break;
        }
        default:
          break;
      }
    }
  };
  scan(body, []);

  const byName = new Map<string, Occurrence[]>();
  for (const occ of occurrences) byName.set(occ.name, [...(byName.get(occ.name) ?? []), occ]);

  const plan: DeclPlan = { kind: new Map(), loops: new Map(), hoisted: [], names: new Set([...own, ...inherited]) };
  const hoist = new Set<string>();
  const regionsOf = new Map<string, Occurrence[][]>();
  for (const [name, occs] of byName) {
    const regions: Occurrence[][] = [];
    let current: Occurrence[] | null = null;
    let ok = true;
    for (const occ of occs) {
      if (current && isPrefix(current[0].path, occ.path)) current.push(occ);
      else if (occ.kind === 'assign' || occ.kind === 'loop') {
        current = [occ];
        regions.push(current);
      } else {
        ok = false;
        break;
      }
    }
    if (ok) regionsOf.set(name, regions);
    else hoist.add(name);
  }

  // a loop declares both of its variables or neither
  for (let changed = true; changed; ) {
    changed = false;
    for (const [name, regions] of regionsOf) {
      if (hoist.has(name)) continue;
      for (const region of regions) {
        const start = region[0];
        if (start.kind !== 'loop' || !start.stmt || start.stmt.k !== 'foreach') continue;
        const partner = start.stmt.key === name ? start.stmt.value : start.stmt.key;
        if (partner && (hoist.has(partner) || fixed.has(partner) || !own.has(partner))) {
          hoist.add(name);
          changed = true;
        }
      }
    }
  }

  for (const [name, regions] of regionsOf) {
    if (hoist.has(name)) continue;
    for (const region of regions) {
      const start = region[0];
      if (!start.stmt) continue;
      const reassigned = region.slice(1).some((o) => o.kind !== 'read');
      const kind = reassigned ? 'let' : 'const';
      if (start.kind === 'loop') plan.loops.set(start.stmt, plan.loops.get(start.stmt) === 'let' ? 'let' : kind);
      else plan.kind.set(start.stmt, kind);
    }
  }
  plan.hoisted = [...hoist].sort();
  return plan;
}

function walkChildren(e: Expr, visit: (c: Expr) => void): void {
  switch (e.k) {
    case 'tpl':
      e.parts.forEach((p) => typeof p !== 'string' && visit(p));
      break;
    case 'member':
      visit(e.obj);
      break;
    case 'index':
      visit(e.obj);
      visit(e.key);
      break;
    case 'call':
    case 'new':
      visit(e.callee);
      e.args.forEach(visit);
      break;
    case 'builtin':
      e.args.forEach(visit);
      break;
    case 'unary':
      visit(e.arg);
      break;
    case 'binary':
      visit(e.left);
      visit(e.right);
      break;
    case 'ternary':
      visit(e.cond);
      visit(e.then);
      visit(e.otherwise);
      break;
    case 'array':
      e.items.forEach(visit);
      break;
    case 'dict':
      e.entries.forEach((en) => {
        visit(en.key);
        visit(en.value);
      });
      break;
    case 'kwarg':
      visit(e.value);
      break;
    case 'query':
      e.params.forEach(visit);
      break;
    default:
      break;
  }
}
