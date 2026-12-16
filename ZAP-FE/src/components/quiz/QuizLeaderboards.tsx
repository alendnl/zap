"use client";

import React from "react";
import { Award, CheckCircle2, Clock, Crown, Medal, Trophy, XCircle, Zap } from "lucide-react";
import { cn } from "@/lib/cn";
import type { LeaderboardEntry } from "@/types/quiz";

function formatMs(ms?: number | null): string {
  if (ms === null || ms === undefined) return "—";
  return `${(ms / 1000).toFixed(2)}s`;
}

export function formatScore(score?: number | null): string {
  if (score === null || score === undefined) return "0";
  return Number(score.toFixed(2)).toString();
}

interface QuestionTop10LeaderboardProps {
  entries: LeaderboardEntry[];
  currentStudentId?: string;
  myRank?: number | null;
  myTotalScore?: number;
  questionNumber: number;
}

export const QuestionTop10Leaderboard: React.FC<QuestionTop10LeaderboardProps> = ({
  entries,
  currentStudentId,
  myRank,
  myTotalScore,
  questionNumber,
}) => {
  const inTop10 = currentStudentId
    ? entries.some((e) => e.studentId === currentStudentId)
    : false;
  const maxScore = entries.length > 0 ? Math.max(...entries.map((e) => e.totalScore), 1) : 1;

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] overflow-hidden shadow-xl">
      <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--border-muted)] bg-[var(--surface)]">
        <div className="flex items-center gap-2.5">
          <Trophy className="w-4 h-4 text-[var(--accent)]" />
          <h3 className="text-sm font-semibold text-[var(--ink)]">
            Top 10 Leaderboard — After Question {questionNumber}
          </h3>
        </div>
        <span className="text-[11px] font-medium text-[var(--muted)]">
          Max 10 pts / question · Speed + Accuracy
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="px-5 py-10 text-center text-sm text-[var(--muted)]">
          No participants have scored yet.
        </div>
      ) : (
        <div className="divide-y divide-[var(--border-muted)]">
          {entries.map((entry) => {
            const isMe = Boolean(currentStudentId && entry.studentId === currentStudentId);
            const barWidthPct = Math.max(8, Math.round((entry.totalScore / maxScore) * 100));
            return (
              <div
                key={entry.studentId}
                className={cn(
                  "relative flex items-center justify-between gap-3 px-5 py-3 transition-all hover:bg-[var(--surface-hover)]/50",
                  isMe && "bg-[var(--accent-soft)]/60 border-l-2 border-l-[var(--accent)]"
                )}
              >
                {/* Subtle animated relative score bar */}
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 bg-[var(--accent)]/[0.05] transition-all duration-500"
                  style={{ width: `${barWidthPct}%` }}
                />

                <div className="relative flex items-center gap-3 min-w-0">
                  <span
                    className={cn(
                      "w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0",
                      entry.rank === 1
                        ? "bg-amber-400/20 text-amber-300 border border-amber-400/40"
                        : entry.rank === 2
                          ? "bg-slate-300/15 text-slate-200 border border-slate-300/30"
                          : entry.rank === 3
                            ? "bg-orange-400/15 text-orange-300 border border-orange-400/30"
                            : "bg-[var(--surface)] text-[var(--muted)] border border-[var(--border-muted)]"
                    )}
                  >
                    #{entry.rank}
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-semibold text-[var(--ink)] truncate">
                        {entry.studentName}
                      </p>
                      {isMe && (
                        <span className="rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-ink)]">
                          YOU
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[var(--muted)] truncate">
                      {entry.collegeName || entry.studentEmail}
                    </p>
                  </div>
                </div>

                <div className="relative flex items-center gap-4 shrink-0">
                  <div className="hidden sm:flex items-center gap-1.5 text-xs">
                    {entry.questionCorrect === true ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : entry.questionCorrect === false ? (
                      <XCircle className="w-3.5 h-3.5 text-rose-400" />
                    ) : null}
                    <span
                      className={cn(
                        "font-mono font-medium",
                        entry.questionScore > 0 ? "text-emerald-400" : "text-[var(--muted)]"
                      )}
                    >
                      +{formatScore(entry.questionScore)}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[var(--subtle)] font-mono text-[11px]">
                      <Zap className="w-2.5 h-2.5 text-amber-400" />
                      {formatMs(entry.questionResponseMs)}
                    </span>
                  </div>

                  <div className="text-right min-w-[78px]">
                    <p className="text-sm font-bold font-mono text-[var(--ink)]">
                      {formatScore(entry.totalScore)} pts
                    </p>
                    <p className="text-[10px] text-[var(--muted)]">
                      {entry.correctCount} correct
                    </p>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!inTop10 && myRank != null && (
        <div className="px-5 py-2.5 bg-[var(--surface)] border-t border-[var(--border)] flex items-center justify-between text-xs">
          <span className="text-[var(--muted)]">Your Current Standing</span>
          <span className="font-mono font-semibold text-[var(--ink)]">
            Rank #{myRank} · {formatScore(myTotalScore)} pts
          </span>
        </div>
      )}
    </div>
  );
};

interface FinalQuizLeaderboardProps {
  top3: LeaderboardEntry[];
  next3: LeaderboardEntry[];
  currentStudentId?: string;
  myRank?: number | null;
  myTotalScore?: number;
  myCorrectCount?: number;
  totalQuestions: number;
}

export const FinalQuizLeaderboard: React.FC<FinalQuizLeaderboardProps> = ({
  top3,
  next3,
  currentStudentId,
  myRank,
  myTotalScore,
  myCorrectCount,
  totalQuestions,
}) => {
  const first = top3[0];
  const second = top3[1];
  const third = top3[2];

  // On mobile (< sm), render #1 first, #2 second, #3 third; on sm+ render classic podium (#2, #1, #3)
  const podiumOrder = [
    first ? { entry: first, place: 1 as const } : null,
    second ? { entry: second, place: 2 as const } : null,
    third ? { entry: third, place: 3 as const } : null,
  ].filter(Boolean) as Array<{ entry: LeaderboardEntry; place: 1 | 2 | 3 }>;

  return (
    <div className="space-y-6">
      {currentStudentId && myRank != null && (
        <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent-soft)]/40 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Award className="w-5 h-5 text-[var(--accent)]" />
            <div>
              <p className="text-xs font-medium text-[var(--muted)]">Your Final Result</p>
              <p className="text-sm font-bold text-[var(--ink)]">
                Rank #{myRank} · {formatScore(myTotalScore)} pts ({myCorrectCount ?? 0}/
                {totalQuestions} correct)
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Main layout: Top 3 Highlighted Podium + Ranks 4-6 Highlighted Right-Side Corner */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Top 3 Champions Stage */}
        <div className="lg:col-span-8 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 shadow-xl">
          <div className="flex items-center justify-between gap-2 mb-6">
            <div className="flex items-center gap-2.5">
              <Crown className="w-5 h-5 text-amber-400" />
              <div>
                <h2 className="text-lg font-bold text-[var(--ink)]">Top 3 Champions</h2>
                <p className="text-xs text-[var(--muted)]">
                  Highest combined accuracy and speed across all {totalQuestions} questions
                </p>
              </div>
            </div>
            <span className="rounded-full bg-amber-400/15 border border-amber-400/30 px-2.5 py-0.5 text-[10px] font-bold text-amber-300">
              PODIUM
            </span>
          </div>

          {podiumOrder.length === 0 ? (
            <p className="py-12 text-center text-sm text-[var(--muted)]">
              No final leaderboard entries recorded.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
              {podiumOrder.map(({ entry, place }) => {
                const isMe = Boolean(currentStudentId && entry.studentId === currentStudentId);
                const styles =
                  place === 1
                    ? "sm:order-2 border-amber-400/50 bg-gradient-to-b from-amber-500/20 to-[var(--surface)] sm:pb-8 sm:pt-7 shadow-lg shadow-amber-500/10"
                    : place === 2
                      ? "sm:order-1 border-slate-300/40 bg-gradient-to-b from-slate-400/15 to-[var(--surface)] sm:pb-6 sm:pt-5"
                      : "sm:order-3 border-orange-400/40 bg-gradient-to-b from-orange-500/15 to-[var(--surface)] sm:pb-5 sm:pt-5";
                const badgeColor =
                  place === 1
                    ? "bg-amber-400 text-slate-950"
                    : place === 2
                      ? "bg-slate-200 text-slate-950"
                      : "bg-orange-400 text-slate-950";

                return (
                  <div
                    key={entry.studentId}
                    className={cn(
                      "rounded-2xl border p-4 text-center flex flex-col items-center transition-all duration-200 hover:-translate-y-1",
                      styles,
                      isMe && "ring-2 ring-[var(--accent)]"
                    )}
                  >
                    <div
                      className={cn(
                        "w-10 h-10 rounded-full flex items-center justify-center font-extrabold text-sm mb-3 shadow",
                        badgeColor
                      )}
                    >
                      #{place}
                    </div>
                    <p className="text-base font-bold text-[var(--ink)] line-clamp-1">
                      {entry.studentName}
                    </p>
                    <p className="text-[11px] text-[var(--muted)] line-clamp-1 mb-3">
                      {entry.collegeName || entry.studentEmail}
                    </p>
                    <p className="text-2xl font-extrabold font-mono text-[var(--ink)]">
                      {formatScore(entry.totalScore)}
                      <span className="text-xs font-semibold text-[var(--muted)] ml-1">pts</span>
                    </p>
                    <p className="text-[11px] text-[var(--muted)] mt-1.5 flex items-center gap-1.5">
                      <span>{entry.correctCount}/{totalQuestions}</span>
                      <span>·</span>
                      <Clock className="w-3 h-3" />
                      <span>{formatMs(entry.totalResponseMs)}</span>
                    </p>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Highlighted Right-Side Corner: Next 3 (Ranks 4-6) */}
        <div className="lg:col-span-4 rounded-2xl border border-[var(--accent)]/40 bg-gradient-to-b from-[var(--accent-soft)]/45 to-[var(--bg-elevated)] p-5 shadow-xl">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Medal className="w-4 h-4 text-[var(--accent)]" />
              <h3 className="text-sm font-bold text-[var(--ink)]">Next Top 3 (Ranks 4–6)</h3>
            </div>
            <span className="rounded-full bg-[var(--accent)]/20 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
              TOP 6
            </span>
          </div>

          {next3.length === 0 ? (
            <p className="py-8 text-center text-xs text-[var(--muted)]">
              Fewer than 4 participants in this quiz.
            </p>
          ) : (
            <div className="space-y-2.5">
              {next3.map((entry) => {
                const isMe = Boolean(currentStudentId && entry.studentId === currentStudentId);
                return (
                  <div
                    key={entry.studentId}
                    className={cn(
                      "rounded-xl border border-[var(--border)] bg-[var(--surface)]/90 px-3.5 py-3 flex items-center justify-between gap-2 transition-transform hover:translate-x-0.5",
                      isMe && "border-[var(--accent)] ring-1 ring-[var(--accent)]"
                    )}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="w-7 h-7 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border)] flex items-center justify-center text-xs font-bold text-[var(--accent)] shrink-0">
                        #{entry.rank}
                      </span>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[var(--ink)] truncate">
                          {entry.studentName}
                        </p>
                        <p className="text-[11px] text-[var(--muted)] truncate">
                          {entry.correctCount}/{totalQuestions} · {formatMs(entry.totalResponseMs)}
                        </p>
                      </div>
                    </div>
                    <span className="text-sm font-bold font-mono text-[var(--ink)] shrink-0">
                      {formatScore(entry.totalScore)} pts
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
