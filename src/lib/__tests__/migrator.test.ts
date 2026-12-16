import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { analyzeProject } from '@/lib/analyzer';
import { payrollProject, portalProject, posProject } from '@/data/fixtures';
import { buildDiff, buildZip, bundleFiles, bundleName, FIX_CATALOG, inferSchema, migrateProject, TARGETS, targetInfo } from '@/lib/migrator';
import type { FixCategory, MigrationResult, ProjectAnalysis, ProjectMigration, TargetStack } from '@/lib/types';
import { ALL_PROJECTS, analysisOf, analyze, generatedFiles, payroll, portal, pos, starter, typeCheck } from './helpers';

const TARGET_IDS: TargetStack[] = ['nextjs-prisma', 'react-ts', 'fastapi-pydantic'];
const TS_TARGETS: TargetStack[] = ['nextjs-prisma', 'react-ts'];
const FIX_ORDER: FixCategory[] = ['sql', 'secret', 'eval', 'command', 'xss', 'input', 'equality', 'division', 'rounding', 'scope', 'async', 'deprecated', 'logging', 'types'];

function resultOf(migration: ProjectMigration, path: string): MigrationResult {
  const result = migration.results.find((r) => r.file === path);
  if (!result) throw new Error(`No migration result for ${path}`);
  return result;
}

const codeOf = (migration: ProjectMigration, path: string): string => resultOf(migration, path).code;
const supportOf = (migration: ProjectMigration, path: string): string => {
  const found = migration.support.find((f) => f.path === path);
  if (!found) throw new Error(`No support file ${path}`);
  return found.content;
};

/** `sql@17/27 xss@41` — every fix of a file with the legacy lines it touched. */
const fixSig = (result: MigrationResult): string => result.fixes.map((f) => `${f.category}@${f.lines.join('/')}`).join(' ');
/** `manual@5 runtime-call@16` — what the migrator left for a person. */
const openSig = (result: MigrationResult): string => result.unresolved.map((u) => `${u.kind}@${u.line}`).join(' ');
const linesOf = (text: string): string[] => {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
};
/** Code with comment lines removed, so a note about what was removed does not count as the thing itself. */
const withoutComments = (code: string): string =>
  code
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\/\*|\*|#)/.test(line))
    .join('\n');

interface Expected {
  file: string;
  ts: string;
  py: string;
  /** fixes and open items on the Next.js target */
  fixes: string;
  open: string;
  /** lines added / removed on the Next.js target */
  diff: [number, number];
}

const POS: Expected[] = [
  { file: 'index.php', ts: 'src/lib/index.ts', py: 'app/index.py', fixes: 'sql@17/27 xss@41/42/48/50 input@7/14/15/16/26 equality@18/32', open: 'manual@5 runtime-call@16', diff: [59, 42] },
  { file: 'db.php', ts: 'src/lib/db.ts', py: 'app/db.py', fixes: 'sql@31/39 secret@6 equality@32/40 deprecated@9/10/14/16/24 types@12/21/30/38', open: '', diff: [31, 34] },
  { file: 'checkout.php', ts: 'src/lib/checkout.ts', py: 'app/checkout.py', fixes: 'sql@39/46/47/51 xss@17/25 input@9/10/11 deprecated@43', open: 'manual@7', diff: [52, 48] },
  { file: 'discount_rules.php', ts: 'src/lib/discount-rules.ts', py: 'app/discount_rules.py', fixes: 'equality@29/31/33 rounding@16/24/40/47/60 types@10/19/27/43/50/66', open: '', diff: [76, 57] },
  { file: 'receipt.php', ts: 'src/lib/receipt.ts', py: 'app/receipt.py', fixes: 'xss@11/15/16/28 types@3/7', open: '', diff: [55, 26] },
];

const PORTAL: Expected[] = [
  { file: 'app.js', ts: 'src/lib/app.ts', py: 'app/app.py', fixes: 'secret@2 eval@73 equality@33/72 scope@2/3/12/13/20/37/71 async@21/43/48/53', open: 'manual@5 manual@73', diff: [63, 56] },
  { file: 'cart.js', ts: 'src/lib/cart.ts', py: 'app/cart.py', fixes: 'equality@10/45 scope@2/3/4/5/6/9/24/44/62/63 types@8/17/61', open: '', diff: [42, 32] },
  { file: 'pricing.js', ts: 'src/lib/pricing.ts', py: 'app/pricing.py', fixes: 'equality@19/21/41 scope@2/3/4/7/8/18/39/51/52/53/54 types@6/14/31/50', open: '', diff: [37, 20] },
  { file: 'dom_render.js', ts: 'src/lib/dom-render.ts', py: 'app/dom_render.py', fixes: 'xss@9/23/34 equality@13 scope@3/4/5/10/30 async@31 types@22/29', open: 'manual@9', diff: [31, 18] },
];

const PAYROLL: Expected[] = [
  { file: 'run_payroll.py', ts: 'src/lib/run-payroll.ts', py: 'app/run_payroll.py', fixes: 'sql@17 secret@9 eval@24 rounding@41 scope@11/12/45 deprecated@52/66/70/74 logging@52/70/74 types@21/32/44', open: 'runtime-call@61 manual@77', diff: [96, 66] },
  { file: 'tax_calc.py', ts: 'src/lib/tax-calc.ts', py: 'app/tax_calc.py', fixes: 'rounding@31/39/55 types@10/29/34/42/50', open: '', diff: [64, 47] },
  { file: 'overtime.py', ts: 'src/lib/overtime.ts', py: 'app/overtime.py', fixes: 'division@15/43 rounding@28 types@9/13/22/31/41/47', open: '', diff: [50, 43] },
  { file: 'export_csv.py', ts: 'src/lib/export-csv.ts', py: 'app/export_csv.py', fixes: 'secret@6 command@31 deprecated@25 logging@25 types@9/13/17/29', open: 'runtime-call@19 runtime-call@20', diff: [45, 23] },
];

const FIXTURES: Array<[string, () => ProjectAnalysis, Expected[]]> = [
  ['POS Cashier', pos, POS],
  ['Order Portal', portal, PORTAL],
  ['Payroll', payroll, PAYROLL],
];

/** Every migration the suite looks at: four projects on three targets. */
const everyMigration = (): Array<[string, ProjectAnalysis, ProjectMigration]> =>
  ALL_PROJECTS.flatMap((project) =>
    TARGET_IDS.map((target): [string, ProjectAnalysis, ProjectMigration] => {
      const analysis = analysisOf(project);
      return [`${project.id} -> ${target}`, analysis, migrateProject(analysis, target)];
    }),
  );

describe('target stacks', () => {
  it('offers the three stacks in a fixed order', () => {
    expect(TARGETS.map((t) => [t.id, t.label, t.language, t.extension])).toEqual([
      ['nextjs-prisma', 'Next.js + TypeScript + Prisma', 'typescript', 'ts'],
      ['react-ts', 'React + TypeScript', 'typescript', 'ts'],
      ['fastapi-pydantic', 'FastAPI + Pydantic', 'python', 'py'],
    ]);
  });

  it('describes every stack in both languages', () => {
    for (const target of TARGETS) {
      expect(target.description.en.length).toBeGreaterThan(20);
      expect(target.description.id.length).toBeGreaterThan(20);
      expect(target.description.id).not.toBe(target.description.en);
    }
  });

  it('looks a stack up by id and falls back to the first one', () => {
    for (const target of TARGETS) expect(targetInfo(target.id)).toBe(target);
    expect(targetInfo('cobol' as TargetStack)).toBe(TARGETS[0]);
  });
});

describe('fix catalogue', () => {
  it('covers exactly the fourteen fix categories', () => {
    expect(Object.keys(FIX_CATALOG).sort()).toEqual([...FIX_ORDER].sort());
  });

  it('marks the six security fixes and nothing else', () => {
    const security = FIX_ORDER.filter((c) => FIX_CATALOG[c].security);
    expect(security).toEqual(['sql', 'secret', 'eval', 'command', 'xss', 'input']);
  });

  it('explains each fix in one plain sentence, in English and Indonesian', () => {
    for (const category of FIX_ORDER) {
      const { title, detail } = FIX_CATALOG[category];
      for (const text of [title.en, title.id]) expect(text.length).toBeGreaterThan(5);
      for (const text of [detail.en, detail.id]) {
        expect(text.endsWith('.')).toBe(true);
        expect(text.slice(0, -1)).not.toMatch(/\. [A-Z]/);
      }
      expect(detail.id).not.toBe(detail.en);
    }
  });

  it('uses the documented titles', () => {
    expect(FIX_CATALOG.sql.title.en).toBe('SQL is parameterised');
    expect(FIX_CATALOG.secret.title.en).toBe('Secrets moved to environment variables');
    expect(FIX_CATALOG.eval.title.en).toBe('eval() replaced by a safe arithmetic parser');
    expect(FIX_CATALOG.command.title.en).toBe('Shell command replaced by an argument list');
    expect(FIX_CATALOG.rounding.title.id).toBe('Perilaku pembulatan dipertahankan');
  });
});

describe.each(FIXTURES)('%s: files, fixes and open items', (_name, analysis, expected) => {
  it('migrates every file, in project order, to the expected path', () => {
    for (const target of TARGET_IDS) {
      const migration = migrateProject(analysis(), target);
      expect(migration.projectId).toBe(analysis().project.id);
      expect(migration.target).toBe(targetInfo(target));
      expect(migration.results.map((r) => r.file)).toEqual(expected.map((e) => e.file));
      expect(migration.results.map((r) => r.outputPath)).toEqual(expected.map((e) => (target === 'fastapi-pydantic' ? e.py : e.ts)));
    }
  });

  it('applies the expected fixes at the expected legacy lines', () => {
    const migration = migrateProject(analysis(), 'nextjs-prisma');
    for (const e of expected) expect([e.file, fixSig(resultOf(migration, e.file))]).toEqual([e.file, e.fixes]);
  });

  it('lists what it could not resolve', () => {
    const migration = migrateProject(analysis(), 'nextjs-prisma');
    for (const e of expected) expect([e.file, openSig(resultOf(migration, e.file))]).toEqual([e.file, e.open]);
  });

  it('applies the same fixes on the React target', () => {
    const next = migrateProject(analysis(), 'nextjs-prisma');
    const react = migrateProject(analysis(), 'react-ts');
    for (const e of expected) expect(fixSig(resultOf(react, e.file))).toBe(fixSig(resultOf(next, e.file)));
  });

  it('reports the size of each rewrite', () => {
    const migration = migrateProject(analysis(), 'nextjs-prisma');
    for (const e of expected) {
      const { diff } = resultOf(migration, e.file);
      expect([e.file, diff.added, diff.removed]).toEqual([e.file, ...e.diff]);
    }
  });
});

describe('POS Cashier: generated code', () => {
  const next = () => migrateProject(pos(), 'nextjs-prisma');
  const python = () => migrateProject(pos(), 'fastapi-pydantic');

  it('sends request values to the database as parameters', () => {
    const index = codeOf(next(), 'index.php');
    expect(index).toContain('const rows = await dbFetchAll(sql`SELECT id, name, role FROM cashiers WHERE username = ${username} AND password = ${password}`);');
    expect(index).toContain('sql`SELECT sku, name, price, stock FROM products WHERE name LIKE ${`%${search}%`} ORDER BY name LIMIT 50`');
    const checkout = codeOf(next(), 'checkout.php');
    expect(checkout).toContain('VALUES (${cashierId}, ${cardNo}, ${totals.subtotal}, ${totals.discount}, ${totals.tax}, ${totals.total})`;');
    expect(checkout).toContain('await dbQuery(sql_`UPDATE products SET stock = stock - ${item.qty} WHERE id = ${item.id}`);');
    expect(codeOf(next(), 'db.php')).toContain('await dbFetchAll(sql_`SELECT id, sku, name, price, stock FROM products WHERE sku = ${sku}`)');
  });

  it('uses placeholders, not string building, on the Python target', () => {
    const index = codeOf(python(), 'index.php');
    expect(index).toContain('rows = db_fetch_all(Query("SELECT id, name, role FROM cashiers WHERE username = %s AND password = %s", (username, password)))');
    expect(index).toContain('Query("SELECT sku, name, price, stock FROM products WHERE name LIKE %s ORDER BY name LIMIT 50", (f"%{search}%",))');
  });

  it('never leaves a quoted variable inside SQL text', () => {
    for (const target of TARGET_IDS) {
      for (const result of migrateProject(pos(), target).results) {
        // the legacy shape was `= '$username'` / `LIKE '%$search%'`: a quote opened inside SQL and filled from a variable
        expect(result.code).not.toMatch(/(=|LIKE)\s*'(\$|\{|%\$|%\{|%s|" ?\+)/);
      }
    }
  });

  it('reads request fields through validating accessors', () => {
    const index = codeOf(next(), 'index.php');
    expect(index).toContain("const username = field(page.body, 'username');");
    expect(index).toContain("const search = isSet(page.query.q) ? field(page.query, 'q') : '';");
    const checkout = codeOf(next(), 'checkout.php');
    expect(checkout).toContain("const skus = fieldList(page.body, 'sku');");
    expect(checkout).not.toMatch(/\$_(GET|POST|REQUEST|SESSION)/);
  });

  it('escapes dynamic values written into the page', () => {
    const index = codeOf(next(), 'index.php');
    expect(index).toContain('page.write(escapeHtml(search));');
    expect(index).toContain('page.write(escapeHtml(p.name));');
    expect(codeOf(next(), 'checkout.php')).toContain("page.write(`<p class='error'>Unknown SKU: ${escapeHtml(skus[i])}</p>`);");
    const receipt = codeOf(next(), 'receipt.php');
    expect(receipt).toContain('page.write(escapeHtml(item.name));');
    expect(receipt).toContain('${escapeHtml(member.name)}');
    expect(codeOf(python(), 'index.php')).toContain('page.write(escape_html(search))');
  });

  it('removes the hardcoded database credentials', () => {
    for (const target of TARGET_IDS) {
      for (const [path, content] of generatedFiles(migrateProject(pos(), target))) {
        expect([path, content.includes('Kasir#2009!')]).toEqual([path, false]);
      }
    }
    expect(codeOf(next(), 'db.php')).toContain('// The database connection is configured through DATABASE_URL.');
  });

  it('replaces the removed mysql_* API', () => {
    for (const target of TARGET_IDS) {
      for (const result of migrateProject(pos(), target).results) expect(result.code).not.toMatch(/\bmysql_\w+\s*\(/);
    }
    expect(codeOf(next(), 'checkout.php')).toContain('const orderId = await lastInsertId();');
  });

  it('keeps PHP rounding and integer conversion in the pricing rules', () => {
    const rules = codeOf(next(), 'discount_rules.php');
    expect(rules).toContain('export const GOLD_MIN_SPEND = 500;');
    expect(rules).toContain('export function memberDiscount(tier: string, subtotal: number): number {');
    expect(rules).toContain("if (tier === 'gold' && subtotal > GOLD_MIN_SPEND) {");
    expect(rules).toContain('return roundHalfUp(discount, 2);');
    expect(rules).toContain('points: phpInt(total / 10),');
    expect(rules).not.toContain('Math.round(');
    const py = codeOf(python(), 'discount_rules.php');
    expect(py).toContain('GOLD_MIN_SPEND = 500');
    expect(py).toMatch(/^def member_discount\(tier: str, subtotal: Number\) -> Number:$/m);
    expect(py).toContain('return round_half_up(discount, 2)');
  });

  it('turns page scripts into handlers and library files into typed functions', () => {
    expect(codeOf(next(), 'index.php')).toContain('export async function handleIndex(page: Page): Promise<string> {');
    expect(codeOf(next(), 'checkout.php')).toContain('export async function handleCheckout(page: Page): Promise<string> {');
    expect(codeOf(next(), 'receipt.php')).toContain('export function formatMoney(amount: number): string {');
    expect(codeOf(python(), 'index.php')).toMatch(/^def handle_index\(page: Page\) -> str:$/m);
  });

  it('explains the two things a person has to finish', () => {
    const index = resultOf(next(), 'index.php');
    expect(index.unresolved).toEqual([
      {
        kind: 'manual',
        line: 5,
        detail:
          'session_start() was removed: the session now arrives as the second argument of Page.fromRequest / Page.from_request. Connect it to your session store in the route.',
      },
      {
        kind: 'runtime-call',
        line: 16,
        detail: 'md5 is provided by the legacy runtime and has no automatic replacement; it is imported from the generated legacy stub and must be ported by hand.',
      },
    ]);
    expect(index.code).toContain("import { md5 } from './support/legacy';");
    expect(supportOf(next(), 'src/lib/support/legacy.ts')).toContain("export const md5 = legacyStub('md5');");
  });

  it('applies the same fixes and leaves the same open items on the Python target', () => {
    for (const e of POS) {
      const result = resultOf(python(), e.file);
      expect([e.file, fixSig(result), openSig(result)]).toEqual([e.file, e.fixes, e.open]);
    }
  });
});

describe('Order Portal: generated code', () => {
  const next = () => migrateProject(portal(), 'nextjs-prisma');
  const react = () => migrateProject(portal(), 'react-ts');
  const python = () => migrateProject(portal(), 'fastapi-pydantic');

  it('moves the API key to the environment', () => {
    expect(codeOf(next(), 'app.js')).toContain("export const API_KEY = requireEnv('API_KEY');");
    for (const target of TARGET_IDS) {
      for (const [path, content] of generatedFiles(migrateProject(portal(), target))) {
        expect([path, content.includes('sk_live_9f8a7b6c5d4e3f2a1b0c')]).toEqual([path, false]);
      }
    }
    expect(supportOf(next(), '.env.example')).toBe('API_KEY=\n');
    expect(supportOf(react(), '.env.example')).toBe('VITE_API_KEY=\n');
  });

  it('warns that a browser bundle cannot keep that key secret', () => {
    const app = resultOf(react(), 'app.js');
    expect(openSig(app)).toBe('manual@2 manual@5 manual@73');
    expect(app.unresolved[0].detail).toBe(
      'Values read from the environment are compiled into the browser bundle, where anyone can read them. Keep real secrets behind a server endpoint.',
    );
  });

  it('removes eval() and says so', () => {
    for (const target of TARGET_IDS) {
      const app = resultOf(migrateProject(portal(), target), 'app.js');
      expect(withoutComments(app.code)).not.toMatch(/\beval\s*\(/);
      expect(app.unresolved.find((u) => u.line === 73 && u.kind === 'manual')?.detail).toBe(
        'eval(saved.substring(7)) was removed. If the feature is still needed, replace it with an explicit list of allowed actions.',
      );
    }
    expect(codeOf(next(), 'app.js')).toContain('// Removed: eval(saved.substring(7)) executed arbitrary text as code.');
  });

  it('escapes values concatenated into HTML', () => {
    const dom = codeOf(next(), 'dom_render.js');
    expect(dom).toContain("html += '<tr><td>' + escapeHtml(item.name) + '</td><td>' + escapeHtml(item.qty)");
    expect(dom).toContain("$('#message').html('<div class=\"msg ' + escapeHtml(kind) + '\">' + escapeHtml(text) + '</div>').show();");
    expect(dom).toContain("escapeHtml(order.customer_note)");
  });

  it('gathers shared globals into one state object', () => {
    const cart = codeOf(next(), 'cart.js');
    expect(cart).toContain("export const cartState: CartState = { cart: [], cartWeight: 0, currentZone: 'domestic', appliedPromo: '', lastError: null };");
    expect(cart).toContain('cartState.cartWeight += weight * qty;');
    expect(cart).not.toMatch(/^\s*var /m);
    expect(codeOf(next(), 'app.js')).toContain("import { addToCart, cartState, clearCart } from './cart';");
  });

  it('flattens the nested AJAX callbacks into awaits with one error path each', () => {
    const app = codeOf(next(), 'app.js');
    expect(app).toContain("const res = await requestJson(apiBase + '/promo/check?code=' + code + '&key=' + API_KEY);");
    expect(app).toContain("order = await requestJson(apiBase + '/orders', { method: 'POST', body: {");
    expect(app).toContain("const orders = await requestJson(apiBase + '/orders/history?customer=' + order.customer_id);");
    expect(app).not.toContain('$.ajax');
    expect(app).not.toContain('$.get');
    expect(app).not.toContain('$.post');
  });

  it('keeps the pricing arithmetic exactly as written', () => {
    const pricing = codeOf(next(), 'pricing.js');
    expect(pricing).toContain('export const promoCodes: Record<string, number> = { SAVE10: 0.1, VIP20: 0.2, WELCOME5: 0.05 };');
    expect(pricing).toContain('export function calcShipping(subtotal: number, weightKg: number, zone: string): number {');
    expect(pricing).toContain("if (code === 'VIP20' && subtotal < 100) {");
    expect(pricing).toContain('return Math.round(discount * 100) / 100;');
    expect(pricing).not.toMatch(/[^=!]==[^=]/);
  });

  it('preserves JavaScript rounding explicitly when the target is Python', () => {
    const pricing = resultOf(python(), 'pricing.js');
    expect(pricing.fixes.find((f) => f.category === 'rounding')?.lines).toEqual([11, 28, 47, 54, 60]);
    for (const target of TS_TARGETS) {
      expect(resultOf(migrateProject(portal(), target), 'pricing.js').fixes.some((f) => f.category === 'rounding')).toBe(false);
    }
  });

  it('says plainly that browser code does not belong in a Python service', () => {
    expect(PORTAL.map((e) => openSig(resultOf(python(), e.file)))).toEqual([
      'manual@5 runtime-call@5 runtime-call@5 runtime-call@7 runtime-call@46 runtime-call@71 manual@73',
      'manual@1 manual@66 runtime-call@66',
      '',
      'manual@1 manual@9 runtime-call@9 runtime-call@17 runtime-call@24 runtime-call@34',
    ]);
    expect(resultOf(python(), 'app.js').unresolved[0].detail).toMatch(/^This file drives the browser page \(DOM \/ jQuery\)\. It does not belong in a Python service/);
  });

  it('flags the import cycle on the Python target only', () => {
    const note = (other: string) => `This file and ${other} import each other. Python cannot load circular imports reliably: move what they share into one module.`;
    expect(resultOf(python(), 'cart.js').unresolved[0]).toEqual({ kind: 'manual', line: 1, detail: note('dom_render.js') });
    expect(resultOf(python(), 'dom_render.js').unresolved[0]).toEqual({ kind: 'manual', line: 1, detail: note('cart.js') });
    for (const target of TS_TARGETS) {
      for (const result of migrateProject(portal(), target).results) {
        expect(result.unresolved.some((u) => u.detail.includes('import each other'))).toBe(false);
      }
    }
  });
});

describe('Payroll: generated code', () => {
  const next = () => migrateProject(payroll(), 'nextjs-prisma');
  const react = () => migrateProject(payroll(), 'react-ts');
  const python = () => migrateProject(payroll(), 'fastapi-pydantic');

  it('replaces eval() of HR input with the arithmetic parser', () => {
    expect(codeOf(next(), 'run_payroll.py')).toContain('const amount = safeArithmetic(adj.amount_expr, true);');
    expect(codeOf(python(), 'run_payroll.py')).toContain('amount = safe_arithmetic(adj["amount_expr"], python2=True)');
    for (const target of TARGET_IDS) {
      for (const result of migrateProject(payroll(), target).results) expect(withoutComments(result.code)).not.toMatch(/\beval\s*\(/);
    }
  });

  it('parameterises the query that was built with %', () => {
    expect(codeOf(next(), 'run_payroll.py')).toContain("cur.execute('SELECT kind, amount_expr FROM adjustments WHERE emp_id = ? AND period = ?', [empId, period]);");
    expect(codeOf(python(), 'run_payroll.py')).toContain('cur.execute("SELECT kind, amount_expr FROM adjustments WHERE emp_id = %s AND period = %s", (emp_id, period))');
  });

  it('reads both passwords from the environment', () => {
    expect(codeOf(next(), 'run_payroll.py')).toContain("export const DB_PASSWORD = requireEnv('DB_PASSWORD');");
    expect(codeOf(next(), 'export_csv.py')).toContain("export const SMTP_PASSWORD = requireEnv('SMTP_PASSWORD');");
    expect(codeOf(python(), 'run_payroll.py')).toContain('DB_PASSWORD = os.environ["DB_PASSWORD"]');
    expect(codeOf(python(), 'export_csv.py')).toContain('SMTP_PASSWORD = os.environ["SMTP_PASSWORD"]');
    for (const target of TARGET_IDS) {
      for (const [path, content] of generatedFiles(migrateProject(payroll(), target))) {
        expect([path, content.includes('hr_r00t_pw'), content.includes('payroll2015!')]).toEqual([path, false, false]);
      }
    }
    expect(supportOf(next(), '.env.example')).toBe('DATABASE_URL="mysql://user:password@localhost:3306/database"\nDB_PASSWORD=\nSMTP_PASSWORD=\n');
    expect(supportOf(python(), '.env.example')).toBe('DB_PASSWORD=\nSMTP_PASSWORD=\n');
  });

  it('starts gzip with an argument list instead of a shell string', () => {
    const ts = codeOf(next(), 'export_csv.py');
    expect(ts).toContain("import { execFileSync } from 'node:child_process';");
    expect(ts).toContain("execFileSync('gzip', ['-f', path]);");
    const py = codeOf(python(), 'export_csv.py');
    expect(py).toContain('subprocess.run(["gzip", "-f", path], check=True)');
    expect(py).not.toContain('os.system');
  });

  it('keeps Python 2 integer division explicit', () => {
    const ts = codeOf(next(), 'overtime.py');
    expect(ts).toContain('const blocks = Math.floor(pyInt(otMinutes) / 30);');
    expect(ts).toContain('const weeks = Math.floor(pyInt(daysPresent) / 5);');
    expect(ts).toContain('let hours = blocks / 2.0;');
    const py = codeOf(python(), 'overtime.py');
    expect(py).toContain('blocks = int(ot_minutes) // 30');
    expect(py).toContain('weeks = int(days_present) // 5');
    expect(py).toContain('hours = blocks / 2.0');
  });

  it('keeps Python 2 rounding', () => {
    expect(codeOf(next(), 'tax_calc.py')).toContain('return pyRound(yearly / 12.0, 2);');
    expect(codeOf(python(), 'tax_calc.py')).toContain('return py2_round(yearly / 12.0, 2)');
    expect(codeOf(python(), 'run_payroll.py')).toContain('return py2_round(gross, 2)');
  });

  it('turns print statements into levelled log calls', () => {
    const ts = codeOf(next(), 'run_payroll.py');
    expect(ts).toContain("console.warn('WARNING: net pay below minimum for', emp.name);");
    expect(ts).toContain("console.error('ERROR processing employee', emp.id, e);");
    const py = codeOf(python(), 'run_payroll.py');
    expect(py).toContain('logger = logging.getLogger(__name__)');
    expect(py).toContain('logger.warning("WARNING: net pay below minimum for %s", emp["name"])');
    expect(py).toContain('logger.error("ERROR processing employee %s %s", emp["id"], e)');
    for (const result of python().results) {
      expect(result.code).not.toMatch(/^\s*print\b/m);
      expect(result.code).not.toMatch(/except \w+, \w+:/);
    }
  });

  it('moves the Python 2 database driver to a maintained one on the Python target', () => {
    const result = resultOf(python(), 'run_payroll.py');
    expect(result.code).toContain('import pymysql');
    expect(result.code).toContain('db = pymysql.connect(host="10.0.8.3", user="hr_batch", password=DB_PASSWORD, database="hr")');
    expect(result.code).not.toContain('MySQLdb');
    expect(fixSig(result)).toBe('sql@17 secret@9 eval@24 rounding@41 scope@11/12/45 deprecated@4/52/66/70/74 logging@52/70/74 types@21/32/44');
    expect(result.unresolved).toEqual([]);
    expect(supportOf(python(), 'requirements.txt')).toBe('fastapi>=0.115\npydantic>=2.7\npymysql>=1.1\nuvicorn[standard]>=0.30\n');
  });

  it('opens the CSV file the Python 3 way', () => {
    const result = resultOf(python(), 'export_csv.py');
    expect(result.code).toContain('f = open(path, "w", newline="")');
    expect(fixSig(result)).toBe('secret@6 command@31 deprecated@19/25 logging@25 types@9/13/17/29');
    expect(result.unresolved).toEqual([]);
  });

  it('contains the mutable module globals', () => {
    const ts = codeOf(next(), 'run_payroll.py');
    expect(ts).toContain('export const runPayrollState: RunPayrollState = { total_processed: 0, errors: [] };');
    expect(ts).toContain('runPayrollState.total_processed = runPayrollState.total_processed + 1;');
    expect(codeOf(python(), 'run_payroll.py')).toContain('run_payroll_state = {"total_processed": 0, "errors": []}');
  });

  it('names what has no automatic replacement in TypeScript', () => {
    const run = resultOf(next(), 'run_payroll.py');
    expect(run.unresolved).toEqual([
      {
        kind: 'runtime-call',
        line: 61,
        detail: 'MySQLdb is provided by the legacy runtime and has no automatic replacement; it is imported from the generated legacy stub and must be ported by hand.',
      },
      {
        kind: 'manual',
        line: 77,
        detail: 'The `if __name__ == "__main__"` entry point was not carried over; call the exported function from your job runner or route handler.',
      },
    ]);
    const legacy = supportOf(next(), 'src/lib/support/legacy.ts');
    for (const name of ['MySQLdb', 'csv', 'open']) expect(legacy).toContain(`export const ${name} = legacyStub('${name}');`);
  });

  it('warns that a batch job cannot run in the browser', () => {
    const run = resultOf(react(), 'run_payroll.py');
    expect(run.unresolved.filter((u) => u.kind === 'manual').map((u) => u.line)).toEqual([9, 59, 77]);
    expect(run.unresolved.find((u) => u.line === 59)?.detail).toBe(
      'This file starts a process or reads the command line, which a browser cannot do. Run it on a server (choose the Next.js or FastAPI target) or move it behind an API.',
    );
  });
});

describe('scaffolding', () => {
  const paths = (analysis: ProjectAnalysis, target: TargetStack) => migrateProject(analysis, target).support.map((f) => f.path);

  it('adds what a Next.js project needs', () => {
    expect(paths(pos(), 'nextjs-prisma')).toEqual([
      'src/lib/support/runtime.ts', 'src/lib/support/db.ts', 'src/lib/support/legacy.ts', 'package.json', 'tsconfig.json', 'src/app/layout.tsx',
      'src/app/page.tsx', 'src/app/index/route.ts', 'src/app/checkout/route.ts', '.env.example', 'prisma/schema.prisma', 'MIGRATION_NOTES.md',
    ]);
    expect(paths(portal(), 'nextjs-prisma')).toEqual([
      'src/lib/support/runtime.ts', 'package.json', 'tsconfig.json', 'src/app/layout.tsx', 'src/app/page.tsx', '.env.example', 'MIGRATION_NOTES.md',
    ]);
    expect(paths(payroll(), 'nextjs-prisma')).toEqual([
      'src/lib/support/runtime.ts', 'src/lib/support/db.ts', 'src/lib/support/legacy.ts', 'package.json', 'tsconfig.json', 'src/app/layout.tsx',
      'src/app/page.tsx', '.env.example', 'prisma/schema.prisma', 'MIGRATION_NOTES.md',
    ]);
  });

  it('adds what a Vite + React project needs', () => {
    expect(paths(pos(), 'react-ts')).toEqual([
      'src/lib/support/runtime.ts', 'src/lib/support/db.ts', 'src/lib/support/legacy.ts', 'package.json', 'tsconfig.json', 'vite.config.ts',
      'index.html', 'src/main.tsx', 'src/App.tsx', 'MIGRATION_NOTES.md',
    ]);
    expect(paths(portal(), 'react-ts')).toEqual([
      'src/lib/support/runtime.ts', 'package.json', 'tsconfig.json', 'vite.config.ts', 'index.html', 'src/main.tsx', 'src/App.tsx', '.env.example',
      'MIGRATION_NOTES.md',
    ]);
    expect(paths(payroll(), 'react-ts')).not.toContain('prisma/schema.prisma');
  });

  it('adds what a FastAPI project needs', () => {
    expect(paths(pos(), 'fastapi-pydantic')).toEqual([
      'app/__init__.py', 'app/support/__init__.py', 'app/support/runtime.py', 'app/support/db.py', 'app/support/legacy.py', 'app/main.py',
      'requirements.txt', '.env.example', 'MIGRATION_NOTES.md',
    ]);
    expect(paths(portal(), 'fastapi-pydantic')).toEqual([
      'app/__init__.py', 'app/support/__init__.py', 'app/support/runtime.py', 'app/support/legacy.py', 'app/main.py', 'requirements.txt',
      '.env.example', 'MIGRATION_NOTES.md',
    ]);
    expect(paths(payroll(), 'fastapi-pydantic')).toEqual([
      'app/__init__.py', 'app/support/__init__.py', 'app/support/runtime.py', 'app/main.py', 'requirements.txt', '.env.example', 'MIGRATION_NOTES.md',
    ]);
    expect(paths(starter(), 'fastapi-pydantic')).toEqual([
      'app/__init__.py', 'app/support/__init__.py', 'app/support/runtime.py', 'app/support/db.py', 'app/main.py', 'requirements.txt', '.env.example',
      'MIGRATION_NOTES.md',
    ]);
  });

  it('wires each former page script to a route handler', () => {
    const route = supportOf(migrateProject(pos(), 'nextjs-prisma'), 'src/app/checkout/route.ts');
    expect(route).toContain("import { handleCheckout } from '@/lib/checkout';");
    expect(route).toContain('const page = await Page.fromRequest(request);');
    expect(route).toContain('if (error instanceof ValidationError) return new Response(error.message, { status: 400 });');
    expect(route).toContain('export const POST = respond;');
    const main = supportOf(migrateProject(starter(), 'fastapi-pydantic'), 'app/main.py');
    expect(main).toContain('from .pasted import handle_pasted');
    expect(main).toMatch(/^async def serve_pasted\(request: Request\) -> HTMLResponse:$/m);
  });

  it('writes a package.json that matches the code it ships with', () => {
    const next = JSON.parse(supportOf(migrateProject(pos(), 'nextjs-prisma'), 'package.json'));
    expect(next.name).toMatch(/^[a-z0-9-]+-migrated$/);
    expect(next.private).toBe(true);
    expect(next.scripts).toEqual({ dev: 'next dev', build: 'next build', start: 'next start', typecheck: 'tsc --noEmit', postinstall: 'prisma generate' });
    expect(Object.keys(next.dependencies)).toEqual(expect.arrayContaining(['next', 'react', 'react-dom', '@prisma/client']));
    expect(next.dependencies.jquery).toBeUndefined();

    const portalNext = JSON.parse(supportOf(migrateProject(portal(), 'nextjs-prisma'), 'package.json'));
    expect(portalNext.dependencies.jquery).toBe('^3.7.1');
    expect(portalNext.devDependencies['@types/jquery']).toBe('^3.5.30');
    expect(portalNext.dependencies['@prisma/client']).toBeUndefined();
    expect(portalNext.scripts.postinstall).toBeUndefined();

    const vite = JSON.parse(supportOf(migrateProject(portal(), 'react-ts'), 'package.json'));
    expect(vite.type).toBe('module');
    expect(vite.scripts.dev).toBe('vite');
    expect(vite.dependencies.next).toBeUndefined();
    expect(vite.dependencies.jquery).toBe('^3.7.1');
  });

  it('writes a tsconfig.json that parses', () => {
    for (const target of TS_TARGETS) {
      const config = JSON.parse(supportOf(migrateProject(pos(), target), 'tsconfig.json'));
      expect(config.compilerOptions.strict).toBe(true);
    }
  });

  it('never puts a real value into .env.example', () => {
    for (const [name, , migration] of everyMigration()) {
      const env = migration.support.find((f) => f.path === '.env.example');
      if (!env) continue;
      for (const line of linesOf(env.content)) {
        expect([name, line]).toEqual([name, expect.stringMatching(/^(DATABASE_URL="?mysql:\/\/user:password@localhost:3306\/database"?|[A-Z][A-Z0-9_]*=)$/)]);
      }
    }
  });
});

describe('migration notes', () => {
  const notes = () => supportOf(migrateProject(pos(), 'nextjs-prisma'), 'MIGRATION_NOTES.md');

  it('opens with the project and the target', () => {
    expect(linesOf(notes())[0]).toBe(`# Migration notes: ${pos().project.name} → Next.js + TypeScript + Prisma`);
    expect(notes()).toContain('nothing was sent to an external service.');
  });

  it('lists every file with its fix and review counts', () => {
    for (const row of [
      '| index.php | src/lib/index.ts | 4 | 2 |',
      '| db.php | src/lib/db.ts | 5 | 0 |',
      '| checkout.php | src/lib/checkout.ts | 4 | 1 |',
      '| discount_rules.php | src/lib/discount-rules.ts | 3 | 0 |',
      '| receipt.php | src/lib/receipt.ts | 2 | 0 |',
    ]) {
      expect(notes()).toContain(row);
    }
  });

  it('explains each fix with the legacy lines it touched', () => {
    expect(notes()).toContain(`- **SQL is parameterised** (legacy lines 17, 27): ${FIX_CATALOG.sql.detail.en}`);
    expect(notes()).toContain(`- **Secrets moved to environment variables** (legacy line 6): ${FIX_CATALOG.secret.detail.en}`);
  });

  it('repeats the open items under their own heading', () => {
    const tail = notes().split('## Needs a person')[1];
    expect(tail).toContain('- `index.php:5`: session_start() was removed');
    expect(tail).toContain('- `index.php:16`: md5 is provided by the legacy runtime');
    expect(tail).toContain('- `checkout.php:7`: session_start() was removed');
  });

  it('says so when nothing is left open', () => {
    const analysis = analyze('clean', [{ path: 'vat.ts', language: 'typescript', content: 'export function vat(amount: number): number {\n  return amount * 0.11;\n}\n' }]);
    const text = supportOf(migrateProject(analysis, 'nextjs-prisma'), 'MIGRATION_NOTES.md');
    expect(text).toContain('Nothing was left unresolved.');
  });

  it('ends with the commands for the chosen stack', () => {
    expect(notes()).toContain('1. npm install\n2. copy `.env.example` to `.env` and fill it in\n3. npm run typecheck\n4. npm run dev\n');
    expect(supportOf(migrateProject(pos(), 'fastapi-pydantic'), 'MIGRATION_NOTES.md')).toContain('4. uvicorn app.main:app --reload\n');
  });
});

describe('Prisma schema inference', () => {
  it('lists the POS tables with the columns seen in the SQL', () => {
    const schema = inferSchema(pos());
    expect(schema).not.toBeNull();
    expect([...(schema ?? '').matchAll(/^model (\w+) \{$/gm)].map((m) => m[1])).toEqual(['Cashier', 'Member', 'OrderItem', 'Order', 'Product']);
    expect(schema).toContain(
      ['model Product {', '  id    Int @id @default(autoincrement())', '  name  String?', '  price Decimal?', '  sku   String?', '  stock Int?', '', '  @@map("products")', '}'].join('\n'),
    );
    expect(schema).toContain('  member_card String?');
    expect(schema).toContain('  order_id   Int?');
    expect(schema).toContain('provider = "mysql"');
  });

  it('lists the payroll tables', () => {
    const schema = inferSchema(payroll()) ?? '';
    expect([...schema.matchAll(/^model (\w+) \{$/gm)].map((m) => m[1])).toEqual(['Adjustment', 'Employee']);
    expect(schema).toContain('  active          Boolean?');
    expect(schema).toContain('  base_salary     Decimal?');
    expect(schema).toContain('  @@map("employees")');
  });

  it('returns nothing for a project without SQL', () => {
    expect(inferSchema(portal())).toBeNull();
    expect(inferSchema(analyze('empty', []))).toBeNull();
  });

  it('ships the schema with the Prisma target only', () => {
    expect(supportOf(migrateProject(pos(), 'nextjs-prisma'), 'prisma/schema.prisma')).toBe(inferSchema(pos()));
    for (const target of ['react-ts', 'fastapi-pydantic'] as const) {
      expect(migrateProject(pos(), target).support.some((f) => f.path === 'prisma/schema.prisma')).toBe(false);
    }
  });
});

describe('diff', () => {
  it('pairs a replaced line and reports what was added', () => {
    const diff = buildDiff('a.php', 'a.ts', 'one\ntwo\nthree\n', 'one\n2\nthree\nfour\n');
    expect([diff.added, diff.removed]).toEqual([2, 1]);
    expect(diff.rows).toEqual([
      { left: { line: 1, text: 'one' }, right: { line: 1, text: 'one' }, type: 'context' },
      { left: { line: 2, text: 'two' }, right: { line: 2, text: '2' }, type: 'change' },
      { left: { line: 3, text: 'three' }, right: { line: 3, text: 'three' }, type: 'context' },
      { left: null, right: { line: 4, text: 'four' }, type: 'add' },
    ]);
    expect(diff.unified).toEqual([
      { type: 'context', text: 'one', oldLine: 1, newLine: 1 },
      { type: 'remove', text: 'two', oldLine: 2, newLine: null },
      { type: 'add', text: '2', oldLine: null, newLine: 2 },
      { type: 'context', text: 'three', oldLine: 3, newLine: 3 },
      { type: 'add', text: 'four', oldLine: null, newLine: 4 },
    ]);
    expect(diff.patch).toContain('--- a.php\tlegacy');
    expect(diff.patch).toContain('+++ a.ts\tmigrated');
    expect(diff.patch).toContain('@@ -1,3 +1,4 @@');
  });

  it('reports a pure removal', () => {
    const diff = buildDiff('a', 'b', 'one\ntwo\n', 'one\n');
    expect([diff.added, diff.removed]).toEqual([0, 1]);
    expect(diff.rows[1]).toEqual({ left: { line: 2, text: 'two' }, right: null, type: 'remove' });
  });

  it('reports nothing for identical text', () => {
    const diff = buildDiff('a', 'a', 'same\ntext\n', 'same\ntext\n');
    expect([diff.added, diff.removed]).toEqual([0, 0]);
    expect(diff.rows.every((r) => r.type === 'context')).toBe(true);
  });

  it('handles empty input on either side', () => {
    expect(buildDiff('a', 'b', '', '')).toMatchObject({ added: 0, removed: 0, rows: [], unified: [] });
    expect(buildDiff('a', 'b', '', 'x\ny\n')).toMatchObject({ added: 2, removed: 0 });
    expect(buildDiff('a', 'b', 'x\ny\n', '')).toMatchObject({ added: 0, removed: 2 });
  });

  it('ignores Windows line endings', () => {
    const unix = buildDiff('a', 'b', 'one\ntwo\n', 'one\n2\n');
    const windows = buildDiff('a', 'b', 'one\r\ntwo\r\n', 'one\r\n2\r\n');
    expect(windows).toEqual(unix);
    expect(windows.patch).not.toContain('\r');
  });

  it('can be replayed into both files for every migrated file', () => {
    for (const [name, analysis, migration] of everyMigration()) {
      for (const result of migration.results) {
        const source = analysis.project.files.find((f) => f.path === result.file)?.content ?? '';
        const { diff } = result;
        const label = `${name} ${result.file}`;
        expect([label, diff.unified.filter((l) => l.type !== 'add').map((l) => l.text)]).toEqual([label, linesOf(source)]);
        expect([label, diff.unified.filter((l) => l.type !== 'remove').map((l) => l.text)]).toEqual([label, linesOf(result.code)]);
        expect(diff.unified.filter((l) => l.type === 'add').length).toBe(diff.added);
        expect(diff.unified.filter((l) => l.type === 'remove').length).toBe(diff.removed);
        expect(diff.rows.filter((r) => r.left).map((r) => r.left?.line)).toEqual(linesOf(source).map((_, i) => i + 1));
        expect(diff.rows.filter((r) => r.right).map((r) => r.right?.line)).toEqual(linesOf(result.code).map((_, i) => i + 1));
        expect(diff.patch.startsWith(`Index: ${result.file}\n`) || diff.patch.includes(`--- ${result.file}\tlegacy`)).toBe(true);
        expect(diff.patch).toContain(`+++ ${result.outputPath}\tmigrated`);
      }
    }
  });
});

describe('download bundle', () => {
  it('names the archive after the project and the target', () => {
    expect(bundleName(migrateProject(pos(), 'nextjs-prisma'))).toBe('pos-php5-nextjs-prisma.zip');
    expect(bundleName(migrateProject(payroll(), 'fastapi-pydantic'))).toBe('payroll-py2-fastapi-pydantic.zip');
  });

  it('lists the migrated modules first, then the scaffolding, each path once', () => {
    for (const [name, , migration] of everyMigration()) {
      const files = bundleFiles(migration);
      const paths = files.map((f) => f.path);
      expect([name, new Set(paths).size]).toEqual([name, paths.length]);
      expect(paths.slice(0, migration.results.length)).toEqual(migration.results.map((r) => r.outputPath));
      expect(paths.slice(migration.results.length)).toEqual(migration.support.map((f) => f.path));
      for (const path of paths) expect(path).toMatch(/^[\w.@-]+(\/[\w.@-]+)*$/);
    }
  });

  it('zips exactly those files with their content', async () => {
    const migration = migrateProject(pos(), 'nextjs-prisma');
    const bytes = await buildZip(migration);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]);
    const zip = await JSZip.loadAsync(bytes);
    const entries = Object.values(zip.files).filter((f) => !f.dir);
    const expected = bundleFiles(migration);
    expect(entries.map((f) => f.name).sort()).toEqual(expected.map((f) => f.path).sort());
    for (const file of expected) expect(await zip.file(file.path)?.async('string')).toBe(file.content);
  });

  it('produces the same bytes every time', async () => {
    const migration = migrateProject(portal(), 'fastapi-pydantic');
    const first = await buildZip(migration);
    const second = await buildZip(migration);
    expect(Buffer.from(first).equals(Buffer.from(second))).toBe(true);
  });

  it('still produces a project skeleton when there is nothing to migrate', async () => {
    const analysis = analyze('empty', []);
    for (const target of TARGET_IDS) {
      const migration = migrateProject(analysis, target);
      expect(migration.results).toEqual([]);
      expect(migration.support.map((f) => f.path)).toContain('MIGRATION_NOTES.md');
      const zip = await JSZip.loadAsync(await buildZip(migration));
      expect(Object.values(zip.files).filter((f) => !f.dir).length).toBe(migration.support.length);
    }
  });
});

describe('properties of every migration', () => {
  it('returns the cached migration for the same analysis and target', () => {
    const analysis = pos();
    expect(migrateProject(analysis, 'nextjs-prisma')).toBe(migrateProject(analysis, 'nextjs-prisma'));
    expect(migrateProject(analysis, 'react-ts')).not.toBe(migrateProject(analysis, 'nextjs-prisma'));
  });

  it('is deterministic across independent analyses', () => {
    for (const project of [posProject, portalProject, payrollProject]) {
      for (const target of TARGET_IDS) {
        const a = migrateProject(analyzeProject(project), target);
        const b = migrateProject(analyzeProject(project), target);
        expect(a).not.toBe(b);
        expect(bundleFiles(a)).toEqual(bundleFiles(b));
        expect(a.results.map((r) => [r.fixes, r.unresolved])).toEqual(b.results.map((r) => [r.fixes, r.unresolved]));
      }
    }
  });

  it('does not change the analysis it was given', () => {
    const analysis = analyzeProject(posProject);
    const before = JSON.stringify(analysis.parsed);
    for (const target of TARGET_IDS) migrateProject(analysis, target);
    expect(JSON.stringify(analysis.parsed)).toBe(before);
  });

  it('labels every result consistently', () => {
    for (const [name, analysis, migration] of everyMigration()) {
      expect(migration.results.map((r) => r.file)).toEqual(analysis.project.files.map((f) => f.path));
      for (const result of migration.results) {
        const label = `${name} ${result.file}`;
        expect(result.target).toBe(migration.target.id);
        expect(result.unit.path).toBe(result.file);
        expect([label, result.outputPath.endsWith(`.${migration.target.extension}`)]).toEqual([label, true]);
        expect(result.outputPath.startsWith(migration.target.language === 'python' ? 'app/' : 'src/lib/')).toBe(true);
        const header =
          migration.target.language === 'python'
            ? `"""Migrated from ${result.file} by LogicLift (${migration.target.label})."""`
            : `// Migrated from ${result.file} by LogicLift (${migration.target.label}).`;
        expect([label, linesOf(result.code)[0]]).toEqual([label, header]);
        expect(result.code.endsWith('\n')).toBe(true);
        expect(result.code).not.toContain('\r');
        expect(result.code).not.toContain('\t');
        expect(result.code).not.toMatch(/\bundefined\b|\[object Object\]|\bNaN\b(?!\()/);
      }
    }
  });

  it('records fixes in a fixed order with catalogue text and real line numbers', () => {
    for (const [name, analysis, migration] of everyMigration()) {
      for (const result of migration.results) {
        const label = `${name} ${result.file}`;
        const lineCount = linesOf(analysis.project.files.find((f) => f.path === result.file)?.content ?? '').length;
        const order = result.fixes.map((f) => FIX_ORDER.indexOf(f.category));
        expect([label, order]).toEqual([label, [...order].sort((a, b) => a - b)]);
        expect(new Set(order).size).toBe(order.length);
        for (const fix of result.fixes) {
          expect(fix.id).toBe(`${fix.category}:${result.file}`);
          expect(fix.security).toBe(FIX_CATALOG[fix.category].security);
          expect(fix.title).toBe(FIX_CATALOG[fix.category].title);
          expect(fix.detail).toBe(FIX_CATALOG[fix.category].detail);
          expect([label, fix.category, fix.lines.length > 0]).toEqual([label, fix.category, true]);
          expect(fix.lines).toEqual([...new Set(fix.lines)].sort((a, b) => a - b));
          expect(fix.lines[0]).toBeGreaterThanOrEqual(1);
          expect([label, fix.category, fix.lines[fix.lines.length - 1] <= lineCount]).toEqual([label, fix.category, true]);
        }
      }
    }
  });

  it('records open items in line order, once each, with an explanation', () => {
    for (const [name, analysis, migration] of everyMigration()) {
      for (const result of migration.results) {
        const label = `${name} ${result.file}`;
        const lineCount = linesOf(analysis.project.files.find((f) => f.path === result.file)?.content ?? '').length;
        const lines = result.unresolved.map((u) => u.line);
        expect([label, lines]).toEqual([label, [...lines].sort((a, b) => a - b)]);
        const keys = result.unresolved.map((u) => `${u.kind}|${u.line}|${u.detail}`);
        expect(new Set(keys).size).toBe(keys.length);
        for (const item of result.unresolved) {
          expect(['unparsed', 'runtime-call', 'manual']).toContain(item.kind);
          expect(item.line).toBeGreaterThanOrEqual(1);
          expect(item.line).toBeLessThanOrEqual(lineCount);
          expect(item.detail.length).toBeGreaterThan(20);
          expect(item.detail.endsWith('.')).toBe(true);
        }
      }
    }
  });

  it('fixes every auto-fixable security finding category it reports', () => {
    // each finding the analyzer calls auto-fixable is in a file where the matching fix was applied
    const byRule: Record<string, FixCategory> = {
      'SEC-SQLI': 'sql', 'SEC-SECRET': 'secret', 'SEC-EVAL': 'eval', 'SEC-XSS': 'xss', 'SEC-CMD': 'command', 'SEC-INPUT': 'input',
    };
    for (const [name, analysis, migration] of everyMigration()) {
      for (const finding of analysis.findings) {
        const category = byRule[finding.ruleId];
        if (!category || !finding.autoFixable) continue;
        const applied = resultOf(migration, finding.file).fixes.map((f) => f.category);
        expect([name, finding.id, applied.includes(category)]).toEqual([name, finding.id, true]);
      }
    }
  });

  it('resolves every relative import of the generated Python', () => {
    for (const project of ALL_PROJECTS) {
      const migration = migrateProject(analysisOf(project), 'fastapi-pydantic');
      const files = generatedFiles(migration);
      for (const [path, content] of files) {
        if (!path.endsWith('.py')) continue;
        for (const match of content.matchAll(/^from (\.[\w.]*) import (\(([^)]*)\)|.+)$/gm)) {
          const dir = path.slice(0, path.lastIndexOf('/'));
          const target = `${dir}/${match[1].slice(1).replace(/\./g, '/')}.py`;
          const label = `${project.id} ${path} -> ${match[1]}`;
          expect([label, files.has(target)]).toEqual([label, true]);
          const names = (match[3] ?? match[2]).split(',').map((n) => n.trim().replace(/\s+as\s+\w+$/, '')).filter(Boolean);
          const targetModule = files.get(target) ?? '';
          for (const imported of names) {
            const defined = new RegExp(`^(?:(?:async )?def|class) ${imported}\\b|^${imported}\\s*(?::[^=\\n]+)?=`, 'm').test(targetModule);
            expect([label, imported, defined]).toEqual([label, imported, true]);
          }
        }
      }
    }
  });
});

describe('generated TypeScript compiles under strict mode', () => {
  it.each(ALL_PROJECTS.map((p) => [p.id, p] as const))(
    '%s',
    (_id, project) => {
      for (const target of TS_TARGETS) {
        const problems = typeCheck(generatedFiles(migrateProject(analysisOf(project), target)));
        expect([target, problems]).toEqual([target, []]);
      }
    },
    180_000,
  );
});
