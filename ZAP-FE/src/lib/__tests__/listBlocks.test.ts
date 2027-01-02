import assert from "node:assert/strict";
import { test } from "node:test";
import { splitLists } from "../listBlocks.ts";

test("text without a list stays exactly as it was", () => {
  const text = "\nFirst line.\n\n  Second - with a dash, 3 * 4 and -5.\n-7 is negative\n";
  assert.deepEqual(splitLists(text), [{ kind: "text", text }]);
});

test("points and steps become lists between paragraphs", () => {
  assert.deepEqual(splitLists("Why:\n\n- one\n  - under one\n• two\n\nThen:\n1. first\n2) second\n\nEnd."), [
    { kind: "text", text: "Why:" },
    { kind: "list", items: [
      { marker: "•", text: "one", depth: 0 },
      { marker: "•", text: "under one", depth: 1 },
      { marker: "•", text: "two", depth: 0 },
    ] },
    { kind: "text", text: "Then:" },
    { kind: "list", items: [
      { marker: "1.", text: "first", depth: 0 },
      { marker: "2)", text: "second", depth: 0 },
    ] },
    { kind: "text", text: "End." },
  ]);
});

test("bold lines and star patterns are not points", () => {
  for (const text of ["**Idea**\ntext", "*\n* *\n* * *"]) {
    assert.deepEqual(splitLists(text), [{ kind: "text", text }]);
  }
});
