import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_QUESTION_FORM, type QuestionFormData, type TestCase } from "../../types/question.ts";
import { fromQuestionJson, isBigText, toQuestionJson, type QuestionJson } from "../questionJson.ts";

const BIG = `[${"1,".repeat(3_200_000)}1]`;
const testCase = (id: string, input: string, expectedOutput = "1"): TestCase =>
  ({ id, visibility: "HIDDEN", input, expectedOutput, enabled: true });
const form: QuestionFormData = {
  ...EMPTY_QUESTION_FORM, title: "Sum", slug: "sum", statement: "Add.", examples: [],
  testCases: [testCase("a", "[1]"), testCase("b", BIG, BIG + "2"), testCase("c", BIG + "3")],
};

function edited(json: QuestionJson, edit: (value: any) => void): QuestionJson {
  const value = JSON.parse(json.text);
  edit(value);
  return { ...json, text: JSON.stringify(value) };
}

test("big texts are not in the JSON and come back whole", () => {
  const json = toQuestionJson(form);
  assert.ok(json.text.length < 10_000);
  assert.deepEqual(fromQuestionJson(json, form), form);
});

test("other edits, a new order and a removed test leave the big texts whole", () => {
  const json = edited(toQuestionJson(form), (q) => {
    q.title = "New";
    q.testCases = [q.testCases[2], { ...q.testCases[0], input: "[5]" }];
  });
  const result = fromQuestionJson(json, form);
  assert.equal(result.title, "New");
  assert.deepEqual(result.testCases, [form.testCases[2], testCase("a", "[5]")]);
});

test("a text can take the place of a big one", () => {
  const json = edited(toQuestionJson(form), (q) => { q.testCases[1].input = "[2]"; });
  assert.equal(fromQuestionJson(json, form).testCases[1].input, "[2]");
});

test("what stands for a big text can never be saved as the test", () => {
  const json = toQuestionJson(form);
  const shown = JSON.parse(json.text).testCases[1].input;
  assert.equal(typeof shown, "object");
  assert.deepEqual(Object.keys(shown), ["bigText", "characters"], "it has no part of the text");
  for (const broken of [{ bigText: "other" }, { characters: 5 }, {}, null, undefined, 7]) {
    assert.throws(
      () => fromQuestionJson(edited(json, (q) => { q.testCases[1].input = broken; }), form),
      /Test case 2: "input" must be a text/
    );
  }
  assert.throws(() => fromQuestionJson({ ...toQuestionJson(form), text: json.text }, form), /works only in the window/);
});

test("a normal test stays in the JSON", () => {
  assert.equal(isBigText("x".repeat(10_000)), false);
  assert.equal(isBigText("x".repeat(10_001)), true);
  assert.equal(JSON.parse(toQuestionJson(form).text).testCases[0].input, "[1]");
});

test("the JSON has languageLimits and not the calculated executionLimits", () => {
  const json = JSON.parse(toQuestionJson(form).text);
  assert.deepEqual(json.languageLimits, form.languageLimits);
  assert.equal("executionLimits" in json, false);
});

test("limits in the JSON: languageLimits, then executionLimits, then what the form has", () => {
  const json = edited(toQuestionJson(form), (q) => {
    q.languageLimits = { java: { timeMs: 4000 } };
    q.executionLimits = { memoryMb: 300 };
  });
  const { languageLimits } = fromQuestionJson(json, form);
  assert.deepEqual(languageLimits?.java, { timeMs: 4000, memoryMb: 300, outputKb: 1024 });
  assert.deepEqual(languageLimits?.c, { timeMs: 1000, memoryMb: 300, outputKb: 1024 });
});

test("a wrong language or limit name is refused", () => {
  const apply = (languageLimits: unknown) =>
    fromQuestionJson(edited(toQuestionJson(form), (q) => { q.languageLimits = languageLimits; }), form);
  assert.throws(() => apply({ javascript: { timeMs: 1000 } }), /"javascript" is not a language/);
  assert.throws(() => apply({ java: { time: 1000 } }), /"java" must look like/);
  assert.throws(() => apply({ java: { timeMs: "1000" } }), /"java" must look like/);
});

test("with an old API the JSON has executionLimits, and languageLimits are left out", () => {
  const oldForm = { ...form, languageLimits: undefined, executionLimits: { timeMs: 3000, memoryMb: 128, outputKb: 64 } };
  const json = toQuestionJson(oldForm);
  assert.deepEqual(JSON.parse(json.text).executionLimits, oldForm.executionLimits);
  assert.deepEqual(fromQuestionJson(json, oldForm), oldForm);
  const pasted = edited(json, (q) => { q.languageLimits = form.languageLimits; });
  assert.equal(fromQuestionJson(pasted, oldForm).languageLimits, undefined);
});
