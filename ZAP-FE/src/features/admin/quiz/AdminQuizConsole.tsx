"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  FileJson,
  Play,
  Plus,
  Radio,
  RotateCcw,
  SkipForward,
  Square,
  Trash2,
  Trophy,
  Users,
} from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import {
  FinalQuizLeaderboard,
  QuestionTop10Leaderboard,
} from "@/components/quiz/QuizLeaderboards";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/ToastProvider";
import { cn } from "@/lib/cn";
import { quizApi } from "@/services/quizApi";
import type { Student } from "@/types/auth";
import type {
  LiveQuizAdminDetail,
  LiveQuizQuestionInput,
  LiveQuizSummary,
} from "@/types/quiz";

const SAMPLE_BULK_JSON = JSON.stringify(
  [
    {
      question: "What is the time complexity of Binary Search on a sorted array of size n?",
      options: ["O(n)", "O(log n)", "O(n log n)", "O(1)"],
      correctIndex: 1,
      timeLimitSeconds: 60,
      explanation: "Binary search halves the remaining search space on every comparison.",
    },
    {
      question: "Which data structure operates on FIFO (First In, First Out) order?",
      options: ["Stack", "Queue", "Binary Heap", "Trie"],
      correctIndex: 1,
      timeLimitSeconds: 60,
      explanation: "A Queue enqueues at the rear and dequeues from the front.",
    },
    {
      question: "Which traversal of a Binary Search Tree yields keys in ascending sorted order?",
      options: ["Preorder", "Postorder", "Inorder", "Level-order"],
      correctIndex: 2,
      timeLimitSeconds: 60,
      explanation: "Inorder traversal visits Left -> Root -> Right.",
    },
  ],
  null,
  2
);

const LETTER_TO_INDEX: Record<string, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 4,
  F: 5,
};

function parseBulkQuizJson(
  raw: string,
  defaultSeconds: number
): { questions: LiveQuizQuestionInput[]; error: string | null } {
  if (!raw.trim()) {
    return { questions: [], error: "Paste a JSON array of questions." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err: unknown) {
    return {
      questions: [],
      error: `Invalid JSON: ${err instanceof Error ? err.message : "parse error"}`,
    };
  }

  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { questions: [], error: "JSON must be a non-empty array of question objects." };
  }

  const out: LiveQuizQuestionInput[] = [];
  for (let i = 0; i < parsed.length; i++) {
    const item = parsed[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") {
      return { questions: [], error: `Item #${i + 1} must be an object.` };
    }

    const qText = String(item.question ?? item.prompt ?? item.text ?? "").trim();
    if (!qText) {
      return { questions: [], error: `Item #${i + 1} is missing "question".` };
    }

    if (!Array.isArray(item.options) || item.options.length < 2 || item.options.length > 6) {
      return {
        questions: [],
        error: `Item #${i + 1} must have an "options" array with 2 to 6 choices.`,
      };
    }
    const options = item.options.map((o) => String(o ?? "").trim());
    if (options.some((o) => !o)) {
      return { questions: [], error: `Item #${i + 1} contains an empty option.` };
    }

    let correctIdx: number | undefined;
    const rawCorrect = item.correctIndex ?? item.correctAnswer ?? item.answer;
    if (typeof rawCorrect === "number" && Number.isInteger(rawCorrect)) {
      correctIdx = rawCorrect;
    } else if (typeof rawCorrect === "string") {
      const upper = rawCorrect.trim().toUpperCase();
      if (upper in LETTER_TO_INDEX) {
        correctIdx = LETTER_TO_INDEX[upper];
      } else if (/^\d+$/.test(upper)) {
        correctIdx = Number(upper);
      } else {
        const textMatch = options.findIndex((o) => o.toLowerCase() === rawCorrect.trim().toLowerCase());
        if (textMatch >= 0) correctIdx = textMatch;
      }
    }

    if (correctIdx === undefined || correctIdx < 0 || correctIdx >= options.length) {
      return {
        questions: [],
        error: `Item #${i + 1} has invalid "correctIndex" (must be 0..${options.length - 1} or "A"-"D").`,
      };
    }

    const rawTime = item.timeLimitSeconds ?? item.timeLimit ?? item.seconds ?? defaultSeconds;
    const timeLimitSeconds = Math.max(5, Math.min(600, Number(rawTime) || defaultSeconds));

    const explanation =
      typeof item.explanation === "string" && item.explanation.trim()
        ? item.explanation.trim()
        : null;

    out.push({
      question: qText,
      options,
      correctIndex: correctIdx,
      timeLimitSeconds,
      explanation,
    });
  }

  return { questions: out, error: null };
}

export interface AdminQuizConsoleProps {
  student: Student;
  onLogout: () => void;
}

export const AdminQuizConsole: React.FC<AdminQuizConsoleProps> = ({ student, onLogout }) => {
  const toast = useToast();
  const adminEmail = student.email;

  const [quizzes, setQuizzes] = useState<LiveQuizSummary[]>([]);
  const [selectedQuizId, setSelectedQuizId] = useState<string | null>(null);
  const [detail, setDetail] = useState<LiveQuizAdminDetail | null>(null);
  const [loadingList, setLoadingList] = useState(true);
  const [actionBusy, setActionBusy] = useState(false);

  // Create / Bulk Upload state
  const [showCreator, setShowCreator] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [defaultTime, setDefaultTime] = useState(60);
  const [bulkJson, setBulkJson] = useState("");
  const [creating, setCreating] = useState(false);

  // Synced countdown for admin view
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const serverOffsetRef = useRef<number>(0);

  const parsedBulk = useMemo(
    () => parseBulkQuizJson(bulkJson, defaultTime),
    [bulkJson, defaultTime]
  );

  const loadQuizzes = useCallback(async () => {
    setLoadingList(true);
    try {
      const list = await quizApi.listAdminQuizzes(adminEmail);
      setQuizzes(list);
      if (list.length > 0 && !selectedQuizId) {
        setSelectedQuizId(list[0].id);
      }
    } catch (err: unknown) {
      toast.error("Failed to load quizzes", err instanceof Error ? err.message : "API error");
    } finally {
      setLoadingList(false);
    }
  }, [adminEmail, selectedQuizId, toast]);

  useEffect(() => {
    void loadQuizzes();
  }, [loadQuizzes]);

  // Sequential polling latch for selected quiz detail
  useEffect(() => {
    if (!selectedQuizId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;

    const poll = async () => {
      const start = Date.now();
      let nextDelay = 1500;
      try {
        const fresh = await quizApi.getAdminQuiz(selectedQuizId, adminEmail);
        if (!cancelled) {
          serverOffsetRef.current = new Date(fresh.serverNow).getTime() - Date.now();
          setDetail(fresh);
          if (fresh.status === "DRAFT" || fresh.status === "FINAL_LEADERBOARD") {
            nextDelay = 4000;
          }
        }
      } catch {
        nextDelay = 3000;
      } finally {
        if (!cancelled) {
          const elapsed = Date.now() - start;
          timerId = setTimeout(poll, Math.max(400, nextDelay - elapsed));
        }
      }
    };

    void poll();
    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
    };
  }, [selectedQuizId, adminEmail]);

  useEffect(() => {
    if (!detail || detail.status !== "QUESTION_ACTIVE" || !detail.questionEndsAt) {
      setRemainingSeconds(0);
      return;
    }
    const endsAtMs = new Date(detail.questionEndsAt).getTime();
    const tick = () => {
      const approxNow = Date.now() + serverOffsetRef.current;
      setRemainingSeconds(Math.max(0, Math.ceil((endsAtMs - approxNow) / 1000)));
    };
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [detail]);

  const handleCreateQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error("Title required", "Please enter a quiz title.");
      return;
    }
    if (parsedBulk.error || parsedBulk.questions.length === 0) {
      toast.error("Invalid JSON", parsedBulk.error || "Add at least one question.");
      return;
    }
    setCreating(true);
    try {
      const created = await quizApi.createQuiz(
        {
          title: title.trim(),
          description: description.trim(),
          defaultTimeLimitSeconds: defaultTime,
          questions: parsedBulk.questions,
        },
        adminEmail
      );
      toast.success("Quiz created", `${created.questionCount} questions uploaded.`);
      setShowCreator(false);
      setTitle("");
      setDescription("");
      setBulkJson("");
      setSelectedQuizId(created.id);
      setDetail(created);
      await loadQuizzes();
    } catch (err: unknown) {
      toast.error("Create failed", err instanceof Error ? err.message : "Could not create quiz.");
    } finally {
      setCreating(false);
    }
  };

  const runHostAction = async (
    fn: (quizId: string, email: string) => Promise<LiveQuizAdminDetail>,
    successMsg: string
  ) => {
    if (!detail) return;
    setActionBusy(true);
    try {
      const updated = await fn(detail.id, adminEmail);
      serverOffsetRef.current = new Date(updated.serverNow).getTime() - Date.now();
      setDetail(updated);
      toast.success(successMsg);
      await loadQuizzes();
    } catch (err: unknown) {
      toast.error("Action failed", err instanceof Error ? err.message : "Could not update quiz.");
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteQuiz = async (quizId: string) => {
    setActionBusy(true);
    try {
      await quizApi.deleteQuiz(quizId, adminEmail);
      toast.success("Quiz deleted");
      if (selectedQuizId === quizId) {
        setSelectedQuizId(null);
        setDetail(null);
      }
      await loadQuizzes();
    } catch (err: unknown) {
      toast.error("Delete failed", err instanceof Error ? err.message : "Could not delete quiz.");
    } finally {
      setActionBusy(false);
    }
  };

  const activeQuestion =
    detail && detail.currentQuestionIndex >= 0
      ? detail.questions[detail.currentQuestionIndex]
      : null;
  const hasMoreQuestions =
    detail != null && detail.currentQuestionIndex + 1 < detail.questionCount;

  return (
    <AdminShell
      activeItem="quiz"
      pageTitle="Live Quiz Console"
      counts={{}}
      student={student}
      onLogout={onLogout}
      rightAction={
        <Button
          variant="primary"
          size="sm"
          leftIcon={<Plus className="w-3.5 h-3.5" />}
          onClick={() => setShowCreator((v) => !v)}
        >
          {showCreator ? "Back to Live Console" : "New Quiz (JSON Bulk)"}
        </Button>
      }
    >
      <div className="space-y-6">
        {showCreator ? (
          <form
            onSubmit={(e) => void handleCreateQuiz(e)}
            className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 space-y-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[var(--ink)] flex items-center gap-2">
                  <FileJson className="w-5 h-5 text-[var(--accent)]" />
                  Create Live Quiz (JSON Bulk Upload)
                </h2>
                <p className="text-xs text-[var(--muted)] mt-0.5">
                  Paste a JSON array of questions with per-question timings. Students click an option
                  to lock immediately — no per-question submit button.
                </p>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setBulkJson(SAMPLE_BULK_JSON)}
              >
                Load Sample JSON
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2 space-y-1.5">
                <label className="text-xs font-semibold text-[var(--ink)]">Quiz Title *</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Campus DSA Speed Quiz — Round 1"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--ink)]">
                  Default Time / Question (s)
                </label>
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={defaultTime}
                  onChange={(e) => setDefaultTime(Math.max(5, Number(e.target.value) || 60))}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--ink)]">
                Description (optional)
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Brief instructions shown in the waiting room"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[var(--ink)]">
                  Questions JSON Array *
                </label>
                {parsedBulk.questions.length > 0 && !parsedBulk.error ? (
                  <span className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {parsedBulk.questions.length} valid questions parsed
                  </span>
                ) : null}
              </div>
              <textarea
                rows={12}
                value={bulkJson}
                onChange={(e) => setBulkJson(e.target.value)}
                placeholder={SAMPLE_BULK_JSON}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
              />
              {bulkJson.trim() && parsedBulk.error && (
                <p className="text-xs text-rose-400">{parsedBulk.error}</p>
              )}
            </div>

            <div className="flex items-center justify-end gap-3">
              <Button type="button" variant="secondary" onClick={() => setShowCreator(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                loading={creating}
                disabled={Boolean(parsedBulk.error) || parsedBulk.questions.length === 0}
              >
                Save Quiz ({parsedBulk.questions.length} Questions)
              </Button>
            </div>
          </form>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Sidebar: Saved Quizzes */}
            <div className="lg:col-span-4 rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border-muted)] bg-[var(--surface)] flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                  Quizzes ({quizzes.length})
                </h2>
              </div>
              {loadingList && quizzes.length === 0 ? (
                <div className="p-6 text-center text-xs text-[var(--muted)]">Loading quizzes...</div>
              ) : quizzes.length === 0 ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-sm font-semibold text-[var(--ink)]">No quizzes yet</p>
                  <p className="text-xs text-[var(--muted)]">
                    Click &ldquo;New Quiz (JSON Bulk)&rdquo; to upload your first quiz.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-muted)]">
                  {quizzes.map((q) => {
                    const active = q.id === selectedQuizId;
                    return (
                      <div
                        key={q.id}
                        onClick={() => setSelectedQuizId(q.id)}
                        className={cn(
                          "px-4 py-3.5 cursor-pointer transition-colors flex items-start justify-between gap-2",
                          active
                            ? "bg-[var(--accent-soft)]/50 border-l-2 border-l-[var(--accent)]"
                            : "hover:bg-[var(--surface-hover)]/50"
                        )}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-[var(--ink)] truncate">
                            {q.title}
                          </p>
                          <p className="text-[11px] text-[var(--muted)] mt-0.5">
                            {q.status} · {q.questionCount} Qs · {q.participantCount} joined
                          </p>
                        </div>
                        <button
                          type="button"
                          title="Delete quiz"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeleteQuiz(q.id);
                          }}
                          className="p-1.5 rounded-lg text-[var(--muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right Main Stage: Live Quiz Host Controller */}
            <div className="lg:col-span-8 space-y-5">
              {!detail ? (
                <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-12 text-center text-sm text-[var(--muted)]">
                  Select a quiz from the left or create a new one to control it live.
                </div>
              ) : (
                <>
                  {/* Host Control Card */}
                  <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="rounded-full bg-[var(--accent-soft)] border border-[var(--accent)]/30 px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                            {detail.status}
                          </span>
                          <span className="text-xs text-[var(--muted)] font-mono">
                            {detail.currentQuestionIndex >= 0
                              ? `Q${detail.currentQuestionIndex + 1} / ${detail.questionCount}`
                              : `${detail.questionCount} Questions`}
                          </span>
                        </div>
                        <h2 className="text-xl font-bold text-[var(--ink)]">{detail.title}</h2>
                        {detail.description && (
                          <p className="text-xs text-[var(--muted)] mt-1">{detail.description}</p>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-center">
                          <p className="text-[10px] uppercase text-[var(--muted)]">Participants</p>
                          <p className="text-base font-bold font-mono text-[var(--ink)] flex items-center justify-center gap-1">
                            <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
                            {detail.participantCount}
                          </p>
                        </div>
                        {detail.status === "QUESTION_ACTIVE" && (
                          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-center">
                            <p className="text-[10px] uppercase text-[var(--muted)]">Timer</p>
                            <p
                              className={cn(
                                "text-base font-bold font-mono flex items-center justify-center gap-1",
                                remainingSeconds <= 10 ? "text-rose-400" : "text-emerald-400"
                              )}
                            >
                              <Clock className="w-3.5 h-3.5" />
                              {remainingSeconds}s
                            </p>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-[var(--border-muted)]">
                      {detail.status === "DRAFT" && (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={actionBusy}
                            leftIcon={<Radio className="w-3.5 h-3.5" />}
                            onClick={() =>
                              void runHostAction(quizApi.openLobby, "Waiting room is now open!")
                            }
                          >
                            Open Waiting Room
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            loading={actionBusy}
                            leftIcon={<Play className="w-3.5 h-3.5" />}
                            onClick={() =>
                              void runHostAction(quizApi.startQuiz, "Assessment started (Q1)!")
                            }
                          >
                            Start Quiz Now (Q1)
                          </Button>
                        </>
                      )}

                      {detail.status === "WAITING" && (
                        <Button
                          variant="primary"
                          size="sm"
                          loading={actionBusy}
                          leftIcon={<Play className="w-3.5 h-3.5" />}
                          onClick={() =>
                            void runHostAction(quizApi.startQuiz, "Assessment started (Q1)!")
                          }
                        >
                          Start Assessment (Launch Q1)
                        </Button>
                      )}

                      {detail.status === "QUESTION_ACTIVE" && (
                        <>
                          <span className="text-xs font-mono text-[var(--muted)] mr-auto">
                            Submitted: {detail.answeredCurrentCount} / {detail.participantCount}
                          </span>
                          <Button
                            variant="primary"
                            size="sm"
                            loading={actionBusy}
                            leftIcon={<Square className="w-3.5 h-3.5" />}
                            onClick={() =>
                              void runHostAction(
                                quizApi.closeQuestion,
                                "Question closed — Top 10 Leaderboard shown!"
                              )
                            }
                          >
                            Submit / Close Question &amp; Show Top 10
                          </Button>
                        </>
                      )}

                      {detail.status === "QUESTION_LEADERBOARD" && (
                        <>
                          {hasMoreQuestions && (
                            <Button
                              variant="primary"
                              size="sm"
                              loading={actionBusy}
                              leftIcon={<SkipForward className="w-3.5 h-3.5" />}
                              onClick={() =>
                                void runHostAction(
                                  quizApi.nextQuestion,
                                  `Launched Question ${detail.currentQuestionIndex + 2}!`
                                )
                              }
                            >
                              Next Question (Q{detail.currentQuestionIndex + 2})
                            </Button>
                          )}
                          <Button
                            variant={hasMoreQuestions ? "secondary" : "primary"}
                            size="sm"
                            loading={actionBusy}
                            leftIcon={<Trophy className="w-3.5 h-3.5" />}
                            onClick={() =>
                              void runHostAction(
                                quizApi.finishQuiz,
                                "Navigated to Final Leaderboard!"
                              )
                            }
                          >
                            Navigate to Final Leaderboard
                          </Button>
                        </>
                      )}

                      {detail.status !== "DRAFT" && (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={actionBusy}
                          leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                          onClick={() =>
                            void runHostAction(
                              quizApi.resetQuiz,
                              "Quiz reset to Waiting Room with fresh scores."
                            )
                          }
                        >
                          Reset to Waiting Room
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Active Question Preview for Host */}
                  {activeQuestion && detail.status === "QUESTION_ACTIVE" && (
                    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 space-y-3">
                      <p className="text-xs font-semibold uppercase text-[var(--muted)]">
                        Active Question ({activeQuestion.timeLimitSeconds}s)
                      </p>
                      <p className="text-base font-bold text-[var(--ink)]">
                        {activeQuestion.question}
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {activeQuestion.options.map((opt, idx) => (
                          <div
                            key={idx}
                            className={cn(
                              "rounded-lg border px-3 py-2 text-xs",
                              idx === activeQuestion.correctIndex
                                ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300 font-semibold"
                                : "border-[var(--border-muted)] bg-[var(--surface)] text-[var(--muted)]"
                            )}
                          >
                            {opt}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Per-Question Top 10 Leaderboard */}
                  {detail.status === "QUESTION_LEADERBOARD" && (
                    <QuestionTop10Leaderboard
                      entries={detail.leaderboardTop10}
                      questionNumber={detail.currentQuestionIndex + 1}
                    />
                  )}

                  {/* Final Top 3 + Right-Corner Ranks 4-6 Leaderboard */}
                  {detail.status === "FINAL_LEADERBOARD" && (
                    <FinalQuizLeaderboard
                      top3={detail.finalTop3}
                      next3={detail.finalNext3}
                      totalQuestions={detail.questionCount}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </AdminShell>
  );
};
