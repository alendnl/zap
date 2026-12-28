"use client";

import React from "react";
import { cn } from "@/lib/cn";

export interface KpiMetricItem {
  id: string;
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tone?: "default" | "accent" | "easy" | "medium" | "hard";
  onClick?: () => void;
  active?: boolean;
}

export interface KpiStripProps {
  items: KpiMetricItem[];
  columns?: 3 | 4 | 5 | 6;
  calculatedAt?: string | null;
  className?: string;
}

function formatStaleNotice(calculatedAt?: string | null): string | null {
  if (!calculatedAt) return null;
  const ts = new Date(calculatedAt).getTime();
  if (Number.isNaN(ts)) return null;
  const ageMinutes = Math.floor((Date.now() - ts) / 60_000);
  if (ageMinutes < 1) return null;
  const timeLabel = new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `Numbers as of ${timeLabel} (${ageMinutes} min ago)`;
}

const TONE_VALUE_CLASS: Record<NonNullable<KpiMetricItem["tone"]>, string> = {
  default: "text-[var(--ink)]",
  accent: "text-[var(--accent)]",
  easy: "text-[var(--easy)]",
  medium: "text-[var(--med)]",
  hard: "text-[var(--hard)]",
};

const COL_CLASSES: Record<NonNullable<KpiStripProps["columns"]>, string> = {
  3: "grid-cols-1 sm:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-4",
  5: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-5",
  6: "grid-cols-2 sm:grid-cols-3 lg:grid-cols-6",
};

export const KpiStrip: React.FC<KpiStripProps> = ({
  items,
  columns = 4,
  calculatedAt,
  className,
}) => {
  const staleNotice = formatStaleNotice(calculatedAt);
  return (
    <div className={cn("space-y-1.5", className)}>
      <div className={cn("grid gap-3", COL_CLASSES[columns])}>
        {items.map((item) => {
          const toneClass = TONE_VALUE_CLASS[item.tone ?? "default"];
          const cardClasses = cn(
            "rounded-xl border bg-[var(--surface)] px-4 py-3.5 text-left transition-colors",
            item.active
              ? "border-[var(--accent)] bg-[var(--accent-soft)]"
              : "border-[var(--border)]",
            item.onClick &&
              "cursor-pointer hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)]"
          );

          const body = (
            <>
              <p className="text-xs font-medium text-[var(--muted)] truncate">
                {item.label}
              </p>
              <div
                className={cn(
                  "mt-1 text-2xl font-bold tracking-tight tabular-nums",
                  toneClass
                )}
              >
                {item.value}
              </div>
              {item.hint && (
                <p className="mt-1 text-[11px] text-[var(--subtle)] truncate">
                  {item.hint}
                </p>
              )}
            </>
          );

          if (item.onClick) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                aria-pressed={item.active}
                className={cardClasses}
              >
                {body}
              </button>
            );
          }

          return (
            <div key={item.id} className={cardClasses}>
              {body}
            </div>
          );
        })}
      </div>
      {staleNotice && (
        <p className="text-right text-[11px] text-[var(--subtle)] tabular-nums">
          {staleNotice}
        </p>
      )}
    </div>
  );
};
