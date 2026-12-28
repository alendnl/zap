"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Flame,
  Lock,
  Trophy,
  Users,
  WifiOff,
  XCircle,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { quizApi } from "@/services/quizApi";
import type { QuizState } from "@/types/quiz";
import { sendAnswer } from "./lib/sendAnswer";
import type { QuizEnd } from "./lib/quizSocket";
import { FinalQuizLeaderboard, formatScore, QuestionTop10Leaderboard } from "./QuizLeaderboards";
import { useCountdown, useQuizConnection } from "./useQuizConnection";

interface LiveQuizArenaProps {
  initialState: QuizState;
  onExit: () => void;
  /** The connection has ended for good, and the quiz is not finished. */
  onEnd: (end: QuizEnd, reason: string) => void;
}

const OPTION_LABELS = ["A", "B", "C", "D", "E", "F"];
const KEY_TO_OPTION: Record<string, number> = { "1": 0, A: 0, "2": 1, B: 1, "3": 2, C: 2, "4": 3, D: 3 };
const OPTION_ACCENTS = [
  "border-sky-400/30 hover:border-sky-400/70",
  "border-amber-400/30 hover:border-amber-400/70",
  "border-violet-400/30 hover:border-violet-400/70",
  "border-emerald-400/30 hover:border-emerald-400/70",
];

const fetchStudentState = (id: string) => quizApi.state(id);

export const LiveQuizArena: React.FC<LiveQuizArenaProps> = ({ initialState, onExit, onEnd }) => {
  const quizId = initialState.quiz.id;
  const { state: latest, offline, serverNow, patch } = useQuizConnection<QuizState>({
    quizId,
    initialState,
    fetchState: fetchStudentState,
    isOver: (s) => s.status === "FINISHED",
    onEnd,
  });
  const state = latest ?? initialState;
  const { status, question, reveal, me, questionIndex, run } = state;

  const [sending, setSending] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [practiceKey, setPracticeKey] = useState<number | null>(null);
  const remainingMs = useCountdown(status === "QUESTION" ? state.endsAt : 0, serverNow, 100);
  const remainingSeconds = Math.ceil(remainingMs / 1000);

  useEffect(() => {
    setSubmitError(null);
    setSending(null);
  }, [run, questionIndex, status]);

  const selectOption = useCallback(
    async (option: number) => {
      if (status !== "QUESTION" || me.answer || sending !== null || remainingMs <= 0) return;
      const left = () => state.endsAt - serverNow();
      setSending(option);
      setSubmitError(null);
      try {
        const answer = await sendAnswer(
          () => quizApi.answer(quizId, questionIndex, option, Math.max(2000, Math.min(6000, left()))),
          left
        );
        patch((s) =>
          s.run === run && s.questionIndex === questionIndex && s.status === "QUESTION"
            ? { ...s, me: { ...s.me, answer: { option: answer.option, timeMs: answer.timeMs } } }
            : s
        );
      } catch (err: unknown) {
        setSubmitError(err instanceof Error ? err.message : "Your answer was not saved. Please try again.");
      } finally {
        setSending(null);
      }
    },
    [me.answer, patch, questionIndex, quizId, remainingMs, run, sending, serverNow, state.endsAt, status]
  );

  // Keys 1-4 or A-D lock an answer. In the lobby they only light up.
  const optionCount = question?.options.length ?? 0;
  useEffect(() => {
    if (status !== "LOBBY" && status !== "QUESTION") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const option = KEY_TO_OPTION[e.key.toUpperCase()];
      if (option === undefined) return;
      if (status === "LOBBY") setPracticeKey(option);
      else if (option < optionCount) void selectOption(option);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [optionCount, selectOption, status]);

  const totalTimeMs = (question?.seconds ?? 60) * 1000;
  const timeRatio = totalTimeMs > 0 ? Math.max(0, Math.min(1, remainingMs / totalTimeMs)) : 0;
  const livePotentialPts = (5 + 5 * timeRatio).toFixed(1);
  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - timeRatio);

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex flex-col">
      {/* Top Quiz Header */}
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg-elevated)]/95 backdrop-blur px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Exit</span>
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-[var(--ink)] truncate">
                {state.quiz.title}
              </h1>
              <p className="text-[11px] text-[var(--muted)]">
                {questionIndex >= 0
                  ? `Question ${questionIndex + 1} of ${state.quiz.questionCount}`
                  : `${state.quiz.questionCount} Questions`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {me.right > 0 && (
              <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-xs font-bold text-[var(--med)]">
                <Flame className="w-3.5 h-3.5" />
                {me.right}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--muted)]">
              <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>{state.players}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1 text-xs font-bold font-mono text-[var(--accent)]">
              <Trophy className="w-3.5 h-3.5" />
              <span>{formatScore(me.points)} pts</span>
            </span>
          </div>
        </div>
      </header>

      {offline && status !== "FINISHED" && (
        <p
          role="status"
          className="flex items-center justify-center gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-1.5 text-xs font-medium text-[var(--med)]"
        >
          <WifiOff className="w-3.5 h-3.5" />
          Connecting again...
        </p>
      )}

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {/* 1. WAITING ROOM */}
        {status === "LOBBY" && (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 sm:p-8 lg:p-10 max-w-3xl mx-auto mt-2 sm:mt-4 space-y-6 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[var(--border-muted)]">
              <div className="flex items-center gap-4 min-w-0">
                {/* Custom SVG Live Signal Ring (replaces generic icon) */}
                <div className="relative w-12 h-12 shrink-0 flex items-center justify-center">
                  <svg className="w-12 h-12" viewBox="0 0 48 48" fill="none">
                    <circle cx="24" cy="24" r="21" stroke="var(--accent)" strokeOpacity="0.2" strokeWidth="1.5" strokeDasharray="4 4" />
                    <circle cx="24" cy="24" r="14" stroke="var(--accent)" strokeOpacity="0.45" strokeWidth="1.5" />
                    <circle cx="24" cy="24" r="5" fill="var(--accent)" />
                  </svg>
                  <span className="absolute inset-0 rounded-full border border-[var(--accent)]/40 animate-ping" />
                </div>
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent)] animate-pulse" />
                    Lobby Open · Synced
                  </div>
                  <h2 className="text-lg sm:text-2xl font-bold text-[var(--ink)] truncate">
                    Waiting for Host to Start
                  </h2>
                </div>
              </div>

              <div className="flex items-center gap-2.5 shrink-0">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-center">
                  <p className="text-[10px] uppercase tracking-wider text-[var(--muted)]">Joined</p>
                  <p className="text-sm font-bold font-mono text-[var(--ink)]">{state.players}</p>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-center">
                  <p className="text-[10px] uppercase tracking-wider text-[var(--muted)]">Questions</p>
                  <p className="text-sm font-bold font-mono text-[var(--ink)]">{state.quiz.questionCount}</p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                <p className="text-xs font-bold text-[var(--accent)] flex items-center gap-1.5">
                  <Zap className="w-3.5 h-3.5 shrink-0" /> 10 pts Max / Q
                </p>
                <p className="text-[11px] text-[var(--muted)] mt-1">
                  5.0 base + up to 5.0 speed bonus for fast correct answers.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                <p className="text-xs font-bold text-[var(--med)] flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 shrink-0" /> Instant Lock
                </p>
                <p className="text-[11px] text-[var(--muted)] mt-1">
                  Tap an option or press 1–4 to lock immediately — no submit button.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                <p className="text-xs font-bold text-[var(--info)] flex items-center gap-1.5">
                  <Trophy className="w-3.5 h-3.5 shrink-0" /> Live Top 10
                </p>
                <p className="text-[11px] text-[var(--muted)] mt-1">
                  Top 10 standings appear after every question.
                </p>
              </div>
            </div>

            {/* Interactive Keybind / Tap Warmup Pad */}
            <div className="rounded-xl border border-[var(--border-muted)] bg-[var(--surface)]/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[var(--ink)]">
                  Speed Warm-Up: Test your tap or keys <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] text-[10px]">1–4</kbd>
                </p>
                <span className="text-[11px] text-[var(--muted)]">
                  {practiceKey !== null ? `Key ${OPTION_LABELS[practiceKey]} responsive ✓` : "Ready when you are"}
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2.5">
                {[0, 1, 2, 3].map((idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setPracticeKey(idx)}
                    className={cn(
                      "rounded-lg border py-2.5 text-xs font-bold transition-all cursor-pointer",
                      practiceKey === idx
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)] scale-[0.98]"
                        : "border-[var(--border)] bg-[var(--bg-elevated)] text-[var(--muted)] hover:text-[var(--ink)] hover:border-[var(--border-strong)]"
                    )}
                  >
                    {OPTION_LABELS[idx]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* 2. ACTIVE QUESTION (NO PER-QUESTION SUBMIT BUTTON — LOCK ON CLICK) */}
        {status === "QUESTION" && question && (
          <div className="space-y-5 max-w-3xl mx-auto">
            {/* Interactive Timer Ring + Live Speed Points Meter */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-4 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="relative w-14 h-14 flex items-center justify-center shrink-0">
                  <svg className="w-14 h-14 -rotate-90" viewBox="0 0 56 56">
                    <circle
                      cx="28"
                      cy="28"
                      r={ringRadius}
                      fill="none"
                      stroke="var(--surface)"
                      strokeWidth="5"
                    />
                    <circle
                      cx="28"
                      cy="28"
                      r={ringRadius}
                      fill="none"
                      stroke={
                        remainingSeconds <= 10
                          ? "var(--hard)"
                          : remainingSeconds <= 20
                            ? "var(--med)"
                            : "var(--easy)"
                      }
                      strokeWidth="5"
                      strokeLinecap="round"
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringDashOffset}
                      className="transition-all duration-100"
                    />
                  </svg>
                  <span
                    className={cn(
                      "absolute font-mono text-sm font-extrabold",
                      remainingSeconds <= 10
                        ? "text-[var(--hard)]"
                        : remainingSeconds <= 20
                          ? "text-[var(--med)]"
                          : "text-[var(--easy)]"
                    )}
                  >
                    {remainingSeconds}s
                  </span>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                    Question {questionIndex + 1} of {state.quiz.questionCount}
                  </p>
                  <p className="text-xs text-[var(--subtle)] mt-0.5">
                    Press <kbd className="px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--border)] text-[10px]">1–4</kbd> or click to lock
                  </p>
                </div>
              </div>

              <div className="text-right">
                <p className="text-[10px] uppercase tracking-wider text-[var(--muted)]">
                  Speed Value Now
                </p>
                <p className="text-base font-extrabold font-mono text-[var(--med)] flex items-center justify-end gap-1">
                  <Zap className="w-4 h-4" />
                  +{livePotentialPts} pts
                </p>
              </div>
            </div>

            {/* Question Card */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 sm:p-8 space-y-6 shadow-xl">
              <h2 className="text-lg sm:text-xl font-bold text-[var(--ink)] leading-relaxed whitespace-pre-wrap">
                {question.text}
              </h2>

              {submitError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-[var(--hard)]">
                  {submitError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {question.options.map((option, idx) => {
                  const isSelected = me.answer?.option === idx;
                  const isLocked = Boolean(me.answer);
                  const isSubmitting = sending === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={isLocked || sending !== null || remainingSeconds <= 0}
                      onClick={() => void selectOption(idx)}
                      className={cn(
                        "group text-left rounded-xl border p-4 transition-all duration-150 flex items-start gap-3",
                        isSelected
                          ? "border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)] scale-[1.01]"
                          : isLocked
                            ? "border-[var(--border-muted)] bg-[var(--surface)]/50 opacity-55 cursor-not-allowed"
                            : cn(
                                "bg-[var(--surface)] hover:bg-[var(--surface-hover)] hover:-translate-y-0.5 cursor-pointer active:scale-[0.98]",
                                OPTION_ACCENTS[idx % OPTION_ACCENTS.length]
                              )
                      )}
                    >
                      <span
                        className={cn(
                          "w-7 h-7 rounded-lg flex items-center justify-center text-xs font-bold shrink-0 mt-0.5 transition-colors",
                          isSelected
                            ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                            : "bg-[var(--bg-elevated)] text-[var(--muted)] border border-[var(--border)] group-hover:text-[var(--ink)]"
                        )}
                      >
                        {OPTION_LABELS[idx] ?? idx + 1}
                      </span>
                      <span className="text-sm font-medium text-[var(--ink)] leading-snug">
                        {isSubmitting ? "Locking answer..." : option}
                      </span>
                    </button>
                  );
                })}
              </div>

              {me.answer ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--easy)]">
                  <span className="inline-flex items-center gap-2 font-semibold">
                    <Lock className="w-4 h-4" />
                    Answer locked in {(me.answer.timeMs / 1000).toFixed(2)}s!
                  </span>
                  <span className="text-[var(--easy)]">
                    Waiting for the Top 10...
                  </span>
                </div>
              ) : (
                <p className="text-[11px] text-[var(--muted)] text-center">
                  {remainingMs <= 0
                    ? "Time is up. The result comes in a moment."
                    : "Tap an option to lock it. It cannot be changed."}
                </p>
              )}
            </div>
          </div>
        )}

        {/* 3. PER-QUESTION TOP 10 LEADERBOARD */}
        {status === "LEADERBOARD" && (
          <div className="space-y-6 max-w-4xl mx-auto">
            {question && reveal && (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                    Question {questionIndex + 1} Result
                  </span>
                  {me.answer ? (
                    me.answer.right ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-xs font-bold text-[var(--easy)]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Correct · +{formatScore(me.answer.points)} pts (
                        {(me.answer.timeMs / 1000).toFixed(2)}s)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 border border-rose-500/30 px-3 py-1 text-xs font-bold text-[var(--hard)]">
                        <XCircle className="w-3.5 h-3.5" />
                        Incorrect · +0 pts
                      </span>
                    )
                  ) : (
                    <span className="rounded-full bg-[var(--surface)] border border-[var(--border)] px-3 py-1 text-xs font-medium text-[var(--muted)]">
                      No answer submitted · +0 pts
                    </span>
                  )}
                </div>

                <p className="text-base font-semibold text-[var(--ink)]">
                  {question.text}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {question.options.map((opt, idx) => {
                    const isCorrect = idx === reveal.correct;
                    const isMine = me.answer?.option === idx;
                    return (
                      <div
                        key={idx}
                        className={cn(
                          "rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2",
                          isCorrect
                            ? "border-emerald-500/50 bg-emerald-500/15 text-[var(--easy)] font-semibold"
                            : isMine
                              ? "border-rose-500/40 bg-rose-500/10 text-[var(--hard)]"
                              : "border-[var(--border-muted)] bg-[var(--surface)] text-[var(--muted)]"
                        )}
                      >
                        <span>
                          <strong className="mr-1.5">{OPTION_LABELS[idx]}.</strong>
                          {opt}
                        </span>
                        {isCorrect && <CheckCircle2 className="w-4 h-4 text-[var(--easy)] shrink-0" />}
                        {!isCorrect && isMine && (
                          <XCircle className="w-4 h-4 text-[var(--hard)] shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>

                {reveal.explanation && (
                  <p className="text-xs text-[var(--muted)] bg-[var(--surface)] rounded-lg px-3.5 py-2.5 border border-[var(--border-muted)]">
                    <strong className="text-[var(--ink)]">Explanation:</strong>{" "}
                    {reveal.explanation}
                  </p>
                )}
              </div>
            )}

            <QuestionTop10Leaderboard
              entries={state.leaderboard ?? []}
              myPosition={me.position}
              myRank={me.rank}
              myPoints={me.points}
              questionNumber={questionIndex + 1}
            />

            <p className="text-center text-xs text-[var(--muted)]">
              Waiting for the host to go on...
            </p>
          </div>
        )}

        {/* 4. FINAL LEADERBOARD (TOP 3 PODIUM + NEXT 3 IN RIGHT CORNER) */}
        {status === "FINISHED" && (
          <FinalQuizLeaderboard
            places={state.leaderboard ?? []}
            myPosition={me.position}
            myRank={me.rank}
            myPoints={me.points}
            myRight={me.right}
            totalQuestions={state.quiz.questionCount}
          />
        )}
      </main>
    </div>
  );
};
