import { calleeName, collectFunctions, walk, type Expr, type ParsedFile, type Stmt } from '@/lib/lang';
import type { Finding } from '@/lib/types';
import { numericValue, type ProjectContext } from './context';
import { makeFinding } from './finding';
import { queriesOf } from './structure';
import { assignmentsOf, isHtmlSafe, jsHtmlSinkOfAssign, jsHtmlSinkOfExpr, type HtmlEnv } from './taint';

const SECRET_WORD = /^(pass|pwd|passphrase|\w*(password|passwd|secret|token|apikey|credentials?)|(db|sql|smtp|ftp|root|admin|user)pass)$/;
const KEY_OWNER = new Set(['api', 'private', 'access', 'auth', 'signing', 'encryption']);
/** Words that turn a name into a description of the secret (its label, header name, length limit) instead of the secret itself. */
const DESCRIPTOR = new Set([
  'label', 'title', 'header', 'field', 'name', 'hint', 'placeholder', 'prompt', 'message', 'msg', 'text', 'error',
  'min', 'max', 'length', 'len', 'url', 'uri', 'path', 'file', 'type', 'input', 'prefix', 'pattern', 'regex',
  'policy', 'expiry', 'expires', 'ttl', 'timeout', 'column', 'param', 'format', 'rule', 'rules', 'required', 'strength', 'count',
]);
const SECRET_LITERAL = /^(sk_(live|test)_|AKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{20,}|xox[bp]-)/;

export function looksLikeSecretName(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const at = words.findIndex((w, i) => SECRET_WORD.test(w) || (w === 'key' && i > 0 && KEY_OWNER.has(words[i - 1])));
  return at >= 0 && !words.slice(at + 1).some((w) => DESCRIPTOR.has(w));
}

export const SHELL_CALLS: Record<string, string[]> = {
  php: ['shell_exec', 'exec', 'system', 'passthru', 'popen', 'proc_open'],
  py: ['os.system', 'os.popen', 'commands.getoutput', 'subprocess.call', 'subprocess.Popen', 'subprocess.check_output'],
  js: ['child_process.exec', 'child_process.execSync', 'exec', 'execSync'],
};

const WEAK_HASHES = new Set(['md5', 'sha1', 'hashlib.md5', 'hashlib.sha1', 'crypt']);
const VALIDATING = new Set(['toInt', 'toFloat', 'isset', 'isNumeric', 'empty', 'escapeHtml', 'has']);
const REQUEST_VARS = new Set(['_GET', '_POST', '_REQUEST', '_COOKIE']);

function sqlFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  return queriesOf(file)
    .filter((q) => q.dynamic)
    .map((q) => makeFinding(ctx, 'SEC-SQLI', file.path, q.line, { endLine: q.endLine, vars: { tables: q.tables.join(', ') || 'query' } }));
}

function secretFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  const add = (line: number, name: string) => out.push(makeFinding(ctx, 'SEC-SECRET', file.path, line, { vars: { name } }));
  const targetName = (e: Expr): string | null =>
    e.k === 'var' ? e.name : e.k === 'member' ? e.prop : e.k === 'index' && e.key.k === 'str' ? e.key.value : null;
  walk(file.body, {
    stmt: (s) => {
      if (s.k !== 'assign' || s.value.k !== 'str' || s.value.value.length < 4) return;
      const name = targetName(s.target);
      if (name && (looksLikeSecretName(name) || SECRET_LITERAL.test(s.value.value))) add(s.line, name);
    },
    expr: (e) => {
      if (e.k === 'kwarg' && e.value.k === 'str' && e.value.value.length >= 4 && looksLikeSecretName(e.name)) add(e.line, e.name);
      if (e.k === 'dict') {
        for (const en of e.entries) {
          if (en.key.k === 'str' && en.value.k === 'str' && en.value.value.length >= 4 && looksLikeSecretName(en.key.value)) add(en.value.line, en.key.value);
        }
      }
    },
  });
  return out;
}

function evalFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  walk(file.body, {
    expr: (e, owner) => {
      const isEval = e.k === 'builtin' && e.name === 'eval';
      const isFunctionCtor = e.k === 'new' && e.callee.k === 'var' && e.callee.name === 'Function';
      const isExec = e.k === 'call' && e.callee.k === 'var' && (e.callee.name === 'exec' || e.callee.name === 'execfile') && file.dialect === 'py';
      if (isEval || isFunctionCtor || isExec) out.push(makeFinding(ctx, 'SEC-EVAL', file.path, e.line, { endLine: owner?.endLine }));
    },
  });
  return out;
}

function commandFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  const names = SHELL_CALLS[file.dialect];
  walk(file.body, {
    expr: (e) => {
      if (e.k !== 'call') return;
      const name = calleeName(e.callee);
      if (!name || !names.includes(name) || ctx.functions.has(name)) return;
      const first = e.args[0];
      if (first && first.k !== 'str') out.push(makeFinding(ctx, 'SEC-CMD', file.path, e.line, { vars: { name } }));
    },
  });
  return out;
}

function cryptoFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  walk(file.body, {
    expr: (e) => {
      if (e.k !== 'call') return;
      const name = calleeName(e.callee);
      if (name && WEAK_HASHES.has(name) && !ctx.functions.has(name)) out.push(makeFinding(ctx, 'SEC-CRYPTO', file.path, e.line, { vars: { name } }));
    },
  });
  return out;
}

function inputFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  const out: Finding[] = [];
  const validated = new WeakSet<Expr>();
  const seenFields = new Set<string>();
  walk(file.body, {
    expr: (e) => {
      if (e.k === 'builtin' && VALIDATING.has(e.name)) e.args.forEach((a) => validated.add(a));
      if (validated.has(e)) return;
      if (e.k === 'index' && e.obj.k === 'var') {
        if (file.dialect === 'php' && REQUEST_VARS.has(e.obj.name)) {
          const field = e.key.k === 'str' ? e.key.value : '?';
          const key = `${e.obj.name}.${field}`;
          if (!seenFields.has(key)) {
            seenFields.add(key);
            out.push(makeFinding(ctx, 'SEC-INPUT', file.path, e.line, { vars: { name: `$${e.obj.name}['${field}']` } }));
          }
        }
      }
      if (e.k === 'index' && e.obj.k === 'member' && e.obj.prop === 'argv' && file.dialect === 'py') {
        const position = numericValue(e.key);
        out.push(makeFinding(ctx, 'SEC-INPUT-EXT', file.path, e.line, { vars: { name: `sys.argv[${position ?? '?'}]` } }));
      }
      if (e.k === 'member' && file.dialect === 'js' && ['hash', 'search', 'href'].includes(e.prop)) {
        const base = calleeName(e.obj);
        if (base === 'window.location' || base === 'document.location' || base === 'location') {
          out.push(makeFinding(ctx, 'SEC-INPUT-EXT', file.path, e.line, { vars: { name: `location.${e.prop}` } }));
        }
      }
    },
  });
  return out;
}

function xssFindings(file: ParsedFile, ctx: ProjectContext): Finding[] {
  if (file.dialect === 'py') return [];
  const out: Finding[] = [];
  const scan = (body: Stmt[], params: string[]) => {
    const env: HtmlEnv = { ctx, vars: assignmentsOf(body), opaque: new Set(params) };
    // loop variables and callback parameters carry data we know nothing about
    walk(body, {
      stmt: (s) => {
        if (s.k === 'foreach') {
          env.opaque!.add(s.value);
          if (s.key) env.opaque!.add(s.key);
        }
      },
      expr: (e) => {
        if (e.k === 'func') e.params.forEach((p) => env.opaque!.add(p.name));
      },
    });
    const flag = (line: number, endLine: number) => out.push(makeFinding(ctx, 'SEC-XSS', file.path, line, { endLine }));
    walk(body, {
      enterFunctions: false,
      stmt: (s) => visitStmt(s),
      expr: (e, owner) => visitExpr(e, owner),
    });
    function visitStmt(s: Stmt) {
      if (file.dialect === 'php' && s.k === 'echo' && s.via === 'echo') {
        if (s.values.some((v) => !isHtmlSafe(v, env))) flag(s.line, s.endLine);
      }
      if (file.dialect === 'js') {
        const sink = jsHtmlSinkOfAssign(s);
        if (sink && !isHtmlSafe(sink.value, env)) flag(s.line, s.endLine);
      }
    }
    function visitExpr(e: Expr, owner: Stmt | null) {
      if (file.dialect === 'js') {
        const sink = jsHtmlSinkOfExpr(e);
        if (sink && !isHtmlSafe(sink.value, env)) flag(sink.line, owner?.endLine ?? sink.line);
        if (e.k === 'func') {
          walk(e.body, { enterFunctions: false, stmt: visitStmt, expr: visitExpr });
        }
      }
    }
  };
  scan(file.body.filter((s) => s.k !== 'func'), []);
  for (const fn of collectFunctions(file.body)) scan(fn.body, fn.params.map((p) => p.name));
  return out;
}

export function scanSecurity(file: ParsedFile, ctx: ProjectContext): Finding[] {
  return [
    ...sqlFindings(file, ctx),
    ...secretFindings(file, ctx),
    ...evalFindings(file, ctx),
    ...commandFindings(file, ctx),
    ...cryptoFindings(file, ctx),
    ...inputFindings(file, ctx),
    ...xssFindings(file, ctx),
  ];
}
