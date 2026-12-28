"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, HelpCircle, Plus } from "lucide-react";
import { mcqApi } from "@/services/mcqApi";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import type { Student } from "@/types/auth";
import { EMPTY_MCQ_FORM, type MCQCountsResponse, type MCQFormData, type MCQQuestion, type MCQQuestionSummary } from "@/types/mcq";
import { AdminShell } from "@/components/layout/AdminShell";
import { FilterToolbar } from "@/features/admin/shared/FilterToolbar";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { useToast } from "@/components/ui/ToastProvider";
import { McqCategoryCards } from "./McqCategoryCards";
import { McqCardGrid } from "./McqCardGrid";
import { McqPreviewModal } from "./McqPreviewModal";
import { McqEditorModal } from "./McqEditorModal";

const MCQ_PER_PAGE = 10;
const FILTER_GROUPS = [
  { key: "cat", label: "Filter by category", opts: [["ALL", "All Categories"], ["DSA", "DSA"], ["DBMS", "DBMS"], ["NETWORKS", "Networks"], ["OOPS", "OOPS"], ["OS", "OS"]] },
  { key: "diff", label: "Filter by difficulty", opts: [["ALL", "All Difficulties"], ["EASY", "Easy"], ["MEDIUM", "Medium"], ["HARD", "Hard"]] },
  { key: "st", label: "Filter by status", opts: [["ALL", "All Statuses"], ["PUBLISHED", "Published"], ["DRAFT", "Draft"], ["ARCHIVED", "Archived"]] },
] as const;

interface McqModalState {
  open: boolean;
  mode: "create" | "edit";
  editingId: string | null;
  initialData: MCQFormData;
  loadingDetails: boolean;
  loadError: string | null;
}
const INITIAL_MODAL: McqModalState = {
  open: false, mode: "create", editingId: null, initialData: EMPTY_MCQ_FORM, loadingDetails: false, loadError: null,
};

export interface McqManagerViewProps {
  student: Student;
  onLogout: () => void;
}

function parseMcqPageParam(raw: string | null): number {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

const McqManagerContent: React.FC<McqManagerViewProps> = ({ student, onLogout }) => {
  const toast = useToast();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [questions, setQuestions] = useState<MCQQuestionSummary[]>([]);
  const [counts, setCounts] = useState<MCQCountsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingCounts, setLoadingCounts] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedCategory, setSelectedCategory] = useState(() => searchParams.get("category") || "ALL");
  const [selectedDifficulty, setSelectedDifficulty] = useState(() => searchParams.get("difficulty") || "ALL");
  const [selectedStatus, setSelectedStatus] = useState(() => searchParams.get("status") || "ALL");
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("search") || "");
  const debouncedSearch = useDebouncedValue(searchQuery, 300);
  const [currentPage, setCurrentPage] = useState(() => parseMcqPageParam(searchParams.get("page")));

  const [modal, setModal] = useState<McqModalState>(INITIAL_MODAL);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ open: boolean; loading: boolean; question: MCQQuestion | null }>({ open: false, loading: false, question: null });
  const [deletingTarget, setDeletingTarget] = useState<MCQQuestionSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const fetchCounts = useCallback(async () => {
    setLoadingCounts(true);
    try { setCounts(await mcqApi.counts()); } catch { /* keep prior counts */ } finally { setLoadingCounts(false); }
  }, []);

  const fetchQuestions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setQuestions((await mcqApi.list(selectedCategory, selectedDifficulty, selectedStatus, debouncedSearch, true)) || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load MCQ questions.");
    } finally {
      setLoading(false);
    }
  }, [selectedCategory, selectedDifficulty, selectedStatus, debouncedSearch]);

  useEffect(() => { void fetchCounts(); }, [fetchCounts]);
  useEffect(() => { void fetchQuestions(); }, [fetchQuestions]);

  useEffect(() => {
    const next = new URLSearchParams();
    if (selectedCategory !== "ALL") next.set("category", selectedCategory);
    if (selectedDifficulty !== "ALL") next.set("difficulty", selectedDifficulty);
    if (selectedStatus !== "ALL") next.set("status", selectedStatus);
    if (debouncedSearch.trim()) next.set("search", debouncedSearch.trim());
    if (currentPage > 1) next.set("page", String(currentPage));
    const qs = next.toString();
    if (qs !== searchParams.toString()) {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
  }, [selectedCategory, selectedDifficulty, selectedStatus, debouncedSearch, currentPage, pathname, router, searchParams]);

  const totalPages = Math.max(1, Math.ceil(questions.length / MCQ_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedQuestions = questions.slice((safePage - 1) * MCQ_PER_PAGE, safePage * MCQ_PER_PAGE);

  const openCreateModal = () => setModal({ ...INITIAL_MODAL, open: true });

  const openEditModal = async (summary: MCQQuestionSummary) => {
    setModal({ open: true, mode: "edit", editingId: summary.id, initialData: EMPTY_MCQ_FORM, loadingDetails: true, loadError: null });
    try {
      const full = await mcqApi.get(summary.id);
      setModal((prev) => ({
        ...prev,
        loadingDetails: false,
        initialData: {
          title: full.title, slug: full.slug ?? "", category: full.category || "DSA", difficulty: full.difficulty,
          tags: full.tags ?? [], questionType: full.questionType ?? "text", statement: full.statement ?? "",
          codeSnippet: full.codeSnippet ?? "", codeLanguage: full.codeLanguage ?? "python", imageUrl: full.imageUrl ?? "",
          options: full.options ?? [], explanation: full.explanation ?? "", points: full.points || 1, status: full.status ?? "PUBLISHED",
        },
      }));
    } catch (err: unknown) {
      setModal((prev) => ({ ...prev, loadingDetails: false, loadError: err instanceof Error ? err.message : "Failed to fetch full question details." }));
    }
  };

  const openPreviewModal = async (summary: MCQQuestionSummary) => {
    setPreview({ open: true, loading: true, question: null });
    try {
      const full = await mcqApi.get(summary.id);
      setPreview({ open: true, loading: false, question: full });
    } catch {
      toast.error("Failed to load question preview.");
      setPreview({ open: false, loading: false, question: null });
    }
  };

  const handleSave = async (data: MCQFormData) => {
    setSaving(true);
    try {
      if (modal.mode === "create") {
        const created = await mcqApi.create(data);
        toast.success(`MCQ "${created.title}" created.`);
      } else if (modal.editingId) {
        const updated = await mcqApi.update(modal.editingId, data);
        toast.success(`MCQ "${updated.title}" updated.`);
      }
      setModal((p) => ({ ...p, open: false }));
      await Promise.all([fetchQuestions(), fetchCounts()]);
    } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!deletingTarget) return;
    setDeleting(true);
    try {
      await mcqApi.delete(deletingTarget.id);
      toast.success(`Question "${deletingTarget.title}" deleted.`);
      setDeletingTarget(null);
      await Promise.all([fetchQuestions(), fetchCounts()]);
    } catch (err: unknown) {
      toast.error("Delete failed", err instanceof Error ? err.message : "Failed to delete question.");
    } finally { setDeleting(false); }
  };

  const hasFilters = selectedCategory !== "ALL" || selectedDifficulty !== "ALL" || selectedStatus !== "ALL" || searchQuery.trim().length > 0;
  const resetFilters = () => {
    setSelectedCategory("ALL");
    setSelectedDifficulty("ALL");
    setSelectedStatus("ALL");
    setSearchQuery("");
    setCurrentPage(1);
  };
  const selectState = {
    cat: [selectedCategory, (v: string) => { setSelectedCategory(v); setCurrentPage(1); }],
    diff: [selectedDifficulty, (v: string) => { setSelectedDifficulty(v); setCurrentPage(1); }],
    st: [selectedStatus, (v: string) => { setSelectedStatus(v); setCurrentPage(1); }],
  } as const;

  return (
    <AdminShell
      activeItem="mcq"
      pageTitle="MCQs"
      counts={{ mcq: counts?.total ?? questions.length }}
      student={student}
      onLogout={onLogout}
      rightAction={
        <Button variant="primary" size="sm" leftIcon={<Plus className="w-3.5 h-3.5" />} onClick={openCreateModal}>Create MCQ</Button>
      }
    >
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--ink)]">MCQ Question Bank</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">Author multiple-choice questions across DSA, DBMS, Networks, OOPS, and OS with text, code snippets, or diagrams.</p>
        </div>

        <McqCategoryCards counts={counts} loadingCounts={loadingCounts} selectedCategory={selectedCategory} onSelectCategory={(cat) => { setSelectedCategory(cat); setCurrentPage(1); }} />

        <FilterToolbar searchValue={searchQuery} onSearchChange={(val) => { setSearchQuery(val); setCurrentPage(1); }} searchPlaceholder="Search by title, statement, or tags..." searchAriaLabel="Search MCQ questions" onReset={resetFilters} hasActiveFilters={hasFilters}>
          {FILTER_GROUPS.map((group) => {
            const [val, setVal] = selectState[group.key];
            return (
              <select key={group.key} aria-label={group.label} value={val} onChange={(e) => setVal(e.target.value)} className="h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-medium text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer">
                {group.opts.map(([optVal, optLabel]) => <option key={optVal} value={optVal} className="bg-[var(--surface)] text-[var(--ink)]">{optLabel}</option>)}
              </select>
            );
          })}
        </FilterToolbar>

        {error ? (
          <div className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-4 text-xs text-[var(--hard)] flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" />{error}</span>
            <Button variant="danger" size="xs" onClick={() => void fetchQuestions()}>Retry</Button>
          </div>
        ) : loading && questions.length === 0 ? (
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] py-16 text-center text-xs text-[var(--muted)]">Loading MCQ questions...</div>
        ) : questions.length === 0 ? (
          <EmptyState
            icon={<HelpCircle className="w-5 h-5" />}
            title="No MCQ Questions Found"
            description={hasFilters ? "No questions match your current search or filter criteria." : "Author your first MCQ question to get started."}
            action={hasFilters ? <Button variant="secondary" size="sm" onClick={resetFilters}>Clear Filters</Button> : <Button variant="primary" size="sm" onClick={openCreateModal}>Create Question</Button>}
          />
        ) : (
          <div className={loading ? "opacity-60 transition-opacity space-y-5" : "space-y-5"}>
            <McqCardGrid questions={paginatedQuestions} onPreview={(q) => void openPreviewModal(q)} onEdit={(q) => void openEditModal(q)} onDelete={setDeletingTarget} />
            <PaginationBar page={safePage} totalPages={totalPages} onPageChange={setCurrentPage} totalItems={questions.length} pageSize={MCQ_PER_PAGE} itemLabel="MCQs" />
          </div>
        )}
      </div>

      <McqEditorModal open={modal.open} mode={modal.mode} initialData={modal.initialData} loadingDetails={modal.loadingDetails} loadError={modal.loadError} saving={saving} onClose={() => setModal((p) => ({ ...p, open: false }))} onSubmit={handleSave} />
      <McqPreviewModal open={preview.open} loading={preview.loading} question={preview.question} onClose={() => setPreview((p) => ({ ...p, open: false }))} />
      <ConfirmDialog open={Boolean(deletingTarget)} onClose={() => setDeletingTarget(null)} onConfirm={handleDelete} loading={deleting} variant="danger" title="Delete MCQ Question?" confirmLabel="Delete" description={deletingTarget ? <span>Permanently delete <strong className="text-[var(--ink)]">&ldquo;{deletingTarget.title}&rdquo;</strong>?</span> : null} />
    </AdminShell>
  );
};

export const McqManagerView: React.FC<McqManagerViewProps> = (props) => (
  <Suspense fallback={null}>
    <McqManagerContent {...props} />
  </Suspense>
);
