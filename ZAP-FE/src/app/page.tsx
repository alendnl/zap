"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Zap } from "lucide-react";
import { AppTopNav } from "@/components/layout/AppTopNav";
import { useToast } from "@/components/ui/ToastProvider";
import { DEFAULT_TAB, isTabEnabled, type NavigationTopic } from "@/config/tabs";
import { StudentAuthView } from "@/features/auth/StudentAuthView";
import { ContestCatalog } from "@/features/catalog/ContestCatalog";
import { ContestOverviewModal } from "@/features/catalog/ContestOverviewModal";
import { ProblemCatalog } from "@/features/catalog/ProblemCatalog";
import { LiveQuizArena } from "@/components/quiz/LiveQuizArena";
import { LiveQuizCatalog } from "@/components/quiz/LiveQuizCatalog";
import { VanillaCompiler } from "@/features/compiler/VanillaCompiler";
import { ContestArena } from "@/features/contest/ContestArena";
import type { QuestionData } from "@/features/workspace/QuestionPane";
import { StudentWorkspace } from "@/features/workspace/StudentWorkspace";
import { useAuthSession } from "@/hooks/useAuthSession";
import { cn } from "@/lib/cn";
import { activityApi } from "@/services/activityApi";
import { contestApi } from "@/services/contestApi";
import { ENVIRONMENT_CHANGE_EVENT } from "@/services/environment";
import { questionsApi } from "@/services/questionsApi";
import { quizApi } from "@/services/quizApi";
import type { Contest, ContestStartResponse, ContestSummary } from "@/types/contest";
import type { LiveQuizStudentStateResponse, LiveQuizSummary } from "@/types/quiz";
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

  const [activeTab, setActiveTab] = useState<NavigationTopic>(DEFAULT_TAB);
  const [questions, setQuestions] = useState<QuestionSummary[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(true);
  const [questionsError, setQuestionsError] = useState<string | null>(null);
  const [solvedIds, setSolvedIds] = useState<string[]>([]);
  const [attemptedIds, setAttemptedIds] = useState<string[]>([]);
  const [selectedQuestion, setSelectedQuestion] = useState<QuestionData | null>(null);
  const [loadingProblemId, setLoadingProblemId] = useState<string | null>(null);
  const [intendedProblem, setIntendedProblem] = useState<string | null>(null);

  const [contests, setContests] = useState<ContestSummary[]>([]);
  const [loadingContests, setLoadingContests] = useState(false);
  const [contestsError, setContestsError] = useState<string | null>(null);
  const [enteringContestId, setEnteringContestId] = useState<string | null>(null);
  const [deepLinkedContest, setDeepLinkedContest] = useState<ContestSummary | null>(null);
  const [activeContestSession, setActiveContestSession] = useState<ContestStartResponse | null>(null);

  const [quizzes, setQuizzes] = useState<LiveQuizSummary[]>([]);
  const [loadingQuizzes, setLoadingQuizzes] = useState(false);
  const [quizzesError, setQuizzesError] = useState<string | null>(null);
  const [joiningQuizId, setJoiningQuizId] = useState<string | null>(null);
  const [activeQuizState, setActiveQuizState] = useState<LiveQuizStudentStateResponse | null>(null);

  const inFlightProblemRef = useRef<string | null>(null);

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

  const loadUserActivity = useCallback(async () => {
    const userIdent = student?.id || student?._id || student?.email;
    if (!userIdent) { setSolvedIds([]); setAttemptedIds([]); return; }
    try {
      const summary = await activityApi.getSummary(userIdent);
      setSolvedIds(summary?.solvedQuestionIds ?? []);
      setAttemptedIds(summary?.attemptedQuestionIds ?? []);
    } catch { setSolvedIds([]); setAttemptedIds([]); }
  }, [student]);

  const loadQuizzes = useCallback(async () => {
    if (!isTabEnabled("quiz")) return;
    setLoadingQuizzes(true);
    setQuizzesError(null);
    try {
      const list = await quizApi.listStudentQuizzes();
      setQuizzes(list);
    } catch (err: unknown) {
      setQuizzesError(err instanceof Error ? err.message : "Failed to load live quizzes.");
    } finally {
      setLoadingQuizzes(false);
    }
  }, []);

  const loadQuestions = useCallback(async () => {
    setLoadingQuestions(true);
    setQuestionsError(null);
    try {
      const list = await questionsApi.list("PUBLISHED", true);
      setQuestions(list || []);
    } catch (err: unknown) {
      setQuestionsError(err instanceof Error ? err.message : "Could not load problems catalog.");
    } finally {
      setLoadingQuestions(false);
    }
  }, []);

  const loadContests = useCallback(async () => {
    setLoadingContests(true);
    setContestsError(null);
    const sid = student?.id || student?._id || student?.studentId;
    const statusQuery = student ? "PUBLISHED,COMPLETED" : "PUBLISHED";
    try { setContests((await contestApi.list(statusQuery, true, sid, student?.email, student?.collegeName)) || []); }
    catch (err: unknown) { setContests([]); setContestsError(err instanceof Error ? err.message : "Could not load contests."); }
    finally { setLoadingContests(false); }
  }, [student]);

  const syncFromUrl = useCallback(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get("tab") as NavigationTopic | null;
    const contestParam = params.get("contest");
    const problemParam = params.get("problem") || params.get("id");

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
  }, [openQuestion, student]);

  const syncFromUrlRef = useRef(syncFromUrl);
  syncFromUrlRef.current = syncFromUrl;

  useEffect(() => {
    syncFromUrlRef.current();
    void loadContests();
    const onPopState = () => syncFromUrlRef.current();
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [loadContests]);

  useEffect(() => {
    if (!student) { setSelectedQuestion(null); setActiveContestSession(null); setActiveQuizState(null); setSolvedIds([]); setAttemptedIds([]); return; }
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const problemParam = params.get("problem") || params.get("id");
      if (problemParam) {
        setIntendedProblem(problemParam);
        void openQuestion(problemParam, false);
      }
    }
    void loadQuestions();
    void loadUserActivity();
    void loadContests();
    void loadQuizzes();
    const onEnvChange = () => { void loadQuestions(); void loadContests(); void loadQuizzes(); };
    window.addEventListener(ENVIRONMENT_CHANGE_EVENT, onEnvChange);
    return () => window.removeEventListener(ENVIRONMENT_CHANGE_EVENT, onEnvChange);
  }, [student, openQuestion, loadQuestions, loadUserActivity, loadContests, loadQuizzes]);

  const handleTabChange = useCallback((newTab: NavigationTopic) => {
    if (!isTabEnabled(newTab)) return;
    setActiveTab(newTab); setSelectedQuestion(null); setDeepLinkedContest(null);
    if (newTab === "contest") void loadContests();
    if (newTab === "quiz") void loadQuizzes();
    updateBrowserUrl((u) => { u.searchParams.set("tab", newTab); u.searchParams.delete("problem"); u.searchParams.delete("id"); u.searchParams.delete("contest"); });
  }, [loadContests, loadQuizzes]);

  const handleBrandClick = useCallback(() => {
    setSelectedQuestion(null); setActiveContestSession(null); setActiveQuizState(null); setDeepLinkedContest(null); setActiveTab(DEFAULT_TAB);
    updateBrowserUrl((u) => { u.searchParams.delete("tab"); u.searchParams.delete("problem"); u.searchParams.delete("id"); u.searchParams.delete("contest"); });
  }, []);

  const handleBackToCatalog = useCallback(() => {
    setSelectedQuestion(null); setIntendedProblem(null); void loadUserActivity();
    updateBrowserUrl((u) => { u.searchParams.delete("problem"); u.searchParams.delete("id"); });
  }, [loadUserActivity]);

  const handleEnterContest = useCallback(async (contest: ContestSummary) => {
    if (!student) return;
    setEnteringContestId(contest.id);
    try {
      const sid = student.id || student._id || student.studentId || "student-anonymous";
      const session = await contestApi.start(contest.slug || contest.id, sid, student.email, student.name, student.collegeName);
      setDeepLinkedContest(null);
      setActiveContestSession(session);
    } catch (err: unknown) {
      toast.error("Failed to enter contest", err instanceof Error ? err.message : "Could not initialize contest session.");
    } finally { setEnteringContestId(null); }
  }, [student, toast]);

  const handleJoinQuiz = useCallback(async (quiz: LiveQuizSummary) => {
    if (!student) return;
    setJoiningQuizId(quiz.id);
    try {
      const sid = student.id || student._id || student.studentId || student.email;
      const joined = await quizApi.joinQuiz(quiz.id, {
        studentId: sid,
        studentEmail: student.email,
        studentName: student.name,
        collegeName: student.collegeName,
      });
      setActiveQuizState(joined);
    } catch (err: unknown) {
      toast.error("Failed to join quiz", err instanceof Error ? err.message : "Could not enter live quiz.");
    } finally {
      setJoiningQuizId(null);
    }
  }, [student, toast]);

  const topicQuestions = useMemo(() => {
    const isBasic = activeTab === "basic";
    return questions.filter((q) => q.slug !== "vanilla-compiler" && Boolean(q.tags?.includes("basic-programming")) === isBasic);
  }, [activeTab, questions]);

  if (authInitializing) {
    return <WorkspaceLoadingScreen message="Loading workspace..." />;
  }

  if (!student) return <StudentAuthView intendedProblemSlug={intendedProblem} onSuccess={() => { if (intendedProblem) void openQuestion(intendedProblem, false); }} />;
  if (selectedQuestion) return <StudentWorkspace question={selectedQuestion} onBackToCatalog={handleBackToCatalog} />;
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
  if (activeQuizState && isTabEnabled("quiz")) {
    return (
      <LiveQuizArena
        quizId={activeQuizState.quizId}
        studentId={student.id || student._id || student.studentId || student.email}
        initialState={activeQuizState}
        onExit={() => { setActiveQuizState(null); void loadQuizzes(); }}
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
        <LiveQuizCatalog
          quizzes={quizzes}
          loading={loadingQuizzes}
          error={quizzesError}
          joiningQuizId={joiningQuizId}
          onRefresh={() => void loadQuizzes()}
          onJoinQuiz={(q) => void handleJoinQuiz(q)}
        />
      )}
    </div>
  );
}
