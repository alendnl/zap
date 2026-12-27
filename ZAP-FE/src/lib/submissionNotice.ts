import type { Submission } from "@/types/compiler";

export interface SubmissionNotice {
  tone: "info" | "warning";
  text: string;
  /** The message of the judge, if it says more than the text. */
  detail?: string;
}

/** What the new judge saves after its last try. */
const GENERAL_SYSTEM_ERROR = "System error, please submit again.";

/**
 * Explains a submission in plain words, if its verdict alone does not. isWaiting says whether
 * the page still asks for the result.
 */
export function submissionNotice(submission: Partial<Submission>, isWaiting: boolean): SubmissionNotice | null {
  const isRun = submission.mode === "RUN";

  if (submission.status === "QUEUED" || submission.status === "RUNNING") {
    if (!isWaiting) {
      return {
        tone: "info",
        text: isRun
          ? "This run is taking longer than usual, so this page has stopped waiting for it. Your code is still in the editor, and you can run it again."
          : "Your code is saved and is still being checked. This can take longer than usual. The result will appear in the Submissions list, so you do not need to submit again.",
      };
    }
    // Here errorMessage is the reason for another try, not a result.
    return submission.errorMessage
      ? {
          tone: "info",
          text: "There was a problem on our side, not in your code. We are trying again automatically, so you do not need to do anything.",
        }
      : null;
  }

  switch (submission.verdict) {
    case "MEMORY_LIMIT_EXCEEDED":
      return {
        tone: "warning",
        text: "Your program used more memory than this question allows. Look for lists or tables that grow too big, copies of the data, or recursion that goes too deep.",
      };
    case "OUTPUT_LIMIT_EXCEEDED":
      return {
        tone: "warning",
        text: "Your program printed more than this question allows. Look for a loop that never stops printing, or debug prints you left in the code.",
      };
    case "SYSTEM_ERROR": {
      const detail = submission.errorMessage === GENERAL_SYSTEM_ERROR ? undefined : submission.errorMessage;
      return {
        tone: "info",
        text: `Something went wrong on our side, not in your code. Please ${isRun ? "run" : "submit"} it again.${
          detail ? " If it happens again, show the message below to your teacher." : ""
        }`,
        detail,
      };
    }
    default:
      return null;
  }
}
