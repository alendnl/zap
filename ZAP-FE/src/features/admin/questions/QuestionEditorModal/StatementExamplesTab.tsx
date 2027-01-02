"use client";

import React, { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { QuestionExample, QuestionFormData } from "@/types/question";
import { Button } from "@/components/ui/Button";

export interface StatementExamplesTabProps {
  form: QuestionFormData;
  onUpdate: <K extends keyof QuestionFormData>(
    key: K,
    value: QuestionFormData[K]
  ) => void;
}

export const StatementExamplesTab: React.FC<StatementExamplesTabProps> = ({
  form,
  onUpdate,
}) => {
  const [constraintInput, setConstraintInput] = useState("");
  const examples = form.examples ?? [];

  const addExample = () => {
    const next: QuestionExample = {
      input: "",
      output: "",
      explanation: "",
      image: "",
    };
    onUpdate("examples", [...examples, next]);
  };

  const updateExample = (
    index: number,
    patch: Partial<QuestionExample>
  ) => {
    const next = [...examples];
    next[index] = { ...next[index], ...patch };
    onUpdate("examples", next);
  };

  const removeExample = (index: number) => {
    onUpdate(
      "examples",
      examples.filter((_, idx) => idx !== index)
    );
  };

  const addConstraint = () => {
    const cleaned = constraintInput.trim();
    if (cleaned) {
      onUpdate("constraints", [...form.constraints, cleaned]);
    }
    setConstraintInput("");
  };

  const removeConstraint = (index: number) => {
    onUpdate(
      "constraints",
      form.constraints.filter((_, idx) => idx !== index)
    );
  };

  return (
    <div className="space-y-6">
      <div>
        <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
          Problem Statement (Markdown Supported){" "}
          <span className="text-[var(--hard)]">*</span>
        </label>
        <textarea
          required
          rows={8}
          value={form.statement}
          onChange={(e) => onUpdate("statement", e.target.value)}
          placeholder="Given an array of integers nums and an integer target, return indices of the two numbers such that they add up to target..."
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--inset)] p-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] resize-y focus:outline-none focus:border-[var(--accent)] leading-relaxed"
        />
      </div>

      {/* Examples Editor */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h4 className="text-xs font-semibold text-[var(--ink)]">
              Worked Examples ({examples.length})
            </h4>
            <p className="text-[11px] text-[var(--muted)]">
              Displayed inside the student problem pane alongside the prompt.
            </p>
          </div>
          <Button
            variant="secondary"
            size="xs"
            leftIcon={<Plus className="w-3.5 h-3.5" />}
            onClick={addExample}
          >
            Add Example
          </Button>
        </div>

        <div className="space-y-3">
          {examples.map((ex, idx) => (
            <div
              key={idx}
              className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--ink)]">
                  Example #{idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => removeExample(idx)}
                  aria-label={`Remove example ${idx + 1}`}
                  className="p-1 rounded text-[var(--subtle)] hover:text-[var(--hard)] transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                    Input
                  </label>
                  <textarea
                    rows={2}
                    value={ex.input}
                    onChange={(e) => updateExample(idx, { input: e.target.value })}
                    placeholder="nums = [2,7,11,15], target = 9"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                    Output
                  </label>
                  <textarea
                    rows={2}
                    value={ex.output}
                    onChange={(e) => updateExample(idx, { output: e.target.value })}
                    placeholder="[0, 1]"
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                    Explanation (Optional)
                  </label>
                  <textarea
                    rows={3}
                    value={ex.explanation ?? ""}
                    onChange={(e) =>
                      updateExample(idx, { explanation: e.target.value })
                    }
                    placeholder="Because nums[0] + nums[1] == 9..."
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 text-xs text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                    Image URL (Optional)
                  </label>
                  <input
                    type="url"
                    value={ex.image ?? ""}
                    onChange={(e) => updateExample(idx, { image: e.target.value })}
                    placeholder="https://example.com/example-diagram.png"
                    className="w-full h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              </div>
            </div>
          ))}

          {examples.length === 0 && (
            <p className="text-[11px] text-[var(--subtle)] italic">
              No examples added yet. Click &ldquo;Add Example&rdquo; to display walkthroughs.
            </p>
          )}
        </div>
      </div>

      {/* Constraints */}
      <div>
        <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
          Constraints
        </label>
        <div className="flex gap-2 mb-2">
          <input
            type="text"
            value={constraintInput}
            onChange={(e) => setConstraintInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addConstraint();
              }
            }}
            placeholder="e.g. 2 <= nums.length <= 10^4"
            className="flex-1 h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
          <Button variant="secondary" size="sm" onClick={addConstraint}>
            Add
          </Button>
        </div>

        <div className="space-y-1.5">
          {form.constraints.map((c, idx) => (
            <div
              key={idx}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 py-1.5 text-xs font-mono text-[var(--ink)]"
            >
              <span className="break-all">• {c}</span>
              <button
                type="button"
                onClick={() => removeConstraint(idx)}
                aria-label={`Remove constraint ${idx + 1}`}
                className="text-[var(--subtle)] hover:text-[var(--hard)] shrink-0 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          {form.constraints.length === 0 && (
            <p className="text-[11px] text-[var(--subtle)] italic">
              No constraints listed.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
