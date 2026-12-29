import assert from "node:assert/strict";
import test from "node:test";
import { buildLoginHref, sanitizeNextPath } from "../authRedirect.ts";

test("allows normal relative paths with query and hash", () => {
  assert.equal(sanitizeNextPath("/"), "/");
  assert.equal(sanitizeNextPath("/contests"), "/contests");
  assert.equal(sanitizeNextPath("/?tab=contest&problem=two-sum"), "/?tab=contest&problem=two-sum");
  assert.equal(sanitizeNextPath("/contest/weekly-1#coding"), "/contest/weekly-1#coding");
  assert.equal(sanitizeNextPath("/admin/questions?status=DRAFT"), "/admin/questions?status=DRAFT");
});

test("rejects external, protocol-relative, and backslash URLs", () => {
  assert.equal(sanitizeNextPath("//evil.com"), "/");
  assert.equal(sanitizeNextPath("//evil.com/path"), "/");
  assert.equal(sanitizeNextPath("https://evil.com"), "/");
  assert.equal(sanitizeNextPath("http://evil.com/login"), "/");
  assert.equal(sanitizeNextPath("javascript:alert(1)"), "/");
  assert.equal(sanitizeNextPath("/\\evil.com"), "/");
  assert.equal(sanitizeNextPath("\\evil.com"), "/");
  assert.equal(sanitizeNextPath("contests"), "/");
});

test("handles empty and whitespace inputs", () => {
  assert.equal(sanitizeNextPath(""), "/");
  assert.equal(sanitizeNextPath("   "), "/");
  assert.equal(sanitizeNextPath(null), "/");
  assert.equal(sanitizeNextPath(undefined), "/");
  assert.equal(sanitizeNextPath("/foo\r\nbar"), "/");
});

test("rejects /login paths to prevent post-login redirect loops", () => {
  assert.equal(sanitizeNextPath("/login"), "/");
  assert.equal(sanitizeNextPath("/login/"), "/");
  assert.equal(sanitizeNextPath("/login?next=%2Fadmin"), "/");
  assert.equal(sanitizeNextPath("/login#top"), "/");
  assert.equal(sanitizeNextPath("/login-help"), "/login-help");
  assert.equal(buildLoginHref("/login"), "/login");
  assert.equal(buildLoginHref("/login?next=%2Fadmin"), "/login");
});

test("buildLoginHref omits next for root and encodes relative paths", () => {
  assert.equal(buildLoginHref("/"), "/login");
  assert.equal(buildLoginHref("https://evil.com"), "/login");
  assert.equal(buildLoginHref("/contests?a=1"), "/login?next=%2Fcontests%3Fa%3D1");
});
