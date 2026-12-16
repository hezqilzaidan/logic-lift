import { describe, expect, it } from 'vitest';
import { builtinProjects } from '@/data/fixtures';
import { highlight, languageOfPath } from '@/lib/highlight';
import { collectFunctions, detectLanguage, dialectOf, parseSource, tokenize, walk, type Stmt } from '@/lib/lang';
import { GARBAGE, JS_SNIPPET, PHP_SNIPPET, PY_SNIPPET, TS_SNIPPET } from './helpers';

const kinds = (body: Stmt[]) => body.map((s) => s.k);
const tokens = (source: string, dialect: 'php' | 'js' | 'py') => tokenize(source, dialect).map((t) => `${t.t}:${t.v}`);

describe('detectLanguage', () => {
  it.each([
    ['a.php', 'php'],
    ['a.PHP', 'php'],
    ['a.phtml', 'php'],
    ['a.inc', 'php'],
    ['a.py', 'python'],
    ['a.ts', 'typescript'],
    ['a.tsx', 'typescript'],
    ['a.js', 'javascript'],
    ['a.jsx', 'javascript'],
    ['a.mjs', 'javascript'],
  ] as const)('reads the extension of %s as %s', (path, expected) => {
    expect(detectLanguage(path, '')).toBe(expected);
  });

  it.each([
    ['a.txt', '<?php echo 1;', 'php'],
    ['a', '$x = $_GET["a"];', 'php'],
    ['a.txt', 'def f():\n  pass', 'python'],
    ['a.txt', 'import os', 'python'],
    ['a.txt', 'var x = 1;', 'javascript'],
    ['a.txt', '', 'javascript'],
  ] as const)('falls back to the content for %s (%j)', (path, content, expected) => {
    expect(detectLanguage(path, content)).toBe(expected);
  });

  it('maps every language to one of the three dialects', () => {
    expect(dialectOf('php')).toBe('php');
    expect(dialectOf('python')).toBe('py');
    expect(dialectOf('javascript')).toBe('js');
    expect(dialectOf('typescript')).toBe('js');
  });
});

describe('tokenize', () => {
  it('splits JavaScript into identifiers, operators and unquoted strings', () => {
    expect(tokens('var s = "x" + \'y\';', 'js')).toEqual(['id:var', 'id:s', 'op:=', 'str:x', 'op:+', 'str:y', 'op:;', 'eof:']);
  });

  it('turns Python indentation into indent and dedent tokens', () => {
    const list = tokenize('def f(a):\n    return a // 2\n', 'py');
    expect(list.map((t) => `${t.t}:${t.v}`)).toEqual([
      'id:def', 'id:f', 'op:(', 'id:a', 'op:)', 'op::', 'nl:',
      'indent:', 'id:return', 'id:a', 'op://', 'num:2', 'nl:',
      'dedent:', 'eof:',
    ]);
    expect(list.find((t) => t.t === 'indent')?.line).toBe(2);
    expect(list.find((t) => t.t === 'dedent')?.line).toBe(3);
  });

  it('treats PHP text outside <?php as page markup, as PHP itself does', () => {
    expect(tokens('$a = 1 + 2.5; // hi', 'php')).toEqual(['html:$a = 1 + 2.5; // hi', 'eof:']);
    const inside = tokens('<?php $a = 1 + 2.5; // hi', 'php');
    expect(inside).toContain('num:2.5');
    expect(inside.some((t) => t.startsWith('html:'))).toBe(false);
  });
});

describe('parseSource', () => {
  it('builds the IR for a PHP assignment and a condition', () => {
    const parsed = parseSource('a.php', 'php', '<?php\n$total = $price * $qty;\nif ($total > 10) { echo "big"; }\n');
    expect(parsed).toMatchObject({ path: 'a.php', language: 'php', dialect: 'php', rawCount: 0, lineCount: 3 });
    expect(parsed.body).toEqual([
      {
        k: 'assign',
        target: { k: 'var', name: 'total', line: 2 },
        op: '=',
        value: { k: 'binary', op: '*', left: { k: 'var', name: 'price', line: 2 }, right: { k: 'var', name: 'qty', line: 2 }, line: 2 },
        line: 2,
        endLine: 2,
      },
      {
        k: 'if',
        branches: [
          {
            cond: { k: 'binary', op: '>', left: { k: 'var', name: 'total', line: 3 }, right: { k: 'num', value: 10, isInt: true, line: 3 }, line: 3 },
            body: [{ k: 'echo', values: [{ k: 'str', value: 'big', line: 3 }], via: 'echo', line: 3, endLine: 3 }],
            line: 3,
          },
        ],
        line: 3,
        endLine: 3,
      },
    ]);
  });

  it('builds the IR for a JavaScript function and a call', () => {
    const parsed = parseSource('a.js', 'javascript', 'function add(a, b) { return a + b; }\nvar x = add(1, 2);\n');
    expect(parsed).toMatchObject({ dialect: 'js', rawCount: 0, lineCount: 2 });
    expect(parsed.body[0]).toMatchObject({
      k: 'func',
      name: 'add',
      params: [{ name: 'a' }, { name: 'b' }],
      body: [{ k: 'return', value: { k: 'binary', op: '+', left: { k: 'var', name: 'a' }, right: { k: 'var', name: 'b' } } }],
      line: 1,
    });
    expect(parsed.body[1]).toMatchObject({
      k: 'assign',
      decl: 'var',
      target: { k: 'var', name: 'x' },
      value: { k: 'call', callee: { k: 'var', name: 'add' }, args: [{ k: 'num', value: 1, isInt: true }, { k: 'num', value: 2, isInt: true }] },
      line: 2,
    });
  });

  it('builds the same IR for the Python spelling, with block line ranges', () => {
    const parsed = parseSource('a.py', 'python', 'def add(a, b):\n    return a + b\n\nx = add(1, 2)\n');
    expect(parsed).toMatchObject({ dialect: 'py', rawCount: 0, lineCount: 4 });
    expect(parsed.body[0]).toMatchObject({ k: 'func', name: 'add', params: [{ name: 'a' }, { name: 'b' }], line: 1, endLine: 2 });
    expect(parsed.body[1]).toMatchObject({ k: 'assign', op: '=', line: 4, value: { k: 'call', callee: { k: 'var', name: 'add' } } });
    expect(parsed.body[1]).not.toHaveProperty('decl');
  });

  it('parses the pasted snippets without leaving anything unparsed', () => {
    const php = parseSource('fee.php', 'php', PHP_SNIPPET);
    expect(kinds(php.body)).toEqual(['assign', 'func', 'assign', 'assign', 'echo', 'echo']);
    expect(php).toMatchObject({ rawCount: 0, lineCount: 12 });

    const js = parseSource('total.js', 'javascript', JS_SNIPPET);
    expect(kinds(js.body)).toEqual(['assign', 'func', 'func', 'expr']);
    expect(js).toMatchObject({ rawCount: 0, lineCount: 15 });

    const py = parseSource('bonus.py', 'python', PY_SNIPPET);
    expect(kinds(py.body)).toEqual(['import', 'assign', 'assign', 'func', 'func', 'func', 'echo']);
    expect(py).toMatchObject({ rawCount: 0, lineCount: 17 });

    const typed = parseSource('vat.ts', 'typescript', TS_SNIPPET);
    expect(typed).toMatchObject({ language: 'typescript', dialect: 'js', rawCount: 0 });
    expect(collectFunctions(typed.body).map((f) => f.name)).toEqual(['vat']);
  });

  it('gives the same tree for Windows line endings', () => {
    const unix = parseSource('fee.php', 'php', PHP_SNIPPET);
    const windows = parseSource('fee.php', 'php', PHP_SNIPPET.replace(/\n/g, '\r\n'));
    expect(windows).toEqual(unix);
  });

  it('handles empty and whitespace-only input', () => {
    expect(parseSource('blank.php', 'php', '')).toMatchObject({ body: [], rawCount: 0, lineCount: 0 });
    expect(parseSource('space.py', 'python', '   \n\n')).toMatchObject({ body: [], rawCount: 0, lineCount: 2 });
    expect(parseSource('blank.js', 'javascript', '')).toMatchObject({ body: [], rawCount: 0 });
  });

  it('keeps text it cannot parse as raw statements instead of throwing', () => {
    const js = parseSource('junk.js', 'javascript', GARBAGE);
    expect(kinds(js.body)).toEqual(['raw', 'raw', 'raw', 'raw']);
    expect(js.body.map((s) => s.line)).toEqual([1, 2, 3, 3]);
    expect(js.rawCount).toBe(4);
    for (const s of js.body) expect(s.k === 'raw' && s.reason.length > 0).toBe(true);

    const py = parseSource('junk.py', 'python', GARBAGE);
    expect(py.rawCount).toBe(2);
    expect(kinds(py.body).every((k) => k === 'raw')).toBe(true);

    // without an opening tag a PHP file is page markup, so this is one block of HTML, not a parse failure
    const php = parseSource('junk.php', 'php', GARBAGE);
    expect(kinds(php.body)).toEqual(['html']);
    expect(php.rawCount).toBe(0);
  });

  it('recovers after a broken statement and still parses what follows', () => {
    const js = parseSource('mix.js', 'javascript', 'var a = 1;\n@@@ ???\nfunction ok(n) { return n + 1; }\n');
    expect(kinds(js.body)).toEqual(['assign', 'raw', 'func']);
    expect(js.rawCount).toBe(1);
    expect(js.body[1]).toMatchObject({ k: 'raw', text: '@@@ ???', line: 2, endLine: 2 });
    expect(collectFunctions(js.body).map((f) => f.name)).toEqual(['ok']);

    const php = parseSource('mix.php', 'php', '<?php\n$a = 1;\n$b = = 2\nfunction ok($n) { return $n + 1; }\n$c = 3;\n');
    expect(kinds(php.body)).toEqual(['assign', 'raw', 'func', 'assign']);
    expect(php.rawCount).toBe(1);

    const py = parseSource('mix.py', 'python', 'a = 1\nb = = 2\ndef ok(n):\n    return n + 1\n');
    expect(kinds(py.body)).toEqual(['assign', 'raw', 'func']);
    expect(py.rawCount).toBe(1);
  });

  it('keeps a multi-line statement together when only its tail is broken', () => {
    const js = parseSource('call.js', 'javascript', 'run(1,\n  function () { return 2; },\n  @@@);\nvar after = 1;\n');
    expect(kinds(js.body)).toEqual(['raw', 'assign']);
    expect(js.body[0]).toMatchObject({ line: 1, endLine: 3 });
  });

  it('parses every fixture file completely', () => {
    for (const project of builtinProjects) {
      for (const source of project.files) {
        const parsed = parseSource(source.path, source.language, source.content);
        expect(parsed.rawCount, source.path).toBe(0);
        expect(parsed.lineCount, source.path).toBeGreaterThan(0);
        let raw = 0;
        walk(parsed.body, { stmt: (s) => void (s.k === 'raw' && raw++) });
        expect(raw, source.path).toBe(0);
      }
    }
  });

  it('is deterministic', () => {
    for (const project of builtinProjects) {
      for (const source of project.files) {
        expect(parseSource(source.path, source.language, source.content)).toEqual(parseSource(source.path, source.language, source.content));
      }
    }
  });
});

describe('highlight', () => {
  it('colours PHP line by line', () => {
    expect(highlight('<?php\n$a = "x"; // c\nfoo(1);', 'php')).toEqual([
      [{ text: '<?php', kind: 'keyword' }],
      [
        { text: '$a', kind: 'variable' },
        { text: ' = ', kind: 'plain' },
        { text: '"x"', kind: 'string' },
        { text: '; ', kind: 'plain' },
        { text: '// c', kind: 'comment' },
      ],
      [
        { text: 'foo', kind: 'call' },
        { text: '(', kind: 'plain' },
        { text: '1', kind: 'number' },
        { text: ');', kind: 'plain' },
      ],
    ]);
  });

  it('colours Python and JavaScript', () => {
    const py = highlight('def f(a):\n    return "s"  # c', 'python');
    expect(py[0][0]).toEqual({ text: 'def', kind: 'keyword' });
    expect(py[0]).toContainEqual({ text: 'f', kind: 'call' });
    expect(py[1]).toContainEqual({ text: 'return', kind: 'keyword' });
    expect(py[1]).toContainEqual({ text: '"s"', kind: 'string' });
    expect(py[1]).toContainEqual({ text: '# c', kind: 'comment' });

    const js = highlight('const n = 42; call(n);', 'javascript');
    expect(js).toHaveLength(1);
    expect(js[0]).toContainEqual({ text: 'const', kind: 'keyword' });
    expect(js[0]).toContainEqual({ text: '42', kind: 'number' });
    expect(js[0]).toContainEqual({ text: 'call', kind: 'call' });
  });

  it('never drops or invents characters', () => {
    for (const project of builtinProjects) {
      for (const source of project.files) {
        const lines = highlight(source.content, source.language);
        expect(lines.map((line) => line.map((t) => t.text).join('')).join('\n'), source.path).toBe(source.content.replace(/\r\n/g, '\n'));
      }
    }
    expect(highlight(GARBAGE, 'javascript').map((line) => line.map((t) => t.text).join('')).join('\n')).toBe(GARBAGE);
  });

  it('knows the language of a path', () => {
    expect(languageOfPath('src/lib/a.ts')).toBe('typescript');
    expect(languageOfPath('app/a.py')).toBe('python');
    expect(languageOfPath('index.php')).toBe('php');
  });
});
