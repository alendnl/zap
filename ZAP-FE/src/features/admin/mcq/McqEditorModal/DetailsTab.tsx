"use client";

import React, { useState } from "react";
import { X } from "lucide-react";
import type { Difficulty, MCQFormData, QuestionStatus } from "@/types/mcq";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { MCQ_CATEGORIES } from "../McqCategoryCards";

export interface DetailsTabProps {
  form: MCQFormData;
  onUpdate: <K extends keyof MCQFormData>(key: K, value: MCQFormData[K]) => void;
}

export const DetailsTab: React.FC<DetailsTabProps> = ({ form, onUpdate }) => {
  const [tagInput, setTagInput] = useState("");

  const addTag = () => {
    const cleaned = tagInput.trim().toLowerCase();
    if (cleaned && !form.tags.includes(cleaned)) {
      onUpdate("tags", [...form.tags, cleaned]);
    }
    setTagInput("");
  };

  const removeTag = (tag: string) => {
    onUpdate(
      "tags",
      form.tags.filter((t) => t !== tag)
    );
  };

  return (
    <div className="space-y-4">
      <div>
        <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
          Question Title <span className="text-[var(--hard)]">*</span>
        </label>
        <input
          required
          type="text"
          value={form.title}
          onChange={(e) => onUpdate("title", e.target.value)}
          placeholder="e.g. Worst-Case Time Complexity of QuickSort"
          className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
            URL Slug (Optional)
          </label>
          <input
            type="text"
            value={form.slug}
            onChange={(e) => onUpdate("slug", e.target.value)}
            placeholder="e.g. worst-case-quicksort-complexity"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
            Category <span className="text-[var(--hard)]">*</span>
          </label>
          <div className="flex flex-wrap gap-1.5">
            {MCQ_CATEGORIES.map((category) => {
              const active = form.category.toUpperCase() === category;
              return (
                <button
                  key={category}
                  type="button"
                  onClick={() => onUpdate("category", category)}
                  aria-pressed={active}
                  className={cn(
                    "px-2.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer",
                    active
                      ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent"
                      : "bg-[var(--inset)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
                  )}
                >
                  {category}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
            Difficulty Level
          </label>
          <select
            value={form.difficulty}
            onChange={(e) => onUpdate("difficulty", e.target.value as Difficulty)}
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
          >
            <option value="EASY" className="bg-[var(--surface)] text-[var(--ink)]">
              Easy
            </option>
            <option value="MEDIUM" className="bg-[var(--surface)] text-[var(--ink)]">
              Medium
            </option>
            <option value="HARD" className="bg-[var(--surface)] text-[var(--ink)]">
              Hard
            </option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
            Status
          </label>
          <select
            value={form.status}
            onChange={(e) => onUpdate("status", e.target.value as QuestionStatus)}
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
          >
            <option value="PUBLISHED" className="bg-[var(--surface)] text-[var(--ink)]">
              Published
            </option>
            <option value="DRAFT" className="bg-[var(--surface)] text-[var(--ink)]">
              Draft
            </option>
            <option value="ARCHIVED" className="bg-[var(--surface)] text-[var(--ink)]">
              Archived
            </option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
            Score Points
          </label>
          <input
            type="number"
            min={1}
            max={100}
            value={form.points}
            onChange={(e) =>
              onUpdate("points", Math.max(1, Number.parseInt(e.target.value, 10) || 1))
            }
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
          Search Tags
        </label>
        <div className="flex gap-2 mb-2">
          <input
            type="text"
            value={tagInput}
            onChange={(e) => setTagInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addTag();
              }
            }}
            placeholder="Add tag and press Enter..."
            className="flex-1 h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
          <Button variant="secondary" size="sm" onClick={addTag}>
            Add
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {form.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2 py-0.5 text-[11px] font-mono text-[var(--ink)]"
            >
              <span>#{tag}</span>
              <button
                type="button"
                onClick={() => removeTag(tag)}
                aria-label={`Remove tag ${tag}`}
                className="text-[var(--subtle)] hover:text-[var(--hard)] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
};
