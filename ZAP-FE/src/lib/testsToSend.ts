import type { TestCasePayload, TestCaseVisibility } from "../types/question.ts";

export interface SavedTestSnapshot {
  id: string;
  visibility: TestCaseVisibility;
  enabled: boolean;
  /** Defined only once the saved test's full text has been fetched from the server. */
  input?: string;
  expectedOutput?: string;
  loaded: boolean;
}

export interface EditedTestSnapshot {
  id: string;
  visibility: TestCaseVisibility;
  enabled: boolean;
  input: string;
  expectedOutput: string;
  /** False when the test came from the slim admin response and was never opened or replaced. */
  loaded?: boolean;
}

/**
 * Decides which tests are sent as complete objects and which are sent with `{ keep: true }`.
 * Only newly added tests, tests replaced before loading, or opened tests whose text changed
 * are sent in full. Preserves the order of `edited` and omits removed tests.
 */
export function testsToSend(
  saved: readonly SavedTestSnapshot[],
  edited: readonly EditedTestSnapshot[]
): TestCasePayload[] {
  const savedById = new Map(saved.map((tc) => [tc.id, tc]));
  return edited.map((tc) => {
    const original = savedById.get(tc.id);
    if (!original) {
      return {
        id: tc.id,
        visibility: tc.visibility,
        enabled: tc.enabled,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
      };
    }

    if (tc.loaded === false) {
      return {
        id: tc.id,
        visibility: tc.visibility,
        enabled: tc.enabled,
        keep: true,
      };
    }

    const replacedWithoutLoading = !original.loaded;
    const textChanged =
      replacedWithoutLoading ||
      tc.input !== (original.input ?? "") ||
      tc.expectedOutput !== (original.expectedOutput ?? "");

    if (textChanged) {
      return {
        id: tc.id,
        visibility: tc.visibility,
        enabled: tc.enabled,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
      };
    }

    return {
      id: tc.id,
      visibility: tc.visibility,
      enabled: tc.enabled,
      keep: true,
    };
  });
}
