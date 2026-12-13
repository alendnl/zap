"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  Clock,
  Code2,
  Copy,
  ExternalLink,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Trophy,
} from "lucide-react";
import type { ContestStatus, ContestSummary } from "@/types/contest";
import { FilterToolbar } from "@/features/admin/shared/FilterToolbar";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { useToast } from "@/components/ui/ToastProvider";
import { getQuestionStatusStyle } from "@/config/statusStyles";
import { cn } from "@/lib/cn";

const CONTESTS_PER_PAGE = 10;

export interface ContestDirectoryProps {
  contests: ContestSummary[];
  loading: boolean;
  statusFilter: string;
  onStatusFilterChange: (nextStatus: string) => void;
  updatingStatusId: string | null;
  loadingEditId: string | null;
  onRefresh: () => void;
  onCreate: () => void;
  onEdit: (id: string) => void;
  onStatusChange: (id: string, title: string, nextStatus: ContestStatus) => void;
  onDelete: (contest: ContestSummary) => void;
}

function formatCompactDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(d);
}

function formatScheduleWindow(start?: string, end?: string): string {
  const s = formatCompactDate(start);
  const e = formatCompactDate(end);
  if (s && e) return `${s} → ${e}`;
  if (s) return `Starts ${s}`;
  if (e) return `Ends ${e}`;
  return "Always open";
}

export const ContestDirectory: React.FC<ContestDirectoryProps> = ({
  contests,
  loading,
  statusFilter,
  onStatusFilterChange,
  updatingStatusId,
  loadingEditId,
  onRefresh,
  onCreate,
  onEdit,
  onStatusChange,
  onDelete,
}) => {
  const toast = useToast();
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);

  const filteredContests = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return contests;
    return contests.filter(
      (c) => c.title.toLowerCase().includes(query) || c.slug.toLowerCase().includes(query) || c.description?.toLowerCase().includes(query)
    );
  }, [contests, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredContests.length / CONTESTS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedContests = filteredContests.slice((safePage - 1) * CONTESTS_PER_PAGE, safePage * CONTESTS_PER_PAGE);

  const copyCandidateLink = async (slug: string) => {
    const directUrl = `${window.location.origin}/contest/${slug}`;
    try {
      await navigator.clipboard.writeText(directUrl);
      toast.success("Candidate link copied", directUrl);
    } catch {
      toast.error("Copy failed", "Please allow clipboard permissions.");
    }
  };

  return (
    <div className="space-y-4">
      <FilterToolbar
        searchValue={searchQuery}
        onSearchChange={(val) => {
          setSearchQuery(val);
          setCurrentPage(1);
        }}
        searchPlaceholder="Search contests by title or slug..."
        searchAriaLabel="Search contests"
        hasActiveFilters={statusFilter !== "ALL" || searchQuery.trim().length > 0}
        onReset={() => {
          onStatusFilterChange("ALL");
          setSearchQuery("");
          setCurrentPage(1);
        }}
        rightSlot={
          <Button variant="ghost" size="sm" onClick={onRefresh} disabled={loading} leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />}>
            Refresh
          </Button>
        }
      >
        <div role="group" aria-label="Filter contests by status" className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1">
          {(["ALL", "PUBLISHED", "COMPLETED", "DRAFT", "ARCHIVED"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                onStatusFilterChange(st);
                setCurrentPage(1);
              }}
              aria-pressed={statusFilter === st}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                statusFilter === st ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)]" : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
              )}
            >
              {st === "ALL" ? "All" : st.charAt(0) + st.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
      </FilterToolbar>

      {loading ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-16 text-center text-xs text-[var(--muted)]">
          Loading contests from database...
        </div>
      ) : filteredContests.length === 0 ? (
        <EmptyState
          icon={<Trophy className="w-5 h-5" />}
          title="No Contests Found"
          description={statusFilter !== "ALL" || searchQuery ? "Try resetting your filters or search keyword." : "Seed Grand Challenge #1 or create a new assessment."}
          action={<Button variant="primary" size="sm" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={onCreate}>Create Contest</Button>}
        />
      ) : (
        <div className="space-y-4">
          <div className="space-y-3">
            {paginatedContests.map((c) => {
              const statusMeta = getQuestionStatusStyle(c.status);
              return (
                <article
                  key={c.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 hover:border-[var(--border-strong)] transition-colors flex flex-col xl:flex-row xl:items-center justify-between gap-4"
                >
                  <div className="space-y-2 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium leading-none ${statusMeta.className}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClassName}`} />
                        {statusMeta.label}
                      </span>
                      {c.hasMcq && c.mcqMode && <Badge variant="info" size="sm" className="font-mono">MCQ: {c.mcqMode}</Badge>}
                      {c.hasCoding && c.codingMode && <Badge variant="accent" size="sm" className="font-mono">Coding: {c.codingMode}</Badge>}
                      {c.targetCollege && (
                        <Badge variant="medium" size="sm" className="inline-flex items-center gap-1">
                          <Building2 className="w-3 h-3" />
                          <span>{c.targetCollege}</span>
                        </Badge>
                      )}
                      {c.targetEmails && c.targetEmails.length > 0 && (
                        <Badge variant="info" size="sm" className="inline-flex items-center gap-1">
                          <Mail className="w-3 h-3" />
                          <span>
                            {c.targetEmails.length}{" "}
                            {c.targetEmails.length === 1 ? "invited user" : "invited users"}
                          </span>
                        </Badge>
                      )}
                      <Link
                        href={`/contest/${c.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--accent)] hover:underline px-1.5 py-0.5 rounded bg-[var(--accent-soft)] border border-[var(--accent-border)]"
                      >
                        <span>/contest/{c.slug}</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </Link>
                    </div>
                    <div>
                      <h3 className="text-base font-semibold text-[var(--ink)]">{c.title}</h3>
                      <p className="mt-0.5 text-xs text-[var(--muted)] line-clamp-2 leading-relaxed">{c.description}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums"><Clock className="w-3.5 h-3.5" />{c.durationMinutes} mins</span>
                      <span className="text-[var(--subtle)]">·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums"><BookOpen className="w-3.5 h-3.5 text-[var(--info)]" />{c.mcqQuestionsCount} MCQs</span>
                      <span className="text-[var(--subtle)]">·</span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums"><Code2 className="w-3.5 h-3.5 text-[var(--easy)]" />{c.codingQuestionsCount} Coding</span>
                      <span className="text-[var(--subtle)]">·</span>
                      <span className="font-mono font-semibold text-[var(--ink)] tabular-nums">{c.totalPoints} Pts</span>
                      <span className="text-[var(--subtle)]">·</span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)]">
                        <Calendar className="w-3.5 h-3.5 text-[var(--subtle)]" />
                        <span>{formatScheduleWindow(c.startTime, c.endTime)}</span>
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0 pt-3 xl:pt-0 border-t xl:border-t-0 border-[var(--border)]">
                    <select
                      aria-label={`Change state for ${c.title}`}
                      value={c.status}
                      disabled={updatingStatusId === c.id}
                      onChange={(e) => onStatusChange(c.id, c.title, e.target.value as ContestStatus)}
                      className="h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer disabled:opacity-50"
                    >
                      {(["PUBLISHED", "COMPLETED", "DRAFT", "ARCHIVED"] as const).map((st) => (
                        <option key={st} value={st} className="bg-[var(--surface)] text-[var(--ink)]">
                          {st.charAt(0) + st.slice(1).toLowerCase()}
                        </option>
                      ))}
                    </select>
                    <Button variant="outline" size="sm" loading={loadingEditId === c.id} leftIcon={<Pencil className="w-3.5 h-3.5" />} onClick={() => onEdit(c.id)}>
                      Edit
                    </Button>
                    <Link href={`/admin/contests/analytics?contest=${encodeURIComponent(c.slug)}`}>
                      <Button variant="secondary" size="sm" leftIcon={<BarChart3 className="w-3.5 h-3.5" />}>Analytics</Button>
                    </Link>
                    <Button variant="secondary" size="sm" leftIcon={<Copy className="w-3.5 h-3.5" />} onClick={() => void copyCandidateLink(c.slug)}>
                      Copy Link
                    </Button>
                    <Button variant="danger" size="sm" aria-label={`Delete contest ${c.title}`} onClick={() => onDelete(c)}>
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
          <PaginationBar page={safePage} totalPages={totalPages} onPageChange={setCurrentPage} totalItems={filteredContests.length} pageSize={CONTESTS_PER_PAGE} itemLabel="contests" />
        </div>
      )}
    </div>
  );
};
