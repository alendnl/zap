import {
  TranspileError,
  type ClassDefStmt,
  type ExceptClause,
  type ExpressionNode,
  type FStringPart,
  type ForStmt,
  type FunctionDefStmt,
  type IfStmt,
  type ParamNode,
  type ProgramNode,
  type SliceNode,
  type SourceLocation,
  type StatementNode,
  type Token,
  type TryStmt,
  type TypeAnnotationNode,
  type WhileStmt,
} from "./types.ts";

const AUG_ASSIGN_OPS = new Set([
  "+=",
  "-=",
  "*=",
  "/=",
  "//=",
  "%=",
  "**=",
  "&=",
  "|=",
  "^=",
  "<<=",
  ">>=",
]);

const COMPARISON_OPS = new Set(["==", "!=", "<", "<=", ">", ">="]);

export class PythonParser {
  private readonly tokens: Token[];
  private pos = 0;
  nodeCount = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private peek(offset = 0): Token {
    const idx = this.pos + offset;
    return idx < this.tokens.length
      ? this.tokens[idx]
      : this.tokens[this.tokens.length - 1];
  }

  private advance(): Token {
    const tok = this.peek();
    if (tok.type !== "EOF") this.pos++;
    return tok;
  }

  private check(type: Token["type"], value?: string): boolean {
    const tok = this.peek();
    if (tok.type !== type) return false;
    return value === undefined || tok.value === value;
  }

  private match(type: Token["type"], value?: string): boolean {
    if (this.check(type, value)) {
      this.advance();
      return true;
    }
    return false;
  }

  private expect(type: Token["type"], value?: string, msg?: string): Token {
    const tok = this.peek();
    if (tok.type === type && (value === undefined || tok.value === value)) {
      return this.advance();
    }
    const expected = value ? `'${value}'` : type;
    throw new TranspileError(
      "SyntaxError",
      msg ?? `Expected ${expected}, got '${tok.value || tok.type}'`,
      tok.line,
      tok.column
    );
  }

  private skipNewlines(): void {
    while (this.match("NEWLINE")) {
      // skip
    }
  }

  private locOf(tok: Token): SourceLocation {
    return { line: tok.line, column: tok.column };
  }

  private count<T>(node: T): T {
    this.nodeCount++;
    return node;
  }

  parseProgram(): ProgramNode {
    const body: StatementNode[] = [];
    this.skipNewlines();
    while (!this.check("EOF")) {
      body.push(this.parseStatement());
      this.skipNewlines();
    }
    return this.count({ kind: "Program", body });
  }

  private parseBlock(): StatementNode[] {
    this.expect("OP", ":", "Expected ':' before indented block");
    if (!this.check("NEWLINE")) {
      // Single-line suite e.g. `if x > 0: return x`
      const stmt = this.parseSimpleStatement();
      this.match("NEWLINE");
      return [stmt];
    }
    this.skipNewlines();
    this.expect("INDENT", undefined, "Expected an indented block");
    const stmts: StatementNode[] = [];
    while (!this.check("DEDENT") && !this.check("EOF")) {
      this.skipNewlines();
      if (this.check("DEDENT") || this.check("EOF")) break;
      stmts.push(this.parseStatement());
      this.skipNewlines();
    }
    this.expect("DEDENT", undefined, "Expected dedent at end of block");
    return stmts;
  }

  private parseStatement(): StatementNode {
    const tok = this.peek();

    if (tok.type === "OP" && tok.value === "@") {
      return this.parseDecorated();
    }

    if (tok.type === "KEYWORD") {
      switch (tok.value) {
        case "def":
          return this.parseFunctionDef([]);
        case "class":
          return this.parseClassDef();
        case "if":
          return this.parseIf();
        case "while":
          return this.parseWhile();
        case "for":
          return this.parseFor();
        case "try":
          return this.parseTry();
        case "async":
          throw new TranspileError(
            "UnsupportedSyntaxError",
            "'async' / 'await' coroutines are not supported in Java transpilation.",
            tok.line,
            tok.column
          );
        case "with":
          throw new TranspileError(
            "UnsupportedSyntaxError",
            "'with' context managers are not supported in Java transpilation.",
            tok.line,
            tok.column
          );
      }
    }

    if (tok.type === "IDENT" && tok.value === "match") {
      // Check if it looks like `match expr:`
      let lookahead = 1;
      while (
        this.peek(lookahead).type !== "NEWLINE" &&
        this.peek(lookahead).type !== "EOF"
      ) {
        if (this.peek(lookahead).type === "OP" && this.peek(lookahead).value === ":") {
          throw new TranspileError(
            "UnsupportedSyntaxError",
            "Structural pattern matching ('match' / 'case') is not supported; use 'if'/'elif'/'else'.",
            tok.line,
            tok.column
          );
        }
        lookahead++;
      }
    }

    const stmt = this.parseSimpleStatement();
    if (!this.check("EOF") && !this.check("DEDENT")) {
      this.expect("NEWLINE", undefined, "Expected newline after statement");
    }
    return stmt;
  }

  private parseDecorated(): StatementNode {
    const decorators: string[] = [];
    while (this.check("OP", "@")) {
      const atTok = this.advance();
      const nameTok = this.expect("IDENT", undefined, "Expected decorator name");
      let fullName = nameTok.value;
      while (this.match("OP", ".")) {
        fullName += "." + this.expect("IDENT").value;
      }
      if (fullName !== "staticmethod" && fullName !== "classmethod") {
        throw new TranspileError(
          "UnsupportedSyntaxError",
          `Decorator '@${fullName}' is not supported in Java transpilation.`,
          atTok.line,
          atTok.column
        );
      }
      decorators.push(fullName);
      this.skipNewlines();
    }
    if (!this.check("KEYWORD", "def")) {
      const tok = this.peek();
      throw new TranspileError(
        "UnsupportedSyntaxError",
        "Decorators are only supported on 'def' methods.",
        tok.line,
        tok.column
      );
    }
    return this.parseFunctionDef(decorators);
  }

  private parseSimpleStatement(): StatementNode {
    const tok = this.peek();

    if (tok.type === "KEYWORD") {
      switch (tok.value) {
        case "return": {
          this.advance();
          if (this.check("NEWLINE") || this.check("EOF") || this.check("DEDENT")) {
            return this.count({ kind: "Return", loc: this.locOf(tok) });
          }
          const value = this.parseExpressionOrTuple();
          return this.count({ kind: "Return", value, loc: this.locOf(tok) });
        }
        case "break":
          this.advance();
          return this.count({ kind: "Break", loc: this.locOf(tok) });
        case "continue":
          this.advance();
          return this.count({ kind: "Continue", loc: this.locOf(tok) });
        case "pass":
          this.advance();
          return this.count({ kind: "Pass", loc: this.locOf(tok) });
        case "raise": {
          this.advance();
          if (this.check("NEWLINE") || this.check("EOF") || this.check("DEDENT")) {
            return this.count({ kind: "Raise", loc: this.locOf(tok) });
          }
          const expr = this.parseExpression();
          return this.count({ kind: "Raise", expr, loc: this.locOf(tok) });
        }
        case "assert": {
          this.advance();
          const test = this.parseExpression();
          let message: ExpressionNode | undefined;
          if (this.match("OP", ",")) {
            message = this.parseExpression();
          }
          return this.count({ kind: "Assert", test, message, loc: this.locOf(tok) });
        }
        case "import": {
          this.advance();
          const names: string[] = [];
          do {
            let mod = this.expect("IDENT", undefined, "Expected module name").value;
            while (this.match("OP", ".")) {
              mod += "." + this.expect("IDENT").value;
            }
            if (this.match("KEYWORD", "as")) {
              this.expect("IDENT");
            }
            names.push(mod);
          } while (this.match("OP", ","));
          return this.count({ kind: "Import", names, loc: this.locOf(tok) });
        }
        case "from": {
          this.advance();
          let mod = "";
          if (this.check("IDENT")) {
            mod = this.advance().value;
            while (this.match("OP", ".")) {
              mod += "." + this.expect("IDENT").value;
            }
          }
          this.expect("KEYWORD", "import");
          const names: string[] = [];
          if (this.match("OP", "*")) {
            names.push("*");
          } else {
            do {
              const item = this.expect("IDENT").value;
              if (this.match("KEYWORD", "as")) {
                this.expect("IDENT");
              }
              names.push(item);
            } while (this.match("OP", ","));
          }
          return this.count({
            kind: "ImportFrom",
            module: mod,
            names,
            loc: this.locOf(tok),
          });
        }
        case "yield":
          throw new TranspileError(
            "UnsupportedSyntaxError",
            "'yield' generators are not supported in Java transpilation.",
            tok.line,
            tok.column
          );
        case "global":
        case "nonlocal":
          throw new TranspileError(
            "UnsupportedSyntaxError",
            `'${tok.value}' scope declarations are not supported in Java transpilation.`,
            tok.line,
            tok.column
          );
        case "del":
          throw new TranspileError(
            "UnsupportedSyntaxError",
            "'del' statements are not supported; use list.remove() or map.remove() instead.",
            tok.line,
            tok.column
          );
      }
    }

    // Expression, Assignment, Annotated Assignment, or Augmented Assignment
    const left = this.parseExpressionOrTuple();

    // Type-annotated assignment: `x: int = 5` or `x: int`
    if (this.match("OP", ":")) {
      const annotation = this.parseTypeAnnotation();
      let value: ExpressionNode | undefined;
      if (this.match("OP", "=")) {
        value = this.parseExpressionOrTuple();
      }
      return this.count({
        kind: "AnnAssign",
        target: left,
        annotation,
        value,
        loc: left.loc,
      });
    }

    // Augmented assignment: `x += 1`
    if (this.peek().type === "OP" && AUG_ASSIGN_OPS.has(this.peek().value)) {
      const opTok = this.advance();
      const value = this.parseExpressionOrTuple();
      return this.count({
        kind: "AugAssign",
        target: left,
        op: opTok.value,
        value,
        loc: left.loc,
      });
    }

    // Standard assignment (supports chained `a = b = 0`)
    if (this.match("OP", "=")) {
      const targets: ExpressionNode[] = [left];
      let value = this.parseExpressionOrTuple();
      while (this.match("OP", "=")) {
        targets.push(value);
        value = this.parseExpressionOrTuple();
      }
      return this.count({
        kind: "Assign",
        targets,
        value,
        loc: left.loc,
      });
    }

    return this.count({ kind: "ExprStmt", expr: left, loc: left.loc });
  }

  private parseTypeAnnotation(): TypeAnnotationNode {
    const tok = this.peek();
    let name: string;
    if (tok.type === "IDENT") {
      name = this.advance().value;
      while (this.match("OP", ".")) {
        name += "." + this.expect("IDENT").value;
      }
    } else if (tok.type === "KEYWORD" && tok.value === "None") {
      this.advance();
      name = "None";
    } else {
      throw new TranspileError(
        "SyntaxError",
        `Expected type annotation, got '${tok.value || tok.type}'`,
        tok.line,
        tok.column
      );
    }

    const args: TypeAnnotationNode[] = [];
    if (this.match("OP", "[")) {
      do {
        args.push(this.parseTypeAnnotation());
      } while (this.match("OP", ","));
      this.expect("OP", "]");
    }
    return { name, args };
  }

  private parseFunctionDef(decorators: string[]): FunctionDefStmt {
    const defTok = this.expect("KEYWORD", "def");
    const nameTok = this.expect("IDENT", undefined, "Expected function name");
    this.expect("OP", "(");

    const params: ParamNode[] = [];
    while (!this.check("OP", ")")) {
      const pTok = this.peek();
      if (pTok.type === "OP" && (pTok.value === "*" || pTok.value === "**")) {
        throw new TranspileError(
          "UnsupportedSyntaxError",
          "Variadic parameters (*args / **kwargs) are not supported in Java transpilation.",
          pTok.line,
          pTok.column
        );
      }
      const pName = this.expect("IDENT", undefined, "Expected parameter name");
      let annotation: TypeAnnotationNode | undefined;
      if (this.match("OP", ":")) {
        annotation = this.parseTypeAnnotation();
      }
      let defaultValue: ExpressionNode | undefined;
      if (this.match("OP", "=")) {
        defaultValue = this.parseExpression();
      }
      params.push({
        name: pName.value,
        annotation,
        defaultValue,
        loc: this.locOf(pName),
      });
      if (!this.match("OP", ",")) break;
    }

    this.expect("OP", ")");

    let returnAnnotation: TypeAnnotationNode | undefined;
    if (this.match("OP", "->")) {
      returnAnnotation = this.parseTypeAnnotation();
    }

    const body = this.parseBlock();
    return this.count({
      kind: "FunctionDef",
      name: nameTok.value,
      params,
      returnAnnotation,
      body,
      decorators,
      loc: this.locOf(defTok),
    });
  }

  private parseClassDef(): ClassDefStmt {
    const clsTok = this.expect("KEYWORD", "class");
    const nameTok = this.expect("IDENT", undefined, "Expected class name");
    const bases: string[] = [];
    if (this.match("OP", "(")) {
      while (!this.check("OP", ")")) {
        const baseTok = this.expect("IDENT", undefined, "Expected base class name");
        bases.push(baseTok.value);
        if (!this.match("OP", ",")) break;
      }
      this.expect("OP", ")");
    }
    if (bases.length > 1) {
      throw new TranspileError(
        "UnsupportedSyntaxError",
        "Multiple inheritance is not supported in Java; Java classes support single inheritance only.",
        clsTok.line,
        clsTok.column
      );
    }
    const body = this.parseBlock();
    return this.count({
      kind: "ClassDef",
      name: nameTok.value,
      bases,
      body,
      loc: this.locOf(clsTok),
    });
  }

  private parseIf(): IfStmt {
    const ifTok = this.expect("KEYWORD", "if");
    const test = this.parseExpression();
    const body = this.parseBlock();
    const elifs: IfStmt["elifs"] = [];
    let orelse: StatementNode[] = [];

    this.skipNewlines();
    while (this.check("KEYWORD", "elif")) {
      const elifTok = this.advance();
      const elifTest = this.parseExpression();
      const elifBody = this.parseBlock();
      elifs.push({ test: elifTest, body: elifBody, loc: this.locOf(elifTok) });
      this.skipNewlines();
    }

    if (this.match("KEYWORD", "else")) {
      orelse = this.parseBlock();
    }

    return this.count({
      kind: "If",
      test,
      body,
      elifs,
      orelse,
      loc: this.locOf(ifTok),
    });
  }

  private parseWhile(): WhileStmt {
    const wTok = this.expect("KEYWORD", "while");
    const test = this.parseExpression();
    const body = this.parseBlock();
    return this.count({
      kind: "While",
      test,
      body,
      loc: this.locOf(wTok),
    });
  }

  private parseFor(): ForStmt {
    const fTok = this.expect("KEYWORD", "for");
    const targets: string[] = [];
    const first = this.expect("IDENT", undefined, "Expected loop variable");
    targets.push(first.value);
    while (this.match("OP", ",")) {
      if (this.check("KEYWORD", "in")) break;
      targets.push(this.expect("IDENT", undefined, "Expected loop variable").value);
    }
    this.expect("KEYWORD", "in", "Expected 'in' in for loop");
    const iter = this.parseExpression();
    const body = this.parseBlock();
    return this.count({
      kind: "For",
      targets,
      iter,
      body,
      loc: this.locOf(fTok),
    });
  }

  private parseTry(): TryStmt {
    const tTok = this.expect("KEYWORD", "try");
    const body = this.parseBlock();
    const handlers: ExceptClause[] = [];
    let orelse: StatementNode[] = [];
    let finalbody: StatementNode[] = [];

    this.skipNewlines();
    while (this.check("KEYWORD", "except")) {
      const exTok = this.advance();
      let typeName: string | undefined;
      let varName: string | undefined;
      if (!this.check("OP", ":")) {
        typeName = this.expect("IDENT", undefined, "Expected exception type").value;
        if (this.match("KEYWORD", "as")) {
          varName = this.expect("IDENT", undefined, "Expected exception variable").value;
        }
      }
      const hBody = this.parseBlock();
      handlers.push({ typeName, varName, body: hBody, loc: this.locOf(exTok) });
      this.skipNewlines();
    }

    if (this.match("KEYWORD", "else")) {
      orelse = this.parseBlock();
      this.skipNewlines();
    }
    if (this.match("KEYWORD", "finally")) {
      finalbody = this.parseBlock();
    }

    return this.count({
      kind: "Try",
      body,
      handlers,
      orelse,
      finalbody,
      loc: this.locOf(tTok),
    });
  }

  // -------------------------------------------------------------------------
  // Expressions
  // -------------------------------------------------------------------------

  private parseExpressionOrTuple(): ExpressionNode {
    const first = this.parseExpression();
    if (!this.check("OP", ",")) return first;
    const elements: ExpressionNode[] = [first];
    while (this.match("OP", ",")) {
      if (
        this.check("NEWLINE") ||
        this.check("EOF") ||
        this.check("DEDENT") ||
        this.check("OP", "=") ||
        this.check("OP", ":") ||
        this.check("OP", ")") ||
        this.check("OP", "]")
      ) {
        break;
      }
      elements.push(this.parseExpression());
    }
    return this.count({ kind: "Tuple", elements, loc: first.loc });
  }

  private parseExpression(): ExpressionNode {
    const tok = this.peek();
    if (tok.type === "KEYWORD" && tok.value === "lambda") {
      throw new TranspileError(
        "UnsupportedSyntaxError",
        "'lambda' expressions are not supported; define a named 'def' helper function instead.",
        tok.line,
        tok.column
      );
    }
    if (tok.type === "KEYWORD" && tok.value === "await") {
      throw new TranspileError(
        "UnsupportedSyntaxError",
        "'await' expressions are not supported in Java transpilation.",
        tok.line,
        tok.column
      );
    }

    const expr = this.parseOr();
    if (this.match("KEYWORD", "if")) {
      const test = this.parseOr();
      this.expect("KEYWORD", "else", "Expected 'else' in conditional expression");
      const orelse = this.parseExpression();
      return this.count({
        kind: "Ternary",
        body: expr,
        test,
        orelse,
        loc: expr.loc,
      });
    }
    return expr;
  }

  private parseOr(): ExpressionNode {
    const values: ExpressionNode[] = [this.parseAnd()];
    while (this.match("KEYWORD", "or")) {
      values.push(this.parseAnd());
    }
    if (values.length === 1) return values[0];
    return this.count({
      kind: "BoolOp",
      op: "or",
      values,
      loc: values[0].loc,
    });
  }

  private parseAnd(): ExpressionNode {
    const values: ExpressionNode[] = [this.parseNot()];
    while (this.match("KEYWORD", "and")) {
      values.push(this.parseNot());
    }
    if (values.length === 1) return values[0];
    return this.count({
      kind: "BoolOp",
      op: "and",
      values,
      loc: values[0].loc,
    });
  }

  private parseNot(): ExpressionNode {
    if (this.check("KEYWORD", "not")) {
      const tok = this.advance();
      const operand = this.parseNot();
      return this.count({
        kind: "UnaryOp",
        op: "not",
        operand,
        loc: this.locOf(tok),
      });
    }
    return this.parseComparison();
  }

  private parseComparison(): ExpressionNode {
    const left = this.parseBitOr();
    const ops: string[] = [];
    const comparators: ExpressionNode[] = [];

    while (true) {
      const tok = this.peek();
      if (tok.type === "OP" && COMPARISON_OPS.has(tok.value)) {
        this.advance();
        ops.push(tok.value);
        comparators.push(this.parseBitOr());
      } else if (tok.type === "KEYWORD" && tok.value === "in") {
        this.advance();
        ops.push("in");
        comparators.push(this.parseBitOr());
      } else if (
        tok.type === "KEYWORD" &&
        tok.value === "not" &&
        this.peek(1).type === "KEYWORD" &&
        this.peek(1).value === "in"
      ) {
        this.advance();
        this.advance();
        ops.push("not in");
        comparators.push(this.parseBitOr());
      } else if (tok.type === "KEYWORD" && tok.value === "is") {
        this.advance();
        if (this.match("KEYWORD", "not")) {
          ops.push("is not");
        } else {
          ops.push("is");
        }
        comparators.push(this.parseBitOr());
      } else {
        break;
      }
    }

    if (ops.length === 0) return left;
    return this.count({
      kind: "Compare",
      left,
      ops,
      comparators,
      loc: left.loc,
    });
  }

  private parseBitOr(): ExpressionNode {
    let left = this.parseBitXor();
    while (this.match("OP", "|")) {
      const right = this.parseBitXor();
      left = this.count({ kind: "BinaryOp", left, op: "|", right, loc: left.loc });
    }
    return left;
  }

  private parseBitXor(): ExpressionNode {
    let left = this.parseBitAnd();
    while (this.match("OP", "^")) {
      const right = this.parseBitAnd();
      left = this.count({ kind: "BinaryOp", left, op: "^", right, loc: left.loc });
    }
    return left;
  }

  private parseBitAnd(): ExpressionNode {
    let left = this.parseShift();
    while (this.match("OP", "&")) {
      const right = this.parseShift();
      left = this.count({ kind: "BinaryOp", left, op: "&", right, loc: left.loc });
    }
    return left;
  }

  private parseShift(): ExpressionNode {
    let left = this.parseAddSub();
    while (this.check("OP", "<<") || this.check("OP", ">>")) {
      const op = this.advance().value;
      const right = this.parseAddSub();
      left = this.count({ kind: "BinaryOp", left, op, right, loc: left.loc });
    }
    return left;
  }

  private parseAddSub(): ExpressionNode {
    let left = this.parseMulDiv();
    while (this.check("OP", "+") || this.check("OP", "-")) {
      const op = this.advance().value;
      const right = this.parseMulDiv();
      left = this.count({ kind: "BinaryOp", left, op, right, loc: left.loc });
    }
    return left;
  }

  private parseMulDiv(): ExpressionNode {
    let left = this.parseUnary();
    while (
      this.check("OP", "*") ||
      this.check("OP", "/") ||
      this.check("OP", "//") ||
      this.check("OP", "%")
    ) {
      const op = this.advance().value;
      const right = this.parseUnary();
      left = this.count({ kind: "BinaryOp", left, op, right, loc: left.loc });
    }
    return left;
  }

  private parseUnary(): ExpressionNode {
    if (
      this.check("OP", "-") ||
      this.check("OP", "+") ||
      this.check("OP", "~")
    ) {
      const tok = this.advance();
      const operand = this.parseUnary();
      return this.count({
        kind: "UnaryOp",
        op: tok.value,
        operand,
        loc: this.locOf(tok),
      });
    }
    return this.parsePower();
  }

  private parsePower(): ExpressionNode {
    const base = this.parsePostfix();
    if (this.match("OP", "**")) {
      const exp = this.parseUnary();
      return this.count({
        kind: "BinaryOp",
        left: base,
        op: "**",
        right: exp,
        loc: base.loc,
      });
    }
    return base;
  }

  private parsePostfix(): ExpressionNode {
    let expr = this.parsePrimary();

    while (true) {
      if (this.match("OP", "(")) {
        const args: ExpressionNode[] = [];
        const kwargs: Array<{ name: string; value: ExpressionNode }> = [];
        while (!this.check("OP", ")")) {
          const argTok = this.peek();
          if (argTok.type === "OP" && (argTok.value === "*" || argTok.value === "**")) {
            throw new TranspileError(
              "UnsupportedSyntaxError",
              "Argument unpacking (*args / **kwargs) is not supported in Java transpilation.",
              argTok.line,
              argTok.column
            );
          }
          if (
            argTok.type === "IDENT" &&
            this.peek(1).type === "OP" &&
            this.peek(1).value === "="
          ) {
            const kwName = this.advance().value;
            this.advance();
            const kwVal = this.parseExpression();
            kwargs.push({ name: kwName, value: kwVal });
          } else {
            args.push(this.parseExpression());
          }
          if (!this.match("OP", ",")) break;
        }
        this.expect("OP", ")");
        expr = this.count({
          kind: "Call",
          callee: expr,
          args,
          kwargs,
          loc: expr.loc,
        });
      } else if (this.match("OP", ".")) {
        const attrTok = this.expect("IDENT", undefined, "Expected attribute name");
        expr = this.count({
          kind: "Attribute",
          object: expr,
          attr: attrTok.value,
          loc: expr.loc,
        });
      } else if (this.match("OP", "[")) {
        const indexOrSlice = this.parseSubscriptOrSlice();
        this.expect("OP", "]");
        expr = this.count({
          kind: "Subscript",
          object: expr,
          index: indexOrSlice,
          loc: expr.loc,
        });
      } else {
        break;
      }
    }

    return expr;
  }

  private parseSubscriptOrSlice(): ExpressionNode | SliceNode {
    let lower: ExpressionNode | undefined;
    let upper: ExpressionNode | undefined;
    let step: ExpressionNode | undefined;

    if (!this.check("OP", ":")) {
      lower = this.parseExpression();
    }
    if (!this.match("OP", ":")) {
      if (!lower) {
        const tok = this.peek();
        throw new TranspileError(
          "SyntaxError",
          "Empty subscript '[]' is invalid",
          tok.line,
          tok.column
        );
      }
      return lower;
    }
    if (!this.check("OP", ":") && !this.check("OP", "]")) {
      upper = this.parseExpression();
    }
    if (this.match("OP", ":")) {
      if (!this.check("OP", "]")) {
        step = this.parseExpression();
      }
    }
    return { kind: "Slice", lower, upper, step };
  }

  private parsePrimary(): ExpressionNode {
    const tok = this.peek();

    if (tok.type === "NUMBER") {
      this.advance();
      const numVal = tok.isFloat ? Number.parseFloat(tok.value) : Number(tok.value);
      return this.count({
        kind: "Literal",
        valueType: tok.isFloat ? "float" : "int",
        value: numVal,
        loc: this.locOf(tok),
      });
    }

    if (tok.type === "STRING") {
      this.advance();
      return this.count({
        kind: "Literal",
        valueType: "str",
        value: tok.value,
        loc: this.locOf(tok),
      });
    }

    if (tok.type === "FSTRING") {
      this.advance();
      return this.count({
        kind: "FString",
        parts: parseFStringParts(tok.value, tok.line, tok.column),
        loc: this.locOf(tok),
      });
    }

    if (tok.type === "KEYWORD") {
      if (tok.value === "True" || tok.value === "False") {
        this.advance();
        return this.count({
          kind: "Literal",
          valueType: "bool",
          value: tok.value === "True",
          loc: this.locOf(tok),
        });
      }
      if (tok.value === "None") {
        this.advance();
        return this.count({
          kind: "Literal",
          valueType: "none",
          value: null,
          loc: this.locOf(tok),
        });
      }
    }

    if (tok.type === "IDENT") {
      this.advance();
      return this.count({
        kind: "Identifier",
        name: tok.value,
        loc: this.locOf(tok),
      });
    }

    if (this.match("OP", "(")) {
      if (this.match("OP", ")")) {
        return this.count({
          kind: "Tuple",
          elements: [],
          loc: this.locOf(tok),
        });
      }
      const first = this.parseExpression();
      if (this.match("OP", ",")) {
        const elements: ExpressionNode[] = [first];
        while (!this.check("OP", ")")) {
          elements.push(this.parseExpression());
          if (!this.match("OP", ",")) break;
        }
        this.expect("OP", ")");
        return this.count({
          kind: "Tuple",
          elements,
          loc: this.locOf(tok),
        });
      }
      this.expect("OP", ")");
      return first;
    }

    if (this.match("OP", "[")) {
      if (this.match("OP", "]")) {
        return this.count({
          kind: "List",
          elements: [],
          loc: this.locOf(tok),
        });
      }
      const first = this.parseExpression();
      if (this.match("KEYWORD", "for")) {
        const target = this.expect("IDENT", undefined, "Expected comprehension target variable").value;
        this.expect("KEYWORD", "in", "Expected 'in' in list comprehension");
        const iter = this.parseOr();
        const ifs: ExpressionNode[] = [];
        while (this.match("KEYWORD", "if")) {
          ifs.push(this.parseOr());
        }
        if (this.check("KEYWORD", "for")) {
          const extraFor = this.peek();
          throw new TranspileError(
            "UnsupportedSyntaxError",
            "Nested 'for' clauses in list comprehensions are not supported; use explicit loops instead.",
            extraFor.line,
            extraFor.column
          );
        }
        this.expect("OP", "]");
        return this.count({
          kind: "ListComp",
          elt: first,
          target,
          iter,
          ifs,
          loc: this.locOf(tok),
        });
      }

      const elements: ExpressionNode[] = [first];
      while (this.match("OP", ",")) {
        if (this.check("OP", "]")) break;
        elements.push(this.parseExpression());
      }
      this.expect("OP", "]");
      return this.count({
        kind: "List",
        elements,
        loc: this.locOf(tok),
      });
    }

    if (this.match("OP", "{")) {
      if (this.match("OP", "}")) {
        return this.count({
          kind: "Dict",
          entries: [],
          loc: this.locOf(tok),
        });
      }
      const first = this.parseExpression();
      if (this.match("OP", ":")) {
        const firstVal = this.parseExpression();
        if (this.check("KEYWORD", "for")) {
          const fTok = this.peek();
          throw new TranspileError(
            "UnsupportedSyntaxError",
            "Dictionary comprehensions are not supported; use an explicit loop with map.put().",
            fTok.line,
            fTok.column
          );
        }
        const entries: Array<{ key: ExpressionNode; value: ExpressionNode }> = [
          { key: first, value: firstVal },
        ];
        while (this.match("OP", ",")) {
          if (this.check("OP", "}")) break;
          const k = this.parseExpression();
          this.expect("OP", ":");
          const v = this.parseExpression();
          entries.push({ key: k, value: v });
        }
        this.expect("OP", "}");
        return this.count({
          kind: "Dict",
          entries,
          loc: this.locOf(tok),
        });
      }

      if (this.check("KEYWORD", "for")) {
        const fTok = this.peek();
        throw new TranspileError(
          "UnsupportedSyntaxError",
          "Set comprehensions are not supported; use an explicit loop with set.add().",
          fTok.line,
          fTok.column
        );
      }
      const elements: ExpressionNode[] = [first];
      while (this.match("OP", ",")) {
        if (this.check("OP", "}")) break;
        elements.push(this.parseExpression());
      }
      this.expect("OP", "}");
      return this.count({
        kind: "Set",
        elements,
        loc: this.locOf(tok),
      });
    }

    throw new TranspileError(
      "SyntaxError",
      `Unexpected token '${tok.value || tok.type}'`,
      tok.line,
      tok.column
    );
  }
}

function parseFStringParts(
  raw: string,
  line: number,
  col: number
): FStringPart[] {
  const parts: FStringPart[] = [];
  let i = 0;
  let textBuf = "";

  while (i < raw.length) {
    const ch = raw[i];
    if (ch === "{") {
      if (raw[i + 1] === "{") {
        textBuf += "{";
        i += 2;
        continue;
      }
      if (textBuf) {
        parts.push({ kind: "text", value: textBuf });
        textBuf = "";
      }
      i++;
      let depth = 1;
      let exprRaw = "";
      while (i < raw.length && depth > 0) {
        if (raw[i] === "{") depth++;
        else if (raw[i] === "}") {
          depth--;
          if (depth === 0) break;
        }
        exprRaw += raw[i];
        i++;
      }
      if (depth !== 0) {
        throw new TranspileError(
          "SyntaxError",
          "Unclosed '{' in f-string",
          line,
          col
        );
      }
      i++; // skip '}'
      const trimmed = exprRaw.trim();
      if (!trimmed) {
        throw new TranspileError(
          "SyntaxError",
          "Empty expression '{}' in f-string",
          line,
          col
        );
      }
      parts.push({ kind: "expr", raw: trimmed });
    } else if (ch === "}") {
      if (raw[i + 1] === "}") {
        textBuf += "}";
        i += 2;
        continue;
      }
      throw new TranspileError(
        "SyntaxError",
        "Single '}' is not allowed in f-string",
        line,
        col
      );
    } else {
      textBuf += ch;
      i++;
    }
  }

  if (textBuf) {
    parts.push({ kind: "text", value: textBuf });
  }
  return parts;
}
