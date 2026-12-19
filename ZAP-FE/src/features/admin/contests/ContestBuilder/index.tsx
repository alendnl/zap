"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Pencil } from "lucide-react";
import { mcqApi } from "@/services/mcqApi";
import { questionsApi } from "@/services/questionsApi";
import type { Contest, MCQRandomRule } from "@/types/contest";
import type { MCQQuestionSummary } from "@/types/mcq";
import type { QuestionSummary } from "@/types/question";
import { Button } from "@/components/ui/Button";
import { ProctoringSection } from "./ProctoringSection";
import { DetailsSection, type ContestBuilderFormData } from "./DetailsSection";
import { StructureToggles } from "./StructureToggles";
import { McqSelectorSection } from "./McqSelectorSection";
import { CodingSelectorSection } from "./CodingSelectorSection";

export type { ContestBuilderFormData } from "./DetailsSection";
const DEFAULT_MCQ_CATEGORIES = ["DSA", "DBMS", "NETWORKS", "OOPS", "OS"] as const;

export function toDateTimeLocalValue(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toIsoOrEmpty(localStr?: string): string {
  if (!localStr?.trim()) return "";
  const parsed = new Date(localStr);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString();
}

export function mergeMcqRandomRules(rules?: MCQRandomRule[]): MCQRandomRule[] {
  const byCat = new Map((rules ?? []).map((r) => [r.category.toUpperCase(), r]));
  const defaults: Record<string, number> = { DSA: 10, DBMS: 5, NETWORKS: 5, OOPS: 5, OS: 0 };
  return DEFAULT_MCQ_CATEGORIES.map(
    (category) =>
      byCat.get(category) ?? { category, difficulty: "ALL", count: rules?.length ? 0 : defaults[category] }
  );
}

export function createInitialContestFormData(): ContestBuilderFormData {
  return {
    title: "",
    slug: "",
    description: "",
    durationMinutes: 90,
    hasMcq: true,
    hasCoding: true,
    mcqConfig: { enabled: true, mode: "MANUAL", questionIds: [], randomRules: mergeMcqRandomRules(), totalQuestions: 25, pointsPerQuestion: 1 },
    codingConfig: {
      enabled: true,
      mode: "MANUAL",
      questionIds: [],
      randomRules: [
        { difficulty: "EASY", tag: "ALL", count: 1, questionIds: [] },
        { difficulty: "MEDIUM", tag: "ALL", count: 1, questionIds: [] },
        { difficulty: "HARD", tag: "ALL", count: 1, questionIds: [] },
      ],
      totalQuestions: 3,
      pointsPerQuestion: 10,
    },
    proctoringConfig: { tabSwitchEnabled: true, copyPasteInterceptionEnabled: true, fullscreenExitEnabled: true, onScreenKeyboardEnabled: false, syntaxHelperEnabled: false },
    status: "PUBLISHED",
    revealPoolAfterCompletion: false,
    targetCollege: null,
    targetEmails: [],
    totalPoints: 100,
    startTime: "",
    endTime: "",
  };
}

export function contestToBuilderFormData(contest: Contest): ContestBuilderFormData {
  const defaults = createInitialContestFormData();
  return {
    title: contest.title,
    slug: contest.slug,
    description: contest.description,
    durationMinutes: contest.durationMinutes,
    hasMcq: contest.hasMcq,
    hasCoding: contest.hasCoding,
    mcqConfig: {
      ...defaults.mcqConfig,
      ...(contest.mcqConfig ?? {}),
      enabled: contest.hasMcq,
      questionIds: contest.mcqConfig?.questionIds ?? [],
      randomRules: mergeMcqRandomRules(contest.mcqConfig?.randomRules),
    },
    codingConfig: {
      ...defaults.codingConfig,
      ...(contest.codingConfig ?? {}),
      enabled: contest.hasCoding,
      questionIds: contest.codingConfig?.questionIds ?? [],
      randomRules: contest.codingConfig?.randomRules?.length
        ? contest.codingConfig.randomRules.map((r) => ({ ...r, questionIds: r.questionIds ?? [] }))
        : defaults.codingConfig.randomRules,
    },
    proctoringConfig: { ...defaults.proctoringConfig, ...(contest.proctoringConfig ?? {}) },
    status: contest.status,
    revealPoolAfterCompletion: Boolean(contest.revealPoolAfterCompletion),
    targetCollege: contest.targetCollege ?? null,
    targetEmails: contest.targetEmails ?? [],
    totalPoints: contest.totalPoints || 100,
    startTime: toDateTimeLocalValue(contest.startTime),
    endTime: toDateTimeLocalValue(contest.endTime),
  };
}

function validateContestForm(formData: ContestBuilderFormData, mcqRandomTotal: number, codingRandomTotal: number): string | null {
  if (!formData.title.trim()) return "Contest title is required.";
  if (!formData.slug.trim()) return "Contest slug is required.";
  if (!formData.description.trim()) return "Instructions & Description is required.";
  if (formData.startTime && formData.endTime && new Date(formData.endTime).getTime() <= new Date(formData.startTime).getTime()) {
    return "Contest end time must be after start time.";
  }
  if (!formData.hasMcq && !formData.hasCoding) return "Contest must include at least one section: MCQ or Coding.";
  if (formData.hasMcq && formData.mcqConfig.mode === "MANUAL" && formData.mcqConfig.questionIds.length === 0) {
    return "Manual MCQ mode selected: pick at least one MCQ from the database list.";
  }
  if (formData.hasMcq && formData.mcqConfig.mode === "RANDOM" && mcqRandomTotal === 0) {
    return "Random MCQ mode selected: assign question counts to at least one category.";
  }
  if (formData.hasCoding && formData.codingConfig.mode === "MANUAL" && formData.codingConfig.questionIds.length === 0) {
    return "Manual Coding mode selected: pick at least one coding problem from the database list.";
  }
  if (formData.hasCoding && formData.codingConfig.mode === "RANDOM" && codingRandomTotal === 0) {
    return "Random Coding mode selected: assign question counts to at least one difficulty.";
  }
  if (formData.hasCoding && formData.codingConfig.mode === "RANDOM") {
    for (const rule of formData.codingConfig.randomRules) {
      const poolLen = rule.questionIds?.length ?? 0;
      if (poolLen > 0 && rule.count > poolLen) {
        return `${rule.difficulty} random count (${rule.count}) cannot exceed selected DB problems (${poolLen}).`;
      }
    }
  }
  return null;
}

export interface ContestBuilderProps {
  initialData: ContestBuilderFormData;
  editingContestId: string | null;
  submitting: boolean;
  onCancel: () => void;
  onSubmit: (payload: ContestBuilderFormData) => Promise<void>;
}

export const ContestBuilder: React.FC<ContestBuilderProps> = ({ initialData, editingContestId, submitting, onCancel, onSubmit }) => {
  const [formData, setFormData] = useState<ContestBuilderFormData>(initialData);
  const [formError, setFormError] = useState<string | null>(null);
  const [dbMcqs, setDbMcqs] = useState<MCQQuestionSummary[]>([]);
  const [loadingDbMcqs, setLoadingDbMcqs] = useState(true);
  const [dbCoding, setDbCoding] = useState<QuestionSummary[]>([]);
  const [loadingDbCoding, setLoadingDbCoding] = useState(true);

  useEffect(() => {
    setFormData(initialData);
    setFormError(null);
  }, [initialData]);

  useEffect(() => {
    let active = true;
    mcqApi.list(undefined, undefined, "ALL", undefined, true)
      .then((d) => active && setDbMcqs(d || []))
      .catch(() => active && setDbMcqs([]))
      .finally(() => active && setLoadingDbMcqs(false));
    questionsApi.list("ALL", true)
      .then((d) => active && setDbCoding(d || []))
      .catch(() => active && setDbCoding([]))
      .finally(() => active && setLoadingDbCoding(false));
    return () => { active = false; };
  }, []);

  const mcqRandomTotal = useMemo(() => formData.mcqConfig.randomRules.reduce((acc, r) => acc + (r.count || 0), 0), [formData.mcqConfig.randomRules]);
  const codingRandomTotal = useMemo(() => formData.codingConfig.randomRules.reduce((acc, r) => acc + (r.count || 0), 0), [formData.codingConfig.randomRules]);
  const effectiveMcq = formData.hasMcq ? (formData.mcqConfig.mode === "MANUAL" ? formData.mcqConfig.questionIds.length : mcqRandomTotal) : 0;
  const effectiveCoding = formData.hasCoding ? (formData.codingConfig.mode === "MANUAL" ? formData.codingConfig.questionIds.length : codingRandomTotal) : 0;
  const weightLabel = formData.hasMcq && formData.hasCoding
    ? "50 pts MCQ (50%) + 50 pts Coding (50%) = 100 Normalized Pts"
    : formData.hasMcq ? "100 pts MCQ (100%) = 100 Normalized Pts"
      : formData.hasCoding ? "100 pts Coding (100%) = 100 Normalized Pts" : "0 Pts (select at least one section)";

  const handleTitleChange = (title: string) => {
    if (editingContestId) {
      setFormData((prev) => ({ ...prev, title }));
      return;
    }
    const slug = title.toLowerCase().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
    setFormData((prev) => ({ ...prev, title, slug }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateContestForm(formData, mcqRandomTotal, codingRandomTotal);
    if (validationErr) { setFormError(validationErr); return; }
    setFormError(null);
    const startIso = toIsoOrEmpty(formData.startTime);
    const endIso = toIsoOrEmpty(formData.endTime);
    try {
      await onSubmit({
        ...formData,
        targetCollege: formData.targetCollege?.trim() || null,
        targetEmails: (formData.targetEmails ?? [])
          .map((em) => em.trim().toLowerCase())
          .filter(Boolean),
        totalPoints: 100,
        startTime: editingContestId ? startIso : startIso || undefined,
        endTime: editingContestId ? endIso : endIso || undefined,
        mcqConfig: { ...formData.mcqConfig, enabled: formData.hasMcq, totalQuestions: effectiveMcq },
        codingConfig: { ...formData.codingConfig, enabled: formData.hasCoding, totalQuestions: effectiveCoding },
      });
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : "Failed to save contest.");
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      {editingContestId && (
        <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[var(--ink)]">
            <Pencil className="w-4 h-4 text-[var(--accent)] shrink-0" />
            <span>Editing Contest: <strong className="font-semibold">{formData.title || editingContestId}</strong></span>
          </div>
          <Button variant="secondary" size="xs" onClick={onCancel}>Cancel Edit</Button>
        </div>
      )}
      {formError && (
        <div className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-3.5 text-xs text-[var(--hard)] flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" /><span>{formError}</span>
        </div>
      )}
      <ProctoringSection config={formData.proctoringConfig} onChange={(proctoringConfig) => setFormData((p) => ({ ...p, proctoringConfig }))} />
      <DetailsSection formData={formData} isEditing={Boolean(editingContestId)} onTitleChange={handleTitleChange} onPatch={(patch) => setFormData((p) => ({ ...p, ...patch }))} />
      <StructureToggles hasMcq={formData.hasMcq} hasCoding={formData.hasCoding} onToggleMcq={() => setFormData((p) => ({ ...p, hasMcq: !p.hasMcq }))} onToggleCoding={() => setFormData((p) => ({ ...p, hasCoding: !p.hasCoding }))} />
      {formData.hasMcq && <McqSelectorSection config={formData.mcqConfig} dbMcqs={dbMcqs} loading={loadingDbMcqs} onChange={(mcqConfig) => setFormData((p) => ({ ...p, mcqConfig }))} />}
      {formData.hasCoding && <CodingSelectorSection config={formData.codingConfig} dbCodingQuestions={dbCoding} loading={loadingDbCoding} onChange={(codingConfig) => setFormData((p) => ({ ...p, codingConfig }))} />}
      <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--surface)] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <span className="text-[10px] font-mono uppercase font-semibold tracking-wider text-[var(--accent)]">Assessment Structure &amp; Normalized Scoring Preview</span>
          <div className="text-sm font-semibold text-[var(--ink)]">{effectiveMcq} MCQs + {effectiveCoding} Coding Problems · {formData.durationMinutes} Mins</div>
          <p className="text-xs font-mono text-[var(--ink)]">{weightLabel}</p>
          <p className="text-[11px] text-[var(--muted)]">Backend grading normalizes scores to a 100-point scale (50% MCQ · 50% Coding when both sections are active).</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Button variant="secondary" size="md" onClick={onCancel} disabled={submitting}>Cancel</Button>
          <Button variant="primary" size="md" type="submit" loading={submitting}>{editingContestId ? "Save Changes" : "Save & Publish Contest"}</Button>
        </div>
      </div>
    </form>
  );
};
