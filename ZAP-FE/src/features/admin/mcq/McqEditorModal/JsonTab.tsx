"use client";

import React, { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { EMPTY_MCQ_FORM, type MCQFormData } from "@/types/mcq";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/ToastProvider";

export interface JsonTabProps {
  jsonText: string;
  onChangeJsonText: (value: string) => void;
  onApplyParsedForm: (nextForm: MCQFormData) => void;
}

export const JsonTab: React.FC<JsonTabProps> = ({
  jsonText,
  onChangeJsonText,
  onApplyParsedForm,
}) => {
  const toast = useToast();
  const [jsonError, setJsonError] = useState<string | null>(null);

  const handleApplyJson = () => {
    setJsonError(null);
    try {
      const parsed = JSON.parse(jsonText) as Partial<MCQFormData>;
      if (!parsed.title || !parsed.statement) {
        throw new Error("JSON must include at least 'title' and 'statement'.");
      }
      const next: MCQFormData = {
        ...EMPTY_MCQ_FORM,
        ...parsed,
        tags: parsed.tags ?? [],
        options: parsed.options ?? EMPTY_MCQ_FORM.options,
      };
      onApplyParsedForm(next);
      toast.success("MCQ form updated from JSON.");
    } catch (err: unknown) {
      setJsonError(
        err instanceof Error
          ? err.message
          : "Invalid JSON format. Please check syntax."
      );
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-[var(--muted)]">
          Directly import or export the MCQ question JSON payload.
        </span>
        <Button variant="primary" size="xs" onClick={handleApplyJson}>
          Apply JSON
        </Button>
      </div>

      {jsonError && (
        <div className="rounded-lg border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-2.5 text-xs text-[var(--hard)] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{jsonError}</span>
        </div>
      )}

      <textarea
        value={jsonText}
        onChange={(e) => onChangeJsonText(e.target.value)}
        rows={16}
        className="w-full rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 font-mono text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] leading-relaxed"
      />
    </div>
  );
};
