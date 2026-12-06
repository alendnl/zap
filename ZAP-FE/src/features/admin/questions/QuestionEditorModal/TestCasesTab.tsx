"use client";

import React from "react";
import { Eye, Lock, Plus, Trash2 } from "lucide-react";
import type { QuestionFormData, TestCase } from "@/types/question";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";

export interface TestCasesTabProps {
  form: QuestionFormData;
  onUpdate: <K extends keyof QuestionFormData>(
    key: K,
    value: QuestionFormData[K]
  ) => void;
}

export const TestCasesTab: React.FC<TestCasesTabProps> = ({ form, onUpdate }) => {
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
            Define sample tests visible to candidates and hidden tests for judge grading.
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
        {form.testCases.map((tc, idx) => (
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
              </div>

              <button
                type="button"
                onClick={() => removeTestCase(idx)}
                aria-label={`Remove test case ${idx + 1}`}
                className="p-1 text-[var(--subtle)] hover:text-[var(--hard)] cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                  Input (JSON argument array or stdin)
                </label>
                <textarea
                  rows={3}
                  value={tc.input}
                  onChange={(e) => updateTestCase(idx, "input", e.target.value)}
                  placeholder="[[2,7,11,15], 9]"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                  Expected Output
                </label>
                <textarea
                  rows={3}
                  value={tc.expectedOutput}
                  onChange={(e) => updateTestCase(idx, "expectedOutput", e.target.value)}
                  placeholder="[0, 1]"
                  className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>
          </div>
        ))}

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
