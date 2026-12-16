import type { Dialect } from './ast';

export type TokType =
  | 'num'
  | 'str'
  | 'id'
  | 'var'
  | 'op'
  | 'nl'
  | 'indent'
  | 'dedent'
  | 'html'
  | 'comment'
  | 'regex'
  | 'eof';

export interface Token {
  t: TokType;
  /** Identifier / operator text, raw (still escaped) string body, or comment text. */
  v: string;
  line: number;
  start: number;
  end: number;
  isInt?: boolean;
  /** Opening quote for strings. Python raw strings are prefixed with `r`. */
  quote?: string;
}

const OPERATORS = [
  '===', '!==', '**=', '<<=', '>>=', '...', '<=>',
  '=>', '->', '::', '==', '!=', '<>', '<=', '>=', '&&', '||', '++', '--',
  '+=', '-=', '*=', '/=', '.=', '%=', '**', '??', '<<', '>>', '?.',
  '+', '-', '*', '/', '%', '=', '<', '>', '!', '?', ':', ';', ',', '.',
  '(', ')', '[', ']', '{', '}', '&', '|', '^', '~', '@',
];

const isIdStart = (c: string, dialect: Dialect) =>
  (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || c === '_' || (dialect === 'js' && c === '$') || c > '\u007f';
const isDigit = (c: string) => c >= '0' && c <= '9';
const isIdPart = (c: string, dialect: Dialect) => isIdStart(c, dialect) || isDigit(c);

/** Tokens after which a `/` is a division rather than the start of a regex literal. */
function endsOperand(tok: Token | undefined): boolean {
  if (!tok) return false;
  if (tok.t === 'num' || tok.t === 'str' || tok.t === 'var' || tok.t === 'regex') return true;
  if (tok.t === 'id') return !['return', 'typeof', 'case', 'in', 'of'].includes(tok.v);
  return tok.t === 'op' && (tok.v === ')' || tok.v === ']' || tok.v === '}');
}

export interface TokenizeOptions {
  /** PHP only: start inside `<?php` (used for interpolated string fragments). */
  inCode?: boolean;
  /** Line number of the first character. */
  line?: number;
}

export function tokenize(src: string, dialect: Dialect, opts: TokenizeOptions = {}): Token[] {
  const out: Token[] = [];
  const n = src.length;
  let i = 0;
  let line = opts.line ?? 1;
  let inPhp = dialect !== 'php' || opts.inCode === true;
  let depth = 0;
  let atLineStart = dialect === 'py';
  const indents = [0];

  const push = (t: TokType, v: string, start: number, end: number, startLine: number, extra?: Partial<Token>) => {
    out.push({ t, v, line: startLine, start, end, ...extra });
  };
  const lastSignificant = (): Token | undefined => {
    for (let j = out.length - 1; j >= 0; j--) if (out[j].t !== 'comment') return out[j];
    return undefined;
  };
  const countLines = (text: string) => {
    for (let j = 0; j < text.length; j++) if (text[j] === '\n') line++;
  };

  while (i < n) {
    // ---- PHP: template text outside <?php ... ?> -------------------------------------------
    if (!inPhp) {
      const open = src.indexOf('<?', i);
      const end = open === -1 ? n : open;
      const text = src.slice(i, end);
      if (text.trim().length > 0) push('html', text, i, end, line);
      countLines(text);
      i = end;
      if (open === -1) break;
      if (src.startsWith('<?php', i)) {
        i += 5;
      } else if (src.startsWith('<?=', i)) {
        push('id', 'echo', i, i + 3, line);
        i += 3;
      } else {
        i += 2;
      }
      inPhp = true;
      continue;
    }

    // ---- Python layout ---------------------------------------------------------------------
    if (atLineStart && depth === 0) {
      let j = i;
      let width = 0;
      while (j < n && (src[j] === ' ' || src[j] === '\t')) {
        width += src[j] === '\t' ? 4 : 1;
        j++;
      }
      const c = src[j];
      if (j >= n || c === '\n' || c === '\r' || c === '#') {
        i = j; // blank or comment-only line: indentation is irrelevant
      } else {
        i = j;
        if (width > indents[indents.length - 1]) {
          indents.push(width);
          push('indent', '', i, i, line);
        } else {
          while (width < indents[indents.length - 1]) {
            indents.pop();
            push('dedent', '', i, i, line);
          }
        }
      }
      atLineStart = false;
      continue;
    }

    const c = src[i];

    if (c === '\n') {
      if (dialect === 'py' && depth === 0) {
        const last = out[out.length - 1];
        const lastReal = lastSignificant();
        if (last && lastReal && lastReal.t !== 'nl' && lastReal.t !== 'indent' && lastReal.t !== 'dedent') {
          push('nl', '', i, i, line);
        }
        atLineStart = true;
      }
      line++;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++;
      continue;
    }
    if (dialect === 'py' && c === '\\' && (src[i + 1] === '\n' || (src[i + 1] === '\r' && src[i + 2] === '\n'))) {
      i += src[i + 1] === '\r' ? 3 : 2;
      line++;
      continue;
    }

    // ---- PHP close tag ---------------------------------------------------------------------
    if (dialect === 'php' && c === '?' && src[i + 1] === '>') {
      push('op', ';', i, i + 2, line);
      i += 2;
      if (src[i] === '\n') {
        i++;
        line++;
      }
      inPhp = false;
      continue;
    }

    // ---- comments --------------------------------------------------------------------------
    const lineComment =
      (c === '#' && dialect !== 'js') || (c === '/' && src[i + 1] === '/' && dialect !== 'py');
    if (lineComment) {
      let j = i;
      while (j < n && src[j] !== '\n' && !(dialect === 'php' && src[j] === '?' && src[j + 1] === '>')) j++;
      const text = src.slice(i, j).replace(/^(\/\/|#)\s?/, '').trimEnd();
      push('comment', text, i, j, line);
      i = j;
      continue;
    }
    if (c === '/' && src[i + 1] === '*' && dialect !== 'py') {
      const close = src.indexOf('*/', i + 2);
      const j = close === -1 ? n : close + 2;
      const raw = src.slice(i, j);
      const text = raw
        .replace(/^\/\*+/, '')
        .replace(/\*+\/$/, '')
        .split('\n')
        .map((l) => l.replace(/^\s*\*\s?/, '').trim())
        .filter((l) => l.length > 0)
        .join(' ');
      push('comment', text, i, j, line);
      countLines(raw);
      i = j;
      continue;
    }

    // ---- strings ---------------------------------------------------------------------------
    let prefixLen = 0;
    let rawPrefix = false;
    if (dialect === 'py') {
      const m = /^(?:[uUbB]?[rR]?|[rR][bB]?)(?=['"])/.exec(src.slice(i, i + 3));
      if (m && m[0].length > 0) {
        prefixLen = m[0].length;
        rawPrefix = /r/i.test(m[0]);
      }
    }
    const q = src[i + prefixLen];
    if (q === '"' || q === "'" || (q === '`' && dialect === 'js')) {
      const startLine = line;
      const start = i;
      let j = i + prefixLen;
      const triple = dialect === 'py' && src.startsWith(q.repeat(3), j);
      const close = triple ? q.repeat(3) : q;
      j += close.length;
      const bodyStart = j;
      while (j < n) {
        if (src[j] === '\\' && j + 1 < n) {
          if (src[j + 1] === '\n') line++;
          j += 2;
          continue;
        }
        if (src.startsWith(close, j)) break;
        if (src[j] === '\n') {
          if (!triple && q !== '`' && dialect !== 'php') break; // unterminated
          line++;
        }
        j++;
      }
      const body = src.slice(bodyStart, j);
      const end = Math.min(n, j + close.length);
      push('str', body, start, end, startLine, { quote: (rawPrefix ? 'r' : '') + q });
      i = end;
      continue;
    }

    // ---- numbers ---------------------------------------------------------------------------
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1] ?? ''))) {
      const m = /^(0[xX][0-9a-fA-F]+|\d*\.?\d+(?:[eE][+-]?\d+)?|\d+\.(?!\.)(?![A-Za-z_]))/.exec(src.slice(i, i + 40));
      const text = m ? m[0] : c;
      let j = i + text.length;
      if (dialect === 'py' && (src[j] === 'L' || src[j] === 'l')) j++;
      const isInt = /^0[xX]/.test(text) || !/[.eE]/.test(text);
      push('num', text, i, j, line, { isInt });
      i = j;
      continue;
    }

    // ---- PHP variables ---------------------------------------------------------------------
    if (dialect === 'php' && c === '$' && isIdStart(src[i + 1] ?? '', 'php')) {
      let j = i + 1;
      while (j < n && isIdPart(src[j], 'php')) j++;
      push('var', src.slice(i + 1, j), i, j, line);
      i = j;
      continue;
    }

    // ---- identifiers -----------------------------------------------------------------------
    if (isIdStart(c, dialect)) {
      let j = i + 1;
      while (j < n && isIdPart(src[j], dialect)) j++;
      push('id', src.slice(i, j), i, j, line);
      i = j;
      continue;
    }

    // ---- regex literals (JS) ---------------------------------------------------------------
    if (dialect === 'js' && c === '/' && !endsOperand(lastSignificant())) {
      let j = i + 1;
      let inClass = false;
      while (j < n && src[j] !== '\n') {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) break;
        j++;
      }
      if (src[j] === '/') {
        j++;
        while (j < n && /[a-z]/.test(src[j])) j++;
        push('regex', src.slice(i, j), i, j, line);
        i = j;
        continue;
      }
    }

    // ---- operators -------------------------------------------------------------------------
    if (dialect === 'py' && c === '/' && src[i + 1] === '/') {
      const isAssign = src[i + 2] === '=';
      push('op', isAssign ? '//=' : '//', i, i + (isAssign ? 3 : 2), line);
      i += isAssign ? 3 : 2;
      continue;
    }
    let matched = '';
    for (const op of OPERATORS) {
      if (src.startsWith(op, i)) {
        matched = op;
        break;
      }
    }
    if (!matched) matched = c; // unknown character: surface it as an operator so the parser can fail cleanly
    if (matched === '(' || matched === '[' || matched === '{') depth++;
    if (matched === ')' || matched === ']' || matched === '}') depth = Math.max(0, depth - 1);
    push('op', matched, i, i + matched.length, line);
    i += matched.length;
  }

  if (dialect === 'py') {
    const lastReal = lastSignificant();
    if (lastReal && lastReal.t !== 'nl' && lastReal.t !== 'dedent' && lastReal.t !== 'indent') {
      push('nl', '', n, n, line);
    }
    while (indents.length > 1) {
      indents.pop();
      push('dedent', '', n, n, line);
    }
  }
  push('eof', '', n, n, line);
  return out;
}

/** Resolve escape sequences of a non-interpolated string body. */
export function unescapeString(body: string, quote: string, dialect: Dialect): string {
  if (quote.startsWith('r')) return body;
  if (dialect === 'php' && quote === "'") return body.replace(/\\(['\\])/g, '$1');
  return body.replace(/\\(u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r?\n|[\s\S])/g, (_, e: string) => {
    if (e === 'n') return '\n';
    if (e === 't') return '\t';
    if (e === 'r') return '\r';
    if (e === '0') return '\0';
    if (e[0] === 'u' && e.length === 5) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (e[0] === 'x' && e.length === 3) return String.fromCharCode(parseInt(e.slice(1), 16));
    if (e === '\n' || e === '\r\n') return '';
    return e;
  });
}
