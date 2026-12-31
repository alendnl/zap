"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Code2, Plus, RefreshCw } from "lucide-react";
import { questionsApi } from "@/services/questionsApi";
import type { Student } from "@/types/auth";
import {
  DEFAULT_IO_SCHEMA,
  DEFAULT_STARTER_CODE,
  EMPTY_QUESTION_FORM,
  type AdminTestCaseSummary,
  type QuestionFormData,
  type QuestionSummary,
  type QuestionUpdatePayload,
} from "@/types/question";
import { AdminShell } from "@/components/layout/AdminShell";
import { KpiStrip, type KpiMetricItem } from "@/features/admin/shared/KpiStrip";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { useToast } from "@/components/ui/ToastProvider";
import { QuestionsFilterBar, type DifficultyFilter, type QuestionStatusFilter } from "./QuestionsFilterBar";
import { QuestionCardList } from "./QuestionCardList";
import { QuestionEditorModal } from "./QuestionEditorModal";

const QUESTIONS_PER_PAGE = 10;

interface EditorModalState {
  open: boolean;
  mode: "create" | "edit";
  editingId: string | null;
  savedVersion: number | null;
  savedTests: AdminTestCaseSummary[];
  initialData: QuestionFormData;
  loadingDetails: boolean;
  loadError: string | null;
}

const INITIAL_MODAL_STATE: EditorModalState = {
  open: false,
  mode: "create",
  editingId: null,
  savedVersion: null,
  savedTests: [],
  initialData: EMPTY_QUESTION_FORM,
  loadingDetails: false,
  loadError: null,
};

export interface QuestionsManagerViewProps {
  student: Student;
  onLogout: () => void;
}

export const QuestionsManagerView: React.FC<QuestionsManagerViewProps> = ({ student, onLogout }) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();
  const autoOpenedRef = useRef(false);

  const [questions, setQuestions] = useState<QuestionSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState<DifficultyFilter>("ALL");
  const [statusFilter, setStatusFilter] = useState<QuestionStatusFilter>("ALL");
  const [currentPage, setCurrentPage] = useState(1);

  const [modal, setModal] = useState<EditorModalState>(INITIAL_MODAL_STATE);
  const [saving, setSaving] = useState(false);
  const [deletingTarget, setDeletingTarget] = useState<QuestionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchQuestions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setQuestions((await questionsApi.listAll(undefined, true)) || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load questions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void fetchQuestions(); }, [fetchQuestions]);

  // An API before December 2026 ignores languageLimits, so the form then has one set of limits.
  const isOldApi = questions.length > 0 && !questions.some((q) => q.languageLimits);
  const openCreateModal = useCallback(() => {
    const initialData = isOldApi ? { ...EMPTY_QUESTION_FORM, languageLimits: undefined } : EMPTY_QUESTION_FORM;
    setModal({ ...INITIAL_MODAL_STATE, initialData, open: true });
  }, [isOldApi]);

  useEffect(() => {
    if (loading || autoOpenedRef.current || searchParams.get("new") !== "1") return;
    autoOpenedRef.current = true;
    openCreateModal();
    router.replace("/admin/questions", { scroll: false });
  }, [loading, openCreateModal, router, searchParams]);

  const loadQuestionForEdit = useCallback(async (id: string) => {
    setModal({
      open: true,
      mode: "edit",
      editingId: id,
      savedVersion: null,
      savedTests: [],
      initialData: EMPTY_QUESTION_FORM,
      loadingDetails: true,
      loadError: null,
    });
    try {
      const detail = await questionsApi.getAdminDetail(id);
      const savedTests = detail.testCases ?? [];
      setModal({
        open: true,
        mode: "edit",
        editingId: id,
        savedVersion: detail.version ?? null,
        savedTests,
        loadingDetails: false,
        loadError: null,
        initialData: {
          slug: detail.slug,
          title: detail.title,
          difficulty: detail.difficulty,
          tags: detail.tags ?? [],
          statement: detail.statement ?? "",
          examples: detail.examples ?? [],
          constraints: detail.constraints ?? [],
          solutions: detail.solutions ?? [],
          testCases: savedTests.map((tc) => ({
            id: tc.id,
            visibility: tc.visibility,
            enabled: tc.enabled,
            input: "",
            expectedOutput: "",
          })),
          executionLimits: detail.executionLimits ?? { timeMs: 2000, memoryMb: 256, outputKb: 1024 },
          languageLimits: detail.languageLimits,
          supportedLanguages: detail.supportedLanguages ?? ["python", "c", "cpp", "java", "node"],
          starterCode: detail.starterCode ?? DEFAULT_STARTER_CODE,
          ioSchema: detail.ioSchema ?? DEFAULT_IO_SCHEMA,
          status: detail.status ?? "PUBLISHED",
        },
      });
    } catch (err: unknown) {
      setModal((prev) => ({
        ...prev,
        loadingDetails: false,
        loadError: err instanceof Error ? err.message : "Failed to load question details.",
      }));
    }
  }, []);

  const kpiItems: KpiMetricItem[] = useMemo(() => {
    const counts = { EASY: 0, MEDIUM: 0, HARD: 0, PUBLISHED: 0, DRAFT: 0, ARCHIVED: 0 };
    questions.forEach((q) => {
      if (q.difficulty in counts) counts[q.difficulty as keyof typeof counts]++;
      if (q.status in counts) counts[q.status as keyof typeof counts]++;
    });
    const total = questions.length;
    const pct = (n: number) => (total > 0 ? `${Math.round((n / total) * 100)}% of bank` : "0%");
    const toggle = (d: Exclude<DifficultyFilter, "ALL">) => setDifficultyFilter((p) => (p === d ? "ALL" : d));
    return [
      { id: "total", label: "Total Challenges", value: total, hint: `${counts.PUBLISHED} Published · ${counts.DRAFT} Draft · ${counts.ARCHIVED} Archived`, active: difficultyFilter === "ALL", onClick: () => setDifficultyFilter("ALL") },
      { id: "easy", label: "Easy", value: counts.EASY, hint: pct(counts.EASY), tone: "easy", active: difficultyFilter === "EASY", onClick: () => toggle("EASY") },
      { id: "medium", label: "Medium", value: counts.MEDIUM, hint: pct(counts.MEDIUM), tone: "medium", active: difficultyFilter === "MEDIUM", onClick: () => toggle("MEDIUM") },
      { id: "hard", label: "Hard", value: counts.HARD, hint: pct(counts.HARD), tone: "hard", active: difficultyFilter === "HARD", onClick: () => toggle("HARD") },
    ];
  }, [questions, difficultyFilter]);

  const filteredQuestions = useMemo(() => {
    const query = searchQuery.toLowerCase().trim();
    return questions.filter((q) => {
      if (difficultyFilter !== "ALL" && q.difficulty !== difficultyFilter) return false;
      if (statusFilter !== "ALL" && q.status !== statusFilter) return false;
      return !query || q.title?.toLowerCase().includes(query) || q.slug?.toLowerCase().includes(query) || q.tags?.some((t) => t.toLowerCase().includes(query));
    });
  }, [questions, difficultyFilter, statusFilter, searchQuery]);

  useEffect(() => { setCurrentPage(1); }, [difficultyFilter, statusFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / QUESTIONS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedQuestions = filteredQuestions.slice((safePage - 1) * QUESTIONS_PER_PAGE, safePage * QUESTIONS_PER_PAGE);

  const handleSave = async (data: QuestionFormData, updatePayload?: QuestionUpdatePayload) => {
    setSaving(true);
    try {
      if (modal.mode === "create") {
        const created = await questionsApi.create(data);
        toast.success(`Challenge "${created.title}" created.`);
      } else if (modal.editingId) {
        const updated = await questionsApi.update(modal.editingId, updatePayload ?? data);
        toast.success(`Challenge "${updated.title}" updated.`);
      }
      setModal((prev) => ({ ...prev, open: false }));
      await fetchQuestions();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deletingTarget) return;
    setDeleting(true);
    try {
      await questionsApi.delete(deletingTarget.id);
      toast.success(`Challenge "${deletingTarget.title}" deleted.`);
      setQuestions((prev) => prev.filter((item) => item.id !== deletingTarget.id));
      setDeletingTarget(null);
    } catch (err: unknown) {
      toast.error("Delete failed", err instanceof Error ? err.message : "Failed to delete question.");
    } finally {
      setDeleting(false);
    }
  };

  const resetFilters = () => { setDifficultyFilter("ALL"); setStatusFilter("ALL"); setSearchQuery(""); };
  const hasFilters = difficultyFilter !== "ALL" || statusFilter !== "ALL" || searchQuery.trim().length > 0;

  return (
    <AdminShell
      activeItem="questions"
      pageTitle="Coding Questions"
      counts={{ questions: questions.length }}
      student={student}
      onLogout={onLogout}
      rightAction={
        <>
          <Button variant="secondary" size="sm" onClick={() => void fetchQuestions()} disabled={loading} leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />}>
            <span className="hidden sm:inline">Refresh</span>
          </Button>
          <Button variant="primary" size="sm" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={openCreateModal}>Add Question</Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--ink)]">Coding Question Bank</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">Author algorithmic challenges, worked examples, test cases, and multi-language I/O schemas.</p>
        </div>

        {error && (
          <div className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-3.5 text-xs text-[var(--hard)] flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" />{error}</span>
            <Button variant="danger" size="xs" onClick={() => void fetchQuestions()}>Retry</Button>
          </div>
        )}

        <KpiStrip items={kpiItems} columns={4} />
        <QuestionsFilterBar searchQuery={searchQuery} onSearchChange={setSearchQuery} difficultyFilter={difficultyFilter} onDifficultyChange={setDifficultyFilter} statusFilter={statusFilter} onStatusChange={setStatusFilter} onReset={resetFilters} />

        {loading && questions.length === 0 ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-16 text-center text-xs text-[var(--muted)]">Loading coding challenges...</div>
        ) : filteredQuestions.length === 0 ? (
          <EmptyState
            icon={<Code2 className="w-5 h-5" />}
            title="No matching coding challenges"
            description={hasFilters ? "Try clearing your filters or searching with a different keyword." : "Create your first coding challenge to get started."}
            action={hasFilters ? <Button variant="secondary" size="sm" onClick={resetFilters}>Clear Filters</Button> : <Button variant="primary" size="sm" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={openCreateModal}>Create First Challenge</Button>}
          />
        ) : (
          <>
            <QuestionCardList questions={paginatedQuestions} onEdit={(q) => void loadQuestionForEdit(q.id)} onDelete={setDeletingTarget} />
            <PaginationBar page={safePage} totalPages={totalPages} onPageChange={setCurrentPage} totalItems={filteredQuestions.length} pageSize={QUESTIONS_PER_PAGE} itemLabel="challenges" />
          </>
        )}
      </div>

      <QuestionEditorModal
        open={modal.open}
        mode={modal.mode}
        editingId={modal.editingId}
        savedVersion={modal.savedVersion}
        savedTests={modal.savedTests}
        initialData={modal.initialData}
        loadingDetails={modal.loadingDetails}
        loadError={modal.loadError}
        saving={saving}
        onClose={() => setModal((p) => ({ ...p, open: false }))}
        onReloadLatest={() => {
          if (modal.editingId) void loadQuestionForEdit(modal.editingId);
        }}
        onSubmit={handleSave}
      />
      <ConfirmDialog
        open={Boolean(deletingTarget)}
        onClose={() => setDeletingTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        variant="danger"
        title="Delete Coding Challenge?"
        confirmLabel="Delete Question"
        description={deletingTarget ? <span>Permanently remove <strong className="text-[var(--ink)]">{deletingTarget.title}</strong> (<span className="font-mono">{deletingTarget.slug}</span>) and all test cases?</span> : null}
      />
    </AdminShell>
  );
};
