"use client";

import React from "react";
import { Check } from "lucide-react";
import { SUPPORTED_LANGUAGES } from "@/config/languages";
import type { QuestionFormData } from "@/types/question";
import { cn } from "@/lib/cn";

export interface LimitsLanguagesTabProps {
  form: QuestionFormData;
  onUpdate: <K extends keyof QuestionFormData>(
    key: K,
    value: QuestionFormData[K]
  ) => void;
}

export const LimitsLanguagesTab: React.FC<LimitsLanguagesTabProps> = ({
  form,
  onUpdate,
}) => {
  const toggleLanguage = (langId: string) => {
    const current = form.supportedLanguages ?? [];
    if (current.includes(langId)) {
      if (current.length <= 1) return;
      onUpdate(
        "supportedLanguages",
        current.filter((item) => item !== langId)
      );
      return;
    }
    onUpdate("supportedLanguages", [...current, langId]);
  };

  return (
    <div className="space-y-6">
      <div>
        <h4 className="text-xs font-semibold text-[var(--ink)] mb-2">
          Execution Resource Bounds
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
              Time Limit (ms)
            </label>
            <input
              type="number"
              min={100}
              value={form.executionLimits.timeMs}
              onChange={(e) =>
                onUpdate("executionLimits", {
                  ...form.executionLimits,
                  timeMs: Number(e.target.value) || 2000,
                })
              }
              className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
              Memory Limit (MB)
            </label>
            <input
              type="number"
              min={16}
              value={form.executionLimits.memoryMb}
              onChange={(e) =>
                onUpdate("executionLimits", {
                  ...form.executionLimits,
                  memoryMb: Number(e.target.value) || 256,
                })
              }
              className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
              Max Output Limit (KB)
            </label>
            <input
              type="number"
              min={16}
              value={form.executionLimits.outputKb}
              onChange={(e) =>
                onUpdate("executionLimits", {
                  ...form.executionLimits,
                  outputKb: Number(e.target.value) || 1024,
                })
              }
              className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>
      </div>

      <div>
        <h4 className="text-xs font-semibold text-[var(--ink)] mb-1">
          Supported Compiler &amp; Runner Languages
        </h4>
        <p className="text-[11px] text-[var(--muted)] mb-3">
          Select which languages candidates can submit solutions in (minimum 1 required).
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {SUPPORTED_LANGUAGES.map((lang) => {
            const isChecked = (form.supportedLanguages ?? []).includes(lang.id);
            return (
              <button
                key={lang.id}
                type="button"
                onClick={() => toggleLanguage(lang.id)}
                aria-pressed={isChecked}
                className={cn(
                  "p-3 rounded-xl border flex items-center justify-between gap-2 text-left transition-colors cursor-pointer",
                  isChecked
                    ? "bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--ink)]"
                    : "bg-[var(--inset)] border-[var(--border)] text-[var(--muted)] hover:bg-[var(--surface-hover)]"
                )}
              >
                <div>
                  <span className="block text-xs font-semibold">{lang.label}</span>
                  <span className="block text-[10px] font-mono text-[var(--subtle)]">
                    {lang.filename}
                  </span>
                </div>
                <span
                  className={cn(
                    "w-4 h-4 rounded flex items-center justify-center border shrink-0",
                    isChecked
                      ? "bg-[var(--accent)] border-transparent text-[var(--accent-ink)]"
                      : "border-[var(--border-strong)]"
                  )}
                >
                  {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
