"use client";

import React, { useEffect, useId, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  FileJson,
  FileText,
  Loader2,
  Sliders,
} from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import { EMPTY_MCQ_FORM, type MCQFormData } from "@/types/mcq";
import { DetailsTab } from "./DetailsTab";
import { ContentTab } from "./ContentTab";
import { OptionsTab } from "./OptionsTab";
import { JsonTab } from "./JsonTab";

export type McqModalTab = "details" | "content" | "options" | "json";

export interface McqEditorModalProps {
  open: boolean;
  mode: "create" | "edit";
  initialData: MCQFormData;
  loadingDetails: boolean;
  loadError: string | null;
  saving: boolean;
  onClose: () => void;
  onSubmit: (data: MCQFormData) => Promise<void>;
}

export const McqEditorModal: React.FC<McqEditorModalProps> = ({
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
  const [activeTab, setActiveTab] = useState<McqModalTab>("details");
  const [form, setForm] = useState<MCQFormData>(EMPTY_MCQ_FORM);
  const [jsonText, setJsonText] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(initialData);
    setJsonText(JSON.stringify(initialData, null, 2));
    setActiveTab("details");
    setFormError(null);
  }, [open, initialData]);

  const updateForm = <K extends keyof MCQFormData>(
    key: K,
    value: MCQFormData[K]
  ) => {
    setForm((prev) => {
      const next = { ...prev, [key]: value };
      return next;
    });
  };

  const handleTabChange = (tab: McqModalTab) => {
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
      setActiveTab("details");
      return;
    }
    if (!form.statement.trim()) {
      setFormError("Question statement is required.");
      setActiveTab("content");
      return;
    }
    if (!form.options || form.options.length < 2) {
      setFormError("At least 2 options must be provided.");
      setActiveTab("options");
      return;
    }
    if (!form.options.some((opt) => opt.isCorrect)) {
      setFormError("At least one option must be marked as the correct answer.");
      setActiveTab("options");
      return;
    }

    try {
      await onSubmit(form);
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : "Failed to save question."
      );
    }
  };

  const tabs: Array<{ id: McqModalTab; label: string; icon: typeof Sliders }> = [
    { id: "details", label: "1. Basic Details", icon: Sliders },
    { id: "content", label: "2. Question Content", icon: FileText },
    {
      id: "options",
      label: `3. Options & Answers (${form.options.length})`,
      icon: CheckCircle2,
    },
    { id: "json", label: "Raw JSON", icon: FileJson },
  ];

  const modalTitle =
    mode === "create"
      ? "Create New MCQ Question"
      : loadingDetails
        ? "Loading MCQ Question..."
        : `Edit MCQ: ${form.title || "Untitled"}`;

  return (
    <Modal
      open={open}
      onClose={saving ? () => {} : onClose}
      size="xl"
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      title={modalTitle}
      subtitle="Configure statement, category, difficulty, rich options, and answer keys."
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
            {mode === "create" ? "Create MCQ" : "Save Changes"}
          </Button>
        </>
      }
    >
      {loadingDetails ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3 text-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
          <p className="text-xs font-medium text-[var(--muted)]">
            Fetching full MCQ question and answer options...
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
            {activeTab === "details" && (
              <DetailsTab form={form} onUpdate={updateForm} />
            )}
            {activeTab === "content" && (
              <ContentTab form={form} onUpdate={updateForm} />
            )}
            {activeTab === "options" && (
              <OptionsTab form={form} onUpdate={updateForm} />
            )}
            {activeTab === "json" && (
              <JsonTab
                jsonText={jsonText}
                onChangeJsonText={setJsonText}
                onApplyParsedForm={(nextForm) => {
                  setForm(nextForm);
                  setJsonText(JSON.stringify(nextForm, null, 2));
                  setActiveTab("details");
                }}
              />
            )}
          </form>
        </div>
      )}
    </Modal>
  );
};
