"use client";

import React from "react";
import { FilterToolbar } from "@/features/admin/shared/FilterToolbar";
import { cn } from "@/lib/cn";

export type DifficultyFilter = "ALL" | "EASY" | "MEDIUM" | "HARD";
export type QuestionStatusFilter = "ALL" | "PUBLISHED" | "DRAFT" | "ARCHIVED";

export interface QuestionsFilterBarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  difficultyFilter: DifficultyFilter;
  onDifficultyChange: (value: DifficultyFilter) => void;
  statusFilter: QuestionStatusFilter;
  onStatusChange: (value: QuestionStatusFilter) => void;
  onReset: () => void;
}

const DIFFICULTY_OPTIONS: Array<{ value: DifficultyFilter; label: string }> = [
  { value: "ALL", label: "All Levels" },
  { value: "EASY", label: "Easy" },
  { value: "MEDIUM", label: "Medium" },
  { value: "HARD", label: "Hard" },
];

const STATUS_OPTIONS: Array<{ value: QuestionStatusFilter; label: string }> = [
  { value: "ALL", label: "All Status" },
  { value: "PUBLISHED", label: "Published" },
  { value: "DRAFT", label: "Draft" },
  { value: "ARCHIVED", label: "Archived" },
];

export const QuestionsFilterBar: React.FC<QuestionsFilterBarProps> = ({
  searchQuery,
  onSearchChange,
  difficultyFilter,
  onDifficultyChange,
  statusFilter,
  onStatusChange,
  onReset,
}) => {
  const hasActiveFilters =
    difficultyFilter !== "ALL" ||
    statusFilter !== "ALL" ||
    searchQuery.trim().length > 0;

  return (
    <FilterToolbar
      searchValue={searchQuery}
      onSearchChange={onSearchChange}
      searchPlaceholder="Search by title, slug, or #tags..."
      searchAriaLabel="Search coding questions"
      onReset={onReset}
      hasActiveFilters={hasActiveFilters}
    >
      <div
        role="group"
        aria-label="Filter by difficulty"
        className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1"
      >
        {DIFFICULTY_OPTIONS.map((option) => {
          const active = difficultyFilter === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onDifficultyChange(option.value)}
              aria-pressed={active}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                active
                  ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)]"
                  : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>

      <div
        role="group"
        aria-label="Filter by status"
        className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1"
      >
        {STATUS_OPTIONS.map((option) => {
          const active = statusFilter === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => onStatusChange(option.value)}
              aria-pressed={active}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap",
                active
                  ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)]"
                  : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
              )}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </FilterToolbar>
  );
};
