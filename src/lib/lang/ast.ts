/**
 * Shared intermediate representation (IR) for the three legacy dialects.
 * Every node carries the 1-based source line it started on.
 */

export type SourceLang = 'php' | 'javascript' | 'typescript' | 'python';
export type Dialect = 'php' | 'js' | 'py';

export function dialectOf(lang: SourceLang): Dialect {
  if (lang === 'php') return 'php';
  if (lang === 'python') return 'py';
  return 'js';
}

export type BinaryOp =
  | '+' | '-' | '*' | '/' | '%' | '**'
  | 'concat'
  | '==' | '!=' | '===' | '!=='
  | '<' | '<=' | '>' | '>='
  | 'and' | 'or' | '??'
  | 'in' | 'notin'
  | '&' | '|' | '^' | '<<' | '>>'
  | 'instanceof';

export type UnaryOp = '!' | '-' | '+' | 'typeof' | '~';

/** Canonical library vocabulary shared by analysis, emission and execution. */
export type BuiltinName =
  | 'len' | 'round' | 'jsround' | 'floor' | 'ceil' | 'abs' | 'min' | 'max' | 'pow' | 'sqrt'
  | 'toInt' | 'toFloat' | 'toStr' | 'fixed' | 'numfmt'
  | 'upper' | 'lower' | 'trim'
  | 'push' | 'has' | 'isset' | 'empty' | 'sum' | 'inArray' | 'join' | 'keys' | 'values' | 'range'
  | 'eval' | 'safeNum' | 'intdiv' | 'escapeHtml' | 'isNumeric' | 'strRepeat' | 'padLeft' | 'padRight'
  /** Migrated: truthiness test that keeps the source language's rules. */
  | 'truthy';

export interface Param {
  name: string;
  default?: Expr;
}

interface Base {
  line: number;
}

export type Expr =
  | (Base & { k: 'num'; value: number; isInt: boolean })
  | (Base & { k: 'str'; value: string })
  | (Base & { k: 'tpl'; parts: Array<string | Expr> })
  | (Base & { k: 'bool'; value: boolean })
  | (Base & { k: 'null' })
  | (Base & { k: 'var'; name: string })
  | (Base & { k: 'member'; obj: Expr; prop: string })
  | (Base & { k: 'index'; obj: Expr; key: Expr })
  | (Base & { k: 'call'; callee: Expr; args: Expr[] })
  | (Base & { k: 'builtin'; name: BuiltinName; args: Expr[] })
  | (Base & { k: 'new'; callee: Expr; args: Expr[] })
  | (Base & { k: 'unary'; op: UnaryOp; arg: Expr })
  | (Base & { k: 'binary'; op: BinaryOp; left: Expr; right: Expr })
  | (Base & { k: 'ternary'; cond: Expr; then: Expr; otherwise: Expr })
  | (Base & { k: 'array'; items: Expr[] })
  | (Base & { k: 'dict'; entries: Array<{ key: Expr; value: Expr }> })
  | (Base & { k: 'func'; params: Param[]; body: Stmt[] })
  | (Base & { k: 'kwarg'; name: string; value: Expr })
  | (Base & { k: 'assignx'; target: Expr; value: Expr })
  /** Migrated: parameterised SQL. `sql.length === params.length + 1`. */
  | (Base & { k: 'query'; sql: string[]; params: Expr[]; mode: 'read' | 'write' })
  /** Migrated: value read from the environment instead of a hardcoded literal. */
  | (Base & { k: 'env'; name: string })
  /** Migrated: validated request field. */
  | (Base & { k: 'input'; field: string; source: string })
  | (Base & { k: 'rawx'; text: string });

export type AssignOp = '=' | '+=' | '-=' | '*=' | '/=' | '%=' | '.=';

export interface IfBranch {
  cond: Expr;
  body: Stmt[];
  line: number;
}

export interface CatchClause {
  type?: string;
  name?: string;
  body: Stmt[];
  line: number;
}

interface StmtBase extends Base {
  endLine: number;
}

export type Stmt =
  | (StmtBase & { k: 'assign'; target: Expr; op: AssignOp; value: Expr; decl?: 'var' | 'let' | 'const' })
  | (StmtBase & { k: 'if'; branches: IfBranch[]; orelse?: Stmt[] })
  | (StmtBase & { k: 'foreach'; key?: string; value: string; iter: Expr; body: Stmt[] })
  | (StmtBase & { k: 'for'; init: Stmt[]; cond?: Expr; update: Stmt[]; body: Stmt[] })
  | (StmtBase & { k: 'while'; cond: Expr; body: Stmt[] })
  | (StmtBase & { k: 'return'; value?: Expr })
  | (StmtBase & { k: 'expr'; expr: Expr })
  | (StmtBase & { k: 'echo'; values: Expr[]; via: 'echo' | 'print' | 'log' })
  | (StmtBase & { k: 'html'; text: string })
  | (StmtBase & { k: 'func'; name: string; params: Param[]; body: Stmt[] })
  | (StmtBase & { k: 'global'; names: string[] })
  | (StmtBase & { k: 'include'; path: string })
  | (StmtBase & { k: 'import'; module: string; names: string[] })
  | (StmtBase & { k: 'break' })
  | (StmtBase & { k: 'continue' })
  | (StmtBase & { k: 'throw'; value: Expr })
  | (StmtBase & { k: 'try'; body: Stmt[]; handlers: CatchClause[]; finalizer?: Stmt[] })
  | (StmtBase & { k: 'with'; expr: Expr; name?: string; body: Stmt[] })
  | (StmtBase & { k: 'comment'; text: string })
  | (StmtBase & { k: 'raw'; text: string; reason: string });

export type StmtOf<K extends Stmt['k']> = Extract<Stmt, { k: K }>;
export type ExprOf<K extends Expr['k']> = Extract<Expr, { k: K }>;

export interface ParsedFile {
  path: string;
  language: SourceLang;
  dialect: Dialect;
  body: Stmt[];
  /** Number of statements the parser could not understand. */
  rawCount: number;
  lineCount: number;
}

export const num = (value: number, line = 0, isInt = Number.isInteger(value)): ExprOf<'num'> => ({
  k: 'num',
  value,
  isInt,
  line,
});
export const str = (value: string, line = 0): ExprOf<'str'> => ({ k: 'str', value, line });
export const ident = (name: string, line = 0): ExprOf<'var'> => ({ k: 'var', name, line });
export const builtin = (name: BuiltinName, args: Expr[], line = 0): ExprOf<'builtin'> => ({
  k: 'builtin',
  name,
  args,
  line,
});
