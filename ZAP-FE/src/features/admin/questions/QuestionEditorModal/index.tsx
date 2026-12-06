"use client";

import React, { useEffect, useId, useState } from "react";
import {
  AlertTriangle,
  Code2,
  FileCode,
  FileJson,
  Layers,
  Loader2,
  Sliders,
  Sparkles,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { EMPTY_QUESTION_FORM, type QuestionFormData } from "@/types/question";
import { BasicInfoTab } from "./BasicInfoTab";
import { StatementExamplesTab } from "./StatementExamplesTab";
import { TestCasesTab } from "./TestCasesTab";
import { LimitsLanguagesTab } from "./LimitsLanguagesTab";
import { IoSchemaStarterTab } from "./IoSchemaStarterTab";
import { RawJsonTab } from "./RawJsonTab";

export type QuestionModalTab =
  | "basic"
  | "statement"
  | "testcases"
  | "limits"
  | "starter"
  | "json";

export interface QuestionEditorModalProps {
  open: boolean;
  mode: "create" | "edit";
  initialData: QuestionFormData;
  loadingDetails: boolean;
  loadError: string | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (data: QuestionFormData) => Promise<void>;
}

export const QuestionEditorModal: React.FC<QuestionEditorModalProps> = ({
  open,
  mode,
  initialData,
  loadingDetails,
  loadError,
  saving,
  onClose,
  onSubmit,
}) => {
  const formId = useId();
  const [activeTab, setActiveTab] = useState<QuestionModalTab>("basic");
  const [form, setForm] = useState<QuestionFormData>(EMPTY_QUESTION_FORM);
  const [jsonText, setJsonText] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(initialData);
    setJsonText(JSON.stringify(initialData, null, 2));
    setActiveTab("basic");
    setFormError(null);
  }, [open, initialData]);

  const updateForm = <K extends keyof QuestionFormData>(
    key: K,
    value: QuestionFormData[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleTabChange = (tab: QuestionModalTab) => {
    if (tab === "json") {
      setJsonText(JSON.stringify(form, null, 2));
    }
    setActiveTab(tab);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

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

    try {
      await onSubmit(form);
    } catch (err: unknown) {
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
    { id: "limits", label: "Limits & Languages", icon: Sparkles },
    { id: "starter", label: "I/O Schema & Starter", icon: Code2 },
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
            Fetching full problem details and hidden test cases...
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
                  onClick={() => handleTabChange(tab.id)}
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
              <TestCasesTab form={form} onUpdate={updateForm} />
            )}
            {activeTab === "limits" && (
              <LimitsLanguagesTab form={form} onUpdate={updateForm} />
            )}
            {activeTab === "starter" && (
              <IoSchemaStarterTab
                form={form}
                onUpdate={updateForm}
                onError={(msg) => setFormError(msg)}
              />
            )}
            {activeTab === "json" && (
              <RawJsonTab
                jsonText={jsonText}
                onChangeJsonText={setJsonText}
                onApplyParsedForm={(nextForm) => {
                  setForm(nextForm);
                  setJsonText(JSON.stringify(nextForm, null, 2));
                  setActiveTab("basic");
                }}
              />
            )}
          </form>
        </div>
      )}
    </Modal>
  );
};
