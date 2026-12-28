import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = path.resolve(__dirname, "../..");

const ALLOWED_FETCH_FILES = new Set([
  path.join(SRC_ROOT, "lib", "apiClient.ts"),
  // Temporary until Task 3 removes the load test page.
  path.join(SRC_ROOT, "lib", "load-test", "runner.ts"),
]);

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test("raw fetch() is only called inside apiClient.ts (and legacy load-test runner)", () => {
  const offenders: string[] = [];
  for (const file of walkFiles(SRC_ROOT)) {
    if (ALLOWED_FETCH_FILES.has(file)) continue;
    const content = fs.readFileSync(file, "utf8");
    if (/\bfetch\s*\(/.test(content)) {
      offenders.push(path.relative(SRC_ROOT, file));
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `Found raw fetch() outside apiClient.ts: ${offenders.join(", ")}`
  );
});
