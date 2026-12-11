import { TranspileError, type Token } from "./types.ts";

const KEYWORDS = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);

const THREE_CHAR_OPS = new Set(["//=", "**=", "<<=", ">>="]);
const TWO_CHAR_OPS = new Set([
  "==",
  "!=",
  "<=",
  ">=",
  "//",
  "**",
  "<<",
  ">>",
  "+=",
  "-=",
  "*=",
  "/=",
  "%=",
  "&=",
  "|=",
  "^=",
  "->",
  ":=",
]);
const SINGLE_CHAR_OPS = new Set([
  "+",
  "-",
  "*",
  "/",
  "%",
  "<",
  ">",
  "=",
  "&",
  "|",
  "^",
  "~",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  ",",
  ":",
  ".",
  ";",
  "@",
]);

function isIdentStart(ch: string): boolean {
  return (
    (ch >= "a" && ch <= "z") ||
    (ch >= "A" && ch <= "Z") ||
    ch === "_"
  );
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isHexDigit(ch: string): boolean {
  return (
    isDigit(ch) ||
    (ch >= "a" && ch <= "f") ||
    (ch >= "A" && ch <= "F")
  );
}

export function tokenizePython(source: string): Token[] {
  const normalized = source.replace(/\r\n?/g, "\n");
  const tokens: Token[] = [];
  const indentStack: number[] = [0];

  let pos = 0;
  let line = 1;
  let col = 1;
  let atLineStart = true;
  let parenDepth = 0;

  const len = normalized.length;

  const advance = (count = 1): string => {
    let out = "";
    for (let i = 0; i < count && pos < len; i++) {
      const ch = normalized[pos];
      out += ch;
      pos++;
      if (ch === "\n") {
        line++;
        col = 1;
      } else {
        col++;
      }
    }
    return out;
  };

  const peek = (offset = 0): string =>
    pos + offset < len ? normalized[pos + offset] : "";

  const readString = (
    quote: string,
    isTriple: boolean,
    isRaw: boolean,
    isFString: boolean,
    startLine: number,
    startCol: number
  ): Token => {
    let value = "";
    while (pos < len) {
      if (isTriple) {
        if (
          peek(0) === quote &&
          peek(1) === quote &&
          peek(2) === quote
        ) {
          advance(3);
          return {
            type: isFString ? "FSTRING" : "STRING",
            value,
            line: startLine,
            column: startCol,
          };
        }
      } else {
        if (peek(0) === quote) {
          advance(1);
          return {
            type: isFString ? "FSTRING" : "STRING",
            value,
            line: startLine,
            column: startCol,
          };
        }
        if (peek(0) === "\n") {
          throw new TranspileError(
            "SyntaxError",
            "Unterminated string literal",
            startLine,
            startCol
          );
        }
      }

      if (peek(0) === "\\") {
        advance(1);
        if (pos >= len) {
          throw new TranspileError(
            "SyntaxError",
            "Unterminated escape sequence in string literal",
            startLine,
            startCol
          );
        }
        const esc = advance(1);
        if (isRaw) {
          value += "\\" + esc;
        } else {
          switch (esc) {
            case "n":
              value += "\n";
              break;
            case "t":
              value += "\t";
              break;
            case "r":
              value += "\r";
              break;
            case "\\":
              value += "\\";
              break;
            case "'":
              value += "'";
              break;
            case '"':
              value += '"';
              break;
            case "0":
              value += "\0";
              break;
            case "\n":
              // Line continuation inside string
              break;
            default:
              value += "\\" + esc;
              break;
          }
        }
      } else {
        value += advance(1);
      }
    }

    throw new TranspileError(
      "SyntaxError",
      "Unterminated string literal (reached end of file)",
      startLine,
      startCol
    );
  };

  while (pos < len) {
    if (atLineStart && parenDepth === 0) {
      let indent = 0;
      const lineStartPos = pos;
      let hasTab = false;
      let hasSpace = false;

      while (pos < len && (peek() === " " || peek() === "\t")) {
        if (peek() === "\t") {
          hasTab = true;
          indent += 4;
        } else {
          hasSpace = true;
          indent += 1;
        }
        advance(1);
      }

      // Skip blank lines and comment-only lines
      if (peek() === "\n") {
        advance(1);
        continue;
      }
      if (peek() === "#") {
        while (pos < len && peek() !== "\n") advance(1);
        if (peek() === "\n") advance(1);
        continue;
      }
      if (pos >= len) {
        break;
      }

      if (hasTab && hasSpace) {
        throw new TranspileError(
          "IndentationError",
          "Inconsistent use of tabs and spaces in indentation",
          line,
          1
        );
      }

      const currentIndent = indentStack[indentStack.length - 1];
      if (indent > currentIndent) {
        indentStack.push(indent);
        tokens.push({
          type: "INDENT",
          value: "",
          line,
          column: 1,
        });
      } else if (indent < currentIndent) {
        while (
          indentStack.length > 1 &&
          indentStack[indentStack.length - 1] > indent
        ) {
          indentStack.pop();
          tokens.push({
            type: "DEDENT",
            value: "",
            line,
            column: 1,
          });
        }
        if (indentStack[indentStack.length - 1] !== indent) {
          throw new TranspileError(
            "IndentationError",
            `Unindent does not match any outer indentation level (col ${pos - lineStartPos + 1})`,
            line,
            1
          );
        }
      }

      atLineStart = false;
    }

    const ch = peek();
    if (!ch) break;

    // Spaces/tabs mid-line
    if (ch === " " || ch === "\t") {
      advance(1);
      continue;
    }

    // Explicit line continuation
    if (ch === "\\") {
      if (peek(1) === "\n") {
        advance(2);
        continue;
      }
      throw new TranspileError(
        "SyntaxError",
        "Unexpected character after line continuation character",
        line,
        col
      );
    }

    // Comments
    if (ch === "#") {
      while (pos < len && peek() !== "\n") advance(1);
      continue;
    }

    // Newline
    if (ch === "\n") {
      const nlLine = line;
      const nlCol = col;
      advance(1);
      if (parenDepth === 0) {
        if (
          tokens.length > 0 &&
          tokens[tokens.length - 1].type !== "NEWLINE" &&
          tokens[tokens.length - 1].type !== "INDENT"
        ) {
          tokens.push({
            type: "NEWLINE",
            value: "\n",
            line: nlLine,
            column: nlCol,
          });
        }
        atLineStart = true;
      }
      continue;
    }

    // String prefixes (f, r, b, u, fr, rf)
    const lower0 = ch.toLowerCase();
    const lower1 = peek(1).toLowerCase();
    const nextQuote1 = peek(1);
    const nextQuote2 = peek(2);

    if (
      (lower0 === "f" || lower0 === "r" || lower0 === "u") &&
      (nextQuote1 === "'" || nextQuote1 === '"')
    ) {
      const startLine = line;
      const startCol = col;
      advance(1);
      const quote = advance(1);
      const isTriple = peek(0) === quote && peek(1) === quote;
      if (isTriple) advance(2);
      tokens.push(
        readString(
          quote,
          isTriple,
          lower0 === "r",
          lower0 === "f",
          startLine,
          startCol
        )
      );
      continue;
    }

    if (
      ((lower0 === "f" && lower1 === "r") ||
        (lower0 === "r" && lower1 === "f")) &&
      (nextQuote2 === "'" || nextQuote2 === '"')
    ) {
      const startLine = line;
      const startCol = col;
      advance(2);
      const quote = advance(1);
      const isTriple = peek(0) === quote && peek(1) === quote;
      if (isTriple) advance(2);
      tokens.push(readString(quote, isTriple, true, true, startLine, startCol));
      continue;
    }

    // Plain string literals
    if (ch === "'" || ch === '"') {
      const startLine = line;
      const startCol = col;
      const quote = advance(1);
      const isTriple = peek(0) === quote && peek(1) === quote;
      if (isTriple) advance(2);
      tokens.push(
        readString(quote, isTriple, false, false, startLine, startCol)
      );
      continue;
    }

    // Numbers (including .5 floats)
    if (isDigit(ch) || (ch === "." && isDigit(peek(1)))) {
      const startLine = line;
      const startCol = col;
      let numStr = "";
      let isFloat = false;

      if (ch === "0" && (peek(1) === "x" || peek(1) === "X")) {
        numStr += advance(2);
        while (isHexDigit(peek()) || peek() === "_") {
          const c = advance(1);
          if (c !== "_") numStr += c;
        }
      } else if (ch === "0" && (peek(1) === "b" || peek(1) === "B")) {
        numStr += advance(2);
        while (peek() === "0" || peek() === "1" || peek() === "_") {
          const c = advance(1);
          if (c !== "_") numStr += c;
        }
      } else {
        while (isDigit(peek()) || peek() === "_") {
          const c = advance(1);
          if (c !== "_") numStr += c;
        }
        if (peek() === "." && peek(1) !== ".") {
          isFloat = true;
          numStr += advance(1);
          while (isDigit(peek()) || peek() === "_") {
            const c = advance(1);
            if (c !== "_") numStr += c;
          }
        }
        if (peek() === "e" || peek() === "E") {
          isFloat = true;
          numStr += advance(1);
          if (peek() === "+" || peek() === "-") {
            numStr += advance(1);
          }
          if (!isDigit(peek())) {
            throw new TranspileError(
              "SyntaxError",
              "Invalid scientific notation number literal",
              startLine,
              startCol
            );
          }
          while (isDigit(peek()) || peek() === "_") {
            const c = advance(1);
            if (c !== "_") numStr += c;
          }
        }
      }

      tokens.push({
        type: "NUMBER",
        value: numStr,
        line: startLine,
        column: startCol,
        isFloat,
      });
      continue;
    }

    // Identifiers and keywords
    if (isIdentStart(ch)) {
      const startLine = line;
      const startCol = col;
      let ident = "";
      while (isIdentPart(peek())) {
        ident += advance(1);
      }
      tokens.push({
        type: KEYWORDS.has(ident) ? "KEYWORD" : "IDENT",
        value: ident,
        line: startLine,
        column: startCol,
      });
      continue;
    }

    // Operators (3-char, 2-char, 1-char)
    const three = ch + peek(1) + peek(2);
    if (THREE_CHAR_OPS.has(three)) {
      const startLine = line;
      const startCol = col;
      advance(3);
      tokens.push({ type: "OP", value: three, line: startLine, column: startCol });
      continue;
    }

    const two = ch + peek(1);
    if (TWO_CHAR_OPS.has(two)) {
      const startLine = line;
      const startCol = col;
      advance(2);
      tokens.push({ type: "OP", value: two, line: startLine, column: startCol });
      continue;
    }

    if (SINGLE_CHAR_OPS.has(ch)) {
      const startLine = line;
      const startCol = col;
      advance(1);
      if (ch === "(" || ch === "[" || ch === "{") parenDepth++;
      else if (ch === ")" || ch === "]" || ch === "}") {
        parenDepth = Math.max(0, parenDepth - 1);
      }
      tokens.push({ type: "OP", value: ch, line: startLine, column: startCol });
      continue;
    }

    throw new TranspileError(
      "SyntaxError",
      `Unexpected character '${ch}'`,
      line,
      col
    );
  }

  if (parenDepth > 0) {
    throw new TranspileError(
      "SyntaxError",
      "Unclosed parenthesis, bracket, or brace",
      line,
      col
    );
  }

  if (
    tokens.length > 0 &&
    tokens[tokens.length - 1].type !== "NEWLINE" &&
    tokens[tokens.length - 1].type !== "DEDENT"
  ) {
    tokens.push({ type: "NEWLINE", value: "\n", line, column: col });
  }

  while (indentStack.length > 1) {
    indentStack.pop();
    tokens.push({ type: "DEDENT", value: "", line, column: 1 });
  }

  tokens.push({ type: "EOF", value: "", line, column: col });
  return tokens;
}
