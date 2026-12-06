"use client";

import React from "react";
import {
  Bookmark,
  Check,
  FolderCode,
  Play,
  RotateCcw,
  Terminal,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { SUPPORTED_LANGUAGES } from "@/config/languages";

export interface CompilerToolbarProps {
  language: string;
  onLanguageChange: (language: string) => void;
  isRunning: boolean;
  savedSuccess: boolean;
  savedCount: number;
  onSave: () => void;
  onOpenSaved: () => void;
  onRequestReset: () => void;
  onRun: () => void;
}

export const CompilerToolbar: React.FC<CompilerToolbarProps> = ({
  language,
  onLanguageChange,
  isRunning,
  savedSuccess,
  savedCount,
  onSave,
  onOpenSaved,
  onRequestReset,
  onRun,
}) => {
  return (
    <div className="min-h-[48px] py-1.5 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-3 sm:px-4 flex flex-wrap items-center justify-between gap-2 shrink-0">
      {/* Left: Brand & Language Picker */}
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)] shrink-0">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]">
            <Terminal className="w-3.5 h-3.5" />
          </span>
          <span className="hidden sm:inline">Sandbox Compiler</span>
          <span className="sm:hidden">Compiler</span>
        </div>

        <span
          aria-hidden="true"
          className="h-4 w-px bg-[var(--border)] shrink-0"
        />

        <div className="flex items-center gap-2 min-w-0">
          <label
            htmlFor="compiler-language-select"
            className="hidden sm:inline text-[11px] font-medium text-[var(--muted)]"
          >
            Language
          </label>
          <select
            id="compiler-language-select"
            aria-label="Select programming language"
            value={language}
            onChange={(e) => onLanguageChange(e.target.value)}
            disabled={isRunning}
            className="h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer disabled:opacity-50"
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.id} value={lang.id}>
                {lang.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Right: Snippets Drawer, Save, Reset, Run */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <Button
          variant="secondary"
          size="sm"
          leftIcon={<FolderCode className="w-3.5 h-3.5 text-[var(--accent)]" />}
          onClick={onOpenSaved}
          className="text-xs"
        >
          <span className="hidden sm:inline">Saved Snippets ({savedCount})</span>
          <span className="sm:hidden">Snippets ({savedCount})</span>
        </Button>

        <Button
          variant="secondary"
          size="sm"
          disabled={isRunning}
          onClick={onSave}
          title="Save current code snippet"
          leftIcon={
            savedSuccess ? (
              <Check className="w-3.5 h-3.5 text-[var(--easy)]" />
            ) : (
              <Bookmark className="w-3.5 h-3.5" />
            )
          }
          className={savedSuccess ? "text-[var(--easy)]" : undefined}
        >
          <span className="hidden md:inline">
            {savedSuccess ? "Saved" : "Save"}
          </span>
        </Button>

        <Button
          variant="secondary"
          size="sm"
          disabled={isRunning}
          onClick={onRequestReset}
          title="Reset code to default template"
          leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
        >
          <span className="hidden md:inline">Reset</span>
        </Button>

        <Button
          variant="primary"
          size="sm"
          loading={isRunning}
          leftIcon={!isRunning ? <Play className="w-3 h-3 fill-current" /> : undefined}
          onClick={onRun}
        >
          {isRunning ? "Running…" : "Run"}
        </Button>
      </div>
    </div>
  );
};
