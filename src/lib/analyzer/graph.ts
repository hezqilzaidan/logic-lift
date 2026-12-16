import { calleeName, collectFunctions, walk, type Dialect, type Expr, type Stmt } from '@/lib/lang';
import type { DependencyGraph, FileAnalysis, FunctionInfo, GraphEdge, GraphEdgeKind, GraphNode, ImportInfo, RiskTier } from '@/lib/types';
import { scriptBody, type ProjectContext } from './context';
import { tierOfFindings, tierRank } from './score';
import { SHELL_CALLS } from './security';
import { enclosingFunction, type QueryHit } from './structure';

export const fileNodeId = (path: string) => `file:${path}`;
export const functionNodeId = (path: string, name: string) => `fn:${path}#${name}`;
export const tableNodeId = (name: string) => `table:${name}`;

type ExternalKey = 'http' | 'dom' | 'shell' | 'fs';

export const EXTERNAL_SYSTEMS: Record<ExternalKey, { id: string; label: string }> = {
  http: { id: 'ext:http', label: 'HTTP API' },
  dom: { id: 'ext:dom', label: 'Browser DOM' },
  shell: { id: 'ext:shell', label: 'OS shell' },
  fs: { id: 'ext:fs', label: 'File system' },
};

const HTTP_CALL = /^((\$|jQuery)\.(ajax|get|post|getJSON)|fetch|curl_exec|urllib2?\.urlopen|requests\.\w+|axios(\.\w+)?)$/;
const FS_CALL = /^(open|fopen|fwrite|fputcsv|fgetcsv|file_put_contents|file_get_contents|csv\.(writer|reader)|fs\.\w+)$/;

function externalOf(e: Expr, dialect: Dialect, ctx: ProjectContext): ExternalKey | null {
  if (e.k === 'new') return calleeName(e.callee) === 'XMLHttpRequest' ? 'http' : null;
  if (e.k !== 'call') return null;
  const name = calleeName(e.callee);
  if (!name || ctx.functions.has(name)) return null;
  if (HTTP_CALL.test(name)) return 'http';
  if (SHELL_CALLS[dialect].includes(name)) return 'shell';
  if (FS_CALL.test(name)) return 'fs';
  if (dialect === 'js' && (name === '$' || name === 'jQuery' || name.startsWith('$().') || name.startsWith('document.'))) return 'dom';
  return null;
}

/** Expressions that belong to a block: closures are entered, nested named functions are not. */
function walkOwn(body: Stmt[], visit: (e: Expr) => void): void {
  walk(body, {
    enterFunctions: false,
    expr: (e) => {
      visit(e);
      if (e.k === 'func') walkOwn(e.body, visit);
    },
  });
}

export interface FileStructure {
  path: string;
  functions: FunctionInfo[];
  imports: ImportInfo[];
  queries: QueryHit[];
}

export interface ProjectStructure {
  edges: GraphEdge[];
  /** File that owns a file or function node. */
  owner: Map<string, string>;
  /** Files each file depends on. */
  dependencies: Map<string, Set<string>>;
  cycles: string[][];
  /** Tables by name; true when at least one query against the table is built dynamically. */
  tables: Map<string, boolean>;
}

/** Strongly connected components with more than one file (Tarjan). */
export function findCycles(dependencies: Map<string, Set<string>>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];
  let counter = 0;
  const visit = (v: string) => {
    index.set(v, counter);
    low.set(v, counter);
    counter += 1;
    stack.push(v);
    onStack.add(v);
    for (const w of dependencies.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) !== index.get(v)) return;
    const component: string[] = [];
    for (;;) {
      const w = stack.pop()!;
      onStack.delete(w);
      component.push(w);
      if (w === v) break;
    }
    if (component.length > 1) cycles.push(component.sort());
  };
  for (const v of dependencies.keys()) if (!index.has(v)) visit(v);
  return cycles.sort((a, b) => a[0].localeCompare(b[0]));
}

/** Resolves includes, calls, shared state, queries and I/O into edges and file-level dependencies. */
export function linkProject(ctx: ProjectContext, files: FileStructure[]): ProjectStructure {
  const owner = new Map<string, string>();
  const edges = new Map<string, GraphEdge>();
  const tables = new Map<string, boolean>();
  const connect = (kind: GraphEdgeKind, source: string, target: string) => {
    if (source === target) return;
    const id = `${kind}:${source}->${target}`;
    const existing = edges.get(id);
    if (existing) existing.weight += 1;
    else edges.set(id, { id, source, target, kind, circular: false, weight: 1 });
  };

  for (const file of files) {
    owner.set(fileNodeId(file.path), file.path);
    for (const fn of file.functions) owner.set(functionNodeId(file.path, fn.name), file.path);
  }

  for (const file of files) {
    const parsed = ctx.byPath.get(file.path);
    if (!parsed) continue;
    const self = fileNodeId(file.path);

    for (const imp of file.imports) if (imp.resolved) connect('include', self, fileNodeId(imp.resolved));

    const scan = (source: string, body: Stmt[], locals: Set<string>, ownName: string | null) => {
      walkOwn(body, (e) => {
        if (e.k === 'var' && !locals.has(e.name) && e.name !== ownName) {
          const fn = ctx.functions.get(e.name);
          if (fn) connect('call', source, functionNodeId(fn.file, fn.name));
          const shared = ctx.globals.get(e.name);
          if (!fn && shared && shared.file !== file.path) connect('state', source, fileNodeId(shared.file));
        }
        const external = externalOf(e, parsed.dialect, ctx);
        if (external) connect('io', source, EXTERNAL_SYSTEMS[external].id);
      });
    };
    scan(self, scriptBody(parsed), new Set(), null);
    for (const node of collectFunctions(parsed.body)) {
      scan(functionNodeId(file.path, node.name), node.body, ctx.scopes.get(node)?.locals ?? new Set(), node.name);
    }

    for (const q of file.queries) {
      const fn = enclosingFunction(file.functions, q.line);
      const source = fn ? functionNodeId(file.path, fn.name) : self;
      for (const table of q.tables) {
        tables.set(table, (tables.get(table) ?? false) || q.dynamic);
        connect('query', source, tableNodeId(table));
      }
    }
  }

  const dependencies = new Map<string, Set<string>>(files.map((f) => [f.path, new Set<string>()]));
  for (const edge of edges.values()) {
    const from = owner.get(edge.source);
    const to = owner.get(edge.target);
    if (from && to && from !== to) dependencies.get(from)?.add(to);
  }

  const cycles = findCycles(dependencies);
  const component = new Map<string, number>();
  cycles.forEach((files_, i) => files_.forEach((path) => component.set(path, i)));
  for (const edge of edges.values()) {
    const from = owner.get(edge.source);
    const to = owner.get(edge.target);
    if (from && to && from !== to && component.has(from) && component.get(from) === component.get(to)) edge.circular = true;
  }

  return { edges: [...edges.values()], owner, dependencies, cycles, tables };
}

/** How many files depend on `path` and how many files it depends on. */
export function couplingOf(structure: ProjectStructure, path: string): { fanIn: number; fanOut: number } {
  let fanIn = 0;
  for (const [from, targets] of structure.dependencies) if (from !== path && targets.has(path)) fanIn += 1;
  return { fanIn, fanOut: structure.dependencies.get(path)?.size ?? 0 };
}

export function buildGraph(files: FileAnalysis[], structure: ProjectStructure): DependencyGraph {
  const nodes = new Map<string, GraphNode>();
  const degree = (id: string) => ({
    fanIn: structure.edges.filter((e) => e.target === id).length,
    fanOut: structure.edges.filter((e) => e.source === id).length,
  });
  const criticalCount = (list: { severity: string }[]) => list.filter((f) => f.severity === 'critical').length;

  for (const file of files) {
    const id = fileNodeId(file.path);
    nodes.set(id, {
      id,
      kind: 'file',
      label: file.path,
      file: file.path,
      riskTier: file.riskTier,
      sink: false,
      metrics: {
        loc: file.loc,
        complexity: file.complexity,
        findings: file.findings.length,
        critical: criticalCount(file.findings),
        fanIn: file.fanIn,
        fanOut: file.fanOut,
      },
    });
    for (const fn of file.functions) {
      const fnId = functionNodeId(file.path, fn.name);
      if (nodes.has(fnId)) continue;
      const own = file.findings.filter((f) => f.line >= fn.line && f.line <= fn.endLine);
      nodes.set(fnId, {
        id: fnId,
        kind: 'function',
        label: `${fn.name}()`,
        file: file.path,
        riskTier: tierOfFindings(own),
        sink: false,
        metrics: { loc: fn.loc, complexity: fn.complexity, findings: own.length, critical: criticalCount(own), ...degree(fnId) },
      });
    }
  }

  for (const [table, dynamic] of structure.tables) {
    const id = tableNodeId(table);
    nodes.set(id, { id, kind: 'table', label: table, file: null, riskTier: dynamic ? 'critical' : 'low', sink: dynamic, metrics: degree(id) });
  }

  const all = files.flatMap((f) => f.findings);
  const exposed: Record<ExternalKey, RiskTier | null> = {
    dom: all.some((f) => f.category === 'xss') ? 'high' : null,
    shell: all.some((f) => f.category === 'command-injection') ? 'high' : null,
    http: null,
    fs: null,
  };
  for (const key of Object.keys(EXTERNAL_SYSTEMS) as ExternalKey[]) {
    const { id, label } = EXTERNAL_SYSTEMS[key];
    if (!structure.edges.some((e) => e.target === id)) continue;
    nodes.set(id, { id, kind: 'external', label, file: null, riskTier: exposed[key] ?? 'low', sink: exposed[key] !== null, metrics: degree(id) });
  }

  const edges = structure.edges.filter((e) => nodes.has(e.source) && nodes.has(e.target));
  return { nodes: [...nodes.values()], edges, cycles: structure.cycles };
}

export type GraphFilter = 'all' | 'high-risk' | 'sinks' | 'coupling';

const TIGHT_COUPLING = 3;

/** Subgraph for a toolbar filter. File nodes are kept whenever one of their functions is kept. */
export function filterGraph(graph: DependencyGraph, mode: GraphFilter): DependencyGraph {
  if (mode === 'all') return graph;
  const keep = new Set<string>();
  const inCycle = new Set(graph.cycles.flat());

  if (mode === 'high-risk') {
    for (const n of graph.nodes) if (tierRank(n.riskTier) >= tierRank('high')) keep.add(n.id);
  } else if (mode === 'sinks') {
    const sinks = new Set(graph.nodes.filter((n) => n.sink).map((n) => n.id));
    for (const id of sinks) keep.add(id);
    for (const e of graph.edges) if (sinks.has(e.target)) keep.add(e.source);
  } else {
    const tight = new Set<string>();
    for (const n of graph.nodes) {
      if (n.kind !== 'file' || !n.file) continue;
      if (inCycle.has(n.file) || n.metrics.fanIn + n.metrics.fanOut >= TIGHT_COUPLING) tight.add(n.file);
    }
    for (const path of tight) keep.add(fileNodeId(path));
    // coupling is a relation: keep both ends of every link that ties such a file to another one
    const fileOf = new Map(graph.nodes.map((n) => [n.id, n.file]));
    for (const e of graph.edges) {
      const from = fileOf.get(e.source);
      const to = fileOf.get(e.target);
      if (!from || !to || from === to) continue;
      if (!e.circular && !tight.has(from) && !tight.has(to)) continue;
      keep.add(e.source);
      keep.add(e.target);
    }
  }

  for (const n of graph.nodes) if (n.kind === 'function' && n.file && keep.has(n.id)) keep.add(fileNodeId(n.file));
  const nodes = graph.nodes.filter((n) => keep.has(n.id));
  const edges = graph.edges.filter((e) => {
    if (!keep.has(e.source) || !keep.has(e.target)) return false;
    return mode !== 'coupling' || e.kind === 'include' || e.kind === 'call' || e.kind === 'state';
  });
  return { nodes, edges, cycles: graph.cycles };
}
