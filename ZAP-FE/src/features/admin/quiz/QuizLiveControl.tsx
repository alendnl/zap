"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  Clock,
  Pencil,
  Play,
  Radio,
  RotateCcw,
  Save,
  SkipForward,
  Square,
  Trophy,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";
import { FinalQuizLeaderboard, QuestionTop10Leaderboard } from "@/features/quiz/QuizLeaderboards";
import { useCountdown, useQuizConnection } from "@/features/quiz/useQuizConnection";
import { ApiError } from "@/lib/apiClient";
import { cn } from "@/lib/cn";
import { quizApi } from "@/services/quizApi";
import type { HostAction, HostQuiz, HostQuizState, QuestionStats, QuizQuestion } from "@/types/quiz";
import { quizStatusLabel } from "./QuizList";
import { QuizResultsTable } from "./QuizResultsTable";

interface QuizLiveControlProps {
  quiz: HostQuiz;
  /** The quiz as the service has it now, after a button or when something changed. */
  onChange: (quiz: HostQuiz) => void;
  onReload: () => void;
  onEdit: () => void;
}

const fetchHostState = async (id: string): Promise<HostQuizState> => {
  const { live } = await quizApi.hostGet(id);
  if (!live) throw new ApiError(404, "not running");
  return live;
};

const isSaved = (state: HostQuizState) => state.saved === "saved";

export const QuizLiveControl: React.FC<QuizLiveControlProps> = ({ quiz, onChange, onReload, onEdit }) => {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const { state, offline, serverNow, accept } = useQuizConnection<HostQuizState>({
    quizId: quiz.live ? quiz.id : null,
    initialState: quiz.live ?? undefined,
    host: true,
    fetchState: fetchHostState,
    isOver: isSaved,
    onEnd: onReload, // the quiz is not running any more: read what it is now
  });
  const live = quiz.live ? state : null;
  const saved = live?.saved === "saved";
  useEffect(() => {
    if (saved) onReload();
  }, [onReload, saved]);

  const remaining = Math.ceil(useCountdown(live?.status === "QUESTION" ? live.endsAt : 0, serverNow, 250) / 1000);
  const index = live?.questionIndex ?? -1;
  const count = live?.quiz.questionCount ?? quiz.questionCount;
  const hasNext = index + 1 < count;
  const interrupted = quiz.status === "LIVE" && !live;

  const take = useCallback(
    (next: HostQuiz) => {
      if (next.live) accept(next.live);
      onChange(next);
    },
    [accept, onChange]
  );

  const press = async (actions: HostAction[], message: string) => {
    if (busy) return;
    setBusy(true);
    try {
      let version = live?.version ?? quiz.version;
      for (const action of actions) {
        const next = await quizApi.act(quiz.id, action, version);
        version = next.live?.version ?? next.version;
        take(next);
      }
      toast.success(message);
    } catch (err: unknown) {
      // Somebody else, or the clock, was faster: show what it is now.
      const present = err instanceof ApiError ? (err.body as { quiz?: HostQuiz } | null)?.quiz : undefined;
      if (present) take(present);
      else toast.error("That did not work", err instanceof Error ? err.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const canEdit = quiz.status === "DRAFT" || live?.status === "LOBBY";
  const question = live && index >= 0 && live.status !== "FINISHED" ? live.questions[index] : null;

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              <span className="rounded-full bg-[var(--accent-soft)] border border-[var(--accent)]/30 px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                {quizStatusLabel(quiz.status, live?.status ?? "")}
              </span>
              <span className="text-xs text-[var(--muted)] font-mono">
                {index >= 0 ? `Q${index + 1} / ${count}` : `${count} Questions`}
              </span>
              {live && offline && (
                <span role="status" className="inline-flex items-center gap-1 text-xs text-[var(--med)]">
                  <WifiOff className="w-3.5 h-3.5" /> Connecting again...
                </span>
              )}
            </div>
            <h2 className="text-xl font-bold text-[var(--ink)] break-words">{live?.quiz.title ?? quiz.title}</h2>
            {quiz.description && <p className="text-xs text-[var(--muted)] mt-1">{quiz.description}</p>}
          </div>

          <div className="flex items-center gap-3">
            <Figure label="Joined" icon={<Users className="w-3.5 h-3.5 text-[var(--accent)]" />}>
              {live?.players ?? quiz.result?.playerCount ?? 0}
            </Figure>
            {live && (
              <Figure label="Connected" icon={<Wifi className="w-3.5 h-3.5 text-[var(--accent)]" />}>
                {live.connected}
              </Figure>
            )}
            {live?.status === "QUESTION" && (
              <Figure
                label="Timer"
                icon={<Clock className="w-3.5 h-3.5" />}
                className={remaining <= 10 ? "text-[var(--hard)]" : "text-[var(--easy)]"}
              >
                {remaining}s
              </Figure>
            )}
          </div>
        </div>

        {interrupted && (
          <p className="rounded-lg border border-[var(--border)] bg-[var(--med-bg)] px-3.5 py-2.5 text-xs text-[var(--med)]">
            This quiz was interrupted and its answers are lost. Open the waiting room to start again from question 1.
          </p>
        )}
        {live?.status === "FINISHED" && live.saved !== "saved" && (
          <p
            role="status"
            className={cn(
              "rounded-lg border border-[var(--border)] px-3.5 py-2.5 text-xs",
              live.saved === "failed" ? "bg-[var(--hard-bg)] text-[var(--hard)]" : "bg-[var(--surface)] text-[var(--muted)]"
            )}
          >
            {live.saved === "failed"
              ? "The results are not saved yet. Nothing is lost. Press \"Save again\"."
              : "Saving the results..."}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-[var(--border-muted)]">
          {(quiz.status === "DRAFT" || interrupted) && (
            <>
              <Button
                variant="secondary"
                size="sm"
                loading={busy}
                leftIcon={<Radio className="w-3.5 h-3.5" />}
                onClick={() => void press(["open"], "The waiting room is open.")}
              >
                Open Waiting Room
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={busy}
                leftIcon={<Play className="w-3.5 h-3.5" />}
                onClick={() => void press(["open", "start"], "Question 1 has started.")}
              >
                Start Quiz Now (Q1)
              </Button>
            </>
          )}
          {live?.status === "LOBBY" && (
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              leftIcon={<Play className="w-3.5 h-3.5" />}
              onClick={() => void press(["start"], "Question 1 has started.")}
            >
              Start Quiz (Q1)
            </Button>
          )}
          {live?.status === "QUESTION" && (
            <>
              <span className="text-xs font-mono text-[var(--muted)] mr-auto">
                Answered: {live.answered} / {live.players}
              </span>
              <Button
                variant="primary"
                size="sm"
                loading={busy}
                leftIcon={<Square className="w-3.5 h-3.5" />}
                onClick={() => void press(["close"], "Question closed.")}
              >
                Close Question &amp; Show Top 10
              </Button>
            </>
          )}
          {live?.status === "LEADERBOARD" && hasNext && (
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              leftIcon={<SkipForward className="w-3.5 h-3.5" />}
              onClick={() => void press(["next"], `Question ${index + 2} has started.`)}
            >
              Next Question (Q{index + 2})
            </Button>
          )}
          {live?.status === "LEADERBOARD" && (
            <Button
              variant={hasNext ? "secondary" : "primary"}
              size="sm"
              loading={busy}
              leftIcon={<Trophy className="w-3.5 h-3.5" />}
              onClick={() => void press(["finish"], "The quiz is finished.")}
            >
              Finish &amp; Show Final Leaderboard
            </Button>
          )}
          {live?.saved === "failed" && (
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              leftIcon={<Save className="w-3.5 h-3.5" />}
              onClick={() => void press(["finish"], "The results are saved.")}
            >
              Save again
            </Button>
          )}
          {canEdit && (
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              leftIcon={<Pencil className="w-3.5 h-3.5" />}
              onClick={onEdit}
            >
              Change Questions
            </Button>
          )}
          {(quiz.status === "COMPLETED" || (live && live.status !== "LOBBY" && live.saved !== "saving")) && (
            <Button
              variant="secondary"
              size="sm"
              loading={busy}
              leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
              onClick={() => setAsking(true)}
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      {question && live && (
        <QuestionCard question={question} stats={live.status === "LEADERBOARD" ? live.stats : undefined} />
      )}
      {live?.status === "LEADERBOARD" && (
        <QuestionTop10Leaderboard entries={live.leaderboard ?? []} questionNumber={index + 1} />
      )}
      {live?.status === "FINISHED" && (
        <FinalQuizLeaderboard narrow places={live.leaderboard ?? []} totalQuestions={count} />
      )}
      {!live && quiz.result && (
        <>
          <FinalQuizLeaderboard narrow places={quiz.result.top} totalQuestions={quiz.questionCount} />
          <QuizResultsTable quizId={quiz.id} questionCount={quiz.questionCount} />
        </>
      )}

      <ConfirmDialog
        open={asking}
        onClose={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          void press(["reset"], "The quiz was reset.");
        }}
        variant="danger"
        title="Reset this quiz?"
        confirmLabel="Reset"
        description={
          quiz.status === "COMPLETED"
            ? "All results of this quiz are deleted for good, and it becomes a draft again."
            : "All answers and points so far are deleted for good. The players stay, and the quiz goes back to the waiting room."
        }
      />
    </div>
  );
};

function Figure({
  label,
  icon,
  className,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-center">
      <p className="text-[10px] uppercase text-[var(--muted)]">{label}</p>
      <p className={cn("text-base font-bold font-mono text-[var(--ink)] flex items-center justify-center gap-1", className)}>
        {icon}
        {children}
      </p>
    </div>
  );
}

/** The question with its solution, for the host only. After the close also who chose what. */
function QuestionCard({ question, stats }: { question: QuizQuestion; stats?: QuestionStats }) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-5 space-y-3">
      <p className="text-xs font-semibold uppercase text-[var(--muted)]">
        {stats
          ? `${stats.answered} answered · ${stats.right} right · ${(stats.averageMs / 1000).toFixed(1)}s on average`
          : `Question (${question.seconds}s)`}
      </p>
      <p className="text-base font-bold text-[var(--ink)] whitespace-pre-wrap">{question.text}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {question.options.map((option, i) => {
          const chosen = stats?.perOption[i] ?? 0;
          const part = stats?.answered ? Math.round((chosen / stats.answered) * 100) : 0;
          return (
            <div
              key={i}
              className={cn(
                "relative overflow-hidden rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2",
                i === question.correct
                  ? "border-[var(--easy)]/40 bg-[var(--easy-bg)] text-[var(--easy)] font-semibold"
                  : "border-[var(--border-muted)] bg-[var(--surface)] text-[var(--muted)]"
              )}
            >
              {stats && (
                <div className="absolute inset-y-0 left-0 bg-current opacity-10" style={{ width: `${part}%` }} />
              )}
              <span className="relative">{option}</span>
              {stats && <span className="relative font-mono shrink-0">{chosen} · {part}%</span>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
