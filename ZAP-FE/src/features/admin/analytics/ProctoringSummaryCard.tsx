"use client";

import React from "react";
import { AlertTriangle, EyeOff, Lock, ShieldAlert } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import type { ProctoringSummaryStats } from "@/types/contest";

export interface ProctoringSummaryCardProps {
  stats: ProctoringSummaryStats;
}

export const ProctoringSummaryCard: React.FC<ProctoringSummaryCardProps> = ({
  stats,
}) => {
  const rows = [
    {
      id: "tabs",
      label: "Tab Switches",
      hint: "Window blur & tab changes",
      count: stats.totalTabSwitches,
      icon: EyeOff,
      iconTone: "bg-[var(--info-bg)] text-[var(--info)] border-[var(--info)]/25",
      valueTone: "text-[var(--ink)]",
    },
    {
      id: "copy",
      label: "Copy/Paste Interceptions",
      hint: "Clipboard copy/cut/paste attempts",
      count: stats.totalCopyPasteAttempts,
      icon: AlertTriangle,
      iconTone: "bg-[var(--hard-bg)] text-[var(--hard)] border-[var(--hard)]/25",
      valueTone: "text-[var(--hard)]",
    },
    {
      id: "fullscreen",
      label: "Fullscreen Exits",
      hint: "Leaving fullscreen test mode",
      count: stats.totalFullscreenExits,
      icon: Lock,
      iconTone: "bg-[var(--med-bg)] text-[var(--med)] border-[var(--med)]/25",
      valueTone: "text-[var(--med)]",
    },
  ];

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 flex flex-col justify-between gap-4">
      <div>
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[var(--hard)]" />
            <h3 className="font-semibold text-sm text-[var(--ink)]">
              Integrity & Proctoring
            </h3>
          </div>
          <Badge variant="easy" className="font-mono font-semibold">
            {stats.cleanCandidatesCount} Clean
          </Badge>
        </div>

        <div className="space-y-2.5 pt-3">
          {rows.map((row) => {
            const Icon = row.icon;
            return (
              <div
                key={row.id}
                className="p-3 rounded-xl bg-[var(--inset)] border border-[var(--border)] flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${row.iconTone}`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--ink)] truncate">
                      {row.label}
                    </div>
                    <div className="text-[10px] text-[var(--muted)] truncate">
                      {row.hint}
                    </div>
                  </div>
                </div>
                <span
                  className={`text-lg font-bold font-mono tabular-nums shrink-0 ${row.valueTone}`}
                >
                  {row.count}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="pt-3 border-t border-[var(--border)] flex items-center justify-between text-xs text-[var(--muted)]">
        <span>High Risk Candidates (&gt;= 3 events)</span>
        <span className="font-bold font-mono text-[var(--hard)] tabular-nums">
          {stats.highRiskCandidatesCount} students
        </span>
      </div>
    </div>
  );
};
