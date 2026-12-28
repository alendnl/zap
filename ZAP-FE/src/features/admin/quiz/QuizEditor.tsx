"use client";

import React, { useMemo, useState } from "react";
import { CheckCircle2, FileJson } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/ToastProvider";
import { parseBulkQuizJson, SAMPLE_BULK_JSON, toBulkQuizJson } from "@/features/quiz/lib/bulkQuizJson";
import { quizApi } from "@/services/quizApi";
import type { HostQuiz } from "@/types/quiz";

interface QuizEditorProps {
  /** null: a new one. */
  quiz: HostQuiz | null;
  onSaved: (quiz: HostQuiz) => void;
  onClose: () => void;
}

export const QuizEditor: React.FC<QuizEditorProps> = ({ quiz, onSaved, onClose }) => {
  const toast = useToast();
  const [title, setTitle] = useState(quiz?.title ?? "");
  const [description, setDescription] = useState(quiz?.description ?? "");
  const [defaultTime, setDefaultTime] = useState(quiz?.defaultSeconds ?? 60);
  const [bulkJson, setBulkJson] = useState(quiz ? toBulkQuizJson(quiz.questions) : "");
  const [saving, setSaving] = useState(false);
  const parsedBulk = useMemo(() => parseBulkQuizJson(bulkJson, defaultTime), [bulkJson, defaultTime]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      toast.error("Title required", "Please enter a quiz title.");
      return;
    }
    if (parsedBulk.error || parsedBulk.questions.length === 0) {
      toast.error("Invalid JSON", parsedBulk.error || "Add at least one question.");
      return;
    }
    setSaving(true);
    try {
      const content = {
        title: title.trim(),
        description: description.trim(),
        defaultSeconds: defaultTime,
        questions: parsedBulk.questions,
      };
      const saved = quiz ? await quizApi.update(quiz.id, quiz.version, content) : await quizApi.create(content);
      toast.success("Quiz saved", `${saved.questionCount} questions.`);
      onSaved(saved);
    } catch (err: unknown) {
      toast.error("Not saved", err instanceof Error ? err.message : "Could not save the quiz.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void save(e)}
      className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-6 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[var(--ink)] flex items-center gap-2">
            <FileJson className="w-5 h-5 text-[var(--accent)]" />
            {quiz ? "Change Live Quiz" : "Create Live Quiz (JSON Bulk Upload)"}
          </h2>
          <p className="text-xs text-[var(--muted)] mt-0.5">
            Paste a JSON array of questions with per-question timings. Students click an option
            to lock it.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => setBulkJson(SAMPLE_BULK_JSON)}
        >
          Load Sample JSON
        </Button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="md:col-span-2 space-y-1.5">
          <label className="text-xs font-semibold text-[var(--ink)]">Quiz Title *</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Campus DSA Speed Quiz — Round 1"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-[var(--ink)]">
            Default Time / Question (s)
          </label>
          <input
            type="number"
            min={5}
            max={600}
            value={defaultTime}
            onChange={(e) => setDefaultTime(Math.max(5, Number(e.target.value) || 60))}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <label className="text-xs font-semibold text-[var(--ink)]">
          Description (optional)
        </label>
        <input
          type="text"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Brief instructions shown in the waiting room"
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-xs font-semibold text-[var(--ink)]">
            Questions JSON Array *
          </label>
          {parsedBulk.questions.length > 0 && !parsedBulk.error ? (
            <span className="text-xs font-semibold text-[var(--easy)] flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {parsedBulk.questions.length} valid questions parsed
            </span>
          ) : null}
        </div>
        <textarea
          rows={12}
          value={bulkJson}
          onChange={(e) => setBulkJson(e.target.value)}
          placeholder={SAMPLE_BULK_JSON}
          className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
        />
        {bulkJson.trim() && parsedBulk.error && (
          <p className="text-xs text-[var(--hard)]">{parsedBulk.error}</p>
        )}
      </div>

      <div className="flex items-center justify-end gap-3">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          loading={saving}
          disabled={Boolean(parsedBulk.error) || parsedBulk.questions.length === 0}
        >
          Save Quiz ({parsedBulk.questions.length} Questions)
        </Button>
      </div>
    </form>
  );
};
