import type {
  ExpressionNode,
  FunctionDefStmt,
  JavaType,
  StatementNode,
  TypeAnnotationNode,
} from "./types.ts";

export const JAVA_INT: JavaType = { kind: "primitive", name: "int" };
export const JAVA_DOUBLE: JavaType = { kind: "primitive", name: "double" };
export const JAVA_BOOL: JavaType = { kind: "primitive", name: "boolean" };
export const JAVA_CHAR: JavaType = { kind: "primitive", name: "char" };
export const JAVA_VOID: JavaType = { kind: "void" };
export const JAVA_STRING: JavaType = { kind: "string" };
export const JAVA_OBJECT: JavaType = { kind: "object" };
export const JAVA_UNKNOWN: JavaType = { kind: "unknown" };

export function javaTypeToString(t: JavaType, boxed = false): string {
  switch (t.kind) {
    case "primitive":
      if (!boxed) return t.name;
      switch (t.name) {
        case "int":
          return "Integer";
        case "double":
          return "Double";
        case "boolean":
          return "Boolean";
        case "char":
          return "Character";
      }
      break;
    case "void":
      return boxed ? "Void" : "void";
    case "string":
      return "String";
    case "list":
      return `List<${javaTypeToString(t.elementType, true)}>`;
    case "map":
      return `Map<${javaTypeToString(t.keyType, true)}, ${javaTypeToString(t.valueType, true)}>`;
    case "set":
      return `Set<${javaTypeToString(t.elementType, true)}>`;
    case "class":
      return t.name;
    case "object":
    case "unknown":
      return "Object";
  }
}

export function isNumericType(t: JavaType): boolean {
  return (
    t.kind === "primitive" &&
    (t.name === "int" || t.name === "double" || t.name === "char")
  );
}

export function isPrimitiveType(t: JavaType): boolean {
  return t.kind === "primitive";
}

export function unifyTypes(a: JavaType, b: JavaType): JavaType {
  if (a.kind === "unknown") return b;
  if (b.kind === "unknown") return a;
  if (a.kind === "object" || b.kind === "object") return JAVA_OBJECT;

  if (a.kind === "primitive" && b.kind === "primitive") {
    if (a.name === b.name) return a;
    if (
      (a.name === "int" && b.name === "double") ||
      (a.name === "double" && b.name === "int")
    ) {
      return JAVA_DOUBLE;
    }
    return JAVA_OBJECT;
  }

  if (a.kind === "string" && b.kind === "string") return JAVA_STRING;
  if (a.kind === "void" && b.kind === "void") return JAVA_VOID;
  if (a.kind === "class" && b.kind === "class" && a.name === b.name) return a;

  if (a.kind === "list" && b.kind === "list") {
    return { kind: "list", elementType: unifyTypes(a.elementType, b.elementType) };
  }
  if (a.kind === "set" && b.kind === "set") {
    return { kind: "set", elementType: unifyTypes(a.elementType, b.elementType) };
  }
  if (a.kind === "map" && b.kind === "map") {
    return {
      kind: "map",
      keyType: unifyTypes(a.keyType, b.keyType),
      valueType: unifyTypes(a.valueType, b.valueType),
    };
  }

  return JAVA_OBJECT;
}

export function mapAnnotationToJavaType(
  ann: TypeAnnotationNode | undefined
): JavaType {
  if (!ann) return JAVA_UNKNOWN;
  const base = ann.name.replace(/^typing\./, "");
  switch (base) {
    case "int":
      return JAVA_INT;
    case "float":
      return JAVA_DOUBLE;
    case "str":
      return JAVA_STRING;
    case "bool":
      return JAVA_BOOL;
    case "None":
      return JAVA_VOID;
    case "Any":
      return JAVA_OBJECT;
    case "list":
    case "List":
    case "Sequence":
      return {
        kind: "list",
        elementType: ann.args[0]
          ? mapAnnotationToJavaType(ann.args[0])
          : JAVA_OBJECT,
      };
    case "set":
    case "Set":
      return {
        kind: "set",
        elementType: ann.args[0]
          ? mapAnnotationToJavaType(ann.args[0])
          : JAVA_OBJECT,
      };
    case "dict":
    case "Dict":
      return {
        kind: "map",
        keyType: ann.args[0]
          ? mapAnnotationToJavaType(ann.args[0])
          : JAVA_OBJECT,
        valueType: ann.args[1]
          ? mapAnnotationToJavaType(ann.args[1])
          : JAVA_OBJECT,
      };
    case "Optional":
      return ann.args[0]
        ? mapAnnotationToJavaType(ann.args[0])
        : JAVA_OBJECT;
    default:
      return { kind: "class", name: base };
  }
}

export interface TypeScope {
  parent?: TypeScope;
  vars: Map<string, JavaType>;
}

export function createScope(parent?: TypeScope): TypeScope {
  return { parent, vars: new Map() };
}

export function lookupVar(scope: TypeScope, name: string): JavaType | undefined {
  let curr: TypeScope | undefined = scope;
  while (curr) {
    const found = curr.vars.get(name);
    if (found) return found;
    curr = curr.parent;
  }
  return undefined;
}

export function hasVarInCurrentScope(scope: TypeScope, name: string): boolean {
  return scope.vars.has(name);
}

export interface TypeContext {
  classes: Set<string>;
  classFields: Map<string, Map<string, JavaType>>;
  classMethods: Map<string, Map<string, JavaType>>;
  functions: Map<string, JavaType>;
}

export function inferExprType(
  expr: ExpressionNode,
  scope: TypeScope,
  ctx: TypeContext,
  currentClass?: string
): JavaType {
  switch (expr.kind) {
    case "Literal":
      switch (expr.valueType) {
        case "int":
          return JAVA_INT;
        case "float":
          return JAVA_DOUBLE;
        case "str":
          return JAVA_STRING;
        case "bool":
          return JAVA_BOOL;
        case "none":
          return JAVA_UNKNOWN;
      }
      break;
    case "FString":
      return JAVA_STRING;
    case "Identifier": {
      if (expr.name === "self" && currentClass) {
        return { kind: "class", name: currentClass };
      }
      return lookupVar(scope, expr.name) ?? JAVA_UNKNOWN;
    }
    case "UnaryOp":
      if (expr.op === "not") return JAVA_BOOL;
      return inferExprType(expr.operand, scope, ctx, currentClass);
    case "BoolOp":
    case "Compare":
      return JAVA_BOOL;
    case "BinaryOp": {
      const lt = inferExprType(expr.left, scope, ctx, currentClass);
      const rt = inferExprType(expr.right, scope, ctx, currentClass);
      if (expr.op === "/") return JAVA_DOUBLE;
      if (expr.op === "//") {
        if (lt.kind === "primitive" && lt.name === "double") return JAVA_DOUBLE;
        if (rt.kind === "primitive" && rt.name === "double") return JAVA_DOUBLE;
        return JAVA_INT;
      }
      if (expr.op === "+") {
        if (lt.kind === "string" || rt.kind === "string") return JAVA_STRING;
        if (lt.kind === "list") return lt;
      }
      if (expr.op === "**") {
        if (
          lt.kind === "primitive" &&
          lt.name === "int" &&
          rt.kind === "primitive" &&
          rt.name === "int"
        ) {
          return JAVA_INT;
        }
        return JAVA_DOUBLE;
      }
      return unifyTypes(lt, rt);
    }
    case "Ternary":
      return unifyTypes(
        inferExprType(expr.body, scope, ctx, currentClass),
        inferExprType(expr.orelse, scope, ctx, currentClass)
      );
    case "List": {
      if (expr.elements.length === 0) {
        return { kind: "list", elementType: JAVA_OBJECT };
      }
      let elem = inferExprType(expr.elements[0], scope, ctx, currentClass);
      for (let i = 1; i < expr.elements.length; i++) {
        elem = unifyTypes(
          elem,
          inferExprType(expr.elements[i], scope, ctx, currentClass)
        );
      }
      if (elem.kind === "unknown") elem = JAVA_OBJECT;
      return { kind: "list", elementType: elem };
    }
    case "Set": {
      if (expr.elements.length === 0) {
        return { kind: "set", elementType: JAVA_OBJECT };
      }
      let elem = inferExprType(expr.elements[0], scope, ctx, currentClass);
      for (let i = 1; i < expr.elements.length; i++) {
        elem = unifyTypes(
          elem,
          inferExprType(expr.elements[i], scope, ctx, currentClass)
        );
      }
      if (elem.kind === "unknown") elem = JAVA_OBJECT;
      return { kind: "set", elementType: elem };
    }
    case "Dict": {
      if (expr.entries.length === 0) {
        return { kind: "map", keyType: JAVA_OBJECT, valueType: JAVA_OBJECT };
      }
      let kt = inferExprType(expr.entries[0].key, scope, ctx, currentClass);
      let vt = inferExprType(expr.entries[0].value, scope, ctx, currentClass);
      for (let i = 1; i < expr.entries.length; i++) {
        kt = unifyTypes(kt, inferExprType(expr.entries[i].key, scope, ctx, currentClass));
        vt = unifyTypes(vt, inferExprType(expr.entries[i].value, scope, ctx, currentClass));
      }
      if (kt.kind === "unknown") kt = JAVA_OBJECT;
      if (vt.kind === "unknown") vt = JAVA_OBJECT;
      return { kind: "map", keyType: kt, valueType: vt };
    }
    case "Tuple":
      return { kind: "list", elementType: JAVA_OBJECT };
    case "ListComp": {
      const compScope = createScope(scope);
      const iterType = inferExprType(expr.iter, scope, ctx, currentClass);
      if (iterType.kind === "list" || iterType.kind === "set") {
        compScope.vars.set(expr.target, iterType.elementType);
      } else if (
        expr.iter.kind === "Call" &&
        expr.iter.callee.kind === "Identifier" &&
        expr.iter.callee.name === "range"
      ) {
        compScope.vars.set(expr.target, JAVA_INT);
      }
      let eltType = inferExprType(expr.elt, compScope, ctx, currentClass);
      if (eltType.kind === "unknown") eltType = JAVA_OBJECT;
      return { kind: "list", elementType: eltType };
    }
    case "Subscript": {
      const objType = inferExprType(expr.object, scope, ctx, currentClass);
      if (expr.index.kind === "Slice") {
        return objType;
      }
      if (objType.kind === "list") return objType.elementType;
      if (objType.kind === "map") return objType.valueType;
      if (objType.kind === "string") return JAVA_STRING;
      return JAVA_UNKNOWN;
    }
    case "Attribute": {
      if (
        expr.object.kind === "Identifier" &&
        expr.object.name === "self" &&
        currentClass
      ) {
        const fields = ctx.classFields.get(currentClass);
        const found = fields?.get(expr.attr);
        if (found) return found;
      }
      const objType = inferExprType(expr.object, scope, ctx, currentClass);
      if (objType.kind === "class") {
        const fields = ctx.classFields.get(objType.name);
        const found = fields?.get(expr.attr);
        if (found) return found;
      }
      return JAVA_UNKNOWN;
    }
    case "Call": {
      if (expr.callee.kind === "Identifier") {
        const name = expr.callee.name;
        if (ctx.classes.has(name)) {
          return { kind: "class", name };
        }
        switch (name) {
          case "len":
          case "int":
            return JAVA_INT;
          case "float":
            return JAVA_DOUBLE;
          case "str":
          case "input":
            return JAVA_STRING;
          case "bool":
            return JAVA_BOOL;
          case "abs":
            return expr.args[0]
              ? inferExprType(expr.args[0], scope, ctx, currentClass)
              : JAVA_INT;
          case "min":
          case "max":
            if (expr.args.length === 1) {
              const argT = inferExprType(expr.args[0], scope, ctx, currentClass);
              if (argT.kind === "list" || argT.kind === "set") {
                return argT.elementType;
              }
            }
            return expr.args[0]
              ? inferExprType(expr.args[0], scope, ctx, currentClass)
              : JAVA_INT;
          case "sum": {
            const argT = expr.args[0]
              ? inferExprType(expr.args[0], scope, ctx, currentClass)
              : JAVA_UNKNOWN;
            if (argT.kind === "list" || argT.kind === "set") {
              return argT.elementType;
            }
            return JAVA_INT;
          }
          case "list":
            return { kind: "list", elementType: JAVA_OBJECT };
          case "dict":
            return { kind: "map", keyType: JAVA_OBJECT, valueType: JAVA_OBJECT };
          case "set":
            return { kind: "set", elementType: JAVA_OBJECT };
          case "sorted":
            return expr.args[0]
              ? inferExprType(expr.args[0], scope, ctx, currentClass)
              : { kind: "list", elementType: JAVA_OBJECT };
        }
        const fnRet = ctx.functions.get(name);
        if (fnRet) return fnRet;
        if (currentClass) {
          const mRet = ctx.classMethods.get(currentClass)?.get(name);
          if (mRet) return mRet;
        }
      } else if (expr.callee.kind === "Attribute") {
        const objType = inferExprType(expr.callee.object, scope, ctx, currentClass);
        const method = expr.callee.attr;
        if (objType.kind === "string") {
          if (
            method === "lower" ||
            method === "upper" ||
            method === "strip" ||
            method === "replace" ||
            method === "join"
          ) {
            return JAVA_STRING;
          }
          if (method === "split") {
            return { kind: "list", elementType: JAVA_STRING };
          }
          if (method === "startswith" || method === "endswith") {
            return JAVA_BOOL;
          }
          if (method === "find" || method === "index" || method === "count") {
            return JAVA_INT;
          }
        }
        if (objType.kind === "list" && method === "pop") {
          return objType.elementType;
        }
        if (objType.kind === "map") {
          if (method === "get") return objType.valueType;
          if (method === "keys") return { kind: "set", elementType: objType.keyType };
        }
        if (objType.kind === "class") {
          const mRet = ctx.classMethods.get(objType.name)?.get(method);
          if (mRet) return mRet;
        }
      }
      return JAVA_UNKNOWN;
    }
  }
}

export function inferFunctionReturnType(
  fn: FunctionDefStmt,
  fnScope: TypeScope,
  ctx: TypeContext,
  currentClass?: string
): JavaType {
  if (fn.returnAnnotation) {
    return mapAnnotationToJavaType(fn.returnAnnotation);
  }
  const returns: JavaType[] = [];
  const visit = (stmts: StatementNode[]) => {
    for (const s of stmts) {
      if (s.kind === "Return") {
        if (s.value) {
          returns.push(inferExprType(s.value, fnScope, ctx, currentClass));
        }
      } else if (s.kind === "If") {
        visit(s.body);
        for (const el of s.elifs) visit(el.body);
        visit(s.orelse);
      } else if (s.kind === "While" || s.kind === "For") {
        visit(s.body);
      } else if (s.kind === "Try") {
        visit(s.body);
        for (const h of s.handlers) visit(h.body);
        visit(s.orelse);
        visit(s.finalbody);
      }
    }
  };
  visit(fn.body);
  if (returns.length === 0) return JAVA_VOID;
  let acc = returns[0];
  for (let i = 1; i < returns.length; i++) {
    acc = unifyTypes(acc, returns[i]);
  }
  return acc.kind === "unknown" ? JAVA_OBJECT : acc;
}
