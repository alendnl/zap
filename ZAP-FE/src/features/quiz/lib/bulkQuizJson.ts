import type { QuizQuestion } from "@/types/quiz";

export const SAMPLE_BULK_JSON = JSON.stringify(
  [
    {
      question: "What is the time complexity of Binary Search on a sorted array of size n?",
      options: ["O(n)", "O(log n)", "O(n log n)", "O(1)"],
      correctIndex: 1,
      timeLimitSeconds: 60,
      explanation: "Binary search halves the remaining search space on every comparison.",
    },
    {
      question: "Which data structure operates on FIFO (First In, First Out) order?",
      options: ["Stack", "Queue", "Binary Heap", "Trie"],
      correctIndex: 1,
      timeLimitSeconds: 60,
      explanation: "A Queue enqueues at the rear and dequeues from the front.",
    },
    {
      question: "Which traversal of a Binary Search Tree yields keys in ascending sorted order?",
      options: ["Preorder", "Postorder", "Inorder", "Level-order"],
      correctIndex: 2,
      timeLimitSeconds: 60,
      explanation: "Inorder traversal visits Left -> Root -> Right.",
    },
  ],
  null,
  2
);

const LETTER_TO_INDEX: Record<string, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 4,
  F: 5,
};

export function parseBulkQuizJson(
  raw: string,
  defaultSeconds: number
): { questions: QuizQuestion[]; error: string | null } {
  if (!raw.trim()) {
    return { questions: [], error: "Paste a JSON array of questions." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    return {
      questions: [],
      error: `Invalid JSON: ${err instanceof Error ? err.message : "parse error"}`,
    };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { questions: [], error: "JSON must be a non-empty array of question objects." };
  }

  const out: QuizQuestion[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") {
      return { questions: [], error: `Item #${i + 1} must be an object.` };
    }

    const qText = String(item.question ?? item.prompt ?? item.text ?? "").trim();
    if (!qText) {
      return { questions: [], error: `Item #${i + 1} is missing "question".` };
    }

    if (!Array.isArray(item.options) || item.options.length < 2 || item.options.length > 6) {
      return {
        questions: [],
        error: `Item #${i + 1} must have an "options" array with 2 to 6 choices.`,
      };
    }
    const options = item.options.map((o) => String(o ?? "").trim());
    if (options.some((o) => !o)) {
      return { questions: [], error: `Item #${i + 1} contains an empty option.` };
    }

    let correctIdx: number | undefined;
    const rawCorrect = item.correctIndex ?? item.correctAnswer ?? item.answer;
    if (typeof rawCorrect === "number" && Number.isInteger(rawCorrect)) {
      correctIdx = rawCorrect;
    } else if (typeof rawCorrect === "string") {
      const upper = rawCorrect.trim().toUpperCase();
      if (upper in LETTER_TO_INDEX) {
        correctIdx = LETTER_TO_INDEX[upper];
      } else if (/^\d+$/.test(upper)) {
        correctIdx = Number(upper);
      } else {
        const textMatch = options.findIndex((o) => o.toLowerCase() === rawCorrect.trim().toLowerCase());
        if (textMatch >= 0) correctIdx = textMatch;
      }
    }

    if (correctIdx === undefined || correctIdx < 0 || correctIdx >= options.length) {
      return {
        questions: [],
        error: `Item #${i + 1} has invalid "correctIndex" (must be 0..${options.length - 1} or "A"-"D").`,
      };
    }

    const rawTime = item.timeLimitSeconds ?? item.timeLimit ?? item.seconds ?? defaultSeconds;
    const timeLimitSeconds = Math.max(5, Math.min(600, Number(rawTime) || defaultSeconds));

    const explanation =
      typeof item.explanation === "string" && item.explanation.trim()
        ? item.explanation.trim()
        : "";

    out.push({ text: qText, options, correct: correctIdx, seconds: timeLimitSeconds, explanation });
  }

  return { questions: out, error: null };
}

/** The other way round, to change a quiz that is saved already. */
export function toBulkQuizJson(questions: QuizQuestion[]): string {
  return JSON.stringify(
    questions.map((q) => ({
      question: q.text,
      options: q.options,
      correctIndex: q.correct,
      timeLimitSeconds: q.seconds,
      explanation: q.explanation,
    })),
    null,
    2
  );
}
