"use client";

import React from "react";
import { Code, FileText, Image as ImageIcon } from "lucide-react";
import type { ContentType, MCQFormData } from "@/types/mcq";
import { cn } from "@/lib/cn";

export const MCQ_CODE_LANGUAGES = [
  { id: "python", label: "Python 3" },
  { id: "cpp", label: "C++" },
  { id: "java", label: "Java" },
  { id: "sql", label: "SQL" },
  { id: "javascript", label: "JavaScript" },
  { id: "c", label: "C" },
];

export interface ContentTabProps {
  form: MCQFormData;
  onUpdate: <K extends keyof MCQFormData>(key: K, value: MCQFormData[K]) => void;
}

const QUESTION_TYPES: Array<{
  id: ContentType;
  label: string;
  icon: typeof FileText;
}> = [
  { id: "text", label: "Text / Markdown", icon: FileText },
  { id: "code", label: "Code Snippet", icon: Code },
  { id: "image", label: "Image Diagram", icon: ImageIcon },
];

export const ContentTab: React.FC<ContentTabProps> = ({ form, onUpdate }) => {
  return (
    <div className="space-y-4">
      <div>
        <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
          Question Primary Type
        </label>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {QUESTION_TYPES.map((item) => {
            const Icon = item.icon;
            const active = form.questionType === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onUpdate("questionType", item.id)}
                className={cn(
                  "p-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer",
                  active
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "border-[var(--border)] bg-[var(--inset)] text-[var(--muted)] hover:text-[var(--ink)]"
                )}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
          Question Statement (Supports Markdown){" "}
          <span className="text-[var(--hard)]">*</span>
        </label>
        <textarea
          required
          rows={4}
          value={form.statement}
          onChange={(e) => onUpdate("statement", e.target.value)}
          placeholder="Enter the question statement or prompt here..."
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--inset)] p-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)] leading-relaxed"
        />
      </div>

      {(form.questionType === "code" || Boolean(form.codeSnippet)) && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
              <Code className="w-3.5 h-3.5 text-[var(--info)]" />
              <span>Code Snippet in Question</span>
            </label>
            <select
              value={form.codeLanguage}
              onChange={(e) => onUpdate("codeLanguage", e.target.value)}
              className="h-7 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
            >
              {MCQ_CODE_LANGUAGES.map((lang) => (
                <option
                  key={lang.id}
                  value={lang.id}
                  className="bg-[var(--surface)] text-[var(--ink)]"
                >
                  {lang.label}
                </option>
              ))}
            </select>
          </div>
          <textarea
            value={form.codeSnippet}
            onChange={(e) => onUpdate("codeSnippet", e.target.value)}
            rows={6}
            placeholder="// Enter code snippet here..."
            className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] leading-relaxed"
          />
        </div>
      )}

      {(form.questionType === "image" || Boolean(form.imageUrl)) && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 space-y-2.5">
          <label className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
            <ImageIcon className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>Image / Diagram URL</span>
          </label>
          <input
            type="url"
            value={form.imageUrl}
            onChange={(e) => onUpdate("imageUrl", e.target.value)}
            placeholder="https://example.com/diagram.svg"
            className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          />
          {form.imageUrl && (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-2 flex items-center justify-center max-h-48 overflow-hidden">
              <img
                src={form.imageUrl}
                alt="Question diagram preview"
                className="max-h-44 object-contain"
                onError={(e) => {
                  (e.currentTarget as HTMLElement).style.display = "none";
                }}
              />
            </div>
          )}
        </div>
      )}

      <div>
        <label className="block text-xs font-medium text-[var(--ink)] mb-1.5">
          Explanation of Correct Solution
        </label>
        <textarea
          value={form.explanation}
          onChange={(e) => onUpdate("explanation", e.target.value)}
          rows={3}
          placeholder="Explain why the designated option is correct..."
          className="w-full rounded-lg border border-[var(--border)] bg-[var(--inset)] p-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
        />
      </div>
    </div>
  );
};
