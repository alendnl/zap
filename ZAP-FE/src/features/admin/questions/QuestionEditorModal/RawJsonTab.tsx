"use client";

import React, { useState } from "react";
import { AlertTriangle, Check, Copy } from "lucide-react";
import { ZAP_QUESTION_GENERATOR_PROMPT } from "@/constants/questionPrompt";
import { useToast } from "@/components/ui/ToastProvider";
import { Button } from "@/components/ui/Button";
import {
  DEFAULT_IO_SCHEMA,
  DEFAULT_STARTER_CODE,
  EMPTY_QUESTION_FORM,
  type QuestionFormData,
} from "@/types/question";

export interface RawJsonTabProps {
  jsonText: string;
  onChangeJsonText: (value: string) => void;
  onApplyParsedForm: (nextForm: QuestionFormData) => void;
}

export const RawJsonTab: React.FC<RawJsonTabProps> = ({
  jsonText,
  onChangeJsonText,
  onApplyParsedForm,
}) => {
  const toast = useToast();
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [promptCopied, setPromptCopied] = useState(false);

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(ZAP_QUESTION_GENERATOR_PROMPT);
      setPromptCopied(true);
      toast.success(
        "AI Question Generator Prompt copied",
        "Paste it with your raw problem and test cases into any AI chat."
      );
      setTimeout(() => setPromptCopied(false), 2500);
    } catch {
      setJsonError("Clipboard copy failed. Please allow clipboard access.");
    }
  };

  const handleApplyJson = () => {
    setJsonError(null);
    try {
      const parsed = JSON.parse(jsonText) as Partial<QuestionFormData>;
      if (!parsed.title || !parsed.slug || !parsed.statement) {
        throw new Error(
          "JSON must at least contain 'title', 'slug', and 'statement'."
        );
      }
      const merged: QuestionFormData = {
        ...EMPTY_QUESTION_FORM,
        ...parsed,
        tags: parsed.tags ?? [],
        examples: parsed.examples ?? [],
        constraints: parsed.constraints ?? [],
        testCases: parsed.testCases ?? [],
        executionLimits: {
          ...EMPTY_QUESTION_FORM.executionLimits,
          ...(parsed.executionLimits ?? {}),
        },
        supportedLanguages:
          parsed.supportedLanguages ?? EMPTY_QUESTION_FORM.supportedLanguages,
        starterCode: parsed.starterCode ?? DEFAULT_STARTER_CODE,
        ioSchema: parsed.ioSchema ?? DEFAULT_IO_SCHEMA,
      };
      onApplyParsedForm(merged);
      toast.success("JSON successfully applied to form fields.");
    } catch (err: unknown) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON format.");
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[var(--muted)]">
          Paste a generated Question JSON or copy the AI prompt to convert raw problems &amp; test cases.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="xs"
            leftIcon={
              promptCopied ? (
                <Check className="w-3.5 h-3.5 text-[var(--easy)]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )
            }
            onClick={() => void handleCopyPrompt()}
          >
            {promptCopied ? "Prompt Copied" : "Copy AI Prompt"}
          </Button>
          <Button variant="primary" size="xs" onClick={handleApplyJson}>
            Apply JSON to Form
          </Button>
        </div>
      </div>

      {jsonError && (
        <div className="rounded-lg border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-2.5 text-xs text-[var(--hard)] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{jsonError}</span>
        </div>
      )}

      <textarea
        rows={16}
        value={jsonText}
        onChange={(e) => onChangeJsonText(e.target.value)}
        className="w-full rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)] leading-relaxed"
      />
    </div>
  );
};
