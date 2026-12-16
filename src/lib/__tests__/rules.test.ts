import { describe, expect, it } from 'vitest';
import { analyzeProject } from '@/lib/analyzer';
import type { BusinessRule, ProjectAnalysis } from '@/lib/types';
import { ALL_PROJECTS, JS_SNIPPET, PHP_SNIPPET, PY_SNIPPET, TS_SNIPPET, analysisOf, analyze, file, fileOf, payroll, portal, pos, starter } from './helpers';

type Row = [line: number, kind: BusinessRule['kind'], functionName: string | null, expression: string, outcome: string, thresholds: number[]];

const row = (r: BusinessRule): Row => [r.line, r.kind, r.functionName, r.expression, r.outcome, r.thresholds];
const rowsOf = (a: ProjectAnalysis, path: string): Row[] => fileOf(a, path).rules.map(row);
const ruleAt = (a: ProjectAnalysis, path: string, line: number): BusinessRule => {
  const found = fileOf(a, path).rules.find((r) => r.line === line);
  if (!found) throw new Error(`No rule at ${path}:${line}`);
  return found;
};
const extract = (path: string, code: string): Row[] => analyze('rules', [file(path, code)]).rules.map(row);

describe('business rules of POS Cashier (PHP 5)', () => {
  it('finds 18 rules: 15 in the pricing module, 2 in checkout, 1 on the receipt', () => {
    const a = pos();
    expect(a.files.map((f) => [f.path, f.rules.length])).toEqual([
      ['index.php', 0],
      ['db.php', 0],
      ['checkout.php', 2],
      ['discount_rules.php', 15],
      ['receipt.php', 1],
    ]);
    expect(a.rules).toHaveLength(18);
  });

  it('lists the named constants with their values', () => {
    expect(rowsOf(pos(), 'discount_rules.php').filter((r) => r[1] === 'constant')).toEqual<Row[]>([
      [3, 'constant', null, 'TAX_RATE', '0.1', [0.1]],
      [4, 'constant', null, 'GOLD_DISCOUNT', '0.15', [0.15]],
      [5, 'constant', null, 'SILVER_DISCOUNT', '0.05', [0.05]],
      [6, 'constant', null, 'GOLD_MIN_SPEND', '500', [500]],
      [7, 'constant', null, 'BULK_QTY_THRESHOLD', '10', [10]],
      [8, 'constant', null, 'BULK_DISCOUNT', '0.08', [0.08]],
    ]);
    expect(ruleAt(pos(), 'discount_rules.php', 3).summary.en).toBe('TAX_RATE is fixed at 0.1 (10%).');
    expect(ruleAt(pos(), 'discount_rules.php', 6).summary.en).toBe('GOLD_MIN_SPEND is fixed at 500.');
  });

  it('extracts the discount, tax and promo decisions', () => {
    expect(rowsOf(pos(), 'discount_rules.php').filter((r) => r[1] !== 'constant')).toEqual<Row[]>([
      [13, 'threshold', 'line_total', 'qty >= BULK_QTY_THRESHOLD', 'total = total - total * 8% (BULK_DISCOUNT)', [10]],
      [29, 'threshold', 'member_discount', "tier == 'gold' and subtotal > GOLD_MIN_SPEND", 'discount = subtotal * 15% (GOLD_DISCOUNT)', [500]],
      [31, 'condition', 'member_discount', "tier == 'gold'", 'discount = subtotal * 5% (SILVER_DISCOUNT)', []],
      [33, 'threshold', 'member_discount', "tier == 'silver' and subtotal >= 200", 'discount = subtotal * 5% (SILVER_DISCOUNT)', [200]],
      [37, 'threshold', 'member_discount', 'discount > 250', 'discount = 250', [250]],
      [44, 'threshold', 'calculate_tax', 'amount <= 0', 'returns 0', [0]],
      [47, 'formula', 'calculate_tax', 'calculate_tax()', 'round(amount * 10% (TAX_RATE), 2)', []],
      [61, 'formula', 'calculate_totals', 'calculate_totals() → points', 'int(total / 10)', []],
      [67, 'threshold', 'apply_ramadan_promo', 'subtotal > 1000', 'returns subtotal * 90%', [1000]],
    ]);
  });

  it('extracts the stock and quantity checks of the checkout script', () => {
    expect(rowsOf(pos(), 'checkout.php')).toEqual<Row[]>([
      [21, 'threshold', null, 'qty <= 0', 'skips this item', [0]],
      [24, 'threshold', null, 'qty > product.stock', 'shows a message; skips this item', []],
    ]);
    expect(rowsOf(pos(), 'receipt.php')).toEqual<Row[]>([[21, 'threshold', 'print_receipt', 'totals.discount > 0', 'shows a message', [0]]]);
  });

  it('writes each rule as a plain sentence, with the constant name next to its value', () => {
    expect(ruleAt(pos(), 'discount_rules.php', 29).summary.en).toBe(
      "When tier is 'gold' and subtotal is greater than 500 (GOLD_MIN_SPEND): discount = subtotal * 15% (GOLD_DISCOUNT).",
    );
    expect(ruleAt(pos(), 'discount_rules.php', 13).summary.en).toBe('When qty is at least 10 (BULK_QTY_THRESHOLD): total = total - total * 8% (BULK_DISCOUNT).');
    expect(ruleAt(pos(), 'discount_rules.php', 47).summary.en).toBe('calculate_tax() returns round(amount * 10% (TAX_RATE), 2).');
    expect(ruleAt(pos(), 'checkout.php', 24).summary.en).toBe('When qty is greater than product.stock: shows a message; skips this item.');
  });

  it('translates the sentence, not the code, into Indonesian', () => {
    expect(ruleAt(pos(), 'discount_rules.php', 29).summary.id).toBe(
      "Jika tier adalah 'gold' dan subtotal lebih dari 500 (GOLD_MIN_SPEND): discount = subtotal * 15% (GOLD_DISCOUNT).",
    );
    expect(ruleAt(pos(), 'discount_rules.php', 44).summary.id).toBe('Jika amount maksimal 0: menghasilkan 0.');
    expect(ruleAt(pos(), 'discount_rules.php', 6).summary.id).toBe('GOLD_MIN_SPEND ditetapkan sebesar 500.');
  });
});

describe('business rules of Classic Order Portal (jQuery)', () => {
  it('finds 14 rules: 10 in pricing, 3 in the cart, 1 in the page script', () => {
    const a = portal();
    expect(a.files.map((f) => [f.path, f.rules.length])).toEqual([
      ['app.js', 1],
      ['cart.js', 3],
      ['pricing.js', 10],
      ['dom_render.js', 0],
    ]);
    expect(a.rules).toHaveLength(14);
  });

  it('extracts shipping, promo and tax rules from pricing.js', () => {
    expect(rowsOf(portal(), 'pricing.js')).toEqual<Row[]>([
      [2, 'constant', null, 'TAX_RATE', '0.08', [0.08]],
      [3, 'constant', null, 'FREE_SHIPPING_MIN', '75', [75]],
      [4, 'constant', null, 'promoCodes', 'SAVE10 = 0.1, VIP20 = 0.2, WELCOME5 = 0.05', [0.1, 0.2, 0.05]],
      [15, 'threshold', 'calcShipping', 'subtotal >= FREE_SHIPPING_MIN', 'returns 0', [75]],
      [19, 'condition', 'calcShipping', "zone == 'international'", 'base = 24.5', []],
      [21, 'condition', 'calcShipping', "zone == 'remote'", 'base = 12', []],
      [25, 'threshold', 'calcShipping', 'weightKg > 10', 'base = base + (weightKg - 10) * 1.5', [10]],
      [41, 'threshold', 'calcPromoDiscount', "code == 'VIP20' and subtotal < 100", 'discount = 0', [100]],
      [44, 'threshold', 'calcPromoDiscount', 'discount > 50', 'discount = 50', [50]],
      [54, 'formula', 'calcOrderTotal', 'tax', 'round((subtotal - discount) * 8% (TAX_RATE) * 100) / 100', []],
    ]);
    expect(ruleAt(portal(), 'pricing.js', 4).summary.en).toBe('promoCodes lookup table: SAVE10 = 0.1, VIP20 = 0.2, WELCOME5 = 0.05.');
    expect(ruleAt(portal(), 'pricing.js', 4).summary.id).toBe('promoCodes (tabel acuan): SAVE10 = 0.1, VIP20 = 0.2, WELCOME5 = 0.05.');
  });

  it('extracts the quantity limits of the cart and the approval limit of the page script', () => {
    expect(rowsOf(portal(), 'cart.js')).toEqual<Row[]>([
      [19, 'threshold', 'addToCart', 'not is_numeric(qty) or qty < 1', "lastError = 'Invalid quantity'; returns false", [1]],
      [26, 'threshold', 'addToCart', 'cart[idx].qty + qty > 20', "lastError = 'Limit of 20 units per product'; returns false", [20]],
      [32, 'threshold', 'addToCart', 'qty > 20', "lastError = 'Limit of 20 units per product'; returns false", [20]],
    ]);
    expect(rowsOf(portal(), 'app.js')).toEqual<Row[]>([[39, 'threshold', null, 'totals.total > 2000', 'calls showMessage(); stops here', [2000]]]);
  });

  it('does not report shared state that changes at run time as a constant', () => {
    const names = portal().rules.filter((r) => r.kind === 'constant').map((r) => r.expression);
    expect(names).toEqual(['TAX_RATE', 'FREE_SHIPPING_MIN', 'promoCodes']);
    // cart.js keeps cartWeight = 0 and friends at module level, but they are written to by the functions
    expect(fileOf(portal(), 'cart.js').globals).toContain('cartWeight');
  });
});

describe('business rules of Payroll Batch (Python 2)', () => {
  it('finds 35 rules across the three calculation modules', () => {
    const a = payroll();
    expect(a.files.map((f) => [f.path, f.rules.length])).toEqual([
      ['run_payroll.py', 4],
      ['tax_calc.py', 15],
      ['overtime.py', 16],
      ['export_csv.py', 0],
    ]);
    expect(a.rules).toHaveLength(35);
  });

  it('extracts the tax brackets, pension cap and health deduction', () => {
    expect(rowsOf(payroll(), 'tax_calc.py')).toEqual<Row[]>([
      [4, 'constant', null, 'TAX_FREE_ALLOWANCE', '4500', [4500]],
      [5, 'constant', null, 'PENSION_RATE', '0.05', [0.05]],
      [6, 'constant', null, 'PENSION_CAP', '400', [400]],
      [7, 'constant', null, 'HEALTH_FLAT', '150', [150]],
      [11, 'formula', 'annual_tax', 'taxable', 'annual_income - 4500 (TAX_FREE_ALLOWANCE) * 12', []],
      [12, 'threshold', 'annual_tax', 'taxable <= 0', 'returns 0', [0]],
      [16, 'threshold', 'annual_tax', 'taxable > 500000', 'tax = tax + (taxable - 500000) * 30%; taxable = 500000', [500000]],
      [19, 'threshold', 'annual_tax', 'taxable > 250000', 'tax = tax + (taxable - 250000) * 25%; taxable = 250000', [250000]],
      [22, 'threshold', 'annual_tax', 'taxable > 50000', 'tax = tax + (taxable - 50000) * 15%; taxable = 50000', [50000]],
      [25, 'formula', 'annual_tax', 'tax', 'tax + taxable * 5%', []],
      [31, 'formula', 'monthly_tax', 'monthly_tax()', 'round(yearly / 12, 2)', []],
      [36, 'formula', 'pension_contribution', 'amount', 'base_salary * 5% (PENSION_RATE)', []],
      [37, 'threshold', 'pension_contribution', 'amount > PENSION_CAP', 'amount = 400 (PENSION_CAP)', [400]],
      [43, 'condition', 'health_deduction', "grade == 'contract'", 'returns 0', []],
      [45, 'condition', 'health_deduction', "grade in ['manager', 'director']", 'returns 150 (HEALTH_FLAT) * 2', []],
    ]);
    expect(ruleAt(payroll(), 'tax_calc.py', 45).summary.en).toBe("When grade is one of ['manager', 'director']: returns 150 (HEALTH_FLAT) * 2.");
  });

  it('extracts the overtime, attendance and allowance rules', () => {
    expect(rowsOf(payroll(), 'overtime.py')).toEqual<Row[]>([
      [3, 'constant', null, 'STANDARD_HOURS', '173', [173]],
      [4, 'constant', null, 'OT_MULTIPLIER', '1.5', [1.5]],
      [5, 'constant', null, 'OT_HOLIDAY_MULTIPLIER', '2', [2]],
      [6, 'constant', null, 'MAX_OT_HOURS', '60', [60]],
      [10, 'formula', 'hourly_rate', 'hourly_rate()', 'base_salary / 173 (STANDARD_HOURS)', []],
      [15, 'formula', 'billable_ot_hours', 'blocks', 'int(ot_minutes) / 30', []],
      [16, 'formula', 'billable_ot_hours', 'hours', 'blocks / 2', []],
      [17, 'threshold', 'billable_ot_hours', 'hours > MAX_OT_HOURS', 'hours = 60 (MAX_OT_HOURS)', [60]],
      [26, 'formula', 'overtime_pay', 'pay', 'normal_hours * rate * 1.5 (OT_MULTIPLIER)', []],
      [27, 'formula', 'overtime_pay', 'pay', 'pay + holiday_hours * rate * 2 (OT_HOLIDAY_MULTIPLIER)', []],
      [34, 'condition', 'attendance_bonus', 'absent == 0', 'returns 250', [0]],
      [36, 'threshold', 'attendance_bonus', 'absent <= 2', 'returns 100', [2]],
      [43, 'formula', 'meal_allowance', 'weeks', 'int(days_present) / 5', []],
      [44, 'formula', 'meal_allowance', 'meal_allowance()', 'weeks * 5 * 12.5', []],
      [49, 'threshold', 'night_shift_premium', 'hours > 40', 'returns 40 * 3.75', [40]],
      [51, 'formula', 'night_shift_premium', 'night_shift_premium()', 'hours * 3.75', []],
    ]);
  });

  it('extracts the adjustment kinds and the minimum net pay floor', () => {
    expect(rowsOf(payroll(), 'run_payroll.py')).toEqual<Row[]>([
      [10, 'constant', null, 'MIN_NET_PAY', '1200', [1200]],
      [25, 'condition', 'apply_adjustments', "adj.kind == 'bonus'", 'gross = gross + amount', []],
      [27, 'condition', 'apply_adjustments', "adj.kind == 'deduction'", 'gross = gross - amount', []],
      [51, 'threshold', 'process_employee', "pay.net < MIN_NET_PAY and emp.grade != 'contract'", 'shows a message; pay.net = 1200 (MIN_NET_PAY)', [1200]],
    ]);
    expect(ruleAt(payroll(), 'run_payroll.py', 51).summary.en).toBe(
      "When pay.net is less than 1200 (MIN_NET_PAY) and emp.grade is not 'contract': shows a message; pay.net = 1200 (MIN_NET_PAY).",
    );
  });

  it('never lists a credential or a run-time counter as a business constant', () => {
    const names = payroll().rules.filter((r) => r.kind === 'constant').map((r) => r.expression);
    expect(fileOf(payroll(), 'run_payroll.py').globals).toEqual(['DB_PASSWORD', 'MIN_NET_PAY', 'total_processed', 'errors']);
    expect(names).not.toContain('DB_PASSWORD');
    expect(names).not.toContain('SMTP_PASSWORD');
    expect(names).not.toContain('total_processed');
    expect(names).not.toContain('errors');
  });
});

describe('business rules of pasted code', () => {
  it('custom starter', () => {
    expect(rowsOf(starter(), 'pasted.php')).toEqual<Row[]>([
      [5, 'threshold', 'shipping_fee', 'weight > 20', 'fee = fee + (weight - 20) * 75%', [20]],
      [8, 'condition', 'shipping_fee', "express == 'yes'", 'fee = fee * 2', []],
    ]);
  });

  it('PHP', () => {
    expect(extract('fee.php', PHP_SNIPPET)).toEqual<Row[]>([[4, 'threshold', 'fee', 'amount > 100', 'returns round(amount * 2%, 2)', [100]]]);
  });

  it('JavaScript', () => {
    const rules = extract('total.js', JS_SNIPPET);
    expect(rules.map((r) => [r[0], r[1], r[2], r[5]])).toEqual([[7, 'threshold', 'total', [250]]]);
    expect(rules[0][3]).toBe('sum > 250');
  });

  it('Python', () => {
    const rules = extract('bonus.py', PY_SNIPPET);
    expect(rules.map((r) => [r[0], r[1], r[2], r[5]])).toEqual([
      [4, 'constant', null, [0.2]],
      [7, 'threshold', 'bonus', [1000]],
      [12, 'formula', 'half', []],
    ]);
    // the token on line 3 is a secret, not a business constant
    expect(rules.map((r) => r[3])).not.toContain('API_TOKEN');
  });

  it('TypeScript', () => {
    expect(extract('vat.ts', TS_SNIPPET)).toEqual<Row[]>([[2, 'threshold', 'vat', 'amount > 50', 'returns amount * 11%', [50]]]);
  });

  it('keeps a limit that merely describes a secret, such as a minimum password length', () => {
    const rules = extract('policy.py', 'PASSWORD_MIN_LENGTH = 8\nSESSION_SECRET = 12345\n');
    expect(rules.map((r) => r[3])).toEqual(['PASSWORD_MIN_LENGTH']);
  });

  it('reads comparisons in either direction and in every language', () => {
    expect(extract('a.php', '<?php\nfunction f($n) {\n  if ($n < 18) {\n    return 0;\n  }\n  return 1;\n}\n')).toEqual<Row[]>([[3, 'threshold', 'f', 'n < 18', 'returns 0', [18]]]);
    expect(extract('a.js', 'function f(n) {\n  if (n >= 65) {\n    return 2;\n  }\n  return 1;\n}\n')).toEqual<Row[]>([[2, 'threshold', 'f', 'n >= 65', 'returns 2', [65]]]);
    expect(extract('a.py', 'def f(n):\n    if n <= 3:\n        return 0\n    return 1\n')).toEqual<Row[]>([[2, 'threshold', 'f', 'n <= 3', 'returns 0', [3]]]);
  });

  it('finds nothing in code without decisions', () => {
    expect(extract('a.js', 'function hello(name) {\n  return "Hello " + name;\n}\n')).toEqual([]);
    expect(extract('a.php', '<h1>Static page</h1>\n')).toEqual([]);
    expect(extract('a.py', '')).toEqual([]);
  });
});

describe('every extracted rule', () => {
  it('has a unique id, a file, a line inside the file and a known kind', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      expect(new Set(a.rules.map((r) => r.id)).size, project.id).toBe(a.rules.length);
      for (const r of a.rules) {
        const source = project.files.find((f) => f.path === r.file);
        expect(source, r.id).toBeDefined();
        expect(r.line).toBeGreaterThanOrEqual(1);
        expect(r.line).toBeLessThanOrEqual(source!.content.split('\n').length);
        expect(['condition', 'threshold', 'formula', 'constant']).toContain(r.kind);
        expect(r.id.startsWith(`${r.kind}:${r.file}:${r.line}:`)).toBe(true);
      }
    }
  });

  it('is attributed to the function whose lines contain it', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      for (const r of a.rules) {
        const owner = fileOf(a, r.file).functions.find((f) => f.line <= r.line && r.line <= f.endLine);
        expect(r.functionName, r.id).toBe(owner ? owner.name : null);
      }
    }
  });

  it('carries a one-sentence summary in both languages', () => {
    for (const project of ALL_PROJECTS) {
      for (const r of analysisOf(project).rules) {
        expect(r.summary.en, r.id).toMatch(/^\S.*\.$/);
        expect(r.summary.id, r.id).toMatch(/^\S.*\.$/);
        expect(r.summary.en).not.toContain('\n');
        expect(r.expression.length, r.id).toBeGreaterThan(0);
        expect(r.outcome.length, r.id).toBeGreaterThan(0);
        if (r.kind !== 'constant' || r.thresholds.length === 1) expect(r.summary.id, r.id).not.toBe(r.summary.en);
      }
    }
  });

  it('exposes the numbers it compares against, so that boundary tests can be generated', () => {
    for (const project of ALL_PROJECTS) {
      for (const r of analysisOf(project).rules) {
        for (const n of r.thresholds) expect(Number.isFinite(n), r.id).toBe(true);
        if (r.kind === 'threshold') expect(r.expression, r.id).toMatch(/[<>]=?/);
        if (r.kind === 'constant') expect(r.thresholds.length, r.id).toBeGreaterThan(0);
      }
    }
  });

  it('is listed per file and for the project in the same order', () => {
    for (const project of ALL_PROJECTS) {
      const a = analysisOf(project);
      expect(a.rules.map((r) => r.id)).toEqual(a.files.flatMap((f) => f.rules.map((r) => r.id)));
      for (const f of a.files) {
        const lines = f.rules.filter((r) => r.kind !== 'constant').map((r) => r.line);
        expect(lines, f.path).toEqual([...lines].sort((x, y) => x - y));
      }
    }
  });

  it('is extracted identically on every run', () => {
    for (const project of ALL_PROJECTS) {
      expect(analyzeProject(project).rules).toEqual(analysisOf(project).rules);
    }
  });
});
