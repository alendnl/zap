import { DEFAULT_IO_SCHEMA, DEFAULT_STARTER_CODE, EMPTY_QUESTION_FORM } from "../types/question.ts";
import type {
  EditorTestCaseMeta,
  ExecutionLimits,
  LanguageLimits,
  QuestionFormData,
  TestCase,
} from "@/types/question";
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
  /** Tokens for saved tests whose full text was not loaded when the JSON view opened. */
  unloadedTokens?: ReadonlyMap<string, { testId: string; field: "input" | "expectedOutput" }>;
}

export function toQuestionJson(
  form: QuestionFormData,
  testMeta?: Readonly<Record<string, EditorTestCaseMeta>>
): QuestionJson {
  const bigTexts = new Map<string, string>();
  const unloadedTokens = new Map<string, { testId: string; field: "input" | "expectedOutput" }>();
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
    testCases: form.testCases.map((test) => {
      const meta = testMeta?.[test.id];
      if (meta && !meta.loaded) {
        const inToken = crypto.randomUUID();
        const outToken = crypto.randomUUID();
        unloadedTokens.set(inToken, { testId: test.id, field: "input" });
        unloadedTokens.set(outToken, { testId: test.id, field: "expectedOutput" });
        return {
          ...test,
          input: { notLoaded: inToken, characters: meta.inputChars },
          expectedOutput: { notLoaded: outToken, characters: meta.expectedOutputChars },
        };
      }
      return {
        ...test,
        input: shown(test.input),
        expectedOutput: shown(test.expectedOutput),
      };
    }),
  };
  return {
    text: JSON.stringify(json, null, 2),
    bigTexts,
    unloadedTokens: unloadedTokens.size > 0 ? unloadedTokens : undefined,
  };
}

type ParsedQuestion = Partial<Omit<QuestionFormData, "executionLimits" | "languageLimits">> & {
  executionLimits?: Partial<ExecutionLimits>;
  languageLimits?: Record<string, Partial<ExecutionLimits>>;
};

export interface ParsedQuestionResult {
  form: QuestionFormData;
  preservedUnloadedIds: ReadonlySet<string>;
}

/** Parses one question object (or a 1-item array) while keeping unloaded placeholders intact. */
export function parseQuestionJson(json: QuestionJson, current: QuestionFormData): ParsedQuestionResult {
  const raw: unknown = JSON.parse(json.text);
  let parsed: ParsedQuestion;
  if (Array.isArray(raw)) {
    if (raw.length !== 1) {
      throw new Error(
        `This JSON list has ${raw.length} questions. Open one question object at a time in this editor.`
      );
    }
    parsed = raw[0] as ParsedQuestion;
  } else {
    parsed = raw as ParsedQuestion;
  }
  if (!parsed || typeof parsed !== "object" || !parsed.title || !parsed.slug || !parsed.statement) {
    throw new Error("JSON must at least contain 'title', 'slug', and 'statement'.");
  }
  const preservedUnloadedIds = new Set<string>();
  const resolveText = (value: unknown, name: string, testId: string, field: "input" | "expectedOutput"): string => {
    if (typeof value === "string") return value;
    const obj = value as { bigText?: string; notLoaded?: string } | null;
    if (obj?.notLoaded && json.unloadedTokens) {
      const entry = json.unloadedTokens.get(obj.notLoaded);
      if (entry && entry.testId === testId && entry.field === field) {
        preservedUnloadedIds.add(testId);
        return "";
      }
    }
    const text = json.bigTexts.get(obj?.bigText ?? "");
    if (text === undefined) {
      throw new Error(`${name} must be a text. A "bigText" entry works only in the window that created it.`);
    }
    return text;
  };
  const form: QuestionFormData = {
    ...EMPTY_QUESTION_FORM,
    ...parsed,
    tags: parsed.tags ?? [],
    examples: parsed.examples ?? [],
    constraints: parsed.constraints ?? [],
    testCases: (parsed.testCases ?? []).map((test: TestCase, index) => {
      const tid = String(test.id ?? `tc-${index + 1}`);
      return {
        ...test,
        id: tid,
        input: resolveText(test.input, `Test case ${index + 1}: "input"`, tid, "input"),
        expectedOutput: resolveText(
          test.expectedOutput,
          `Test case ${index + 1}: "expectedOutput"`,
          tid,
          "expectedOutput"
        ),
      };
    }),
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
  return { form, preservedUnloadedIds };
}

/** Throws an Error with a message for the admin. */
export function fromQuestionJson(json: QuestionJson, current: QuestionFormData): QuestionFormData {
  return parseQuestionJson(json, current).form;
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
