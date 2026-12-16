import { describe, expect, it } from 'vitest';
import { FILE_HEADER, FILE_WIDTH, FUNCTION_HEIGHT, SINK_HEIGHT, SINK_WIDTH, layoutGraph } from '@/components/map/layout';
import { EXTERNAL_SYSTEMS, analyzeProject, fileNodeId, filterGraph, findCycles, functionNodeId, tableNodeId, tierRank, type GraphFilter } from '@/lib/analyzer';
import type { DependencyGraph, GraphEdge, GraphNode, ProjectAnalysis } from '@/lib/types';
import { ALL_PROJECTS, JS_SNIPPET, PHP_SNIPPET, PY_SNIPPET, analysisOf, analyze, file, payroll, portal, pos, starter } from './helpers';

const ids = (list: { id: string }[]): string[] => list.map((x) => x.id).sort();
const nodeOf = (graph: DependencyGraph, id: string): GraphNode => {
  const found = graph.nodes.find((n) => n.id === id);
  if (!found) throw new Error(`No node ${id}`);
  return found;
};
const edgeOf = (graph: DependencyGraph, id: string): GraphEdge => {
  const found = graph.edges.find((e) => e.id === id);
  if (!found) throw new Error(`No edge ${id}`);
  return found;
};
const count = (graph: DependencyGraph, kind: GraphNode['kind']) => graph.nodes.filter((n) => n.kind === kind).length;
const size = (a: ProjectAnalysis, mode: GraphFilter): [nodes: number, edges: number] => {
  const g = filterGraph(a.graph, mode);
  return [g.nodes.length, g.edges.length];
};
const deps = (pairs: Record<string, string[]>) => new Map(Object.entries(pairs).map(([from, to]) => [from, new Set(to)]));

describe('dependency graph of POS Cashier (PHP 5)', () => {
  const graph = pos().graph;

  it('has one node per file, function and table', () => {
    expect(graph.nodes).toHaveLength(22);
    expect([count(graph, 'file'), count(graph, 'function'), count(graph, 'table'), count(graph, 'external')]).toEqual([5, 12, 5, 0]);
    expect(ids(graph.nodes.filter((n) => n.kind === 'table'))).toEqual(['table:cashiers', 'table:members', 'table:order_items', 'table:orders', 'table:products']);
  });

  it('links includes, calls and queries', () => {
    expect(ids(graph.edges)).toEqual(
      [
        'include:file:index.php->file:db.php',
        'include:file:index.php->file:receipt.php',
        'call:file:index.php->fn:db.php#db_fetch_all',
        'call:file:index.php->fn:receipt.php#format_money',
        'query:file:index.php->table:cashiers',
        'query:file:index.php->table:products',
        'call:fn:db.php#db_fetch_all->fn:db.php#db_query',
        'call:fn:db.php#find_product->fn:db.php#db_fetch_all',
        'call:fn:db.php#find_member->fn:db.php#db_fetch_all',
        'query:fn:db.php#find_product->table:products',
        'query:fn:db.php#find_member->table:members',
        'include:file:checkout.php->file:db.php',
        'include:file:checkout.php->file:discount_rules.php',
        'include:file:checkout.php->file:receipt.php',
        'call:file:checkout.php->fn:db.php#find_product',
        'call:file:checkout.php->fn:db.php#find_member',
        'call:file:checkout.php->fn:discount_rules.php#calculate_totals',
        'call:file:checkout.php->fn:db.php#db_query',
        'call:file:checkout.php->fn:receipt.php#print_receipt',
        'query:file:checkout.php->table:orders',
        'query:file:checkout.php->table:order_items',
        'query:file:checkout.php->table:products',
        'query:file:checkout.php->table:members',
        'call:fn:discount_rules.php#cart_subtotal->fn:discount_rules.php#line_total',
        'call:fn:discount_rules.php#calculate_totals->fn:discount_rules.php#cart_subtotal',
        'call:fn:discount_rules.php#calculate_totals->fn:discount_rules.php#member_discount',
        'call:fn:discount_rules.php#calculate_totals->fn:discount_rules.php#calculate_tax',
        'call:fn:receipt.php#print_receipt->fn:receipt.php#format_money',
      ].sort(),
    );
  });

  it('counts repeated use of the same link as weight', () => {
    expect(edgeOf(graph, 'call:file:checkout.php->fn:db.php#db_query').weight).toBe(4);
    expect(edgeOf(graph, 'call:fn:receipt.php#print_receipt->fn:receipt.php#format_money').weight).toBe(5);
    expect(edgeOf(graph, 'call:file:index.php->fn:db.php#db_fetch_all').weight).toBe(2);
    expect(edgeOf(graph, 'include:file:index.php->file:db.php').weight).toBe(1);
  });

  it('marks every table written with unescaped input as a critical sink', () => {
    for (const table of ['cashiers', 'products', 'members', 'orders', 'order_items']) {
      expect(nodeOf(graph, tableNodeId(table))).toMatchObject({ kind: 'table', label: table, file: null, riskTier: 'critical', sink: true });
    }
    expect(nodeOf(graph, 'table:products').metrics).toEqual({ fanIn: 3, fanOut: 0 });
    expect(nodeOf(graph, 'table:members').metrics).toEqual({ fanIn: 2, fanOut: 0 });
    expect(nodeOf(graph, 'table:cashiers').metrics).toEqual({ fanIn: 1, fanOut: 0 });
  });

  it('rates each function by the findings inside it', () => {
    const tier = (name: string, path: string) => nodeOf(graph, functionNodeId(path, name)).riskTier;
    expect(tier('find_product', 'db.php')).toBe('critical');
    expect(tier('find_member', 'db.php')).toBe('critical');
    expect(tier('db_query', 'db.php')).toBe('medium');
    expect(tier('db_fetch_all', 'db.php')).toBe('low');
    expect(tier('member_discount', 'discount_rules.php')).toBe('medium');
    expect(tier('print_receipt', 'receipt.php')).toBe('high');
    expect(tier('format_money', 'receipt.php')).toBe('low');
    expect(nodeOf(graph, 'fn:db.php#find_product').metrics).toEqual({ loc: 7, complexity: 2, findings: 1, critical: 1, fanIn: 1, fanOut: 2 });
    expect(nodeOf(graph, 'fn:receipt.php#print_receipt').metrics).toEqual({ loc: 27, complexity: 4, findings: 4, critical: 0, fanIn: 1, fanOut: 1 });
  });

  it('has no circular dependency', () => {
    expect(graph.cycles).toEqual([]);
    expect(graph.edges.some((e) => e.circular)).toBe(false);
  });

  it('filters down to the risky part, the data sinks or the tightly coupled files', () => {
    expect(size(pos(), 'all')).toEqual([22, 28]);
    expect(ids(filterGraph(graph, 'high-risk').nodes)).toEqual(
      [
        'file:index.php',
        'file:db.php',
        'fn:db.php#find_product',
        'fn:db.php#find_member',
        'file:checkout.php',
        'file:receipt.php',
        'fn:receipt.php#print_receipt',
        'table:cashiers',
        'table:products',
        'table:members',
        'table:orders',
        'table:order_items',
      ].sort(),
    );
    expect(size(pos(), 'high-risk')).toEqual([12, 15]);
    // sinks: the five tables, whatever writes to them, and the file box around a writing function
    expect(ids(filterGraph(graph, 'sinks').nodes.filter((n) => n.kind !== 'table'))).toEqual(
      ['file:index.php', 'file:db.php', 'fn:db.php#find_product', 'fn:db.php#find_member', 'file:checkout.php'].sort(),
    );
    expect(size(pos(), 'sinks')).toEqual([10, 12]);
    // coupling: checkout.php is the only file tied to three others
    expect(ids(filterGraph(graph, 'coupling').nodes)).toEqual(
      [
        'file:checkout.php',
        'file:db.php',
        'file:discount_rules.php',
        'file:receipt.php',
        'fn:db.php#find_product',
        'fn:db.php#find_member',
        'fn:db.php#db_query',
        'fn:discount_rules.php#calculate_totals',
        'fn:receipt.php#print_receipt',
      ].sort(),
    );
    expect(size(pos(), 'coupling')).toEqual([9, 8]);
  });
});

describe('dependency graph of Classic Order Portal (jQuery)', () => {
  const graph = portal().graph;

  it('has files, functions and the two external systems the page talks to', () => {
    expect(graph.nodes).toHaveLength(18);
    expect([count(graph, 'file'), count(graph, 'function'), count(graph, 'table'), count(graph, 'external')]).toEqual([4, 12, 0, 2]);
    expect(nodeOf(graph, 'ext:dom')).toMatchObject({ kind: 'external', label: 'Browser DOM', riskTier: 'high', sink: true, metrics: { fanIn: 4, fanOut: 0 } });
    expect(nodeOf(graph, 'ext:http')).toMatchObject({ kind: 'external', label: 'HTTP API', riskTier: 'low', sink: false, metrics: { fanIn: 1, fanOut: 0 } });
    expect(graph.edges).toHaveLength(23);
  });

  it('detects the circular dependency between cart.js and dom_render.js', () => {
    expect(graph.cycles).toEqual([['cart.js', 'dom_render.js']]);
    expect(ids(graph.edges.filter((e) => e.circular))).toEqual(
      [
        'call:fn:cart.js#addToCart->fn:dom_render.js#renderCart',
        'call:fn:cart.js#removeFromCart->fn:dom_render.js#renderCart',
        'call:fn:cart.js#clearCart->fn:dom_render.js#renderCart',
        'state:fn:dom_render.js#renderCart->file:cart.js',
        'call:fn:dom_render.js#renderCart->fn:cart.js#removeFromCart',
      ].sort(),
    );
  });

  it('links shared global state and I/O, not only calls', () => {
    expect(edgeOf(graph, 'state:file:app.js->file:cart.js')).toMatchObject({ kind: 'state', weight: 11, circular: false });
    expect(edgeOf(graph, 'io:file:app.js->ext:dom')).toMatchObject({ kind: 'io', weight: 16 });
    expect(edgeOf(graph, 'io:file:app.js->ext:http')).toMatchObject({ kind: 'io', weight: 4 });
    expect(edgeOf(graph, 'call:file:app.js->fn:dom_render.js#showMessage').weight).toBe(8);
    expect(edgeOf(graph, 'io:fn:dom_render.js#renderCart->ext:dom').weight).toBe(16);
    expect(ids(graph.edges.filter((e) => e.source === 'fn:pricing.js#calcOrderTotal'))).toEqual(
      [
        'call:fn:pricing.js#calcOrderTotal->fn:pricing.js#calcSubtotal',
        'call:fn:pricing.js#calcOrderTotal->fn:pricing.js#calcPromoDiscount',
        'call:fn:pricing.js#calcOrderTotal->fn:pricing.js#calcShipping',
      ].sort(),
    );
    // pricing.js is a leaf: nothing in it reaches out to another file
    expect(graph.edges.filter((e) => e.source.includes('pricing.js') && !e.target.includes('pricing.js'))).toEqual([]);
  });

  it('applies the filters', () => {
    expect(size(portal(), 'all')).toEqual([18, 23]);
    expect(ids(filterGraph(graph, 'high-risk').nodes)).toEqual(
      ['file:app.js', 'file:dom_render.js', 'fn:dom_render.js#renderCart', 'fn:dom_render.js#showMessage', 'fn:dom_render.js#renderOrderHistory', 'ext:dom'].sort(),
    );
    expect(size(portal(), 'high-risk')).toEqual([6, 7]);
    expect(size(portal(), 'sinks')).toEqual([6, 7]);
    expect(size(portal(), 'coupling')).toEqual([11, 13]);
    const coupling = filterGraph(graph, 'coupling');
    expect(coupling.edges.filter((e) => e.circular)).toHaveLength(5);
    expect(coupling.nodes.some((n) => n.kind === 'external')).toBe(false);
  });
});

describe('dependency graph of Payroll Batch (Python 2)', () => {
  const graph = payroll().graph;

  it('has files, functions, tables and the shell and file system the batch touches', () => {
    expect(graph.nodes).toHaveLength(28);
    expect([count(graph, 'file'), count(graph, 'function'), count(graph, 'table'), count(graph, 'external')]).toEqual([4, 20, 2, 2]);
    expect(graph.edges).toHaveLength(26);
    expect(graph.cycles).toEqual([]);
  });

  it('separates the table reached with unescaped input from the one read by a fixed query', () => {
    expect(nodeOf(graph, 'table:adjustments')).toMatchObject({ riskTier: 'critical', sink: true });
    expect(nodeOf(graph, 'table:employees')).toMatchObject({ riskTier: 'low', sink: false });
    expect(edgeOf(graph, 'query:fn:run_payroll.py#load_adjustments->table:adjustments').kind).toBe('query');
    expect(edgeOf(graph, 'query:fn:run_payroll.py#main->table:employees').kind).toBe('query');
  });

  it('marks the shell as a sink and the file system as plain I/O', () => {
    expect(nodeOf(graph, 'ext:shell')).toMatchObject({ label: 'OS shell', riskTier: 'high', sink: true });
    expect(nodeOf(graph, 'ext:fs')).toMatchObject({ label: 'File system', riskTier: 'low', sink: false });
    expect(edgeOf(graph, 'io:fn:export_csv.py#archive_export->ext:shell').weight).toBe(1);
    expect(edgeOf(graph, 'io:fn:export_csv.py#export_payslips->ext:fs').weight).toBe(2);
  });

  it('resolves imports and calls across modules', () => {
    expect(ids(graph.edges.filter((e) => e.kind === 'include'))).toEqual(
      ['include:file:run_payroll.py->file:export_csv.py', 'include:file:run_payroll.py->file:overtime.py', 'include:file:run_payroll.py->file:tax_calc.py'].sort(),
    );
    expect(ids(graph.edges.filter((e) => e.source === 'fn:run_payroll.py#gross_pay'))).toEqual(
      [
        'call:fn:run_payroll.py#gross_pay->fn:overtime.py#overtime_pay',
        'call:fn:run_payroll.py#gross_pay->fn:overtime.py#attendance_bonus',
        'call:fn:run_payroll.py#gross_pay->fn:overtime.py#meal_allowance',
      ].sort(),
    );
    expect(ids(graph.edges.filter((e) => e.source === 'fn:run_payroll.py#main' && e.kind === 'call'))).toEqual(
      [
        'call:fn:run_payroll.py#main->fn:run_payroll.py#process_employee',
        'call:fn:run_payroll.py#main->fn:export_csv.py#build_row',
        'call:fn:run_payroll.py#main->fn:export_csv.py#export_payslips',
        'call:fn:run_payroll.py#main->fn:export_csv.py#archive_export',
      ].sort(),
    );
    expect(edgeOf(graph, 'call:fn:overtime.py#overtime_pay->fn:overtime.py#billable_ot_hours').weight).toBe(2);
    expect(edgeOf(graph, 'call:fn:export_csv.py#build_row->fn:export_csv.py#format_amount').weight).toBe(3);
  });

  it('applies the filters', () => {
    expect(size(payroll(), 'all')).toEqual([28, 26]);
    expect(ids(filterGraph(graph, 'high-risk').nodes)).toEqual(
      [
        'file:run_payroll.py',
        'fn:run_payroll.py#load_adjustments',
        'fn:run_payroll.py#apply_adjustments',
        'file:export_csv.py',
        'fn:export_csv.py#archive_export',
        'table:adjustments',
        'ext:shell',
      ].sort(),
    );
    expect(size(payroll(), 'high-risk')).toEqual([7, 3]);
    expect(size(payroll(), 'sinks')).toEqual([6, 3]);
    expect(size(payroll(), 'coupling')).toEqual([14, 13]);
  });
});

describe('dependency graph of pasted code', () => {
  it('custom starter: one file, one function, one table', () => {
    const graph = starter().graph;
    expect(ids(graph.nodes)).toEqual(['file:pasted.php', 'fn:pasted.php#shipping_fee', 'table:shipments']);
    expect(ids(graph.edges)).toEqual(['query:file:pasted.php->table:shipments']);
    expect(size(starter(), 'high-risk')).toEqual([2, 1]);
    expect(size(starter(), 'sinks')).toEqual([2, 1]);
    expect(size(starter(), 'coupling')).toEqual([0, 0]);
  });

  it('single files in each language', () => {
    const php = analyze('p', [file('fee.php', PHP_SNIPPET)]).graph;
    expect(ids(php.nodes)).toEqual(['file:fee.php', 'fn:fee.php#fee', 'table:users']);
    expect(ids(php.edges)).toEqual(['query:file:fee.php->table:users']);
    expect(nodeOf(php, 'table:users')).toMatchObject({ riskTier: 'critical', sink: true });

    const js = analyze('j', [file('total.js', JS_SNIPPET)]).graph;
    expect(ids(js.nodes)).toEqual(['ext:dom', 'file:total.js', 'fn:total.js#show', 'fn:total.js#total']);
    expect(ids(js.edges)).toEqual(['io:fn:total.js#show->ext:dom']);
    expect(nodeOf(js, 'ext:dom').sink).toBe(true);

    const py = analyze('y', [file('bonus.py', PY_SNIPPET)]).graph;
    expect(ids(py.nodes)).toEqual(['ext:shell', 'file:bonus.py', 'fn:bonus.py#bonus', 'fn:bonus.py#cleanup', 'fn:bonus.py#half']);
    expect(ids(py.edges)).toEqual(['io:fn:bonus.py#cleanup->ext:shell']);
    expect(nodeOf(py, 'ext:shell').sink).toBe(true);
  });

  it('finds a cycle built from PHP includes', () => {
    const a = analyze('cycle', [file('a.php', "<?php\ninclude 'b.php';\nfunction fa() { return 1; }\n"), file('b.php', "<?php\nrequire_once 'a.php';\nfunction fb() { return 2; }\n")]);
    expect(a.graph.cycles).toEqual([['a.php', 'b.php']]);
    expect(edgeOf(a.graph, 'include:file:a.php->file:b.php').circular).toBe(true);
    expect(edgeOf(a.graph, 'include:file:b.php->file:a.php').circular).toBe(true);
    expect(a.files.map((f) => [f.fanIn, f.fanOut])).toEqual([
      [1, 1],
      [1, 1],
    ]);
  });

  it('finds a cycle built from calls between JavaScript files', () => {
    const a = analyze('cycle', [
      file('a.js', 'function ping(n) {\n  return n > 0 ? pong(n - 1) : 0;\n}\n'),
      file('b.js', 'function pong(n) {\n  return n > 0 ? ping(n - 1) : 0;\n}\n'),
      file('c.js', 'function start() {\n  return ping(3);\n}\n'),
    ]);
    expect(a.graph.cycles).toEqual([['a.js', 'b.js']]);
    expect(ids(a.graph.edges)).toEqual(['call:fn:a.js#ping->fn:b.js#pong', 'call:fn:b.js#pong->fn:a.js#ping', 'call:fn:c.js#start->fn:a.js#ping']);
    expect(a.graph.edges.map((e) => [e.id, e.circular]).filter((x) => x[1]).map((x) => x[0]).sort()).toEqual(['call:fn:a.js#ping->fn:b.js#pong', 'call:fn:b.js#pong->fn:a.js#ping']);
  });

  it('finds a cycle built from Python imports', () => {
    const a = analyze('cycle', [
      file('a.py', 'import b\n\ndef fa():\n    return 1\n'),
      file('b.py', 'from a import fa\n\ndef fb():\n    return fa()\n'),
    ]);
    expect(a.graph.cycles).toEqual([['a.py', 'b.py']]);
  });

  it('charges three health points per cycle', () => {
    const body = (other: string) => `<?php\ninclude '${other}';\n$x = 1;\n`;
    const looped = analyze('looped', [file('a.php', body('b.php')), file('b.php', body('a.php'))]);
    const straight = analyze('straight', [file('a.php', body('b.php')), file('b.php', '<?php\n$x = 1;\n$y = 2;\n')]);
    expect(looped.graph.cycles).toHaveLength(1);
    expect(straight.graph.cycles).toHaveLength(0);
    const mean = (a: ProjectAnalysis) => a.files.reduce((sum, f) => sum + f.healthScore * f.loc, 0) / a.files.reduce((sum, f) => sum + f.loc, 0);
    expect(Math.abs(looped.healthScore - (mean(looped) - 3))).toBeLessThanOrEqual(0.5);
    expect(Math.abs(straight.healthScore - mean(straight))).toBeLessThanOrEqual(0.5);
  });

  it('does not treat a recursive function as a dependency on itself', () => {
    const a = analyze('rec', [file('a.js', 'function fact(n) {\n  return n <= 1 ? 1 : n * fact(n - 1);\n}\n')]);
    expect(a.graph.edges).toEqual([]);
    expect(a.graph.cycles).toEqual([]);
  });

  it('does not link files of a mixed-language project that merely share a function name', () => {
    const a = analyze('mixed', [file('fee.php', PHP_SNIPPET), file('total.js', JS_SNIPPET), file('bonus.py', PY_SNIPPET)]);
    expect(a.graph.cycles).toEqual([]);
    expect(a.graph.edges.filter((e) => e.kind === 'include' || e.kind === 'call' || e.kind === 'state')).toEqual([]);
    expect(a.files.map((f) => [f.fanIn, f.fanOut])).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
  });

  it('is empty for an empty project', () => {
    expect(analyze('empty', []).graph).toEqual({ nodes: [], edges: [], cycles: [] });
  });
});

describe('graph invariants', () => {
  it('every edge joins two existing nodes, once, and never a node to itself', () => {
    for (const project of ALL_PROJECTS) {
      const { graph } = analysisOf(project);
      const known = new Set(graph.nodes.map((n) => n.id));
      expect(known.size, project.id).toBe(graph.nodes.length);
      expect(new Set(graph.edges.map((e) => e.id)).size, project.id).toBe(graph.edges.length);
      for (const e of graph.edges) {
        expect(known.has(e.source), e.id).toBe(true);
        expect(known.has(e.target), e.id).toBe(true);
        expect(e.source).not.toBe(e.target);
        expect(e.id).toBe(`${e.kind}:${e.source}->${e.target}`);
        expect(e.weight).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('gives each edge kind the right kind of target', () => {
    for (const project of ALL_PROJECTS) {
      const { graph } = analysisOf(project);
      const kind = new Map(graph.nodes.map((n) => [n.id, n.kind]));
      for (const e of graph.edges) {
        const target = kind.get(e.target);
        expect(['file', 'function']).toContain(kind.get(e.source));
        if (e.kind === 'include' || e.kind === 'state') expect(target, e.id).toBe('file');
        if (e.kind === 'call') expect(target, e.id).toBe('function');
        if (e.kind === 'query') expect(target, e.id).toBe('table');
        if (e.kind === 'io') expect(target, e.id).toBe('external');
      }
    }
  });

  it('mirrors the analysis: one node per file, function and table, with the same numbers', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      for (const f of a.files) {
        const node = nodeOf(a.graph, fileNodeId(f.path));
        expect(node).toMatchObject({ kind: 'file', label: f.path, file: f.path, riskTier: f.riskTier, sink: false });
        expect(node.metrics).toEqual({
          loc: f.loc,
          complexity: f.complexity,
          findings: f.findings.length,
          critical: f.findings.filter((x) => x.severity === 'critical').length,
          fanIn: f.fanIn,
          fanOut: f.fanOut,
        });
        for (const fn of f.functions) {
          const fnNode = nodeOf(a.graph, functionNodeId(f.path, fn.name));
          expect(fnNode).toMatchObject({ kind: 'function', label: `${fn.name}()`, file: f.path });
          expect(fnNode.metrics.loc).toBe(fn.loc);
          expect(fnNode.metrics.complexity).toBe(fn.complexity);
          expect(fnNode.metrics.fanIn).toBe(a.graph.edges.filter((e) => e.target === fnNode.id).length);
          expect(fnNode.metrics.fanOut).toBe(a.graph.edges.filter((e) => e.source === fnNode.id).length);
          // a function carries the severity of the worst finding inside its own lines
          const own = f.findings.filter((x) => x.line >= fn.line && x.line <= fn.endLine);
          const worst = own.reduce((rank, x) => Math.max(rank, tierRank(x.severity)), 0);
          expect(tierRank(fnNode.riskTier), fnNode.id).toBe(worst);
          expect(fnNode.metrics.findings).toBe(own.length);
        }
      }
      const tables = [...new Set(a.files.flatMap((f) => f.tables))];
      expect(ids(a.graph.nodes.filter((n) => n.kind === 'table'))).toEqual(tables.map(tableNodeId).sort());
      expect(a.totals.tables).toBe(tables.length);
    }
  });

  it('counts file coupling in files, not in links', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      const owner = new Map(a.graph.nodes.map((n) => [n.id, n.file]));
      for (const f of a.files) {
        const out = new Set<string>();
        const into = new Set<string>();
        for (const e of a.graph.edges) {
          const from = owner.get(e.source);
          const to = owner.get(e.target);
          if (!from || !to || from === to) continue;
          if (from === f.path) out.add(to);
          if (to === f.path) into.add(from);
        }
        expect([f.fanIn, f.fanOut], f.path).toEqual([into.size, out.size]);
      }
    }
  });

  it('flags an edge as circular exactly when both files sit in the same cycle', () => {
    for (const project of ALL_PROJECTS) {
      const { graph } = analysisOf(project);
      const owner = new Map(graph.nodes.map((n) => [n.id, n.file]));
      const component = new Map<string, number>();
      graph.cycles.forEach((cycle, i) => cycle.forEach((path) => component.set(path, i)));
      for (const e of graph.edges) {
        const from = owner.get(e.source);
        const to = owner.get(e.target);
        const expected = Boolean(from && to && from !== to && component.has(from) && component.get(from) === component.get(to));
        expect(e.circular, e.id).toBe(expected);
      }
    }
  });

  it('only uses the documented external systems', () => {
    const known = Object.values(EXTERNAL_SYSTEMS).map((x) => x.id);
    expect(known).toEqual(['ext:http', 'ext:dom', 'ext:shell', 'ext:fs']);
    for (const project of ALL_PROJECTS) {
      for (const n of analysisOf(project).graph.nodes.filter((x) => x.kind === 'external')) {
        expect(known).toContain(n.id);
        expect(n.metrics.fanIn).toBeGreaterThan(0);
      }
    }
  });

  it('is built identically on every run', () => {
    for (const project of ALL_PROJECTS) expect(analyzeProject(project).graph).toEqual(analysisOf(project).graph);
  });
});

describe('filterGraph', () => {
  it('returns the graph itself for "all" and a consistent subgraph otherwise', () => {
    for (const project of ALL_PROJECTS) {
      const { graph } = analysisOf(project);
      expect(filterGraph(graph, 'all')).toBe(graph);
      for (const mode of ['high-risk', 'sinks', 'coupling'] as const) {
        const sub = filterGraph(graph, mode);
        const kept = new Set(sub.nodes.map((n) => n.id));
        expect(sub.cycles).toEqual(graph.cycles);
        for (const n of sub.nodes) {
          expect(graph.nodes).toContain(n);
          // a function is never shown without its file box
          if (n.kind === 'function' && n.file) expect(kept.has(fileNodeId(n.file)), `${mode} ${n.id}`).toBe(true);
        }
        for (const e of sub.edges) {
          expect(graph.edges).toContain(e);
          expect(kept.has(e.source) && kept.has(e.target), `${mode} ${e.id}`).toBe(true);
        }
      }
    }
  });

  it('"sinks" keeps every sink and every node that writes to one', () => {
    for (const project of ALL_PROJECTS) {
      const { graph } = analysisOf(project);
      const sub = filterGraph(graph, 'sinks');
      const kept = new Set(sub.nodes.map((n) => n.id));
      const sinks = new Set(graph.nodes.filter((n) => n.sink).map((n) => n.id));
      for (const id of sinks) expect(kept.has(id)).toBe(true);
      for (const e of graph.edges.filter((x) => sinks.has(x.target))) expect(kept.has(e.source), e.id).toBe(true);
      expect(sub.nodes.filter((n) => n.kind === 'table' || n.kind === 'external').every((n) => n.sink)).toBe(true);
    }
  });

  it('"high-risk" keeps high and critical nodes, plus the file box of a kept function', () => {
    for (const project of ALL_PROJECTS) {
      const { graph } = analysisOf(project);
      const sub = filterGraph(graph, 'high-risk');
      const risky = graph.nodes.filter((n) => tierRank(n.riskTier) >= 2);
      for (const n of risky) expect(sub.nodes).toContain(n);
      for (const n of sub.nodes.filter((x) => tierRank(x.riskTier) < 2)) {
        expect(n.kind).toBe('file');
        expect(sub.nodes.some((x) => x.kind === 'function' && x.file === n.file)).toBe(true);
      }
    }
  });

  it('"coupling" shows only relations between files', () => {
    for (const project of ALL_PROJECTS) {
      const sub = filterGraph(analysisOf(project).graph, 'coupling');
      const owner = new Map(sub.nodes.map((n) => [n.id, n.file]));
      expect(sub.nodes.every((n) => n.kind === 'file' || n.kind === 'function')).toBe(true);
      expect(sub.edges.every((e) => e.kind === 'include' || e.kind === 'call' || e.kind === 'state')).toBe(true);
      expect(sub.edges.every((e) => owner.get(e.source) && owner.get(e.target))).toBe(true);
    }
  });
});

describe('findCycles', () => {
  it('returns nothing for a tree or an empty project', () => {
    expect(findCycles(new Map())).toEqual([]);
    expect(findCycles(deps({ a: ['b', 'c'], b: ['d'], c: ['d'], d: [] }))).toEqual([]);
  });

  it('finds a two-file and a three-file cycle', () => {
    expect(findCycles(deps({ a: ['b'], b: ['a'] }))).toEqual([['a', 'b']]);
    expect(findCycles(deps({ a: ['b'], b: ['c'], c: ['a'] }))).toEqual([['a', 'b', 'c']]);
  });

  it('reports separate cycles separately and overlapping ones as one group', () => {
    expect(findCycles(deps({ a: ['b'], b: ['a'], c: ['d'], d: ['c'], e: ['a', 'c'] }))).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
    // a <-> b and b <-> c share b: one strongly connected group
    expect(findCycles(deps({ a: ['b'], b: ['a', 'c'], c: ['b'] }))).toEqual([['a', 'b', 'c']]);
  });

  it('ignores a file that depends on itself and files that only lead into a cycle', () => {
    expect(findCycles(deps({ a: ['a'] }))).toEqual([]);
    expect(findCycles(deps({ entry: ['a'], a: ['b'], b: ['a'], leaf: [] }))).toEqual([['a', 'b']]);
  });

  it('copes with dependencies on files that are not in the map', () => {
    expect(findCycles(deps({ a: ['missing'] }))).toEqual([]);
  });

  it('orders files inside a cycle and cycles among themselves', () => {
    expect(findCycles(deps({ z: ['y'], y: ['z'], b: ['a'], a: ['b'] }))).toEqual([
      ['a', 'b'],
      ['y', 'z'],
    ]);
  });
});

describe('map layout', () => {
  const place = (a: ProjectAnalysis) => {
    const layout = layoutGraph(a.graph);
    const at = (id: string) => {
      const found = layout.nodes.find((n) => n.node.id === id);
      if (!found) throw new Error(`Node ${id} was not placed`);
      return found;
    };
    return { layout, at };
  };

  it('places every node exactly once', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      const { layout } = place(a);
      expect(layout.nodes.map((n) => n.node.id).sort()).toEqual(ids(a.graph.nodes));
      expect(layout.edges.map((e) => e.edge.id).sort()).toEqual(ids(a.graph.edges));
    }
  });

  it('puts entry points on the left, the files they use next, and sinks in the last column', () => {
    const { at } = place(pos());
    const column = FILE_WIDTH + 150;
    expect(at('file:index.php').x).toBe(0);
    expect(at('file:checkout.php').x).toBe(0);
    expect(at('file:db.php').x).toBe(column);
    expect(at('file:discount_rules.php').x).toBe(column);
    expect(at('file:receipt.php').x).toBe(column);
    for (const table of ['cashiers', 'products', 'members', 'orders', 'order_items']) {
      expect(at(tableNodeId(table))).toMatchObject({ x: 2 * column, width: SINK_WIDTH, height: SINK_HEIGHT, parent: null });
    }
  });

  it('sizes a file box by the number of functions and centres the shorter columns', () => {
    const { at } = place(pos());
    // header 40 + n rows of 28 + (n - 1) gaps of 6 + padding 12
    expect(at('file:index.php').height).toBe(FILE_HEADER);
    expect(at('file:db.php').height).toBe(182);
    expect(at('file:discount_rules.php').height).toBe(250);
    expect(at('file:receipt.php').height).toBe(114);
    // second column: 182 + 250 + 114 + 2 gaps of 28 = 602 tall, starts at the top
    expect([at('file:db.php').y, at('file:discount_rules.php').y, at('file:receipt.php').y]).toEqual([0, 210, 488]);
    // first column: 40 + 28 + 40 = 108 tall, centred against 602
    expect([at('file:index.php').y, at('file:checkout.php').y]).toEqual([247, 315]);
    // sinks: 5 * 36 + 4 * 28 = 292 tall, centred against 602
    const sinkYs = ['cashiers', 'products', 'members', 'orders', 'order_items'].map((t) => at(tableNodeId(t)).y).sort((x, y) => x - y);
    expect(sinkYs).toEqual([155, 219, 283, 347, 411]);
  });

  it('places functions inside their file box, one row each', () => {
    const { at } = place(pos());
    const rows = ['db_query', 'db_fetch_all', 'find_product', 'find_member'].map((name) => at(functionNodeId('db.php', name)));
    expect(rows.map((r) => r.parent)).toEqual(['file:db.php', 'file:db.php', 'file:db.php', 'file:db.php']);
    expect(rows.map((r) => r.y)).toEqual([40, 74, 108, 142]);
    expect(rows.every((r) => r.x === 26 && r.width === 226 && r.height === FUNCTION_HEIGHT)).toBe(true);
    for (const project of ALL_PROJECTS) {
      const { layout } = place(analysisOf(project));
      for (const n of layout.nodes.filter((x) => x.parent !== null)) {
        const box = layout.nodes.find((x) => x.node.id === n.parent)!;
        expect(n.node.kind).toBe('function');
        expect(n.x + n.width).toBeLessThanOrEqual(box.width);
        expect(n.y + n.height).toBeLessThanOrEqual(box.height);
      }
    }
  });

  it('keeps the two files of a cycle in the same column', () => {
    const { at } = place(portal());
    const column = FILE_WIDTH + 150;
    expect(at('file:app.js').x).toBe(0);
    expect(at('file:cart.js').x).toBe(column);
    expect(at('file:dom_render.js').x).toBe(column);
    expect(at('file:pricing.js').x).toBe(2 * column);
    expect(at('ext:dom').x).toBe(3 * column);
    expect(at('ext:http').x).toBe(3 * column);
  });

  it('lists tables before external systems, each group alphabetically', () => {
    const { at } = place(payroll());
    const order = ['table:adjustments', 'table:employees', 'ext:fs', 'ext:shell'];
    const ys = order.map((id) => at(id).y);
    expect(ys).toEqual([...ys].sort((x, y) => x - y));
    expect(new Set(ys).size).toBe(4);
  });

  it('never overlaps two boxes of the same column', () => {
    for (const project of ALL_PROJECTS) {
      const { layout } = place(analysisOf(project));
      const top = layout.nodes.filter((n) => n.parent === null);
      for (const a of top) {
        for (const b of top) {
          if (a === b || a.x !== b.x) continue;
          expect(a.y + a.height <= b.y || b.y + b.height <= a.y, `${a.node.id} / ${b.node.id}`).toBe(true);
        }
        expect(a.y).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('marks edges that stay inside one file', () => {
    const { layout } = place(pos());
    const internal = layout.edges.filter((e) => e.internal).map((e) => e.edge.id);
    expect(internal).toContain('call:fn:db.php#find_product->fn:db.php#db_fetch_all');
    expect(internal).toContain('call:fn:receipt.php#print_receipt->fn:receipt.php#format_money');
    expect(internal).not.toContain('call:file:checkout.php->fn:db.php#db_query');
    expect(internal).not.toContain('query:fn:db.php#find_product->table:products');
    expect(internal).toHaveLength(8);
  });

  it('lays out filtered graphs and the empty graph', () => {
    for (const project of ALL_PROJECTS) {
      for (const mode of ['high-risk', 'sinks', 'coupling'] as const) {
        const sub = filterGraph(analysisOf(project).graph, mode);
        const layout = layoutGraph(sub);
        expect(layout.nodes.map((n) => n.node.id).sort(), `${project.id} ${mode}`).toEqual(ids(sub.nodes));
        expect(layout.edges).toHaveLength(sub.edges.length);
      }
    }
    expect(layoutGraph({ nodes: [], edges: [], cycles: [] })).toEqual({ nodes: [], edges: [] });
  });

  it('drops a function whose file is not part of the graph, together with its edges', () => {
    const graph = pos().graph;
    const partial: DependencyGraph = { nodes: graph.nodes.filter((n) => n.id !== 'file:db.php'), edges: graph.edges.filter((e) => !e.id.includes('file:db.php')), cycles: [] };
    const layout = layoutGraph(partial);
    expect(layout.nodes.some((n) => n.node.file === 'db.php')).toBe(false);
    expect(layout.edges.some((e) => e.edge.source.includes('db.php') || e.edge.target.includes('db.php'))).toBe(false);
  });
});
