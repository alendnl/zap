import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { escapeCsvCell } from "../csv.ts";

describe("escapeCsvCell", () => {
  it("quotes plain text and escapes embedded double quotes", () => {
    assert.equal(escapeCsvCell("Alice"), '"Alice"');
    assert.equal(escapeCsvCell('He said "hi"'), '"He said ""hi"""');
    assert.equal(escapeCsvCell("a,b\nc"), '"a,b\nc"');
  });

  it("prefixes cells starting with formula characters with a single quote", () => {
    assert.equal(escapeCsvCell("=SUM(A1:A2)"), `"'=SUM(A1:A2)"`);
    assert.equal(escapeCsvCell("+12345"), `"'+12345"`);
    assert.equal(escapeCsvCell("-42"), `"'-42"`);
    assert.equal(escapeCsvCell("@cmd"), `"'@cmd"`);
  });

  it("leaves formula characters inside normal strings untouched", () => {
    assert.equal(escapeCsvCell("alice@example.com"), '"alice@example.com"');
    assert.equal(escapeCsvCell("C++ Track"), '"C++ Track"');
    assert.equal(escapeCsvCell("STU-001"), '"STU-001"');
  });
});
