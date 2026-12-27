import type { ExecutionLimits, LanguageLimits, QuestionFormData } from "@/types/question";

export type LimitField = keyof ExecutionLimits;

/** What the API lets an admin save. The same as _RANGES in ZAP-BE/app/questions/limits.py. */
const RANGES: Record<LimitField, [low: number, high: number]> = {
  timeMs: [100, 30_000],
  memoryMb: [16, 1536],
  outputKb: [1, 16_384],
};
export const LIMIT_FIELDS = Object.keys(RANGES) as LimitField[];

interface WithLimits {
  executionLimits?: ExecutionLimits;
  languageLimits?: LanguageLimits;
  supportedLanguages?: string[];
}

/** An API before December 2026 has only executionLimits, one set for all languages. */
export function limitsFor(question: WithLimits, language: string): ExecutionLimits | undefined {
  return question.languageLimits?.[language] ?? question.executionLimits;
}

export function formatSeconds(timeMs: number): string {
  return timeMs % 100 === 0 ? (timeMs / 1000).toFixed(1) : String(timeMs / 1000);
}

/** For lists, where no language is chosen: a range if the languages differ. */
export function limitsSummary(question: WithLimits): string | null {
  const languages = question.supportedLanguages?.length
    ? question.supportedLanguages
    : Object.keys(question.languageLimits ?? { any: true });
  const limits = languages.map((language) => limitsFor(question, language)).filter((l) => l !== undefined);
  if (limits.length === 0) return null;
  const range = (values: number[], format: (value: number) => string) => {
    const [low, high] = [Math.min(...values), Math.max(...values)];
    return low === high ? format(low) : `${format(low)}–${format(high)}`;
  };
  return `${range(limits.map((l) => l.timeMs), formatSeconds)}s / ${range(limits.map((l) => l.memoryMb), String)}MB`;
}

/** What is wrong with a limit, or null. An empty input is NaN. As in the API, a number that is
 * saved already may stay. */
export function limitError(field: LimitField, value: number, saved?: number): string | null {
  if (!Number.isInteger(value)) return "Enter a whole number.";
  const [low, high] = RANGES[field];
  if (value === saved || (value >= low && value <= high)) return null;
  return `Must be ${low} to ${high}.`;
}

export function hasLimitError(form: WithLimits, opened: WithLimits): boolean {
  return Object.keys(form.languageLimits ?? { any: true }).some((language) =>
    LIMIT_FIELDS.some((field) => limitError(field, limitsFor(form, language)?.[field] ?? NaN, limitsFor(opened, language)?.[field]))
  );
}

/**
 * The form as it is sent to the API. The old judge knows only executionLimits, one set for all
 * languages, and the form shows only the limits per language. So each number follows the longest
 * limit of the languages that students can use. If that did not change, a higher number stays:
 * new questions keep their 2 seconds, and fixing a typo changes nothing for the old judge.
 */
export function withExecutionLimits(form: QuestionFormData, opened: QuestionFormData): QuestionFormData {
  if (!form.languageLimits || form.supportedLanguages.length === 0) return form;
  const executionLimits = { ...form.executionLimits };
  for (const field of LIMIT_FIELDS) {
    const longest = (question: QuestionFormData) =>
      Math.max(...question.supportedLanguages.map((language) => limitsFor(question, language)![field]));
    const now = longest(form);
    executionLimits[field] = now === longest(opened) ? Math.max(executionLimits[field], now) : now;
  }
  return { ...form, executionLimits };
}
