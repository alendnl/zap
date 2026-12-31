"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Code2,
  FileCode,
  FileJson,
  Layers,
  Lightbulb,
  Loader2,
  RefreshCw,
  Sliders,
  Sparkles,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { ApiError } from "@/lib/apiClient";
import { hasLimitError, withExecutionLimits } from "@/lib/questionLimits";
import { testsToSend, type EditedTestSnapshot, type SavedTestSnapshot } from "@/lib/testsToSend";
import { questionsApi } from "@/services/questionsApi";
import {
  EMPTY_QUESTION_FORM,
  type AdminTestCaseSummary,
  type EditorTestCaseMeta,
  type QuestionFormData,
  type QuestionUpdatePayload,
} from "@/types/question";
import { BasicInfoTab } from "./BasicInfoTab";
import { StatementExamplesTab } from "./StatementExamplesTab";
import { TestCasesTab } from "./TestCasesTab";
import { LimitsLanguagesTab } from "./LimitsLanguagesTab";
import { IoSchemaStarterTab } from "./IoSchemaStarterTab";
import { RawJsonTab } from "./RawJsonTab";
import { SolutionsView } from "@/features/workspace/SolutionsPane";

export type QuestionModalTab =
  | "basic"
  | "statement"
  | "testcases"
  | "limits"
  | "starter"
  | "solutions"
  | "json";

export interface QuestionEditorModalProps {
  open: boolean;
  mode: "create" | "edit";
  editingId: string | null;
  savedVersion: number | null;
  savedTests: AdminTestCaseSummary[];
  initialData: QuestionFormData;
  loadingDetails: boolean;
  loadError: string | null;
  saving: boolean;
  onClose: () => void;
  onReloadLatest: () => void;
  onSubmit: (data: QuestionFormData, updatePayload?: QuestionUpdatePayload) => Promise<void>;
}

function buildInitialMeta(savedTests: AdminTestCaseSummary[]): Record<string, EditorTestCaseMeta> {
  const map: Record<string, EditorTestCaseMeta> = {};
  for (const tc of savedTests) {
    map[tc.id] = {
      loaded: false,
      stored: tc.stored,
      inputChars: tc.inputChars,
      expectedOutputChars: tc.expectedOutputChars,
      inputPreview: tc.inputPreview,
      expectedOutputPreview: tc.expectedOutputPreview,
    };
  }
  return map;
}

function buildInitialSnapshots(savedTests: AdminTestCaseSummary[]): SavedTestSnapshot[] {
  return savedTests.map((tc) => ({
    id: tc.id,
    visibility: tc.visibility,
    enabled: tc.enabled,
    loaded: false,
  }));
}

export const QuestionEditorModal: React.FC<QuestionEditorModalProps> = ({
  open,
  mode,
  editingId,
  savedVersion,
  savedTests,
  initialData,
  loadingDetails,
  loadError,
  saving,
  onClose,
  onReloadLatest,
  onSubmit,
}) => {
  const formId = useId();
  const openSessionRef = useRef(0);
  const [activeTab, setActiveTab] = useState<QuestionModalTab>("basic");
  const [form, setForm] = useState<QuestionFormData>(EMPTY_QUESTION_FORM);
  const [testMeta, setTestMeta] = useState<Record<string, EditorTestCaseMeta>>({});
  const [savedSnapshots, setSavedSnapshots] = useState<SavedTestSnapshot[]>([]);
  const [loadingTestIds, setLoadingTestIds] = useState<Set<string>>(new Set());
  const [testLoadErrors, setTestLoadErrors] = useState<Record<string, string>>({});
  const [loadingAllTests, setLoadingAllTests] = useState(false);
  const [loadAllError, setLoadAllError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [conflictError, setConflictError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    openSessionRef.current += 1;
    setForm(initialData);
    setActiveTab("basic");
    setFormError(null);
    setConflictError(null);
    setLoadingTestIds(new Set());
    setTestLoadErrors({});
    setLoadingAllTests(false);
    setLoadAllError(null);
    if (mode === "edit") {
      setTestMeta(buildInitialMeta(savedTests));
      setSavedSnapshots(buildInitialSnapshots(savedTests));
    } else {
      setTestMeta({});
      setSavedSnapshots([]);
    }
  }, [open, mode, initialData, savedTests]);

  const updateForm = <K extends keyof QuestionFormData>(
    key: K,
    value: QuestionFormData[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const applyFetchedTest = (
    testId: string,
    input: string,
    expectedOutput: string,
    stored: boolean,
    override?: { field: "input" | "expectedOutput"; value: string }
  ) => {
    const nextInput = override?.field === "input" ? override.value : input;
    const nextOutput = override?.field === "expectedOutput" ? override.value : expectedOutput;
    setSavedSnapshots((prev) =>
      prev.map((snap) =>
        snap.id === testId
          ? { ...snap, input, expectedOutput, loaded: true }
          : snap
      )
    );
    setTestMeta((prev) => ({
      ...prev,
      [testId]: {
        loaded: true,
        stored,
        inputChars: nextInput.length,
        expectedOutputChars: nextOutput.length,
        inputPreview: nextInput.slice(0, 200),
        expectedOutputPreview: nextOutput.slice(0, 200),
      },
    }));
    setForm((prev) => ({
      ...prev,
      testCases: prev.testCases.map((tc) =>
        tc.id === testId ? { ...tc, input: nextInput, expectedOutput: nextOutput } : tc
      ),
    }));
  };

  const handleLoadTest = async (testId: string) => {
    if (!editingId) return;
    const session = openSessionRef.current;
    setLoadingTestIds((prev) => new Set(prev).add(testId));
    setTestLoadErrors((prev) => {
      const next = { ...prev };
      delete next[testId];
      return next;
    });
    try {
      const fetched = await questionsApi.getTestCase(editingId, testId);
      if (openSessionRef.current !== session) return;
      applyFetchedTest(testId, fetched.input, fetched.expectedOutput, fetched.stored);
    } catch (err: unknown) {
      if (openSessionRef.current !== session) return;
      setTestLoadErrors((prev) => ({
        ...prev,
        [testId]: err instanceof Error ? err.message : "Failed to load test case text.",
      }));
    } finally {
      if (openSessionRef.current === session) {
        setLoadingTestIds((prev) => {
          const next = new Set(prev);
          next.delete(testId);
          return next;
        });
      }
    }
  };

  const handleReplaceUnloadedTest = async (
    testId: string,
    field: "input" | "expectedOutput",
    value: string
  ) => {
    if (!editingId) return;
    const session = openSessionRef.current;
    setLoadingTestIds((prev) => new Set(prev).add(testId));
    setTestLoadErrors((prev) => {
      const next = { ...prev };
      delete next[testId];
      return next;
    });
    try {
      // Load the other field from the server so replacing one side never wipes the other.
      const fetched = await questionsApi.getTestCase(editingId, testId);
      if (openSessionRef.current !== session) return;
      applyFetchedTest(testId, fetched.input, fetched.expectedOutput, fetched.stored, {
        field,
        value,
      });
    } catch (err: unknown) {
      if (openSessionRef.current !== session) return;
      setTestLoadErrors((prev) => ({
        ...prev,
        [testId]:
          err instanceof Error
            ? `Could not load the other side of this test before replacing: ${err.message}`
            : "Could not load the other side of this test before replacing.",
      }));
    } finally {
      if (openSessionRef.current === session) {
        setLoadingTestIds((prev) => {
          const next = new Set(prev);
          next.delete(testId);
          return next;
        });
      }
    }
  };

  const unloadedIds = useMemo(
    () =>
      form.testCases
        .filter((tc) => testMeta[tc.id] && !testMeta[tc.id].loaded)
        .map((tc) => tc.id),
    [form.testCases, testMeta]
  );

  const handleLoadAllTests = async () => {
    if (!editingId || unloadedIds.length === 0) return;
    const session = openSessionRef.current;
    setLoadingAllTests(true);
    setLoadAllError(null);
    try {
      const results = await Promise.all(
        unloadedIds.map((id) => questionsApi.getTestCase(editingId, id))
      );
      if (openSessionRef.current !== session) return;
      for (const fetched of results) {
        applyFetchedTest(fetched.id, fetched.input, fetched.expectedOutput, fetched.stored);
      }
    } catch (err: unknown) {
      if (openSessionRef.current !== session) return;
      setLoadAllError(err instanceof Error ? err.message : "Failed to load all test cases.");
    } finally {
      if (openSessionRef.current === session) {
        setLoadingAllTests(false);
      }
    }
  };

  const handleApplyParsedJson = (
    nextForm: QuestionFormData,
    preservedUnloadedIds: ReadonlySet<string>
  ) => {
    setForm(nextForm);
    setTestMeta((prev) => {
      const next: Record<string, EditorTestCaseMeta> = {};
      for (const tc of nextForm.testCases) {
        const existing = prev[tc.id];
        if (existing && preservedUnloadedIds.has(tc.id)) {
          next[tc.id] = { ...existing, loaded: false };
        } else if (existing) {
          next[tc.id] = {
            ...existing,
            loaded: true,
            inputChars: tc.input.length,
            expectedOutputChars: tc.expectedOutput.length,
          };
        }
      }
      return next;
    });
    setActiveTab("basic");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setConflictError(null);

    if (!form.title.trim()) {
      setFormError("Question title is required.");
      setActiveTab("basic");
      return;
    }
    if (!form.slug.trim()) {
      setFormError("URL slug is required.");
      setActiveTab("basic");
      return;
    }
    if (!form.statement.trim()) {
      setFormError("Problem statement description is required.");
      setActiveTab("statement");
      return;
    }
    if (!form.testCases || form.testCases.length === 0) {
      setFormError("At least one test case must be defined for evaluation.");
      setActiveTab("testcases");
      return;
    }
    if (hasLimitError(form, initialData)) {
      setFormError("Some limits are not valid. They are marked below.");
      setActiveTab("limits");
      return;
    }

    const normalized = withExecutionLimits(form, initialData);
    let updatePayload: QuestionUpdatePayload | undefined;
    if (mode === "edit") {
      const editedSnapshots: EditedTestSnapshot[] = normalized.testCases.map((tc) => ({
        id: tc.id,
        visibility: tc.visibility,
        enabled: tc.enabled,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        loaded: testMeta[tc.id]?.loaded !== false,
      }));
      updatePayload = {
        ...normalized,
        testCases: testsToSend(savedSnapshots, editedSnapshots),
        version: savedVersion ?? undefined,
      };
    }

    try {
      await onSubmit(normalized, updatePayload);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 409 && mode === "edit") {
        setConflictError(err.message || "Somebody else changed this question. Please reload it.");
        return;
      }
      setFormError(
        err instanceof Error
          ? err.message
          : "Failed to save question. Check server logs or connection."
      );
    }
  };

  const tabs: Array<{ id: QuestionModalTab; label: string; icon: typeof Sliders }> = [
    { id: "basic", label: "Basic Info", icon: Sliders },
    { id: "statement", label: "Statement & Examples", icon: FileCode },
    { id: "testcases", label: `Test Cases (${form.testCases.length})`, icon: Layers },
    { id: "limits", label: "Limits", icon: Sparkles },
    { id: "starter", label: "I/O & Starter", icon: Code2 },
    { id: "solutions", label: "Solutions", icon: Lightbulb },
    { id: "json", label: "Raw JSON", icon: FileJson },
  ];

  const modalTitle =
    mode === "create"
      ? "Create New Challenge"
      : loadingDetails
        ? "Loading Challenge..."
        : `Edit Challenge: ${form.title || "Untitled"}`;

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      size="xl"
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      title={modalTitle}
      subtitle="Configure problem statements, examples, test cases, starter code, and execution limits."
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            type="submit"
            form={formId}
            loading={saving}
            disabled={loadingDetails || Boolean(loadError)}
          >
            {mode === "create" ? "Create Challenge" : "Save Changes"}
          </Button>
        </>
      }
    >
      {loadingDetails ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
          <p className="text-xs font-medium text-[var(--muted)]">
            Fetching problem details and test case summaries...
          </p>
        </div>
      ) : loadError ? (
        <div className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-4 text-xs text-[var(--hard)] flex items-center gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center gap-1 border-b border-[var(--border)] overflow-x-auto no-scrollbar pb-0.5">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer",
                    isActive
                      ? "border-[var(--accent)] text-[var(--accent)] font-semibold"
                      : "border-transparent text-[var(--muted)] hover:text-[var(--ink)]"
                  )}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {conflictError && (
            <div className="rounded-xl border border-[var(--medium)]/40 bg-[var(--medium-bg)] p-3 text-xs text-[var(--medium)] flex flex-wrap items-center justify-between gap-2.5">
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  {conflictError} Your edits are still here.
                </span>
              </span>
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                onClick={onReloadLatest}
              >
                Load new version
              </Button>
            </div>
          )}

          {formError && (
            <div className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-3 text-xs text-[var(--hard)] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <form id={formId} onSubmit={handleSubmit}>
            {activeTab === "basic" && (
              <BasicInfoTab form={form} modalMode={mode} onUpdate={updateForm} />
            )}
            {activeTab === "statement" && (
              <StatementExamplesTab form={form} onUpdate={updateForm} />
            )}
            {activeTab === "testcases" && (
              <TestCasesTab
                form={form}
                testMeta={mode === "edit" ? testMeta : undefined}
                loadingTestIds={loadingTestIds}
                testLoadErrors={testLoadErrors}
                onLoadTest={mode === "edit" ? handleLoadTest : undefined}
                onReplaceUnloadedTest={
                  mode === "edit" ? (id, field, val) => void handleReplaceUnloadedTest(id, field, val) : undefined
                }
                onUpdate={updateForm}
              />
            )}
            {activeTab === "limits" && (
              <LimitsLanguagesTab form={form} opened={initialData} onUpdate={updateForm} />
            )}
            {activeTab === "starter" && (
              <IoSchemaStarterTab
                form={form}
                onUpdate={updateForm}
                onError={(msg) => setFormError(msg)}
              />
            )}
            {activeTab === "solutions" && (
              <SolutionsView solutions={form.solutions ?? []} language="python" />
            )}
            {activeTab === "json" && (
              <RawJsonTab
                form={form}
                testMeta={mode === "edit" ? testMeta : undefined}
                loadingAllTests={loadingAllTests}
                loadAllError={loadAllError}
                onLoadAllTests={mode === "edit" ? handleLoadAllTests : undefined}
                onApplyParsedForm={handleApplyParsedJson}
              />
            )}
          </form>
        </div>
      )}
    </Modal>
  );
};
