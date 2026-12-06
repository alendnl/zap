"use client";

import React from "react";
import { cn } from "@/lib/cn";

export interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
  compact?: boolean;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  compact = false,
  className,
}) => {
  return (
    <div
      className={cn(
        "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] text-center flex flex-col items-center justify-center",
        compact ? "px-4 py-8" : "px-6 py-12",
        className
      )}
    >
      {icon && (
        <div className="mb-3 w-10 h-10 rounded-xl bg-[var(--inset)] border border-[var(--border)] text-[var(--muted)] flex items-center justify-center">
          {icon}
        </div>
      )}
      <h3 className="text-sm font-semibold text-[var(--ink)]">{title}</h3>
      {description && (
        <p className="mt-1.5 max-w-md text-xs text-[var(--muted)] leading-relaxed">
          {description}
        </p>
      )}
      {action && <div className="mt-4 flex flex-wrap items-center justify-center gap-2">{action}</div>}
    </div>
  );
};
