import { DEFAULT_IO_SCHEMA, DEFAULT_STARTER_CODE, EMPTY_QUESTION_FORM } from "../types/question.ts";
import type { ExecutionLimits, LanguageLimits, QuestionFormData, TestCase } from "@/types/question";
import { LIMIT_FIELDS } from "./questionLimits.ts";

/** A longer text of a test is never put into an input field: with millions of characters the
 * browser stops for seconds, and nobody edits so much by hand. */
const BIG_TEXT_CHARS = 10_000;

export function isBigText(text: string): boolean {
  return text.length > BIG_TEXT_CHARS;
}

/**
 * What the Raw JSON tab shows. Instead of a big text it has {"bigText": id, "characters": n},
 * and the full text stays in bigTexts. That is an object and not a shortened text on purpose:
 * a test needs a text, so nothing can save it by mistake. The ids are random, so JSON that is
 * pasted into another question cannot find a wrong text there.
 */
export interface QuestionJson {
  text: string;
  bigTexts: ReadonlyMap<string, string>;
}

export function toQuestionJson(form: QuestionFormData): QuestionJson {
  const bigTexts = new Map<string, string>();
  const shown = (text: string) => {
    if (!isBigText(text)) return text;
    const id = crypto.randomUUID();
    bigTexts.set(id, text);
    return { bigText: id, characters: text.length };
  };
  const json = {
    ...form,
    // Calculated from languageLimits when the question is saved, see withExecutionLimits.
    executionLimits: form.languageLimits ? undefined : form.executionLimits,
    testCases: form.testCases.map((test) => ({
      ...test, input: shown(test.input), expectedOutput: shown(test.expectedOutput),
    })),
  };
  return { text: JSON.stringify(json, null, 2), bigTexts };
}

type ParsedQuestion = Partial<Omit<QuestionFormData, "executionLimits" | "languageLimits">> & {
  executionLimits?: Partial<ExecutionLimits>;
  languageLimits?: Record<string, Partial<ExecutionLimits>>;
};

/** Throws an Error with a message for the admin. */
export function fromQuestionJson(json: QuestionJson, current: QuestionFormData): QuestionFormData {
  const parsed = JSON.parse(json.text) as ParsedQuestion;
  if (!parsed.title || !parsed.slug || !parsed.statement) {
    throw new Error("JSON must at least contain 'title', 'slug', and 'statement'.");
  }
  const fullText = (value: unknown, name: string): string => {
    if (typeof value === "string") return value;
    const text = json.bigTexts.get((value as { bigText?: string } | null)?.bigText ?? "");
    if (text === undefined) {
      throw new Error(`${name} must be a text. A "bigText" entry works only in the window that created it.`);
    }
    return text;
  };
  return {
    ...EMPTY_QUESTION_FORM,
    ...parsed,
    tags: parsed.tags ?? [],
    examples: parsed.examples ?? [],
    constraints: parsed.constraints ?? [],
    testCases: (parsed.testCases ?? []).map((test: TestCase, index) => ({
      ...test,
      input: fullText(test.input, `Test case ${index + 1}: "input"`),
      expectedOutput: fullText(test.expectedOutput, `Test case ${index + 1}: "expectedOutput"`),
    })),
    executionLimits: {
      ...(current.languageLimits ? current : EMPTY_QUESTION_FORM).executionLimits,
      ...parsed.executionLimits,
    },
    // An API without limits per language would ignore them, so the form must not show them.
    languageLimits: current.languageLimits && mergedLimits(current.languageLimits, parsed),
    supportedLanguages: parsed.supportedLanguages ?? EMPTY_QUESTION_FORM.supportedLanguages,
    starterCode: parsed.starterCode ?? DEFAULT_STARTER_CODE,
    ioSchema: parsed.ioSchema ?? DEFAULT_IO_SCHEMA,
  };
}

/** As in the API: languageLimits come first, then executionLimits for every language, and what
 * is left out stays. */
function mergedLimits(current: LanguageLimits, parsed: ParsedQuestion): LanguageLimits {
  for (const [language, limits] of Object.entries(parsed.languageLimits ?? {})) {
    if (!(language in current)) {
      throw new Error(`languageLimits: "${language}" is not a language. Use ${Object.keys(current).join(", ")}.`);
    }
    for (const [field, value] of Object.entries(limits)) {
      if (!LIMIT_FIELDS.some((known) => known === field) || typeof value !== "number") {
        throw new Error(`languageLimits: "${language}" must look like {"timeMs": 1000, "memoryMb": 256, "outputKb": 1024}.`);
      }
    }
  }
  return Object.fromEntries(
    Object.entries(current).map(([language, limits]) => [
      language,
      { ...limits, ...parsed.executionLimits, ...parsed.languageLimits?.[language] },
    ])
  );
}
