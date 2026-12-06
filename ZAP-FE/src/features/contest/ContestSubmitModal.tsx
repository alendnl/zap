"use client";

import React from "react";
import { Send } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { formatContestTimer } from "./hooks/useContestTimer";

export interface ContestSubmitModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  isSubmitting: boolean;
  mcqTotal: number;
  mcqAnswered: number;
  mcqReviewCount: number;
  codingTotal: number;
  codingSolved: number;
  secondsRemaining: number;
}

export const ContestSubmitModal: React.FC<ContestSubmitModalProps> = ({
  open,
  onClose,
  onConfirm,
  isSubmitting,
  mcqTotal,
  mcqAnswered,
  mcqReviewCount,
  codingTotal,
  codingSolved,
  secondsRemaining,
}) => {
  return (
    <Modal
      open={open}
      onClose={isSubmitting ? () => {} : onClose}
      size="md"
      closeOnBackdrop={!isSubmitting}
      closeOnEscape={!isSubmitting}
      title={
        <div className="flex items-center gap-2">
          <Send className="w-4 h-4 text-[var(--accent)]" />
          <span>Confirm Contest Submission</span>
        </div>
      }
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={isSubmitting}>
            Keep Working
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={isSubmitting}
            onClick={onConfirm}
            leftIcon={<Send className="w-3.5 h-3.5" />}
          >
            Confirm Final Submit
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-xs text-[var(--muted)] leading-relaxed">
          Review your progress before finalizing. Under single-attempt rules, your answers and code are locked immediately upon submission.
        </p>

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          {mcqTotal > 0 && (
            <>
              <div className="p-3 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
                <span className="text-[10px] text-[var(--subtle)] uppercase font-mono">
                  MCQs Answered
                </span>
                <div className="text-lg font-bold font-mono text-[var(--ink)] mt-0.5 tabular-nums">
                  {mcqAnswered}{" "}
                  <span className="text-xs text-[var(--muted)]">/ {mcqTotal}</span>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
                <span className="text-[10px] text-[var(--subtle)] uppercase font-mono">
                  Marked for Review
                </span>
                <div className="text-lg font-bold font-mono text-[var(--med)] mt-0.5 tabular-nums">
                  {mcqReviewCount}
                </div>
              </div>
            </>
          )}

          {codingTotal > 0 && (
            <div className="p-3 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
              <span className="text-[10px] text-[var(--subtle)] uppercase font-mono">
                Coding Solved
              </span>
              <div className="text-lg font-bold font-mono text-[var(--easy)] mt-0.5 tabular-nums">
                {codingSolved}{" "}
                <span className="text-xs text-[var(--muted)]">/ {codingTotal}</span>
              </div>
            </div>
          )}

          <div className="p-3 rounded-xl bg-[var(--inset)] border border-[var(--border)]">
            <span className="text-[10px] text-[var(--subtle)] uppercase font-mono">
              Time Remaining
            </span>
            <div className="text-lg font-bold font-mono text-[var(--accent)] mt-0.5 tabular-nums">
              {formatContestTimer(secondsRemaining)}
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};
