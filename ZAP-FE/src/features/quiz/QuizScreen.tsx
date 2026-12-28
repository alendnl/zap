"use client";

import React from "react";
import { ArrowLeft, Loader2, Radio } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { QuizResults } from "@/types/quiz";
import type { QuizEnd } from "./lib/quizSocket";
import { LiveQuizArena } from "./LiveQuizArena";
import { FinalQuizLeaderboard } from "./QuizLeaderboards";
import type { QuizEntry } from "./useQuizEntry";

interface QuizScreenProps {
  entry: QuizEntry;
  opening: boolean;
  onOpen: (id: string) => void;
  onMessage: (id: string, text: string, canRetry: boolean) => void;
  onExit: () => void;
}

const REASONS: Record<string, string> = {
  interrupted: "This quiz was interrupted. Please wait for the host, then try again.",
  deleted: "The host has deleted this quiz.",
};

/** A quiz over the whole page: playing, its results, or why there is nothing to play. */
export const QuizScreen: React.FC<QuizScreenProps> = ({ entry, opening, onOpen, onMessage, onExit }) => {
  if (entry.kind === "play") {
    const id = entry.state.quiz.id;
    const onEnd = (end: QuizEnd, reason: string) => {
      if (end === "too-many") {
        onMessage(id, "This quiz is open in too many tabs. Close some of them, then try again.", true);
      } else if (end === "gone" && reason === "deleted") {
        onMessage(id, REASONS.deleted, false);
      } else if (end === "gone" && reason !== "not running") {
        onMessage(id, REASONS[reason] ?? reason, true);
      } else {
        // Joining again finds out the rest: signed out, not a player any more, or over.
        onOpen(id);
      }
    };
    return <LiveQuizArena key={entry.key} initialState={entry.state} onExit={onExit} onEnd={onEnd} />;
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg-elevated)]/95 backdrop-blur px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex items-center gap-3 min-w-0">
          <Button variant="secondary" size="sm" leftIcon={<ArrowLeft className="w-3.5 h-3.5" />} onClick={onExit}>
            Exit
          </Button>
          <h1 className="text-sm sm:text-base font-bold truncate">
            {entry.kind === "results" ? entry.results.quiz.title : "Live Quiz"}
          </h1>
        </div>
      </header>
      <main className="max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {entry.kind === "results" ? (
          <Results results={entry.results} />
        ) : (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] px-6 py-14 text-center">
            <Radio className="w-10 h-10 text-[var(--muted)] mx-auto mb-3 opacity-60" />
            <p className="text-sm text-[var(--ink)] max-w-md mx-auto">{entry.text}</p>
            {entry.canRetry && (
              <Button variant="primary" className="mt-5" loading={opening} onClick={() => onOpen(entry.id)}>
                Try again
              </Button>
            )}
          </div>
        )}
      </main>
    </div>
  );
};

function Results({ results }: { results: QuizResults }) {
  const { top, me, quiz } = results;
  const position = me
    ? top.findIndex((p) => p.rank === me.rank && p.name === me.name && p.points === me.points && p.timeMs === me.timeMs)
    : -1;
  return (
    <FinalQuizLeaderboard
      places={top}
      myPosition={position >= 0 ? position : null}
      myRank={me?.rank}
      myPoints={me?.points}
      myRight={me?.right}
      totalQuestions={quiz.questionCount}
    />
  );
}

export function QuizOpening() {
  return (
    <div className="flex items-center justify-center gap-2 py-24 text-sm text-[var(--muted)]">
      <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
      Opening the quiz...
    </div>
  );
}
