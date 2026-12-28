"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Info, Loader2, RefreshCw, Sparkles, Trophy } from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/ToastProvider";
import { AdminAuthGuard } from "@/features/admin/shared/AdminAuthGuard";
import { KpiStrip, type KpiMetricItem } from "@/features/admin/shared/KpiStrip";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { contestApi } from "@/services/contestApi";
import type { Student } from "@/types/auth";
import type { CandidateSubmissionItem, ContestAnalyticsResponse, ContestSummary } from "@/types/contest";
import { CandidateInspectionModal, type InspectionTab } from "./CandidateInspectionModal";
import { CandidateSubmissionsTable, type CandidateIntegrityFilter, type CandidateSortBy, type CandidateStatusFilter } from "./CandidateSubmissionsTable";
import { ProctoringSummaryCard } from "./ProctoringSummaryCard";
import { QuestionBreakdownTabs } from "./QuestionBreakdownTabs";
import { ScoreHistogram } from "./ScoreHistogram";

const CANDIDATES_PER_PAGE = 10;

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m ${secs}s`;
}

const ContestAnalyticsContent: React.FC<{ student: Student; onLogout: () => void }> = ({ student, onLogout }) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const [contests, setContests] = useState<ContestSummary[]>([]);
  const [selectedContestSlug, setSelectedContestSlug] = useState<string>(searchParams.get("contest") || "");
  const [analytics, setAnalytics] = useState<ContestAnalyticsResponse | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(true);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [candidateSubmissions, setCandidateSubmissions] = useState<CandidateSubmissionItem[]>([]);
  const [totalCandidateSubmissions, setTotalCandidateSubmissions] = useState(0);
  const [totalCandidatePages, setTotalCandidatePages] = useState(1);
  const [checkingCount, setCheckingCount] = useState(0);
  const [loadingSubmissions, setLoadingSubmissions] = useState(true);
  const [submissionsError, setSubmissionsError] = useState<string | null>(null);
  const [questionBreakdownTab, setQuestionBreakdownTab] = useState<"mcq" | "coding">("mcq");
  const [mcqStatsPage, setMcqStatsPage] = useState(1);
  const [codingStatsPage, setCodingStatsPage] = useState(1);
  const [candidateSearch, setCandidateSearch] = useState("");
  const debouncedSearch = useDebouncedValue(candidateSearch, 300);
  const [statusFilter, setStatusFilter] = useState<CandidateStatusFilter>("ALL");
  const [integrityFilter, setIntegrityFilter] = useState<CandidateIntegrityFilter>("ALL");
  const [sortBy, setSortBy] = useState<CandidateSortBy>("rank_asc");
  const [candidatePage, setCandidatePage] = useState(1);
  const [inspectingStudent, setInspectingStudent] = useState<CandidateSubmissionItem | null>(null);
  const [loadingStudentDetail, setLoadingStudentDetail] = useState(false);
  const [studentModalTab, setStudentModalTab] = useState<InspectionTab>("overview");
  const [resetConfirmCandidate, setResetConfirmCandidate] = useState<CandidateSubmissionItem | null>(null);
  const [resettingCandidateId, setResettingCandidateId] = useState<string | null>(null);
  const analyticsSeqRef = useRef(0);
  const submissionsSeqRef = useRef(0);

  useEffect(() => {
    let active = true;
    contestApi.list("ALL", true).then((list) => {
      if (!active) return;
      setContests(list);
      if (!selectedContestSlug && list.length > 0) setSelectedContestSlug(list[0].slug || list[0].id);
      else if (list.length === 0) { setLoadingAnalytics(false); setLoadingSubmissions(false); }
    }).catch((err: unknown) => {
      if (!active) return;
      setErrorNotice(err instanceof Error ? err.message : "Failed to load contests list.");
      setLoadingAnalytics(false);
      setLoadingSubmissions(false);
    });
    return () => { active = false; };
  }, [selectedContestSlug]);

  const loadAnalytics = useCallback(async () => {
    if (!selectedContestSlug) return;
    const seq = ++analyticsSeqRef.current;
    setLoadingAnalytics(true); setErrorNotice(null);
    try {
      const data = await contestApi.getAnalytics(selectedContestSlug, 1, 10, undefined, undefined, undefined, false, integrityFilter !== "ALL" ? integrityFilter : undefined);
      if (seq === analyticsSeqRef.current) setAnalytics(data);
    } catch (err: unknown) {
      if (seq === analyticsSeqRef.current) setErrorNotice(err instanceof Error ? err.message : "Failed to load contest analytics.");
    } finally { if (seq === analyticsSeqRef.current) setLoadingAnalytics(false); }
  }, [selectedContestSlug, integrityFilter]);

  const loadSubmissions = useCallback(async () => {
    if (!selectedContestSlug) return;
    const seq = ++submissionsSeqRef.current;
    setLoadingSubmissions(true); setSubmissionsError(null);
    try {
      const data = await contestApi.getSubmissions(selectedContestSlug, candidatePage, CANDIDATES_PER_PAGE, debouncedSearch.trim() || undefined, statusFilter !== "ALL" ? statusFilter : undefined, sortBy, integrityFilter !== "ALL" ? integrityFilter : undefined);
      if (seq !== submissionsSeqRef.current) return;
      setCandidateSubmissions(data.submissions || []); setTotalCandidateSubmissions(data.totalSubmissions || 0); setTotalCandidatePages(data.totalPages || 1); setCheckingCount(data.checkingCount ?? 0);
    } catch (err: unknown) {
      if (seq === submissionsSeqRef.current) setSubmissionsError(err instanceof Error ? err.message : "Failed to load candidate submissions.");
    } finally { if (seq === submissionsSeqRef.current) setLoadingSubmissions(false); }
  }, [selectedContestSlug, candidatePage, debouncedSearch, statusFilter, integrityFilter, sortBy]);

  useEffect(() => { if (selectedContestSlug) void loadAnalytics(); }, [selectedContestSlug, loadAnalytics]);
  useEffect(() => { if (selectedContestSlug) void loadSubmissions(); }, [selectedContestSlug, loadSubmissions]);

  const handleRefresh = () => { void loadAnalytics(); void loadSubmissions(); };

  const handleContestChange = (newSlug: string) => {
    setSelectedContestSlug(newSlug);
    setCandidatePage(1); setMcqStatsPage(1); setCodingStatsPage(1);
    setCandidateSearch(""); setStatusFilter("ALL"); setIntegrityFilter("ALL"); setSortBy("rank_asc");
    setInspectingStudent(null);
    router.push(`/admin/contests/analytics?contest=${encodeURIComponent(newSlug)}`);
  };

  const handleInspectStudent = async (sub: CandidateSubmissionItem) => {
    const candidateId = sub.submissionId || sub.id || sub.studentId || sub.studentEmail;
    setStudentModalTab("overview");
    setInspectingStudent(sub);
    if (sub.codingBreakdown && sub.codingBreakdown.length > 0 && sub.codingState) return;
    setLoadingStudentDetail(true);
    try {
      const slugOrId = analytics?.contest.slug || analytics?.contest.id || selectedContestSlug;
      setInspectingStudent(await contestApi.getCandidateSubmission(slugOrId, candidateId));
    } catch (err: unknown) {
      toast.error("Dossier fetch failed", err instanceof Error ? err.message : "Could not load full report.");
    } finally {
      setLoadingStudentDetail(false);
    }
  };

  const confirmResetCandidate = async () => {
    if (!resetConfirmCandidate) return;
    const sub = resetConfirmCandidate;
    const candidateName = sub.studentName || sub.studentEmail || sub.studentId || "Candidate";
    const identifier = sub.submissionId || sub.id || sub.studentId || sub.studentEmail;
    if (!identifier) return;
    setResettingCandidateId(identifier);
    try {
      const slugOrId = analytics?.contest.slug || analytics?.contest.id || selectedContestSlug;
      await contestApi.resetCandidate(slugOrId, identifier);
      toast.success("Candidate reset", `Contest data for "${candidateName}" was permanently removed.`);
      if (inspectingStudent && (inspectingStudent.studentId === sub.studentId || inspectingStudent.id === sub.id)) setInspectingStudent(null);
      setResetConfirmCandidate(null);
      handleRefresh();
    } catch (err: unknown) {
      toast.error("Reset failed", err instanceof Error ? err.message : "Failed to reset candidate contest data.");
    } finally {
      setResettingCandidateId(null);
    }
  };

  const kpiItems = useMemo<KpiMetricItem[]>(() => !analytics ? [] : [
    { id: "candidates", label: "Candidates", value: analytics.totalCandidates, hint: `${analytics.completionRate}% Completed` },
    { id: "avg-score", label: "Avg Score", value: `${analytics.averageScore} / ${analytics.contest.totalPoints}`, tone: "accent", hint: `Median: ${analytics.medianScore} pts` },
    { id: "high-score", label: "Highest Score", value: `${analytics.highestScore} pts`, tone: "easy", hint: `Lowest: ${analytics.lowestScore} pts` },
    { id: "avg-duration", label: "Avg Duration", value: formatDuration(analytics.averageTimeSpentSeconds), hint: `Limit: ${analytics.contest.durationMinutes}m` },
    { id: "clean-rate", label: "Clean Sessions", value: `${analytics.proctoringStats.cleanRate}%`, tone: "easy", hint: `Flagged: ${analytics.proctoringStats.flaggedCandidatesCount} students` },
    { id: "violations", label: "Total Violations", value: analytics.proctoringStats.totalInfractions, tone: "hard", hint: `Tabs: ${analytics.proctoringStats.totalTabSwitches} · Copy: ${analytics.proctoringStats.totalCopyPasteAttempts}` },
  ], [analytics]);

  return (
    <AdminShell
      activeItem="contests-analytics"
      counts={{ contests: contests.length }}
      student={student}
      onLogout={onLogout}
      rightAction={
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 h-8">
            <Trophy className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <select aria-label="Select contest" value={selectedContestSlug} onChange={(e) => handleContestChange(e.target.value)} className="bg-transparent text-xs font-medium text-[var(--ink)] focus:outline-none cursor-pointer max-w-[160px] sm:max-w-[220px] truncate">
              {contests.map((c) => <option key={c.id} value={c.slug} className="bg-[var(--bg-elevated)] text-[var(--ink)]">{c.title}</option>)}
            </select>
          </div>
          <Button variant="secondary" size="sm" loading={loadingAnalytics || loadingSubmissions} leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={handleRefresh}>
            <span className="hidden sm:inline">Refresh</span>
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <div>
          <Badge variant="accent" icon={<Sparkles className="w-3 h-3" />} className="mb-2 font-mono uppercase">Contest Evaluation & Proctoring</Badge>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--ink)]">Submission Analytics & Telemetry</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">Cohort-wide grade distributions, question accuracy metrics, and student-level proctoring logs.</p>
        </div>

        {errorNotice && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-4 py-3 text-xs text-[var(--hard)]">
            <div className="flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /><span>{errorNotice}</span></div>
            <Button variant="secondary" size="xs" onClick={handleRefresh}>Retry</Button>
          </div>
        )}

        {loadingAnalytics ? (
          <div className="py-24 flex flex-col items-center justify-center gap-3 text-xs text-[var(--muted)]">
            <Loader2 className="w-7 h-7 animate-spin text-[var(--accent)]" />
            <span>Computing cohort scores, proctoring violations, and question analytics...</span>
          </div>
        ) : !analytics ? (
          <EmptyState icon={<Info className="w-5 h-5" />} title="No Analytics Data Found" description="No submissions have been recorded for this contest yet." />
        ) : (
          <>
            <KpiStrip items={kpiItems} columns={6} />
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <ScoreHistogram buckets={analytics.scoreDistribution} completedCount={analytics.completedCount} />
              <ProctoringSummaryCard stats={analytics.proctoringStats} />
            </div>
            <QuestionBreakdownTabs activeTab={questionBreakdownTab} onTabChange={setQuestionBreakdownTab} mcqQuestions={analytics.mcqStats?.questions || []} codingProblems={analytics.codingStats?.problems || []} mcqPage={mcqStatsPage} onMcqPageChange={setMcqStatsPage} codingPage={codingStatsPage} onCodingPageChange={setCodingStatsPage} />
            <CandidateSubmissionsTable
              submissions={candidateSubmissions} totalCount={totalCandidateSubmissions} checkingCount={checkingCount} maxContestPoints={analytics.contest.totalPoints}
              page={candidatePage} totalPages={totalCandidatePages} pageSize={CANDIDATES_PER_PAGE} loading={loadingSubmissions} error={submissionsError}
              search={candidateSearch} statusFilter={statusFilter} integrityFilter={integrityFilter} sortBy={sortBy} resettingCandidateId={resettingCandidateId}
              formatDuration={formatDuration}
              onSearchChange={(val) => { setCandidateSearch(val); setCandidatePage(1); }}
              onStatusFilterChange={(val) => { setStatusFilter(val); setCandidatePage(1); }}
              onIntegrityFilterChange={(val) => { setIntegrityFilter(val); setCandidatePage(1); }}
              onSortByChange={(val) => { setSortBy(val); setCandidatePage(1); }}
              onResetFilters={() => { setCandidateSearch(""); setStatusFilter("ALL"); setIntegrityFilter("ALL"); setCandidatePage(1); }}
              onPageChange={setCandidatePage} onInspect={(sub) => void handleInspectStudent(sub)} onRequestReset={setResetConfirmCandidate}
            />
          </>
        )}

        <CandidateInspectionModal
          student={inspectingStudent} activeTab={studentModalTab} loadingDetail={loadingStudentDetail}
          resetting={Boolean(inspectingStudent && resettingCandidateId === (inspectingStudent.submissionId || inspectingStudent.id || inspectingStudent.studentId))}
          formatDuration={formatDuration} onTabChange={setStudentModalTab} onClose={() => setInspectingStudent(null)} onRequestReset={setResetConfirmCandidate}
        />

        <ConfirmDialog
          open={Boolean(resetConfirmCandidate)} onClose={() => setResetConfirmCandidate(null)} onConfirm={confirmResetCandidate}
          variant="danger" loading={Boolean(resettingCandidateId)} title="Reset Candidate Contest Data" confirmLabel="Reset Contest Data"
          description={resetConfirmCandidate ? `Permanently delete the scorecard, MCQ/coding responses, and proctoring logs for "${resetConfirmCandidate.studentName || resetConfirmCandidate.studentEmail || resetConfirmCandidate.studentId}"? They will be allowed to restart the contest from scratch.` : undefined}
        />
      </div>
    </AdminShell>
  );
};

export const ContestAnalyticsView: React.FC = () => (
  <AdminAuthGuard redirectPath="/admin/contests/analytics">
    {({ student, logout }) => <ContestAnalyticsContent student={student} onLogout={logout} />}
  </AdminAuthGuard>
);
