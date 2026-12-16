import { describe, expect, it } from 'vitest';
import type { ProjectAnalysis } from '@/lib/types';
import { ALL_PROJECTS, JS_SNIPPET, PHP_SNIPPET, PY_SNIPPET, analysisOf, analyze, file, payroll, portal, pos, signatures, starter } from './helpers';

const security = (a: ProjectAnalysis) => signatures(a.findings.filter((f) => f.kind === 'security'));

/** Security rule ids with their line, for one pasted file. */
const scan = (path: string, code: string): string[] =>
  analyze('scan', [file(path, code)])
    .findings.filter((f) => f.kind === 'security')
    .map((f) => `${f.ruleId}@${f.line}`)
    .sort();

const rules = (path: string, code: string): string[] => [...new Set(scan(path, code).map((s) => s.split('@')[0]))];

describe('security scanner on the fixtures', () => {
  it('POS Cashier: every finding, by rule, file and line', () => {
    expect(security(pos())).toEqual(
      [
        // index.php: login and product search
        'SEC-INPUT@index.php:15',
        'SEC-CRYPTO@index.php:16',
        'SEC-INPUT@index.php:16',
        'SEC-SQLI@index.php:17',
        'SEC-INPUT@index.php:26',
        'SEC-SQLI@index.php:27',
        'SEC-XSS@index.php:41',
        'SEC-XSS@index.php:42',
        'SEC-XSS@index.php:48',
        'SEC-XSS@index.php:50',
        // db.php: connection bootstrap and lookups
        'SEC-SECRET@db.php:6',
        'SEC-SQLI@db.php:31',
        'SEC-SQLI@db.php:39',
        // checkout.php: order write path
        'SEC-INPUT@checkout.php:9',
        'SEC-INPUT@checkout.php:10',
        'SEC-INPUT@checkout.php:11',
        'SEC-XSS@checkout.php:17',
        'SEC-XSS@checkout.php:25',
        'SEC-SQLI@checkout.php:39',
        'SEC-SQLI@checkout.php:46',
        'SEC-SQLI@checkout.php:47',
        'SEC-SQLI@checkout.php:51',
        // receipt.php: printed output
        'SEC-XSS@receipt.php:11',
        'SEC-XSS@receipt.php:15',
        'SEC-XSS@receipt.php:16',
        'SEC-XSS@receipt.php:28',
      ].sort(),
    );
  });

  it('Order Portal: every finding, by rule, file and line', () => {
    expect(security(portal())).toEqual(
      ['SEC-SECRET@app.js:2', 'SEC-INPUT-EXT@app.js:71', 'SEC-EVAL@app.js:73', 'SEC-XSS@dom_render.js:9', 'SEC-XSS@dom_render.js:23', 'SEC-XSS@dom_render.js:34'].sort(),
    );
  });

  it('Payroll Batch: every finding, by rule, file and line', () => {
    expect(security(payroll())).toEqual(
      [
        'SEC-SECRET@run_payroll.py:9',
        'SEC-SQLI@run_payroll.py:17',
        'SEC-EVAL@run_payroll.py:24',
        'SEC-INPUT-EXT@run_payroll.py:59',
        'SEC-SECRET@export_csv.py:6',
        'SEC-CMD@export_csv.py:31',
      ].sort(),
    );
  });

  it('custom starter', () => {
    expect(security(starter())).toEqual(['SEC-INPUT@pasted.php:14', 'SEC-SQLI@pasted.php:15']);
  });

  it('rates injection and secrets as critical, XSS and shell as high, raw input as medium', () => {
    const expected: Record<string, [severity: string, category: string]> = {
      'SEC-SQLI': ['critical', 'sql-injection'],
      'SEC-SECRET': ['critical', 'secret'],
      'SEC-EVAL': ['critical', 'code-injection'],
      'SEC-XSS': ['high', 'xss'],
      'SEC-CMD': ['high', 'command-injection'],
      'SEC-CRYPTO': ['high', 'weak-crypto'],
      'SEC-INPUT': ['medium', 'unvalidated-input'],
      'SEC-INPUT-EXT': ['medium', 'unvalidated-input'],
    };
    const seen = new Set<string>();
    for (const project of ALL_PROJECTS) {
      for (const f of analysisOf(project).findings.filter((x) => x.kind === 'security')) {
        expect([f.severity, f.category], `${f.ruleId} ${f.file}:${f.line}`).toEqual(expected[f.ruleId]);
        seen.add(f.ruleId);
      }
    }
    expect([...seen].sort()).toEqual(Object.keys(expected).sort());
  });

  it('names the table, variable or call in the title', () => {
    const title = (a: ProjectAnalysis, signature: string) => a.findings.find((f) => `${f.ruleId}@${f.file}:${f.line}` === signature)?.title.en;
    expect(title(pos(), 'SEC-SQLI@index.php:17')).toBe('SQL built from variables (cashiers)');
    expect(title(pos(), 'SEC-SQLI@checkout.php:46')).toBe('SQL built from variables (order_items)');
    expect(title(pos(), 'SEC-SECRET@db.php:6')).toBe('Hardcoded credential in `db_pass`');
    expect(title(portal(), 'SEC-SECRET@app.js:2')).toBe('Hardcoded credential in `API_KEY`');
    expect(title(payroll(), 'SEC-SECRET@export_csv.py:6')).toBe('Hardcoded credential in `SMTP_PASSWORD`');
    expect(title(payroll(), 'SEC-CMD@export_csv.py:31')).toBe('Shell command built from a variable (`os.system`)');
  });

  it('does not flag output that is escaped, formatted or built from literals only', () => {
    const lines = (a: ProjectAnalysis, path: string) => a.findings.filter((f) => f.file === path && f.ruleId === 'SEC-XSS').map((f) => f.line);
    // index.php:34 prints $error, which only ever holds '' or 'Invalid login'
    expect(lines(pos(), 'index.php')).toEqual([41, 42, 48, 50]);
    // receipt.php prints money through format_money(), which returns number_format() output
    expect(lines(pos(), 'receipt.php')).toEqual([11, 15, 16, 28]);
    const receipt = pos().project.files.find((f) => f.path === 'receipt.php')?.content.split('\n') ?? [];
    for (const line of [20, 22, 24, 25]) expect(receipt[line - 1], `receipt.php:${line}`).toMatch(/format_money\(/);
    // dom_render.js writes totals with .html('$' + n.toFixed(2)): numbers cannot carry markup
    expect(lines(portal(), 'dom_render.js')).toEqual([9, 23, 34]);
  });

  it('does not flag a query without variables', () => {
    const queries = payroll().files.flatMap((f) => f.queries);
    expect(queries.find((q) => q.line === 63)).toMatchObject({ dynamic: false, tables: ['employees'] });
    expect(payroll().findings.some((f) => f.file === 'run_payroll.py' && f.line === 63)).toBe(false);
  });
});

describe('security scanner on pasted PHP', () => {
  it('reads the sample snippet correctly', () => {
    expect(scan('fee.php', PHP_SNIPPET)).toEqual(['SEC-INPUT@11', 'SEC-INPUT@9', 'SEC-SQLI@10', 'SEC-XSS@11']);
  });

  it('flags SQL built by interpolation or concatenation', () => {
    expect(rules('a.php', '<?php\n$r = mysql_query("SELECT * FROM users WHERE name = \'$name\'");\n')).toContain('SEC-SQLI');
    expect(rules('a.php', '<?php\n$r = mysql_query("SELECT * FROM users WHERE id = " . $_GET["id"]);\n')).toContain('SEC-SQLI');
    expect(rules('a.php', '<?php\n$sql = "DELETE FROM users WHERE id = " . $id;\nmysql_query($sql);\n')).toContain('SEC-SQLI');
  });

  it('accepts a constant query', () => {
    expect(rules('a.php', '<?php\n$r = mysql_query("SELECT id, name FROM users ORDER BY name");\n')).not.toContain('SEC-SQLI');
  });

  it('flags request data echoed into the page, and accepts escaped output', () => {
    expect(scan('a.php', '<?php\necho $_GET["q"];\n')).toContain('SEC-XSS@2');
    expect(scan('a.php', '<?php\n$q = $_POST["q"];\necho "<p>" . $q . "</p>";\n')).toContain('SEC-XSS@3');
    expect(scan('a.php', '<?php\nprint $_COOKIE["theme"];\n')).toContain('SEC-XSS@2');
    expect(rules('a.php', '<?php\necho htmlspecialchars($_GET["q"]);\n')).not.toContain('SEC-XSS');
    expect(rules('a.php', '<?php\necho htmlentities($_GET["q"]);\n')).not.toContain('SEC-XSS');
    expect(rules('a.php', '<?php\necho intval($_GET["page"]);\n')).not.toContain('SEC-XSS');
    expect(rules('a.php', '<?php\necho "<h1>Welcome</h1>";\n')).toEqual([]);
  });

  it('flags short-tag output of request data', () => {
    expect(scan('a.php', '<p><?= $_GET["q"] ?></p>\n')).toContain('SEC-XSS@1');
    expect(rules('a.php', '<p><?= htmlspecialchars($_GET["q"]) ?></p>\n')).not.toContain('SEC-XSS');
  });

  it('flags secrets written into the source, not ones read from the environment', () => {
    expect(scan('a.php', '<?php\n$db_password = "s3cr3t-pass";\n')).toEqual(['SEC-SECRET@2']);
    expect(scan('a.php', '<?php\ndefine("API_SECRET", "abcd1234efgh5678");\n')).toEqual(['SEC-SECRET@2']);
    expect(scan('a.php', '<?php\n$db_password = getenv("DB_PASSWORD");\n')).toEqual([]);
    expect(scan('a.php', '<?php\n$password_label = "Password";\n$title = "Reset your password";\n')).toEqual([]);
  });

  it('flags eval, shell commands with variables and md5 password hashing', () => {
    expect(rules('a.php', '<?php\neval($_POST["code"]);\n')).toContain('SEC-EVAL');
    expect(rules('a.php', '<?php\nsystem("convert " . $_GET["file"] . " out.png");\n')).toContain('SEC-CMD');
    expect(rules('a.php', '<?php\n$out = shell_exec("ls " . $dir);\n')).toContain('SEC-CMD');
    expect(rules('a.php', '<?php\n$hash = md5($_POST["password"]);\n')).toContain('SEC-CRYPTO');
    expect(rules('a.php', '<?php\n$hash = sha1($password);\n')).toContain('SEC-CRYPTO');
    expect(rules('a.php', '<?php\n$hash = password_hash($_POST["password"], PASSWORD_DEFAULT);\n')).not.toContain('SEC-CRYPTO');
  });

  it('reports raw request fields once per line', () => {
    expect(scan('a.php', '<?php\n$a = $_POST["a"];\n$b = $_REQUEST["b"];\n$c = 1;\n')).toEqual(['SEC-INPUT@2', 'SEC-INPUT@3']);
  });
});

describe('security scanner on pasted JavaScript', () => {
  it('reads the sample snippet correctly', () => {
    expect(scan('total.js', JS_SNIPPET)).toEqual(['SEC-EVAL@15', 'SEC-INPUT-EXT@15', 'SEC-SECRET@1', 'SEC-XSS@13']);
  });

  it('flags markup sinks fed by variables, and accepts text sinks and literals', () => {
    expect(scan('a.js', 'function show(msg) {\n  document.getElementById("out").innerHTML = msg;\n}\n')).toEqual(['SEC-XSS@2']);
    expect(scan('a.js', 'function show(user) {\n  $("#name").html("<b>" + user.name + "</b>");\n}\n')).toEqual(['SEC-XSS@2']);
    expect(scan('a.js', 'function show(msg) {\n  document.getElementById("out").textContent = msg;\n}\n')).toEqual([]);
    expect(scan('a.js', 'function show(user) {\n  $("#name").text(user.name);\n}\n')).toEqual([]);
    expect(scan('a.js', 'function reset() {\n  document.getElementById("out").innerHTML = "<em>empty</em>";\n}\n')).toEqual([]);
    expect(scan('a.js', 'function show(total) {\n  $("#total").html("$" + total.toFixed(2));\n}\n')).toEqual([]);
  });

  it('flags eval and hardcoded keys', () => {
    expect(scan('a.js', 'function run(code) {\n  return eval(code);\n}\n')).toEqual(['SEC-EVAL@2']);
    expect(scan('a.js', 'var apiKey = "sk_test_1234567890abcdef";\n')).toEqual(['SEC-SECRET@1']);
    expect(scan('a.js', 'var apiKey = process.env.API_KEY;\n')).toEqual([]);
    expect(scan('a.js', 'var tokenLabel = "Token";\nvar keyboard = "qwerty";\n')).toEqual([]);
    expect(scan('a.js', 'var compass = "north";\nvar bypass = "never";\n')).toEqual([]);
    expect(scan('a.js', 'var config = { user: "admin", dbPassword: "hunter2!" };\n')).toEqual(['SEC-SECRET@1']);
    expect(scan('a.js', 'var privateKey = "MIIEvQIBADANBg";\nvar authToken = "abcdef0123";\n')).toEqual(['SEC-SECRET@1', 'SEC-SECRET@2']);
  });

  it('accepts JSON.parse as the safe replacement for eval', () => {
    expect(scan('a.js', 'function read(text) {\n  return JSON.parse(text);\n}\n')).toEqual([]);
  });
});

describe('security scanner on pasted Python', () => {
  it('reads the sample snippet correctly', () => {
    expect(scan('bonus.py', PY_SNIPPET)).toEqual(['SEC-CMD@15', 'SEC-SECRET@3']);
  });

  it('flags SQL built with % or +, and accepts bound parameters', () => {
    expect(rules('a.py', 'def load(cur, uid):\n    cur.execute("SELECT * FROM users WHERE id = %s" % uid)\n')).toEqual(['SEC-SQLI']);
    expect(rules('a.py', 'def load(cur, name):\n    cur.execute("SELECT * FROM users WHERE name = \'" + name + "\'")\n')).toEqual(['SEC-SQLI']);
    expect(rules('a.py', 'def load(cur, uid):\n    cur.execute("SELECT * FROM users WHERE id = %s", (uid,))\n')).toEqual([]);
    expect(rules('a.py', 'def load(cur):\n    cur.execute("SELECT id, name FROM users")\n')).toEqual([]);
  });

  it('flags shell commands with variables, and accepts fixed commands', () => {
    expect(scan('a.py', 'import os\n\ndef pack(path):\n    os.system("gzip -f " + path)\n')).toEqual(['SEC-CMD@4']);
    expect(scan('a.py', 'import os\n\ndef pack(path):\n    os.system("gzip -f %s" % path)\n')).toEqual(['SEC-CMD@4']);
    expect(scan('a.py', 'import os\n\ndef stamp():\n    os.system("date")\n')).toEqual([]);
  });

  it('flags eval of data and hardcoded passwords', () => {
    expect(scan('a.py', 'def amount(expr):\n    return eval(expr)\n')).toEqual(['SEC-EVAL@2']);
    expect(scan('a.py', 'DB_PASSWORD = "payroll2009!"\n')).toEqual(['SEC-SECRET@1']);
    expect(scan('a.py', 'import os\n\nDB_PASSWORD = os.environ["DB_PASSWORD"]\n')).toEqual([]);
    expect(scan('a.py', 'PASSWORD_MIN_LENGTH = 8\nTOKEN_HEADER = "X-Token"\n')).toEqual([]);
  });
});

describe('security findings', () => {
  it('carry a one-sentence explanation written for a non-technical reader', () => {
    const sqli = pos().findings.find((f) => f.ruleId === 'SEC-SQLI');
    expect(sqli?.why.en).toBe('Anyone who can type into this field can read, change or delete the records in your database.');
    for (const project of ALL_PROJECTS) {
      for (const f of analysisOf(project).findings.filter((x) => x.kind === 'security')) {
        expect(f.why.en, f.ruleId).toMatch(/^[A-Z].{20,}[.]$/);
        expect(f.why.id, f.ruleId).toMatch(/^[A-Z].{20,}[.]$/);
        // plain language: no rule ids, acronyms or function names in the explanation
        expect(f.why.en, f.ruleId).not.toMatch(/SEC-|XSS|SQLi|CWE|\(\)/);
      }
    }
  });

  it('point at the offending line', () => {
    const at = (a: ProjectAnalysis, path: string, line: number) => a.project.files.find((f) => f.path === path)?.content.split('\n')[line - 1] ?? '';
    expect(at(pos(), 'db.php', 6)).toMatch(/db_pass/);
    expect(at(pos(), 'index.php', 16)).toMatch(/md5\(/);
    expect(at(pos(), 'index.php', 17)).toMatch(/SELECT .* FROM cashiers/);
    expect(at(portal(), 'app.js', 73)).toMatch(/eval\(/);
    expect(at(portal(), 'dom_render.js', 9)).toMatch(/\.html\(/);
    expect(at(payroll(), 'run_payroll.py', 24)).toMatch(/eval\(/);
    expect(at(payroll(), 'export_csv.py', 31)).toMatch(/os\.system\(/);
  });

  it('are marked auto-fixable only when the migrator rewrites them', () => {
    const fixable = (a: ProjectAnalysis, ruleId: string) => [...new Set(a.findings.filter((f) => f.ruleId === ruleId).map((f) => f.autoFixable))];
    expect(fixable(pos(), 'SEC-SQLI')).toEqual([true]);
    expect(fixable(pos(), 'SEC-XSS')).toEqual([true]);
    expect(fixable(pos(), 'SEC-SECRET')).toEqual([true]);
    expect(fixable(payroll(), 'SEC-CMD')).toEqual([true]);
    // md5 has no drop-in replacement: stored hashes must be migrated by hand
    expect(fixable(pos(), 'SEC-CRYPTO')).toEqual([false]);
  });
});
