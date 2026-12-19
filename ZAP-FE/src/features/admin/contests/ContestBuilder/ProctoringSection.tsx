"use client";

import React from "react";
import { ShieldAlert } from "lucide-react";
import type { ProctoringConfig } from "@/types/contest";

export interface ProctoringSectionProps {
  config: ProctoringConfig;
  onChange: (next: ProctoringConfig) => void;
}

interface ToggleOption {
  key: keyof ProctoringConfig;
  label: string;
  description: string;
}

const PROCTORING_OPTIONS: ToggleOption[] = [
  {
    key: "tabSwitchEnabled",
    label: "Tab Switches",
    description: "Detect & log tab switching and window blur events.",
  },
  {
    key: "copyPasteInterceptionEnabled",
    label: "Copy-Paste Interception",
    description: "Block copy, cut, paste, and right-click context menu.",
  },
  {
    key: "fullscreenExitEnabled",
    label: "Fullscreen Exit",
    description: "Enforce fullscreen mode and lock content on exit.",
  },
  {
    key: "onScreenKeyboardEnabled",
    label: "On-Screen Keyboard",
    description: "Show a mouse-clickable coding keypad in the contest compiler.",
  },
  {
    key: "syntaxHelperEnabled",
    label: "Syntax Helper",
    description: "Show a language-specific syntax reference tab and quick help button in the contest compiler.",
  },
];

export const ProctoringSection: React.FC<ProctoringSectionProps> = ({
  config,
  onChange,
}) => {
  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
        <h2 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-[var(--accent)]" />
          <span>Proctoring &amp; Integrity Controls</span>
        </h2>
        <span className="text-[11px] text-[var(--muted)]">
          Applied per contest · Locked once candidates start
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        {PROCTORING_OPTIONS.map((opt) => {
          const checked = Boolean(config[opt.key]);
          return (
            <label
              key={opt.key}
              className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 hover:border-[var(--border-strong)] transition-colors flex items-start gap-3 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={(e) =>
                  onChange({
                    ...config,
                    [opt.key]: e.target.checked,
                  })
                }
                className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)] cursor-pointer"
              />
              <div>
                <span className="block text-xs font-semibold text-[var(--ink)]">
                  {opt.label}
                </span>
                <span className="block text-[11px] text-[var(--muted)] mt-0.5 leading-snug">
                  {opt.description}
                </span>
              </div>
            </label>
          );
        })}
      </div>
    </section>
  );
};
