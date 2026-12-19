"use client";

import React, { useMemo } from "react";
import type { OnMount } from "@monaco-editor/react";
import { AlertTriangle, BookOpen, Play, RotateCcw, Send, X, XCircle } from "lucide-react";
import {
  MonacoCodeEditor,
  type CopyPasteBlockedAction,
} from "@/components/editor/MonacoCodeEditor";
import { Button } from "@/components/ui/Button";
import {
  SUPPORTED_LANGUAGES,
  normalizeLanguageId,
  type SupportedLanguageId,
} from "@/config/languages";

export interface EditorPaneProps {
  language: string;
  onLanguageChange: (lang: string) => void;
  supportedLanguages?: string[];
  code: string;
  onCodeChange: (code: string) => void;
  onRun: () => void;
  onSubmit: () => void;
  onCancel?: () => void;
  onReset?: () => void;
  isRunning: boolean;
  isCancelling?: boolean;
  statusText?: string;
  warningNotice?: string | null;
  onDismissWarning?: () => void;
  preventCopyPaste?: boolean;
  onCopyPasteBlocked?: (action: CopyPasteBlockedAction) => void;
  onOpenSyntaxHelper?: () => void;
  controlsExtra?: React.ReactNode;
  onEditorMount?: OnMount;
}

export const EditorPane: React.FC<EditorPaneProps> = ({
  language,
  onLanguageChange,
  supportedLanguages,
  code,
  onCodeChange,
  onRun,
  onSubmit,
  onCancel,
  onReset,
  isRunning,
  isCancelling = false,
  statusText,
  warningNotice,
  onDismissWarning,
  preventCopyPaste = false,
  onCopyPasteBlocked,
  onOpenSyntaxHelper,
  controlsExtra,
  onEditorMount,
}) => {
  const languageOptions = useMemo(() => {
    if (!supportedLanguages || supportedLanguages.length === 0) {
      return SUPPORTED_LANGUAGES;
    }
    const allowed = new Set<SupportedLanguageId>(
      supportedLanguages.map((item) => normalizeLanguageId(item))
    );
    const filtered = SUPPORTED_LANGUAGES.filter((cfg) => allowed.has(cfg.id));
    return filtered.length > 0 ? filtered : SUPPORTED_LANGUAGES;
  }, [supportedLanguages]);

  const normalizedLang = normalizeLanguageId(language);

  return (
    <div className="h-full min-h-0 min-w-0 flex flex-col bg-[var(--inset)]">
      <div className="min-h-[44px] py-1.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-3 sm:px-3.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <label
            htmlFor="workspace-language-select"
            className="text-[11px] font-medium text-[var(--muted)]"
          >
            Language
          </label>
          <select
            id="workspace-language-select"
            value={normalizedLang}
            onChange={(e) => onLanguageChange(e.target.value)}
            disabled={isRunning}
            className="h-7 bg-[var(--surface)] text-[var(--ink)] border border-[var(--border)] rounded-md px-2.5 text-xs font-semibold focus:outline-none focus:border-[var(--accent)] disabled:opacity-50 cursor-pointer"
          >
            {languageOptions.map((cfg) => (
              <option key={cfg.id} value={cfg.id}>
                {cfg.label}
              </option>
            ))}
          </select>

          {onOpenSyntaxHelper && (
            <Button
              variant="secondary"
              size="xs"
              onClick={onOpenSyntaxHelper}
              title={`Open ${normalizedLang.toUpperCase()} syntax reference`}
              leftIcon={<BookOpen className="w-3 h-3 text-[var(--accent)]" />}
            >
              <span>Syntax</span>
            </Button>
          )}

          {statusText && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[var(--info-bg)] border border-[var(--info)]/30 text-[11px] font-mono text-[var(--info)]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--info)] animate-pulse" />
              <span>{statusText}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {onReset && (
            <Button
              variant="secondary"
              size="xs"
              onClick={onReset}
              disabled={isRunning}
              title={`Reset ${normalizedLang.toUpperCase()} code`}
              leftIcon={<RotateCcw className="w-3 h-3" />}
            >
              <span>Reset</span>
            </Button>
          )}

          {isRunning && onCancel && (
            <Button
              variant="danger"
              size="xs"
              loading={isCancelling}
              onClick={onCancel}
              leftIcon={<XCircle className="w-3 h-3" />}
            >
              Cancel
            </Button>
          )}

          <Button
            variant="secondary"
            size="xs"
            onClick={onRun}
            disabled={isRunning}
            leftIcon={<Play className="w-3 h-3" />}
          >
            {isRunning ? "Running..." : "Run"}
          </Button>

          <Button
            variant="primary"
            size="xs"
            onClick={onSubmit}
            disabled={isRunning}
            leftIcon={<Send className="w-3 h-3" />}
          >
            {isRunning ? "Evaluating..." : "Submit"}
          </Button>
        </div>
      </div>

      {warningNotice && (
        <div className="flex items-center gap-2 px-4 py-2 bg-[var(--med-bg)] border-b border-[var(--med)]/30 text-xs text-[var(--med)] shrink-0">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="font-medium flex-1">{warningNotice}</span>
          {onDismissWarning && (
            <button
              onClick={onDismissWarning}
              type="button"
              className="p-0.5 rounded hover:bg-[var(--surface-hover)] cursor-pointer transition-colors"
              title="Dismiss warning"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 min-w-0 w-full relative">
        <MonacoCodeEditor
          language={normalizedLang}
          value={code}
          onChange={onCodeChange}
          preventCopyPaste={preventCopyPaste}
          onCopyPasteBlocked={onCopyPasteBlocked}
          onRunShortcut={onRun}
          onSubmitShortcut={onSubmit}
          controlsExtra={controlsExtra}
          onMount={onEditorMount}
        />
      </div>
    </div>
  );
};
