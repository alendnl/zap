"use client";

import React from "react";
import { AlertTriangle, Loader2, RotateCcw, ShieldCheck, UserCheck } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { FilterToolbar } from "@/features/admin/shared/FilterToolbar";
import type { CandidateSubmissionItem } from "@/types/contest";

export type CandidateStatusFilter = "ALL" | "SUBMITTED" | "IN_PROGRESS" | "SYSTEM_ERROR";
export type CandidateIntegrityFilter = "ALL" | "CLEAN" | "FLAGGED";
export type CandidateSortBy = "rank_asc" | "score_desc" | "score_asc" | "infractions_desc" | "time_asc";

export interface CandidateSubmissionsTableProps {
  submissions: CandidateSubmissionItem[];
  totalCount: number;
  /** Finished candidates of the whole contest whose code is still running. */
  checkingCount: number;
  maxContestPoints: number;
  page: number;
  totalPages: number;
  pageSize: number;
  loading: boolean;
  error: string | null;
  search: string;
  statusFilter: CandidateStatusFilter;
  integrityFilter: CandidateIntegrityFilter;
  sortBy: CandidateSortBy;
  resettingCandidateId: string | null;
  formatDuration: (seconds: number) => string;
  onSearchChange: (value: string) => void;
  onStatusFilterChange: (value: CandidateStatusFilter) => void;
  onIntegrityFilterChange: (value: CandidateIntegrityFilter) => void;
  onSortByChange: (value: CandidateSortBy) => void;
  onResetFilters: () => void;
  onPageChange: (page: number) => void;
  onInspect: (sub: CandidateSubmissionItem) => void;
  onRequestReset: (sub: CandidateSubmissionItem) => void;
}

function RankBadge({ rankValue }: { rankValue: number }) {
  if (rankValue === 1) {
    return <span className="w-6 h-6 rounded-full inline-flex items-center justify-center font-bold text-xs bg-[var(--med-bg)] text-[var(--med)] border border-[var(--med)]/40">{rankValue}</span>;
  }
  if (rankValue === 2) {
    return <span className="w-6 h-6 rounded-full inline-flex items-center justify-center font-bold text-xs bg-[var(--inset)] text-[var(--ink)] border border-[var(--border-strong)]">{rankValue}</span>;
  }
  if (rankValue === 3) {
    return <span className="w-6 h-6 rounded-full inline-flex items-center justify-center font-bold text-xs bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent-border)]">{rankValue}</span>;
  }
  return <span className="font-mono text-[var(--muted)] tabular-nums">#{rankValue}</span>;
}

export const CandidateSubmissionsTable: React.FC<CandidateSubmissionsTableProps> = ({
  submissions, totalCount, checkingCount, maxContestPoints, page, totalPages, pageSize, loading, error,
  search, statusFilter, integrityFilter, sortBy, resettingCandidateId, formatDuration,
  onSearchChange, onStatusFilterChange, onIntegrityFilterChange, onSortByChange,
  onResetFilters, onPageChange, onInspect, onRequestReset,
}) => {
  const hasActiveFilters = Boolean(search.trim()) || statusFilter !== "ALL" || integrityFilter !== "ALL";
  const selectClass = "h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-2.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer";

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
      <div className="flex items-center gap-2">
        <UserCheck className="w-4 h-4 text-[var(--accent)]" />
        <h3 className="font-semibold text-base text-[var(--ink)]">Candidate Submissions & Individual Analysis ({totalCount})</h3>
      </div>

      {checkingCount > 0 && (
        <p role="status" className="flex items-start gap-2 p-3 rounded-lg bg-[var(--info-bg)] border border-[var(--info)]/30 text-xs text-[var(--ink)]">
          <Loader2 className="w-3.5 h-3.5 shrink-0 mt-0.5 animate-spin text-[var(--info)]" aria-hidden />
          <span>Code of {checkingCount} {checkingCount === 1 ? "candidate" : "candidates"} is still being checked. Scores and ranks can still change. Refresh to see the latest.</span>
        </p>
      )}

      <FilterToolbar
        searchValue={search}
        onSearchChange={onSearchChange}
        searchPlaceholder="Search candidate name or email..."
        searchAriaLabel="Search candidate submissions"
        hasActiveFilters={hasActiveFilters}
        onReset={onResetFilters}
        className="bg-[var(--bg-elevated)]"
      >
        <select aria-label="Filter by submission status" value={statusFilter} onChange={(e) => onStatusFilterChange(e.target.value as CandidateStatusFilter)} className={selectClass}>
          <option value="ALL">All Statuses</option>
          <option value="SUBMITTED">Submitted Only</option>
          <option value="IN_PROGRESS">In Progress Only</option>
          <option value="SYSTEM_ERROR">With System Error</option>
        </select>
        <select aria-label="Filter by integrity status" value={integrityFilter} onChange={(e) => onIntegrityFilterChange(e.target.value as CandidateIntegrityFilter)} className={selectClass}>
          <option value="ALL">All Integrity</option>
          <option value="CLEAN">Clean Sessions (0 Violations)</option>
          <option value="FLAGGED">Flagged (&gt; 0 Violations)</option>
        </select>
        <select aria-label="Sort candidates" value={sortBy} onChange={(e) => onSortByChange(e.target.value as CandidateSortBy)} className={selectClass}>
          <option value="rank_asc">Sort by Rank / Highest Score</option>
          <option value="score_asc">Sort by Score (Lowest)</option>
          <option value="infractions_desc">Sort by Most Infractions</option>
          <option value="time_asc">Sort by Fastest Time</option>
        </select>
      </FilterToolbar>

      <div className="overflow-x-auto">
        {submissions.length === 0 ? (
          loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-[var(--muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
              <span>Loading candidate submissions...</span>
            </div>
          ) : error ? (
            <div className="py-10 text-center text-xs font-medium text-[var(--hard)]">{error}</div>
          ) : (
            <EmptyState
              compact
              title="No candidates matching current filter criteria"
              description="Try clearing search or changing status/integrity filters."
              action={hasActiveFilters ? <Button variant="secondary" size="sm" onClick={onResetFilters}>Reset Filters</Button> : undefined}
            />
          )
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border)] text-[var(--muted)] font-mono uppercase text-[11px]">
                <th className="py-3 px-3 font-semibold text-center w-14">Rank</th>
                <th className="py-3 px-3 font-semibold">Candidate</th>
                <th className="py-3 px-3 font-semibold text-center">Status</th>
                <th className="py-3 px-3 font-semibold text-center">Total Score</th>
                <th className="py-3 px-3 font-semibold text-center">MCQ Pts</th>
                <th className="py-3 px-3 font-semibold text-center">Coding Pts</th>
                <th className="py-3 px-3 font-semibold text-center">Time Spent</th>
                <th className="py-3 px-3 font-semibold text-center">Integrity</th>
                <th className="py-3 px-3 font-semibold text-right">Action</th>
              </tr>
            </thead>
            <tbody className={`divide-y divide-[var(--border)] ${loading ? "opacity-50 pointer-events-none transition-opacity" : ""}`}>
              {submissions.map((sub, idx) => {
                const displayRank = sub.rank ?? (page - 1) * pageSize + idx + 1;
                const proc = sub.proctoring || { tabSwitchCount: 0, copyPasteAttempts: 0, fullscreenExitCount: 0 };
                const infractions = proc.tabSwitchCount + proc.copyPasteAttempts + proc.fullscreenExitCount;
                const identifier = sub.submissionId || sub.id || sub.studentId;

                return (
                  <tr key={identifier || idx} className="hover:bg-[var(--surface-hover)] transition-colors">
                    <td className="py-3 px-3 text-center"><RankBadge rankValue={displayRank} /></td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-[var(--ink)]">{sub.studentName || "Anonymous Candidate"}</div>
                      <div className="text-[11px] font-mono text-[var(--muted)]">{sub.studentEmail || sub.studentId}</div>
                    </td>
                    <td className="py-3 px-3 text-center">
                      {sub.status === "SUBMITTED" ? (
                        <Badge variant="easy" className="font-mono uppercase text-[10px]">Submitted</Badge>
                      ) : (
                        <Badge variant="warning" dot className="font-mono uppercase text-[10px]">In Progress</Badge>
                      )}
                      {sub.checking && (
                        <Badge variant="info" className="font-mono uppercase text-[10px] ml-1" title="Code is still running. The score can still rise.">Checking</Badge>
                      )}
                      {Boolean(sub.systemErrors?.length) && (
                        <Badge variant="danger" className="font-mono uppercase text-[10px] ml-1" title="A system error on our side stopped a submission, which may have cost marks. Inspect shows the question.">System Error</Badge>
                      )}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <div className="inline-flex items-baseline gap-1 tabular-nums">
                        <span className="font-mono font-bold text-sm text-[var(--ink)]">{sub.totalScore}</span>
                        <span className="text-[10px] font-mono text-[var(--muted)]">/ {sub.maxTotalScore || maxContestPoints}</span>
                        <span className="text-[10px] font-semibold text-[var(--easy)] ml-0.5">({sub.percentage}%)</span>
                      </div>
                    </td>
                    <td className="py-3 px-3 text-center font-mono tabular-nums">
                      <span className="font-semibold text-[var(--info)]">{sub.mcqScore}</span>
                      <span className="text-[10px] text-[var(--muted)]"> ({sub.mcqCorrectCount} corr)</span>
                    </td>
                    <td className="py-3 px-3 text-center font-mono tabular-nums">
                      <span className="font-semibold text-[var(--easy)]">{sub.codingScore}</span>
                      <span className="text-[10px] text-[var(--muted)]"> ({sub.codingProblemsAttempted} att)</span>
                    </td>
                    <td className="py-3 px-3 text-center font-mono text-[var(--muted)] tabular-nums">{formatDuration(sub.timeSpentSeconds || 0)}</td>
                    <td className="py-3 px-3 text-center">
                      {infractions === 0 ? (
                        <Badge variant="easy" icon={<ShieldCheck className="w-3 h-3" />}>Clean (0)</Badge>
                      ) : (
                        <Badge variant={infractions >= 3 ? "danger" : "warning"} icon={<AlertTriangle className="w-3 h-3" />} title={`${proc.tabSwitchCount} tab switches, ${proc.copyPasteAttempts} copy attempts, ${proc.fullscreenExitCount} exits`}>
                          {infractions} Flagged
                        </Badge>
                      )}
                    </td>
                    <td className="py-3 px-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <Button variant="outline" size="xs" onClick={() => onInspect(sub)}>Inspect</Button>
                        <Button variant="danger" size="xs" loading={resettingCandidateId === identifier} leftIcon={<RotateCcw className="w-3 h-3" />} onClick={() => onRequestReset(sub)} title="Reset and delete candidate contest data">
                          Reset Data
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        <PaginationBar page={page} totalPages={totalPages} totalItems={totalCount} pageSize={pageSize} itemLabel="candidates" disabled={loading} onPageChange={onPageChange} />
      </div>
    </div>
  );
};
