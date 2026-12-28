"use client";

import React from "react";
import { ArrowRight, Radio, RefreshCw, Trophy, Users } from "lucide-react";
import { cn } from "@/lib/cn";
import type { QuizSummary } from "@/types/quiz";

interface LiveQuizCatalogProps {
  quizzes: QuizSummary[];
  loading: boolean;
  error: string | null;
  openingQuizId: string | null;
  onRefresh: () => void;
  onOpenQuiz: (id: string) => void;
}

const BADGES = {
  LOBBY: { label: "Waiting Room Open", cls: "bg-amber-500/15 text-[var(--med)] border-amber-400/30" },
  QUESTION: { label: "Live Now", cls: "bg-emerald-500/15 text-[var(--easy)] border-emerald-400/30" },
  LEADERBOARD: { label: "In Progress", cls: "bg-sky-500/15 text-[var(--info)] border-sky-400/30" },
  FINISHED: { label: "Completed", cls: "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)]" },
  "": { label: "Interrupted", cls: "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)]" },
};

export const LiveQuizCatalog: React.FC<LiveQuizCatalogProps> = ({
  quizzes,
  loading,
  error,
  openingQuizId,
  onRefresh,
  onOpenQuiz,
}) => {
  return (
    <div className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3 py-1 text-xs font-semibold text-[var(--accent)] mb-2">
            <Radio className="w-3.5 h-3.5 animate-pulse" />
            <span>Real-Time Speed Quiz</span>
          </div>
          <h1 className="text-2xl font-bold text-[var(--ink)]">Live Quiz Arena</h1>
          <p className="text-sm text-[var(--muted)] mt-1">
            Join the waiting room. Questions start when the host launches each round — faster
            correct answers earn higher points.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-elevated)] px-3.5 py-2 text-xs font-semibold text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-[var(--hard)]">
          {error}
        </div>
      )}

      {loading && quizzes.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2].map((i) => (
            <div
              key={i}
              className="h-44 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] animate-pulse"
            />
          ))}
        </div>
      ) : quizzes.length === 0 ? (
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] px-6 py-14 text-center">
          <Trophy className="w-10 h-10 text-[var(--muted)] mx-auto mb-3 opacity-60" />
          <h2 className="text-base font-semibold text-[var(--ink)]">No Live Quizzes Open Yet</h2>
          <p className="text-sm text-[var(--muted)] mt-1 max-w-md mx-auto">
            When a host opens a quiz, it appears here. Press Refresh to look again.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {quizzes.map((q) => {
            const badge = q.status === "COMPLETED" ? BADGES.FINISHED : BADGES[q.liveStatus];
            const isOpening = openingQuizId === q.id;
            return (
              <div
                key={q.id}
                className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 flex flex-col justify-between gap-4 hover:border-[var(--accent)]/50 transition-colors"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold",
                        badge.cls
                      )}
                    >
                      {q.liveStatus === "QUESTION" && (
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                      )}
                      {badge.label}
                    </span>
                    <span className="text-xs font-mono text-[var(--muted)]">
                      {q.questionCount} Questions
                    </span>
                  </div>

                  <h2 className="text-lg font-bold text-[var(--ink)] line-clamp-1">{q.title}</h2>
                  {q.description && (
                    <p className="text-xs text-[var(--muted)] line-clamp-2">{q.description}</p>
                  )}
                </div>

                <div className="flex items-center justify-between pt-3 border-t border-[var(--border-muted)]">
                  <div className="flex items-center gap-4 text-xs text-[var(--muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
                      {q.players} joined
                    </span>
                  </div>

                  <button
                    type="button"
                    disabled={openingQuizId !== null}
                    onClick={() => onOpenQuiz(q.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent)] px-4 py-2 text-xs font-bold text-[var(--accent-ink)] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-50"
                  >
                    <span>
                      {isOpening
                        ? "Opening..."
                        : q.status === "COMPLETED"
                          ? "View Leaderboard"
                          : "Enter Quiz"}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
