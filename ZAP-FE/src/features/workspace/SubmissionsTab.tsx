"use client";

import React, { useMemo, useState } from "react";
import { CheckCircle2, History, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { getLanguageConfig } from "@/config/languages";
import { getVerdictStyle } from "@/config/statusStyles";
import { cn } from "@/lib/cn";
import type { SubmissionSummary } from "@/types/compiler";

export interface SubmissionsTabProps {
  submissions: SubmissionSummary[];
  loading: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  loadingDetailsSubId: string | null;
  onRefresh: () => void;
  onLoadMore?: () => void;
  onViewDetails: (subId: string) => void;
  onRestore: (sub: SubmissionSummary) => void;
}

const SUBMISSIONS_PER_PAGE = 10;

export const SubmissionsTab: React.FC<SubmissionsTabProps> = ({
  submissions,
  loading,
  loadingMore = false,
  hasMore = false,
  loadingDetailsSubId,
  onRefresh,
  onLoadMore,
  onViewDetails,
  onRestore,
}) => {
  const [page, setPage] = useState(1);

  const sortedSubmissions = useMemo(() => {
    return [...submissions].sort((a, b) => {
      const timeA = a.submittedAt || a.createdAt ? new Date(a.submittedAt || a.createdAt).getTime() : 0;
      const timeB = b.submittedAt || b.createdAt ? new Date(b.submittedAt || b.createdAt).getTime() : 0;
      return timeB - timeA;
    });
  }, [submissions]);

  const totalPages = Math.max(1, Math.ceil(sortedSubmissions.length / SUBMISSIONS_PER_PAGE));
  const validPage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (validPage - 1) * SUBMISSIONS_PER_PAGE;
  const pageItems = sortedSubmissions.slice(startIndex, startIndex + SUBMISSIONS_PER_PAGE);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold text-[var(--ink)] tabular-nums">
          Past submissions ({sortedSubmissions.length})
        </span>
        <Button
          variant="ghost"
          size="xs"
          loading={loading}
          onClick={onRefresh}
          leftIcon={<RefreshCw className="w-3 h-3" />}
        >
          Refresh
        </Button>
      </div>

      {loading && sortedSubmissions.length === 0 ? (
        <div className="py-8 text-center text-[var(--muted)] text-xs">
          Loading submission history...
        </div>
      ) : sortedSubmissions.length === 0 ? (
        <EmptyState
          compact
          icon={<History className="w-4 h-4" />}
          title="No submissions yet"
          description="Submit your code to track evaluation results and save your progress."
        />
      ) : (
        <div className="space-y-2.5">
          <div className="border border-[var(--border)] rounded-xl overflow-hidden bg-[var(--surface)]">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[520px]">
                <thead className="bg-[var(--inset)] border-b border-[var(--border)] text-[11px] font-semibold text-[var(--muted)]">
                  <tr>
                    <th className="px-3.5 py-2.5">Status</th>
                    <th className="px-3.5 py-2.5">Language</th>
                    <th className="px-3.5 py-2.5">Runtime</th>
                    <th className="px-3.5 py-2.5">Tests</th>
                    <th className="px-3.5 py-2.5">Submitted</th>
                    <th className="px-3.5 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-muted)]">
                  {pageItems.map((sub) => {
                    const style = getVerdictStyle(sub.verdict || sub.status);
                    const displayTime = sub.submittedAt || sub.createdAt;
                    const dateStr = displayTime
                      ? new Date(displayTime).toLocaleString(undefined, {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })
                      : "-";
                    const langMeta = getLanguageConfig(sub.language);

                    return (
                      <tr
                        key={sub.id}
                        className="hover:bg-[var(--surface-hover)] transition-colors"
                      >
                        <td className="px-3.5 py-2.5">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold",
                              style.className
                            )}
                          >
                            {sub.verdict === "ACCEPTED" && (
                              <CheckCircle2 className="w-3 h-3 shrink-0" />
                            )}
                            {style.label}
                          </span>
                        </td>
                        <td className="px-3.5 py-2.5 font-mono text-[var(--ink)]">
                          {langMeta.shortLabel}
                        </td>
                        <td className="px-3.5 py-2.5 text-[var(--muted)] font-mono tabular-nums">
                          {sub.executionTimeMs != null ? `${sub.executionTimeMs} ms` : "-"}
                        </td>
                        <td className="px-3.5 py-2.5 text-[var(--muted)] font-mono tabular-nums">
                          {sub.tests ? `${sub.tests.passed} / ${sub.tests.total}` : "-"}
                        </td>
                        <td className="px-3.5 py-2.5 text-[var(--muted)] text-[11px]">
                          <div>{dateStr}</div>
                          {sub.timeSpentSeconds != null && (
                            <div className="text-[10px] text-[var(--subtle)] tabular-nums">
                              {Math.floor(sub.timeSpentSeconds / 60) > 0
                                ? `${Math.floor(sub.timeSpentSeconds / 60)}m ${sub.timeSpentSeconds % 60}s`
                                : `${sub.timeSpentSeconds}s`}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-2.5 text-right space-x-1.5 whitespace-nowrap">
                          <Button
                            variant="secondary"
                            size="xs"
                            loading={loadingDetailsSubId === sub.id}
                            onClick={() => onViewDetails(sub.id)}
                          >
                            Details
                          </Button>
                          <Button
                            variant="outline"
                            size="xs"
                            disabled={loadingDetailsSubId === sub.id}
                            onClick={() => onRestore(sub)}
                          >
                            Restore
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <PaginationBar
            page={validPage}
            totalPages={totalPages}
            totalItems={sortedSubmissions.length}
            pageSize={SUBMISSIONS_PER_PAGE}
            itemLabel="submissions"
            onPageChange={setPage}
          />

          {hasMore && onLoadMore && (
            <div className="flex justify-center pt-1">
              <Button
                variant="secondary"
                size="xs"
                loading={loadingMore}
                onClick={onLoadMore}
              >
                Load more
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
