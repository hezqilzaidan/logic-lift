import type { BinaryOp, BuiltinName, Dialect, Expr, Param, Stmt } from './ast';
import { tokenize, unescapeString, type Token } from './tokenizer';

export class ParseError extends Error {
  constructor(
    message: string,
    public line: number,
  ) {
    super(message);
    this.name = 'ParseError';
  }
}

const PHP_CASTS: Record<string, BuiltinName> = {
  int: 'toInt',
  integer: 'toInt',
  float: 'toFloat',
  double: 'toFloat',
  string: 'toStr',
};

const COMPARE_OPS: Record<string, BinaryOp> = {
  '==': '==',
  '!=': '!=',
  '<>': '!=',
  '===': '===',
  '!==': '!==',
  '<': '<',
  '<=': '<=',
  '>': '>',
  '>=': '>=',
};

/**
 * Pratt-style expression parser shared by the three dialects. Statement parsers extend it and
 * supply `parseFunctionBody` so function expressions can contain statements.
 */
export abstract class ExprParser {
  protected toks: Token[];
  protected pos = 0;
  protected comments: Token[];

  constructor(
    protected readonly src: string,
    protected readonly dialect: Dialect,
  ) {
    const all = tokenize(src, dialect);
    this.toks = all.filter((t) => t.t !== 'comment');
    this.comments = all.filter((t) => t.t === 'comment');
  }

  /** Parses `{ ... }` (or an indented suite) of a function expression. */
  protected abstract parseFunctionBody(): Stmt[];

  // ---- cursor ----------------------------------------------------------------------------------

  protected peek(offset = 0): Token {
    return this.toks[Math.min(this.pos + offset, this.toks.length - 1)];
  }
  protected next(): Token {
    const tok = this.peek();
    if (this.pos < this.toks.length - 1) this.pos++;
    return tok;
  }
  protected isOp(v: string, offset = 0): boolean {
    const tok = this.peek(offset);
    return tok.t === 'op' && tok.v === v;
  }
  protected isId(v: string, offset = 0): boolean {
    const tok = this.peek(offset);
    if (tok.t !== 'id') return false;
    return this.dialect === 'php' ? tok.v.toLowerCase() === v : tok.v === v;
  }
  protected eatOp(v: string): boolean {
    if (this.isOp(v)) {
      this.next();
      return true;
    }
    return false;
  }
  protected eatId(v: string): boolean {
    if (this.isId(v)) {
      this.next();
      return true;
    }
    return false;
  }
  protected expectOp(v: string): Token {
    if (!this.isOp(v)) this.fail(`expected "${v}"`);
    return this.next();
  }
  protected expectIdent(): string {
    const tok = this.peek();
    if (tok.t !== 'id' && tok.t !== 'var') this.fail('expected identifier');
    return this.next().v;
  }
  protected fail(message: string): never {
    const tok = this.peek();
    throw new ParseError(`${message} near "${tok.v || tok.t}"`, tok.line);
  }

  // ---- entry points ----------------------------------------------------------------------------

  /** Full expression, including assignment expressions for the brace languages. */
  parseExpr(): Expr {
    const left = this.parseTernary();
    if (this.dialect !== 'py' && this.isOp('=') && (left.k === 'var' || left.k === 'index' || left.k === 'member')) {
      this.next();
      const value = this.parseExpr();
      return { k: 'assignx', target: left, value, line: left.line };
    }
    return left;
  }

  parseTernary(): Expr {
    const cond = this.parseBinary(0);
    if (this.dialect === 'py') {
      if (this.isId('if')) {
        this.next();
        const test = this.parseBinary(0);
        if (!this.eatId('else')) this.fail('expected "else" in conditional expression');
        const otherwise = this.parseTernary();
        return { k: 'ternary', cond: test, then: cond, otherwise, line: cond.line };
      }
      return cond;
    }
    if (this.isOp('?')) {
      this.next();
      if (this.eatOp(':')) {
        const otherwise = this.parseTernary();
        return { k: 'ternary', cond, then: cond, otherwise, line: cond.line };
      }
      const then = this.parseExpr();
      this.expectOp(':');
      const otherwise = this.parseExpr();
      return { k: 'ternary', cond, then, otherwise, line: cond.line };
    }
    return cond;
  }

  // ---- binary operators ------------------------------------------------------------------------

  private matchBinary(level: number): BinaryOp | 'floordiv' | null {
    const tok = this.peek();
    const d = this.dialect;
    const op = tok.t === 'op' ? tok.v : null;
    const word = tok.t === 'id' ? (d === 'php' ? tok.v.toLowerCase() : tok.v) : null;
    switch (level) {
      case 0:
        if (op === '||' && d !== 'py') return 'or';
        if (op === '??' && d !== 'py') return '??';
        if (word === 'or' && d !== 'js') return 'or';
        return null;
      case 1:
        if (op === '&&' && d !== 'py') return 'and';
        if (word === 'and' && d !== 'js') return 'and';
        return null;
      case 3: {
        if (op && COMPARE_OPS[op]) {
          const mapped = COMPARE_OPS[op];
          if (d === 'py') return mapped === '==' ? '===' : mapped === '!=' ? '!==' : mapped;
          return mapped;
        }
        if (word === 'instanceof' && d !== 'py') return 'instanceof';
        if (word === 'in' && d !== 'php') return 'in';
        if (d === 'py' && word === 'not' && this.isId('in', 1)) return 'notin';
        if (d === 'py' && word === 'is') return this.isId('not', 1) ? '!==' : '===';
        return null;
      }
      case 4:
        return op === '|' ? '|' : null;
      case 5:
        return op === '^' ? '^' : null;
      case 6:
        return op === '&' ? '&' : null;
      case 7:
        return op === '<<' ? '<<' : op === '>>' ? '>>' : null;
      case 8:
        if (op === '+') return '+';
        if (op === '-') return '-';
        if (op === '.' && d === 'php') return 'concat';
        return null;
      case 9:
        if (op === '*') return '*';
        if (op === '/') return '/';
        if (op === '%') return '%';
        if (op === '//' && d === 'py') return 'floordiv';
        return null;
      default:
        return null;
    }
  }

  protected parseBinary(level: number): Expr {
    if (level === 2) {
      // Python `not` binds looser than comparisons.
      if (this.dialect === 'py' && this.isId('not')) {
        const tok = this.next();
        return { k: 'unary', op: '!', arg: this.parseBinary(2), line: tok.line };
      }
      return this.parseBinary(3);
    }
    if (level > 9) return this.parseUnary();
    let left = this.parseBinary(level + 1);
    let chainRight: Expr | null = null;
    for (;;) {
      const op = this.matchBinary(level);
      if (!op) return left;
      const tok = this.next();
      if (op === 'notin' || (this.dialect === 'py' && tok.v === 'is' && this.isId('not'))) this.next();
      const right = this.parseBinary(level + 1);
      if (op === 'floordiv') {
        left = { k: 'builtin', name: 'intdiv', args: [left, right], line: left.line };
        continue;
      }
      if (level === 3 && this.dialect === 'py' && chainRight) {
        // a < b < c  →  a < b and b < c
        const link: Expr = { k: 'binary', op, left: chainRight, right, line: chainRight.line };
        left = { k: 'binary', op: 'and', left, right: link, line: left.line };
      } else {
        left = { k: 'binary', op, left, right, line: left.line };
      }
      chainRight = level === 3 ? right : null;
    }
  }

  private parseUnary(): Expr {
    const tok = this.peek();
    if (tok.t === 'op') {
      if (tok.v === '!' && this.dialect !== 'py') {
        this.next();
        return { k: 'unary', op: '!', arg: this.parseUnary(), line: tok.line };
      }
      if (tok.v === '-' || tok.v === '+' || tok.v === '~') {
        this.next();
        const arg = this.parseUnary();
        if (tok.v === '-' && arg.k === 'num') return { ...arg, value: -arg.value, line: tok.line };
        if (tok.v === '+' && arg.k === 'num') return arg;
        return { k: 'unary', op: tok.v, arg, line: tok.line };
      }
      if (this.dialect === 'php') {
        if (tok.v === '@' || tok.v === '&') {
          this.next();
          return this.parseUnary();
        }
        const cast = this.peek(1);
        if (tok.v === '(' && cast.t === 'id' && this.isOp(')', 2)) {
          const name = cast.v.toLowerCase();
          if (PHP_CASTS[name]) {
            this.pos += 3;
            return { k: 'builtin', name: PHP_CASTS[name], args: [this.parseUnary()], line: tok.line };
          }
          if (name === 'bool' || name === 'boolean' || name === 'array' || name === 'object') {
            this.pos += 3;
            return this.parseUnary();
          }
        }
      }
    }
    if (tok.t === 'id' && this.dialect === 'js') {
      if (tok.v === 'typeof') {
        this.next();
        return { k: 'unary', op: 'typeof', arg: this.parseUnary(), line: tok.line };
      }
      if (tok.v === 'await') {
        this.next();
        return this.parseUnary();
      }
    }
    return this.parsePower();
  }

  private parsePower(): Expr {
    const base = this.parsePostfix(this.parsePrimary());
    if (this.isOp('**')) {
      this.next();
      const exp = this.parseUnary();
      return { k: 'binary', op: '**', left: base, right: exp, line: base.line };
    }
    return base;
  }

  // ---- postfix ---------------------------------------------------------------------------------

  protected parseArgs(): Expr[] {
    const args: Expr[] = [];
    this.expectOp('(');
    while (!this.isOp(')')) {
      const tok = this.peek();
      if (this.dialect === 'py' && tok.t === 'id' && this.isOp('=', 1)) {
        this.pos += 2;
        args.push({ k: 'kwarg', name: tok.v, value: this.parseExpr(), line: tok.line });
      } else {
        args.push(this.parseExpr());
      }
      if (!this.eatOp(',')) break;
    }
    this.expectOp(')');
    return args;
  }

  private parsePostfix(start: Expr): Expr {
    let node = start;
    for (;;) {
      const tok = this.peek();
      if (tok.t !== 'op') {
        if (this.dialect === 'js' && tok.t === 'id' && tok.v === 'as' && this.peek(1).t === 'id') {
          this.next();
          this.skipType();
          continue;
        }
        return node;
      }
      if (tok.v === '(') {
        node = { k: 'call', callee: node, args: this.parseArgs(), line: node.line };
      } else if (tok.v === '[') {
        this.next();
        if (this.dialect === 'php' && this.isOp(']')) {
          this.next();
          node = { k: 'index', obj: node, key: { k: 'null', line: tok.line }, line: node.line };
          continue;
        }
        const key = this.parseExpr();
        this.expectOp(']');
        node = { k: 'index', obj: node, key, line: node.line };
      } else if ((tok.v === '.' && this.dialect !== 'php') || tok.v === '?.' || tok.v === '->' || tok.v === '::') {
        if (this.peek(1).t !== 'id' && this.peek(1).t !== 'var') return node;
        this.next();
        node = { k: 'member', obj: node, prop: this.next().v, line: node.line };
      } else {
        return node;
      }
    }
  }

  /** Skips a TypeScript type annotation. Deliberately shallow: types carry no behaviour. */
  protected skipType(): void {
    let depth = 0;
    let consumed = 0;
    for (;;) {
      const tok = this.peek();
      if (tok.t === 'eof') return;
      if (tok.t === 'op') {
        if (depth === 0 && [',', ')', '=', ';', ']', '}', '=>'].includes(tok.v)) return;
        if (depth === 0 && tok.v === '{' && consumed > 0) return;
        if (['(', '[', '{', '<'].includes(tok.v)) depth++;
        if ([')', ']', '}', '>'].includes(tok.v)) depth--;
      }
      this.next();
      consumed++;
    }
  }

  protected parseParams(): Param[] {
    const params: Param[] = [];
    this.expectOp('(');
    while (!this.isOp(')')) {
      if (this.isOp('&') || this.isOp('...') || this.isOp('*') || this.isOp('**')) this.next();
      // PHP type hints: `array $items`, `Foo $x`
      if (this.dialect === 'php' && this.peek().t === 'id' && this.peek(1).t === 'var') this.next();
      const name = this.expectIdent();
      const param: Param = { name };
      if (this.dialect === 'js' && this.eatOp('?')) {
        /* optional marker */
      }
      if (this.dialect !== 'php' && this.isOp(':')) {
        this.next();
        this.skipType();
      }
      if (this.eatOp('=')) param.default = this.parseTernary();
      params.push(param);
      if (!this.eatOp(',')) break;
    }
    this.expectOp(')');
    return params;
  }

  // ---- primary ---------------------------------------------------------------------------------

  private isArrowAhead(): boolean {
    // at "(" — find the matching ")" and check for "=>"
    let depth = 0;
    for (let j = this.pos; j < this.toks.length; j++) {
      const tok = this.toks[j];
      if (tok.t !== 'op') continue;
      if (tok.v === '(') depth++;
      else if (tok.v === ')') {
        depth--;
        if (depth === 0) {
          const after = this.toks[j + 1];
          if (after?.t === 'op' && after.v === '=>') return true;
          if (after?.t === 'op' && after.v === ':') {
            // `(a): T => ...` — look a little further for the arrow
            for (let m = j + 2; m < Math.min(j + 12, this.toks.length); m++) {
              const t = this.toks[m];
              if (t.t === 'op' && t.v === '=>') return true;
              if (t.t === 'op' && [';', ',', ')', '{'].includes(t.v)) return false;
            }
          }
          return false;
        }
      }
    }
    return false;
  }

  private parseArrowBody(line: number, params: Param[]): Expr {
    this.expectOp('=>');
    if (this.isOp('{')) return { k: 'func', params, body: this.parseFunctionBody(), line };
    const value = this.parseExpr();
    return { k: 'func', params, body: [{ k: 'return', value, line, endLine: line }], line };
  }

  private parsePrimary(): Expr {
    const tok = this.peek();
    const line = tok.line;
    const d = this.dialect;

    if (tok.t === 'num') {
      this.next();
      return { k: 'num', value: Number(tok.v), isInt: tok.isInt === true, line };
    }
    if (tok.t === 'str') {
      this.next();
      let node = this.stringNode(tok);
      while (d === 'py' && this.peek().t === 'str' && node.k === 'str') {
        const more = this.stringNode(this.next());
        if (more.k !== 'str') this.fail('unsupported string concatenation');
        node = { k: 'str', value: node.value + more.value, line };
      }
      return node;
    }
    if (tok.t === 'var') {
      this.next();
      return { k: 'var', name: tok.v, line };
    }
    if (tok.t === 'regex') {
      this.next();
      return { k: 'rawx', text: tok.v, line };
    }

    if (tok.t === 'id') {
      const word = d === 'php' ? tok.v.toLowerCase() : tok.v;
      if (word === 'true' || (d === 'py' && tok.v === 'True')) return this.next() && { k: 'bool', value: true, line };
      if (word === 'false' || (d === 'py' && tok.v === 'False')) return this.next() && { k: 'bool', value: false, line };
      if (word === 'null' || (d === 'py' && tok.v === 'None') || (d === 'js' && word === 'undefined')) {
        this.next();
        return { k: 'null', line };
      }
      if (d !== 'py' && (word === 'function' || (word === 'async' && this.isId('function', 1)))) {
        if (word === 'async') this.next();
        this.next();
        if (this.peek().t === 'id') this.next(); // named function expression
        const params = this.parseParams();
        if (d === 'php' && this.eatId('use')) this.parseParams();
        if (d === 'js' && this.isOp(':')) {
          this.next();
          this.skipType();
        }
        return { k: 'func', params, body: this.parseFunctionBody(), line };
      }
      if (d === 'php' && word === 'array' && this.isOp('(', 1)) {
        this.next();
        return this.parseCollection('(', ')', line);
      }
      if (d !== 'py' && word === 'new') {
        this.next();
        let callee: Expr = { k: 'var', name: this.expectIdent(), line };
        while ((this.isOp('.') && d === 'js') || this.isOp('::')) {
          this.next();
          callee = { k: 'member', obj: callee, prop: this.expectIdent(), line };
        }
        const args = this.isOp('(') ? this.parseArgs() : [];
        return { k: 'new', callee, args, line };
      }
      if (d === 'py' && (word === 'lambda' || word === 'yield')) this.fail(`"${word}" is not supported`);
      if (d === 'js' && this.isOp('=>', 1)) {
        this.next();
        return this.parseArrowBody(line, [{ name: tok.v }]);
      }
      this.next();
      return { k: 'var', name: tok.v, line };
    }

    if (tok.t === 'op') {
      if (tok.v === '(') {
        if (d === 'js' && this.isArrowAhead()) {
          const params = this.parseParams();
          if (this.isOp(':')) {
            this.next();
            this.skipType();
          }
          return this.parseArrowBody(line, params);
        }
        this.next();
        if (d === 'py') {
          if (this.eatOp(')')) return { k: 'array', items: [], line };
          const first = this.parseExpr();
          if (this.isOp(',')) {
            const items = [first];
            while (this.eatOp(',')) {
              if (this.isOp(')')) break;
              items.push(this.parseExpr());
            }
            this.expectOp(')');
            return { k: 'array', items, line };
          }
          this.expectOp(')');
          return first;
        }
        const inner = this.parseExpr();
        this.expectOp(')');
        return inner;
      }
      if (tok.v === '[') return this.parseCollection('[', ']', line);
      if (tok.v === '{' && d !== 'php') return this.parseObject(line);
    }
    return this.fail('unexpected token');
  }

  /** `[a, b]`, `array(a, b)` and PHP's keyed forms `['k' => v]`. */
  private parseCollection(open: string, close: string, line: number): Expr {
    this.expectOp(open);
    const items: Expr[] = [];
    const entries: Array<{ key: Expr; value: Expr }> = [];
    let keyed = false;
    let auto = 0;
    while (!this.isOp(close)) {
      const item = this.parseExpr();
      if (this.dialect === 'php' && this.eatOp('=>')) {
        keyed = true;
        entries.push({ key: item, value: this.parseExpr() });
      } else {
        if (this.dialect === 'py' && this.isId('for')) this.fail('comprehensions are not supported');
        items.push(item);
        entries.push({ key: { k: 'num', value: auto++, isInt: true, line: item.line }, value: item });
      }
      if (!this.eatOp(',')) break;
    }
    this.expectOp(close);
    return keyed ? { k: 'dict', entries, line } : { k: 'array', items, line };
  }

  private parseObject(line: number): Expr {
    this.expectOp('{');
    const entries: Array<{ key: Expr; value: Expr }> = [];
    while (!this.isOp('}')) {
      const tok = this.peek();
      let key: Expr;
      if (this.dialect === 'js') {
        if (tok.t === 'id') key = { k: 'str', value: tok.v, line: tok.line };
        else if (tok.t === 'str') key = { k: 'str', value: unescapeString(tok.v, tok.quote ?? '"', 'js'), line: tok.line };
        else if (tok.t === 'num') key = { k: 'num', value: Number(tok.v), isInt: tok.isInt === true, line: tok.line };
        else this.fail('unsupported object key');
        this.next();
        if (this.isOp(',') || this.isOp('}')) {
          if (tok.t !== 'id') this.fail('unsupported shorthand property');
          entries.push({ key, value: { k: 'var', name: tok.v, line: tok.line } });
          this.eatOp(',');
          continue;
        }
      } else {
        key = this.parseExpr();
      }
      this.expectOp(':');
      entries.push({ key, value: this.parseExpr() });
      if (!this.eatOp(',')) break;
    }
    this.expectOp('}');
    return { k: 'dict', entries, line };
  }

  // ---- strings ---------------------------------------------------------------------------------

  private stringNode(tok: Token): Expr {
    const quote = tok.quote ?? '"';
    const line = tok.line;
    if (this.dialect === 'php' && quote === '"') return this.interpolate(tok.v, line, 'php');
    if (this.dialect === 'js' && quote === '`') return this.interpolate(tok.v, line, 'js');
    return { k: 'str', value: unescapeString(tok.v, quote, this.dialect), line };
  }

  private parseFragment(code: string, line: number): Expr {
    const saved = { toks: this.toks, pos: this.pos };
    try {
      this.toks = tokenize(code, this.dialect, { inCode: true, line }).filter((t) => t.t !== 'comment');
      this.pos = 0;
      const expr = this.parseExpr();
      if (this.peek().t !== 'eof') this.fail('unexpected content in interpolation');
      return expr;
    } finally {
      this.toks = saved.toks;
      this.pos = saved.pos;
    }
  }

  private interpolate(raw: string, line: number, mode: 'php' | 'js'): Expr {
    const parts: Array<string | Expr> = [];
    let text = '';
    const flush = () => {
      if (text) parts.push(unescapeString(text, '"', this.dialect));
      text = '';
    };
    let i = 0;
    while (i < raw.length) {
      const c = raw[i];
      if (c === '\\' && i + 1 < raw.length) {
        text += raw.slice(i, i + 2);
        i += 2;
        continue;
      }
      const braced = mode === 'php' ? c === '{' && raw[i + 1] === '$' : c === '$' && raw[i + 1] === '{';
      if (braced) {
        const openAt = mode === 'php' ? i : i + 1;
        let depth = 0;
        let j = openAt;
        for (; j < raw.length; j++) {
          if (raw[j] === '{') depth++;
          else if (raw[j] === '}' && --depth === 0) break;
        }
        flush();
        parts.push(this.parseFragment(raw.slice(openAt + 1, j), line));
        i = j + 1;
        continue;
      }
      if (mode === 'php' && c === '$' && /[A-Za-z_]/.test(raw[i + 1] ?? '')) {
        const m = /^\$([A-Za-z_]\w*)(?:\[(?:'([^']*)'|([A-Za-z_]\w*)|(\d+)|\$([A-Za-z_]\w*))\]|->([A-Za-z_]\w*))?/.exec(
          raw.slice(i),
        );
        if (m) {
          flush();
          let node: Expr = { k: 'var', name: m[1], line };
          const keyText = m[2] ?? m[3];
          if (keyText !== undefined) node = { k: 'index', obj: node, key: { k: 'str', value: keyText, line }, line };
          else if (m[4] !== undefined) {
            node = { k: 'index', obj: node, key: { k: 'num', value: Number(m[4]), isInt: true, line }, line };
          } else if (m[5] !== undefined) node = { k: 'index', obj: node, key: { k: 'var', name: m[5], line }, line };
          else if (m[6] !== undefined) node = { k: 'member', obj: node, prop: m[6], line };
          parts.push(node);
          i += m[0].length;
          continue;
        }
      }
      text += c;
      i++;
    }
    flush();
    if (parts.every((p) => typeof p === 'string')) return { k: 'str', value: parts.join(''), line };
    return { k: 'tpl', parts, line };
  }
}
