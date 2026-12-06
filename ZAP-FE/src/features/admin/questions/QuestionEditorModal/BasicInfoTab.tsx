"use client";

import React, { useState } from "react";
import type { Difficulty, QuestionFormData, QuestionStatus } from "@/types/question";
import { Button } from "@/components/ui/Button";

export interface BasicInfoTabProps {
  form: QuestionFormData;
  modalMode: "create" | "edit";
  onUpdate: <K extends keyof QuestionFormData>(
    key: K,
    value: QuestionFormData[K]
  ) => void;
}

export const BasicInfoTab: React.FC<BasicInfoTabProps> = ({
  form,
  modalMode,
  onUpdate,
}) => {
  const [tagInput, setTagInput] = useState("");

  const handleTitleChange = (val: string) => {
    onUpdate("title", val);
    if (modalMode === "create") {
      const generatedSlug = val
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "");
      onUpdate("slug", generatedSlug);
    }
  };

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
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
            Title <span className="text-[var(--hard)]">*</span>
          </label>
          <input
            required
            type="text"
            value={form.title}
            onChange={(e) => handleTitleChange(e.target.value)}
            placeholder="e.g. Two Sum"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
            URL Slug <span className="text-[var(--hard)]">*</span>
          </label>
          <input
            required
            type="text"
            value={form.slug}
            onChange={(e) =>
              onUpdate(
                "slug",
                e.target.value.toLowerCase().replace(/[^a-z0-9-]+/g, "-")
              )
            }
            placeholder="e.g. two-sum"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
            Difficulty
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
              Published (Visible in Arena)
            </option>
            <option value="DRAFT" className="bg-[var(--surface)] text-[var(--ink)]">
              Draft (Hidden from students)
            </option>
            <option value="ARCHIVED" className="bg-[var(--surface)] text-[var(--ink)]">
              Archived
            </option>
          </select>
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
          Topic Tags
        </label>
        <div className="flex gap-2 mb-2.5">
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
            placeholder="Type a tag (e.g. array, hash-table) and press Enter"
            className="flex-1 h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
          <Button variant="secondary" size="sm" onClick={addTag}>
            Add
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5 min-h-[30px]">
          {form.tags.map((tag) => (
            <span
              key={tag}
              className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2.5 py-1 text-xs font-mono text-[var(--ink)]"
            >
              <span>#{tag}</span>
              <button
                type="button"
                onClick={() => removeTag(tag)}
                aria-label={`Remove tag ${tag}`}
                className="text-[var(--subtle)] hover:text-[var(--hard)] transition-colors cursor-pointer"
              >
                ×
              </button>
            </span>
          ))}
          {form.tags.length === 0 && (
            <span className="text-[11px] text-[var(--subtle)] italic">
              No tags added yet.
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
