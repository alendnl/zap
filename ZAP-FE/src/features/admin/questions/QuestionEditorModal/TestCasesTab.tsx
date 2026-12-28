"use client";

import React, { useRef, useState } from "react";
import { AlertTriangle, Database, Eye, FolderOpen, Loader2, Lock, Plus, Trash2, Upload } from "lucide-react";
import type { EditorTestCaseMeta, QuestionFormData, TestCase } from "@/types/question";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { TestTextField } from "./TestTextField";

export interface TestCasesTabProps {
  form: QuestionFormData;
  testMeta?: Readonly<Record<string, EditorTestCaseMeta>>;
  loadingTestIds?: ReadonlySet<string>;
  testLoadErrors?: Readonly<Record<string, string>>;
  onLoadTest?: (testId: string) => Promise<void>;
  onReplaceUnloadedTest?: (testId: string, field: "input" | "expectedOutput", value: string) => void;
  onUpdate: <K extends keyof QuestionFormData>(
    key: K,
    value: QuestionFormData[K]
  ) => void;
}

interface UnloadedFieldPreviewProps {
  label: string;
  chars: number;
  preview: string;
  stored: boolean;
  onReplace: (text: string) => void;
}

const UnloadedFieldPreview: React.FC<UnloadedFieldPreviewProps> = ({
  label,
  chars,
  preview,
  stored,
  onReplace,
}) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    setFileError(null);
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if (fileRef.current) onReplace(text);
    } catch {
      setFileError(`"${file.name}" could not be read as UTF-8 text. Nothing was changed.`);
    }
  };

  return (
    <div className="min-w-0">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-[11px] font-medium text-[var(--muted)]">
          {label} ({chars.toLocaleString("en-US")} chars)
        </span>
        <button
          type="button"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
          onClick={() => fileRef.current?.click()}
        >
          <Upload className="w-3 h-3" />
          Replace
        </button>
        <input
          ref={fileRef}
          type="file"
          aria-label={`${label}: replace with file`}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void handleFile(file);
          }}
        />
      </div>
      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs font-mono text-[var(--muted)]">
        {preview ? (
          <pre className="whitespace-pre-wrap break-all max-h-20 overflow-hidden">
            {preview}
            {chars > preview.length ? "…" : ""}
          </pre>
        ) : (
          <span className="italic">
            {stored ? "Stored in file storage — open test to load text." : chars === 0 ? "(empty)" : "Open test to load full text."}
          </span>
        )}
      </div>
      {fileError && <p role="alert" className="mt-1 text-[11px] text-[var(--hard)]">{fileError}</p>}
    </div>
  );
};

export const TestCasesTab: React.FC<TestCasesTabProps> = ({
  form,
  testMeta,
  loadingTestIds,
  testLoadErrors,
  onLoadTest,
  onReplaceUnloadedTest,
  onUpdate,
}) => {
  const publicCount = form.testCases.filter((tc) => tc.visibility !== "HIDDEN").length;
  const hiddenCount = form.testCases.length - publicCount;

  const addTestCase = () => {
    const newCase: TestCase = {
      id: `tc-${Date.now()}`,
      visibility: "PUBLIC",
      input: "",
      expectedOutput: "",
      enabled: true,
    };
    onUpdate("testCases", [...form.testCases, newCase]);
  };

  const updateTestCase = <K extends keyof TestCase>(
    index: number,
    key: K,
    value: TestCase[K]
  ) => {
    const next = [...form.testCases];
    next[index] = { ...next[index], [key]: value };
    onUpdate("testCases", next);
  };

  const removeTestCase = (index: number) => {
    onUpdate(
      "testCases",
      form.testCases.filter((_, idx) => idx !== index)
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-xs font-semibold text-[var(--ink)]">
            Test Cases Evaluation Suite ({publicCount} public · {hiddenCount} hidden)
          </h4>
          <p className="text-[11px] text-[var(--muted)]">
            Unchanged saved tests stay untouched on save. Open a test to inspect or edit its full text.
          </p>
        </div>
        <Button
          variant="primary"
          size="xs"
          leftIcon={<Plus className="w-3.5 h-3.5" />}
          onClick={addTestCase}
        >
          Add Test Case
        </Button>
      </div>

      <div className="space-y-3">
        {form.testCases.map((tc, idx) => {
          const meta = testMeta?.[tc.id];
          const isUnloaded = Boolean(meta && !meta.loaded);
          const isLoading = Boolean(loadingTestIds?.has(tc.id));
          const loadError = testLoadErrors?.[tc.id];

          return (
            <div
              key={tc.id || idx}
              className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-xs font-semibold text-[var(--ink)]">
                    Case #{idx + 1}
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      updateTestCase(
                        idx,
                        "visibility",
                        tc.visibility === "PUBLIC" ? "HIDDEN" : "PUBLIC"
                      )
                    }
                    title="Toggle Public / Hidden visibility"
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold transition-colors cursor-pointer",
                      tc.visibility === "PUBLIC"
                        ? "bg-[var(--easy-bg)] text-[var(--easy)] border-[var(--easy)]/25"
                        : "bg-[var(--info-bg)] text-[var(--info)] border-[var(--info)]/25"
                    )}
                  >
                    {tc.visibility === "PUBLIC" ? (
                      <>
                        <Eye className="w-3 h-3" />
                        <span>PUBLIC (Sample)</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3 h-3" />
                        <span>HIDDEN (Judge)</span>
                      </>
                    )}
                  </button>

                  <label className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)] cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={tc.enabled}
                      onChange={(e) => updateTestCase(idx, "enabled", e.target.checked)}
                      className="rounded border-[var(--border)] accent-[var(--accent)]"
                    />
                    <span>Enabled</span>
                  </label>

                  {meta?.stored && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-[10px] font-mono text-[var(--muted)]">
                      <Database className="w-3 h-3" />
                      file storage
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {isUnloaded && onLoadTest && (
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={isLoading}
                      leftIcon={
                        isLoading ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <FolderOpen className="w-3 h-3" />
                        )
                      }
                      onClick={() => void onLoadTest(tc.id)}
                    >
                      {isLoading ? "Loading..." : "Open test"}
                    </Button>
                  )}
                  <button
                    type="button"
                    onClick={() => removeTestCase(idx)}
                    aria-label={`Remove test case ${idx + 1}`}
                    className="p-1 text-[var(--subtle)] hover:text-[var(--hard)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {loadError && (
                <div className="rounded-lg border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-2 text-[11px] text-[var(--hard)] flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{loadError}</span>
                </div>
              )}

              {isUnloaded && meta ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <UnloadedFieldPreview
                    label="Input"
                    chars={meta.inputChars}
                    preview={meta.inputPreview}
                    stored={meta.stored}
                    onReplace={(text) => onReplaceUnloadedTest?.(tc.id, "input", text)}
                  />
                  <UnloadedFieldPreview
                    label="Expected Output"
                    chars={meta.expectedOutputChars}
                    preview={meta.expectedOutputPreview}
                    stored={meta.stored}
                    onReplace={(text) => onReplaceUnloadedTest?.(tc.id, "expectedOutput", text)}
                  />
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <TestTextField
                    label="Input (JSON argument array or stdin)"
                    value={tc.input}
                    placeholder="[[2,7,11,15], 9]"
                    fileName={`${form.slug || "question"}-case-${idx + 1}-input.txt`}
                    onChange={(value) => updateTestCase(idx, "input", value)}
                  />
                  <TestTextField
                    label="Expected Output"
                    value={tc.expectedOutput}
                    placeholder="[0, 1]"
                    fileName={`${form.slug || "question"}-case-${idx + 1}-expected-output.txt`}
                    onChange={(value) => updateTestCase(idx, "expectedOutput", value)}
                  />
                </div>
              )}
            </div>
          );
        })}

        {form.testCases.length === 0 && (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] p-8 text-center text-xs text-[var(--muted)]">
            <p className="mb-2">No test cases have been added yet.</p>
            <button
              type="button"
              onClick={addTestCase}
              className="font-semibold text-[var(--accent)] hover:underline cursor-pointer"
            >
              + Add a Test Case
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
