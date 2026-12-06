"use client";

import React from "react";
import { Loader2, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import type { CandidateSubmissionItem } from "@/types/contest";
import { CodeInspectorTab } from "./CodeInspectorTab";
import { McqReviewTab } from "./McqReviewTab";
import { OverviewTab } from "./OverviewTab";
import { ProctoringTab } from "./ProctoringTab";

export type InspectionTab = "overview" | "proctoring" | "mcq" | "coding";

export interface CandidateInspectionModalProps {
  student: CandidateSubmissionItem | null;
  activeTab: InspectionTab;
  loadingDetail: boolean;
  resetting: boolean;
  formatDuration: (seconds: number) => string;
  onTabChange: (tab: InspectionTab) => void;
  onClose: () => void;
  onRequestReset: (student: CandidateSubmissionItem) => void;
}

export const CandidateInspectionModal: React.FC<CandidateInspectionModalProps> = ({
  student,
  activeTab,
  loadingDetail,
  resetting,
  formatDuration,
  onTabChange,
  onClose,
  onRequestReset,
}) => {
  const violations = student?.proctoring?.violationsLog || [];
  const mcqs = student?.mcqBreakdown || [];
  const coding = student?.codingBreakdown || [];

  const tabs: Array<{ id: InspectionTab; label: string }> = [
    { id: "overview", label: "Overview & Scores" },
    { id: "proctoring", label: `Proctoring Log (${violations.length})` },
    { id: "mcq", label: `MCQ Solutions (${mcqs.length})` },
    { id: "coding", label: `Code Inspector (${coding.length})` },
  ];

  return (
    <Modal
      open={Boolean(student)}
      onClose={onClose}
      size="xl"
      title={
        student ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pr-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[var(--accent)] text-[var(--accent-ink)] font-bold flex items-center justify-center text-sm shrink-0">
                {student.studentName?.charAt(0).toUpperCase() ||
                  student.studentEmail?.charAt(0).toUpperCase() ||
                  "S"}
              </div>
              <div className="min-w-0">
                <div className="font-bold text-base text-[var(--ink)] truncate">
                  {student.studentName || "Candidate Dossier"}
                </div>
                <div className="text-xs font-mono text-[var(--muted)] truncate">
                  {student.studentEmail} · ID: {student.studentId}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="info" className="font-mono font-bold">
                Total: {student.totalScore} pts ({student.percentage}%)
              </Badge>
              <Button
                variant="danger"
                size="xs"
                loading={resetting}
                leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                onClick={() => onRequestReset(student)}
              >
                Reset Data
              </Button>
            </div>
          </div>
        ) : null
      }
    >
      {student && (
        <div className="space-y-5">
          <div
            role="tablist"
            aria-label="Candidate inspection sections"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-3 border-b border-[var(--border)]"
          >
            {tabs.map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => onTabChange(tab.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isActive
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)] hover:text-[var(--ink)]"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {loadingDetail ? (
            <div className="py-20 flex flex-col items-center justify-center text-xs text-[var(--muted)] gap-3">
              <Loader2 className="w-7 h-7 animate-spin text-[var(--accent)]" />
              <span className="font-semibold text-sm text-[var(--ink)]">
                Loading candidate submission dossier...
              </span>
              <span className="text-[11px]">
                Fetching candidate code, test cases, and telemetry from database
              </span>
            </div>
          ) : (
            <>
              {activeTab === "overview" && (
                <OverviewTab student={student} formatDuration={formatDuration} />
              )}
              {activeTab === "proctoring" && (
                <ProctoringTab violations={violations} />
              )}
              {activeTab === "mcq" && <McqReviewTab items={mcqs} />}
              {activeTab === "coding" && (
                <CodeInspectorTab
                  problems={coding}
                  codingState={student.codingState}
                />
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
};
