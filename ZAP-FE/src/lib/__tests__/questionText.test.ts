import assert from "node:assert/strict";
import { test } from "node:test";
import { parsePicture, splitQuestionText } from "../questionText.ts";

const PICTURE = "![Two gates](data:image/svg+xml;base64,PHN2Zz4+/a=)";

test("a picture on its own line is cut out of the text", () => {
  const parts = splitQuestionText(`Before.\n\n${PICTURE}\n\nAfter.`);
  assert.deepEqual(parts, ["Before.\n\n", PICTURE, "\n\nAfter."]);
  assert.deepEqual(parsePicture(parts[1]), { alt: "Two gates", src: "data:image/svg+xml;base64,PHN2Zz4+/a=" });
});

test("code blocks stay whole, also with a picture line inside", () => {
  const code = "```\n![a](https://example.com/a.png)\n```";
  assert.deepEqual(splitQuestionText(`x\n${code}\ny`), ["x\n", code, "\ny"]);
});

test("text without blocks or pictures stays one part", () => {
  const text = "Use arr[0](1) and !x.\nSee ![a](https://example.com/a.png) here.";
  assert.deepEqual(splitQuestionText(text), [text]);
});

test("only picture addresses are shown", () => {
  for (const src of ["https://example.com/a.png", "/images/a.jpg"]) assert.equal(parsePicture(`![a](${src})`)?.src, src);
  for (const src of ["javascript:x", "data:text/html,x", "//example.com/a.png"]) assert.equal(parsePicture(`![a](${src})`), null);
});
