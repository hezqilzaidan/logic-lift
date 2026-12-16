import { describe, expect, it } from 'vitest';
import { builtinProjects, payrollProject, portalProject, posProject } from '@/data/fixtures';
import { CATALOG, SEVERITY_WEIGHT, analyzeProject, maxTier, tierOf, tierRank } from '@/lib/analyzer';
import type { FileAnalysis, FunctionInfo, ProjectAnalysis, RiskTier } from '@/lib/types';
import { ALL_PROJECTS, analysisOf, fileOf, payroll, portal, pos, signatures, starter } from './helpers';

const fn = (analysis: ProjectAnalysis, path: string, name: string): FunctionInfo => {
  const found = fileOf(analysis, path).functions.find((f) => f.name === name);
  if (!found) throw new Error(`No function ${name} in ${path}`);
  return found;
};

type Row = [path: string, loc: number, complexity: number, maxDepth: number, fanIn: number, fanOut: number, risk: number, tier: RiskTier];

const metrics = (f: FileAnalysis): Row => [f.path, f.loc, f.complexity, f.maxDepth, f.fanIn, f.fanOut, f.riskScore, f.riskTier];

describe('project totals', () => {
  it('POS Cashier (PHP 5)', () => {
    const a = pos();
    expect(a.totals).toEqual({
      files: 5,
      loc: 237,
      functions: 12,
      findings: 37,
      bySeverity: { critical: 9, high: 11, medium: 13, low: 4 },
      byCategory: {
        'sql-injection': 8,
        xss: 10,
        'weak-crypto': 1,
        'unvalidated-input': 6,
        secret: 1,
        complexity: 3,
        'mixed-concerns': 1,
        'deprecated-api': 2,
        'global-state': 1,
        'magic-number': 3,
        'dead-code': 1,
      },
      security: 26,
      debt: 11,
      rules: 18,
      tables: 5,
      unparsed: 0,
    });
    expect(a).toMatchObject({ healthScore: 31, riskTier: 'high', complexity: 37 });
  });

  it('Classic Order Portal (jQuery)', () => {
    const a = portal();
    expect(a.totals).toEqual({
      files: 4,
      loc: 224,
      functions: 12,
      findings: 19,
      bySeverity: { critical: 2, high: 3, medium: 10, low: 4 },
      byCategory: {
        secret: 1,
        'code-injection': 1,
        'unvalidated-input': 1,
        xss: 3,
        'callback-nesting': 3,
        'deprecated-api': 1,
        'global-state': 5,
        'magic-number': 3,
        'dead-code': 1,
      },
      security: 6,
      debt: 13,
      rules: 14,
      tables: 0,
      unparsed: 0,
    });
    expect(a).toMatchObject({ healthScore: 52, riskTier: 'high', complexity: 30 });
  });

  it('Payroll Batch (Python 2)', () => {
    const a = payroll();
    expect(a.totals).toEqual({
      files: 4,
      loc: 169,
      functions: 20,
      findings: 20,
      bySeverity: { critical: 4, high: 1, medium: 9, low: 6 },
      byCategory: {
        secret: 2,
        'sql-injection': 1,
        'code-injection': 1,
        'unvalidated-input': 1,
        'command-injection': 1,
        'deprecated-api': 6,
        'global-state': 2,
        'magic-number': 5,
        'dead-code': 1,
      },
      security: 6,
      debt: 14,
      rules: 35,
      tables: 2,
      unparsed: 0,
    });
    expect(a).toMatchObject({ healthScore: 49, riskTier: 'high', complexity: 24 });
  });

  it('custom workspace starter', () => {
    const a = starter();
    expect(a.totals).toEqual({
      files: 1,
      loc: 14,
      functions: 1,
      findings: 4,
      bySeverity: { critical: 1, high: 0, medium: 2, low: 1 },
      byCategory: { 'sql-injection': 1, 'unvalidated-input': 1, 'deprecated-api': 1, 'magic-number': 1 },
      security: 2,
      debt: 2,
      rules: 2,
      tables: 1,
      unparsed: 0,
    });
    expect(a).toMatchObject({ healthScore: 62, riskTier: 'high', complexity: 3 });
  });

  it('keeps the totals consistent with the per-file results', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      const findings = a.files.flatMap((f) => f.findings);
      expect(a.totals.files).toBe(project.files.length);
      expect(a.findings).toHaveLength(findings.length);
      expect(signatures(a.findings)).toEqual(signatures(findings));
      expect(a.totals.security + a.totals.debt).toBe(a.totals.findings);
      expect(Object.values(a.totals.bySeverity).reduce((x, y) => x + y, 0)).toBe(a.totals.findings);
      expect(Object.values(a.totals.byCategory).reduce((x, y) => x + (y ?? 0), 0)).toBe(a.totals.findings);
      expect(a.rules).toHaveLength(a.totals.rules);
      expect(a.complexity).toBe(a.files.reduce((sum, f) => sum + f.complexity, 0));
      expect(a.parsed.map((p) => p.path)).toEqual(project.files.map((f) => f.path));
    }
  });
});

describe('file metrics', () => {
  it('POS Cashier', () => {
    expect(pos().files.map(metrics)).toEqual<Row[]>([
      ['index.php', 55, 8, 2, 0, 2, 100, 'critical'],
      ['db.php', 39, 6, 1, 2, 0, 90, 'critical'],
      ['checkout.php', 46, 8, 2, 0, 3, 100, 'critical'],
      ['discount_rules.php', 65, 11, 1, 1, 0, 17, 'low'],
      ['receipt.php', 32, 4, 1, 2, 0, 53, 'high'],
    ]);
  });

  it('Order Portal', () => {
    expect(portal().files.map(metrics)).toEqual<Row[]>([
      ['app.js', 70, 6, 1, 0, 3, 82, 'critical'],
      ['cart.js', 63, 10, 2, 2, 1, 37, 'medium'],
      ['pricing.js', 58, 11, 1, 2, 0, 10, 'low'],
      ['dom_render.js', 33, 3, 1, 2, 2, 43, 'high'],
    ]);
  });

  it('Payroll Batch', () => {
    expect(payroll().files.map(metrics)).toEqual<Row[]>([
      ['run_payroll.py', 65, 9, 2, 0, 3, 100, 'critical'],
      ['tax_calc.py', 44, 8, 1, 1, 0, 8, 'low'],
      ['overtime.py', 38, 5, 1, 1, 0, 20, 'medium'],
      ['export_csv.py', 22, 2, 1, 1, 0, 44, 'high'],
    ]);
  });

  it('custom starter', () => {
    expect(starter().files.map(metrics)).toEqual<Row[]>([['pasted.php', 14, 3, 1, 0, 0, 38, 'high']]);
  });

  it('counts non-blank lines as LOC', () => {
    for (const project of builtinProjects) {
      const a = analysisOf(project);
      for (const source of project.files) {
        expect(fileOf(a, source.path).loc, source.path).toBe(source.content.split(/\r?\n/).filter((l) => l.trim() !== '').length);
      }
    }
  });

  it('resolves includes and imports to project files', () => {
    const resolved = (a: ProjectAnalysis, path: string) =>
      fileOf(a, path)
        .imports.map((i) => i.resolved)
        .filter((r): r is string => r !== null)
        .sort();
    expect(resolved(pos(), 'index.php')).toEqual(['db.php', 'receipt.php']);
    expect(resolved(pos(), 'checkout.php')).toEqual(['db.php', 'discount_rules.php', 'receipt.php']);
    expect(resolved(pos(), 'discount_rules.php')).toEqual([]);
    expect(resolved(payroll(), 'run_payroll.py')).toEqual(['export_csv.py', 'overtime.py', 'tax_calc.py']);
    // modules from outside the project stay unresolved
    expect(fileOf(payroll(), 'run_payroll.py').imports.filter((i) => i.resolved === null).map((i) => i.target).sort()).toEqual(['MySQLdb', 'sys']);
    expect(fileOf(payroll(), 'export_csv.py').imports.map((i) => [i.target, i.resolved])).toEqual([
      ['csv', null],
      ['os', null],
    ]);
  });

  it('lists the tables and queries of each file', () => {
    expect(fileOf(pos(), 'index.php').tables).toEqual(['cashiers', 'products']);
    expect(fileOf(pos(), 'db.php').tables).toEqual(['products', 'members']);
    expect(fileOf(pos(), 'checkout.php').tables).toEqual(['orders', 'order_items', 'products', 'members']);
    expect(fileOf(pos(), 'discount_rules.php').tables).toEqual([]);
    expect(fileOf(pos(), 'checkout.php').queries.map((q) => [q.line, q.operation, q.dynamic, q.tables])).toEqual([
      [39, 'insert', true, ['orders']],
      [46, 'insert', true, ['order_items']],
      [47, 'update', true, ['products']],
      [51, 'update', true, ['members']],
    ]);
    expect(fileOf(payroll(), 'run_payroll.py').queries.map((q) => [q.line, q.operation, q.dynamic, q.tables])).toEqual([
      [17, 'select', true, ['adjustments']],
      [63, 'select', false, ['employees']],
    ]);
    expect(portal().files.flatMap((f) => f.tables)).toEqual([]);
    expect(fileOf(starter(), 'pasted.php').queries).toMatchObject([{ line: 15, operation: 'select', dynamic: true, tables: ['shipments'] }]);
  });

  it('lists module-level state', () => {
    expect(fileOf(pos(), 'db.php').globals).toEqual(['conn']);
    expect(fileOf(pos(), 'discount_rules.php').globals).toEqual(['TAX_RATE', 'GOLD_DISCOUNT', 'SILVER_DISCOUNT', 'GOLD_MIN_SPEND', 'BULK_QTY_THRESHOLD', 'BULK_DISCOUNT']);
    expect(fileOf(portal(), 'cart.js').globals).toEqual(['cart', 'cartWeight', 'currentZone', 'appliedPromo', 'lastError']);
    expect(fileOf(portal(), 'pricing.js').globals).toEqual(['TAX_RATE', 'FREE_SHIPPING_MIN', 'promoCodes']);
    expect(fileOf(payroll(), 'run_payroll.py').globals).toEqual(['DB_PASSWORD', 'MIN_NET_PAY', 'total_processed', 'errors']);
  });
});

describe('functions', () => {
  it('finds every function with its parameters and line range', () => {
    const list = (a: ProjectAnalysis, path: string) => fileOf(a, path).functions.map((f) => `${f.name}(${f.params.join(',')}) ${f.line}-${f.endLine}`);
    expect(list(pos(), 'index.php')).toEqual([]);
    expect(list(pos(), 'db.php')).toEqual(['db_query(sql) 12-19', 'db_fetch_all(sql) 21-28', 'find_product(sku) 30-36', 'find_member(card_no) 38-44']);
    expect(list(pos(), 'discount_rules.php')).toEqual([
      'line_total(price,qty) 10-17',
      'cart_subtotal(items) 19-25',
      'member_discount(tier,subtotal) 27-41',
      'calculate_tax(amount) 43-48',
      'calculate_totals(items,tier) 50-63',
      'apply_ramadan_promo(subtotal) 66-71',
    ]);
    expect(list(pos(), 'receipt.php')).toEqual(['format_money(amount) 3-5', 'print_receipt(order_id,items,totals,member) 7-33']);
    expect(list(portal(), 'pricing.js')).toEqual([
      'calcSubtotal(items) 6-12',
      'calcShipping(subtotal,weightKg,zone) 14-29',
      'calcPromoDiscount(subtotal,code) 31-48',
      'calcOrderTotal(items,weightKg,zone,code) 50-62',
    ]);
    expect(list(portal(), 'cart.js')).toEqual([
      'findCartIndex(productId) 8-15',
      'addToCart(productId,name,price,qty,weight) 17-41',
      'removeFromCart(productId) 43-51',
      'clearCart() 53-58',
      'legacyExportCart() 61-68',
    ]);
    expect(list(payroll(), 'tax_calc.py')).toEqual([
      'annual_tax(annual_income) 10-26',
      'monthly_tax(gross_monthly) 29-31',
      'pension_contribution(base_salary) 34-39',
      'health_deduction(grade) 42-47',
      'net_pay(gross,base_salary,grade) 50-55',
    ]);
    expect(list(payroll(), 'export_csv.py')).toEqual([
      'format_amount(value) 9-10',
      'build_row(emp,pay) 13-14',
      'export_payslips(period,rows) 17-26',
      'archive_export(path) 29-31',
    ]);
    expect(list(starter(), 'pasted.php')).toEqual(['shipping_fee(weight,express) 3-12']);
  });

  it('measures cyclomatic complexity and nesting per function', () => {
    const shape = (f: FunctionInfo) => [f.loc, f.complexity, f.maxDepth];
    expect(shape(fn(pos(), 'discount_rules.php', 'member_discount'))).toEqual([15, 7, 1]);
    expect(shape(fn(pos(), 'discount_rules.php', 'calculate_totals'))).toEqual([14, 1, 0]);
    expect(shape(fn(portal(), 'cart.js', 'addToCart'))).toEqual([25, 6, 2]);
    expect(shape(fn(portal(), 'pricing.js', 'calcPromoDiscount'))).toEqual([18, 6, 1]);
    expect(shape(fn(payroll(), 'tax_calc.py', 'annual_tax'))).toEqual([17, 5, 1]);
    expect(shape(fn(payroll(), 'run_payroll.py', 'apply_adjustments'))).toEqual([9, 4, 2]);
    for (const project of ALL_PROJECTS) {
      for (const f of analysisOf(project).files.flatMap((x) => x.functions)) {
        expect(f.loc).toBe(f.endLine - f.line + 1);
        expect(f.complexity).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('records which project functions each function calls', () => {
    expect(fn(pos(), 'discount_rules.php', 'calculate_totals').calls).toEqual(['cart_subtotal', 'member_discount', 'calculate_tax']);
    expect(fn(pos(), 'db.php', 'find_product').calls).toEqual(['db_fetch_all']);
    expect(fn(portal(), 'pricing.js', 'calcOrderTotal').calls).toEqual(['calcSubtotal', 'calcPromoDiscount', 'calcShipping']);
    expect(fn(payroll(), 'run_payroll.py', 'process_employee').calls).toEqual(['gross_pay', 'load_adjustments', 'apply_adjustments', 'net_pay']);
    expect(fn(payroll(), 'tax_calc.py', 'net_pay').calls).toEqual(['monthly_tax', 'pension_contribution', 'health_deduction']);
    expect(fn(pos(), 'db.php', 'db_query').externalCalls).toEqual(['mysql_query', 'mysql_error']);
    expect(fn(payroll(), 'export_csv.py', 'archive_export').externalCalls).toEqual(['os.system']);
  });

  it('counts callers across the whole project', () => {
    expect(fn(pos(), 'db.php', 'db_query').callers).toBe(5);
    expect(fn(pos(), 'db.php', 'db_fetch_all').callers).toBe(4);
    expect(fn(pos(), 'receipt.php', 'format_money').callers).toBe(6);
    expect(fn(pos(), 'discount_rules.php', 'apply_ramadan_promo').callers).toBe(0);
    expect(fn(portal(), 'dom_render.js', 'showMessage').callers).toBe(8);
    expect(fn(portal(), 'dom_render.js', 'renderCart').callers).toBe(5);
    expect(fn(portal(), 'cart.js', 'legacyExportCart').callers).toBe(0);
    expect(fn(payroll(), 'export_csv.py', 'format_amount').callers).toBe(3);
    expect(fn(payroll(), 'overtime.py', 'billable_ot_hours').callers).toBe(2);
    expect(fn(payroll(), 'overtime.py', 'night_shift_premium').callers).toBe(0);
  });

  it('separates pure business logic from code with side effects', () => {
    const impure = (a: ProjectAnalysis) =>
      a.files
        .flatMap((f) => f.functions)
        .filter((f) => !f.pure)
        .map((f) => f.name);
    expect(impure(pos())).toEqual(['db_query', 'db_fetch_all', 'find_product', 'find_member', 'print_receipt']);
    expect(impure(portal())).toEqual(['addToCart', 'removeFromCart', 'clearCart', 'legacyExportCart', 'renderCart', 'showMessage', 'renderOrderHistory']);
    expect(impure(payroll())).toEqual(['load_adjustments', 'process_employee', 'main', 'export_payslips', 'archive_export']);
    expect(impure(starter())).toEqual([]);
  });

  it('explains why a function is not pure', () => {
    expect(fn(pos(), 'db.php', 'db_query').impureReason).toBe('calls external code: mysql_query, mysql_error');
    // impurity spreads to callers: find_product only calls db_fetch_all
    expect(fn(pos(), 'db.php', 'find_product').impureReason).toBe('calls db_fetch_all(), which has side effects');
    expect(fn(pos(), 'receipt.php', 'print_receipt').impureReason).toBe('writes output directly');
    expect(fn(portal(), 'cart.js', 'clearCart').impureReason).toBe('writes shared state: cart, cartWeight, appliedPromo');
    expect(fn(payroll(), 'run_payroll.py', 'process_employee').impureReason).toBe('writes shared state: total_processed');
    for (const project of ALL_PROJECTS) {
      for (const f of analysisOf(project).files.flatMap((x) => x.functions)) {
        expect(f.impureReason === null, `${f.file}:${f.name}`).toBe(f.pure);
      }
    }
  });
});

describe('risk scoring', () => {
  it('derives each file score from findings, complexity, coupling and unparsed code', () => {
    for (const project of ALL_PROJECTS) {
      for (const f of analysisOf(project).files) {
        const raw =
          f.findings.reduce((sum, x) => sum + SEVERITY_WEIGHT[x.severity], 0) +
          Math.min(20, f.complexity * 0.4) +
          (f.fanIn + f.fanOut) * 1.5 +
          f.unparsed * 3;
        const expected = Math.max(0, Math.min(100, raw));
        expect(Math.abs(f.riskScore - expected), f.path).toBeLessThanOrEqual(0.5);
        expect(Number.isInteger(f.riskScore)).toBe(true);
        expect(f.healthScore).toBe(100 - f.riskScore);
      }
    }
  });

  it('never rates a file with a critical finding below high', () => {
    // 38 points would be "medium" on the score alone
    expect(fileOf(starter(), 'pasted.php')).toMatchObject({ riskScore: 38, riskTier: 'high' });
    for (const project of ALL_PROJECTS) {
      for (const f of analysisOf(project).files) {
        const critical = f.findings.some((x) => x.severity === 'critical');
        expect(f.riskTier, f.path).toBe(critical ? maxTier(tierOf(f.riskScore), 'high') : tierOf(f.riskScore));
      }
    }
  });

  it('weights project health by file size and charges for dependency cycles', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      const loc = a.files.reduce((sum, f) => sum + f.loc, 0);
      const weighted = a.files.reduce((sum, f) => sum + f.healthScore * f.loc, 0) / loc;
      expect(Math.abs(a.healthScore - (weighted - a.graph.cycles.length * 3)), project.id).toBeLessThanOrEqual(0.5);
    }
    // POS by hand: (0*55 + 10*39 + 0*46 + 83*65 + 47*32) / 237 = 30.75
    expect(pos().healthScore).toBe(31);
    // Portal by hand: (18*70 + 63*63 + 90*58 + 57*33) / 224 = 55.04, minus 3 for the cart/dom_render cycle
    expect(portal().healthScore).toBe(52);
  });

  it('maps scores to tiers at the documented boundaries', () => {
    expect([0, 17, 18, 39, 40, 69, 70, 100].map(tierOf)).toEqual(['low', 'low', 'medium', 'medium', 'high', 'high', 'critical', 'critical']);
    expect(maxTier('low', 'high')).toBe('high');
    expect(maxTier('critical', 'medium')).toBe('critical');
    expect(maxTier('medium', 'medium')).toBe('medium');
    expect((['low', 'medium', 'high', 'critical'] as const).map(tierRank)).toEqual([0, 1, 2, 3]);
    expect(SEVERITY_WEIGHT).toEqual({ critical: 25, high: 12, medium: 5, low: 1.5 });
  });
});

describe('technical debt findings', () => {
  const debt = (a: ProjectAnalysis) => signatures(a.findings.filter((f) => f.kind === 'debt'));

  it('POS Cashier', () => {
    expect(debt(pos())).toEqual(
      [
        'DEBT-COMPLEXITY@index.php:5',
        'DEBT-MIXED@index.php:29',
        'DEBT-DEPRECATED@db.php:9',
        'DEBT-GLOBAL@db.php:13',
        'DEBT-COMPLEXITY@checkout.php:7',
        'DEBT-DEPRECATED@checkout.php:43',
        'DEBT-COMPLEXITY@discount_rules.php:27',
        'DEBT-MAGIC@discount_rules.php:33',
        'DEBT-MAGIC@discount_rules.php:61',
        'DEBT-DEAD@discount_rules.php:66',
        'DEBT-MAGIC@discount_rules.php:67',
      ].sort(),
    );
  });

  it('Order Portal', () => {
    expect(debt(portal())).toEqual(
      [
        'DEBT-CALLBACK@app.js:21',
        'DEBT-DEPRECATED@app.js:21',
        'DEBT-CALLBACK@app.js:47',
        'DEBT-CALLBACK@app.js:64',
        'DEBT-GLOBAL@cart.js:2',
        'DEBT-GLOBAL@cart.js:3',
        'DEBT-GLOBAL@cart.js:4',
        'DEBT-GLOBAL@cart.js:5',
        'DEBT-GLOBAL@cart.js:6',
        'DEBT-MAGIC@cart.js:26',
        'DEBT-DEAD@cart.js:61',
        'DEBT-MAGIC@pricing.js:25',
        'DEBT-MAGIC@pricing.js:44',
      ].sort(),
    );
  });

  it('Payroll Batch', () => {
    expect(debt(payroll())).toEqual(
      [
        'DEBT-DEPRECATED@run_payroll.py:4',
        'DEBT-GLOBAL@run_payroll.py:11',
        'DEBT-GLOBAL@run_payroll.py:12',
        'DEBT-DEPRECATED@run_payroll.py:52',
        'DEBT-DEPRECATED@run_payroll.py:69',
        'DEBT-MAGIC@tax_calc.py:11',
        'DEBT-MAGIC@tax_calc.py:30',
        'DEBT-INTDIV@overtime.py:15',
        'DEBT-MAGIC@overtime.py:15',
        'DEBT-INTDIV@overtime.py:43',
        'DEBT-MAGIC@overtime.py:43',
        'DEBT-DEAD@overtime.py:47',
        'DEBT-MAGIC@overtime.py:49',
        'DEBT-DEPRECATED@export_csv.py:25',
      ].sort(),
    );
  });

  it('names the numbers and functions it is talking about', () => {
    const title = (a: ProjectAnalysis, signature: string) => a.findings.find((f) => `${f.ruleId}@${f.file}:${f.line}` === signature)?.title.en;
    expect(title(pos(), 'DEBT-MAGIC@discount_rules.php:33')).toBe('Unnamed business numbers in `member_discount()`: 200, 250');
    expect(title(pos(), 'DEBT-COMPLEXITY@discount_rules.php:27')).toBe('`member_discount()` has 7 decision paths');
    expect(title(pos(), 'DEBT-DEAD@discount_rules.php:66')).toBe('`apply_ramadan_promo()` is never called');
    expect(title(portal(), 'DEBT-MAGIC@pricing.js:25')).toBe('Unnamed business numbers in `calcShipping()`: 10, 1.5');
    expect(title(payroll(), 'DEBT-MAGIC@tax_calc.py:11')).toBe('Unnamed business numbers in `annual_tax()`: 12, 500000, 0.3, 250000, 0.25, 50000');
    expect(title(payroll(), 'DEBT-DEPRECATED@export_csv.py:25')).toBe('Deprecated: print statement (Python 2 only)');
  });

  it('spans the whole function for function-level findings', () => {
    const dead = pos().findings.find((f) => f.ruleId === 'DEBT-DEAD');
    expect(dead).toMatchObject({ file: 'discount_rules.php', line: 66, endLine: 71, severity: 'low', category: 'dead-code', autoFixable: false });
    const complex = pos().findings.find((f) => f.ruleId === 'DEBT-COMPLEXITY' && f.file === 'discount_rules.php');
    expect(complex).toMatchObject({ line: 27, endLine: 41, severity: 'medium' });
  });

  it('flags Python 2 integer division only where both sides are whole numbers', () => {
    const intdiv = payroll().findings.filter((f) => f.ruleId === 'DEBT-INTDIV');
    expect(intdiv.map((f) => f.snippet.trim())).toEqual(['blocks = int(ot_minutes) / 30', 'weeks = int(days_present) / 5']);
    // hourly_rate divides by a float constant, which Python 2 already treats as true division
    expect(payroll().findings.some((f) => f.file === 'overtime.py' && f.line === 10)).toBe(false);
  });
});

describe('findings in general', () => {
  it('orders findings by severity, then line', () => {
    const rank = { critical: 0, high: 1, medium: 2, low: 3 };
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      for (const list of [a.findings, ...a.files.map((f) => f.findings)]) {
        for (let i = 1; i < list.length; i += 1) {
          const [before, after] = [list[i - 1], list[i]];
          expect(rank[before.severity] < rank[after.severity] || (before.severity === after.severity && before.line <= after.line)).toBe(true);
        }
      }
    }
  });

  it('gives every finding a unique id, a known rule, a real source line and a fix', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      expect(new Set(a.findings.map((f) => f.id)).size).toBe(a.findings.length);
      for (const f of a.findings) {
        const source = project.files.find((s) => s.path === f.file);
        const lines = (source?.content ?? '').split(/\r?\n/);
        expect(CATALOG[f.ruleId as keyof typeof CATALOG], f.ruleId).toBeDefined();
        expect(f.kind).toBe(f.ruleId.startsWith('SEC-') ? 'security' : 'debt');
        expect(f.line).toBeGreaterThanOrEqual(1);
        expect(f.line).toBeLessThanOrEqual(lines.length);
        expect(f.endLine).toBeGreaterThanOrEqual(f.line);
        expect(lines[f.line - 1].trim(), `${f.file}:${f.line}`).toBe(f.snippet.trim());
        expect(f.title.en.length).toBeGreaterThan(0);
        expect(f.title.id.length).toBeGreaterThan(0);
        expect(f.fix.en.length).toBeGreaterThan(0);
        expect(f.fix.id.length).toBeGreaterThan(0);
        expect(f.title.en).not.toMatch(/\{\w+\}/);
        expect(f.title.id).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it('explains every finding in one plain sentence, in both languages', () => {
    for (const project of ALL_PROJECTS) {
      for (const f of analysisOf(project).findings) {
        for (const text of [f.why.en, f.why.id]) {
          expect(text.length, f.ruleId).toBeGreaterThan(20);
          expect(text, f.ruleId).toMatch(/[.!?]$/);
          expect(text, f.ruleId).not.toMatch(/\{\w+\}/);
          // one sentence: no full stop followed by another sentence
          expect(text.replace(/\b(e\.g|i\.e|etc|vs)\./gi, '').split(/[.!?]\s+[A-Z]/).length, `${f.ruleId}: ${text}`).toBe(1);
        }
        expect(f.why.id).not.toBe(f.why.en);
      }
    }
  });

  it('does the same in the rule catalogue, for rules no fixture triggers', () => {
    for (const [id, rule] of Object.entries(CATALOG)) {
      expect(rule.why.en.length, id).toBeGreaterThan(20);
      expect(rule.why.id.length, id).toBeGreaterThan(20);
      expect(rule.fix.en.length, id).toBeGreaterThan(0);
      expect(rule.fix.id.length, id).toBeGreaterThan(0);
      expect(rule.kind, id).toBe(id.startsWith('SEC-') ? 'security' : 'debt');
    }
  });
});

describe('determinism', () => {
  it('returns the same analysis for the same source, every time', () => {
    for (const project of [posProject, portalProject, payrollProject]) {
      const first = analyzeProject(project);
      const second = analyzeProject(project);
      expect(second).not.toBe(first);
      expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    }
  });

  it('does not modify the project it analyses', () => {
    for (const project of [posProject, portalProject, payrollProject]) {
      const before = JSON.stringify(project);
      analyzeProject(project);
      expect(JSON.stringify(project)).toBe(before);
    }
  });
});
