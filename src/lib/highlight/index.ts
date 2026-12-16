import type { SourceLang } from '@/lib/types';

/**
 * Syntax highlighting for the code viewer and the diff. A small scanner per language family is
 * enough: the viewer needs comments, strings, numbers, keywords and calls told apart, not a parse.
 */

export type TokenKind = 'plain' | 'keyword' | 'string' | 'number' | 'comment' | 'call' | 'variable' | 'markup';

export interface Token {
  text: string;
  kind: TokenKind;
}

const words = (list: string): Set<string> => new Set(list.split(' '));

const KEYWORDS: Record<SourceLang, Set<string>> = {
  php: words(
    'abstract and array as break case catch class const continue declare default die do echo else elseif empty endforeach endif endwhile exit extends false final for foreach function global if implements include include_once instanceof interface isset list new null or print private protected public require require_once return static switch throw true try unset use var while xor',
  ),
  javascript: words(
    'async await break case catch class const continue default delete do else export extends false finally for function if import in instanceof let new null of return static switch this throw true try typeof undefined var void while yield',
  ),
  typescript: words(
    'abstract any as async await boolean break case catch class const continue declare default delete do else enum export extends false finally for from function if implements import in instanceof interface keyof let new null number of private protected public readonly return satisfies static string switch this throw true try type typeof undefined unknown var void while yield',
  ),
  python: words(
    'False None True and as assert async await break class continue def del elif else except exec finally for from global if import in is lambda nonlocal not or pass print raise return try while with yield',
  ),
};

type Rule = [kind: TokenKind | 'word', pattern: RegExp];

const NUMBER: Rule = ['number', /\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b/y];
const WORD: Rule = ['word', /[A-Za-z_]\w*/y];
const BLOCK_COMMENT: Rule = ['comment', /\/\*[\s\S]*?(?:\*\/|$)/y];
const LINE_COMMENT: Rule = ['comment', /\/\/[^\n]*/y];
const HASH_COMMENT: Rule = ['comment', /#[^\n]*/y];
const DOUBLE: Rule = ['string', /"(?:\\.|[^"\\\n])*"?/y];
const SINGLE: Rule = ['string', /'(?:\\.|[^'\\\n])*'?/y];

const C_LIKE: Rule[] = [BLOCK_COMMENT, LINE_COMMENT, ['string', /`(?:\\[\s\S]|[^`\\])*`?/y], DOUBLE, SINGLE, NUMBER, WORD];

const RULES: Record<SourceLang, Rule[]> = {
  javascript: C_LIKE,
  typescript: C_LIKE,
  python: [HASH_COMMENT, ['string', /[rRbBuUfF]{0,2}(?:"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$))/y], DOUBLE, SINGLE, NUMBER, ['call', /@[A-Za-z_][\w.]*/y], WORD],
  php: [
    BLOCK_COMMENT,
    LINE_COMMENT,
    HASH_COMMENT,
    ['string', /"(?:\\[\s\S]|[^"\\])*"?/y],
    ['string', /'(?:\\[\s\S]|[^'\\])*'?/y],
    ['variable', /\$[A-Za-z_]\w*/y],
    NUMBER,
    WORD,
  ],
};

function push(tokens: Token[], text: string, kind: TokenKind): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.kind === kind) last.text += text;
  else tokens.push({ text, kind });
}

/** Scans code from `start` until `stop` matches (or the end); returns the position it stopped at. */
function scan(code: string, start: number, language: SourceLang, tokens: Token[], stop?: string): number {
  const rules = RULES[language];
  const keywords = KEYWORDS[language];
  let i = start;
  while (i < code.length) {
    if (stop && code.startsWith(stop, i)) return i;
    let matched = false;
    for (const [kind, pattern] of rules) {
      pattern.lastIndex = i;
      const text = pattern.exec(code)?.[0];
      if (!text) continue;
      if (kind !== 'word') push(tokens, text, kind);
      else if (keywords.has(language === 'php' ? text.toLowerCase() : text)) push(tokens, text, 'keyword');
      else push(tokens, text, /^\s*\(/.test(code.slice(i + text.length, i + text.length + 8)) ? 'call' : 'plain');
      i += text.length;
      matched = true;
      break;
    }
    if (!matched) {
      push(tokens, code[i], 'plain');
      i += 1;
    }
  }
  return i;
}

/** PHP files are HTML until `<?php` or `<?=` opens a code island. */
function scanPhp(code: string, tokens: Token[]): void {
  let i = 0;
  while (i < code.length) {
    const open = /<\?(?:php\b|=)?/g;
    open.lastIndex = i;
    const tag = open.exec(code);
    if (!tag) {
      push(tokens, code.slice(i), 'markup');
      return;
    }
    push(tokens, code.slice(i, tag.index), 'markup');
    tokens.push({ text: tag[0], kind: 'keyword' });
    i = scan(code, tag.index + tag[0].length, 'php', tokens, '?>');
    if (i < code.length) {
      tokens.push({ text: '?>', kind: 'keyword' });
      i += 2;
    }
  }
}

/** Tokens per source line. Every line of the input has an entry, empty lines included. */
export function highlight(code: string, language: SourceLang): Token[][] {
  const tokens: Token[] = [];
  if (language === 'php') scanPhp(code, tokens);
  else scan(code, 0, language, tokens);

  const lines: Token[][] = [[]];
  for (const token of tokens) {
    token.text.split('\n').forEach((part, index) => {
      if (index > 0) lines.push([]);
      if (part) lines[lines.length - 1].push({ text: part.replace(/\r$/, ''), kind: token.kind });
    });
  }
  return lines;
}

export function languageOfPath(path: string): SourceLang {
  if (path.endsWith('.php')) return 'php';
  if (path.endsWith('.py')) return 'python';
  return /\.tsx?$/.test(path) ? 'typescript' : 'javascript';
}
