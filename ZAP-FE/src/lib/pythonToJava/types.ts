export interface SourceLocation {
  line: number;
  column: number;
}

export type TranspileErrorKind =
  | "SyntaxError"
  | "IndentationError"
  | "UnsupportedSyntaxError"
  | "TranspileError";

export interface TranspileErrorInfo {
  kind: TranspileErrorKind;
  message: string;
  line: number;
  column: number;
  sourceLine?: string;
}

export type TranspileResult =
  | {
      ok: true;
      javaCode: string;
      warnings: string[];
      astNodeCount: number;
      durationMs: number;
    }
  | {
      ok: false;
      error: TranspileErrorInfo;
      durationMs: number;
    };

export class TranspileError extends Error {
  readonly kind: TranspileErrorKind;
  readonly line: number;
  readonly column: number;

  constructor(
    kind: TranspileErrorKind,
    message: string,
    line: number,
    column: number
  ) {
    super(message);
    this.name = kind;
    this.kind = kind;
    this.line = line;
    this.column = column;
  }
}

export type TokenType =
  | "NUMBER"
  | "STRING"
  | "FSTRING"
  | "IDENT"
  | "KEYWORD"
  | "OP"
  | "NEWLINE"
  | "INDENT"
  | "DEDENT"
  | "EOF";

export interface Token {
  type: TokenType;
  value: string;
  line: number;
  column: number;
  isFloat?: boolean;
}

// ---------------------------------------------------------------------------
// AST Nodes
// ---------------------------------------------------------------------------

export interface ProgramNode {
  kind: "Program";
  body: StatementNode[];
}

export type StatementNode =
  | AssignStmt
  | AnnAssignStmt
  | AugAssignStmt
  | ExprStmt
  | ReturnStmt
  | IfStmt
  | WhileStmt
  | ForStmt
  | FunctionDefStmt
  | ClassDefStmt
  | BreakStmt
  | ContinueStmt
  | PassStmt
  | TryStmt
  | RaiseStmt
  | AssertStmt
  | ImportStmt
  | ImportFromStmt;

export interface AssignStmt {
  kind: "Assign";
  targets: ExpressionNode[];
  value: ExpressionNode;
  loc: SourceLocation;
}

export interface AnnAssignStmt {
  kind: "AnnAssign";
  target: ExpressionNode;
  annotation: TypeAnnotationNode;
  value?: ExpressionNode;
  loc: SourceLocation;
}

export interface AugAssignStmt {
  kind: "AugAssign";
  target: ExpressionNode;
  op: string;
  value: ExpressionNode;
  loc: SourceLocation;
}

export interface ExprStmt {
  kind: "ExprStmt";
  expr: ExpressionNode;
  loc: SourceLocation;
}

export interface ReturnStmt {
  kind: "Return";
  value?: ExpressionNode;
  loc: SourceLocation;
}

export interface ElifBranch {
  test: ExpressionNode;
  body: StatementNode[];
  loc: SourceLocation;
}

export interface IfStmt {
  kind: "If";
  test: ExpressionNode;
  body: StatementNode[];
  elifs: ElifBranch[];
  orelse: StatementNode[];
  loc: SourceLocation;
}

export interface WhileStmt {
  kind: "While";
  test: ExpressionNode;
  body: StatementNode[];
  loc: SourceLocation;
}

export interface ForStmt {
  kind: "For";
  targets: string[];
  iter: ExpressionNode;
  body: StatementNode[];
  loc: SourceLocation;
}

export interface ParamNode {
  name: string;
  annotation?: TypeAnnotationNode;
  defaultValue?: ExpressionNode;
  loc: SourceLocation;
}

export interface FunctionDefStmt {
  kind: "FunctionDef";
  name: string;
  params: ParamNode[];
  returnAnnotation?: TypeAnnotationNode;
  body: StatementNode[];
  decorators: string[];
  loc: SourceLocation;
}

export interface ClassDefStmt {
  kind: "ClassDef";
  name: string;
  bases: string[];
  body: StatementNode[];
  loc: SourceLocation;
}

export interface BreakStmt {
  kind: "Break";
  loc: SourceLocation;
}

export interface ContinueStmt {
  kind: "Continue";
  loc: SourceLocation;
}

export interface PassStmt {
  kind: "Pass";
  loc: SourceLocation;
}

export interface ExceptClause {
  typeName?: string;
  varName?: string;
  body: StatementNode[];
  loc: SourceLocation;
}

export interface TryStmt {
  kind: "Try";
  body: StatementNode[];
  handlers: ExceptClause[];
  orelse: StatementNode[];
  finalbody: StatementNode[];
  loc: SourceLocation;
}

export interface RaiseStmt {
  kind: "Raise";
  expr?: ExpressionNode;
  loc: SourceLocation;
}

export interface AssertStmt {
  kind: "Assert";
  test: ExpressionNode;
  message?: ExpressionNode;
  loc: SourceLocation;
}

export interface ImportStmt {
  kind: "Import";
  names: string[];
  loc: SourceLocation;
}

export interface ImportFromStmt {
  kind: "ImportFrom";
  module: string;
  names: string[];
  loc: SourceLocation;
}

// ---------------------------------------------------------------------------
// Type Annotations
// ---------------------------------------------------------------------------

export interface TypeAnnotationNode {
  name: string;
  args: TypeAnnotationNode[];
}

// ---------------------------------------------------------------------------
// Expressions
// ---------------------------------------------------------------------------

export type ExpressionNode =
  | LiteralExpr
  | FStringExpr
  | IdentifierExpr
  | BinaryOpExpr
  | UnaryOpExpr
  | BoolOpExpr
  | CompareExpr
  | TernaryExpr
  | CallExpr
  | AttributeExpr
  | SubscriptExpr
  | ListExpr
  | TupleExpr
  | DictExpr
  | SetExpr
  | ListCompExpr;

export interface LiteralExpr {
  kind: "Literal";
  valueType: "int" | "float" | "str" | "bool" | "none";
  value: string | number | boolean | null;
  loc: SourceLocation;
}

export type FStringPart =
  | { kind: "text"; value: string }
  | { kind: "expr"; raw: string };

export interface FStringExpr {
  kind: "FString";
  parts: FStringPart[];
  loc: SourceLocation;
}

export interface IdentifierExpr {
  kind: "Identifier";
  name: string;
  loc: SourceLocation;
}

export interface BinaryOpExpr {
  kind: "BinaryOp";
  left: ExpressionNode;
  op: string;
  right: ExpressionNode;
  loc: SourceLocation;
}

export interface UnaryOpExpr {
  kind: "UnaryOp";
  op: string;
  operand: ExpressionNode;
  loc: SourceLocation;
}

export interface BoolOpExpr {
  kind: "BoolOp";
  op: "and" | "or";
  values: ExpressionNode[];
  loc: SourceLocation;
}

export interface CompareExpr {
  kind: "Compare";
  left: ExpressionNode;
  ops: string[];
  comparators: ExpressionNode[];
  loc: SourceLocation;
}

export interface TernaryExpr {
  kind: "Ternary";
  body: ExpressionNode;
  test: ExpressionNode;
  orelse: ExpressionNode;
  loc: SourceLocation;
}

export interface CallExpr {
  kind: "Call";
  callee: ExpressionNode;
  args: ExpressionNode[];
  kwargs: Array<{ name: string; value: ExpressionNode }>;
  loc: SourceLocation;
}

export interface AttributeExpr {
  kind: "Attribute";
  object: ExpressionNode;
  attr: string;
  loc: SourceLocation;
}

export interface SliceNode {
  kind: "Slice";
  lower?: ExpressionNode;
  upper?: ExpressionNode;
  step?: ExpressionNode;
}

export interface SubscriptExpr {
  kind: "Subscript";
  object: ExpressionNode;
  index: ExpressionNode | SliceNode;
  loc: SourceLocation;
}

export interface ListExpr {
  kind: "List";
  elements: ExpressionNode[];
  loc: SourceLocation;
}

export interface TupleExpr {
  kind: "Tuple";
  elements: ExpressionNode[];
  loc: SourceLocation;
}

export interface DictExpr {
  kind: "Dict";
  entries: Array<{ key: ExpressionNode; value: ExpressionNode }>;
  loc: SourceLocation;
}

export interface SetExpr {
  kind: "Set";
  elements: ExpressionNode[];
  loc: SourceLocation;
}

export interface ListCompExpr {
  kind: "ListComp";
  elt: ExpressionNode;
  target: string;
  iter: ExpressionNode;
  ifs: ExpressionNode[];
  loc: SourceLocation;
}

// ---------------------------------------------------------------------------
// Java Type System
// ---------------------------------------------------------------------------

export type JavaType =
  | { kind: "primitive"; name: "int" | "double" | "boolean" | "char" }
  | { kind: "void" }
  | { kind: "string" }
  | { kind: "list"; elementType: JavaType }
  | { kind: "map"; keyType: JavaType; valueType: JavaType }
  | { kind: "set"; elementType: JavaType }
  | { kind: "class"; name: string }
  | { kind: "object" }
  | { kind: "unknown" };
