// ZAP Faculty — Shared Question types (mirrors ZAP-BE schema)
export type Difficulty = "EASY" | "MEDIUM" | "HARD";
export type QuestionStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";
export type TestCaseVisibility = "PUBLIC" | "HIDDEN";

export type IOMode = "FUNCTION" | "PROGRAM";
export type CompareMode = "EXACT" | "UNORDERED" | "FLOAT_1E6";
export type OutputFormat = "JSON" | "LINES";

export type IOType =
  | "int"
  | "long"
  | "double"
  | "bool"
  | "char"
  | "string"
  | "int[]"
  | "long[]"
  | "double[]"
  | "bool[]"
  | "char[]"
  | "string[]"
  | "int[][]"
  | "long[][]"
  | "double[][]"
  | "bool[][]"
  | "char[][]"
  | "string[][]"
  | "TreeNode"
  | "ListNode";

export type IOReturnType = IOType | "void_stdout" | "void_inplace";

export interface IOParam {
  name: string;
  type: IOType;
}

export interface IOSchema {
  mode: IOMode;
  methodName: string;
  params: IOParam[];
  returnType: IOReturnType;
  mutateParamIndex?: number;
  outputFormat?: OutputFormat;
  compareMode?: CompareMode;
}

export interface TestCase {
  id: string;
  visibility: TestCaseVisibility;
  input: string;
  expectedOutput: string;
  enabled: boolean;
  inputChars?: number;
  expectedOutputChars?: number;
  isBig?: boolean;
}

export interface TestCaseKeep {
  id: string;
  visibility: TestCaseVisibility;
  enabled: boolean;
  keep: true;
}

export type TestCasePayload = TestCase | TestCaseKeep;

export interface TestCounts {
  public: number;
  hidden: number;
}

export interface AdminTestCaseSummary {
  id: string;
  visibility: TestCaseVisibility;
  enabled: boolean;
  inputChars: number;
  expectedOutputChars: number;
  inputPreview: string;
  expectedOutputPreview: string;
  stored: boolean;
}

export interface TestCaseTextResponse {
  id: string;
  visibility: TestCaseVisibility;
  enabled: boolean;
  input: string;
  expectedOutput: string;
  stored: boolean;
}

export interface EditorTestCaseMeta {
  /** False for saved tests until fetched lazily from /tests/{testId} or replaced by file/JSON. */
  loaded: boolean;
  stored: boolean;
  inputChars: number;
  expectedOutputChars: number;
  inputPreview: string;
  expectedOutputPreview: string;
}

export interface ExecutionLimits {
  timeMs: number;
  memoryMb: number;
  outputKb: number;
}

/** Language id -> its limits. The new judge uses them, today's executor uses executionLimits. */
export type LanguageLimits = Record<string, ExecutionLimits>;

export interface QuestionExample {
  input: string;
  output: string;
  explanation?: string;
  image?: string;
}

export interface Question {
  /** Sent to admins only. */
  solutions?: QuestionSolution[];
  id: string;
  slug: string;
  title: string;
  difficulty: Difficulty;
  tags: string[];
  statement: string;
  examples?: QuestionExample[];
  constraints: string[];
  explanation?: string;
  testCases: TestCase[];
  executionLimits: ExecutionLimits;
  /** Always complete in a response. Missing from an API before December 2026. */
  languageLimits?: LanguageLimits;
  supportedLanguages: string[];
  starterCode?: Record<string, string>;
  ioSchema?: IOSchema;
  status: QuestionStatus;
  version: number;
  hiddenTestCasesCount?: number;
  testCounts?: TestCounts;
  createdBy?: string;
  updatedBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface AdminQuestionDetail extends Omit<Question, "testCases"> {
  testCases: AdminTestCaseSummary[];
}

export interface QuestionUpdatePayload extends Partial<Omit<QuestionFormData, "testCases">> {
  testCases?: TestCasePayload[];
  version?: number;
}

export interface PaginatedQuestions {
  items: QuestionSummary[];
  total: number;
  page: number;
  totalPages: number;
}

export interface QuestionSummary {
  id: string;
  slug: string;
  title: string;
  difficulty: Difficulty;
  tags: string[];
  status: QuestionStatus;
  version: number;
  testCasesCount?: number;
  publicTestCasesCount?: number;
  hiddenTestCasesCount?: number;
  executionLimits?: ExecutionLimits;
  languageLimits?: LanguageLimits;
  supportedLanguages?: string[];
  updatedAt?: string;
}

export type QuestionFormData = Omit<Question, "id" | "version">;

export const DEFAULT_IO_SCHEMA: IOSchema = {
  mode: "FUNCTION",
  methodName: "solve",
  params: [],
  returnType: "void_stdout",
  mutateParamIndex: 0,
  outputFormat: "JSON",
  compareMode: "EXACT",
};

export const DEFAULT_STARTER_CODE: Record<string, string> = {
  python: `class Solution:
    def solve(self) -> None:
        # Write your solution here
        pass
`,
  c: `#include <stdio.h>

void solve(void) {
    // Write your solution here
}
`,
  cpp: `#include <iostream>
using namespace std;

class Solution {
public:
    void solve() {
        // Write your solution here
    }
};
`,
  java: `import java.util.*;

class Solution {
    public void solve() {
        // Write your solution here
    }
}
`,
  node: `class Solution {
    solve() {
        // Write your solution here
    }
}
`,
};

/** For new questions. The same as DEFAULT_LANGUAGE_LIMITS in the API. */
export const DEFAULT_LANGUAGE_LIMITS: LanguageLimits = {
  python: { timeMs: 1000, memoryMb: 256, outputKb: 1024 },
  node: { timeMs: 1000, memoryMb: 512, outputKb: 1024 },
  java: { timeMs: 1000, memoryMb: 512, outputKb: 1024 },
  cpp: { timeMs: 1000, memoryMb: 256, outputKb: 1024 },
  c: { timeMs: 1000, memoryMb: 256, outputKb: 1024 },
};

export const EMPTY_QUESTION_FORM: QuestionFormData = {
  slug: "",
  title: "",
  difficulty: "EASY",
  tags: [],
  statement: "",
  constraints: [],
  testCases: [
    {
      id: "tc-1",
      visibility: "PUBLIC",
      input: "[]",
      expectedOutput: "",
      enabled: true,
    },
  ],
  executionLimits: { timeMs: 2000, memoryMb: 256, outputKb: 1024 },
  languageLimits: DEFAULT_LANGUAGE_LIMITS,
  supportedLanguages: ["python", "c", "cpp", "java", "node"],
  starterCode: DEFAULT_STARTER_CODE,
  ioSchema: DEFAULT_IO_SCHEMA,
  status: "PUBLISHED",
};

/** A reference solution of a question. Only admins can load them. */
export interface QuestionSolution {
  language: string;
  code: string;
  kind: "OPTIMAL" | "BRUTE_FORCE";
  explanation: string;
}
