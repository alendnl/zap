"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertCircle, BookOpen, Code2, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import type { QuestionSummary } from "@/types/question";
import {
  ProblemFilterBar,
  type DifficultyFilter,
  type ProblemStatusFilter,
} from "./ProblemFilterBar";
import { ProblemProgressRail } from "./ProblemProgressRail";
import { getProblemStatus, ProblemTable } from "./ProblemTable";

export interface ProblemCatalogProps {
  topic: "dsa" | "basic";
  questions: QuestionSummary[];
  loading: boolean;
  error: string | null;
  solvedIds: string[];
  attemptedIds: string[];
  onRetry: () => void;
  onSelectProblem: (q: QuestionSummary) => void;
  loadingProblemId?: string | null;
}

const QUESTIONS_PER_PAGE = 10;

export const ProblemCatalog: React.FC<ProblemCatalogProps> = ({
  topic,
  questions,
  loading,
  error,
  solvedIds,
  attemptedIds,
  onRetry,
  onSelectProblem,
  loadingProblemId,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState<ProblemStatusFilter>("ALL");
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [page, setPage] = useState(1);

  const solvedSet = useMemo(() => new Set(solvedIds), [solvedIds]);
  const attemptedSet = useMemo(() => new Set(attemptedIds), [attemptedIds]);

  useEffect(() => {
    setSearchQuery("");
    setDifficultyFilter("ALL");
    setStatusFilter("ALL");
    setSelectedTag(null);
    setPage(1);
  }, [topic]);

  useEffect(() => {
    setPage(1);
  }, [searchQuery, difficultyFilter, statusFilter, selectedTag]);

  const { allTags, difficultyCounts, statusCounts } = useMemo(() => {
    const tagSet = new Set<string>();
    const diffCounts: Record<DifficultyFilter, number> = { ALL: questions.length, EASY: 0, MEDIUM: 0, HARD: 0 };
    const statCounts: Record<ProblemStatusFilter, number> = { ALL: questions.length, SOLVED: 0, ATTEMPTED: 0, UNSOLVED: 0 };

    for (const q of questions) {
      for (const tag of q.tags ?? []) {
        if (tag && tag !== "basic-programming") tagSet.add(tag);
      }
      if (q.difficulty in diffCounts) diffCounts[q.difficulty] += 1;
      statCounts[getProblemStatus(q, solvedSet, attemptedSet)] += 1;
    }

    return { allTags: Array.from(tagSet), difficultyCounts: diffCounts, statusCounts: statCounts };
  }, [questions, solvedSet, attemptedSet]);

  const filteredQuestions = useMemo(() => {
    const term = searchQuery.trim().toLowerCase();
    return questions.filter((q) => {
      const matchesSearch =
        term === "" ||
        q.title.toLowerCase().includes(term) ||
        q.slug.toLowerCase().includes(term) ||
        (q.tags ?? []).some((t) => t.toLowerCase().includes(term));
      const matchesDifficulty = difficultyFilter === "ALL" || q.difficulty === difficultyFilter;
      const matchesStatus = statusFilter === "ALL" || getProblemStatus(q, solvedSet, attemptedSet) === statusFilter;
      const matchesTag = selectedTag === null || (q.tags ?? []).includes(selectedTag);
      return matchesSearch && matchesDifficulty && matchesStatus && matchesTag;
    });
  }, [questions, searchQuery, difficultyFilter, statusFilter, selectedTag, solvedSet, attemptedSet]);

  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / QUESTIONS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const paginatedQuestions = useMemo(
    () => filteredQuestions.slice((safePage - 1) * QUESTIONS_PER_PAGE, safePage * QUESTIONS_PER_PAGE),
    [filteredQuestions, safePage]
  );

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    difficultyFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    selectedTag !== null;

  const resetFilters = () => {
    setSearchQuery("");
    setDifficultyFilter("ALL");
    setStatusFilter("ALL");
    setSelectedTag(null);
  };

  const isDsa = topic === "dsa";

  return (
    <main className="mx-auto w-full max-w-[1280px] px-4 sm:px-6 py-7 space-y-6">
      <header className="border-b border-[var(--border)] pb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-[var(--accent)]">
            {isDsa ? <Code2 className="w-3.5 h-3.5" /> : <BookOpen className="w-3.5 h-3.5" />}
            <span>{isDsa ? "Algorithms & Data Structures" : "Foundational Screening Track"}</span>
          </div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--ink)]">
            {isDsa ? "Technical Problem Explorer" : "Basic Programming Concepts"}
          </h1>
          <p className="max-w-2xl text-xs sm:text-sm text-[var(--muted)] leading-relaxed">
            {isDsa
              ? "Curated algorithm and data structure challenges executed in isolated multi-language sandboxes."
              : "Foundational problems covering recursion, arithmetic logic, number properties, strings, and elementary arrays."}
          </p>
        </div>

        <span className="self-start sm:self-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-mono text-xs text-[var(--muted)] tabular-nums shrink-0">
          <strong className="text-[var(--ink)]">{statusCounts.SOLVED}</strong> / {questions.length} solved
        </span>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_290px] items-start gap-6 lg:gap-7">
        <section aria-label="Problem list" className="min-w-0 space-y-4">
          <ProblemFilterBar
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            difficultyFilter={difficultyFilter}
            onDifficultyChange={setDifficultyFilter}
            difficultyCounts={difficultyCounts}
            statusFilter={statusFilter}
            onStatusChange={setStatusFilter}
            statusCounts={statusCounts}
            tags={allTags}
            selectedTag={selectedTag}
            onTagChange={setSelectedTag}
            hasActiveFilters={hasActiveFilters}
            onResetFilters={resetFilters}
          />

          {error && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-4 py-3 text-xs text-[var(--hard)]">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="truncate">{error}</span>
              </div>
              <Button variant="secondary" size="xs" leftIcon={<RefreshCw className="w-3 h-3" />} onClick={onRetry}>
                Retry
              </Button>
            </div>
          )}

          {loading ? (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-14 text-center">
              <Loader2 className="w-6 h-6 animate-spin mx-auto text-[var(--accent)]" />
              <p className="mt-2.5 text-xs font-medium text-[var(--muted)]">Loading problems catalog…</p>
            </div>
          ) : filteredQuestions.length === 0 ? (
            <EmptyState
              icon={<Code2 className="w-5 h-5" />}
              title={hasActiveFilters ? "No problems match the active filters" : "No published problems yet"}
              description={
                hasActiveFilters
                  ? "Try clearing your search query or adjusting difficulty, status, or topic filters."
                  : "Published problems for this track will appear here once available."
              }
              action={
                hasActiveFilters ? (
                  <Button variant="secondary" size="sm" onClick={resetFilters}>Clear filters</Button>
                ) : (
                  <Button variant="secondary" size="sm" leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={onRetry}>
                    Refresh
                  </Button>
                )
              }
            />
          ) : (
            <>
              <ProblemTable
                questions={paginatedQuestions}
                solvedSet={solvedSet}
                attemptedSet={attemptedSet}
                onSelectProblem={onSelectProblem}
                loadingProblemId={loadingProblemId}
              />
              <PaginationBar
                page={safePage}
                totalPages={totalPages}
                onPageChange={setPage}
                totalItems={filteredQuestions.length}
                pageSize={QUESTIONS_PER_PAGE}
                itemLabel="problems"
              />
            </>
          )}
        </section>

        <ProblemProgressRail
          questions={questions}
          solvedSet={solvedSet}
          attemptedSet={attemptedSet}
          attemptedIds={attemptedIds}
          onSelectProblem={onSelectProblem}
          loadingProblemId={loadingProblemId}
        />
      </div>
    </main>
  );
};
