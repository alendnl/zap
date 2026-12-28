"use client";

import React from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { HostQuizSummary, LiveStatus } from "@/types/quiz";

const LIVE_LABELS: Record<LiveStatus | "", string> = {
  LOBBY: "Waiting room",
  QUESTION: "Question open",
  LEADERBOARD: "Leaderboard",
  FINISHED: "Being saved",
  "": "Interrupted",
};

export function quizStatusLabel(status: HostQuizSummary["status"], live: LiveStatus | ""): string {
  if (status === "DRAFT") return "Draft";
  return status === "COMPLETED" ? "Completed" : LIVE_LABELS[live];
}

interface QuizListProps {
  quizzes: HostQuizSummary[];
  loading: boolean;
  error: string | null;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (quiz: HostQuizSummary) => void;
  onRefresh: () => void;
}

export const QuizList: React.FC<QuizListProps> = ({
  quizzes,
  loading,
  error,
  selectedId,
  onSelect,
  onDelete,
  onRefresh,
}) => (
  <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] overflow-hidden">
    <div className="px-4 py-2 border-b border-[var(--border-muted)] bg-[var(--surface)] flex items-center justify-between">
      <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
        Quizzes ({quizzes.length})
      </h2>
      <Button
        variant="ghost"
        size="xs"
        title="Refresh the list"
        aria-label="Refresh the list"
        onClick={onRefresh}
        disabled={loading}
      >
        <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
      </Button>
    </div>
    {error && quizzes.length === 0 ? (
      <div className="p-6 text-center space-y-3">
        <p className="text-xs text-[var(--hard)]">{error}</p>
        <Button size="sm" onClick={onRefresh}>Try again</Button>
      </div>
    ) : loading && quizzes.length === 0 ? (
      <div className="p-6 text-center text-xs text-[var(--muted)]">Loading quizzes...</div>
    ) : quizzes.length === 0 ? (
      <div className="p-6 text-center space-y-2">
        <p className="text-sm font-semibold text-[var(--ink)]">No quizzes yet</p>
        <p className="text-xs text-[var(--muted)]">
          Click &ldquo;New Quiz (JSON Bulk)&rdquo; to upload your first quiz.
        </p>
      </div>
    ) : (
      <div className="divide-y divide-[var(--border-muted)] max-h-[70vh] overflow-y-auto">
        {quizzes.map((q) => (
          <div
            key={q.id}
            className={cn(
              "transition-colors flex items-start justify-between gap-2 pr-3",
              q.id === selectedId
                ? "bg-[var(--accent-soft)]/50 border-l-2 border-l-[var(--accent)]"
                : "hover:bg-[var(--surface-hover)]/50"
            )}
          >
            <button
              type="button"
              onClick={() => onSelect(q.id)}
              className="min-w-0 flex-1 text-left px-4 py-3.5 cursor-pointer"
            >
              <span className="block text-sm font-semibold text-[var(--ink)] truncate">{q.title}</span>
              <span className="block text-[11px] text-[var(--muted)] mt-0.5">
                {quizStatusLabel(q.status, q.liveStatus)} · {q.questionCount} Qs · {q.players} joined
              </span>
            </button>
            <button
              type="button"
              title="Delete quiz"
              aria-label={`Delete ${q.title}`}
              onClick={() => onDelete(q)}
              className="mt-3 p-1.5 rounded-lg text-[var(--muted)] hover:text-[var(--hard)] hover:bg-[var(--hard-bg)] cursor-pointer shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    )}
  </div>
);
