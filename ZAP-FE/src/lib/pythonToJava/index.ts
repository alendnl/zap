import { JavaGenerator } from "./generator.ts";
import { tokenizePython } from "./lexer.ts";
import { PythonParser } from "./parser.ts";
import { TranspileError, type TranspileResult } from "./types.ts";

export type {
  TranspileErrorInfo,
  TranspileErrorKind,
  TranspileResult,
} from "./types.ts";

/**
 * Frontend-only Python-to-Java transpilation entry point.
 * Tokenizes Python source, parses it into an AST, infers types,
 * and generates equivalent Java source code or structured errors.
 */
export function transpilePythonToJava(source: string): TranspileResult {
  const start =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  const elapsed = () =>
    Math.max(
      0,
      Math.round(
        ((typeof performance !== "undefined" ? performance.now() : Date.now()) -
          start) *
          100
      ) / 100
    );

  const trimmed = source.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: {
        kind: "SyntaxError",
        message: "Editor is empty. Enter Python code to convert to Java.",
        line: 1,
        column: 1,
      },
      durationMs: elapsed(),
    };
  }

  try {
    const tokens = tokenizePython(source);
    const parser = new PythonParser(tokens);
    const ast = parser.parseProgram();
    const generator = new JavaGenerator();
    const { javaCode, warnings } = generator.generate(ast);

    return {
      ok: true,
      javaCode,
      warnings,
      astNodeCount: parser.nodeCount,
      durationMs: elapsed(),
    };
  } catch (err: unknown) {
    const lines = source.replace(/\r\n?/g, "\n").split("\n");
    if (err instanceof TranspileError) {
      return {
        ok: false,
        error: {
          kind: err.kind,
          message: err.message,
          line: err.line,
          column: err.column,
          sourceLine: lines[err.line - 1],
        },
        durationMs: elapsed(),
      };
    }

    return {
      ok: false,
      error: {
        kind: "TranspileError",
        message:
          err instanceof Error ? err.message : "Unexpected transpilation error",
        line: 1,
        column: 1,
      },
      durationMs: elapsed(),
    };
  }
}
