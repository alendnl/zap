import test from "node:test";
import assert from "node:assert/strict";
import {
  testsToSend,
  type EditedTestSnapshot,
  type SavedTestSnapshot,
} from "../testsToSend.ts";

const savedUnloaded = (id: string, visibility: "PUBLIC" | "HIDDEN" = "PUBLIC", enabled = true): SavedTestSnapshot => ({
  id,
  visibility,
  enabled,
  loaded: false,
});

const savedLoaded = (
  id: string,
  input: string,
  expectedOutput: string,
  visibility: "PUBLIC" | "HIDDEN" = "HIDDEN",
  enabled = true
): SavedTestSnapshot => ({
  id,
  visibility,
  enabled,
  input,
  expectedOutput,
  loaded: true,
});

const edited = (
  id: string,
  input = "",
  expectedOutput = "",
  visibility: "PUBLIC" | "HIDDEN" = "PUBLIC",
  enabled = true,
  loaded = false
): EditedTestSnapshot => ({
  id,
  visibility,
  enabled,
  input,
  expectedOutput,
  loaded,
});

test("unchanged tests (unloaded and loaded) send keep: true", () => {
  const saved = [savedUnloaded("a", "PUBLIC"), savedLoaded("b", "in-b", "out-b", "HIDDEN")];
  const current = [edited("a", "", "", "PUBLIC", true, false), edited("b", "in-b", "out-b", "HIDDEN", true, true)];

  assert.deepEqual(testsToSend(saved, current), [
    { id: "a", visibility: "PUBLIC", enabled: true, keep: true },
    { id: "b", visibility: "HIDDEN", enabled: true, keep: true },
  ]);
});

test("visibility or enabled changed without text change sends keep: true", () => {
  const saved = [savedUnloaded("a", "PUBLIC", true), savedLoaded("b", "x", "y", "HIDDEN", true)];
  const current = [
    edited("a", "", "", "HIDDEN", false, false),
    edited("b", "x", "y", "PUBLIC", false, true),
  ];

  assert.deepEqual(testsToSend(saved, current), [
    { id: "a", visibility: "HIDDEN", enabled: false, keep: true },
    { id: "b", visibility: "PUBLIC", enabled: false, keep: true },
  ]);
});

test("text changed sends full test (both opened+edited and replaced before loading)", () => {
  const saved = [savedLoaded("a", "old-in", "old-out", "PUBLIC"), savedUnloaded("b", "HIDDEN")];
  const current = [
    edited("a", "new-in", "old-out", "PUBLIC", true, true),
    edited("b", "replaced-in", "replaced-out", "HIDDEN", true, true),
  ];

  assert.deepEqual(testsToSend(saved, current), [
    { id: "a", visibility: "PUBLIC", enabled: true, input: "new-in", expectedOutput: "old-out" },
    { id: "b", visibility: "HIDDEN", enabled: true, input: "replaced-in", expectedOutput: "replaced-out" },
  ]);
});

test("new test sends full object", () => {
  const saved = [savedUnloaded("a")];
  const current = [edited("a"), edited("new-1", "1", "2", "HIDDEN", true, true)];

  assert.deepEqual(testsToSend(saved, current), [
    { id: "a", visibility: "PUBLIC", enabled: true, keep: true },
    { id: "new-1", visibility: "HIDDEN", enabled: true, input: "1", expectedOutput: "2" },
  ]);
});

test("removed test is omitted", () => {
  const saved = [savedUnloaded("a"), savedUnloaded("b", "HIDDEN")];
  const current = [edited("b", "", "", "HIDDEN", true, false)];

  assert.deepEqual(testsToSend(saved, current), [
    { id: "b", visibility: "HIDDEN", enabled: true, keep: true },
  ]);
});

test("moved tests preserve new order", () => {
  const saved = [savedUnloaded("a", "PUBLIC"), savedLoaded("b", "in-b", "out-b", "HIDDEN"), savedUnloaded("c", "HIDDEN")];
  const current = [
    edited("c", "", "", "HIDDEN", true, false),
    edited("b", "in-b", "out-b-changed", "HIDDEN", true, true),
    edited("a", "", "", "PUBLIC", true, false),
  ];

  assert.deepEqual(testsToSend(saved, current), [
    { id: "c", visibility: "HIDDEN", enabled: true, keep: true },
    { id: "b", visibility: "HIDDEN", enabled: true, input: "in-b", expectedOutput: "out-b-changed" },
    { id: "a", visibility: "PUBLIC", enabled: true, keep: true },
  ]);
});
