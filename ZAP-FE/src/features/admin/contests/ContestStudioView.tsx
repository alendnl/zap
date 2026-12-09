"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, BarChart3, Database, ListChecks, Plus } from "lucide-react";
import { contestApi } from "@/services/contestApi";
import type { Student } from "@/types/auth";
import type { ContestStatus, ContestSummary } from "@/types/contest";
import { AdminShell } from "@/components/layout/AdminShell";
import { KpiStrip, type KpiMetricItem } from "@/features/admin/shared/KpiStrip";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";
import { ContestDirectory } from "./ContestDirectory";
import {
  ContestBuilder,
  contestToBuilderFormData,
  createInitialContestFormData,
  type ContestBuilderFormData,
} from "./ContestBuilder";

export interface ContestStudioViewProps {
  student: Student;
  onLogout: () => void;
}

export const ContestStudioView: React.FC<ContestStudioViewProps> = ({ student, onLogout }) => {
  const toast = useToast();
  const [activeTab, setActiveTab] = useState<"directory" | "builder">("directory");
  const [contests, setContests] = useState<ContestSummary[]>([]);
  const [loadingContests, setLoadingContests] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("ALL");

  const [builderInitialData, setBuilderInitialData] = useState<ContestBuilderFormData>(createInitialContestFormData);
  const [editingContestId, setEditingContestId] = useState<string | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [deletingContest, setDeletingContest] = useState<ContestSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadContests = useCallback(async () => {
    setLoadingContests(true);
    setError(null);
    try {
      const data = await contestApi.list(statusFilter === "ALL" ? undefined : statusFilter);
      setContests(data || []);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load contests.");
    } finally {
      setLoadingContests(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadContests();
  }, [loadContests]);

  const kpiItems: KpiMetricItem[] = useMemo(() => {
    const counts = { PUBLISHED: 0, COMPLETED: 0, DRAFT: 0, ARCHIVED: 0 };
    contests.forEach((c) => {
      if (c.status in counts) counts[c.status as keyof typeof counts]++;
    });
    const toggle = (st: string) => setStatusFilter((p) => (p === st ? "ALL" : st));
    return [
      { id: "all", label: "Visible Contests", value: contests.length, hint: `${counts.PUBLISHED} published · ${counts.COMPLETED} completed`, active: statusFilter === "ALL", onClick: () => setStatusFilter("ALL") },
      { id: "published", label: "Published", value: counts.PUBLISHED, tone: "easy", active: statusFilter === "PUBLISHED", onClick: () => toggle("PUBLISHED") },
      { id: "completed", label: "Completed", value: counts.COMPLETED, tone: "accent", active: statusFilter === "COMPLETED", onClick: () => toggle("COMPLETED") },
      { id: "draft", label: "Draft", value: counts.DRAFT, tone: "medium", active: statusFilter === "DRAFT", onClick: () => toggle("DRAFT") },
      { id: "archived", label: "Archived", value: counts.ARCHIVED, active: statusFilter === "ARCHIVED", onClick: () => toggle("ARCHIVED") },
    ];
  }, [contests, statusFilter]);

  const handleOpenCreate = () => {
    setEditingContestId(null);
    setBuilderInitialData(createInitialContestFormData());
    setActiveTab("builder");
  };

  const handleCancelBuilder = () => {
    setEditingContestId(null);
    setBuilderInitialData(createInitialContestFormData());
    setActiveTab("directory");
  };

  const handleStartEdit = async (id: string) => {
    setLoadingEditId(id);
    try {
      const contest = await contestApi.get(id);
      setBuilderInitialData(contestToBuilderFormData(contest));
      setEditingContestId(contest.id);
      setActiveTab("builder");
    } catch (err: unknown) {
      toast.error("Could not load contest", err instanceof Error ? err.message : "Failed to load contest details.");
    } finally {
      setLoadingEditId(null);
    }
  };

  const handleSubmitBuilder = async (payload: ContestBuilderFormData) => {
    setSubmitting(true);
    try {
      if (editingContestId) {
        await contestApi.update(editingContestId, payload);
        toast.success(`Contest "${payload.title}" updated.`);
      } else {
        await contestApi.create(payload);
        toast.success(`Contest "${payload.title}" created (${payload.status}).`);
      }
      handleCancelBuilder();
      await loadContests();
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (id: string, title: string, newStatus: ContestStatus) => {
    setUpdatingStatusId(id);
    try {
      await contestApi.update(id, { status: newStatus });
      toast.success(`Contest "${title}" updated to ${newStatus}.`);
      await loadContests();
    } catch (err: unknown) {
      toast.error("Status update failed", err instanceof Error ? err.message : "Failed to update contest state.");
    } finally {
      setUpdatingStatusId(null);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deletingContest) return;
    setDeleting(true);
    try {
      await contestApi.delete(deletingContest.id);
      toast.success(`Contest "${deletingContest.title}" deleted.`);
      setDeletingContest(null);
      await loadContests();
    } catch (err: unknown) {
      toast.error("Delete failed", err instanceof Error ? err.message : "Failed to delete contest.");
    } finally {
      setDeleting(false);
    }
  };

  const handleSeedSample = async () => {
    setSeeding(true);
    try {
      await contestApi.seedSample(true);
      toast.success("Grand Challenge #1 seeded (25 MCQs + 3 Coding).");
      await loadContests();
    } catch (err: unknown) {
      toast.error("Seed failed", err instanceof Error ? err.message : "Failed to seed sample contest.");
    } finally {
      setSeeding(false);
    }
  };

  return (
    <AdminShell
      activeItem="contests"
      pageTitle="Contest Studio"
      counts={{ contests: contests.length }}
      student={student}
      onLogout={onLogout}
      rightAction={
        <>
          <Link href="/admin/contests/analytics" className="hidden sm:inline-flex">
            <Button variant="secondary" size="sm" leftIcon={<BarChart3 className="w-3.5 h-3.5" />}>Analytics</Button>
          </Link>
          <Button variant="secondary" size="sm" loading={seeding} leftIcon={<Database className="w-3.5 h-3.5" />} onClick={() => void handleSeedSample()}>
            <span className="hidden md:inline">Seed Grand Challenge #1</span>
            <span className="md:hidden">Seed</span>
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={activeTab === "directory" ? <Plus className="w-3.5 h-3.5" /> : <ListChecks className="w-3.5 h-3.5" />}
            onClick={activeTab === "directory" ? handleOpenCreate : handleCancelBuilder}
          >
            {activeTab === "directory" ? "Create Contest" : "View All Contests"}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[var(--ink)]">Contest Studio</h1>
          <p className="mt-1 text-xs text-[var(--muted)]">
            Assemble timed competitive assessments combining MCQs, algorithmic coding problems, proctoring locks, and scheduled availability windows.
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-3.5 text-xs text-[var(--hard)] flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" />{error}</span>
            <Button variant="danger" size="xs" onClick={() => void loadContests()}>Retry</Button>
          </div>
        )}

        {activeTab === "directory" ? (
          <>
            <KpiStrip items={kpiItems} columns={4} />
            <ContestDirectory
              contests={contests}
              loading={loadingContests}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              updatingStatusId={updatingStatusId}
              loadingEditId={loadingEditId}
              onRefresh={() => void loadContests()}
              onCreate={handleOpenCreate}
              onEdit={(id) => void handleStartEdit(id)}
              onStatusChange={(id, title, nextStatus) => void handleStatusChange(id, title, nextStatus)}
              onDelete={setDeletingContest}
            />
          </>
        ) : (
          <ContestBuilder
            initialData={builderInitialData}
            editingContestId={editingContestId}
            submitting={submitting}
            onCancel={handleCancelBuilder}
            onSubmit={handleSubmitBuilder}
          />
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deletingContest)}
        onClose={() => setDeletingContest(null)}
        onConfirm={handleDeleteConfirm}
        loading={deleting}
        variant="danger"
        title="Delete Contest?"
        confirmLabel="Delete Contest"
        description={
          deletingContest ? (
            <span>Permanently delete <strong className="text-[var(--ink)]">&ldquo;{deletingContest.title}&rdquo;</strong> and all associated submissions?</span>
          ) : null
        }
      />
    </AdminShell>
  );
};
