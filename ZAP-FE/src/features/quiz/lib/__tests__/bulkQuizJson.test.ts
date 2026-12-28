import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBulkQuizJson, SAMPLE_BULK_JSON, toBulkQuizJson } from "../bulkQuizJson.ts";

const one = (item: object, seconds = 60) => parseBulkQuizJson(JSON.stringify([item]), seconds);
const base = { question: "Q", options: ["x", "y", "z"] };

test("the sample is good, and survives saving and changing", () => {
  const { questions, error } = parseBulkQuizJson(SAMPLE_BULK_JSON, 60);
  assert.equal(error, null);
  assert.equal(questions.length, 3);
  assert.deepEqual(parseBulkQuizJson(toBulkQuizJson(questions), 30).questions, questions);
});

test("understands every way to name the right option", () => {
  for (const right of [{ correctIndex: 1 }, { correctAnswer: "B" }, { answer: "1" }, { answer: "Y" }]) {
    assert.equal(one({ ...base, ...right }).questions[0]?.correct, 1, JSON.stringify(right));
  }
});

test("times: default, other names, limits", () => {
  assert.equal(one({ ...base, answer: 0 }, 45).questions[0].seconds, 45);
  assert.equal(one({ ...base, answer: 0, timeLimit: 20 }).questions[0].seconds, 20);
  assert.equal(one({ ...base, answer: 0, seconds: 9999 }).questions[0].seconds, 600);
  assert.equal(one({ ...base, answer: 0, seconds: 1 }).questions[0].seconds, 5);
});

test("says what is wrong", () => {
  assert.match(parseBulkQuizJson("", 60).error ?? "", /Paste/);
  assert.match(parseBulkQuizJson("[", 60).error ?? "", /Invalid JSON/);
  assert.match(parseBulkQuizJson("[]", 60).error ?? "", /non-empty/);
  assert.match(one({ options: ["a", "b"], answer: 0 }).error ?? "", /missing "question"/);
  assert.match(one({ ...base, options: ["a"], answer: 0 }).error ?? "", /2 to 6/);
  assert.match(one({ ...base, options: ["a", " "], answer: 0 }).error ?? "", /empty option/);
  assert.match(one({ ...base, answer: 3 }).error ?? "", /correctIndex/);
});
