"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { ContestArena } from "@/components/ContestArena";
import { AppTopNav } from "@/components/layout/AppTopNav";
import { useToast } from "@/components/ui/ToastProvider";
import { AuthModal } from "@/features/auth/AuthModal";
import { FaceEnrollmentGate } from "@/features/auth/FaceEnrollmentGate";
import { ContestCatalog } from "@/features/catalog/ContestCatalog";
import { ContestOverviewModal } from "@/features/catalog/ContestOverviewModal";
import { useAuthSession } from "@/hooks/useAuthSession";
import { contestApi } from "@/services/contestApi";
import { ENVIRONMENT_CHANGE_EVENT } from "@/services/environment";
import type { Student } from "@/types/auth";
import type { ContestStartResponse, ContestSummary } from "@/types/contest";

function ContestsPageContent() {
  const searchParams = useSearchParams();
  const contestSlugParam = searchParams.get("contest");
  const { student, isAdmin, faceEnrolled, faceChecking, adminChecking, logout } = useAuthSession();
  const [adminSkippedGate, setAdminSkippedGate] = useState(false);
  const toast = useToast();

  const [contests, setContests] = useState<ContestSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [enteringContestId, setEnteringContestId] = useState<string | null>(
    null
  );
  const [activeSession, setActiveSession] =
    useState<ContestStartResponse | null>(null);

  const [deepLinkContest, setDeepLinkContest] =
    useState<ContestSummary | null>(null);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [pendingContest, setPendingContest] = useState<ContestSummary | null>(
    null
  );

  const loadContests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await contestApi.list("PUBLISHED", true);
      setContests(data || []);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Failed to load published contests."
      );
      setContests([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadContests();
    window.addEventListener(ENVIRONMENT_CHANGE_EVENT, loadContests);
    return () => {
      window.removeEventListener(ENVIRONMENT_CHANGE_EVENT, loadContests);
    };
  }, [loadContests]);

  useEffect(() => {
    if (!contestSlugParam) return;
    let active = true;
    void contestApi
      .get(contestSlugParam)
      .then((c) => {
        if (!active || !c || c.status !== "PUBLISHED") return;
        setDeepLinkContest({
          id: c.id,
          title: c.title,
          slug: c.slug,
          description: c.description,
          durationMinutes: c.durationMinutes,
          hasMcq: c.hasMcq,
          hasCoding: c.hasCoding,
          mcqQuestionsCount: c.mcqConfig?.totalQuestions ?? 0,
          codingQuestionsCount: c.codingConfig?.totalQuestions ?? 0,
          totalPoints: c.totalPoints,
          status: c.status,
          startTime: c.startTime,
          endTime: c.endTime,
          proctoringConfig: c.proctoringConfig,
          createdAt: c.createdAt || new Date().toISOString(),
          updatedAt: c.updatedAt || new Date().toISOString(),
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [contestSlugParam]);

  const startContestForStudent = useCallback(
    async (contest: ContestSummary, activeStudent: Student) => {
      const targetId = contest.slug || contest.id;
      setEnteringContestId(targetId);
      try {
        const sid =
          activeStudent.id ||
          activeStudent._id ||
          activeStudent.studentId ||
          "student-anonymous";
        const session = await contestApi.start(
          targetId,
          sid,
          activeStudent.email,
          activeStudent.name
        );
        setActiveSession(session);
        setDeepLinkContest(null);
      } catch (err: unknown) {
        toast.error(
          "Could not start assessment",
          err instanceof Error
            ? err.message
            : "Please verify your connection and try again."
        );
      } finally {
        setEnteringContestId(null);
      }
    },
    [toast]
  );

  const handleEnterContest = useCallback(
    async (contest: ContestSummary) => {
      if (!student) {
        setPendingContest(contest);
        setAuthModalOpen(true);
        return;
      }
      await startContestForStudent(contest, student);
    },
    [student, startContestForStudent]
  );

  if (student && !faceEnrolled && !faceChecking && !adminChecking && !(isAdmin && adminSkippedGate)) {
    return (
      <FaceEnrollmentGate
        student={student}
        isAdmin={isAdmin}
        onEnrolled={() => setAdminSkippedGate(false)}
        onLogout={logout}
        onSkipAsAdmin={() => setAdminSkippedGate(true)}
      />
    );
  }

  if (activeSession) {
    const activeSid =
      student?.id ||
      student?._id ||
      student?.studentId ||
      "student-anonymous";
    return (
      <ContestArena
        contest={activeSession.contest}
        mcqQuestions={activeSession.mcqQuestions}
        codingQuestions={activeSession.codingQuestions}
        studentId={activeSid}
        studentEmail={student?.email ?? ""}
        studentName={student?.name}
        initialSession={activeSession}
        onExit={() => {
          setActiveSession(null);
          void loadContests();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex flex-col">
      <AppTopNav
        activeTab="contest"
        onSignInClick={() => setAuthModalOpen(true)}
      />

      <div className="flex-1">
        <ContestCatalog
          contests={contests}
          loading={loading}
          error={error}
          onRefresh={() => void loadContests()}
          onEnterContest={handleEnterContest}
          enteringContestId={enteringContestId}
        />
      </div>

      <ContestOverviewModal
        contest={deepLinkContest}
        onClose={() => setDeepLinkContest(null)}
        onEnterContest={handleEnterContest}
        entering={
          Boolean(deepLinkContest) &&
          (enteringContestId === deepLinkContest?.id ||
            enteringContestId === deepLinkContest?.slug)
        }
      />

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => {
          setAuthModalOpen(false);
          setPendingContest(null);
        }}
        onSuccess={(authenticated) => {
          const target = pendingContest;
          setPendingContest(null);
          if (target) {
            void startContestForStudent(target, authenticated);
          }
        }}
      />
    </div>
  );
}

export default function ContestsPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--bg)] flex items-center justify-center">
          <Loader2 className="w-7 h-7 text-[var(--accent)] animate-spin" />
        </div>
      }
    >
      <ContestsPageContent />
    </Suspense>
  );
}
