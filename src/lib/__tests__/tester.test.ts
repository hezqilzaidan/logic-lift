import { describe, expect, it } from 'vitest';
import { posProject } from '@/data/fixtures';
import { migrateProject } from '@/lib/migrator';
import { buildCases, runCase, runParity, summarize } from '@/lib/tester';
import { fromJson, isNumericText, PyFloat, sameJson, toJson } from '@/lib/tester/values';
import type { Json, ParityCase, ParityResult, ParityStatus, ProjectAnalysis, TargetStack } from '@/lib/types';
import { analyze, file, payroll, portal, pos, PY_SNIPPET, starter } from './helpers';

const TARGET_IDS: TargetStack[] = ['nextjs-prisma', 'react-ts', 'fastapi-pydantic'];

const BASKET: Json = [
  { id: 1, name: 'Rice 5kg', price: 62.5, qty: 4 },
  { id: 2, name: 'Cooking oil 2L', price: 31.9, qty: 12 },
];
const ITEMS: Json = [
  { id: 'A1', name: 'Label printer', price: 48.9, qty: 1 },
  { id: 'B7', name: 'Thermal roll', price: 3.25, qty: 6 },
];
const EMPLOYEE: Json = { id: 17, name: 'Sari', grade: 'staff', base_salary: '6200', days_present: '21', ot_minutes: 310, holiday_minutes: 0 };
const PROBE = "__import__('os').system('id')";

/** id, arguments, and the result worked out by hand from the legacy source. */
type Row = [id: string, args: Json[], expected: Json];

const POS_ROWS: Row[] = [
  ['discount_rules.php::line_total::c1', [19.99, 10], 183.91],
  ['discount_rules.php::line_total::e1', [19.99, 9], 179.91],
  ['discount_rules.php::line_total::e2', [19.99, 11], 202.3],
  ['discount_rules.php::cart_subtotal::n1', [BASKET], 602.18],
  ['discount_rules.php::member_discount::c1', ['gold', 600], 90],
  ['discount_rules.php::member_discount::c2', ['gold', 500], 25],
  ['discount_rules.php::member_discount::c3', ['gold', 4000], 250],
  ['discount_rules.php::member_discount::c4', ['none', 900], 0],
  ['discount_rules.php::member_discount::e1', ['other', 600], 0],
  ['discount_rules.php::member_discount::e2', ['silver', 600], 30],
  ['discount_rules.php::member_discount::e3', ['gold', 499], 24.95],
  ['discount_rules.php::member_discount::e4', ['gold', 501], 75.15],
  ['discount_rules.php::member_discount::e5', ['silver', 199], 0],
  ['discount_rules.php::member_discount::e6', ['silver', 200], 10],
  ['discount_rules.php::member_discount::e7', ['silver', 201], 10.05],
  ['discount_rules.php::calculate_tax::c1', [-25], 0],
  ['discount_rules.php::calculate_tax::e1', [-1], 0],
  ['discount_rules.php::calculate_tax::e2', [0], 0],
  ['discount_rules.php::calculate_tax::e3', [1], 0.1],
  ['discount_rules.php::calculate_totals::c1', [BASKET, 'gold'], { subtotal: 602.18, discount: 90.33, tax: 51.19, total: 563.04, points: 56 }],
  ['discount_rules.php::calculate_totals::c2', [[], 'silver'], { subtotal: 0, discount: 0, tax: 0, total: 0, points: 0 }],
  ['discount_rules.php::apply_ramadan_promo::n1', [1000], 1000],
  ['discount_rules.php::apply_ramadan_promo::e1', [999], 999],
  ['discount_rules.php::apply_ramadan_promo::e2', [1001], 900.9],
  ['receipt.php::format_money::c1', [1234567.891], '$1,234,567.89'],
];

const PORTAL_ROWS: Row[] = [
  ['cart.js::findCartIndex::n1', [1], -1],
  ['pricing.js::calcSubtotal::n1', [ITEMS], 68.4],
  ['pricing.js::calcShipping::c1', [75, 3, 'domestic'], 0],
  ['pricing.js::calcShipping::c2', [40, 14.5, 'international'], 31.25],
  ['pricing.js::calcShipping::e1', [74, 3, 'domestic'], 5.99],
  ['pricing.js::calcShipping::e2', [76, 3, 'domestic'], 0],
  ['pricing.js::calcShipping::e3', [40, 14.5, 'other'], 12.74],
  ['pricing.js::calcShipping::e4', [40, 14.5, 'remote'], 18.75],
  ['pricing.js::calcShipping::e5', [40, 9, 'international'], 24.5],
  ['pricing.js::calcShipping::e6', [40, 10, 'international'], 24.5],
  ['pricing.js::calcShipping::e7', [40, 11, 'international'], 26],
  ['pricing.js::calcPromoDiscount::c1', [180, 'save10'], 18],
  ['pricing.js::calcPromoDiscount::c2', [99.99, 'VIP20'], 0],
  ['pricing.js::calcPromoDiscount::c3', [900, 'VIP20'], 50],
  ['pricing.js::calcPromoDiscount::c4', [300, 'FREESTUFF'], 0],
  ['pricing.js::calcPromoDiscount::e1', [180, 'VIP20'], 36],
  ['pricing.js::calcPromoDiscount::e2', [180, 'other'], 0],
  ['pricing.js::calcPromoDiscount::e3', [99, 'VIP20'], 0],
  ['pricing.js::calcPromoDiscount::e4', [100, 'VIP20'], 20],
  ['pricing.js::calcPromoDiscount::e5', [101, 'VIP20'], 20.2],
  ['pricing.js::calcOrderTotal::c1', [ITEMS, 2.4, 'remote', 'WELCOME5'], { subtotal: 68.4, discount: 3.42, shipping: 12, tax: 5.2, total: 82.18 }],
  ['pricing.js::calcOrderTotal::c2', [[], 0, 'domestic', ''], { subtotal: 0, discount: 0, shipping: 5.99, tax: 0, total: 5.99 }],
];

const PAYROLL_ROWS: Row[] = [
  ['run_payroll.py::apply_adjustments::c1', [5200, [{ kind: 'bonus', amount_expr: '0.02 * 5200' }, { kind: 'deduction', amount_expr: '150' }]], 5154],
  ['run_payroll.py::gross_pay::c1', [EMPLOYEE, 22], 6536.97],
  ['tax_calc.py::annual_tax::c1', [360000], 46500],
  ['tax_calc.py::annual_tax::c2', [54000], 0],
  ['tax_calc.py::monthly_tax::n1', [8450.75], 197.54],
  ['tax_calc.py::pension_contribution::c1', [12000], 400],
  ['tax_calc.py::health_deduction::c1', ['manager'], 300],
  ['tax_calc.py::health_deduction::e1', ['contract'], 0],
  ['tax_calc.py::health_deduction::e2', ['other'], 150],
  ['tax_calc.py::net_pay::c1', [8450.75, 7000, 'staff'], { gross: 8450.75, tax: 197.54, pension: 350, health: 150, net: 7753.21 }],
  ['overtime.py::hourly_rate::n1', [5190], 30],
  ['overtime.py::billable_ot_hours::c1', [89], 1],
  ['overtime.py::billable_ot_hours::c2', [5000], 60],
  ['overtime.py::overtime_pay::c1', [5190, 400, 125], 412.5],
  ['overtime.py::attendance_bonus::c1', [20, 22], 100],
  ['overtime.py::meal_allowance::c1', [19], 187.5],
  ['overtime.py::night_shift_premium::n1', [40], 150],
  ['overtime.py::night_shift_premium::e1', [39], 146.25],
  ['overtime.py::night_shift_premium::e2', [41], 150],
  ['export_csv.py::format_amount::c1', [1234.5], '1234.50'],
  ['export_csv.py::build_row::n1', [{ id: 1, name: 1, grade: 1 }, { gross: 1, tax: 1, net: 1 }], [1, 1, 1, '1.00', '1.00', '1.00']],
];

const PAYROLL_PROBE_ID = 'run_payroll.py::apply_adjustments::s1';

const FIXTURES: Array<[string, () => ProjectAnalysis, Row[]]> = [
  ['POS Cashier', pos, POS_ROWS],
  ['Order Portal', portal, PORTAL_ROWS],
  ['Payroll', payroll, PAYROLL_ROWS],
];

function caseOf(analysis: ProjectAnalysis, id: string): ParityCase {
  const found = buildCases(analysis).cases.find((c) => c.id === id);
  if (!found) throw new Error(`No parity case ${id}`);
  return found;
}

/** A case written by hand, for inputs the planner would not pick. */
const manual = (path: string, functionName: string, args: Json[]): ParityCase => ({
  id: `${path}::${functionName}::m`,
  file: path,
  functionName,
  name: { en: 'Manual case', id: 'Kasus manual' },
  kind: 'normal',
  args,
  curated: false,
});

const result = (status: ParityStatus, durationMs = 1): ParityResult => ({
  case: manual('a.php', 'f', []),
  status,
  legacy: { ok: true, value: 1, output: '', error: null },
  modern: { ok: true, value: 1, output: '', error: null },
  durationMs,
  note: null,
});

describe('case planning', () => {
  it('plans the POS cases in source order', () => {
    const plan = buildCases(pos());
    expect(plan.cases.map((c) => c.id)).toEqual(POS_ROWS.map((r) => r[0]));
    expect(plan.cases.map((c) => c.args)).toEqual(POS_ROWS.map((r) => r[1]));
  });

  it('plans the portal cases in source order', () => {
    const plan = buildCases(portal());
    expect(plan.cases.map((c) => c.id)).toEqual(PORTAL_ROWS.map((r) => r[0]));
    expect(plan.cases.map((c) => c.args)).toEqual(PORTAL_ROWS.map((r) => r[1]));
  });

  it('plans the payroll cases, with an injection probe next to the eval() scenario', () => {
    const plan = buildCases(payroll());
    const ids = PAYROLL_ROWS.map((r) => r[0]);
    ids.splice(1, 0, PAYROLL_PROBE_ID);
    expect(plan.cases.map((c) => c.id)).toEqual(ids);
    for (const [id, args] of PAYROLL_ROWS) expect(caseOf(payroll(), id).args).toEqual(args);
    expect(caseOf(payroll(), PAYROLL_PROBE_ID)).toEqual({
      id: PAYROLL_PROBE_ID,
      file: 'run_payroll.py',
      functionName: 'apply_adjustments',
      name: { en: 'Injection probe: code where a number is expected', id: 'Uji injeksi: kode di tempat yang seharusnya angka' },
      kind: 'security',
      args: [5200, [{ kind: 'bonus', amount_expr: PROBE }, { kind: 'deduction', amount_expr: '150' }]],
      curated: false,
    });
  });

  it('names curated scenarios in business terms and generated ones after what they probe', () => {
    const names = (analysis: ProjectAnalysis, ids: string[]) => ids.map((id) => caseOf(analysis, id).name.en);
    expect(
      names(pos(), [
        'discount_rules.php::line_total::c1', 'discount_rules.php::line_total::e1', 'discount_rules.php::cart_subtotal::n1',
        'discount_rules.php::member_discount::c2', 'discount_rules.php::member_discount::e1', 'discount_rules.php::member_discount::e6',
      ]),
    ).toEqual([
      'Bulk discount starts at exactly 10 units', 'Boundary: qty = 9 (threshold 10)', 'Input seen while running calculate_totals()',
      'Gold member at exactly $500 only gets 5%', 'Branch: tier = "other"', 'Boundary: subtotal = 200 (threshold 200)',
    ]);
    expect(names(portal(), ['cart.js::findCartIndex::n1', 'pricing.js::calcShipping::c2', 'pricing.js::calcShipping::e7', 'pricing.js::calcPromoDiscount::c3'])).toEqual([
      'Typical input', 'Heavy international parcel adds $1.50 per kg over 10kg', 'Boundary: weightKg = 11 (threshold 10)', 'Promo discount is capped at $50',
    ]);
    expect(names(payroll(), ['tax_calc.py::annual_tax::c2', 'tax_calc.py::monthly_tax::n1', 'overtime.py::billable_ot_hours::c1'])).toEqual([
      'Income at the tax-free allowance pays nothing', 'Input seen while running net_pay()', '89 overtime minutes count as 2 blocks = 1.0 hour',
    ]);
  });

  it('names every case in Indonesian as well', () => {
    const names = (ids: string[]) => ids.map((id) => caseOf(pos(), id).name.id);
    expect(
      names([
        'discount_rules.php::line_total::c1', 'discount_rules.php::line_total::e1', 'discount_rules.php::cart_subtotal::n1',
        'discount_rules.php::member_discount::e1',
      ]),
    ).toEqual([
      'Diskon grosir mulai tepat di 10 unit', 'Batas: qty = 9 (ambang 10)', 'Input yang teramati saat menjalankan calculate_totals()',
      'Cabang: tier = "other"',
    ]);
    for (const analysis of [pos(), portal(), payroll(), starter()]) {
      for (const c of buildCases(analysis).cases) {
        expect(c.name.id.length).toBeGreaterThan(5);
        if (c.curated) expect([c.id, c.name.id === c.name.en]).toEqual([c.id, false]);
      }
    }
  });

  it('marks boundary and branch cases as edge cases', () => {
    const kinds = (analysis: ProjectAnalysis) => Object.fromEntries(buildCases(analysis).cases.map((c) => [c.id, `${c.kind}${c.curated ? ' curated' : ''}`]));
    expect(kinds(pos())).toMatchObject({
      'discount_rules.php::line_total::c1': 'edge curated',
      'discount_rules.php::line_total::e1': 'edge',
      'discount_rules.php::cart_subtotal::n1': 'normal',
      'discount_rules.php::member_discount::c1': 'normal curated',
      'discount_rules.php::member_discount::c3': 'edge curated',
    });
    expect(kinds(payroll())).toMatchObject({
      'run_payroll.py::apply_adjustments::c1': 'normal curated',
      [PAYROLL_PROBE_ID]: 'security',
      'tax_calc.py::health_deduction::e1': 'edge',
      'overtime.py::billable_ot_hours::c2': 'edge curated',
    });
  });

  it('skips functions with side effects and says why', () => {
    const skipped = (analysis: ProjectAnalysis) => buildCases(analysis).skipped.map((s) => `${s.file} ${s.functionName}: ${s.reason}`);
    expect(skipped(pos())).toEqual([
      'db.php db_query: calls external code: mysql_query, mysql_error',
      'db.php db_fetch_all: calls external code: mysql_fetch_assoc',
      'db.php find_product: calls db_fetch_all(), which has side effects',
      'db.php find_member: calls db_fetch_all(), which has side effects',
      'receipt.php print_receipt: writes output directly',
    ]);
    expect(skipped(portal())).toEqual([
      'cart.js addToCart: writes shared state: lastError, cart, cartWeight',
      'cart.js removeFromCart: calls external code: cart.splice',
      'cart.js clearCart: writes shared state: cart, cartWeight, appliedPromo',
      'cart.js legacyExportCart: writes shared state: document',
      'dom_render.js renderCart: calls external code: $().html, $, $().click',
      'dom_render.js showMessage: calls external code: $().html().show, $().html, $',
      'dom_render.js renderOrderHistory: calls external code: $.each, document.getElementById',
    ]);
    expect(skipped(payroll())).toEqual([
      'run_payroll.py load_adjustments: calls external code: db.cursor, cur.execute, cur.fetchall',
      'run_payroll.py process_employee: writes shared state: total_processed',
      'run_payroll.py main: calls external code: MySQLdb.connect, db.cursor, cur.execute',
      'export_csv.py export_payslips: calls external code: open, csv.writer, writer.writerow',
      'export_csv.py archive_export: calls external code: os.system',
    ]);
  });

  it('accounts for every function of a fixture: tested or skipped, never both', () => {
    for (const [, analysis] of FIXTURES) {
      const plan = buildCases(analysis());
      const tested = new Set(plan.cases.map((c) => `${c.file}::${c.functionName}`));
      const skipped = new Set(plan.skipped.map((s) => `${s.file}::${s.functionName}`));
      const all = analysis().files.flatMap((f) => f.functions.map((fn) => `${f.path}::${fn.name}`));
      expect([...tested].filter((key) => skipped.has(key))).toEqual([]);
      expect([...tested, ...skipped].sort()).toEqual([...all].sort());
    }
  });

  it('gives every case a unique, well-formed id and plain-data arguments', () => {
    for (const analysis of [pos(), portal(), payroll(), starter()]) {
      const { cases } = buildCases(analysis);
      expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
      for (const c of cases) {
        expect(c.id).toMatch(new RegExp(`^${c.file.replace(/\./g, '\\.')}::${c.functionName}::[cnes]\\d+$`));
        const letter = c.id.slice(c.id.lastIndexOf('::') + 2)[0];
        expect(c.curated).toBe(letter === 'c');
        expect(c.kind === 'security').toBe(letter === 's');
        if (letter === 'n') expect(c.kind).toBe('normal');
        if (letter === 'e') expect(c.kind).toBe('edge');
        expect(JSON.parse(JSON.stringify(c.args))).toEqual(c.args);
        expect(c.name.en.length).toBeGreaterThan(5);
        const fn = analysis.files.find((f) => f.path === c.file)?.functions.find((f) => f.name === c.functionName);
        expect(fn?.params.length).toBe(c.args.length);
      }
    }
  });

  it('plans the starter snippet around its two decisions', () => {
    const plan = buildCases(starter());
    expect(plan.cases.map((c) => [c.id, c.args])).toEqual([
      ['pasted.php::shipping_fee::n1', [20, 'yes']],
      ['pasted.php::shipping_fee::e1', [19, 'yes']],
      ['pasted.php::shipping_fee::e2', [21, 'yes']],
      ['pasted.php::shipping_fee::e3', [20, 'other']],
    ]);
  });

  it('is deterministic', () => {
    for (const analysis of [pos(), portal(), payroll()]) expect(buildCases(analysis)).toEqual(buildCases(analysis));
  });

  it('plans nothing for an empty project', () => {
    expect(buildCases(analyze('empty', []))).toEqual({ cases: [], skipped: [] });
  });
});

describe.each(FIXTURES)('%s: both versions return the hand-computed result', (_name, analysis, rows) => {
  it.each(TARGET_IDS)('on %s', (target) => {
    const migration = migrateProject(analysis(), target);
    for (const [id, , expected] of rows) {
      const outcome = runCase(analysis(), migration, caseOf(analysis(), id));
      expect([id, 'legacy', outcome.legacy]).toEqual([id, 'legacy', { ok: true, value: expected, output: '', error: null }]);
      expect([id, 'migrated', outcome.modern]).toEqual([id, 'migrated', { ok: true, value: expected, output: '', error: null }]);
      expect([id, outcome.status, outcome.note]).toEqual([id, 'match', null]);
    }
  });
});

describe('security probe', () => {
  it.each(TARGET_IDS)('is rejected by the migrated payroll code on %s', (target) => {
    const outcome = runCase(payroll(), migrateProject(payroll(), target), caseOf(payroll(), PAYROLL_PROBE_ID));
    expect(outcome.status).toBe('hardened');
    expect(outcome.legacy.ok).toBe(false);
    expect(outcome.legacy.error).toMatch(/^CodeExecution: /);
    expect(outcome.modern.ok).toBe(false);
    expect(outcome.modern.error).toMatch(/^ValidationError: /);
    expect(outcome.note).toEqual({
      en: 'The legacy code would run this input as code. The migrated code rejects it with a validation error.',
      id: 'Kode legacy akan menjalankan input ini sebagai kode. Kode hasil migrasi menolaknya dengan galat validasi.',
    });
  });

  it('never executes the payload: nothing is returned or printed on either side', () => {
    const outcome = runCase(payroll(), migrateProject(payroll(), 'nextjs-prisma'), caseOf(payroll(), PAYROLL_PROBE_ID));
    expect([outcome.legacy.value, outcome.legacy.output, outcome.modern.value, outcome.modern.output]).toEqual([null, '', null, '']);
  });

  it('does not accept an unknown legacy result as a pass when the case is not a probe', () => {
    const probe = caseOf(payroll(), PAYROLL_PROBE_ID);
    const outcome = runCase(payroll(), migrateProject(payroll(), 'nextjs-prisma'), { ...probe, kind: 'normal' });
    expect(outcome.status).toBe('error');
    expect(outcome.note?.en).toBe('The legacy code passes this text to eval(). The runner only evaluates plain arithmetic, so the legacy result is unknown.');
  });

  it('is only planned where the legacy code evaluates text', () => {
    expect(buildCases(pos()).cases.some((c) => c.kind === 'security')).toBe(false);
    expect(buildCases(portal()).cases.some((c) => c.kind === 'security')).toBe(false);
    expect(buildCases(payroll()).cases.filter((c) => c.kind === 'security').map((c) => c.id)).toEqual([PAYROLL_PROBE_ID]);
  });
});

describe('parity report', () => {
  it.each(TARGET_IDS)('passes every fixture case on %s', (target) => {
    const expected: Array<[ProjectAnalysis, number, number]> = [
      [pos(), 25, 5],
      [portal(), 22, 7],
      [payroll(), 22, 5],
      [starter(), 4, 0],
    ];
    for (const [analysis, total, skipped] of expected) {
      const report = runParity(analysis, migrateProject(analysis, target));
      const problems = report.results.filter((r) => r.status !== 'match' && r.status !== 'hardened').map((r) => `${r.case.id}: ${r.status} ${r.note?.en ?? ''}`);
      expect([analysis.project.id, problems]).toEqual([analysis.project.id, []]);
      expect([report.total, report.passed, report.failed, report.score, report.skipped.length]).toEqual([total, total, 0, 100, skipped]);
      expect(report.results.map((r) => r.case.id)).toEqual(buildCases(analysis).cases.map((c) => c.id));
      expect(report.durationMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('counts the hardened probe as a pass and reports it separately', () => {
    const report = runParity(payroll(), migrateProject(payroll(), 'fastapi-pydantic'));
    const statuses = report.results.map((r) => r.status);
    expect(statuses.filter((s) => s === 'match').length).toBe(21);
    expect(statuses.filter((s) => s === 'hardened').length).toBe(1);
  });

  it('returns the starter results worked out by hand', () => {
    const report = runParity(starter(), migrateProject(starter(), 'nextjs-prisma'));
    expect(report.results.map((r) => [r.case.args, r.legacy.value, r.modern.value])).toEqual([
      [[20, 'yes'], 9, 9],
      [[19, 'yes'], 9, 9],
      [[21, 'yes'], 10.5, 10.5],
      [[20, 'other'], 4.5, 4.5],
    ]);
  });

  it('accepts a plan prepared earlier', () => {
    const plan = buildCases(pos());
    const subset = { cases: plan.cases.slice(0, 3), skipped: plan.skipped.slice(0, 1) };
    const report = runParity(pos(), migrateProject(pos(), 'nextjs-prisma'), subset);
    expect([report.total, report.passed, report.skipped]).toEqual([3, 3, subset.skipped]);
  });

  it('reports no score, rather than 100, when nothing could be tested', () => {
    const analysis = analyze('empty', []);
    const report = runParity(analysis, migrateProject(analysis, 'nextjs-prisma'));
    expect(report).toMatchObject({ results: [], total: 0, passed: 0, failed: 0, score: null, skipped: [] });
  });
});

describe('summarize', () => {
  it('passes matches and hardened probes, fails mismatches and errors', () => {
    const report = summarize([result('match'), result('hardened'), result('mismatch'), result('error')]);
    expect([report.total, report.passed, report.failed, report.score]).toEqual([4, 2, 2, 50]);
  });

  it('rounds the score to one decimal', () => {
    expect(summarize([result('match'), result('mismatch'), result('mismatch')]).score).toBe(33.3);
    expect(summarize([result('match'), result('match'), result('mismatch')]).score).toBe(66.7);
    expect(summarize([result('error')]).score).toBe(0);
    expect(summarize([result('hardened')]).score).toBe(100);
  });

  it('has no score for an empty run', () => {
    expect(summarize([])).toEqual({ results: [], total: 0, passed: 0, failed: 0, score: null, skipped: [], durationMs: 0 });
  });

  it('adds up case durations unless a wall-clock time is given', () => {
    const results = [result('match', 2), result('match', 3.5)];
    expect(summarize(results).durationMs).toBe(5.5);
    expect(summarize(results, [], 40).durationMs).toBe(40);
  });

  it('carries the skipped functions through', () => {
    const skipped = [{ file: 'a.php', functionName: 'save', reason: 'writes output directly' }];
    expect(summarize([result('match')], skipped).skipped).toBe(skipped);
  });
});

describe('detecting a behaviour change', () => {
  const tamperedFiles = posProject.files.map((f) =>
    f.path === 'discount_rules.php' ? { ...f, content: f.content.replace("define('GOLD_DISCOUNT', 0.15)", "define('GOLD_DISCOUNT', 0.20)") } : f,
  );
  const tampered = () => migrateProject(analyze('pos-tampered', tamperedFiles), 'nextjs-prisma');

  it('changes the rule under test', () => {
    const content = (files: typeof tamperedFiles) => files.find((f) => f.path === 'discount_rules.php')?.content ?? '';
    expect(content(tamperedFiles)).not.toBe(content(posProject.files));
    expect(content(tamperedFiles)).toContain("define('GOLD_DISCOUNT', 0.20)");
  });

  it('flags exactly the cases that depend on the changed rate', () => {
    const report = runParity(pos(), tampered());
    expect(report.results.filter((r) => r.status !== 'match').map((r) => [r.case.id, r.status, r.legacy.value, r.modern.value])).toEqual([
      ['discount_rules.php::member_discount::c1', 'mismatch', 90, 120],
      ['discount_rules.php::member_discount::e4', 'mismatch', 75.15, 100.2],
      [
        'discount_rules.php::calculate_totals::c1',
        'mismatch',
        { subtotal: 602.18, discount: 90.33, tax: 51.19, total: 563.04, points: 56 },
        { subtotal: 602.18, discount: 120.44, tax: 48.17, total: 529.91, points: 52 },
      ],
    ]);
    expect([report.total, report.passed, report.failed, report.score]).toEqual([25, 22, 3, 88]);
  });

  it('explains a mismatch in both languages', () => {
    const outcome = runCase(pos(), tampered(), caseOf(pos(), 'discount_rules.php::member_discount::c1'));
    expect(outcome.note).toEqual({ en: 'The two versions return different results.', id: 'Kedua versi mengembalikan hasil yang berbeda.' });
  });

  it('still matches where the cap hides the changed rate', () => {
    const outcome = runCase(pos(), tampered(), caseOf(pos(), 'discount_rules.php::member_discount::c3'));
    expect([outcome.status, outcome.legacy.value, outcome.modern.value]).toEqual(['match', 250, 250]);
  });

  it('reports an error, not a pass, when the migrated function is missing', () => {
    const without = analyze('pos-cut', [file('discount_rules.php', "<?php\nfunction line_total($price, $qty) {\n    return $price * $qty;\n}\n")]);
    const outcome = runCase(pos(), migrateProject(without, 'nextjs-prisma'), caseOf(pos(), 'discount_rules.php::calculate_tax::e3'));
    expect(outcome.status).toBe('error');
    expect(outcome.legacy).toEqual({ ok: true, value: 0.1, output: '', error: null });
    expect(outcome.modern.ok).toBe(false);
    expect(outcome.note?.en).toMatch(/^The runner could not execute the migrated version: /);
    expect(outcome.note?.id).toMatch(/^Runner tidak dapat menjalankan versi hasil migrasi: /);
    expect(summarize([outcome]).passed).toBe(0);
  });

  it('reports an error when the function exists on neither side', () => {
    const outcome = runCase(pos(), migrateProject(pos(), 'nextjs-prisma'), manual('discount_rules.php', 'no_such_function', [1]));
    expect(outcome.status).toBe('error');
    expect(outcome.note?.en).toMatch(/^The runner could not execute the legacy version: /);
  });
});

describe('ambiguous Python 2 division', () => {
  const analysis = () => analyze('bonus', [file('bonus.py', PY_SNIPPET)]);

  it.each(TARGET_IDS)('is surfaced as a mismatch on %s instead of being hidden', (target) => {
    const report = runParity(analysis(), migrateProject(analysis(), target));
    expect(report.results.map((r) => [r.case.id, r.case.args, r.status, r.legacy.value, r.modern.value])).toEqual([
      ['bonus.py::bonus::n1', [1000], 'match', 0, 0],
      ['bonus.py::bonus::e1', [999], 'match', 0, 0],
      ['bonus.py::bonus::e2', [1001], 'match', 200.20000000000002, 200.20000000000002],
      ['bonus.py::half::n1', [1], 'mismatch', 0, 0.5],
    ]);
    expect([report.total, report.passed, report.failed, report.score]).toEqual([4, 3, 1, 75]);
    expect(report.skipped).toEqual([{ file: 'bonus.py', functionName: 'cleanup', reason: 'calls external code: os.system' }]);
  });
});

describe('legacy language semantics are carried over', () => {
  const php = () =>
    analyze('sem-php', [
      file(
        'sem.php',
        [
          '<?php',
          'function half_up($a) {',
          '    return round($a);',
          '}',
          'function money($a) {',
          '    return number_format($a, 2);',
          '}',
          'function whole($a, $b) {',
          '    return intval($a / $b);',
          '}',
          'function label($a) {',
          '    return "Total: " . $a;',
          '}',
          '',
        ].join('\n'),
      ),
    ]);
  const python = () =>
    analyze('sem-py', [
      file(
        'sem.py',
        ['def div(a, b):', '    return int(a) / int(b)', '', 'def rnd(a):', '    return round(a, 1)', '', 'def fmt(a):', '    return "%.2f" % a', ''].join('\n'),
      ),
    ]);
  const js = () =>
    analyze('sem-js', [
      file(
        'sem.js',
        [
          'function rnd(a) {',
          '  return Math.round(a);',
          '}',
          'function fixed(a) {',
          '  return a.toFixed(2);',
          '}',
          'function num(s) {',
          '  return parseInt(s, 10);',
          '}',
          '',
        ].join('\n'),
      ),
    ]);

  const check = (analysis: ProjectAnalysis, path: string, rows: Array<[string, Json[], Json]>) => {
    for (const target of TARGET_IDS) {
      const migration = migrateProject(analysis, target);
      for (const [fn, args, expected] of rows) {
        const outcome = runCase(analysis, migration, manual(path, fn, args));
        const label = `${target} ${fn}(${JSON.stringify(args)})`;
        expect([label, outcome.legacy.value, outcome.modern.value, outcome.status]).toEqual([label, expected, expected, 'match']);
      }
    }
  };

  it('PHP: round() goes half away from zero, intval() truncates, numbers print without a trailing .0', () => {
    check(php(), 'sem.php', [
      ['half_up', [2.5], 3],
      ['half_up', [-2.5], -3],
      ['half_up', [1.4], 1],
      ['money', [1234.5], '1,234.50'],
      ['money', [0.005], '0.01'],
      ['whole', [7, 2], 3],
      ['whole', [-7, 2], -3],
      ['label', [1.5], 'Total: 1.5'],
      ['label', [3], 'Total: 3'],
    ]);
  });

  it('Python 2: integer division floors, round() goes half away from zero', () => {
    check(python(), 'sem.py', [
      ['div', [7, 2], 3],
      ['div', [-7, 2], -4],
      ['div', [6, 3], 2],
      ['rnd', [0.25], 0.3],
      ['rnd', [-0.25], -0.3],
      ['fmt', [2.5], '2.50'],
      ['fmt', [1234.5], '1234.50'],
    ]);
  });

  it('JavaScript: Math.round() goes half up, toFixed() pads, parseInt() stops at the first non-digit', () => {
    check(js(), 'sem.js', [
      ['rnd', [2.5], Math.round(2.5)],
      ['rnd', [-2.5], Math.round(-2.5)],
      ['rnd', [-2.6], Math.round(-2.6)],
      ['fixed', [2.5], (2.5).toFixed(2)],
      ['fixed', [1234.5], (1234.5).toFixed(2)],
      ['num', ['12px'], parseInt('12px', 10)],
      ['num', ['42'], 42],
    ]);
  });
});

describe('result shape', () => {
  it('returns the case it was given and a non-negative duration', () => {
    const testCase = caseOf(pos(), 'receipt.php::format_money::c1');
    const outcome = runCase(pos(), migrateProject(pos(), 'react-ts'), testCase);
    expect(outcome.case).toBe(testCase);
    expect(outcome.durationMs).toBeGreaterThanOrEqual(0);
    expect(Object.keys(outcome).sort()).toEqual(['case', 'durationMs', 'legacy', 'modern', 'note', 'status']);
  });

  it('does not change the arguments of a case', () => {
    const testCase = caseOf(pos(), 'discount_rules.php::calculate_totals::c1');
    const before = JSON.stringify(testCase.args);
    runCase(pos(), migrateProject(pos(), 'nextjs-prisma'), testCase);
    expect(JSON.stringify(testCase.args)).toBe(before);
  });

  it('gives the same verdict every time', () => {
    const migration = migrateProject(portal(), 'fastapi-pydantic');
    const strip = (r: ParityResult) => ({ ...r, durationMs: 0 });
    expect(runParity(portal(), migration).results.map(strip)).toEqual(runParity(portal(), migration).results.map(strip));
  });
});

describe('value helpers', () => {
  it('compares numbers up to floating-point noise only', () => {
    expect(sameJson(0.1 + 0.2, 0.3)).toBe(true);
    expect(sameJson(1e12, 1e12 + 1)).toBe(true);
    expect(sameJson(90, 90.01)).toBe(false);
    expect(sameJson(0, 1e-8)).toBe(false);
  });

  it('compares structures exactly', () => {
    expect(sameJson({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(sameJson({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameJson([1, 2], [1, 2, 3])).toBe(false);
    expect(sameJson([1, 2], { 0: 1, 1: 2 })).toBe(false);
    expect(sameJson('1', 1)).toBe(false);
    expect(sameJson(null, 0)).toBe(false);
    expect(sameJson(null, null)).toBe(true);
    expect(sameJson(true, 1)).toBe(false);
  });

  it('keeps Python floats apart from whole numbers when reading arguments', () => {
    expect(fromJson(2.5, 'py2')).toEqual(new PyFloat(2.5));
    expect(fromJson(2, 'py2')).toBe(2);
    expect(fromJson(2.5, 'php')).toBe(2.5);
    expect(fromJson(2.5, 'js')).toBe(2.5);
    const record = fromJson({ rate: 0.5, tags: ['a'] }, 'py3');
    expect(record).toBeInstanceOf(Map);
    expect((record as Map<string, unknown>).get('rate')).toEqual(new PyFloat(0.5));
  });

  it('turns results back into plain data', () => {
    expect(toJson(new PyFloat(1.5))).toBe(1.5);
    expect(toJson(undefined)).toBeNull();
    expect(toJson(new Map<string, number | string[]>([['n', 1], ['list', ['a']]]))).toEqual({ n: 1, list: ['a'] });
    expect(toJson(NaN)).toBe('NaN');
    expect(toJson(Infinity)).toBe('Infinity');
    expect(Object.is(toJson(-0), 0)).toBe(true);
  });

  it('round-trips plain data', () => {
    const data: Json = { id: 7, name: 'x', price: 1.25, tags: ['a', 'b'], nested: { ok: true, none: null } };
    for (const ops of ['php', 'js', 'py2', 'py3'] as const) expect(toJson(fromJson(data, ops))).toEqual(data);
  });

  it('recognises numeric text the way PHP does', () => {
    for (const text of ['12', ' 12', '-3.5', '.5', '1e3', '+7', '6.']) expect([text, isNumericText(text)]).toEqual([text, true]);
    for (const text of ['', 'abc', '12px', '1,000', '0x1A', '1e']) expect([text, isNumericText(text)]).toEqual([text, false]);
  });
});
