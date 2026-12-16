import { afterEach, describe, expect, it, vi } from 'vitest';
import { portalProject } from '@/data/fixtures';
import { migrateProject } from '@/lib/migrator';
import { buildCases, runCase } from '@/lib/tester';
import { sameJson } from '@/lib/tester/values';
import type { Json, ParityCase, ProjectAnalysis, ProjectMigration } from '@/lib/types';
import { analyze, file, JS_SNIPPET, payroll, PHP_SNIPPET, portal, pos, PY_SNIPPET, sandbox, starter, toCamel, TS_SNIPPET } from './helpers';
import type { Sandbox } from './helpers';

/**
 * The parity runner interprets the migrated program. This suite goes one step further and executes
 * the TypeScript that is actually written to the download: transpiled and run in a sandbox whose
 * database, shell and environment are inert recorders.
 */

const RUNTIME = 'src/lib/support/runtime.ts';
const PAYROLL_ENV = { DB_PASSWORD: 'from-env-db', SMTP_PASSWORD: 'from-env-smtp' };
const PROBE = "__import__('os').system('id')";

const BASKET: Json = [
  { id: 1, name: 'Rice 5kg', price: 62.5, qty: 4 },
  { id: 2, name: 'Cooking oil 2L', price: 31.9, qty: 12 },
];
const ITEMS: Json = [
  { id: 'A1', name: 'Label printer', price: 48.9, qty: 1 },
  { id: 'B7', name: 'Thermal roll', price: 3.25, qty: 6 },
];
const EMPLOYEE = { id: 17, name: 'Sari', grade: 'staff', base_salary: '6200', days_present: '21', ot_minutes: 310, holiday_minutes: 0 };

type Bag = Record<string, unknown>;

interface PageLike {
  query: Bag;
  body: Bag;
  cookies: Bag;
  session: Bag;
  server: Bag;
  headers: Record<string, string>;
  write(...parts: unknown[]): void;
  render(): string;
  header(line: string): void;
  endSession(): void;
}

interface PageClass {
  new (init?: { body?: Bag; query?: Bag; cookies?: Bag; session?: Bag; server?: Bag }): PageLike;
  fromRequest(request: Request, session?: Bag): Promise<PageLike>;
}

type Handler = (request: Request) => Promise<Response>;

const nextjs = (analysis: ProjectAnalysis): ProjectMigration => migrateProject(analysis, 'nextjs-prisma');
const pageClass = (box: Sandbox): PageClass => box.load(RUNTIME).Page as PageClass;
const plain = (value: unknown): Json => (value === undefined ? null : (JSON.parse(JSON.stringify(value)) as Json));

function outputOf(migration: ProjectMigration, source: string): string {
  const found = migration.results.find((r) => r.file === source);
  if (!found) throw new Error(`No migrated file for ${source}`);
  return found.outputPath;
}

function thrown(run: () => unknown): Error {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error('Expected the call to throw');
}

const probe = (path: string, functionName: string, args: Json[]): ParityCase => ({
  id: `${path}::${functionName}::m`,
  file: path,
  functionName,
  name: { en: 'Manual case', id: 'Kasus manual' },
  kind: 'normal',
  args,
  curated: false,
});

/** Every combination of the given argument lists. */
function grid(...axes: Json[][]): Json[][] {
  return axes.reduce<Json[][]>((rows, axis) => rows.flatMap((row) => axis.map((value) => [...row, value])), [[]]);
}

type Call = [file: string, functionName: string, args: Json[]];
const calls = (path: string, functionName: string, argLists: Json[][]): Call[] => argLists.map((args) => [path, functionName, args]);

/**
 * Runs each call three ways: the legacy source and the migrated program in the parity interpreter,
 * and the generated TypeScript for real. Returns a line for every call where they do not all agree.
 */
function disagreements(analysis: ProjectAnalysis, box: Sandbox, list: Call[]): string[] {
  const migration = nextjs(analysis);
  const problems: string[] = [];
  for (const [path, functionName, args] of list) {
    const label = `${path}::${functionName}(${JSON.stringify(args).slice(1, -1)})`;
    const outcome = runCase(analysis, migration, probe(path, functionName, args));
    if (outcome.status !== 'match') {
      problems.push(`${label}: interpreter ${outcome.status} ${outcome.note?.en ?? ''}`);
      continue;
    }
    let actual: Json;
    try {
      actual = plain(box.call(outputOf(migration, path), toCamel(functionName), ...structuredClone(args)));
    } catch (error) {
      problems.push(`${label}: generated code threw ${String(error)}`);
      continue;
    }
    if (!sameJson(actual, outcome.legacy.value)) problems.push(`${label}: generated ${JSON.stringify(actual)}, legacy ${JSON.stringify(outcome.legacy.value)}`);
  }
  return problems;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('generated TypeScript returns what the legacy code returns', () => {
  const fixtures: Array<[string, () => ProjectAnalysis, Record<string, string>, number]> = [
    ['POS Cashier', pos, {}, 25],
    ['Order Portal', portal, {}, 22],
    ['Payroll', payroll, PAYROLL_ENV, 21],
    ['starter snippet', starter, {}, 4],
  ];

  it.each(fixtures)('%s: every planned parity case, executed for real', (_name, analysis, env, count) => {
    const box = sandbox(nextjs(analysis()), { env });
    const planned = buildCases(analysis()).cases.filter((c) => c.kind !== 'security');
    expect(planned.length).toBe(count);
    expect(disagreements(analysis(), box, planned.map((c) => [c.file, c.functionName, c.args]))).toEqual([]);
    expect(box.db).toEqual([]);
    expect(box.shell).toEqual([]);
  });

  it('POS pricing rules agree on inputs around every threshold', { timeout: 30_000 }, () => {
    const box = sandbox(nextjs(pos()));
    const list: Call[] = [
      ...calls('discount_rules.php', 'line_total', grid([0, 0.01, 1.005, 19.99, 62.5, 1234.565], [0, 1, 9, 10, 11, 250])),
      ...calls('discount_rules.php', 'member_discount', grid(['gold', 'silver', 'none', 'GOLD', ''], [0, 199.99, 200, 499.99, 500, 500.01, 1666.67, 5000.01])),
      ...calls('discount_rules.php', 'calculate_tax', grid([-0.01, 0, 0.05, 0.15, 1.005, 511.85, 99999.995])),
      ...calls('discount_rules.php', 'apply_ramadan_promo', grid([0, 1000, 1000.01, 2500.5])),
      ...calls('discount_rules.php', 'cart_subtotal', [[[]], [BASKET], [[{ id: 9, name: 'Tea', price: 1.005, qty: 3 }]]]),
      ...calls('discount_rules.php', 'calculate_totals', grid([BASKET, []], ['gold', 'silver', 'none'])),
      ...calls('receipt.php', 'format_money', grid([0, 0.005, 0.995, 999.995, 1000, 1234567.891, -1234.5])),
    ];
    expect(list.length).toBe(103);
    expect(disagreements(pos(), box, list)).toEqual([]);
  });

  it('payroll rules agree on inputs around every bracket and cap', { timeout: 30_000 }, () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    const adjustments = (expr: string, kind = 'bonus'): Json => [{ kind, amount_expr: expr }];
    const list: Call[] = [
      ...calls('tax_calc.py', 'annual_tax', grid([0, 54000, 54000.5, 104000, 104001, 304000, 304001, 554000, 554001, 1200000])),
      ...calls('tax_calc.py', 'monthly_tax', grid([0, 4500, 4500.01, 8450.75, 12345.67, 60000])),
      ...calls('tax_calc.py', 'pension_contribution', grid([0, 1000, 1234.5, 7999.99, 8000, 8000.01, 12000])),
      ...calls('tax_calc.py', 'health_deduction', grid(['contract', 'manager', 'director', 'staff', '', 'Manager'])),
      ...calls('tax_calc.py', 'net_pay', [[8450.75, 7000, 'staff'], [1300, 800, 'contract'], [25000, 20000, 'director']]),
      ...calls('overtime.py', 'hourly_rate', grid([0, 5190, 6200.5])),
      ...calls('overtime.py', 'billable_ot_hours', grid([0, 29, 30, 59, 89, 3600, 3629, 5000, '90'])),
      ...calls('overtime.py', 'overtime_pay', [[5190, 400, 125], [6200, 310, 0], [4321.5, 59, 61], [0, 600, 600]]),
      ...calls('overtime.py', 'attendance_bonus', [[22, 22], [21, 22], [20, 22], [19, 22], [0, 22]]),
      ...calls('overtime.py', 'meal_allowance', grid([0, 4, 5, 19, 22, '21'])),
      ...calls('overtime.py', 'night_shift_premium', grid([0, 39.5, 40, 40.5])),
      ...calls('export_csv.py', 'format_amount', grid([0, 1234.5, 0.125, 0.375, 2.675, 1.005, 1000000, 99.995])),
      ...calls('run_payroll.py', 'gross_pay', [
        [EMPLOYEE, 22],
        [{ ...EMPLOYEE, days_present: '22' }, 22],
        [{ ...EMPLOYEE, base_salary: '4321.50', days_present: '10', ot_minutes: 95, holiday_minutes: 61 }, 20],
      ]),
      ...calls('run_payroll.py', 'apply_adjustments', [
        [5200, []],
        [5200, adjustments('7 / 2')],
        [5200, adjustments('7.0 / 2')],
        [5200, adjustments('(100 + 50) * 2', 'deduction')],
        [5200, adjustments('-7 % 3')],
        [5200, adjustments('125', 'note')],
      ]),
    ];
    expect(list.length).toBe(80);
    expect(disagreements(payroll(), box, list)).toEqual([]);
  });

  it('whole-number division in an HR formula keeps its Python 2 meaning', () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    const apply = (expr: string) => box.call('src/lib/run-payroll.ts', 'applyAdjustments', 5200, [{ kind: 'bonus', amount_expr: expr }]);
    expect(apply('7 / 2')).toBe(5203);
    expect(apply('7.0 / 2')).toBe(5203.5);
    expect(apply('-7 % 3')).toBe(5202);
    expect(apply('0.02 * 5200')).toBeCloseTo(5304, 9);
  });
});

describe('order portal pricing against the legacy file run as it is', () => {
  interface Pricing {
    calcSubtotal(items: Json): number;
    calcShipping(subtotal: number, weightKg: number, zone: string): number;
    calcPromoDiscount(subtotal: number, code: string): number;
    calcOrderTotal(items: Json, weightKg: number, zone: string, code: string): Json;
  }

  // pricing.js is plain browser JavaScript without DOM access, so Node can run the original file
  const source = portalProject.files.find((f) => f.path === 'pricing.js')?.content ?? '';
  const legacy = new Function(`${source}\n;return { calcSubtotal, calcShipping, calcPromoDiscount, calcOrderTotal };`)() as Pricing;
  const migrated = sandbox(nextjs(portal())).load('src/lib/pricing.ts') as unknown as Pricing;

  const SUBTOTALS = [0, 10, 74.99, 75, 75.01, 99.99, 100, 180, 250, 250.01, 900];
  const WEIGHTS = [0, 3, 10, 10.01, 14.5, 33.333];
  const ZONES = ['domestic', 'remote', 'international', 'other'];
  const CODES = ['', 'save10', 'SAVE10', 'vip20', 'VIP20', 'WELCOME5', 'FREESTUFF', 'constructor'];
  const BASKETS: Json[] = [[], ITEMS, [{ price: 0.1, qty: 3 }], [{ price: 1.005, qty: 1 }], [{ price: 499.99, qty: 4 }, { price: 0.01, qty: 1 }]];

  it('runs the original pricing.js', () => {
    expect(source).toContain('function calcShipping');
    expect(legacy.calcShipping(40, 14.5, 'international')).toBe(31.25);
    expect(legacy.calcPromoDiscount(180, 'save10')).toBe(18);
    expect(legacy.calcOrderTotal(ITEMS, 2.4, 'remote', 'WELCOME5')).toEqual({ subtotal: 68.4, discount: 3.42, shipping: 12, tax: 5.2, total: 82.18 });
  });

  it('computes identical subtotals', () => {
    for (const items of BASKETS) expect([items, migrated.calcSubtotal(items)]).toEqual([items, legacy.calcSubtotal(items)]);
  });

  it('computes identical shipping for every zone, weight and subtotal', () => {
    for (const subtotal of SUBTOTALS) {
      for (const weight of WEIGHTS) {
        for (const zone of ZONES) {
          expect([subtotal, weight, zone, migrated.calcShipping(subtotal, weight, zone)]).toEqual([subtotal, weight, zone, legacy.calcShipping(subtotal, weight, zone)]);
        }
      }
    }
  });

  it('computes identical promo discounts, including unknown and oddly-cased codes', () => {
    for (const subtotal of SUBTOTALS) {
      for (const code of CODES) {
        expect([subtotal, code, migrated.calcPromoDiscount(subtotal, code)]).toEqual([subtotal, code, legacy.calcPromoDiscount(subtotal, code)]);
      }
    }
  });

  it('computes identical order totals', () => {
    for (const items of BASKETS) {
      for (const zone of ZONES) {
        for (const code of CODES) {
          expect([items, zone, code, migrated.calcOrderTotal(items, 12.5, zone, code)]).toEqual([items, zone, code, legacy.calcOrderTotal(items, 12.5, zone, code)]);
        }
      }
    }
  });

  it('agrees with the parity interpreter on the same inputs', { timeout: 30_000 }, () => {
    const box = sandbox(nextjs(portal()));
    const list: Call[] = [
      ...calls('pricing.js', 'calcSubtotal', BASKETS.map((items) => [items])),
      ...calls('pricing.js', 'calcShipping', grid([0, 74.99, 75, 75.01], [0, 10, 10.01, 14.5, 33.333], ZONES)),
      ...calls('pricing.js', 'calcPromoDiscount', grid([0, 99.99, 100, 180, 250, 250.01, 900], ['', 'save10', 'SAVE10', 'vip20', 'WELCOME5', 'FREESTUFF'])),
      ...calls('pricing.js', 'calcOrderTotal', [[ITEMS, 2.4, 'remote', 'WELCOME5'], [[], 0, 'domestic', ''], [ITEMS, 12, 'international', 'VIP20']]),
    ];
    expect(list.length).toBe(130);
    expect(disagreements(portal(), box, list)).toEqual([]);
  });
});

describe('POS: SQL injection payloads stay out of the statement', () => {
  const INJECTION = "x' OR '1'='1";
  const SEARCH = "%' UNION SELECT username, password, 1, 1 FROM cashiers -- ";
  const CATALOG = [
    { id: 1, sku: 'RICE5', name: 'Rice 5kg', price: 62.5, stock: 50 },
    { id: 2, sku: 'OIL2', name: 'Cooking oil 2L', price: 31.9, stock: 40 },
    { id: 3, sku: 'SOAP', name: 'Soap & <Co>', price: 2, stock: 1 },
  ];
  const rows = (text: string, params: unknown[]): unknown[] => {
    if (text.includes('LAST_INSERT_ID')) return [{ id: 991 }];
    if (text.includes('FROM products WHERE sku')) return CATALOG.filter((p) => p.sku === params[0]);
    if (text.includes('FROM products')) return [{ sku: 'A"1', name: '<script>alert(1)</script>', price: 1234.5, stock: 3 }];
    if (text.includes('FROM members')) return params[0] === 'M-1' ? [{ id: 3, name: 'Bu <b>Ani</b>', tier: 'gold', points: 10 }] : [];
    return [];
  };
  const FIND_PRODUCT = 'SELECT id, sku, name, price, stock FROM products WHERE sku = ?';
  const FIND_MEMBER = 'SELECT id, name, tier, points FROM members WHERE card_no = ?';
  const INSERT_ORDER = 'INSERT INTO orders (cashier_id, member_card, subtotal, discount, tax, total) VALUES (?, ?, ?, ?, ?, ?)';
  const INSERT_ITEM = 'INSERT INTO order_items (order_id, product_id, qty, price) VALUES (?, ?, ?, ?)';
  const UPDATE_STOCK = 'UPDATE products SET stock = stock - ? WHERE id = ?';
  const LAST_ID = 'SELECT LAST_INSERT_ID() AS id';

  it('binds the product lookup value', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    expect(await box.call('src/lib/db.ts', 'findProduct', INJECTION)).toBeNull();
    expect(box.db).toEqual([{ method: 'query', text: FIND_PRODUCT, params: [INJECTION] }]);
    expect(await box.call('src/lib/db.ts', 'findProduct', 'OIL2')).toEqual(CATALOG[1]);
  });

  it('binds the member lookup value', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    expect(await box.call('src/lib/db.ts', 'findMember', "M-1' --")).toBeNull();
    expect(box.db).toEqual([{ method: 'query', text: FIND_MEMBER, params: ["M-1' --"] }]);
  });

  it('binds the search text and escapes everything it prints', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const Page = pageClass(box);
    const page = new Page({ query: { q: SEARCH }, session: { cashier_id: 7, cashier_name: 'Bu <Sari>' } });
    const html = await box.call('src/lib/index.ts', 'handleIndex', page);
    expect(box.db).toEqual([
      { method: 'query', text: 'SELECT sku, name, price, stock FROM products WHERE name LIKE ? ORDER BY name LIMIT 50', params: [`%${SEARCH}%`] },
    ]);
    expect(html).toBe(page.render());
    expect(html).toContain('Cashier: Bu &lt;Sari&gt;');
    expect(html).toContain('value="%&#039; UNION SELECT username, password, 1, 1 FROM cashiers -- ">');
    expect(html).toContain('<td>&lt;script&gt;alert(1)&lt;/script&gt;</td>');
    expect(html).toContain('<td>$1,234.50</td>');
    expect(html).toContain('name="sku[]" value="A&quot;1">');
    expect(html).not.toContain('<script>');
  });

  it('shows the login form, and no product form, to a visitor without a session', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const Page = pageClass(box);
    const html = String(await box.call('src/lib/index.ts', 'handleIndex', new Page()));
    expect(html).toContain('<form method="post" action="index.php">');
    expect(html).not.toContain('checkout.php');
    expect(box.db.map((c) => c.params)).toEqual([['%%']]);
  });

  it('logs out without touching the database', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const Page = pageClass(box);
    const page = new Page({ query: { logout: '1' }, session: { cashier_id: 7, cashier_name: 'Sari' } });
    expect(await box.call('src/lib/index.ts', 'handleIndex', page)).toBe('');
    expect(page.session).toEqual({});
    expect(page.headers).toEqual({ location: 'index.php' });
    expect(box.db).toEqual([]);
  });

  it('refuses to log anyone in while md5 is still a legacy stub', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const Page = pageClass(box);
    const page = new Page({ body: { username: "admin' --", password: 'x' } });
    await expect(box.call('src/lib/index.ts', 'handleIndex', page)).rejects.toThrow('md5 comes from the legacy runtime and has not been ported yet.');
    expect(page.session).toEqual({});
    expect(box.db).toEqual([]);
  });

  it('writes a checkout with bound values only', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const Page = pageClass(box);
    const page = new Page({
      body: { card_no: 'M-1', sku: ['RICE5', INJECTION, 'OIL2', 'SOAP'], qty: ['4', '1', '12', '5'] },
      session: { cashier_id: 7 },
    });
    const html = String(await box.call('src/lib/checkout.ts', 'handleCheckout', page));
    expect(box.db.map((c) => [c.method, c.text, c.params])).toEqual([
      ['query', FIND_PRODUCT, ['RICE5']],
      ['query', FIND_PRODUCT, [INJECTION]],
      ['query', FIND_PRODUCT, ['OIL2']],
      ['query', FIND_PRODUCT, ['SOAP']],
      ['query', FIND_MEMBER, ['M-1']],
      ['execute', INSERT_ORDER, [7, 'M-1', 602.18, 90.33, 51.19, 563.04]],
      ['query', LAST_ID, []],
      ['execute', INSERT_ITEM, [991, 1, 4, 62.5]],
      ['query', LAST_ID, []],
      ['execute', UPDATE_STOCK, [4, 1]],
      ['execute', INSERT_ITEM, [991, 2, 12, 31.9]],
      ['query', LAST_ID, []],
      ['execute', UPDATE_STOCK, [12, 2]],
      ['execute', 'UPDATE members SET points = points + ? WHERE card_no = ?', [56, 'M-1']],
    ]);
    for (const statement of box.db) expect(statement.text).not.toMatch(/['"]|RICE5|M-1/);

    expect(html).toContain("<p class='error'>Unknown SKU: x&#039; OR &#039;1&#039;=&#039;1</p>");
    expect(html).toContain("<p class='error'>Not enough stock for Soap &amp; &lt;Co&gt;</p>");
    expect(html).toContain('<p>Order #991</p>');
    expect(html).toContain('<td>4 x $62.50</td>');
    expect(html).toContain('<p>Subtotal: $602.18</p>');
    expect(html).toContain('<p class="discount">Member discount: -$90.33</p>');
    expect(html).toContain('<p>Tax (10%): $51.19</p>');
    expect(html).toContain('<p class="total">TOTAL: $563.04</p>');
    expect(html).toContain('<p>Thank you, Bu &lt;b&gt;Ani&lt;/b&gt;! Points earned: 56</p>');
    expect(html).not.toContain('<b>Ani</b>');
  });

  it('prices a walk-in customer without a member discount or a points update', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const Page = pageClass(box);
    const page = new Page({ body: { card_no: '', sku: ['RICE5', 'OIL2'], qty: ['10', '0'] }, session: { cashier_id: 7 } });
    const html = String(await box.call('src/lib/checkout.ts', 'handleCheckout', page));
    const writes = box.db.filter((c) => c.method === 'execute').map((c) => [c.text, c.params]);
    expect(writes).toEqual([
      [INSERT_ORDER, [7, '', 575, 0, 57.5, 632.5]],
      [INSERT_ITEM, [991, 1, 10, 62.5]],
      [UPDATE_STOCK, [10, 1]],
    ]);
    expect(html).toContain('<p class="total">TOTAL: $632.50</p>');
    expect(html).not.toContain('Member discount');
    expect(html).not.toContain('Thank you');
  });

  it('rejects a nested form value before any query runs', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const Page = pageClass(box);
    const page = new Page({ body: { card_no: { $ne: '' }, sku: ['RICE5'], qty: ['1'] }, session: { cashier_id: 7 } });
    const failure = box.call('src/lib/checkout.ts', 'handleCheckout', page) as Promise<unknown>;
    await expect(failure).rejects.toMatchObject({ name: 'ValidationError', message: 'card_no must be a single value' });
    expect(box.db).toEqual([]);
  });

  it('serves the page through the generated Next.js route handler', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const GET = box.load('src/app/index/route.ts').GET as Handler;
    const POST = box.load('src/app/index/route.ts').POST as Handler;
    expect(POST).toBe(GET);

    const ok = await GET(new Request('http://shop.test/index?q=rice'));
    expect([ok.status, ok.headers.get('content-type')]).toEqual([200, 'text/html; charset=utf-8']);
    expect(await ok.text()).toContain('<title>POS Cashier</title>');
    expect(box.db.map((c) => c.params)).toEqual([['%rice%']]);

    const redirect = await GET(new Request('http://shop.test/index?logout=1'));
    expect([redirect.status, redirect.headers.get('location'), await redirect.text()]).toEqual([302, 'index.php', '']);

    const rejected = await GET(new Request('http://shop.test/index?q[]=a&q[]=b'));
    expect([rejected.status, await rejected.text()]).toEqual([400, 'q must be a single value']);
    expect(box.db.length).toBe(1);
  });

  it('reads a posted checkout form through the route handler', async () => {
    const box = sandbox(nextjs(pos()), { rows });
    const POST = box.load('src/app/checkout/route.ts').POST as Handler;
    const body = new URLSearchParams([['card_no', 'M-1'], ['sku[]', 'RICE5'], ['qty[]', '2']]).toString();
    const response = await POST(new Request('http://shop.test/checkout', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body }));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<td>2 x $62.50</td>');
    expect(box.db.find((c) => c.text === INSERT_ITEM)?.params).toEqual([991, 1, 2, 62.5]);
  });
});

describe('payroll: secrets, shell and eval', () => {
  it('fails at start-up when a password is missing from the environment', () => {
    expect(thrown(() => sandbox(nextjs(payroll())).load('src/lib/run-payroll.ts')).message).toBe('Missing environment variable SMTP_PASSWORD');
    expect(thrown(() => sandbox(nextjs(payroll()), { env: { SMTP_PASSWORD: 'x' } }).load('src/lib/run-payroll.ts')).message).toBe('Missing environment variable DB_PASSWORD');
    expect(thrown(() => sandbox(nextjs(payroll()), { env: { ...PAYROLL_ENV, DB_PASSWORD: '' } }).load('src/lib/run-payroll.ts')).message).toBe('Missing environment variable DB_PASSWORD');
  });

  it('takes both passwords from the environment', () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    expect(box.load('src/lib/run-payroll.ts').DB_PASSWORD).toBe('from-env-db');
    expect(box.load('src/lib/export-csv.ts').SMTP_PASSWORD).toBe('from-env-smtp');
  });

  it('needs no configuration for the pure calculation modules', () => {
    const box = sandbox(nextjs(payroll()));
    expect(box.call('src/lib/tax-calc.ts', 'annualTax', 360000)).toBe(46500);
    expect(box.call('src/lib/overtime.ts', 'billableOtHours', 89)).toBe(1);
  });

  it('passes the adjustments lookup values as parameters', () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    const executed: unknown[][] = [];
    const stored = [{ kind: 'bonus', amount_expr: '150' }];
    const db = { cursor: () => ({ execute: (...args: unknown[]) => void executed.push(args), fetchall: () => stored }) };
    const period = "2015-06'; DROP TABLE adjustments; --";
    expect(box.call('src/lib/run-payroll.ts', 'loadAdjustments', db, '17 OR 1=1', period)).toBe(stored);
    expect(executed).toEqual([['SELECT kind, amount_expr FROM adjustments WHERE emp_id = ? AND period = ?', ['17 OR 1=1', period]]]);
  });

  it('hands the archive path to gzip as one argument, never to a shell', () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    const path = '/var/payroll/exports/payroll_2015-06.csv; rm -rf /';
    expect(box.call('src/lib/export-csv.ts', 'archiveExport', path)).toBeUndefined();
    expect(box.shell).toEqual([['gzip', ['-f', path]]]);
  });

  it('rejects code where HR is expected to type a number', () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    const ValidationError = box.load(RUNTIME).ValidationError as new (message: string) => Error;
    for (const expr of [PROBE, 'gross * 2', '1; 2', '2 ** 8', '', '0x10', 'abs(-1)']) {
      const error = thrown(() => box.call('src/lib/run-payroll.ts', 'applyAdjustments', 5200, [{ kind: 'bonus', amount_expr: expr }]));
      expect([expr, error instanceof ValidationError, error.name]).toEqual([expr, true, 'ValidationError']);
      expect(error.message).toBe(`Only numbers and + - * / % ( ) are allowed: ${expr}`);
    }
    expect(box.shell).toEqual([]);
  });

  it('processes an employee end to end against a fake cursor', () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    const db = { cursor: () => ({ execute: () => undefined, fetchall: () => [{ kind: 'deduction', amount_expr: '36.97' }] }) };
    const pay = box.call('src/lib/run-payroll.ts', 'processEmployee', db, EMPLOYEE, '2015-06', 22);
    expect(pay).toEqual(box.call('src/lib/tax-calc.ts', 'netPay', 6500, 6200, 'staff'));
    expect(plain(pay)).toEqual({ gross: 6500, tax: 100, pension: 310, health: 150, net: 5940 });
    expect(box.load('src/lib/run-payroll.ts').runPayrollState).toEqual({ total_processed: 1, errors: [] });
    expect(box.logs).toEqual([]);
  });

  it('applies the minimum net pay to permanent staff only, and logs it', () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    const db = { cursor: () => ({ execute: () => undefined, fetchall: () => [] }) };
    const low = { ...EMPLOYEE, name: 'Budi', base_salary: '800', days_present: '22', ot_minutes: 0 };
    expect(plain(box.call('src/lib/run-payroll.ts', 'processEmployee', db, low, '2015-06', 22))).toEqual({ gross: 1300, tax: 0, pension: 40, health: 150, net: 1200 });
    expect(box.logs).toEqual(['WARNING: net pay below minimum for Budi']);

    const contract = { ...EMPLOYEE, name: 'Rina', grade: 'contract', base_salary: '700', days_present: '10', ot_minutes: 0 };
    expect(plain(box.call('src/lib/run-payroll.ts', 'processEmployee', db, contract, '2015-06', 22))).toEqual({ gross: 443.18, tax: 0, pension: 35, health: 0, net: 408.18 });
    expect(box.logs.length).toBe(1);
    expect(box.load('src/lib/run-payroll.ts').runPayrollState).toMatchObject({ total_processed: 2 });
  });

  it('fails loudly where file output still depends on the legacy runtime', () => {
    const box = sandbox(nextjs(payroll()), { env: PAYROLL_ENV });
    expect(thrown(() => box.call('src/lib/export-csv.ts', 'exportPayslips', '2015-06', [])).message).toBe('open comes from the legacy runtime and has not been ported yet.');
    expect(box.logs).toEqual([]);
  });
});

describe('order portal: state, secrets and escaping', () => {
  it('reads the API key from the environment when the page script loads', () => {
    vi.stubGlobal('document', {});
    expect(thrown(() => sandbox(nextjs(portal())).load('src/lib/app.ts')).message).toBe('Missing environment variable API_KEY');
    const app = sandbox(nextjs(portal()), { env: { API_KEY: 'from-env' } }).load('src/lib/app.ts');
    expect([app.API_KEY, app.apiBase]).toEqual(['from-env', '/api/v1']);
  });

  it('keeps the cart in one exported state object', () => {
    const box = sandbox(nextjs(portal()));
    const state = box.load('src/lib/cart.ts').cartState;
    expect(state).toEqual({ cart: [], cartWeight: 0, currentZone: 'domestic', appliedPromo: '', lastError: null });

    expect(box.call('src/lib/cart.ts', 'addToCart', 'A1', 'Label printer', '48.90', '2', 1.5)).toBe(true);
    expect(box.call('src/lib/cart.ts', 'addToCart', 'B7', 'Thermal roll', '3.25', '6', 0.2)).toBe(true);
    expect(box.call('src/lib/cart.ts', 'addToCart', 'A1', 'Label printer', '48.90', '3', 1.5)).toBe(true);
    expect(plain(state)).toMatchObject({
      cart: [
        { id: 'A1', name: 'Label printer', price: 48.9, qty: 5, weight: 1.5 },
        { id: 'B7', name: 'Thermal roll', price: 3.25, qty: 6, weight: 0.2 },
      ],
      lastError: null,
    });
    expect((state as { cartWeight: number }).cartWeight).toBeCloseTo(8.7, 9);
    expect([box.call('src/lib/cart.ts', 'findCartIndex', 'B7'), box.call('src/lib/cart.ts', 'findCartIndex', 'Z9')]).toEqual([1, -1]);
  });

  it('enforces the 20-unit warehouse limit and rejects a bad quantity', () => {
    const box = sandbox(nextjs(portal()));
    const state = box.load('src/lib/cart.ts').cartState as { cart: unknown[]; lastError: string | null };
    const add = (qty: string) => box.call('src/lib/cart.ts', 'addToCart', 'A1', 'Label printer', '48.90', qty, 1.5);
    expect([add('abc'), state.lastError]).toEqual([false, 'Invalid quantity']);
    expect([add('0'), state.lastError]).toEqual([false, 'Invalid quantity']);
    expect([add('21'), state.lastError]).toEqual([false, 'Limit of 20 units per product']);
    expect(state.cart).toEqual([]);
    expect(add('20')).toBe(true);
    expect([add('1'), state.lastError]).toEqual([false, 'Limit of 20 units per product']);
    expect(plain(state.cart)).toEqual([{ id: 'A1', name: 'Label printer', price: 48.9, qty: 20, weight: 1.5 }]);
  });

  it('removes a line and clears the cart', () => {
    const box = sandbox(nextjs(portal()));
    const state = box.load('src/lib/cart.ts').cartState as { cart: unknown[]; cartWeight: number; appliedPromo: string };
    box.call('src/lib/cart.ts', 'addToCart', 'A1', 'Label printer', '48.90', '2', 1.5);
    box.call('src/lib/cart.ts', 'addToCart', 'B7', 'Thermal roll', '3.25', '5', 2);
    box.call('src/lib/cart.ts', 'removeFromCart', 'A1');
    box.call('src/lib/cart.ts', 'removeFromCart', 'missing');
    expect([state.cart.length, state.cartWeight]).toEqual([1, 10]);
    state.appliedPromo = 'SAVE10';
    box.call('src/lib/cart.ts', 'clearCart');
    expect(plain(state)).toMatchObject({ cart: [], cartWeight: 0, appliedPromo: '' });
  });

  it('escapes order history before it reaches innerHTML', () => {
    const history = { innerHTML: '' };
    vi.stubGlobal('document', { getElementById: (id: string) => (id === 'history' ? history : null) });
    const box = sandbox(nextjs(portal()));
    box.call('src/lib/dom-render.ts', 'renderOrderHistory', [
      { id: 12, customer_note: '<img src=x onerror=alert(1)>', total: '19.90' },
      { id: '13"', customer_note: "Leave at Dewi's desk & ring", total: 5 },
    ]);
    expect(history.innerHTML).toBe(
      '<li>#12 - &lt;img src=x onerror=alert(1)&gt; - $19.90</li><li>#13&quot; - Leave at Dewi&#039;s desk &amp; ring - $5</li>',
    );
  });

  it('renders the cart and a message without throwing', () => {
    vi.useFakeTimers();
    const box = sandbox(nextjs(portal()));
    box.call('src/lib/cart.ts', 'addToCart', 'A1', '<b>Label</b>', '48.90', '2', 1.5);
    expect(box.call('src/lib/dom-render.ts', 'renderCart')).toBeUndefined();
    expect(box.call('src/lib/dom-render.ts', 'showMessage', '<script>', 'error')).toBeUndefined();
    expect(vi.getTimerCount()).toBe(1);
    vi.runAllTimers();
  });

  it('writes the legacy cart cookie the same way', () => {
    const page = { cookie: '' };
    vi.stubGlobal('document', page);
    const box = sandbox(nextjs(portal()));
    box.call('src/lib/cart.ts', 'addToCart', 'A1', 'Label printer', '48.90', '2', 1.5);
    box.call('src/lib/cart.ts', 'addToCart', 'B7', 'Thermal roll', '3.25', '6', 0.2);
    expect(box.call('src/lib/cart.ts', 'legacyExportCart')).toBe('A1:2;B7:6;');
    expect(page.cookie).toBe('cart=A1:2;B7:6;');
  });
});

describe('pasted code, executed after migration', () => {
  it('starter snippet: fee rule and bound shipment lookup', async () => {
    const box = sandbox(nextjs(starter()));
    expect([box.call('src/lib/pasted.ts', 'shippingFee', 21, 'yes'), box.call('src/lib/pasted.ts', 'shippingFee', 20, 'no')]).toEqual([10.5, 4.5]);
    const Page = pageClass(box);
    expect(await box.call('src/lib/pasted.ts', 'handlePasted', new Page({ query: { order: '5 OR 1=1' } }))).toBe('');
    expect(box.db).toEqual([{ method: 'query', text: 'SELECT * FROM shipments WHERE order_id = ?', params: ['5 OR 1=1'] }]);

    const GET = box.load('src/app/pasted/route.ts').GET as Handler;
    const rejected = await GET(new Request('http://app.test/pasted?order[]=1'));
    expect([rejected.status, await rejected.text()]).toEqual([400, 'order must be a single value']);
    expect(box.db.length).toBe(1);
  });

  it('PHP: rounding rule, bound query and escaped output', async () => {
    const box = sandbox(nextjs(analyze('pasted-php', [file('fee.php', PHP_SNIPPET)])));
    expect([box.call('src/lib/fee.ts', 'fee', 100), box.call('src/lib/fee.ts', 'fee', 101), box.call('src/lib/fee.ts', 'fee', 1234.5)]).toEqual([0, 2.02, 24.69]);
    const Page = pageClass(box);
    const html = await box.call('src/lib/fee.ts', 'handleFee', new Page({ query: { id: '1 OR 1=1', name: '<script>x</script>' } }));
    expect(box.db).toEqual([{ method: 'query', text: 'SELECT * FROM users WHERE id = ?', params: ['1 OR 1=1'] }]);
    expect(html).toBe('&lt;script&gt;x&lt;/script&gt;&lt;script&gt;x&lt;/script&gt;');
  });

  it('JavaScript: secret from the environment, eval gone, text instead of HTML', () => {
    const migration = nextjs(analyze('pasted-js', [file('total.js', JS_SNIPPET)]));
    expect(thrown(() => sandbox(migration).load('src/lib/total.ts')).message).toBe('Missing environment variable PASSWORD');

    const out = { innerHTML: 'untouched', textContent: '' };
    vi.stubGlobal('document', { getElementById: () => out });
    const box = sandbox(migration, { env: { PASSWORD: 'from-env' } });
    // loading must not evaluate location.hash: there is no `location` here, so a surviving eval would throw
    expect(box.load('src/lib/total.ts').password).toBe('from-env');
    expect(box.call('src/lib/total.ts', 'total', [{ price: 100, qty: 3 }])).toBe(270);
    expect(box.call('src/lib/total.ts', 'total', [{ price: 19.99, qty: 3 }])).toBe(59.97);
    expect(box.call('src/lib/total.ts', 'total', [])).toBe(0);
    box.call('src/lib/total.ts', 'show', '<img src=x onerror=alert(1)>');
    expect(out).toEqual({ innerHTML: 'untouched', textContent: '<img src=x onerror=alert(1)>' });
  });

  it('Python: token from the environment, argument list instead of a shell line', () => {
    const migration = nextjs(analyze('pasted-py', [file('bonus.py', PY_SNIPPET)]));
    expect(thrown(() => sandbox(migration).load('src/lib/bonus.ts')).message).toBe('Missing environment variable API_TOKEN');

    const box = sandbox(migration, { env: { API_TOKEN: 'from-env' } });
    expect(box.load('src/lib/bonus.ts').API_TOKEN).toBe('from-env');
    expect(box.logs).toEqual(['done']);
    expect(box.call('src/lib/bonus.ts', 'bonus', 1000)).toBe(0);
    expect(box.call('src/lib/bonus.ts', 'bonus', 1500)).toBe(300);
    box.call('src/lib/bonus.ts', 'cleanup', 'x; cat /etc/passwd');
    expect(box.shell).toEqual([['rm', ['-rf', 'x; cat /etc/passwd']]]);
  });

  it('TypeScript: already-typed code keeps working', () => {
    const box = sandbox(nextjs(analyze('pasted-ts', [file('vat.ts', TS_SNIPPET)])));
    expect(box.call('src/lib/vat.ts', 'vat', 50)).toBe(0);
    expect(box.call('src/lib/vat.ts', 'vat', 51)).toBeCloseTo(5.61, 9);
  });
});

describe('runtime helpers shipped with every TypeScript project', () => {
  const runtime = sandbox(nextjs(pos())).load(RUNTIME);
  const h = (name: string) => {
    const fn = runtime[name];
    if (typeof fn !== 'function') throw new Error(`The runtime has no ${name}()`);
    return fn as (...args: unknown[]) => unknown;
  };
  const strings = (parts: TemplateStringsArray): TemplateStringsArray => parts;

  it('is the same file for every project on a target', () => {
    const text = (analysis: ProjectAnalysis) => nextjs(analysis).support.find((f) => f.path === RUNTIME)?.content;
    expect(text(portal())).toBe(text(pos()));
    expect(text(payroll())).toBe(text(pos()));
  });

  it('roundHalfUp rounds like PHP round()', () => {
    const round = h('roundHalfUp');
    expect([round(2.5), round(-2.5), round(1.005, 2), round(0.285, 2), round(1234.5678, -2), round(5.055, 2)]).toEqual([3, -3, 1.01, 0.29, 1200, 5.06]);
    expect(round(-0.001, 2)).toBe(0);
    expect(round(Infinity)).toBe(Infinity);
  });

  it('pyRound rounds like Python 2 round()', () => {
    const round = h('pyRound');
    expect([round(0.5), round(1.5), round(2.5), round(-2.5), round(2.675, 2), round(61.725, 2), round(8450.754, 2)]).toEqual([1, 2, 3, -3, 2.67, 61.73, 8450.75]);
  });

  it('converts numbers the way each legacy language did', () => {
    expect([h('phpInt')('12abc'), h('phpInt')('abc'), h('phpInt')(7.9), h('phpInt')(-7.9), h('phpInt')(true), h('phpInt')(null), h('phpInt')(' 42')]).toEqual([12, 0, 7, -7, 1, 0, 42]);
    expect([h('phpFloat')('3.5kg'), h('phpFloat')('kg'), h('phpFloat')(false)]).toEqual([3.5, 0, 0]);
    expect([h('pyInt')('42'), h('pyInt')(' 7 '), h('pyInt')(3.99), h('pyInt')(-3.99), h('pyInt')(true)]).toEqual([42, 7, 3, -3, 1]);
    expect(thrown(() => h('pyInt')('4.2')).message).toBe('invalid literal for int(): 4.2');
    expect(thrown(() => h('pyInt')(null)).message).toBe('invalid literal for int(): None');
    expect([h('pyFloat')('6200'), h('pyFloat')('1e3'), h('pyFloat')(' -0.5 ')]).toEqual([6200, 1000, -0.5]);
    expect(thrown(() => h('pyFloat')('six')).message).toBe('could not convert string to float: six');
    expect([h('pyMod')(-7, 3), h('pyMod')(7, -3), h('pyMod')(6, 3), h('pyMod')(7, 3)]).toEqual([2, -2, 0, 1]);
    expect(thrown(() => h('pyMod')(1, 0)).message).toBe('integer division or modulo by zero');
    expect([h('range')(3), h('range')(2, 5), h('range')(5, 0, -2), h('range')(0)]).toEqual([[0, 1, 2], [2, 3, 4], [5, 3, 1], []]);
    expect([h('sum')([1, 2, 3.5]), h('sum')([])]).toEqual([6.5, 0]);
    expect([h('isNumeric')('12.5'), h('isNumeric')('1e3'), h('isNumeric')('12abc'), h('isNumeric')(''), h('isNumeric')(7)]).toEqual([true, true, false, false, true]);
  });

  it('safeArithmetic evaluates arithmetic and nothing else', () => {
    const calc = h('safeArithmetic');
    expect([calc('150'), calc(' (1 + 2) * 3 '), calc('7 / 2'), calc('-7 % 3'), calc('1e3'), calc('2 - -3'), calc('10 - 4 - 3'), calc('.5 * 4'), calc(12)]).toEqual([150, 9, 3.5, -1, 1000, 5, 3, 2, 12]);
    expect(calc('0.02 * 5200')).toBeCloseTo(104, 9);
    expect([calc('7 / 2', true), calc('7.0 / 2', true), calc('-7 / 2', true), calc('-7 % 3', true), calc('(7 + 1) / 3 * 3', true)]).toEqual([3, 3.5, -4, 2, 6]);
    for (const text of [PROBE, 'process.exit(1)', '1 +', '(1', '2 ** 3', 'a', '', '1,5', '0x1F', '1;1', '`id`']) {
      expect([text, thrown(() => calc(text)).name]).toEqual([text, 'ValidationError']);
    }
    expect(thrown(() => calc('1 / 0', true)).message).toBe('Division by zero: 1 / 0');
    expect(thrown(() => calc(`1 + ${'x'.repeat(200)}`)).message.length).toBe('Only numbers and + - * / % ( ) are allowed: '.length + 80);
  });

  it('formats numbers like the legacy functions', () => {
    const number = h('formatNumber');
    expect([number(1234567.891, 2), number(1234.5), number(0.005, 2), number(999.995, 2), number(-1234.5, 1), number(1234.567, 2, ',', '.'), number('42', 2), number(0)]).toEqual([
      '1,234,567.89', '1,235', '0.01', '1,000.00', '-1,234.5', '1.234,57', '42.00', '0',
    ]);
    // PHP 8 prints 0.00 here; PHP 5 printed -0.00
    expect(number(-0.001, 2)).toBe('0.00');
    const fixed = h('formatFixed');
    expect([fixed(1234.5, 2), fixed(0.125, 2), fixed(0.375, 2), fixed(2.675, 2), fixed(0.5), fixed(1.5), fixed(2.5), fixed('7', 1), fixed(-1.005, 2)]).toEqual([
      '1234.50', '0.12', '0.38', '2.67', '0', '2', '2', '7.0', '-1.00',
    ]);
    expect([h('phpFixed')(1.005, 2), h('phpFixed')(2.5), h('phpFixed')('3.14159', 3)]).toEqual(['1.01', '3', '3.142']);
  });

  it('turns values into text like PHP and Python', () => {
    const php = h('phpStr');
    expect([php(null), php(undefined), php(true), php(false), php(0.1 + 0.2), php(12), php([1]), php(NaN), php(-Infinity), php('x')]).toEqual(['', '', '1', '', '0.3', '12', 'Array', 'NAN', '-INF', 'x']);
    const py = h('pyStr');
    expect([py(null), py(true), py(false), py(1.5), py('x')]).toEqual(['None', 'True', 'False', '1.5', 'x']);
  });

  it('escapeHtml neutralises the five HTML characters', () => {
    const escape = h('escapeHtml');
    expect(escape(`<a href="x" onclick='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; onclick=&#039;y&#039;&gt;&amp;&lt;/a&gt;');
    expect([escape(null), escape(5), escape(true), escape('plain'), escape('&amp;')]).toEqual(['', '5', '1', 'plain', '&amp;amp;']);
  });

  it('field and fieldList accept text and reject structures', () => {
    const field = h('field');
    expect([field({ a: 'x' }, 'a'), field({}, 'a'), field({ a: null }, 'a'), field({ a: 5 }, 'a'), field({ a: '' }, 'a')]).toEqual(['x', '', '', '5', '']);
    expect(thrown(() => field({ a: ['x'] }, 'a'))).toMatchObject({ name: 'ValidationError', message: 'a must be a single value' });
    expect(thrown(() => field({ a: { $gt: '' } }, 'a')).message).toBe('a must be a single value');
    expect(field({ a: 'x'.repeat(10000) }, 'a')).toHaveLength(10000);
    expect(thrown(() => field({ a: 'x'.repeat(10001) }, 'a')).message).toBe('a is too long');

    const list = h('fieldList');
    expect([list({ sku: ['a', 'b'] }, 'sku'), list({}, 'sku'), list({ sku: [1, null] }, 'sku')]).toEqual([['a', 'b'], [], ['1', '']]);
    expect(thrown(() => list({ sku: 'a' }, 'sku')).message).toBe('sku must be a list');
    expect(thrown(() => list({ sku: [['a']] }, 'sku')).message).toBe('sku must be a single value');
  });

  it('sql keeps values apart from the statement text', () => {
    const query = h('sql')(strings`SELECT * FROM t WHERE a = ${0} AND b LIKE ${0}`, "x' OR '1'='1", '%;--') as { text: string; params: unknown[] };
    expect(query).toBeInstanceOf(runtime.SqlQuery as new () => object);
    expect(query.text).toBe('SELECT * FROM t WHERE a = ? AND b LIKE ?');
    expect(query.params).toEqual(["x' OR '1'='1", '%;--']);
  });

  it('answers membership and truthiness questions like the legacy languages', () => {
    expect([h('hasKey')({ a: 1 }, 'a'), h('hasKey')({ a: 1 }, 'toString'), h('hasKey')([5, 6], 1), h('hasKey')([5, 6], 2), h('hasKey')(null, 'a')]).toEqual([true, false, true, false, false]);
    expect([h('isSet')(0), h('isSet')(''), h('isSet')(null), h('isSet')(undefined)]).toEqual([true, true, false, false]);
    expect([h('count')([1, 2]), h('count')('abc'), h('count')({ a: 1 }), h('count')(null)]).toEqual([2, 3, 1, 0]);
    expect([h('contains')([1, 2], 2), h('contains')('gold member', 'gold'), h('contains')({ a: 1 }, 'a'), h('contains')([1, 2], 3)]).toEqual([true, true, true, false]);
    expect(['0', '', 0, [], {}, null, 'a', [0], '0.0'].map((v) => h('phpTruthy')(v))).toEqual([false, false, false, false, false, false, true, true, true]);
    expect(['0', '', 0, [], {}, null, 'a', [0]].map((v) => h('pyTruthy')(v))).toEqual([true, false, false, false, false, false, true, true]);
    expect([h('entriesOf')(['a']), h('entriesOf')({ k: 1 }), h('valuesOf')({ k: 1 }), h('valuesOf')(null)]).toEqual([[[0, 'a']], [['k', 1]], [1], []]);
  });

  it('Page collects output, headers and the session', () => {
    const Page = runtime.Page as PageClass;
    const page = new Page({ session: { cashier_id: 7 } });
    page.write('a', 1.5, null, true, false, 0.1 + 0.2);
    page.header('Location: index.php?x=1:2');
    page.header('X-Frame-Options:DENY');
    page.header('not a header');
    expect(page.render()).toBe('a1.510.3');
    expect(page.headers).toEqual({ location: 'index.php?x=1:2', 'x-frame-options': 'DENY' });
    page.endSession();
    expect(page.session).toEqual({});
    expect([page.query, page.body, page.cookies, page.server]).toEqual([{}, {}, {}, {}]);
  });

  it('Page.fromRequest reads the query string, cookies, form and JSON bodies', async () => {
    const Page = runtime.Page as PageClass;
    const get = await Page.fromRequest(new Request('http://shop.test/index.php?q=rice+5kg&tag[]=a&tag[]=b', { headers: { cookie: 'sid=abc%20d; theme=dark', 'user-agent': 'till/1' } }), { cashier_id: 7 });
    expect(get.query).toEqual({ q: 'rice 5kg', tag: ['a', 'b'] });
    expect(get.cookies).toEqual({ sid: 'abc d', theme: 'dark' });
    expect(get.body).toEqual({});
    expect(get.session).toEqual({ cashier_id: 7 });
    expect(get.server).toMatchObject({ REQUEST_METHOD: 'GET', HTTP_HOST: 'shop.test', HTTP_USER_AGENT: 'till/1' });

    const form = await Page.fromRequest(
      new Request('http://shop.test/checkout.php', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'card_no=M-1&sku%5B%5D=RICE5&sku%5B%5D=OIL2' }),
    );
    expect(form.body).toEqual({ card_no: 'M-1', sku: ['RICE5', 'OIL2'] });
    expect(form.server).toMatchObject({ REQUEST_METHOD: 'POST', REQUEST_URI: '/checkout.php' });

    const json = await Page.fromRequest(new Request('http://shop.test/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"qty":2,"sku":["A"]}' }));
    expect(json.body).toEqual({ qty: 2, sku: ['A'] });
  });

  it('requireEnv never falls back to a default', () => {
    const box = sandbox(nextjs(pos()), { env: { PRESENT: 'value', EMPTY: '' } });
    const requireEnv = box.load(RUNTIME).requireEnv as (name: string) => string;
    expect(requireEnv('PRESENT')).toBe('value');
    expect(thrown(() => requireEnv('EMPTY')).message).toBe('Missing environment variable EMPTY');
    expect(thrown(() => requireEnv('ABSENT')).message).toBe('Missing environment variable ABSENT');
  });

  it('the sandbox never exposes the real environment to generated code', () => {
    const requireEnv = sandbox(nextjs(pos())).load(RUNTIME).requireEnv as (name: string) => string;
    expect(Object.keys(process.env).length).toBeGreaterThan(0);
    expect(thrown(() => requireEnv('PATH')).message).toBe('Missing environment variable PATH');
  });
});
