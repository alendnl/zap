"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Zap } from "lucide-react";
import { AppTopNav } from "@/components/layout/AppTopNav";
import { useToast } from "@/components/ui/ToastProvider";
import { DEFAULT_TAB, isTabEnabled, type NavigationTopic } from "@/config/tabs";
import { ContestCatalog } from "@/features/catalog/ContestCatalog";
import { ContestOverviewModal } from "@/features/catalog/ContestOverviewModal";
import { ProblemCatalog } from "@/features/catalog/ProblemCatalog";
import { VanillaCompiler } from "@/features/compiler/VanillaCompiler";
import { ContestArena } from "@/features/contest/ContestArena";
import { LiveQuizCatalog } from "@/features/quiz/LiveQuizCatalog";
import { QuizOpening, QuizScreen } from "@/features/quiz/QuizScreen";
import { useQuizEntry } from "@/features/quiz/useQuizEntry";
import type { QuestionData } from "@/features/workspace/QuestionPane";
import { StudentWorkspace } from "@/features/workspace/StudentWorkspace";
import { useAuthSession } from "@/hooks/useAuthSession";
import { cn } from "@/lib/cn";
import { queryKeys } from "@/lib/queryKeys";
import { applySubmissionToActivity } from "@/lib/submissionHistory";
import { activityApi, type UserActivitySummary } from "@/services/activityApi";
import type { Submission } from "@/types/compiler";
import { contestApi } from "@/services/contestApi";
import { ENVIRONMENT_CHANGE_EVENT } from "@/services/environment";
import { questionsApi } from "@/services/questionsApi";
import { quizApi } from "@/services/quizApi";
import type { Contest, ContestStartResponse, ContestSummary } from "@/types/contest";
import type { Question, QuestionSummary } from "@/types/question";

const toQuestionData = (q: Question): QuestionData => ({
  id: q.id, slug: q.slug, title: q.title, difficulty: q.difficulty, tags: q.tags,
  statement: q.statement, examples: q.examples ?? [], constraints: q.constraints,
  starterCode: q.starterCode, supportedLanguages: q.supportedLanguages,
  executionLimits: q.executionLimits, languageLimits: q.languageLimits, hiddenTestCasesCount: q.hiddenTestCasesCount,
});

const toContestSummary = (c: Contest): ContestSummary => ({
  id: c.id, title: c.title, slug: c.slug, description: c.description, durationMinutes: c.durationMinutes,
  hasMcq: c.hasMcq, hasCoding: c.hasCoding, mcqQuestionsCount: c.mcqConfig?.totalQuestions ?? 0,
  codingQuestionsCount: c.codingConfig?.totalQuestions ?? 0, totalPoints: c.totalPoints, status: c.status,
  startTime: c.startTime, endTime: c.endTime, targetCollege: c.targetCollege ?? null, targetEmails: c.targetEmails ?? [], proctoringConfig: c.proctoringConfig,
  createdAt: c.createdAt || new Date().toISOString(), updatedAt: c.updatedAt || new Date().toISOString(),
});

function updateBrowserUrl(mutate: (url: URL) => void, replace = false) {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  mutate(url);
  window.history[replace ? "replaceState" : "pushState"]({}, "", url.toString());
}

function WorkspaceLoadingScreen({ message }: { message: string }) {
  return (
    <div className="min-h-screen bg-[var(--bg)] flex items-center justify-center">
      <div className="flex flex-col items-center gap-2.5">
        <div className="w-9 h-9 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] flex items-center justify-center animate-pulse">
          <Zap className="w-5 h-5 fill-current" />
        </div>
        <p className="text-xs text-[var(--muted)] flex items-center gap-1.5">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
          <span>{message}</span>
        </p>
      </div>
    </div>
  );
}

export default function Home() {
  const { student, isAdmin, logout, authInitializing } = useAuthSession();
  const toast = useToast();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<NavigationTopic>(DEFAULT_TAB);
  const [selectedQuestion, setSelectedQuestion] = useState<QuestionData | null>(null);
  const [loadingProblemId, setLoadingProblemId] = useState<string | null>(null);
  const [intendedProblem, setIntendedProblem] = useState<string | null>(null);

  const [enteringContestId, setEnteringContestId] = useState<string | null>(null);
  const [deepLinkedContest, setDeepLinkedContest] = useState<ContestSummary | null>(null);
  const [activeContestSession, setActiveContestSession] = useState<ContestStartResponse | null>(null);

  const showQuizError = useCallback((message: string) => toast.error("Could not open the quiz", message), [toast]);
  const { entry: quizEntry, setEntry: setQuizEntry, openingId: openingQuizId, open: openQuiz } = useQuizEntry(showQuizError);

  const inFlightProblemRef = useRef<string | null>(null);
  const userIdent = student?.id || student?._id || student?.email || "";
  const contestStudentId = student?.id || student?._id || student?.studentId;
  const contestStatusQuery = student ? "PUBLISHED,COMPLETED" : "PUBLISHED";

  const questionsQuery = useQuery({
    queryKey: queryKeys.questions.list({ status: "PUBLISHED", summary: true }),
    queryFn: ({ signal }) => questionsApi.list("PUBLISHED", true, undefined, undefined, undefined, undefined, signal),
    enabled: Boolean(student),
  });
  const questions = questionsQuery.data ?? [];
  const loadingQuestions = questionsQuery.isLoading;
  const questionsError =
    questionsQuery.error instanceof Error
      ? questionsQuery.error.message
      : questionsQuery.error
      ? "Could not load problems catalog."
      : null;

  const activityQuery = useQuery({
    queryKey: queryKeys.activity.summary(userIdent),
    queryFn: ({ signal }) => activityApi.getSummary(userIdent, signal),
    enabled: Boolean(student && userIdent),
  });
  const solvedIds = activityQuery.data?.solvedQuestionIds ?? [];
  const attemptedIds = activityQuery.data?.attemptedQuestionIds ?? [];

  const contestsQuery = useQuery({
    queryKey: queryKeys.contests.list({
      status: contestStatusQuery,
      summary: true,
      studentId: contestStudentId,
      studentEmail: student?.email,
      studentCollege: student?.collegeName,
    }),
    queryFn: ({ signal }) =>
      contestApi.list(contestStatusQuery, true, contestStudentId, student?.email, student?.collegeName, signal),
    enabled: Boolean(student),
  });
  const contests = contestsQuery.data ?? [];
  const loadingContests = contestsQuery.isLoading;
  const contestsError =
    contestsQuery.error instanceof Error
      ? contestsQuery.error.message
      : contestsQuery.error
      ? "Could not load contests."
      : null;

  const quizzesQuery = useQuery({
    queryKey: queryKeys.quizzes.studentList,
    queryFn: ({ signal }) => quizApi.list(signal),
    enabled: Boolean(student) && isTabEnabled("quiz"),
  });
  const quizzes = quizzesQuery.data ?? [];
  const loadingQuizzes = quizzesQuery.isLoading;
  const quizzesError =
    quizzesQuery.error instanceof Error
      ? quizzesQuery.error.message
      : quizzesQuery.error
      ? "Failed to load live quizzes."
      : null;

  const openQuestion = useCallback(async (idOrSlug: string, pushUrl = true) => {
    if (inFlightProblemRef.current === idOrSlug) return;
    inFlightProblemRef.current = idOrSlug;
    setLoadingProblemId(idOrSlug);
    try {
      const full = await questionsApi.get(idOrSlug);
      setSelectedQuestion(toQuestionData(full));
      setIntendedProblem(null);
      if (pushUrl) updateBrowserUrl((url) => { url.searchParams.set("problem", full.slug); url.searchParams.delete("id"); });
    } catch (err: unknown) {
      setIntendedProblem(null);
      toast.error("Failed to load problem", err instanceof Error ? err.message : "Could not load problem details.");
    } finally {
      if (inFlightProblemRef.current === idOrSlug) {
        inFlightProblemRef.current = null;
      }
      setLoadingProblemId(null);
    }
  }, [toast]);

  const handleSubmissionComplete = useCallback((sub: Submission) => {
    if (!userIdent || sub.contestId) return;
    queryClient.setQueryData<UserActivitySummary | undefined>(
      queryKeys.activity.summary(userIdent),
      (old) => applySubmissionToActivity(old, sub)
    );
  }, [queryClient, userIdent]);

  const loadQuizzes = useCallback(async () => {
    if (!isTabEnabled("quiz")) return;
    await quizzesQuery.refetch();
  }, [quizzesQuery]);

  const loadQuestions = useCallback(async () => {
    await questionsQuery.refetch();
  }, [questionsQuery]);

  const loadContests = useCallback(async () => {
    await contestsQuery.refetch();
  }, [contestsQuery]);

  const syncFromUrl = useCallback(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab") as NavigationTopic | null;
    const contestParam = params.get("contest");
    const problemParam = params.get("problem") || params.get("id");
    const quizParam = isTabEnabled("quiz") ? params.get("quiz") : null;

    if (!quizParam) setQuizEntry(null);
    else if (student) void openQuiz(quizParam);

    if (contestParam && isTabEnabled("contest")) {
      setActiveTab("contest");
      void contestApi.get(contestParam)
        .then((c) => {
          if (!c || (c.status !== "PUBLISHED" && c.status !== "COMPLETED")) {
            setDeepLinkedContest(null);
            return;
          }
          if (
            c.targetCollege &&
            c.targetCollege.trim().toLowerCase() !== (student?.collegeName || "").trim().toLowerCase()
          ) {
            setDeepLinkedContest(null);
            return;
          }
          if (
            c.targetEmails &&
            c.targetEmails.length > 0 &&
            !c.targetEmails.some(
              (em) => em.trim().toLowerCase() === (student?.email || "").trim().toLowerCase()
            )
          ) {
            setDeepLinkedContest(null);
            return;
          }
          setDeepLinkedContest(toContestSummary(c));
        })
        .catch(() => setDeepLinkedContest(null));
    } else {
      setDeepLinkedContest(null);
      setActiveContestSession(null);
      if (tabParam && isTabEnabled(tabParam)) setActiveTab(tabParam);
      else {
        setActiveTab(DEFAULT_TAB);
        if (tabParam) updateBrowserUrl((u) => u.searchParams.delete("tab"), true);
      }
    }
    setIntendedProblem(problemParam);
    if (problemParam && student) void openQuestion(problemParam, false);
    else if (!problemParam) setSelectedQuestion(null);
  }, [openQuestion, openQuiz, setQuizEntry, student]);

  const syncFromUrlRef = useRef(syncFromUrl);
  syncFromUrlRef.current = syncFromUrl;

  useEffect(() => {
    syncFromUrlRef.current();
    const onPopState = () => syncFromUrlRef.current();
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!student) { setSelectedQuestion(null); setActiveContestSession(null); setQuizEntry(null); return; }
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const problemParam = params.get("problem") || params.get("id");
      if (problemParam) {
        setIntendedProblem(problemParam);
        void openQuestion(problemParam, false);
      }
      const quizParam = params.get("quiz");
      if (quizParam && isTabEnabled("quiz")) void openQuiz(quizParam);
    }
    const onEnvChange = () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.questions.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.contests.all });
      void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.all });
    };
    window.addEventListener(ENVIRONMENT_CHANGE_EVENT, onEnvChange);
    return () => window.removeEventListener(ENVIRONMENT_CHANGE_EVENT, onEnvChange);
  }, [student, openQuestion, openQuiz, setQuizEntry, queryClient]);

  const handleTabChange = useCallback((newTab: NavigationTopic) => {
    if (!isTabEnabled(newTab)) return;
    setActiveTab(newTab); setSelectedQuestion(null); setDeepLinkedContest(null);
    if (newTab === "contest") void loadContests();
    if (newTab === "quiz") void loadQuizzes();
    updateBrowserUrl((u) => { u.searchParams.set("tab", newTab); u.searchParams.delete("problem"); u.searchParams.delete("id"); u.searchParams.delete("contest"); });
  }, [loadContests, loadQuizzes]);

  const handleBrandClick = useCallback(() => {
    setSelectedQuestion(null); setActiveContestSession(null); setQuizEntry(null); setDeepLinkedContest(null); setActiveTab(DEFAULT_TAB);
    updateBrowserUrl((u) => { u.searchParams.delete("tab"); u.searchParams.delete("problem"); u.searchParams.delete("id"); u.searchParams.delete("contest"); });
  }, []);

  const handleBackToCatalog = useCallback(() => {
    setSelectedQuestion(null); setIntendedProblem(null);
    updateBrowserUrl((u) => { u.searchParams.delete("problem"); u.searchParams.delete("id"); });
  }, []);

  const handleEnterContest = useCallback(async (contest: ContestSummary) => {
    if (!student) return;
    setEnteringContestId(contest.id);
    try {
      const sid = student.id || student._id || student.studentId;
      const session = await contestApi.start(contest.slug || contest.id, sid, student.email, student.name, student.collegeName);
      setDeepLinkedContest(null);
      setActiveContestSession(session);
    } catch (err: unknown) {
      toast.error("Failed to enter contest", err instanceof Error ? err.message : "Could not initialize contest session.");
    } finally { setEnteringContestId(null); }
  }, [student, toast]);

  // The quiz is in the address, so that a reload comes back to it.
  const handleOpenQuiz = useCallback(async (id: string) => {
    if (await openQuiz(id)) updateBrowserUrl((u) => { u.searchParams.set("tab", "quiz"); u.searchParams.set("quiz", id); });
  }, [openQuiz]);

  const handleExitQuiz = useCallback(() => {
    setQuizEntry(null);
    updateBrowserUrl((u) => u.searchParams.delete("quiz"));
    void loadQuizzes();
  }, [loadQuizzes, setQuizEntry]);

  const topicQuestions = useMemo(() => {
    const isBasic = activeTab === "basic";
    return questions.filter((q) => q.slug !== "vanilla-compiler" && Boolean(q.tags?.includes("basic-programming")) === isBasic);
  }, [activeTab, questions]);

  if (authInitializing || !student) {
    return <WorkspaceLoadingScreen message="Loading workspace..." />;
  }
  if (selectedQuestion) {
    return (
      <StudentWorkspace
        question={selectedQuestion}
        initialSolved={solvedIds.includes(selectedQuestion.id)}
        onSubmissionComplete={handleSubmissionComplete}
        onBackToCatalog={handleBackToCatalog}
      />
    );
  }
  if (intendedProblem) return <WorkspaceLoadingScreen message="Loading problem..." />;
  if (activeContestSession) {
    return (
      <ContestArena
        contest={activeContestSession.contest} mcqQuestions={activeContestSession.mcqQuestions} codingQuestions={activeContestSession.codingQuestions}
        studentId={student.id || student._id || student.studentId} studentEmail={student.email} studentName={student.name}
        initialSession={activeContestSession} onExit={() => { setActiveContestSession(null); void loadContests(); }}
      />
    );
  }
  if (quizEntry) {
    return (
      <QuizScreen
        entry={quizEntry}
        opening={openingQuizId !== null}
        onOpen={(id) => void openQuiz(id)}
        onMessage={(id, text, canRetry) => setQuizEntry({ kind: "message", id, text, canRetry })}
        onExit={handleExitQuiz}
      />
    );
  }

  return (
    <div className={cn("bg-[var(--bg)] text-[var(--ink)] flex flex-col", activeTab === "compiler" ? "h-screen overflow-hidden" : "min-h-screen")}>
      <AppTopNav activeTab={activeTab} onTabChange={handleTabChange} onBrandClick={handleBrandClick} student={student} isAdmin={isAdmin} onLogout={logout} />
      {((activeTab === "dsa" && isTabEnabled("dsa")) || (activeTab === "basic" && isTabEnabled("basic"))) && (
        <ProblemCatalog topic={activeTab} questions={topicQuestions} loading={loadingQuestions} error={questionsError} solvedIds={solvedIds} attemptedIds={attemptedIds} onRetry={() => void loadQuestions()} onSelectProblem={(q) => void openQuestion(q.id)} loadingProblemId={loadingProblemId} />
      )}
      {activeTab === "compiler" && isTabEnabled("compiler") && (
        <div className="flex-1 min-h-0 w-full overflow-hidden"><VanillaCompiler className="h-full" /></div>
      )}
      {activeTab === "contest" && isTabEnabled("contest") && (
        <>
          <ContestCatalog contests={contests} loading={loadingContests} error={contestsError} onRefresh={() => void loadContests()} onEnterContest={handleEnterContest} enteringContestId={enteringContestId} />
          <ContestOverviewModal
            contest={deepLinkedContest}
            onClose={() => { setDeepLinkedContest(null); updateBrowserUrl((u) => u.searchParams.delete("contest")); }}
            onEnterContest={handleEnterContest}
            entering={Boolean(deepLinkedContest) && (enteringContestId === deepLinkedContest?.id || enteringContestId === deepLinkedContest?.slug)}
          />
        </>
      )}
      {activeTab === "quiz" && isTabEnabled("quiz") && (
        openingQuizId && !quizzes.some((q) => q.id === openingQuizId) ? <QuizOpening /> : (
          <LiveQuizCatalog
            quizzes={quizzes}
            loading={loadingQuizzes}
            error={quizzesError}
            openingQuizId={openingQuizId}
            onRefresh={() => void loadQuizzes()}
            onOpenQuiz={(id) => void handleOpenQuiz(id)}
          />
        )
      )}
    </div>
  );
}
