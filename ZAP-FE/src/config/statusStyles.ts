import type { Difficulty, QuestionStatus } from "@/types/question";
import type { SubmissionStatus, SubmissionVerdict } from "@/types/compiler";

export interface StatusStyleMeta {
  label: string;
  shortLabel?: string;
  className: string;
  dotClassName: string;
}

export const DIFFICULTY_STYLES: Record<Difficulty, StatusStyleMeta> = {
  EASY: {
    label: "Easy",
    className:
      "bg-[var(--easy-bg)] text-[var(--easy)] border border-[var(--easy)]/25",
    dotClassName: "bg-[var(--easy)]",
  },
  MEDIUM: {
    label: "Medium",
    className:
      "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25",
    dotClassName: "bg-[var(--med)]",
  },
  HARD: {
    label: "Hard",
    className:
      "bg-[var(--hard-bg)] text-[var(--hard)] border border-[var(--hard)]/25",
    dotClassName: "bg-[var(--hard)]",
  },
};

export const QUESTION_STATUS_STYLES: Record<QuestionStatus, StatusStyleMeta> = {
  PUBLISHED: {
    label: "Published",
    className:
      "bg-[var(--easy-bg)] text-[var(--easy)] border border-[var(--easy)]/25",
    dotClassName: "bg-[var(--easy)]",
  },
  DRAFT: {
    label: "Draft",
    className:
      "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25",
    dotClassName: "bg-[var(--med)]",
  },
  ARCHIVED: {
    label: "Archived",
    className:
      "bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)]",
    dotClassName: "bg-[var(--subtle)]",
  },
};

export const VERDICT_STYLES: Record<SubmissionVerdict, StatusStyleMeta> = {
  ACCEPTED: {
    label: "Accepted",
    shortLabel: "AC",
    className:
      "bg-[var(--easy-bg)] text-[var(--easy)] border border-[var(--easy)]/25",
    dotClassName: "bg-[var(--easy)]",
  },
  WRONG_ANSWER: {
    label: "Wrong Answer",
    shortLabel: "WA",
    className:
      "bg-[var(--hard-bg)] text-[var(--hard)] border border-[var(--hard)]/25",
    dotClassName: "bg-[var(--hard)]",
  },
  COMPILE_ERROR: {
    label: "Compile Error",
    shortLabel: "CE",
    className:
      "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25",
    dotClassName: "bg-[var(--med)]",
  },
  RUNTIME_ERROR: {
    label: "Runtime Error",
    shortLabel: "RE",
    className:
      "bg-[var(--hard-bg)] text-[var(--hard)] border border-[var(--hard)]/25",
    dotClassName: "bg-[var(--hard)]",
  },
  TIME_LIMIT_EXCEEDED: {
    label: "Time Limit Exceeded",
    shortLabel: "TLE",
    className:
      "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25",
    dotClassName: "bg-[var(--med)]",
  },
  MEMORY_LIMIT_EXCEEDED: {
    label: "Memory Limit Exceeded",
    shortLabel: "MLE",
    className:
      "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25",
    dotClassName: "bg-[var(--med)]",
  },
  OUTPUT_LIMIT_EXCEEDED: {
    label: "Output Limit Exceeded",
    shortLabel: "OLE",
    className:
      "bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/25",
    dotClassName: "bg-[var(--med)]",
  },
  SYSTEM_ERROR: {
    label: "System Error",
    shortLabel: "SE",
    className:
      "bg-[var(--info-bg)] text-[var(--info)] border border-[var(--info)]/25",
    dotClassName: "bg-[var(--info)]",
  },
  CANCELLED: {
    label: "Cancelled",
    shortLabel: "CANC",
    className:
      "bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)]",
    dotClassName: "bg-[var(--subtle)]",
  },
};

/** For a submission without a verdict. */
const SUBMISSION_STATUS_STYLES: Record<SubmissionStatus, StatusStyleMeta> = {
  QUEUED: { ...VERDICT_STYLES.SYSTEM_ERROR, label: "Queued", shortLabel: undefined },
  RUNNING: { ...VERDICT_STYLES.SYSTEM_ERROR, label: "Running", shortLabel: undefined },
  COMPLETED: { ...VERDICT_STYLES.SYSTEM_ERROR, label: "Completed", shortLabel: undefined },
  FAILED: { ...VERDICT_STYLES.WRONG_ANSWER, label: "Failed", shortLabel: undefined },
};

const FALLBACK_STATUS_STYLE: StatusStyleMeta = {
  label: "Unknown",
  className: "bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)]",
  dotClassName: "bg-[var(--subtle)]",
};

export function getDifficultyStyle(difficulty?: string): StatusStyleMeta {
  const key = difficulty?.toUpperCase() as Difficulty | undefined;
  if (key && key in DIFFICULTY_STYLES) {
    return DIFFICULTY_STYLES[key];
  }
  return { ...FALLBACK_STATUS_STYLE, label: difficulty || "Unknown" };
}

export function getQuestionStatusStyle(status?: string): StatusStyleMeta {
  const upper = status?.toUpperCase();
  if (upper === "COMPLETED") {
    return {
      label: "Completed",
      className: "bg-[var(--info-bg)] text-[var(--info)] border border-[var(--info)]/25",
      dotClassName: "bg-[var(--info)]",
    };
  }
  const key = upper as QuestionStatus | undefined;
  if (key && key in QUESTION_STATUS_STYLES) {
    return QUESTION_STATUS_STYLES[key];
  }
  return { ...FALLBACK_STATUS_STYLE, label: status || "Unknown" };
}

/** Accepts a verdict, or the status of a submission that has none yet. */
export function getVerdictStyle(verdict?: string | null): StatusStyleMeta {
  const key = verdict?.toUpperCase();
  if (key && key in VERDICT_STYLES) {
    return VERDICT_STYLES[key as SubmissionVerdict];
  }
  if (key && key in SUBMISSION_STATUS_STYLES) {
    return SUBMISSION_STATUS_STYLES[key as SubmissionStatus];
  }
  return { ...FALLBACK_STATUS_STYLE, label: verdict || "Pending" };
}

export function formatVerdictLabel(verdict?: string | null): string {
  return getVerdictStyle(verdict).label;
}
