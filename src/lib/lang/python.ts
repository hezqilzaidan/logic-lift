import type { AssignOp, CatchClause, Expr, IfBranch, Stmt } from './ast';
import { ExprParser, ParseError } from './expr';

const ASSIGN_OPS = ['=', '+=', '-=', '*=', '/=', '%=', '//='];

/** Indentation-based statement parser for Python 2 / 3 procedural code. */
export class PythonParser extends ExprParser {
  rawCount = 0;
  private commentCursor = 0;

  parseProgram(): Stmt[] {
    const body = this.parseStatements(() => false);
    body.push(...this.flushComments(Number.MAX_SAFE_INTEGER));
    return body;
  }

  protected parseFunctionBody(): Stmt[] {
    return this.fail('function expressions are not supported');
  }

  // ---- helpers ---------------------------------------------------------------------------------

  private lastLine(): number {
    for (let j = this.pos - 1; j >= 0; j--) {
      const t = this.toks[j].t;
      if (t !== 'nl' && t !== 'indent' && t !== 'dedent') return this.toks[j].line;
    }
    return this.peek().line;
  }

  private is(t: 'nl' | 'indent' | 'dedent' | 'eof'): boolean {
    return this.peek().t === t;
  }

  private flushComments(beforeOffset: number): Stmt[] {
    const out: Stmt[] = [];
    while (this.commentCursor < this.comments.length && this.comments[this.commentCursor].start < beforeOffset) {
      const c = this.comments[this.commentCursor++];
      if (c.v.trim() && !c.v.startsWith('!') && !/coding[:=]/.test(c.v)) {
        out.push({ k: 'comment', text: c.v, line: c.line, endLine: c.line });
      }
    }
    return out;
  }

  private parseStatements(until: () => boolean): Stmt[] {
    const out: Stmt[] = [];
    while (!this.is('eof') && !until()) {
      if (this.is('nl')) {
        this.next();
        continue;
      }
      out.push(...this.flushComments(this.peek().start));
      const start = this.pos;
      const cursor = this.commentCursor;
      try {
        out.push(...this.parseStatement());
      } catch (err) {
        if (!(err instanceof ParseError)) throw err;
        this.pos = start;
        this.commentCursor = cursor;
        out.push(this.recover(err.message));
      }
    }
    return out;
  }

  /** Skips one logical line plus the indented suite that follows it, if any. */
  private recover(reason: string): Stmt {
    const first = this.peek();
    let last = first;
    if (first.t === 'indent' || first.t === 'dedent') {
      this.next();
    } else {
      while (!this.is('nl') && !this.is('eof')) last = this.next();
      if (this.is('nl')) this.next();
      if (this.is('indent')) {
        let depth = 0;
        do {
          const tok = this.next();
          if (tok.t === 'indent') depth++;
          else if (tok.t === 'dedent') depth--;
          else if (tok.t !== 'nl') last = tok;
        } while (depth > 0 && !this.is('eof'));
      }
    }
    while (this.commentCursor < this.comments.length && this.comments[this.commentCursor].start < last.end) {
      this.commentCursor++;
    }
    this.rawCount++;
    return { k: 'raw', text: this.src.slice(first.start, last.end), reason, line: first.line, endLine: last.line };
  }

  private parseSuite(): Stmt[] {
    this.expectOp(':');
    if (!this.is('nl')) {
      // inline suite: `if x: return y`
      const body = this.parseStatement();
      return body;
    }
    this.next();
    if (!this.is('indent')) this.fail('expected an indented block');
    this.next();
    const body = this.parseStatements(() => this.is('dedent'));
    body.push(...this.flushComments(this.peek().start));
    if (this.is('dedent')) this.next();
    // A leading string literal is a docstring.
    const head = body[0];
    if (head && head.k === 'expr' && head.expr.k === 'str') {
      const text = head.expr.value.trim().split('\n').map((l) => l.trim()).join(' ');
      body[0] = { k: 'comment', text, line: head.line, endLine: head.endLine };
    }
    return body;
  }

  private endStatement(): void {
    if (this.eatOp(';')) {
      if (this.is('nl')) this.next();
      return;
    }
    if (this.is('nl')) {
      this.next();
      return;
    }
    if (this.is('eof') || this.is('dedent')) return;
    this.fail('expected end of line');
  }

  /** `a, b` without parentheses is a tuple. */
  private parseExprOrTuple(): Expr {
    const first = this.parseExpr();
    if (!this.isOp(',')) return first;
    const items = [first];
    while (this.eatOp(',')) {
      if (this.is('nl') || this.is('eof')) break;
      items.push(this.parseExpr());
    }
    return { k: 'array', items, line: first.line };
  }

  // ---- statements ------------------------------------------------------------------------------

  private parseStatement(): Stmt[] {
    const tok = this.peek();
    const line = tok.line;

    if (tok.t === 'indent' || tok.t === 'dedent') this.fail('unexpected indentation');

    if (tok.t === 'id') {
      switch (tok.v) {
        case 'def':
          return [this.parseDef()];
        case 'if':
          return [this.parseIf()];
        case 'for':
          return [this.parseFor()];
        case 'while': {
          this.next();
          const cond = this.parseExpr();
          const body = this.parseSuite();
          return [{ k: 'while', cond, body, line, endLine: this.lastLine() }];
        }
        case 'return': {
          this.next();
          const value = this.is('nl') || this.is('eof') || this.is('dedent') ? undefined : this.parseExprOrTuple();
          this.endStatement();
          return [{ k: 'return', value, line, endLine: this.lastLine() }];
        }
        case 'break':
        case 'continue':
          this.next();
          this.endStatement();
          return [{ k: tok.v, line, endLine: line }];
        case 'pass':
          this.next();
          this.endStatement();
          return [];
        case 'print':
          return [this.parsePrint()];
        case 'import':
        case 'from':
          return this.parseImport();
        case 'global': {
          this.next();
          const names = [this.expectIdent()];
          while (this.eatOp(',')) names.push(this.expectIdent());
          this.endStatement();
          return [{ k: 'global', names, line, endLine: line }];
        }
        case 'try':
          return [this.parseTry()];
        case 'raise': {
          this.next();
          if (this.is('nl') || this.is('eof')) this.fail('bare "raise" is not supported');
          let value = this.parseExpr();
          if (this.eatOp(',')) {
            // Python 2: `raise ValueError, "message"`
            const message = this.parseExpr();
            value = { k: 'call', callee: value, args: [message], line };
          }
          this.endStatement();
          return [{ k: 'throw', value, line, endLine: this.lastLine() }];
        }
        case 'with': {
          this.next();
          const expr = this.parseExpr();
          const name = this.eatId('as') ? this.expectIdent() : undefined;
          const body = this.parseSuite();
          return [{ k: 'with', expr, name, body, line, endLine: this.lastLine() }];
        }
        case 'exec':
          if (!this.isOp('(', 1) && !this.isOp('=', 1)) {
            // Python 2 statement form: `exec code`
            this.next();
            const arg = this.parseExpr();
            this.endStatement();
            const expr: Expr = { k: 'call', callee: { k: 'var', name: 'exec', line }, args: [arg], line };
            return [{ k: 'expr', expr, line, endLine: this.lastLine() }];
          }
          break;
        case 'class':
        case 'del':
        case 'assert':
        case 'async':
        case 'yield':
        case 'lambda':
        case 'nonlocal':
          this.fail(`"${tok.v}" statements are not supported`);
          break;
        default:
          break;
      }
    }
    if (this.isOp('@')) this.fail('decorators are not supported');

    const target = this.parseTernary();
    const op = this.peek();
    let stmt: Stmt;
    if (op.t === 'op' && ASSIGN_OPS.includes(op.v)) {
      if (this.isOp(',')) this.fail('tuple assignment is not supported');
      this.next();
      let value = this.parseExprOrTuple();
      if (this.isOp('=')) this.fail('chained assignment is not supported');
      let assignOp = op.v;
      if (assignOp === '//=') {
        value = { k: 'builtin', name: 'intdiv', args: [target, value], line };
        assignOp = '=';
      }
      stmt = { k: 'assign', target, op: assignOp as AssignOp, value, line, endLine: this.lastLine() };
    } else {
      if (this.isOp(',')) this.fail('tuple expressions are not supported');
      stmt = { k: 'expr', expr: target, line, endLine: this.lastLine() };
    }
    this.endStatement();
    return [stmt];
  }

  private parseDef(): Stmt {
    const line = this.next().line;
    const name = this.expectIdent();
    const params = this.parseParams();
    if (this.eatOp('->')) this.skipType();
    const body = this.parseSuite();
    return { k: 'func', name, params, body, line, endLine: this.lastLine() };
  }

  private parseIf(): Stmt {
    const line = this.next().line;
    const branches: IfBranch[] = [];
    let orelse: Stmt[] | undefined;
    const cond = this.parseExpr();
    branches.push({ cond, body: this.parseSuite(), line });
    for (;;) {
      if (this.isId('elif')) {
        const l = this.next().line;
        const c = this.parseExpr();
        branches.push({ cond: c, body: this.parseSuite(), line: l });
      } else if (this.isId('else')) {
        this.next();
        orelse = this.parseSuite();
        break;
      } else break;
    }
    return { k: 'if', branches, orelse, line, endLine: this.lastLine() };
  }

  private parseFor(): Stmt {
    const line = this.next().line;
    const paren = this.eatOp('(');
    const names = [this.expectIdent()];
    while (this.eatOp(',')) names.push(this.expectIdent());
    if (paren) this.expectOp(')');
    if (!this.eatId('in')) this.fail('expected "in"');
    let iter = this.parseExprOrTuple();
    let key: string | undefined;
    let value = names[0];

    if (names.length === 2) {
      const call = iter.k === 'call' ? iter : null;
      const method = call && call.callee.k === 'member' ? call.callee : null;
      if (method && (method.prop === 'items' || method.prop === 'iteritems') && call!.args.length === 0) {
        [key, value] = names;
        iter = method.obj;
      } else if (call && call.callee.k === 'var' && call.callee.name === 'enumerate' && call.args.length === 1) {
        [key, value] = names;
        iter = call.args[0];
      } else {
        this.fail('tuple unpacking in "for" is not supported');
      }
    } else if (names.length > 2) {
      this.fail('tuple unpacking in "for" is not supported');
    }
    const body = this.parseSuite();
    if (this.isId('else')) this.fail('"for ... else" is not supported');
    return { k: 'foreach', key, value, iter, body, line, endLine: this.lastLine() };
  }

  private parsePrint(): Stmt {
    const line = this.next().line;
    const values: Expr[] = [];
    if (this.eatOp('>>')) {
      this.parseExpr(); // target stream
      this.eatOp(',');
    }
    while (!this.is('nl') && !this.is('eof') && !this.is('dedent') && !this.isOp(';')) {
      values.push(this.parseExpr());
      if (!this.eatOp(',')) break;
    }
    this.endStatement();
    // `print (a, b)` is almost always meant as two values.
    const flat = values.length === 1 && values[0].k === 'array' ? values[0].items : values;
    return { k: 'echo', values: flat, via: 'print', line, endLine: this.lastLine() };
  }

  private dottedName(): string {
    let name = this.expectIdent();
    while (this.eatOp('.')) name += `.${this.expectIdent()}`;
    return name;
  }

  private parseImport(): Stmt[] {
    const first = this.next();
    const line = first.line;
    const out: Stmt[] = [];
    if (first.v === 'from') {
      let source = '';
      while (this.eatOp('.')) source += '.';
      if (!this.isId('import')) source += this.dottedName();
      if (!this.eatId('import')) this.fail('expected "import"');
      const names: string[] = [];
      const paren = this.eatOp('(');
      if (this.eatOp('*')) names.push('*');
      else {
        do {
          if (paren && this.isOp(')')) break;
          names.push(this.expectIdent());
          if (this.eatId('as')) this.expectIdent();
        } while (this.eatOp(','));
      }
      if (paren) this.expectOp(')');
      out.push({ k: 'import', module: source, names, line, endLine: line });
    } else {
      do {
        const source = this.dottedName();
        if (this.eatId('as')) this.expectIdent();
        out.push({ k: 'import', module: source, names: [], line, endLine: line });
      } while (this.eatOp(','));
    }
    this.endStatement();
    return out;
  }

  private parseTry(): Stmt {
    const line = this.next().line;
    const body = this.parseSuite();
    const handlers: CatchClause[] = [];
    let finalizer: Stmt[] | undefined;
    while (this.isId('except')) {
      const l = this.next().line;
      let type: string | undefined;
      let name: string | undefined;
      if (!this.isOp(':')) {
        const t = this.parseExpr();
        type = t.k === 'var' ? t.name : t.k === 'member' ? t.prop : 'Exception';
        if (this.eatOp(',') || this.eatId('as')) name = this.expectIdent();
      }
      handlers.push({ type, name, body: this.parseSuite(), line: l });
    }
    if (this.isId('else')) this.fail('"try ... else" is not supported');
    if (this.eatId('finally')) finalizer = this.parseSuite();
    if (handlers.length === 0 && !finalizer) this.fail('expected "except" or "finally"');
    return { k: 'try', body, handlers, finalizer, line, endLine: this.lastLine() };
  }
}
