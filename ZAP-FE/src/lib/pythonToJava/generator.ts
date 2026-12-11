import { tokenizePython } from "./lexer.ts";
import { PythonParser } from "./parser.ts";
import {
  JAVA_BOOL,
  JAVA_CHAR,
  JAVA_DOUBLE,
  JAVA_INT,
  JAVA_OBJECT,
  JAVA_STRING,
  JAVA_UNKNOWN,
  JAVA_VOID,
  createScope,
  hasVarInCurrentScope,
  inferExprType,
  inferFunctionReturnType,
  isNumericType,
  isPrimitiveType,
  javaTypeToString,
  lookupVar,
  mapAnnotationToJavaType,
  unifyTypes,
  type TypeContext,
  type TypeScope,
} from "./typeInference.ts";
import {
  TranspileError,
  type ClassDefStmt,
  type ExpressionNode,
  type ForStmt,
  type FunctionDefStmt,
  type JavaType,
  type ProgramNode,
  type StatementNode,
} from "./types.ts";

function escapeJavaString(str: string): string {
  return str
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

function isMainGuard(stmt: StatementNode): stmt is Extract<StatementNode, { kind: "If" }> {
  if (stmt.kind !== "If") return false;
  if (stmt.test.kind !== "Compare") return false;
  const { left, ops, comparators } = stmt.test;
  if (ops.length !== 1 || ops[0] !== "==") return false;
  return (
    left.kind === "Identifier" &&
    left.name === "__name__" &&
    comparators[0]?.kind === "Literal" &&
    comparators[0].value === "__main__"
  );
}

export class JavaGenerator {
  private readonly ctx: TypeContext = {
    classes: new Set(),
    classFields: new Map(),
    classMethods: new Map(),
    functions: new Map(),
  };

  private readonly warnings: string[] = [];
  private usesUtil = false;
  private usesStream = false;
  private usesPattern = false;
  private usesScanner = false;
  private tempCounter = 0;

  generate(program: ProgramNode): { javaCode: string; warnings: string[] } {
    this.collectDeclarations(program);

    const classes: ClassDefStmt[] = [];
    const functions: FunctionDefStmt[] = [];
    const topStmts: StatementNode[] = [];

    for (const stmt of program.body) {
      if (stmt.kind === "ClassDef") {
        classes.push(stmt);
      } else if (stmt.kind === "FunctionDef") {
        functions.push(stmt);
      } else if (stmt.kind === "Import" || stmt.kind === "ImportFrom") {
        this.handleImport(stmt);
      } else if (isMainGuard(stmt)) {
        topStmts.push(...stmt.body);
      } else if (stmt.kind !== "Pass") {
        topStmts.push(stmt);
      }
    }

    const rootScope = createScope();
    const classBlocks = classes.map((cls) => this.emitClass(cls, rootScope));

    const onlySolutionClass =
      classes.length === 1 &&
      classes[0].name === "Solution" &&
      functions.length === 0 &&
      topStmts.length === 0;

    let bodyCode = "";

    if (onlySolutionClass) {
      bodyCode = classBlocks[0].replace(/^class Solution\b/, "public class Solution");
    } else {
      const parts: string[] = [...classBlocks];

      const fnBlocks = functions.map((fn) =>
        this.emitFunction(fn, rootScope, undefined, true, 1)
      );

      let mainBlock = "";
      if (topStmts.length > 0 || (functions.length > 0 && classes.length === 0)) {
        const mainScope = createScope(rootScope);
        const mainLines = this.emitStatements(topStmts, mainScope, undefined, 2);
        const body =
          mainLines.length > 0
            ? mainLines.join("\n")
            : "        // Entry point";
        mainBlock = `    public static void main(String[] args) {\n${body}\n    }`;
      }

      if (fnBlocks.length > 0 || mainBlock) {
        const mainMembers: string[] = [];
        if (this.usesScanner) {
          mainMembers.push("    private static final Scanner _scanner = new Scanner(System.in);");
        }
        mainMembers.push(...fnBlocks);
        if (mainBlock) mainMembers.push(mainBlock);
        parts.push(`public class Main {\n${mainMembers.join("\n\n")}\n}`);
      }

      bodyCode = parts.join("\n\n");
    }

    const imports: string[] = [];
    if (this.usesUtil || this.usesScanner) imports.push("import java.util.*;");
    if (this.usesStream) imports.push("import java.util.stream.*;");
    if (this.usesPattern) imports.push("import java.util.regex.Pattern;");

    const header = imports.length > 0 ? `${imports.join("\n")}\n\n` : "";
    return {
      javaCode: `${header}${bodyCode}\n`,
      warnings: this.warnings,
    };
  }

  private handleImport(stmt: Extract<StatementNode, { kind: "Import" | "ImportFrom" }>): void {
    const allowed = new Set(["typing", "math", "collections", "sys", "re"]);
    if (stmt.kind === "Import") {
      for (const mod of stmt.names) {
        const root = mod.split(".")[0];
        if (!allowed.has(root)) {
          this.warnings.push(
            `Line ${stmt.loc.line}: Python module '${mod}' has no automatic Java mapping and was omitted.`
          );
        }
      }
    } else {
      const root = stmt.module.split(".")[0];
      if (root && !allowed.has(root)) {
        this.warnings.push(
          `Line ${stmt.loc.line}: Python import 'from ${stmt.module}' has no automatic Java mapping and was omitted.`
        );
      }
    }
  }

  private collectDeclarations(program: ProgramNode): void {
    const dummyScope = createScope();
    for (const stmt of program.body) {
      if (stmt.kind === "ClassDef") {
        this.ctx.classes.add(stmt.name);
        const fields = new Map<string, JavaType>();
        const methods = new Map<string, JavaType>();
        this.ctx.classFields.set(stmt.name, fields);
        this.ctx.classMethods.set(stmt.name, methods);

        for (const member of stmt.body) {
          if (member.kind === "AnnAssign" && member.target.kind === "Identifier") {
            fields.set(
              member.target.name,
              mapAnnotationToJavaType(member.annotation)
            );
          } else if (member.kind === "FunctionDef") {
            const fnScope = createScope(dummyScope);
            for (const p of member.params) {
              if (p.name !== "self" && p.annotation) {
                fnScope.vars.set(p.name, mapAnnotationToJavaType(p.annotation));
              }
            }
            if (member.name === "__init__") {
              this.collectSelfFields(member.body, fnScope, fields, stmt.name);
            } else {
              const ret = inferFunctionReturnType(member, fnScope, this.ctx, stmt.name);
              methods.set(member.name, ret);
            }
          }
        }
      } else if (stmt.kind === "FunctionDef") {
        const fnScope = createScope(dummyScope);
        for (const p of stmt.params) {
          if (p.annotation) {
            fnScope.vars.set(p.name, mapAnnotationToJavaType(p.annotation));
          }
        }
        const ret = inferFunctionReturnType(stmt, fnScope, this.ctx);
        this.ctx.functions.set(stmt.name, ret);
      }
    }
  }

  private collectSelfFields(
    stmts: StatementNode[],
    scope: TypeScope,
    fields: Map<string, JavaType>,
    className: string
  ): void {
    for (const s of stmts) {
      if (s.kind === "Assign") {
        for (const t of s.targets) {
          if (
            t.kind === "Attribute" &&
            t.object.kind === "Identifier" &&
            t.object.name === "self"
          ) {
            const inferred = inferExprType(s.value, scope, this.ctx, className);
            const prev = fields.get(t.attr) ?? JAVA_UNKNOWN;
            const unified = unifyTypes(prev, inferred);
            fields.set(t.attr, unified.kind === "unknown" ? JAVA_OBJECT : unified);
          }
        }
      } else if (s.kind === "AnnAssign") {
        if (
          s.target.kind === "Attribute" &&
          s.target.object.kind === "Identifier" &&
          s.target.object.name === "self"
        ) {
          fields.set(s.target.attr, mapAnnotationToJavaType(s.annotation));
        }
      }
    }
  }

  private emitClass(cls: ClassDefStmt, parentScope: TypeScope): string {
    const extendsClause = cls.bases.length > 0 ? ` extends ${cls.bases[0]}` : "";
    const members: string[] = [];
    const fields = this.ctx.classFields.get(cls.name) ?? new Map<string, JavaType>();

    for (const [fName, fType] of fields.entries()) {
      const typeStr = javaTypeToString(
        fType.kind === "unknown" ? JAVA_OBJECT : fType
      );
      if (typeStr.startsWith("List<") || typeStr.startsWith("Map<") || typeStr.startsWith("Set<")) {
        this.usesUtil = true;
      }
      members.push(`    private ${typeStr} ${fName};`);
    }

    const classScope = createScope(parentScope);
    for (const stmt of cls.body) {
      if (stmt.kind === "FunctionDef") {
        const isStatic = stmt.decorators.includes("staticmethod");
        members.push(
          this.emitFunction(stmt, classScope, cls.name, isStatic, 1)
        );
      } else if (stmt.kind === "AnnAssign" && stmt.target.kind === "Identifier") {
        // Already emitted as field; skip duplicate if no default value
        if (stmt.value) {
          const t = mapAnnotationToJavaType(stmt.annotation);
          members.push(
            `    private ${javaTypeToString(t)} ${stmt.target.name} = ${this.emitExpr(stmt.value, classScope, cls.name)};`
          );
        }
      }
    }

    return `class ${cls.name}${extendsClause} {\n${members.join("\n\n")}\n}`;
  }

  private emitFunction(
    fn: FunctionDefStmt,
    parentScope: TypeScope,
    className: string | undefined,
    isStatic: boolean,
    indentLevel: number
  ): string {
    const ind = "    ".repeat(indentLevel);
    const fnScope = createScope(parentScope);

    const filteredParams = className && !isStatic
      ? fn.params.filter((p, idx) => !(idx === 0 && p.name === "self"))
      : fn.params;

    const paramStrings = filteredParams.map((p) => {
      let pType = mapAnnotationToJavaType(p.annotation);
      if (pType.kind === "unknown" && p.defaultValue) {
        pType = inferExprType(p.defaultValue, parentScope, this.ctx, className);
      }
      if (pType.kind === "unknown") {
        pType = JAVA_OBJECT;
      }
      const typeStr = javaTypeToString(pType);
      if (typeStr.startsWith("List<") || typeStr.startsWith("Map<") || typeStr.startsWith("Set<")) {
        this.usesUtil = true;
      }
      fnScope.vars.set(p.name, pType);
      return `${typeStr} ${p.name}`;
    });

    const isConstructor = Boolean(className && fn.name === "__init__");
    const bodyLines = this.emitStatements(fn.body, fnScope, className, indentLevel + 1);

    if (isConstructor && className) {
      const bodyStr = bodyLines.length > 0 ? `\n${bodyLines.join("\n")}\n${ind}` : "";
      return `${ind}public ${className}(${paramStrings.join(", ")}) {${bodyStr}}`;
    }

    let retType = inferFunctionReturnType(fn, fnScope, this.ctx, className);
    if (retType.kind === "unknown") retType = JAVA_VOID;
    const retStr = javaTypeToString(retType);
    if (retStr.startsWith("List<") || retStr.startsWith("Map<") || retStr.startsWith("Set<")) {
      this.usesUtil = true;
    }

    const staticKw = isStatic ? "static " : "";
    const bodyStr = bodyLines.length > 0 ? `\n${bodyLines.join("\n")}\n${ind}` : "";
    return `${ind}public ${staticKw}${retStr} ${fn.name}(${paramStrings.join(", ")}) {${bodyStr}}`;
  }

  private emitStatements(
    stmts: StatementNode[],
    scope: TypeScope,
    className: string | undefined,
    indentLevel: number
  ): string[] {
    const lines: string[] = [];
    for (const stmt of stmts) {
      lines.push(...this.emitStatement(stmt, scope, className, indentLevel));
    }
    return lines;
  }

  private emitStatement(
    stmt: StatementNode,
    scope: TypeScope,
    className: string | undefined,
    indentLevel: number
  ): string[] {
    const ind = "    ".repeat(indentLevel);

    switch (stmt.kind) {
      case "Pass":
        return [`${ind}// pass`];

      case "Break":
        return [`${ind}break;`];

      case "Continue":
        return [`${ind}continue;`];

      case "Return":
        if (!stmt.value) return [`${ind}return;`];
        return [`${ind}return ${this.emitExpr(stmt.value, scope, className)};`];

      case "ExprStmt":
        return [`${ind}${this.emitExpr(stmt.expr, scope, className)};`];

      case "Raise":
        if (!stmt.expr) return [`${ind}throw new RuntimeException();`];
        return [
          `${ind}throw new RuntimeException(String.valueOf(${this.emitExpr(stmt.expr, scope, className)}));`,
        ];

      case "Assert": {
        const cond = this.emitCondition(stmt.test, scope, className);
        if (stmt.message) {
          const msg = this.emitExpr(stmt.message, scope, className);
          return [`${ind}assert ${cond} : ${msg};`];
        }
        return [`${ind}assert ${cond};`];
      }

      case "Import":
      case "ImportFrom":
        this.handleImport(stmt);
        return [];

      case "AnnAssign": {
        const jType = mapAnnotationToJavaType(stmt.annotation);
        const typeStr = javaTypeToString(jType);
        if (typeStr.startsWith("List<") || typeStr.startsWith("Map<") || typeStr.startsWith("Set<")) {
          this.usesUtil = true;
        }
        if (stmt.target.kind === "Identifier") {
          const varName = stmt.target.name;
          scope.vars.set(varName, jType);
          if (stmt.value) {
            return [
              `${ind}${typeStr} ${varName} = ${this.emitExpr(stmt.value, scope, className)};`,
            ];
          }
          return [`${ind}${typeStr} ${varName};`];
        }
        if (stmt.value) {
          return [
            `${ind}${this.emitExpr(stmt.target, scope, className)} = ${this.emitExpr(stmt.value, scope, className)};`,
          ];
        }
        return [];
      }

      case "Assign":
        return this.emitAssign(stmt, scope, className, ind);

      case "AugAssign":
        return this.emitAugAssign(stmt, scope, className, ind);

      case "If": {
        const out: string[] = [];
        const cond = this.emitCondition(stmt.test, scope, className);
        out.push(`${ind}if (${cond}) {`);
        out.push(
          ...this.emitStatements(stmt.body, createScope(scope), className, indentLevel + 1)
        );
        for (const el of stmt.elifs) {
          const elCond = this.emitCondition(el.test, scope, className);
          out.push(`${ind}} else if (${elCond}) {`);
          out.push(
            ...this.emitStatements(el.body, createScope(scope), className, indentLevel + 1)
          );
        }
        if (stmt.orelse.length > 0) {
          out.push(`${ind}} else {`);
          out.push(
            ...this.emitStatements(stmt.orelse, createScope(scope), className, indentLevel + 1)
          );
        }
        out.push(`${ind}}`);
        return out;
      }

      case "While": {
        const out: string[] = [];
        const cond = this.emitCondition(stmt.test, scope, className);
        out.push(`${ind}while (${cond}) {`);
        out.push(
          ...this.emitStatements(stmt.body, createScope(scope), className, indentLevel + 1)
        );
        out.push(`${ind}}`);
        return out;
      }

      case "For":
        return this.emitFor(stmt, scope, className, indentLevel);

      case "Try": {
        const out: string[] = [`${ind}try {`];
        out.push(
          ...this.emitStatements(stmt.body, createScope(scope), className, indentLevel + 1)
        );
        for (const h of stmt.handlers) {
          const exVar = h.varName || "_e";
          out.push(`${ind}} catch (Exception ${exVar}) {`);
          const hScope = createScope(scope);
          hScope.vars.set(exVar, { kind: "class", name: "Exception" });
          out.push(
            ...this.emitStatements(h.body, hScope, className, indentLevel + 1)
          );
        }
        if (stmt.finalbody.length > 0) {
          out.push(`${ind}} finally {`);
          out.push(
            ...this.emitStatements(stmt.finalbody, createScope(scope), className, indentLevel + 1)
          );
        }
        out.push(`${ind}}`);
        return out;
      }

      case "FunctionDef":
        throw new TranspileError(
          "UnsupportedSyntaxError",
          "Nested functions inside blocks are not supported in Java; move helper functions to class or module level.",
          stmt.loc.line,
          stmt.loc.column
        );

      case "ClassDef":
        throw new TranspileError(
          "UnsupportedSyntaxError",
          "Nested classes inside blocks are not supported in Java; move class definitions to top level.",
          stmt.loc.line,
          stmt.loc.column
        );
    }
  }

  private emitAssign(
    stmt: Extract<StatementNode, { kind: "Assign" }>,
    scope: TypeScope,
    className: string | undefined,
    ind: string
  ): string[] {
    const valExpr = stmt.value;

    // Handle tuple unpacking: a, b = x, y or a, b = b, a
    if (
      stmt.targets.length === 1 &&
      stmt.targets[0].kind === "Tuple" &&
      valExpr.kind === "Tuple" &&
      stmt.targets[0].elements.length === valExpr.elements.length
    ) {
      const lhsList = stmt.targets[0].elements;
      const rhsList = valExpr.elements;
      const out: string[] = [];

      // Use temp variables when any target is already declared to avoid swap bugs (e.g. a, b = b, a)
      const temps: string[] = [];
      for (let i = 0; i < rhsList.length; i++) {
        const rhsType = inferExprType(rhsList[i], scope, this.ctx, className);
        const tType = rhsType.kind === "unknown" ? JAVA_OBJECT : rhsType;
        const rhsCode = this.emitExpr(rhsList[i], scope, className);
        const target = lhsList[i];
        if (target.kind === "Identifier" && !lookupVar(scope, target.name)) {
          scope.vars.set(target.name, tType);
          out.push(`${ind}${javaTypeToString(tType)} ${target.name} = ${rhsCode};`);
        } else {
          const tmp = `_tmp${++this.tempCounter}`;
          temps.push(tmp);
          out.push(`${ind}${javaTypeToString(tType)} ${tmp} = ${rhsCode};`);
          if (target.kind === "Identifier" && !lookupVar(scope, target.name)) {
            scope.vars.set(target.name, tType);
          }
        }
      }
      let tmpIdx = 0;
      for (let i = 0; i < lhsList.length; i++) {
        const target = lhsList[i];
        if (target.kind === "Identifier" && temps.length > tmpIdx) {
          // Only assign from temp if we emitted a temp for it
          if (lookupVar(scope, target.name) && out.some((l) => l.includes(temps[tmpIdx]))) {
            out.push(`${ind}${target.name} = ${temps[tmpIdx++]};`);
          }
        }
      }
      return out;
    }

    const rhsCode = this.emitExpr(valExpr, scope, className);
    const rhsType = inferExprType(valExpr, scope, this.ctx, className);
    const lines: string[] = [];

    for (const target of stmt.targets) {
      if (target.kind === "Identifier") {
        const existing = lookupVar(scope, target.name);
        if (!existing && !hasVarInCurrentScope(scope, target.name)) {
          const finalType = rhsType.kind === "unknown" ? JAVA_OBJECT : rhsType;
          scope.vars.set(target.name, finalType);
          const typeStr = javaTypeToString(finalType);
          lines.push(`${ind}${typeStr} ${target.name} = ${rhsCode};`);
        } else {
          lines.push(`${ind}${target.name} = ${rhsCode};`);
        }
      } else if (target.kind === "Attribute") {
        const objCode =
          target.object.kind === "Identifier" && target.object.name === "self"
            ? "this"
            : this.emitExpr(target.object, scope, className);
        lines.push(`${ind}${objCode}.${target.attr} = ${rhsCode};`);
      } else if (target.kind === "Subscript") {
        if (target.index.kind === "Slice") {
          throw new TranspileError(
            "UnsupportedSyntaxError",
            "Slice assignment is not supported in Java.",
            target.loc.line,
            target.loc.column
          );
        }
        const objType = inferExprType(target.object, scope, this.ctx, className);
        const objCode = this.emitExpr(target.object, scope, className);
        const idxCode = this.emitExpr(target.index, scope, className);
        if (objType.kind === "map") {
          lines.push(`${ind}${objCode}.put(${idxCode}, ${rhsCode});`);
        } else {
          lines.push(`${ind}${objCode}.set(${idxCode}, ${rhsCode});`);
        }
      } else {
        throw new TranspileError(
          "UnsupportedSyntaxError",
          "Unsupported assignment target.",
          target.loc.line,
          target.loc.column
        );
      }
    }

    return lines;
  }

  private emitAugAssign(
    stmt: Extract<StatementNode, { kind: "AugAssign" }>,
    scope: TypeScope,
    className: string | undefined,
    ind: string
  ): string[] {
    const targetCode = this.emitExpr(stmt.target, scope, className);
    const valCode = this.emitExpr(stmt.value, scope, className);

    if (stmt.op === "//=") {
      return [`${ind}${targetCode} = Math.floorDiv(${targetCode}, ${valCode});`];
    }
    if (stmt.op === "**=") {
      return [`${ind}${targetCode} = (int) Math.pow(${targetCode}, ${valCode});`];
    }
    return [`${ind}${targetCode} ${stmt.op} ${valCode};`];
  }

  private emitFor(
    stmt: ForStmt,
    scope: TypeScope,
    className: string | undefined,
    indentLevel: number
  ): string[] {
    const ind = "    ".repeat(indentLevel);
    const loopScope = createScope(scope);
    const out: string[] = [];

    // 1. for i in range(...)
    if (
      stmt.targets.length === 1 &&
      stmt.iter.kind === "Call" &&
      stmt.iter.callee.kind === "Identifier" &&
      stmt.iter.callee.name === "range"
    ) {
      const varName = stmt.targets[0];
      const args = stmt.iter.args;
      loopScope.vars.set(varName, JAVA_INT);

      let start = "0";
      let stop = "0";
      let step = "1";
      let isNegStep = false;

      if (args.length === 1) {
        stop = this.emitExpr(args[0], scope, className);
      } else if (args.length === 2) {
        start = this.emitExpr(args[0], scope, className);
        stop = this.emitExpr(args[1], scope, className);
      } else if (args.length >= 3) {
        start = this.emitExpr(args[0], scope, className);
        stop = this.emitExpr(args[1], scope, className);
        step = this.emitExpr(args[2], scope, className);
        if (
          args[2].kind === "UnaryOp" &&
          args[2].op === "-"
        ) {
          isNegStep = true;
        } else if (
          args[2].kind === "Literal" &&
          typeof args[2].value === "number" &&
          args[2].value < 0
        ) {
          isNegStep = true;
        }
      }

      const cmp = isNegStep ? ">" : "<";
      const inc =
        step === "1"
          ? `${varName}++`
          : step === "-1"
            ? `${varName}--`
            : `${varName} += ${step}`;

      out.push(`${ind}for (int ${varName} = ${start}; ${varName} ${cmp} ${stop}; ${inc}) {`);
      out.push(
        ...this.emitStatements(stmt.body, loopScope, className, indentLevel + 1)
      );
      out.push(`${ind}}`);
      return out;
    }

    // 2. for i, v in enumerate(collection)
    if (
      stmt.targets.length === 2 &&
      stmt.iter.kind === "Call" &&
      stmt.iter.callee.kind === "Identifier" &&
      stmt.iter.callee.name === "enumerate" &&
      stmt.iter.args.length >= 1
    ) {
      const [idxVar, valVar] = stmt.targets;
      const colExpr = stmt.iter.args[0];
      const colCode = this.emitExpr(colExpr, scope, className);
      const colType = inferExprType(colExpr, scope, this.ctx, className);
      const elemType =
        colType.kind === "list"
          ? colType.elementType
          : colType.kind === "string"
            ? JAVA_CHAR
            : JAVA_OBJECT;

      loopScope.vars.set(idxVar, JAVA_INT);
      loopScope.vars.set(valVar, elemType);

      const lenCall = colType.kind === "string" ? `${colCode}.length()` : `${colCode}.size()`;
      const getCall =
        colType.kind === "string" ? `${colCode}.charAt(${idxVar})` : `${colCode}.get(${idxVar})`;

      out.push(`${ind}for (int ${idxVar} = 0; ${idxVar} < ${lenCall}; ${idxVar}++) {`);
      out.push(`${ind}    ${javaTypeToString(elemType)} ${valVar} = ${getCall};`);
      out.push(
        ...this.emitStatements(stmt.body, loopScope, className, indentLevel + 1)
      );
      out.push(`${ind}}`);
      return out;
    }

    // 3. for k, v in dict.items()
    if (
      stmt.targets.length === 2 &&
      stmt.iter.kind === "Call" &&
      stmt.iter.callee.kind === "Attribute" &&
      stmt.iter.callee.attr === "items"
    ) {
      const [kVar, vVar] = stmt.targets;
      const mapExpr = stmt.iter.callee.object;
      const mapCode = this.emitExpr(mapExpr, scope, className);
      const mapType = inferExprType(mapExpr, scope, this.ctx, className);
      const kType = mapType.kind === "map" ? mapType.keyType : JAVA_OBJECT;
      const vType = mapType.kind === "map" ? mapType.valueType : JAVA_OBJECT;

      this.usesUtil = true;
      loopScope.vars.set(kVar, kType);
      loopScope.vars.set(vVar, vType);

      const entryVar = `_entry${++this.tempCounter}`;
      out.push(
        `${ind}for (Map.Entry<${javaTypeToString(kType, true)}, ${javaTypeToString(vType, true)}> ${entryVar} : ${mapCode}.entrySet()) {`
      );
      out.push(`${ind}    ${javaTypeToString(kType)} ${kVar} = ${entryVar}.getKey();`);
      out.push(`${ind}    ${javaTypeToString(vType)} ${vVar} = ${entryVar}.getValue();`);
      out.push(
        ...this.emitStatements(stmt.body, loopScope, className, indentLevel + 1)
      );
      out.push(`${ind}}`);
      return out;
    }

    // 4. General for-each loop
    if (stmt.targets.length !== 1) {
      throw new TranspileError(
        "UnsupportedSyntaxError",
        "Tuple unpacking in 'for' loops is only supported for enumerate() and dict.items().",
        stmt.loc.line,
        stmt.loc.column
      );
    }

    const varName = stmt.targets[0];
    const iterCode = this.emitExpr(stmt.iter, scope, className);
    const iterType = inferExprType(stmt.iter, scope, this.ctx, className);

    if (iterType.kind === "string") {
      loopScope.vars.set(varName, JAVA_CHAR);
      out.push(`${ind}for (char ${varName} : ${iterCode}.toCharArray()) {`);
    } else if (iterType.kind === "map") {
      loopScope.vars.set(varName, iterType.keyType);
      out.push(
        `${ind}for (${javaTypeToString(iterType.keyType)} ${varName} : ${iterCode}.keySet()) {`
      );
    } else {
      const elemType =
        iterType.kind === "list" || iterType.kind === "set"
          ? iterType.elementType
          : JAVA_OBJECT;
      loopScope.vars.set(varName, elemType);
      out.push(
        `${ind}for (${javaTypeToString(elemType)} ${varName} : ${iterCode}) {`
      );
    }

    out.push(
      ...this.emitStatements(stmt.body, loopScope, className, indentLevel + 1)
    );
    out.push(`${ind}}`);
    return out;
  }

  private emitCondition(
    expr: ExpressionNode,
    scope: TypeScope,
    className: string | undefined
  ): string {
    const t = inferExprType(expr, scope, this.ctx, className);
    const code = this.emitExpr(expr, scope, className);
    if (t.kind === "primitive" && t.name === "boolean") {
      return code;
    }
    if (t.kind === "string" || t.kind === "list" || t.kind === "map" || t.kind === "set") {
      return `!${code}.isEmpty()`;
    }
    if (isNumericType(t)) {
      return `${code} != 0`;
    }
    if (t.kind === "class" || t.kind === "object") {
      return `${code} != null`;
    }
    return code;
  }

  private emitExpr(
    expr: ExpressionNode,
    scope: TypeScope,
    className: string | undefined
  ): string {
    switch (expr.kind) {
      case "Literal":
        switch (expr.valueType) {
          case "int":
          case "float":
            return String(expr.value);
          case "bool":
            return expr.value ? "true" : "false";
          case "none":
            return "null";
          case "str":
            return `"${escapeJavaString(String(expr.value))}"`;
        }
        break;

      case "FString": {
        if (expr.parts.length === 0) return '""';
        const segments = expr.parts.map((part) => {
          if (part.kind === "text") {
            return `"${escapeJavaString(part.value)}"`;
          }
          const subTokens = tokenizePython(part.raw);
          const subAst = new PythonParser(subTokens).parseProgram();
          const first = subAst.body[0];
          if (!first || first.kind !== "ExprStmt") {
            throw new TranspileError(
              "SyntaxError",
              `Invalid expression '${part.raw}' inside f-string`,
              expr.loc.line,
              expr.loc.column
            );
          }
          return `(${this.emitExpr(first.expr, scope, className)})`;
        });
        return segments.join(" + ");
      }

      case "Identifier":
        if (expr.name === "self") return "this";
        return expr.name;

      case "UnaryOp":
        if (expr.op === "not") {
          return `!(${this.emitCondition(expr.operand, scope, className)})`;
        }
        return `${expr.op}${this.emitExpr(expr.operand, scope, className)}`;

      case "BoolOp": {
        const jOp = expr.op === "and" ? " && " : " || ";
        return expr.values
          .map((v) => `(${this.emitCondition(v, scope, className)})`)
          .join(jOp);
      }

      case "Ternary":
        return `(${this.emitCondition(expr.test, scope, className)} ? ${this.emitExpr(expr.body, scope, className)} : ${this.emitExpr(expr.orelse, scope, className)})`;

      case "BinaryOp": {
        const l = this.emitExpr(expr.left, scope, className);
        const r = this.emitExpr(expr.right, scope, className);
        if (expr.op === "**") {
          const lt = inferExprType(expr.left, scope, this.ctx, className);
          const rt = inferExprType(expr.right, scope, this.ctx, className);
          if (
            lt.kind === "primitive" &&
            lt.name === "int" &&
            rt.kind === "primitive" &&
            rt.name === "int"
          ) {
            return `(int) Math.pow(${l}, ${r})`;
          }
          return `Math.pow(${l}, ${r})`;
        }
        if (expr.op === "//") {
          const lt = inferExprType(expr.left, scope, this.ctx, className);
          const rt = inferExprType(expr.right, scope, this.ctx, className);
          if (
            (lt.kind === "primitive" && lt.name === "double") ||
            (rt.kind === "primitive" && rt.name === "double")
          ) {
            return `Math.floor(${l} / ${r})`;
          }
          return `Math.floorDiv(${l}, ${r})`;
        }
        if (expr.op === "/") {
          const lt = inferExprType(expr.left, scope, this.ctx, className);
          const rt = inferExprType(expr.right, scope, this.ctx, className);
          if (
            lt.kind === "primitive" &&
            lt.name === "int" &&
            rt.kind === "primitive" &&
            rt.name === "int"
          ) {
            return `((double) ${l} / ${r})`;
          }
        }
        return `(${l} ${expr.op} ${r})`;
      }

      case "Compare": {
        const clauses: string[] = [];
        let leftNode = expr.left;
        for (let i = 0; i < expr.ops.length; i++) {
          const op = expr.ops[i];
          const rightNode = expr.comparators[i];
          const lCode = this.emitExpr(leftNode, scope, className);
          const rCode = this.emitExpr(rightNode, scope, className);
          const lType = inferExprType(leftNode, scope, this.ctx, className);
          const rType = inferExprType(rightNode, scope, this.ctx, className);

          if (op === "is") {
            clauses.push(`${lCode} == ${rCode}`);
          } else if (op === "is not") {
            clauses.push(`${lCode} != ${rCode}`);
          } else if (op === "in" || op === "not in") {
            const neg = op === "not in" ? "!" : "";
            if (rType.kind === "string") {
              clauses.push(`${neg}${rCode}.contains(String.valueOf(${lCode}))`);
            } else if (rType.kind === "map") {
              clauses.push(`${neg}${rCode}.containsKey(${lCode})`);
            } else {
              clauses.push(`${neg}${rCode}.contains(${lCode})`);
            }
          } else if (
            (op === "==" || op === "!=") &&
            (!isPrimitiveType(lType) || !isPrimitiveType(rType)) &&
            rCode !== "null" &&
            lCode !== "null"
          ) {
            this.usesUtil = true;
            const eq = `Objects.equals(${lCode}, ${rCode})`;
            clauses.push(op === "!=" ? `!${eq}` : eq);
          } else {
            clauses.push(`${lCode} ${op} ${rCode}`);
          }
          leftNode = rightNode;
        }
        return clauses.length === 1 ? clauses[0] : clauses.map((c) => `(${c})`).join(" && ");
      }

      case "List": {
        this.usesUtil = true;
        if (expr.elements.length === 0) {
          return "new ArrayList<>()";
        }
        const els = expr.elements.map((e) => this.emitExpr(e, scope, className));
        return `new ArrayList<>(Arrays.asList(${els.join(", ")}))`;
      }

      case "Set": {
        this.usesUtil = true;
        if (expr.elements.length === 0) {
          return "new HashSet<>()";
        }
        const els = expr.elements.map((e) => this.emitExpr(e, scope, className));
        return `new HashSet<>(Arrays.asList(${els.join(", ")}))`;
      }

      case "Dict": {
        this.usesUtil = true;
        if (expr.entries.length === 0) {
          return "new HashMap<>()";
        }
        if (expr.entries.length <= 10) {
          const kv = expr.entries.map(
            (e) =>
              `${this.emitExpr(e.key, scope, className)}, ${this.emitExpr(e.value, scope, className)}`
          );
          return `new HashMap<>(Map.of(${kv.join(", ")}))`;
        }
        throw new TranspileError(
          "UnsupportedSyntaxError",
          "Dictionary literals with more than 10 entries cannot use Map.of(); initialize an empty {} and use d[k] = v.",
          expr.loc.line,
          expr.loc.column
        );
      }

      case "Tuple": {
        this.usesUtil = true;
        const els = expr.elements.map((e) => this.emitExpr(e, scope, className));
        return `Arrays.asList(${els.join(", ")})`;
      }

      case "ListComp": {
        this.usesStream = true;
        this.usesUtil = true;
        const compScope = createScope(scope);
        let streamPrefix = "";

        if (
          expr.iter.kind === "Call" &&
          expr.iter.callee.kind === "Identifier" &&
          expr.iter.callee.name === "range"
        ) {
          compScope.vars.set(expr.target, JAVA_INT);
          const args = expr.iter.args;
          const start = args.length >= 2 ? this.emitExpr(args[0], scope, className) : "0";
          const stop =
            args.length === 1
              ? this.emitExpr(args[0], scope, className)
              : this.emitExpr(args[1], scope, className);
          streamPrefix = `IntStream.range(${start}, ${stop}).boxed()`;
        } else {
          const iterType = inferExprType(expr.iter, scope, this.ctx, className);
          if (iterType.kind === "list" || iterType.kind === "set") {
            compScope.vars.set(expr.target, iterType.elementType);
          }
          streamPrefix = `${this.emitExpr(expr.iter, scope, className)}.stream()`;
        }

        const filterParts = expr.ifs.map(
          (f) => `.filter(${expr.target} -> ${this.emitCondition(f, compScope, className)})`
        );
        const mapPart = `.map(${expr.target} -> ${this.emitExpr(expr.elt, compScope, className)})`;
        return `${streamPrefix}${filterParts.join("")}${mapPart}.collect(Collectors.toList())`;
      }

      case "Subscript": {
        const objCode = this.emitExpr(expr.object, scope, className);
        const objType = inferExprType(expr.object, scope, this.ctx, className);

        if (expr.index.kind === "Slice") {
          const lower = expr.index.lower
            ? this.emitExpr(expr.index.lower, scope, className)
            : "0";
          const lenCall = objType.kind === "string" ? `${objCode}.length()` : `${objCode}.size()`;
          const upper = expr.index.upper
            ? this.emitExpr(expr.index.upper, scope, className)
            : lenCall;
          if (objType.kind === "string") {
            return `${objCode}.substring(${lower}, ${upper})`;
          }
          this.usesUtil = true;
          return `new ArrayList<>(${objCode}.subList(${lower}, ${upper}))`;
        }

        let idxCode = this.emitExpr(expr.index, scope, className);
        const isNegativeLiteral =
          (expr.index.kind === "UnaryOp" && expr.index.op === "-") ||
          (expr.index.kind === "Literal" &&
            typeof expr.index.value === "number" &&
            expr.index.value < 0);

        if (isNegativeLiteral && objType.kind !== "map") {
          const lenCall = objType.kind === "string" ? `${objCode}.length()` : `${objCode}.size()`;
          idxCode = `${lenCall} + (${idxCode})`;
        }

        if (objType.kind === "string") {
          return `String.valueOf(${objCode}.charAt(${idxCode}))`;
        }
        return `${objCode}.get(${idxCode})`;
      }

      case "Attribute": {
        const objCode =
          expr.object.kind === "Identifier" && expr.object.name === "self"
            ? "this"
            : this.emitExpr(expr.object, scope, className);
        if (objCode === "math") {
          if (expr.attr === "pi") return "Math.PI";
          if (expr.attr === "e") return "Math.E";
        }
        return `${objCode}.${expr.attr}`;
      }

      case "Call":
        return this.emitCall(expr, scope, className);
    }
  }

  private emitCall(
    expr: Extract<ExpressionNode, { kind: "Call" }>,
    scope: TypeScope,
    className: string | undefined
  ): string {
    const args = expr.args.map((a) => this.emitExpr(a, scope, className));

    if (expr.callee.kind === "Identifier") {
      const name = expr.callee.name;

      if (this.ctx.classes.has(name)) {
        return `new ${name}(${args.join(", ")})`;
      }

      switch (name) {
        case "print": {
          if (args.length === 0) return "System.out.println()";
          if (args.length === 1) return `System.out.println(${args[0]})`;
          return `System.out.println(${args.join(' + " " + ')})`;
        }
        case "input": {
          this.usesScanner = true;
          this.usesUtil = true;
          return "_scanner.nextLine()";
        }
        case "len": {
          const arg0 = expr.args[0];
          if (!arg0) return "0";
          const argType = inferExprType(arg0, scope, this.ctx, className);
          if (argType.kind === "string") return `${args[0]}.length()`;
          return `${args[0]}.size()`;
        }
        case "int":
          return `Integer.parseInt(String.valueOf(${args[0] ?? "0"}))`;
        case "float":
          return `Double.parseDouble(String.valueOf(${args[0] ?? "0"}))`;
        case "str":
          return `String.valueOf(${args[0] ?? '""'})`;
        case "bool":
          return `Boolean.parseBoolean(String.valueOf(${args[0] ?? "false"}))`;
        case "abs":
          return `Math.abs(${args[0]})`;
        case "min":
          if (args.length === 1) {
            this.usesUtil = true;
            return `Collections.min(${args[0]})`;
          }
          return `Math.min(${args[0]}, ${args[1]})`;
        case "max":
          if (args.length === 1) {
            this.usesUtil = true;
            return `Collections.max(${args[0]})`;
          }
          return `Math.max(${args[0]}, ${args[1]})`;
        case "sum": {
          this.usesStream = true;
          return `${args[0]}.stream().mapToInt(Integer::intValue).sum()`;
        }
        case "sorted": {
          this.usesStream = true;
          this.usesUtil = true;
          return `${args[0]}.stream().sorted().collect(Collectors.toList())`;
        }
        case "list":
          this.usesUtil = true;
          return args.length > 0 ? `new ArrayList<>(${args[0]})` : "new ArrayList<>()";
        case "set":
          this.usesUtil = true;
          return args.length > 0 ? `new HashSet<>(${args[0]})` : "new HashSet<>()";
        case "dict":
          this.usesUtil = true;
          return args.length > 0 ? `new HashMap<>(${args[0]})` : "new HashMap<>()";
        case "isinstance":
          return `(${args[0]} instanceof ${args[1]})`;
        default:
          return `${name}(${args.join(", ")})`;
      }
    }

    if (expr.callee.kind === "Attribute") {
      const objNode = expr.callee.object;
      const method = expr.callee.attr;

      if (objNode.kind === "Identifier" && objNode.name === "math") {
        const mathMap: Record<string, string> = {
          sqrt: "Math.sqrt",
          pow: "Math.pow",
          floor: "Math.floor",
          ceil: "Math.ceil",
          sin: "Math.sin",
          cos: "Math.cos",
          tan: "Math.tan",
          log: "Math.log",
          log10: "Math.log10",
          fabs: "Math.abs",
        };
        if (mathMap[method]) {
          return `${mathMap[method]}(${args.join(", ")})`;
        }
      }

      const objCode =
        objNode.kind === "Identifier" && objNode.name === "self"
          ? "this"
          : this.emitExpr(objNode, scope, className);
      const objType = inferExprType(objNode, scope, this.ctx, className);

      // List methods
      if (objType.kind === "list") {
        switch (method) {
          case "append":
            return `${objCode}.add(${args.join(", ")})`;
          case "extend":
            return `${objCode}.addAll(${args.join(", ")})`;
          case "pop":
            return args.length === 0
              ? `${objCode}.remove(${objCode}.size() - 1)`
              : `${objCode}.remove(${args[0]})`;
          case "sort":
            this.usesUtil = true;
            return `Collections.sort(${objCode})`;
          case "reverse":
            this.usesUtil = true;
            return `Collections.reverse(${objCode})`;
          case "index":
            return `${objCode}.indexOf(${args[0]})`;
          case "count":
            this.usesUtil = true;
            return `Collections.frequency(${objCode}, ${args[0]})`;
        }
      }

      // Map methods
      if (objType.kind === "map") {
        switch (method) {
          case "get":
            return args.length === 2
              ? `${objCode}.getOrDefault(${args[0]}, ${args[1]})`
              : `${objCode}.get(${args[0]})`;
          case "keys":
            return `${objCode}.keySet()`;
          case "values":
            return `${objCode}.values()`;
          case "pop":
            return `${objCode}.remove(${args[0]})`;
        }
      }

      // String methods
      if (objType.kind === "string" || objNode.kind === "Literal") {
        switch (method) {
          case "lower":
            return `${objCode}.toLowerCase()`;
          case "upper":
            return `${objCode}.toUpperCase()`;
          case "strip":
            return `${objCode}.trim()`;
          case "startswith":
            return `${objCode}.startsWith(${args[0]})`;
          case "endswith":
            return `${objCode}.endsWith(${args[0]})`;
          case "find":
            return `${objCode}.indexOf(${args[0]})`;
          case "join":
            return `String.join(${objCode}, ${args[0]})`;
          case "split":
            this.usesUtil = true;
            if (args.length === 0) {
              return `Arrays.asList(${objCode}.trim().split("\\\\s+"))`;
            }
            this.usesPattern = true;
            return `Arrays.asList(${objCode}.split(Pattern.quote(${args[0]})))`;
        }
      }

      // Common fallbacks when type is unknown (e.g. .append -> .add)
      if (method === "append") return `${objCode}.add(${args.join(", ")})`;
      if (method === "lower") return `${objCode}.toLowerCase()`;
      if (method === "upper") return `${objCode}.toUpperCase()`;
      if (method === "strip") return `${objCode}.trim()`;

      return `${objCode}.${method}(${args.join(", ")})`;
    }

    return `${this.emitExpr(expr.callee, scope, className)}(${args.join(", ")})`;
  }
}
