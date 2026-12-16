import { dialectOf, type ParsedFile, type SourceLang, type Stmt } from './ast';
import { CLikeParser } from './clike';
import { lower } from './lower';
import { PythonParser } from './python';

export * from './ast';
export { printExpr } from './print';
export { walk, walkExpr, transform, transformExpr, collectFunctions, calleeName } from './walk';
export { tokenize } from './tokenizer';
export { childExprs, flattenString, sqlShape, PURE_METHODS, type SqlShape } from './strings';
export { numTypeOf, inferNumTypes, type NumType } from './numtype';

export function detectLanguage(path: string, content = ''): SourceLang {
  const ext = path.toLowerCase().split('.').pop() ?? '';
  if (ext === 'php' || ext === 'phtml' || ext === 'inc') return 'php';
  if (ext === 'py') return 'python';
  if (ext === 'ts' || ext === 'tsx') return 'typescript';
  if (ext === 'js' || ext === 'jsx' || ext === 'mjs') return 'javascript';
  if (/<\?php|\$_(GET|POST|SESSION)\b/.test(content)) return 'php';
  if (/^\s*def \w+\(.*\):\s*$/m.test(content) || /^\s*(import \w+|from \w+ import )/m.test(content)) return 'python';
  return 'javascript';
}

/** Parses a source file into the shared IR. Never throws: unparseable input becomes `raw` nodes. */
export function parseSource(path: string, language: SourceLang, content: string): ParsedFile {
  const dialect = dialectOf(language);
  const normalized = content.replace(/\r\n?/g, '\n');
  const lineCount = normalized.length === 0 ? 0 : normalized.replace(/\n$/, '').split('\n').length;
  let body: Stmt[];
  let rawCount = 0;
  try {
    const parser = dialect === 'py' ? new PythonParser(normalized, dialect) : new CLikeParser(normalized, dialect);
    body = lower(parser.parseProgram(), dialect);
    rawCount = parser.rawCount;
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'unknown parser failure';
    body = normalized.trim() ? [{ k: 'raw', text: normalized, reason, line: 1, endLine: Math.max(1, lineCount) }] : [];
    rawCount = body.length;
  }
  return { path, language, dialect, body, rawCount, lineCount };
}
