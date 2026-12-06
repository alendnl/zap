"use client";

import React, { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Loader2 } from "lucide-react";
import { ContestArena } from "@/features/contest/ContestArena";
import { ContestEntryGate } from "@/features/contest/ContestEntryGate";
import { contestApi } from "@/services/contestApi";
import type { Student } from "@/types/auth";
import type { Contest, ContestStartResponse } from "@/types/contest";

interface PageProps {
  params: Promise<{ slug: string }>;
}

export default function DedicatedContestPage({ params }: PageProps) {
  const { slug } = use(params);

  const [contest, setContest] = useState<Contest | null>(null);
  const [loadingContest, setLoadingContest] = useState(true);
  const [contestError, setContestError] = useState<string | null>(null);
  const [activeSession, setActiveSession] = useState<ContestStartResponse | null>(null);
  const [activeStudent, setActiveStudent] = useState<Student | null>(null);

  const loadContest = useCallback(async () => {
    if (!slug) return;
    setLoadingContest(true);
    setContestError(null);
    try {
      const data = await contestApi.get(slug);
      setContest(data);
    } catch (err: unknown) {
      setContestError(
        err instanceof Error ? err.message : `Contest "${slug}" not found.`
      );
    } finally {
      setLoadingContest(false);
    }
  }, [slug]);

  useEffect(() => {
    void loadContest();
  }, [loadContest]);

  if (activeSession && contest && activeStudent) {
    const studentId =
      activeStudent.id || activeStudent._id || activeStudent.studentId || "student-anonymous";
    return (
      <ContestArena
        contest={activeSession.contest || contest}
        mcqQuestions={activeSession.mcqQuestions || []}
        codingQuestions={activeSession.codingQuestions || []}
        studentId={studentId}
        studentEmail={activeStudent.email}
        studentName={activeStudent.name}
        initialSession={activeSession}
        onExit={() => {
          setActiveSession(null);
          void loadContest();
        }}
      />
    );
  }

  if (loadingContest) {
    return (
      <div className="min-h-screen bg-[var(--bg)] flex flex-col items-center justify-center p-4 gap-3">
        <div className="w-10 h-10 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] flex items-center justify-center font-bold text-sm animate-pulse">
          Z
        </div>
        <p className="text-xs font-medium text-[var(--muted)] flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
          <span>Loading assessment environment...</span>
        </p>
      </div>
    );
  }

  if (contestError || !contest || contest.status === "DRAFT") {
    const isDraft = contest?.status === "DRAFT";
    return (
      <div className="min-h-screen bg-[var(--bg)] flex flex-col items-center justify-center p-4">
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl max-w-md w-full p-8 text-center shadow-xl space-y-4">
          <div className="w-12 h-12 rounded-xl bg-[var(--hard-bg)] text-[var(--hard)] flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-[var(--ink)]">
            {isDraft ? "Contest Not Published Yet" : "Contest Not Found"}
          </h2>
          <p className="text-xs text-[var(--muted)] leading-relaxed">
            {isDraft
              ? `The assessment "${contest.title}" is currently in draft mode and is not open to participants.`
              : contestError ||
                `We couldn't find an assessment matching "${slug}". It may have been unpublished or removed.`}
          </p>
          <div className="pt-2 flex flex-col sm:flex-row items-center justify-center gap-2">
            <Link
              href="/?tab=contest"
              className="w-full sm:w-auto px-4 py-2 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] text-xs font-semibold text-center transition-colors"
            >
              View Active Contests
            </Link>
            <Link
              href="/"
              className="w-full sm:w-auto px-4 py-2 rounded-lg border border-[var(--border)] bg-[var(--inset)] text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)] text-center transition-colors"
            >
              Return Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ContestEntryGate
      contest={contest}
      onSessionStarted={(session, student) => {
        setActiveStudent(student);
        setActiveSession(session);
      }}
    />
  );
}
