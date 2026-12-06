"use client";

import React from "react";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, ChevronLeft, LogOut, Zap } from "lucide-react";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { Student } from "@/types/auth";
import type { QuestionData } from "./QuestionPane";

export interface WorkspaceHeaderProps {
  question: QuestionData;
  isSolved: boolean;
  student: Student | null;
  onBackToCatalog?: () => void;
  onOpenAuthModal: () => void;
  onLogout: () => void;
  restoredNotice?: string | null;
  rateLimitWarning?: string | null;
  errorNotice?: string | null;
}

function difficultyVariant(difficulty: string): "easy" | "medium" | "hard" | "neutral" {
  switch (difficulty.toUpperCase()) {
    case "EASY":
      return "easy";
    case "MEDIUM":
      return "medium";
    case "HARD":
      return "hard";
    default:
      return "neutral";
  }
}

export const WorkspaceHeader: React.FC<WorkspaceHeaderProps> = ({
  question,
  isSolved,
  student,
  onBackToCatalog,
  onOpenAuthModal,
  onLogout,
  restoredNotice,
  rateLimitWarning,
  errorNotice,
}) => {
  const difficultyLabel =
    question.difficulty.charAt(0) + question.difficulty.slice(1).toLowerCase();

  return (
    <header className="h-[52px] border-b border-[var(--border)] bg-[var(--bg-elevated)] flex items-center px-3 sm:px-4 gap-2 sm:gap-3 shrink-0">
      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
        {onBackToCatalog ? (
          <Button
            variant="secondary"
            size="xs"
            onClick={onBackToCatalog}
            leftIcon={<ChevronLeft className="w-3.5 h-3.5" />}
            className="shrink-0"
          >
            <span className="hidden sm:inline">Back to Problems</span>
            <span className="sm:hidden">Back</span>
          </Button>
        ) : (
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)] text-[11px] font-medium text-[var(--ink)] transition-colors shrink-0"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Back to Problems</span>
            <span className="sm:hidden">Back</span>
          </Link>
        )}

        <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] shrink-0">
          <Zap className="w-4 h-4 fill-current" />
        </span>

        <div className="h-4 w-px bg-[var(--border)] shrink-0" />

        <span className="text-xs font-semibold truncate max-w-sm text-[var(--ink)]">
          {question.title}
        </span>

        <Badge variant={difficultyVariant(question.difficulty)} dot className="shrink-0">
          {difficultyLabel}
        </Badge>

        {isSolved && (
          <Badge
            variant="easy"
            icon={<CheckCircle2 className="w-3 h-3" />}
            className="hidden sm:inline-flex shrink-0"
          >
            Solved
          </Badge>
        )}
      </div>

      <div className="ml-auto flex items-center gap-2 shrink-0">
        {restoredNotice && (
          <span className="hidden md:inline-block text-[11px] font-mono px-2 py-0.5 rounded-md bg-[var(--easy-bg)] border border-[var(--easy)]/25 text-[var(--easy)]">
            {restoredNotice}
          </span>
        )}

        {rateLimitWarning ? (
          <span className="hidden lg:inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-md bg-[var(--med-bg)] border border-[var(--med)]/30 text-[var(--med)]">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>{rateLimitWarning}</span>
          </span>
        ) : errorNotice ? (
          <span className="hidden lg:inline-block text-[11px] font-mono px-2 py-0.5 rounded-md bg-[var(--hard-bg)] border border-[var(--hard)]/25 text-[var(--hard)] max-w-xs truncate">
            {errorNotice}
          </span>
        ) : null}

        {student ? (
          <div className="hidden sm:flex items-center gap-2 border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 rounded-lg text-xs">
            <span className="font-semibold text-[11px] text-[var(--ink)] max-w-[120px] truncate">
              {student.name}
            </span>
            <span className="text-[var(--subtle)] text-[10px] font-mono">
              {student.studentId}
            </span>
            <button
              onClick={onLogout}
              title="Sign out"
              type="button"
              className="ml-0.5 text-[var(--muted)] hover:text-[var(--hard)] p-0.5 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <Button variant="primary" size="xs" onClick={onOpenAuthModal}>
            Sign in
          </Button>
        )}

        <ThemeToggle />
      </div>
    </header>
  );
};
