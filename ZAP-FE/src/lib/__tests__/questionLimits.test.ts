import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_QUESTION_FORM, type LanguageLimits, type QuestionFormData } from "../../types/question.ts";
import {
  formatSeconds, hasLimitError, limitError, limitsFor, limitsSummary, withExecutionLimits,
} from "../questionLimits.ts";

const old = { executionLimits: { timeMs: 2500, memoryMb: 256, outputKb: 1024 } };

function withLimits(limits: LanguageLimits, form: QuestionFormData = EMPTY_QUESTION_FORM): QuestionFormData {
  const languageLimits = { ...form.languageLimits };
  for (const [language, values] of Object.entries(limits)) languageLimits[language] = values;
  return { ...form, languageLimits };
}

test("the student sees the limits of the chosen language", () => {
  assert.equal(limitsFor(EMPTY_QUESTION_FORM, "java")?.memoryMb, 512);
  assert.equal(limitsFor(EMPTY_QUESTION_FORM, "cpp")?.memoryMb, 256);
});

test("an old API has one set of limits, or none", () => {
  assert.deepEqual(limitsFor(old, "java"), old.executionLimits);
  assert.equal(limitsFor({}, "java"), undefined);
  assert.equal(limitsSummary(old), "2.5s / 256MB");
  assert.equal(limitsSummary({}), null);
});

test("a list shows a range only over languages that can be used and that differ", () => {
  assert.equal(limitsSummary(EMPTY_QUESTION_FORM), "1.0s / 256–512MB");
  assert.equal(limitsSummary({ ...EMPTY_QUESTION_FORM, supportedLanguages: ["c", "python"] }), "1.0s / 256MB");
});

test("seconds are never rounded", () => {
  assert.deepEqual([1000, 2500, 1250].map(formatSeconds), ["1.0", "2.5", "1.25"]);
});

test("limits are checked like in the API", () => {
  assert.equal(limitError("timeMs", 100), null);
  assert.equal(limitError("timeMs", 99), "Must be 100 to 30000.");
  assert.equal(limitError("memoryMb", 1537), "Must be 16 to 1536.");
  assert.equal(limitError("outputKb", 1.5), "Enter a whole number.");
  assert.equal(limitError("outputKb", NaN), "Enter a whole number.");
  assert.equal(limitError("timeMs", 60_000, 60_000), null, "a saved number may stay");
});

test("a wrong limit is found, also of a language that is turned off", () => {
  const wrong = withLimits({ java: { timeMs: 5, memoryMb: 512, outputKb: 1024 } });
  assert.equal(hasLimitError(EMPTY_QUESTION_FORM, EMPTY_QUESTION_FORM), false);
  assert.equal(hasLimitError({ ...wrong, supportedLanguages: ["c"] }, EMPTY_QUESTION_FORM), true);
  const oldForm = { ...EMPTY_QUESTION_FORM, languageLimits: undefined };
  assert.equal(hasLimitError(oldForm, oldForm), false);
  assert.equal(hasLimitError({ ...oldForm, executionLimits: { ...old.executionLimits, timeMs: NaN } }, oldForm), true);
});

test("the old judge never gets less than the longest limit of a language", () => {
  const form = withLimits({ java: { timeMs: 4000, memoryMb: 700, outputKb: 2048 } });
  assert.deepEqual(withExecutionLimits(form, EMPTY_QUESTION_FORM).executionLimits, { timeMs: 4000, memoryMb: 700, outputKb: 2048 });
  const withoutJava = { ...form, supportedLanguages: ["c"] };
  assert.equal(withExecutionLimits(withoutJava, EMPTY_QUESTION_FORM).executionLimits.memoryMb, 256);
});

test("the old judge follows an admin who lowers the limits", () => {
  const limits = { timeMs: 5000, memoryMb: 256, outputKb: 1024 };
  const opened: QuestionFormData = {
    ...EMPTY_QUESTION_FORM, executionLimits: limits, supportedLanguages: ["c"], languageLimits: { c: limits },
  };
  const edited = { ...opened, languageLimits: { c: { ...limits, timeMs: 3000 } } };
  assert.equal(withExecutionLimits(edited, opened).executionLimits.timeMs, 3000);
});

test("nothing changes for the old judge if no limit was changed", () => {
  const sent = withExecutionLimits({ ...EMPTY_QUESTION_FORM, title: "New" }, EMPTY_QUESTION_FORM);
  assert.equal(sent.executionLimits.timeMs, 2000);
  assert.deepEqual(sent.languageLimits, EMPTY_QUESTION_FORM.languageLimits);
});

test("for an old API the form is sent as it is", () => {
  const form = { ...EMPTY_QUESTION_FORM, languageLimits: undefined };
  assert.equal(withExecutionLimits(form, form), form);
});
