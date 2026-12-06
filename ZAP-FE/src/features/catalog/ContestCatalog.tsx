"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  BookOpen,
  Calendar,
  Clock,
  Code2,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trophy,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { cn } from "@/lib/cn";
import type { ContestSummary } from "@/types/contest";
import {
  ContestOverviewModal,
  formatScheduleWindow,
  getContestTimingState,
  TIMING_BADGE_MAP,
  type ContestTimingState,
} from "./ContestOverviewModal";

export interface ContestCatalogProps {
  contests: ContestSummary[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onEnterContest: (contest: ContestSummary) => Promise<void> | void;
  enteringContestId?: string | null;
}

type TimingFilter = "ALL" | ContestTimingState;
const CONTESTS_PER_PAGE = 10;
const TIMING_FILTERS: Array<{ id: TimingFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "LIVE", label: "Live" },
  { id: "UPCOMING", label: "Upcoming" },
  { id: "ENDED", label: "Ended" },
];

const ContestCard: React.FC<{
  contest: ContestSummary;
  isEntering: boolean;
  onSelect: (contest: ContestSummary) => void;
}> = ({ contest, isEntering, onSelect }) => {
  const timingMeta = TIMING_BADGE_MAP[getContestTimingState(contest)];
  const chip = "inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2 py-0.5 font-mono text-[11px] text-[var(--muted)] tabular-nums";
  const pill = "inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-muted)] bg-[var(--inset)] px-2.5 py-1 text-[var(--ink)]";

  return (
    <article className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6 transition-colors hover:border-[var(--border-strong)] flex flex-col lg:flex-row lg:items-center justify-between gap-5">
      <div className="min-w-0 flex-1 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={timingMeta.variant} dot={timingMeta.dot}>{timingMeta.label}</Badge>
          <span className={chip}><Clock className="w-3 h-3 text-[var(--subtle)]" /><span>{contest.durationMinutes} min</span></span>
          <span className={chip}><Trophy className="w-3 h-3 text-[var(--subtle)]" /><span>{contest.totalPoints} pts</span></span>
          {(contest.startTime || contest.endTime) && (
            <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[var(--subtle)]">
              <Calendar className="w-3 h-3" />
              <span>{formatScheduleWindow(contest.startTime, contest.endTime)}</span>
            </span>
          )}
        </div>
        <div>
          <h2 className="text-lg font-semibold tracking-tight text-[var(--ink)]">{contest.title}</h2>
          {contest.description && <p className="mt-1 text-xs sm:text-sm text-[var(--muted)] leading-relaxed line-clamp-2">{contest.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs">
          {contest.hasMcq && (
            <span className={pill}>
              <BookOpen className="w-3.5 h-3.5 text-[var(--info)]" />
              <span className="font-mono tabular-nums">{contest.mcqQuestionsCount}</span>
              <span className="text-[var(--muted)]">MCQ{contest.mcqQuestionsCount === 1 ? "" : "s"}</span>
            </span>
          )}
          {contest.hasCoding && (
            <span className={pill}>
              <Code2 className="w-3.5 h-3.5 text-[var(--accent)]" />
              <span className="font-mono tabular-nums">{contest.codingQuestionsCount}</span>
              <span className="text-[var(--muted)]">Coding Challenge{contest.codingQuestionsCount === 1 ? "" : "s"}</span>
            </span>
          )}
        </div>
      </div>
      <div className="flex items-center justify-end shrink-0">
        <Button variant="primary" size="md" loading={isEntering} leftIcon={!isEntering ? <Play className="w-3.5 h-3.5 fill-current" /> : undefined} onClick={() => onSelect(contest)}>
          View Details &amp; Enter
        </Button>
      </div>
    </article>
  );
};

export const ContestCatalog: React.FC<ContestCatalogProps> = ({
  contests,
  loading,
  error,
  onRefresh,
  onEnterContest,
  enteringContestId,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [timingFilter, setTimingFilter] = useState<TimingFilter>("ALL");
  const [page, setPage] = useState(1);
  const [selectedContest, setSelectedContest] = useState<ContestSummary | null>(null);

  useEffect(() => { setPage(1); }, [searchQuery, timingFilter]);

  const timingCounts = useMemo(() => {
    const counts: Record<TimingFilter, number> = { ALL: contests.length, LIVE: 0, UPCOMING: 0, ENDED: 0 };
    for (const c of contests) counts[getContestTimingState(c)] += 1;
    return counts;
  }, [contests]);

  const filteredContests = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    return contests.filter((c) => {
      const matchesSearch =
        term === "" ||
        c.title.toLowerCase().includes(term) ||
        c.slug.toLowerCase().includes(term) ||
        (c.description ?? "").toLowerCase().includes(term);
      return matchesSearch && (timingFilter === "ALL" || getContestTimingState(c) === timingFilter);
    });
  }, [contests, searchQuery, timingFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredContests.length / CONTESTS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const paginatedContests = useMemo(
    () => filteredContests.slice((safePage - 1) * CONTESTS_PER_PAGE, safePage * CONTESTS_PER_PAGE),
    [filteredContests, safePage]
  );
  const hasFilters = Boolean(searchQuery.trim()) || timingFilter !== "ALL";

  return (
    <main className="mx-auto w-full max-w-[1280px] px-4 sm:px-6 py-7 space-y-6">
      <header className="border-b border-[var(--border)] pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
            <Trophy className="w-3.5 h-3.5" />
            <span>Timed Assessment Arena</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--ink)]">Contests &amp; Technical Assessments</h1>
          <p className="max-w-2xl text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
            Timed evaluations combining conceptual multiple-choice questions and multi-language coding challenges with automated scoring.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-mono text-xs text-[var(--muted)] tabular-nums">
            <strong className="text-[var(--ink)]">{timingCounts.LIVE}</strong> live · <strong className="text-[var(--ink)]">{contests.length}</strong> total
          </span>
          <Button variant="secondary" size="sm" leftIcon={<RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />} onClick={onRefresh} disabled={loading}>
            Refresh
          </Button>
        </div>
      </header>

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
        <div className="relative flex-1 min-w-0">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search contests by title, slug, or description…"
            aria-label="Search contests"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] pl-9 pr-9 text-sm sm:text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] transition-colors focus:outline-none focus:border-[var(--accent)]"
          />
          {searchQuery && (
            <button type="button" onClick={() => setSearchQuery("")} aria-label="Clear contest search" className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--subtle)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div role="group" aria-label="Filter contests by status" className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1">
          {TIMING_FILTERS.map((opt) => {
            const active = timingFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimingFilter(opt.id)}
                aria-pressed={active}
                className={cn("inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer", active ? "bg-[var(--surface)] text-[var(--ink)] font-semibold border border-[var(--border)] shadow-sm" : "text-[var(--muted)] hover:text-[var(--ink)] border border-transparent")}
              >
                <span>{opt.label}</span>
                <span className="font-mono text-[10px] tabular-nums text-[var(--subtle)]">{timingCounts[opt.id]}</span>
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-4 py-3 text-xs text-[var(--hard)]">
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{error}</span>
          </div>
          <Button variant="secondary" size="xs" leftIcon={<RefreshCw className="w-3 h-3" />} onClick={onRefresh}>Retry</Button>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-16 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-[var(--accent)]" />
          <p className="mt-2.5 text-xs font-medium text-[var(--muted)]">Loading contests…</p>
        </div>
      ) : filteredContests.length === 0 ? (
        <EmptyState
          icon={<Trophy className="w-5 h-5" />}
          title={hasFilters ? "No contests match your filter" : "No published contests available"}
          description={hasFilters ? "Try clearing your search or selecting another status filter." : "Published contests and assessments will appear here once scheduled."}
          action={
            hasFilters ? (
              <Button variant="secondary" size="sm" onClick={() => { setSearchQuery(""); setTimingFilter("ALL"); }}>Reset filters</Button>
            ) : (
              <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={onRefresh}>Refresh</Button>
            )
          }
        />
      ) : (
        <>
          <div className="space-y-4">
            {paginatedContests.map((contest) => (
              <ContestCard
                key={contest.id}
                contest={contest}
                isEntering={enteringContestId === contest.id || enteringContestId === contest.slug}
                onSelect={setSelectedContest}
              />
            ))}
          </div>
          <PaginationBar page={safePage} totalPages={totalPages} onPageChange={setPage} totalItems={filteredContests.length} pageSize={CONTESTS_PER_PAGE} itemLabel="contests" />
        </>
      )}

      <ContestOverviewModal
        contest={selectedContest}
        onClose={() => setSelectedContest(null)}
        onEnterContest={async (c) => { await onEnterContest(c); setSelectedContest(null); }}
        entering={Boolean(selectedContest) && (enteringContestId === selectedContest?.id || enteringContestId === selectedContest?.slug)}
      />
    </main>
  );
};
