import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const nextConfig = require("../../../next.config.js");

test("legacy routes redirect to their current admin pages", async () => {
  const redirects = await nextConfig.redirects();
  const bySource = new Map(redirects.map((r: { source: string; destination: string }) => [r.source, r.destination]));

  assert.equal(bySource.get("/faculty/questions/new"), "/admin/questions?new=1");
  assert.equal(bySource.get("/faculty/questions"), "/admin/questions");
  assert.equal(bySource.get("/admin/studio/attendance"), "/admin/attendance");
  assert.equal(bySource.get("/admin/studio/mcq"), "/admin/mcq");
  assert.equal(bySource.get("/admin/studio/coding"), "/admin/questions");
  assert.equal(bySource.get("/admin/studio/contests"), "/admin/contests");
  assert.equal(bySource.get("/admin/studio"), "/admin/questions");
  assert.equal(bySource.get("/admin/dashboard/users"), "/admin/users");
  assert.equal(bySource.get("/admin/dashboard/contests"), "/admin/contests/analytics");
  assert.equal(bySource.get("/admin/dashboard"), "/admin/users");
  assert.equal(redirects.length, 10);
});
