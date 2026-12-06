"use client";

import React, { useEffect, useState } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { Modal } from "./Modal";
import { Button } from "./Button";

export type ConfirmDialogVariant = "danger" | "warning" | "default";

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void | Promise<void>;
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: ConfirmDialogVariant;
  loading?: boolean;
  requireTextMatch?: string;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "danger",
  loading = false,
  requireTextMatch,
}) => {
  const [typedText, setTypedText] = useState("");

  useEffect(() => {
    if (!open) setTypedText("");
  }, [open]);

  const matchesRequired =
    !requireTextMatch || typedText.trim() === requireTextMatch;

  const iconTone =
    variant === "danger"
      ? "bg-[var(--hard-bg)] text-[var(--hard)] border-[var(--hard)]/25"
      : variant === "warning"
        ? "bg-[var(--med-bg)] text-[var(--med)] border-[var(--med)]/25"
        : "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]";

  return (
    <Modal
      open={open}
      onClose={loading ? () => {} : onClose}
      size="sm"
      closeOnBackdrop={!loading}
      closeOnEscape={!loading}
      hideCloseButton={loading}
      footer={
        <>
          <Button
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={loading}
          >
            {cancelLabel}
          </Button>
          <Button
            variant={variant === "danger" ? "danger" : "primary"}
            size="sm"
            loading={loading}
            disabled={!matchesRequired}
            onClick={() => void onConfirm()}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="flex items-start gap-3.5">
        <div
          className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconTone}`}
        >
          {variant === "default" ? (
            <Info className="w-5 h-5" />
          ) : (
            <AlertTriangle className="w-5 h-5" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold text-[var(--ink)]">{title}</h3>
          {description && (
            <div className="mt-1.5 text-xs text-[var(--muted)] leading-relaxed">
              {description}
            </div>
          )}

          {requireTextMatch && (
            <div className="mt-3">
              <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                Type <span className="font-mono text-[var(--ink)]">{requireTextMatch}</span> to confirm
              </label>
              <input
                type="text"
                value={typedText}
                onChange={(e) => setTypedText(e.target.value)}
                placeholder={requireTextMatch}
                className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs font-mono text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
              />
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
};
