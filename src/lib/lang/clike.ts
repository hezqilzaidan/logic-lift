import type { AssignOp, CatchClause, Expr, IfBranch, Stmt } from './ast';
import { ExprParser, ParseError } from './expr';

const ASSIGN_OPS = ['=', '+=', '-=', '*=', '/=', '%=', '.='];

/** Words that start a statement: on a new line, outside brackets, they end a span that failed to parse. */
const RESYNC = new Set(['function', 'class', 'if', 'for', 'foreach', 'while', 'switch', 'try', 'return', 'var', 'let', 'const', 'export', 'import', 'echo']);

function hasLooseBreak(stmts: Stmt[]): boolean {
  return stmts.some((s) => {
    if (s.k === 'break') return true;
    if (s.k === 'if') return s.branches.some((b) => hasLooseBreak(b.body)) || (s.orelse ? hasLooseBreak(s.orelse) : false);
    if (s.k === 'try') return hasLooseBreak(s.body) || s.handlers.some((h) => hasLooseBreak(h.body));
    return false;
  });
}

/** Recursive-descent statement parser for PHP and JavaScript/TypeScript. */
export class CLikeParser extends ExprParser {
  rawCount = 0;
  private commentCursor = 0;

  parseProgram(): Stmt[] {
    const body = this.parseStatements(() => false);
    body.push(...this.flushComments(Number.MAX_SAFE_INTEGER));
    return body;
  }

  protected parseFunctionBody(): Stmt[] {
    return this.parseBlock();
  }

  // ---- helpers ---------------------------------------------------------------------------------

  private lastLine(): number {
    return this.toks[Math.max(0, this.pos - 1)].line;
  }

  private flushComments(beforeOffset: number): Stmt[] {
    const out: Stmt[] = [];
    while (this.commentCursor < this.comments.length && this.comments[this.commentCursor].start < beforeOffset) {
      const c = this.comments[this.commentCursor++];
      if (c.v.trim()) out.push({ k: 'comment', text: c.v, line: c.line, endLine: c.line });
    }
    return out;
  }

  private parseStatements(until: () => boolean): Stmt[] {
    const out: Stmt[] = [];
    while (this.peek().t !== 'eof' && !until()) {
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

  /** Skips one statement's worth of tokens and returns it verbatim as a `raw` node. */
  private recover(reason: string): Stmt {
    const first = this.peek();
    let last = first;
    let depth = 0;
    let consumed = 0;
    for (;;) {
      const tok = this.peek();
      if (tok.t === 'eof') break;
      if (tok.t === 'html' && consumed > 0) break;
      // a broken line without a terminator must not swallow the declaration that follows it
      if (tok.t === 'id' && consumed > 0 && depth === 0 && tok.line > last.line && RESYNC.has(tok.v)) break;
      if (tok.t === 'op') {
        if (tok.v === '(' || tok.v === '[' || tok.v === '{') depth++;
        else if (tok.v === ')' || tok.v === ']' || tok.v === '}') {
          if (depth === 0 && consumed > 0) break; // closes an enclosing block
          depth = Math.max(0, depth - 1);
          if (depth === 0 && tok.v === '}') {
            last = this.next();
            consumed++;
            if (this.isOp(';')) last = this.next();
            break;
          }
        } else if (tok.v === ';' && depth === 0) {
          last = this.next();
          consumed++;
          break;
        }
      }
      last = this.next();
      consumed++;
    }
    // Comments inside the skipped span belong to the raw text.
    while (this.commentCursor < this.comments.length && this.comments[this.commentCursor].start < last.end) {
      this.commentCursor++;
    }
    this.rawCount++;
    return { k: 'raw', text: this.src.slice(first.start, last.end), reason, line: first.line, endLine: last.line };
  }

  private parseBlock(): Stmt[] {
    this.expectOp('{');
    const body = this.parseStatements(() => this.isOp('}'));
    body.push(...this.flushComments(this.peek().start));
    this.expectOp('}');
    return body;
  }

  private parseBody(): Stmt[] {
    if (this.isOp('{')) return this.parseBlock();
    return this.parseStatement();
  }

  /** PHP alternative syntax: `if (...): ... endif;` */
  private parseAltBody(...terminators: string[]): Stmt[] {
    const body = this.parseStatements(() => terminators.some((t) => this.isId(t)));
    body.push(...this.flushComments(this.peek().start));
    return body;
  }

  private endStatement(): void {
    if (this.eatOp(';')) return;
    const tok = this.peek();
    if (tok.t === 'eof' || tok.t === 'html' || this.isOp('}')) return;
    if (this.dialect === 'js' && tok.line > this.lastLine()) return; // automatic semicolon insertion
    this.fail('expected ";"');
  }

  private parenExpr(): Expr {
    this.expectOp('(');
    const e = this.parseExpr();
    this.expectOp(')');
    return e;
  }

  // ---- statements ------------------------------------------------------------------------------

  private parseStatement(): Stmt[] {
    const tok = this.peek();
    const line = tok.line;
    const d = this.dialect;

    if (tok.t === 'html') {
      this.next();
      const lines = tok.v.split('\n').length - 1;
      return [{ k: 'html', text: tok.v, line, endLine: line + lines }];
    }
    if (this.eatOp(';')) return [];
    if (this.isOp('{')) return this.parseBlock();

    if (tok.t === 'op' && (tok.v === '++' || tok.v === '--')) {
      this.next();
      const target = this.parseTernary();
      this.endStatement();
      return [this.step(target, tok.v, line)];
    }

    if (tok.t === 'id') {
      const word = d === 'php' ? tok.v.toLowerCase() : tok.v;
      switch (word) {
        case 'async':
          if (this.isId('function', 1)) {
            this.next();
            return this.parseStatement();
          }
          break;
        case 'function':
          if (this.peek(1).t === 'id') return [this.parseFunction()];
          break;
        case 'if':
          return [this.parseIf()];
        case 'for':
          return [this.parseFor()];
        case 'foreach':
          if (d === 'php') return [this.parseForeach()];
          break;
        case 'while':
          return [this.parseWhile()];
        case 'switch':
          return [this.parseSwitch()];
        case 'return': {
          this.next();
          const hasValue = !(this.isOp(';') || this.isOp('}') || this.peek().t === 'eof' || this.peek().t === 'html');
          const value = hasValue && !(d === 'js' && this.peek().line > line) ? this.parseExpr() : undefined;
          this.endStatement();
          return [{ k: 'return', value, line, endLine: this.lastLine() }];
        }
        case 'break':
        case 'continue':
          this.next();
          this.endStatement();
          return [{ k: word as 'break' | 'continue', line, endLine: line }];
        case 'echo':
        case 'print':
          if (d === 'php') {
            this.next();
            const values = [this.parseExpr()];
            while (this.eatOp(',')) values.push(this.parseExpr());
            this.endStatement();
            return [{ k: 'echo', values, via: 'echo', line, endLine: this.lastLine() }];
          }
          break;
        case 'global':
          if (d === 'php') {
            this.next();
            const names = [this.expectIdent()];
            while (this.eatOp(',')) names.push(this.expectIdent());
            this.endStatement();
            return [{ k: 'global', names, line, endLine: line }];
          }
          break;
        case 'include':
        case 'include_once':
        case 'require':
        case 'require_once':
          if (d === 'php') return [this.parseInclude()];
          break;
        case 'var':
        case 'let':
        case 'const':
          if (d === 'js') {
            const decls = this.parseVarDecl();
            this.endStatement();
            return decls;
          }
          break;
        case 'try':
          return [this.parseTry()];
        case 'throw': {
          this.next();
          const value = this.parseExpr();
          this.endStatement();
          return [{ k: 'throw', value, line, endLine: this.lastLine() }];
        }
        case 'import':
          if (d === 'js' && !this.isOp('(', 1)) return [this.parseImport()];
          break;
        case 'export':
          if (d === 'js') {
            this.next();
            this.eatId('default');
            return this.parseStatement();
          }
          break;
        case 'do':
        case 'class':
        case 'abstract':
        case 'namespace':
          this.fail(`"${word}" blocks are not supported`);
          break;
        case 'interface':
        case 'type':
        case 'enum':
        case 'declare':
          if (d === 'js' && this.peek(1).t === 'id') this.fail('type declarations carry no behaviour');
          break;
        default:
          break;
      }
    }
    const stmt = this.parseSimple();
    this.endStatement();
    return [stmt];
  }

  private step(target: Expr, op: string, line: number): Stmt {
    return {
      k: 'assign',
      target,
      op: op === '++' ? '+=' : '-=',
      value: { k: 'num', value: 1, isInt: true, line },
      line,
      endLine: line,
    };
  }

  /** Assignment, increment or bare expression — without the terminating `;`. */
  private parseSimple(): Stmt {
    const line = this.peek().line;
    const target = this.parseTernary();
    const tok = this.peek();
    if (tok.t === 'op' && ASSIGN_OPS.includes(tok.v)) {
      this.next();
      const value = this.parseExpr();
      const endLine = this.lastLine();
      if (target.k === 'index' && target.key.k === 'null' && tok.v === '=') {
        // PHP `$list[] = value`
        return { k: 'expr', expr: { k: 'builtin', name: 'push', args: [target.obj, value], line }, line, endLine };
      }
      return { k: 'assign', target, op: tok.v as AssignOp, value, line, endLine };
    }
    if (tok.t === 'op' && (tok.v === '++' || tok.v === '--')) {
      this.next();
      return this.step(target, tok.v, line);
    }
    return { k: 'expr', expr: target, line, endLine: this.lastLine() };
  }

  private parseVarDecl(): Stmt[] {
    const kw = this.next();
    const decl = kw.v as 'var' | 'let' | 'const';
    const out: Stmt[] = [];
    for (;;) {
      const nameTok = this.peek();
      if (nameTok.t !== 'id') this.fail('destructuring declarations are not supported');
      this.next();
      if (this.isOp(':')) {
        this.next();
        this.skipType();
      }
      const target: Expr = { k: 'var', name: nameTok.v, line: nameTok.line };
      const value: Expr = this.eatOp('=') ? this.parseExpr() : { k: 'null', line: nameTok.line };
      out.push({ k: 'assign', target, op: '=', value, decl, line: nameTok.line, endLine: this.lastLine() });
      if (!this.eatOp(',')) break;
    }
    return out;
  }

  private parseFunction(): Stmt {
    const line = this.next().line; // function
    const name = this.next().v;
    const params = this.parseParams();
    if (this.dialect === 'js' && this.isOp(':')) {
      this.next();
      this.skipType();
    }
    const body = this.parseBlock();
    return { k: 'func', name, params, body, line, endLine: this.lastLine() };
  }

  private parseIf(): Stmt {
    const line = this.next().line;
    const branches: IfBranch[] = [];
    let orelse: Stmt[] | undefined;
    const cond = this.parenExpr();

    if (this.dialect === 'php' && this.eatOp(':')) {
      branches.push({ cond, body: this.parseAltBody('elseif', 'else', 'endif'), line });
      for (;;) {
        if (this.isId('elseif')) {
          const l = this.next().line;
          const c = this.parenExpr();
          this.expectOp(':');
          branches.push({ cond: c, body: this.parseAltBody('elseif', 'else', 'endif'), line: l });
        } else if (this.isId('else')) {
          this.next();
          this.expectOp(':');
          orelse = this.parseAltBody('endif');
        } else break;
      }
      if (!this.eatId('endif')) this.fail('expected "endif"');
      this.endStatement();
      return { k: 'if', branches, orelse, line, endLine: this.lastLine() };
    }

    branches.push({ cond, body: this.parseBody(), line });
    while (this.isId('else') || this.isId('elseif')) {
      const l = this.peek().line;
      if (this.eatId('elseif')) {
        branches.push({ cond: this.parenExpr(), body: this.parseBody(), line: l });
        continue;
      }
      this.next();
      if (this.eatId('if')) {
        branches.push({ cond: this.parenExpr(), body: this.parseBody(), line: l });
        continue;
      }
      orelse = this.parseBody();
      break;
    }
    return { k: 'if', branches, orelse, line, endLine: this.lastLine() };
  }

  private parseFor(): Stmt {
    const line = this.next().line;
    this.expectOp('(');

    if (this.dialect === 'js') {
      const save = this.pos;
      if (this.isId('var') || this.isId('let') || this.isId('const')) this.next();
      if (this.peek().t === 'id' && (this.isId('in', 1) || this.isId('of', 1))) {
        const name = this.next().v;
        const kind = this.next().v;
        let iter = this.parseExpr();
        this.expectOp(')');
        if (kind === 'in') iter = { k: 'builtin', name: 'keys', args: [iter], line };
        return { k: 'foreach', value: name, iter, body: this.parseBody(), line, endLine: this.lastLine() };
      }
      this.pos = save;
    }

    const init: Stmt[] = [];
    if (!this.isOp(';')) {
      if (this.dialect === 'js' && (this.isId('var') || this.isId('let') || this.isId('const'))) {
        init.push(...this.parseVarDecl());
      } else {
        init.push(this.parseSimple());
        while (this.eatOp(',')) init.push(this.parseSimple());
      }
    }
    this.expectOp(';');
    const cond = this.isOp(';') ? undefined : this.parseExpr();
    this.expectOp(';');
    const update: Stmt[] = [];
    while (!this.isOp(')')) {
      if (this.isOp('++') || this.isOp('--')) {
        const op = this.next().v;
        update.push(this.step(this.parseTernary(), op, line));
      } else {
        update.push(this.parseSimple());
      }
      if (!this.eatOp(',')) break;
    }
    this.expectOp(')');
    let body: Stmt[];
    if (this.dialect === 'php' && this.eatOp(':')) {
      body = this.parseAltBody('endfor');
      this.next();
      this.endStatement();
    } else {
      body = this.parseBody();
    }
    return { k: 'for', init, cond, update, body, line, endLine: this.lastLine() };
  }

  private parseForeach(): Stmt {
    const line = this.next().line;
    this.expectOp('(');
    const iter = this.parseTernary();
    if (!this.eatId('as')) this.fail('expected "as"');
    this.eatOp('&');
    let value = this.expectIdent();
    let key: string | undefined;
    if (this.eatOp('=>')) {
      key = value;
      this.eatOp('&');
      value = this.expectIdent();
    }
    this.expectOp(')');
    let body: Stmt[];
    if (this.eatOp(':')) {
      body = this.parseAltBody('endforeach');
      this.next();
      this.endStatement();
    } else {
      body = this.parseBody();
    }
    return { k: 'foreach', key, value, iter, body, line, endLine: this.lastLine() };
  }

  private parseWhile(): Stmt {
    const line = this.next().line;
    const cond = this.parenExpr();
    let body: Stmt[];
    if (this.dialect === 'php' && this.eatOp(':')) {
      body = this.parseAltBody('endwhile');
      this.next();
      this.endStatement();
    } else {
      body = this.parseBody();
    }
    return { k: 'while', cond, body, line, endLine: this.lastLine() };
  }

  /** `switch` without fall-through is rewritten as an if / else-if chain. */
  private parseSwitch(): Stmt {
    const line = this.next().line;
    const subject = this.parenExpr();
    this.expectOp('{');
    const branches: IfBranch[] = [];
    let orelse: Stmt[] | undefined;
    const eq = this.dialect === 'js' ? '===' : '==';

    while (!this.isOp('}')) {
      const caseLine = this.peek().line;
      const labels: Expr[] = [];
      let isDefault = false;
      while (this.isId('case') || this.isId('default')) {
        if (this.eatId('default')) isDefault = true;
        else {
          this.next();
          labels.push(this.parseTernary());
        }
        if (!this.eatOp(':')) this.expectOp(';');
      }
      if (labels.length === 0 && !isDefault) this.fail('expected "case"');
      const body = this.parseStatements(() => this.isId('case') || this.isId('default') || this.isOp('}'));
      body.push(...this.flushComments(this.peek().start));
      const real = body.filter((s) => s.k !== 'comment');
      const tail = real[real.length - 1];
      const isLast = this.isOp('}');
      if (tail?.k === 'break') body.splice(body.lastIndexOf(tail), 1);
      else if (!isLast && !(tail && (tail.k === 'return' || tail.k === 'throw' || tail.k === 'continue'))) {
        this.fail('switch fall-through is not supported');
      }
      if (hasLooseBreak(body)) this.fail('conditional break inside switch is not supported');

      if (isDefault) {
        orelse = body;
        continue;
      }
      const cond = labels
        .map<Expr>((label) => ({ k: 'binary', op: eq, left: subject, right: label, line: caseLine }))
        .reduce((a, b) => ({ k: 'binary', op: 'or', left: a, right: b, line: caseLine }));
      branches.push({ cond, body, line: caseLine });
    }
    this.expectOp('}');
    if (branches.length === 0) this.fail('empty switch');
    return { k: 'if', branches, orelse, line, endLine: this.lastLine() };
  }

  private parseInclude(): Stmt {
    const line = this.next().line;
    const expr = this.parseExpr();
    this.endStatement();
    let node: Expr = expr;
    while (node.k === 'binary' && node.op === 'concat') node = node.right;
    if (node.k !== 'str') this.fail('dynamic include path');
    const path = (node as Extract<Expr, { k: 'str' }>).value.replace(/^\.?\//, '');
    return { k: 'include', path, line, endLine: this.lastLine() };
  }

  private parseTry(): Stmt {
    const line = this.next().line;
    const body = this.parseBlock();
    const handlers: CatchClause[] = [];
    let finalizer: Stmt[] | undefined;
    while (this.isId('catch')) {
      const l = this.next().line;
      let type: string | undefined;
      let name: string | undefined;
      if (this.eatOp('(')) {
        const first = this.next();
        if (this.peek().t === 'var' || this.peek().t === 'id') {
          type = first.v;
          name = this.next().v;
        } else {
          name = first.v;
        }
        if (this.isOp(':')) {
          this.next();
          this.skipType();
        }
        this.expectOp(')');
      }
      handlers.push({ type, name, body: this.parseBlock(), line: l });
    }
    if (this.eatId('finally')) finalizer = this.parseBlock();
    if (handlers.length === 0 && !finalizer) this.fail('expected "catch" or "finally"');
    return { k: 'try', body, handlers, finalizer, line, endLine: this.lastLine() };
  }

  private parseImport(): Stmt {
    const line = this.next().line;
    const names: string[] = [];
    let source = '';
    while (this.peek().t !== 'eof' && !this.isOp(';')) {
      const tok = this.next();
      if (tok.t === 'str') {
        source = tok.v;
        break;
      }
      if (tok.t === 'id' && !['from', 'as', 'type'].includes(tok.v)) names.push(tok.v);
    }
    if (!source) this.fail('unsupported import');
    this.eatOp(';');
    return { k: 'import', module: source, names, line, endLine: this.lastLine() };
  }
}
