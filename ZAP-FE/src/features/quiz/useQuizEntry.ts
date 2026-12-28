"use client";

import { useCallback, useRef, useState } from "react";
import { ApiError } from "@/lib/apiClient";
import { quizApi } from "@/services/quizApi";
import type { QuizResults, QuizState } from "@/types/quiz";

/** What the student looks at after opening a quiz. */
export type QuizEntry =
  | { kind: "play"; state: QuizState; key: number }
  | { kind: "results"; results: QuizResults }
  | { kind: "message"; id: string; text: string; canRetry: boolean };

/** Joins a quiz, or reads its results if it is over. */
async function openQuiz(id: string): Promise<QuizEntry> {
  try {
    return { kind: "play", state: await quizApi.join(id), key: Date.now() };
  } catch (error: unknown) {
    if (!(error instanceof ApiError) || error.status !== 409) throw error;
    try {
      return { kind: "results", results: await quizApi.results(id) };
    } catch {
      return { kind: "message", id, text: error.message, canRetry: true };
    }
  }
}

export function useQuizEntry(onError: (message: string) => void) {
  const [entry, setEntry] = useState<QuizEntry | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);

  const inFlight = useRef<string | null>(null);

  const open = useCallback(
    async (id: string) => {
      if (inFlight.current === id) return false;
      inFlight.current = id;
      setOpeningId(id);
      try {
        setEntry(await openQuiz(id));
        return true;
      } catch (error: unknown) {
        setEntry(null);
        onError(error instanceof Error ? error.message : "Could not open the quiz.");
        return false;
      } finally {
        inFlight.current = null;
        setOpeningId(null);
      }
    },
    [onError]
  );

  return { entry, setEntry, openingId, open };
}
