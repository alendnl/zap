"use client";

import React, { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  RefreshCw,
  Zap,
} from "lucide-react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/Button";
import { ApiError } from "@/lib/apiClient";
import { cn } from "@/lib/cn";
import { authApi, clearStoredSession } from "@/services/authApi";

type ResetStep = "email" | "code";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SENT_MESSAGE =
  "If there is an account with this email, we have sent a 6-digit code. Please also look in the spam folder.";
const DEAD_CODE_MESSAGE =
  "This code does not work any more. Please ask for a new one.";

const INPUT_CLASS =
  "w-full h-10 rounded-xl border border-[var(--border)] bg-[var(--inset)] pl-10 pr-3 text-sm sm:text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] transition-colors focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]";
const LABEL_CLASS = "block text-xs font-medium text-[var(--ink)] mb-1.5";

function formatClock(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function readTriesLeft(err: ApiError): number | null {
  if (err.body && typeof err.body === "object" && "triesLeft" in err.body) {
    const val = (err.body as { triesLeft?: unknown }).triesLeft;
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return null;
}

function describeCodeError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 0) {
      return "Could not reach the server. Check your internet connection and try again.";
    }
    if (err.status === 422 || err.status === 429 || err.status === 503) {
      return err.message;
    }
    return err.message || "Could not send a reset code. Please try again.";
  }
  return err instanceof Error ? err.message : "Could not send a reset code. Please try again.";
}

export const ForgotPasswordView: React.FC = () => {
  const router = useRouter();
  const baseId = useId();
  const emailId = `${baseId}-email`;
  const codeId = `${baseId}-code`;
  const passwordId = `${baseId}-new-password`;
  const confirmId = `${baseId}-confirm-password`;

  // All reset state lives in memory only; reloading returns to step 1.
  const [step, setStep] = useState<ResetStep>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [validSecondsLeft, setValidSecondsLeft] = useState(0);
  const [resendSecondsLeft, setResendSecondsLeft] = useState(0);
  const [codeDead, setCodeDead] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (step !== "code") return undefined;
    if (validSecondsLeft <= 0 && resendSecondsLeft <= 0) return undefined;
    const timer = setInterval(() => {
      setValidSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
      setResendSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [step, validSecondsLeft > 0, resendSecondsLeft > 0]);

  const sendCode = useCallback(async () => {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !EMAIL_PATTERN.test(cleanEmail)) {
      setError("Please enter a valid email address.");
      return;
    }

    setSendingCode(true);
    setError(null);
    try {
      const res = await authApi.requestPasswordCode(cleanEmail);
      setEmail(cleanEmail);
      setStep("code");
      setCodeDead(false);
      setValidSecondsLeft(res.validSeconds ?? 300);
      setResendSecondsLeft(res.resendSeconds ?? 60);
    } catch (err: unknown) {
      if (err instanceof ApiError && err.status === 429 && err.retryAfter !== null) {
        setResendSecondsLeft(Math.max(1, Math.ceil(err.retryAfter)));
      }
      setError(describeCodeError(err));
    } finally {
      setSendingCode(false);
    }
  }, [email]);

  const handleRequestSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    void sendCode();
  };

  const handleCodeChange = (raw: string) => {
    // Allow pasting "123 456" while storing digits cleanly.
    const cleaned = raw.replace(/\s+/g, "").replace(/\D/g, "").slice(0, 6);
    setCode(cleaned);
  };

  const handleResetSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);

    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(cleanCode)) {
      setError("Please enter the 6-digit code from your email.");
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 100) {
      setError("Password must be between 8 and 100 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The two passwords do not match.");
      return;
    }

    setSubmitting(true);
    try {
      await authApi.resetPassword({
        email: cleanEmail,
        code: cleanCode,
        newPassword,
      });
      clearStoredSession();
      router.replace(`/login?reset=1&email=${encodeURIComponent(cleanEmail)}`);
    } catch (err: unknown) {
      if (err instanceof ApiError) {
        if (err.status === 0) {
          setError("Could not reach the server. Check your internet connection and try again.");
          return;
        }
        const triesLeft = readTriesLeft(err);
        if (err.status === 400 && triesLeft === 0) {
          setCodeDead(true);
          setError(err.message || DEAD_CODE_MESSAGE);
          return;
        }
        setError(err.message || "Could not change your password. Please try again.");
        return;
      }
      setError(err instanceof Error ? err.message : "Could not change your password. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex flex-col justify-between px-5 py-6 sm:px-10 sm:py-8">
      <header className="flex items-center justify-between max-w-4xl w-full mx-auto">
        <Link href="/login" className="flex items-center gap-2.5">
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-ink)]">
            <Zap className="w-4 h-4 fill-current" />
          </span>
          <span className="text-base font-bold tracking-tight text-[var(--ink)]">ZAP</span>
        </Link>
        <ThemeToggle />
      </header>

      <main className="mx-auto my-auto w-full max-w-[420px] py-8">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-7 space-y-5">
          <div className="space-y-1.5">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--muted)] hover:text-[var(--ink)] transition-colors mb-2"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to sign in</span>
            </Link>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--ink)]">
              {step === "email" ? "Reset your password" : "Enter your reset code"}
            </h1>
            <p className="text-xs text-[var(--muted)] leading-relaxed">
              {step === "email"
                ? "Enter the email address of your account. We will send a 6-digit code if it exists."
                : "Enter the 6-digit code and choose a new password (8 to 100 characters)."}
            </p>
          </div>

          {step === "code" && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-xl border border-[var(--easy)]/30 bg-[var(--easy-bg)] px-3.5 py-2.5 text-xs text-[var(--easy)]"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{SENT_MESSAGE}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              aria-live="polite"
              className="space-y-2 rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-3.5 py-2.5 text-xs text-[var(--hard)]"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{error}</span>
              </div>
              {step === "code" && codeDead && (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  loading={sendingCode}
                  disabled={resendSecondsLeft > 0}
                  onClick={() => void sendCode()}
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                >
                  {resendSecondsLeft > 0
                    ? `Ask for a new code (${resendSecondsLeft}s)`
                    : "Ask for a new code"}
                </Button>
              )}
            </div>
          )}

          {step === "email" ? (
            <form onSubmit={handleRequestSubmit} className="space-y-4" noValidate>
              <div>
                <label htmlFor={emailId} className={LABEL_CLASS}>
                  Email Address <span className="text-[var(--hard)]">*</span>
                </label>
                <div className="relative">
                  <Mail
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
                  />
                  <input
                    id={emailId}
                    name="email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="student@college.edu or name@gmail.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={sendingCode}
                rightIcon={!sendingCode ? <ArrowRight className="w-4 h-4" /> : undefined}
                className="w-full rounded-xl text-xs font-semibold"
              >
                {sendingCode ? "Sending code…" : "Send code"}
              </Button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleResetSubmit(e)} className="space-y-4" noValidate>
              <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--inset)] px-3 py-2 text-[11px]">
                <span className="truncate text-[var(--muted)]">
                  Sent to <strong className="text-[var(--ink)]">{email}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setStep("email");
                    setError(null);
                    setCodeDead(false);
                  }}
                  className="shrink-0 font-semibold text-[var(--accent)] hover:underline cursor-pointer"
                >
                  Change email
                </button>
              </div>

              <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                <span className="inline-flex items-center gap-1.5 tabular-nums">
                  <Clock className="w-3.5 h-3.5 text-[var(--accent)]" />
                  {validSecondsLeft > 0
                    ? `Code works for ${formatClock(validSecondsLeft)}`
                    : "Code expired"}
                </span>
                <button
                  type="button"
                  disabled={resendSecondsLeft > 0 || sendingCode}
                  onClick={() => void sendCode()}
                  className={cn(
                    "font-semibold tabular-nums",
                    resendSecondsLeft > 0 || sendingCode
                      ? "text-[var(--subtle)] cursor-not-allowed"
                      : "text-[var(--accent)] hover:underline cursor-pointer"
                  )}
                >
                  {sendingCode
                    ? "Sending…"
                    : resendSecondsLeft > 0
                      ? `Send again (${resendSecondsLeft}s)`
                      : "Send again"}
                </button>
              </div>

              <div>
                <label htmlFor={codeId} className={LABEL_CLASS}>
                  6-digit Code <span className="text-[var(--hard)]">*</span>
                </label>
                <div className="relative">
                  <KeyRound
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
                  />
                  <input
                    id={codeId}
                    name="code"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    placeholder="123456"
                    value={code}
                    onChange={(e) => handleCodeChange(e.target.value)}
                    onPaste={(e) => {
                      const pasted = e.clipboardData.getData("text");
                      if (pasted) {
                        e.preventDefault();
                        handleCodeChange(pasted);
                      }
                    }}
                    className={cn(INPUT_CLASS, "font-mono tracking-[0.22em]")}
                  />
                </div>
              </div>

              <div>
                <label htmlFor={passwordId} className={LABEL_CLASS}>
                  New Password <span className="text-[var(--hard)]">*</span>
                </label>
                <div className="relative">
                  <Lock
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
                  />
                  <input
                    id={passwordId}
                    name="newPassword"
                    type={showPassword ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    placeholder="At least 8 characters"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className={cn(INPUT_CLASS, "pr-10")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--subtle)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <div>
                <label htmlFor={confirmId} className={LABEL_CLASS}>
                  New Password Again <span className="text-[var(--hard)]">*</span>
                </label>
                <div className="relative">
                  <Lock
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
                  />
                  <input
                    id={confirmId}
                    name="confirmPassword"
                    type={showConfirm ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    placeholder="Type the new password again"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className={cn(INPUT_CLASS, "pr-10")}
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirm((prev) => !prev)}
                    aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                    aria-pressed={showConfirm}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--subtle)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
                  >
                    {showConfirm ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
                disabled={codeDead}
                rightIcon={!submitting ? <ArrowRight className="w-4 h-4" /> : undefined}
                className="w-full rounded-xl text-xs font-semibold"
              >
                {submitting ? "Changing password…" : "Change password"}
              </Button>
            </form>
          )}
        </div>
      </main>

      <footer className="text-center text-[11px] text-[var(--subtle)]">
        <span>DSA, Screening &amp; Multi-Language Code Execution</span>
      </footer>
    </div>
  );
};
