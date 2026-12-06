"use client";

import React from "react";
import { Check, Plus, Trash2 } from "lucide-react";
import type { ContentType, MCQFormData, MCQOption } from "@/types/mcq";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { MCQ_CODE_LANGUAGES } from "./ContentTab";

export interface OptionsTabProps {
  form: MCQFormData;
  onUpdate: <K extends keyof MCQFormData>(key: K, value: MCQFormData[K]) => void;
}

export const OptionsTab: React.FC<OptionsTabProps> = ({ form, onUpdate }) => {
  const updateOption = (index: number, patch: Partial<MCQOption>) => {
    const next = [...form.options];
    next[index] = { ...next[index], ...patch };
    onUpdate("options", next);
  };

  const setCorrectOption = (index: number) => {
    onUpdate(
      "options",
      form.options.map((opt, idx) => ({ ...opt, isCorrect: idx === index }))
    );
  };

  const addOption = () => {
    const nextOption: MCQOption = {
      id: `opt-${Date.now()}-${form.options.length + 1}`,
      type: "text",
      text: "",
      code: "",
      codeLanguage: "python",
      imageUrl: "",
      isCorrect: form.options.length === 0,
      explanation: "",
    };
    onUpdate("options", [...form.options, nextOption]);
  };

  const removeOption = (index: number) => {
    if (form.options.length <= 2) return;
    const next = form.options.filter((_, idx) => idx !== index);
    if (!next.some((opt) => opt.isCorrect) && next.length > 0) {
      next[0] = { ...next[0], isCorrect: true };
    }
    onUpdate("options", next);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
        <div>
          <h4 className="text-xs font-semibold text-[var(--ink)]">
            Multiple Choice Options ({form.options.length})
          </h4>
          <p className="text-[11px] text-[var(--muted)]">
            Options support text, code snippets, or diagrams. Mark one option as correct.
          </p>
        </div>
        <Button
          variant="primary"
          size="xs"
          leftIcon={<Plus className="w-3.5 h-3.5" />}
          onClick={addOption}
        >
          Add Option
        </Button>
      </div>

      <div className="space-y-3">
        {form.options.map((opt, idx) => {
          const letter = String.fromCharCode(65 + idx);
          return (
            <div
              key={opt.id || idx}
              className={cn(
                "rounded-xl border p-4 space-y-3 transition-colors",
                opt.isCorrect
                  ? "border-[var(--easy)]/45 bg-[var(--easy-bg)]"
                  : "border-[var(--border)] bg-[var(--inset)]"
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-md bg-[var(--surface)] border border-[var(--border)] text-[var(--ink)] font-bold text-xs flex items-center justify-center">
                    {letter}
                  </span>

                  <button
                    type="button"
                    onClick={() => setCorrectOption(idx)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold border transition-colors cursor-pointer",
                      opt.isCorrect
                        ? "bg-[var(--easy)] text-[var(--accent-ink)] border-transparent"
                        : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
                    )}
                  >
                    {opt.isCorrect ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Correct Answer</span>
                      </>
                    ) : (
                      <span>Mark as Correct</span>
                    )}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={opt.type}
                    onChange={(e) =>
                      updateOption(idx, { type: e.target.value as ContentType })
                    }
                    className="h-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] font-semibold text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
                  >
                    <option value="text" className="bg-[var(--surface)] text-[var(--ink)]">
                      String / Text
                    </option>
                    <option value="code" className="bg-[var(--surface)] text-[var(--ink)]">
                      Code Snippet
                    </option>
                    <option value="image" className="bg-[var(--surface)] text-[var(--ink)]">
                      Image Diagram
                    </option>
                  </select>

                  {form.options.length > 2 && (
                    <button
                      type="button"
                      onClick={() => removeOption(idx)}
                      aria-label={`Delete option ${letter}`}
                      className="p-1 rounded text-[var(--subtle)] hover:text-[var(--hard)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {opt.type === "text" && (
                <input
                  type="text"
                  value={opt.text ?? ""}
                  onChange={(e) => updateOption(idx, { text: e.target.value })}
                  placeholder={`Option ${letter} text string...`}
                  className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                />
              )}

              {opt.type === "code" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-[var(--muted)]">
                      Code Option
                    </span>
                    <select
                      value={opt.codeLanguage ?? "python"}
                      onChange={(e) =>
                        updateOption(idx, { codeLanguage: e.target.value })
                      }
                      className="h-7 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
                    >
                      {MCQ_CODE_LANGUAGES.map((lang) => (
                        <option
                          key={lang.id}
                          value={lang.id}
                          className="bg-[var(--surface)] text-[var(--ink)]"
                        >
                          {lang.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <textarea
                    value={opt.code ?? ""}
                    onChange={(e) => updateOption(idx, { code: e.target.value })}
                    rows={3}
                    placeholder={`Enter code snippet for Option ${letter}...`}
                    className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                </div>
              )}

              {opt.type === "image" && (
                <div className="space-y-2">
                  <input
                    type="url"
                    value={opt.imageUrl ?? ""}
                    onChange={(e) => updateOption(idx, { imageUrl: e.target.value })}
                    placeholder={`Option ${letter} image URL...`}
                    className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  {opt.imageUrl && (
                    <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 max-h-28 overflow-hidden flex items-center justify-center">
                      <img
                        src={opt.imageUrl}
                        alt={`Option ${letter}`}
                        className="max-h-24 object-contain"
                        onError={(e) => {
                          (e.currentTarget as HTMLElement).style.display = "none";
                        }}
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
