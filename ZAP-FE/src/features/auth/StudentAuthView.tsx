"use client";

import React from "react";
import { CheckCircle2, Code2, ShieldCheck, Terminal, Zap } from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { SUPPORTED_LANGUAGES } from "@/config/languages";
import type { Student } from "@/types/auth";
import { AuthFormFields } from "./AuthFormFields";
import { useAuthForm, type AuthMode } from "./useAuthForm";

export interface StudentAuthViewProps {
  onSuccess: (student: Student) => void;
  intendedProblemSlug?: string | null;
  intendedProblemTitle?: string | null;
  initialMode?: AuthMode;
  initialEmail?: string;
  passwordChanged?: boolean;
}

const SAMPLE_PYTHON_LINES = [
  { num: "1", text: "class Solution:", tone: "text-[var(--ink)]" },
  {
    num: "2",
    text: "    def two_sum(self, nums: list[int], target: int) -> list[int]:",
    tone: "text-[var(--ink)]",
  },
  { num: "3", text: "        seen: dict[int, int] = {}", tone: "text-[var(--muted)]" },
  { num: "4", text: "        for i, num in enumerate(nums):", tone: "text-[var(--muted)]" },
  { num: "5", text: "            if target - num in seen:", tone: "text-[var(--ink)]" },
  { num: "6", text: "                return [seen[target - num], i]", tone: "text-[var(--accent)]" },
  { num: "7", text: "            seen[num] = i", tone: "text-[var(--muted)]" },
  { num: "8", text: "        return []", tone: "text-[var(--muted)]" },
];

export const StudentAuthView: React.FC<StudentAuthViewProps> = ({
  onSuccess,
  intendedProblemSlug,
  intendedProblemTitle,
  initialMode = "login",
  initialEmail = "",
  passwordChanged = false,
}) => {
  const form = useAuthForm({ initialMode, initialEmail, onSuccess });
  const isSignup = form.mode === "signup";

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] lg:grid lg:grid-cols-[1.08fr_0.92fr]">
      {/* Left Editorial Showcase (Desktop) */}
      <aside className="hidden lg:flex flex-col justify-between border-r border-[var(--border)] bg-[var(--bg-elevated)] px-12 py-10">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)]">
            <Zap className="w-4 h-4 fill-current" />
          </span>
          <span className="text-base font-bold tracking-tight text-[var(--ink)]">
            ZAP
          </span>
          <span className="ml-1 rounded-md border border-[var(--border)] bg-[var(--inset)] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            Judge &amp; Arena
          </span>
        </div>

        <div className="max-w-lg space-y-8 my-auto py-8">
          <div className="space-y-3">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-widest text-[var(--accent)]">
              Technical Interview &amp; Assessment Platform
            </p>
            <h1 className="text-3xl font-bold tracking-tight text-[var(--ink)] leading-tight">
              Write, validate, and benchmark solutions in isolated sandboxes.
            </h1>
            <p className="text-sm text-[var(--muted)] leading-relaxed">
              Practice algorithmic problems, test edge cases with real-time execution
              verdicts, and complete timed technical assessments with persistent progress.
            </p>
          </div>

          {/* Live Python Validation Preview */}
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-muted)] bg-[var(--inset)] px-4 py-2.5">
              <div className="flex items-center gap-2 font-mono text-[11px] text-[var(--muted)]">
                <Terminal className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>solution.py</span>
              </div>
              <span className="rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--subtle)]">
                Python 3.12
              </span>
            </div>

            <div className="bg-[var(--inset)] px-4 py-3.5 font-mono text-xs leading-relaxed">
              {SAMPLE_PYTHON_LINES.map((line) => (
                <div key={line.num} className="flex gap-4">
                  <span className="w-4 shrink-0 select-none text-right text-[var(--subtle)] tabular-nums">
                    {line.num}
                  </span>
                  <span className={`whitespace-pre ${line.tone}`}>{line.text}</span>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border-muted)] bg-[var(--surface)] px-4 py-2.5 text-xs">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--easy)] shrink-0" />
                <span className="font-semibold text-[var(--easy)]">Accepted</span>
                <span className="text-[var(--muted)]">· 3 / 3 sample cases</span>
              </div>
              <span className="font-mono text-[11px] text-[var(--muted)] tabular-nums">
                14 ms · 16.4 MB
              </span>
            </div>
          </div>

          {/* Supported Languages Strip */}
          <div className="space-y-2.5">
            <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-[var(--subtle)]">
              Supported Runtimes
            </p>
            <div className="flex flex-wrap gap-2">
              {SUPPORTED_LANGUAGES.map((lang) => (
                <span
                  key={lang.id}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs text-[var(--muted)]"
                >
                  <span className="font-mono text-[10px] font-semibold text-[var(--accent)]">
                    {lang.badge}
                  </span>
                  <span>{lang.label}</span>
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-[var(--subtle)]">
          <ShieldCheck className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <span>Isolated container execution · Hidden test-case evaluation</span>
        </div>
      </aside>

      {/* Right Unboxed Auth Canvas */}
      <main className="relative flex min-h-screen flex-col justify-between px-5 py-6 sm:px-10 sm:py-8">
        <div className="flex items-center justify-between lg:justify-end">
          <div className="flex items-center gap-2 lg:hidden">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)]">
              <Zap className="w-4 h-4 fill-current" />
            </span>
            <span className="text-base font-bold tracking-tight text-[var(--ink)]">
              ZAP
            </span>
          </div>
          <ThemeToggle />
        </div>

        <div className="mx-auto my-auto w-full max-w-[400px] py-6">
          <div className="mb-6 space-y-1.5">
            <h2 className="text-2xl font-bold tracking-tight text-[var(--ink)]">
              {isSignup ? "Create your student account" : "Welcome back"}
            </h2>
            <p className="text-xs text-[var(--muted)] leading-relaxed">
              {isSignup
                ? "Register once to track problem progress, submissions, and contest scorecards."
                : "Sign in with your student email or roll number to resume your workspace."}
            </p>
          </div>

          {passwordChanged && !isSignup && (
            <div
              role="status"
              className="mb-5 flex items-center gap-2.5 rounded-xl border border-[var(--easy)]/30 bg-[var(--easy-bg)] px-3.5 py-2.5 text-xs font-medium text-[var(--easy)]"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Your password was changed. Please sign in.</span>
            </div>
          )}

          {intendedProblemSlug && (
            <div className="mb-5 flex items-start gap-3 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5">
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)]">
                <Code2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--ink)] truncate">
                  Target Challenge: {intendedProblemTitle || intendedProblemSlug}
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--muted)]">
                  Sign in or register below to open this problem immediately.
                </p>
              </div>
            </div>
          )}

          <AuthFormFields form={form} />

          <p className="mt-6 text-center text-[11px] text-[var(--subtle)]">
            {isSignup ? "Already registered?" : "New to ZAP?"}{" "}
            <button
              type="button"
              onClick={() => form.switchMode(isSignup ? "login" : "signup")}
              className="font-semibold text-[var(--accent)] hover:underline cursor-pointer"
            >
              {isSignup ? "Sign in instead" : "Create an account"}
            </button>
          </p>
        </div>

        <div className="text-center lg:text-left text-[11px] text-[var(--subtle)]">
          <span>DSA, Screening &amp; Multi-Language Code Execution</span>
        </div>
      </main>
    </div>
  );
};
