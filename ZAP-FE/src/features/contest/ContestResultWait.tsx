import React from "react";
import { CheckCircle2, Loader2 } from "lucide-react";

/** Shown for at most 30 seconds after the finish, while the last code is still running. */
export const ContestResultWait: React.FC = () => (
  <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex items-center justify-center p-4">
    <div role="status" className="max-w-md w-full bg-[var(--bg-elevated)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 text-center space-y-5 shadow-2xl">
      <div className="w-14 h-14 rounded-full bg-[var(--easy-bg)] text-[var(--easy)] mx-auto flex items-center justify-center">
        <CheckCircle2 className="w-7 h-7" />
      </div>
      <div className="space-y-1.5">
        <h1 className="text-lg font-bold">Your contest is submitted. We are checking your last code.</h1>
        <p className="text-xs text-[var(--muted)] leading-relaxed">
          Your scorecard opens in 30 seconds at the latest. You do not need to do anything, and you can close this page at any time.
        </p>
      </div>
      <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)] mx-auto" aria-hidden />
    </div>
  </div>
);
