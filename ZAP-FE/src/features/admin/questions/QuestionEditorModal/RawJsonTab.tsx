"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Copy, Download, Loader2 } from "lucide-react";
import { ZAP_QUESTION_GENERATOR_PROMPT } from "@/constants/questionPrompt";
import { useToast } from "@/components/ui/ToastProvider";
import { Button } from "@/components/ui/Button";
import { parseQuestionJson, toQuestionJson } from "@/lib/questionJson";
import type { EditorTestCaseMeta, QuestionFormData } from "@/types/question";

export interface RawJsonTabProps {
  form: QuestionFormData;
  testMeta?: Readonly<Record<string, EditorTestCaseMeta>>;
  loadingAllTests?: boolean;
  loadAllError?: string | null;
  onLoadAllTests?: () => Promise<void>;
  onApplyParsedForm: (nextForm: QuestionFormData, preservedUnloadedIds: ReadonlySet<string>) => void;
}

export const RawJsonTab: React.FC<RawJsonTabProps> = ({
  form,
  testMeta,
  loadingAllTests = false,
  loadAllError = null,
  onLoadAllTests,
  onApplyParsedForm,
}) => {
  const toast = useToast();
  const unloadedCount = useMemo(
    () =>
      testMeta
        ? form.testCases.filter((tc) => testMeta[tc.id] && !testMeta[tc.id].loaded).length
        : 0,
    [form.testCases, testMeta]
  );

  const [json, setJson] = useState(() => toQuestionJson(form, testMeta));
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [promptCopied, setPromptCopied] = useState(false);

  // Refresh the displayed JSON after "Load all tests" fills in saved texts.
  const prevUnloadedRef = React.useRef(unloadedCount);
  useEffect(() => {
    if (prevUnloadedRef.current > 0 && unloadedCount === 0) {
      setJson(toQuestionJson(form, testMeta));
    }
    prevUnloadedRef.current = unloadedCount;
  }, [unloadedCount, form, testMeta]);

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
      const parsed = parseQuestionJson(json, form);
      onApplyParsedForm(parsed.form, parsed.preservedUnloadedIds);
      if (!form.languageLimits && json.text.includes('"languageLimits"')) {
        toast.warning("JSON applied without languageLimits", "This server has one set of limits for all languages.");
      } else {
        toast.success("JSON successfully applied to form fields.");
      }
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
          {unloadedCount > 0 && onLoadAllTests && (
            <Button
              variant="secondary"
              size="xs"
              disabled={loadingAllTests}
              leftIcon={
                loadingAllTests ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )
              }
              onClick={() => void onLoadAllTests()}
            >
              {loadingAllTests ? "Loading tests..." : `Load all tests (${unloadedCount})`}
            </Button>
          )}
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

      {(jsonError || loadAllError) && (
        <div className="rounded-lg border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-2.5 text-xs text-[var(--hard)] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{jsonError ?? loadAllError}</span>
        </div>
      )}

      {unloadedCount > 0 && (
        <p className="text-[11px] text-[var(--muted)]">
          {unloadedCount} saved test{unloadedCount === 1 ? " is" : "s are"} shown as {'{"notLoaded": ..., "characters": ...}'}. Click &ldquo;Load all tests&rdquo; to fill in full texts before copying.
        </p>
      )}

      {json.bigTexts.size > 0 && (
        <p className="text-[11px] text-[var(--muted)]">
          Big test texts are shown as {'{"bigText": ...}'}. Leave such an entry as it is to keep the full text, or put a text in its place. The Test Cases tab has the full texts as files.
        </p>
      )}

      <textarea
        rows={16}
        value={json.text}
        onChange={(e) => setJson({ ...json, text: e.target.value })}
        className="w-full rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 text-xs font-mono text-[var(--ink)] resize-y focus:outline-none focus:border-[var(--accent)] leading-relaxed"
      />
    </div>
  );
};
