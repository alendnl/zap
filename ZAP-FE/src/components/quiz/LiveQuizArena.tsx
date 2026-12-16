"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Flame,
  Lock,
  Trophy,
  Users,
  XCircle,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { quizApi } from "@/services/quizApi";
import type { LiveQuizStudentStateResponse } from "@/types/quiz";
import {
  FinalQuizLeaderboard,
  formatScore,
  QuestionTop10Leaderboard,
} from "./QuizLeaderboards";

interface LiveQuizArenaProps {
  quizId: string;
  studentId: string;
  initialState: LiveQuizStudentStateResponse;
  onExit: () => void;
}

const OPTION_LABELS = ["A", "B", "C", "D", "E", "F"];
const OPTION_ACCENTS = [
  "border-sky-400/30 hover:border-sky-400/70",
  "border-amber-400/30 hover:border-amber-400/70",
  "border-violet-400/30 hover:border-violet-400/70",
  "border-emerald-400/30 hover:border-emerald-400/70",
];

export const LiveQuizArena: React.FC<LiveQuizArenaProps> = ({
  quizId,
  studentId,
  initialState,
  onExit,
}) => {
  const [state, setState] = useState<LiveQuizStudentStateResponse>(initialState);
  const [submittingIndex, setSubmittingIndex] = useState<number | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [practiceKey, setPracticeKey] = useState<number | null>(null);

  const serverOffsetRef = useRef<number>(
    new Date(initialState.serverNow).getTime() - Date.now()
  );

  const syncServerOffset = useCallback((serverNowIso: string) => {
    const serverMs = new Date(serverNowIso).getTime();
    if (!Number.isNaN(serverMs)) {
      serverOffsetRef.current = serverMs - Date.now();
    }
  }, []);

  // Sequential polling latch
  useEffect(() => {
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      const start = Date.now();
      let nextDelay = 1500;
      try {
        const fresh = await quizApi.getStudentState(quizId, studentId);
        if (!cancelled) {
          syncServerOffset(fresh.serverNow);
          setState(fresh);
          if (fresh.status === "FINAL_LEADERBOARD") {
            nextDelay = 5000;
          } else if (fresh.status === "QUESTION_LEADERBOARD") {
            nextDelay = 2500;
          }
        }
      } catch {
        nextDelay = 2500;
      } finally {
        if (!cancelled) {
          const elapsed = Date.now() - start;
          timerId = setTimeout(poll, Math.max(400, nextDelay - elapsed));
        }
      }
    };

    timerId = setTimeout(poll, 1500);
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [quizId, studentId, syncServerOffset]);

  // Smooth 100ms ticker for circular timer & live potential points meter
  useEffect(() => {
    if (state.status !== "QUESTION_ACTIVE" || !state.questionEndsAt) {
      setRemainingMs(0);
      return;
    }
    const endsAtMs = new Date(state.questionEndsAt).getTime();
    const updateTick = () => {
      const serverNowApprox = Date.now() + serverOffsetRef.current;
      setRemainingMs(Math.max(0, endsAtMs - serverNowApprox));
    };
    updateTick();
    const id = setInterval(updateTick, 100);
    return () => clearInterval(id);
  }, [state.status, state.questionEndsAt, state.currentQuestionIndex]);

  useEffect(() => {
    setSubmitError(null);
    setSubmittingIndex(null);
  }, [state.currentQuestionIndex, state.status]);

  const remainingSeconds = Math.ceil(remainingMs / 1000);

  const handleSelectOption = useCallback(
    async (optionIdx: number) => {
      if (
        state.status !== "QUESTION_ACTIVE" ||
        !state.activeQuestion ||
        state.myAnswer ||
        submittingIndex !== null ||
        remainingMs <= 0
      ) {
        return;
      }

      setSubmittingIndex(optionIdx);
      setSubmitError(null);
      try {
        const answer = await quizApi.submitAnswer(quizId, {
          studentId,
          questionIndex: state.activeQuestion.index,
          selectedIndex: optionIdx,
        });
        setState((prev) => ({
          ...prev,
          myAnswer: answer,
        }));
      } catch (err: unknown) {
        setSubmitError(err instanceof Error ? err.message : "Could not record answer.");
        try {
          const fresh = await quizApi.getStudentState(quizId, studentId);
          syncServerOffset(fresh.serverNow);
          setState(fresh);
        } catch {
          // ignore
        }
      } finally {
        setSubmittingIndex(null);
      }
    },
    [quizId, remainingMs, state.activeQuestion, state.myAnswer, state.status, studentId, submittingIndex, syncServerOffset]
  );

  // Keyboard shortcuts (1-4 or A-D) for instant lock-on-click (and lobby practice)
  useEffect(() => {
    if (state.status === "WAITING") {
      const onLobbyKey = (e: KeyboardEvent) => {
        const key = e.key.toUpperCase();
        const idxMap: Record<string, number> = { "1": 0, A: 0, "2": 1, B: 1, "3": 2, C: 2, "4": 3, D: 3 };
        if (key in idxMap) setPracticeKey(idxMap[key]);
      };
      window.addEventListener("keydown", onLobbyKey);
      return () => window.removeEventListener("keydown", onLobbyKey);
    }
    if (state.status !== "QUESTION_ACTIVE" || !state.activeQuestion || state.myAnswer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const key = e.key.toUpperCase();
      const idxMap: Record<string, number> = { "1": 0, A: 0, "2": 1, B: 1, "3": 2, C: 2, "4": 3, D: 3 };
      if (key in idxMap && idxMap[key] < (state.activeQuestion?.options.length ?? 0)) {
        void handleSelectOption(idxMap[key]);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSelectOption, state.activeQuestion, state.myAnswer, state.status]);

  const totalTimeMs = (state.activeQuestion?.timeLimitSeconds ?? 60) * 1000;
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
                {state.title}
              </h1>
              <p className="text-[11px] text-[var(--muted)]">
                {state.currentQuestionIndex >= 0
                  ? `Question ${state.currentQuestionIndex + 1} of ${state.questionCount}`
                  : `${state.questionCount} Questions`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {state.myCorrectCount > 0 && (
              <span className="hidden sm:inline-flex items-center gap-1 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-xs font-bold text-amber-300">
                <Flame className="w-3.5 h-3.5" />
                {state.myCorrectCount}
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-xs font-medium text-[var(--muted)]">
              <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span>{state.participantCount}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-3 py-1 text-xs font-bold font-mono text-[var(--accent)]">
              <Trophy className="w-3.5 h-3.5" />
              <span>{formatScore(state.myTotalScore)} pts</span>
            </span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {/* 1. WAITING ROOM */}
        {state.status === "WAITING" && (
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
                  <p className="text-sm font-bold font-mono text-[var(--ink)]">{state.participantCount}</p>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-center">
                  <p className="text-[10px] uppercase tracking-wider text-[var(--muted)]">Questions</p>
                  <p className="text-sm font-bold font-mono text-[var(--ink)]">{state.questionCount}</p>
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
                <p className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 shrink-0" /> Instant Lock
                </p>
                <p className="text-[11px] text-[var(--muted)] mt-1">
                  Tap an option or press 1–4 to lock immediately — no submit button.
                </p>
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
                <p className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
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
        {state.status === "QUESTION_ACTIVE" && state.activeQuestion && (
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
                          ? "#fb7185"
                          : remainingSeconds <= 20
                            ? "#fbbf24"
                            : "#34d399"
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
                        ? "text-rose-400"
                        : remainingSeconds <= 20
                          ? "text-amber-300"
                          : "text-emerald-400"
                    )}
                  >
                    {remainingSeconds}s
                  </span>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                    Question {state.activeQuestion.index + 1} of {state.questionCount}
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
                <p className="text-base font-extrabold font-mono text-amber-300 flex items-center justify-end gap-1">
                  <Zap className="w-4 h-4" />
                  +{livePotentialPts} pts
                </p>
              </div>
            </div>

            {/* Question Card */}
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 sm:p-8 space-y-6 shadow-xl">
              <h2 className="text-lg sm:text-xl font-bold text-[var(--ink)] leading-relaxed whitespace-pre-wrap">
                {state.activeQuestion.question}
              </h2>

              {submitError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
                  {submitError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {state.activeQuestion.options.map((option, idx) => {
                  const isSelected = state.myAnswer?.selectedIndex === idx;
                  const isLocked = Boolean(state.myAnswer);
                  const isSubmitting = submittingIndex === idx;
                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={isLocked || submittingIndex !== null || remainingSeconds <= 0}
                      onClick={() => void handleSelectOption(idx)}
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

              {state.myAnswer ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-300">
                  <span className="inline-flex items-center gap-2 font-semibold">
                    <Lock className="w-4 h-4" />
                    Answer locked in {(state.myAnswer.responseTimeMs / 1000).toFixed(2)}s!
                  </span>
                  <span className="text-emerald-200/80">
                    Waiting for timer or admin to reveal Top 10...
                  </span>
                </div>
              ) : (
                <p className="text-[11px] text-[var(--muted)] text-center">
                  Tap an option to submit immediately — no separate submit button needed.
                </p>
              )}
            </div>
          </div>
        )}

        {/* 3. PER-QUESTION TOP 10 LEADERBOARD */}
        {state.status === "QUESTION_LEADERBOARD" && (
          <div className="space-y-6 max-w-4xl mx-auto">
            {state.revealedQuestion && (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--muted)]">
                    Question {state.revealedQuestion.index + 1} Result
                  </span>
                  {state.myAnswer ? (
                    state.myAnswer.isCorrect ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-xs font-bold text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Correct · +{formatScore(state.myAnswer.pointsEarned)} pts (
                        {(state.myAnswer.responseTimeMs / 1000).toFixed(2)}s)
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 border border-rose-500/30 px-3 py-1 text-xs font-bold text-rose-300">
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
                  {state.revealedQuestion.question}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {state.revealedQuestion.options.map((opt, idx) => {
                    const isCorrect = idx === state.revealedQuestion?.correctIndex;
                    const isMine = state.myAnswer?.selectedIndex === idx;
                    return (
                      <div
                        key={idx}
                        className={cn(
                          "rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-2",
                          isCorrect
                            ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200 font-semibold"
                            : isMine
                              ? "border-rose-500/40 bg-rose-500/10 text-rose-200"
                              : "border-[var(--border-muted)] bg-[var(--surface)] text-[var(--muted)]"
                        )}
                      >
                        <span>
                          <strong className="mr-1.5">{OPTION_LABELS[idx]}.</strong>
                          {opt}
                        </span>
                        {isCorrect && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                        {!isCorrect && isMine && (
                          <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
                        )}
                      </div>
                    );
                  })}
                </div>

                {state.revealedQuestion.explanation && (
                  <p className="text-xs text-[var(--muted)] bg-[var(--surface)] rounded-lg px-3.5 py-2.5 border border-[var(--border-muted)]">
                    <strong className="text-[var(--ink)]">Explanation:</strong>{" "}
                    {state.revealedQuestion.explanation}
                  </p>
                )}
              </div>
            )}

            <QuestionTop10Leaderboard
              entries={state.leaderboardTop10}
              currentStudentId={studentId}
              myRank={state.myRank}
              myTotalScore={state.myTotalScore}
              questionNumber={state.currentQuestionIndex + 1}
            />

            <p className="text-center text-xs text-[var(--muted)]">
              Waiting for the admin to launch the next question or final leaderboard...
            </p>
          </div>
        )}

        {/* 4. FINAL LEADERBOARD (TOP 3 PODIUM + NEXT 3 IN RIGHT CORNER) */}
        {state.status === "FINAL_LEADERBOARD" && (
          <FinalQuizLeaderboard
            top3={state.finalTop3}
            next3={state.finalNext3}
            currentStudentId={studentId}
            myRank={state.myRank}
            myTotalScore={state.myTotalScore}
            myCorrectCount={state.myCorrectCount}
            totalQuestions={state.questionCount}
          />
        )}
      </main>
    </div>
  );
};
