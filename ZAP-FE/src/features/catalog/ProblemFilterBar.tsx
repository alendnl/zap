"use client";

import React from "react";
import { RotateCcw, Search, X } from "lucide-react";
import { cn } from "@/lib/cn";

export type DifficultyFilter = "ALL" | "EASY" | "MEDIUM" | "HARD";
export type ProblemStatusFilter = "ALL" | "SOLVED" | "ATTEMPTED" | "UNSOLVED";

export interface ProblemFilterBarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  difficultyFilter: DifficultyFilter;
  onDifficultyChange: (value: DifficultyFilter) => void;
  difficultyCounts: Record<DifficultyFilter, number>;
  statusFilter: ProblemStatusFilter;
  onStatusChange: (value: ProblemStatusFilter) => void;
  statusCounts: Record<ProblemStatusFilter, number>;
  tags: string[];
  selectedTag: string | null;
  onTagChange: (tag: string | null) => void;
  hasActiveFilters: boolean;
  onResetFilters: () => void;
}

const DIFFICULTY_OPTIONS: Array<{ id: DifficultyFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "EASY", label: "Easy" },
  { id: "MEDIUM", label: "Medium" },
  { id: "HARD", label: "Hard" },
];

const STATUS_OPTIONS: Array<{ id: ProblemStatusFilter; label: string }> = [
  { id: "ALL", label: "All" },
  { id: "SOLVED", label: "Solved" },
  { id: "ATTEMPTED", label: "Attempted" },
  { id: "UNSOLVED", label: "Unsolved" },
];

export const ProblemFilterBar: React.FC<ProblemFilterBarProps> = ({
  searchQuery,
  onSearchChange,
  difficultyFilter,
  onDifficultyChange,
  difficultyCounts,
  statusFilter,
  onStatusChange,
  statusCounts,
  tags,
  selectedTag,
  onTagChange,
  hasActiveFilters,
  onResetFilters,
}) => {
  return (
    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
      {/* Row 1: Search + Difficulty Pills */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 min-w-0">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search problems by title, slug, or topic…"
            aria-label="Search problems"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] pl-9 pr-9 text-sm sm:text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] transition-colors focus:outline-none focus:border-[var(--accent)]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--subtle)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Filter by difficulty"
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1"
        >
          {DIFFICULTY_OPTIONS.map((opt) => {
            const active = difficultyFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onDifficultyChange(opt.id)}
                aria-pressed={active}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs transition-colors cursor-pointer",
                  active
                    ? "bg-[var(--surface)] text-[var(--ink)] font-semibold border border-[var(--border)] shadow-sm"
                    : "text-[var(--muted)] hover:text-[var(--ink)] border border-transparent"
                )}
              >
                <span>{opt.label}</span>
                <span
                  className={cn(
                    "font-mono text-[10px] tabular-nums px-1.5 py-0.5 rounded",
                    active
                      ? "bg-[var(--inset)] text-[var(--ink)]"
                      : "bg-[var(--surface)]/70 text-[var(--subtle)]"
                  )}
                >
                  {difficultyCounts[opt.id]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Row 2: Status Filter + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-[var(--border-muted)]">
        <div
          role="group"
          aria-label="Filter by completion status"
          className="flex flex-wrap items-center gap-1.5"
        >
          <span className="text-[11px] font-medium text-[var(--subtle)] mr-1">
            Status:
          </span>
          {STATUS_OPTIONS.map((opt) => {
            const active = statusFilter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onStatusChange(opt.id)}
                aria-pressed={active}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer",
                  active
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                    : "border-[var(--border)] bg-[var(--inset)] text-[var(--muted)] hover:text-[var(--ink)]"
                )}
              >
                <span>{opt.label}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-80">
                  {statusCounts[opt.id]}
                </span>
              </button>
            );
          })}
        </div>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)] transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset filters</span>
          </button>
        )}
      </div>

      {/* Row 3: Topic Tag Filter */}
      {tags.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1">
          <span className="text-[11px] font-medium text-[var(--subtle)] shrink-0 mr-1">
            Topics:
          </span>
          <button
            type="button"
            onClick={() => onTagChange(null)}
            aria-pressed={selectedTag === null}
            className={cn(
              "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors border cursor-pointer",
              selectedTag === null
                ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent font-semibold"
                : "bg-[var(--inset)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
            )}
          >
            All Topics
          </button>
          {tags.map((tag) => {
            const active = selectedTag === tag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => onTagChange(active ? null : tag)}
                aria-pressed={active}
                className={cn(
                  "shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors border cursor-pointer",
                  active
                    ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent font-semibold"
                    : "bg-[var(--inset)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
                )}
              >
                {tag}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
