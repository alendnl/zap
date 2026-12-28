"use client";

import React, { useCallback, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { useToast } from "@/components/ui/ToastProvider";
import { queryKeys } from "@/lib/queryKeys";
import { quizApi } from "@/services/quizApi";
import type { Student } from "@/types/auth";
import type { HostQuiz, HostQuizSummary } from "@/types/quiz";
import { QuizEditor } from "./QuizEditor";
import { QuizList } from "./QuizList";
import { QuizLiveControl } from "./QuizLiveControl";

export interface AdminQuizConsoleProps {
  student: Student;
  onLogout: () => void;
}

export const AdminQuizConsole: React.FC<AdminQuizConsoleProps> = ({ student, onLogout }) => {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [editing, setEditing] = useState<HostQuiz | "new" | null>(null);
  const [deleting, setDeleting] = useState<HostQuizSummary | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const listQuery = useQuery({
    queryKey: queryKeys.quizzes.adminList,
    queryFn: ({ signal }) => quizApi.hostList(signal),
  });
  const quizzes = listQuery.data ?? [];
  const selectedId = chosenId ?? quizzes[0]?.id ?? null;

  const quizQuery = useQuery({
    queryKey: queryKeys.quizzes.host(selectedId ?? ""),
    queryFn: ({ signal }) => quizApi.hostGet(selectedId ?? "", signal),
    enabled: selectedId !== null,
    // The page gets every change pushed while the quiz runs.
    refetchOnWindowFocus: false,
  });
  const quiz = quizQuery.data;

  const refreshList = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.adminList }),
    [queryClient]
  );

  const change = useCallback(
    (next: HostQuiz) => {
      queryClient.setQueryData(queryKeys.quizzes.host(next.id), next);
      refreshList();
    },
    [queryClient, refreshList]
  );

  const reload = useCallback(() => {
    if (selectedId) void queryClient.invalidateQueries({ queryKey: queryKeys.quizzes.host(selectedId) });
    refreshList();
  }, [queryClient, refreshList, selectedId]);

  const remove = async () => {
    if (!deleting) return;
    setDeleteBusy(true);
    try {
      await quizApi.remove(deleting.id);
      toast.success("Quiz deleted");
      queryClient.removeQueries({ queryKey: queryKeys.quizzes.host(deleting.id) });
      if (chosenId === deleting.id) setChosenId(null);
      setDeleting(null);
      refreshList();
    } catch (err: unknown) {
      toast.error("Not deleted", err instanceof Error ? err.message : "Could not delete the quiz.");
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <AdminShell
      activeItem="quiz"
      pageTitle="Live Quiz Console"
      counts={{}}
      student={student}
      onLogout={onLogout}
      rightAction={
        <Button
          variant="primary"
          size="sm"
          leftIcon={editing ? undefined : <Plus className="w-3.5 h-3.5" />}
          onClick={() => setEditing((now) => (now ? null : "new"))}
        >
          {editing ? "Back to Live Console" : "New Quiz (JSON Bulk)"}
        </Button>
      }
    >
      {editing ? (
        <QuizEditor
          quiz={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            change(saved);
            setChosenId(saved.id);
            setEditing(null);
          }}
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-4">
            <QuizList
              quizzes={quizzes}
              loading={listQuery.isFetching}
              error={listQuery.error instanceof Error ? listQuery.error.message : null}
              selectedId={selectedId}
              onSelect={setChosenId}
              onDelete={setDeleting}
              onRefresh={refreshList}
            />
          </div>
          <div className="lg:col-span-8">
            {quiz ? (
              <QuizLiveControl
                // A new connection for every run, not for every change.
                key={`${quiz.id}:${quiz.live ? "live" : quiz.status}`}
                quiz={quiz}
                onChange={change}
                onReload={reload}
                onEdit={() => setEditing(quiz)}
              />
            ) : (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] p-12 text-center text-sm text-[var(--muted)]">
                {quizQuery.error ? (
                  <>
                    <p className="mb-3 text-[var(--hard)]">
                      {quizQuery.error instanceof Error ? quizQuery.error.message : "The quiz could not be loaded."}
                    </p>
                    <Button size="sm" onClick={reload}>Try again</Button>
                  </>
                ) : selectedId ? (
                  "Loading the quiz..."
                ) : (
                  "Create a quiz to control it live here."
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => void remove()}
        loading={deleteBusy}
        variant="danger"
        title="Delete this quiz?"
        confirmLabel="Delete"
        description={
          deleting ? (
            <span>
              <strong className="text-[var(--ink)]">&ldquo;{deleting.title}&rdquo;</strong> and all its results are
              deleted for good.
            </span>
          ) : null
        }
      />
    </AdminShell>
  );
};
