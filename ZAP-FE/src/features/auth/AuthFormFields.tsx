"use client";

import React, { useId } from "react";
import {
  AlertCircle,
  ArrowRight,
  Building,
  Eye,
  EyeOff,
  IdCard,
  Lock,
  Mail,
  User,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { AuthMode, UseAuthFormResult } from "./useAuthForm";

export interface AuthFormFieldsProps {
  form: UseAuthFormResult;
  submitLabel?: string;
  showModeTabs?: boolean;
  compact?: boolean;
}

const INPUT_CLASS =
  "w-full h-10 rounded-xl border border-[var(--border)] bg-[var(--inset)] pl-10 pr-3 text-sm sm:text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] transition-colors focus:outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-soft)]";

const LABEL_CLASS = "block text-xs font-medium text-[var(--ink)] mb-1.5";

export const AuthFormFields: React.FC<AuthFormFieldsProps> = ({
  form,
  submitLabel,
  showModeTabs = true,
  compact = false,
}) => {
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const studentIdField = `${baseId}-student-id`;
  const collegeId = `${baseId}-college`;
  const emailId = `${baseId}-email`;
  const passwordId = `${baseId}-password`;

  const isSignup = form.mode === "signup";
  const resolvedSubmitLabel =
    submitLabel ??
    (isSignup ? "Create Student Account" : "Sign In & Enter Workspace");

  const renderModeTab = (targetMode: AuthMode, label: string) => {
    const active = form.mode === targetMode;
    return (
      <button
        type="button"
        onClick={() => form.switchMode(targetMode)}
        aria-pressed={active}
        className={cn(
          "py-2 text-xs font-medium rounded-lg transition-colors cursor-pointer",
          active
            ? "bg-[var(--surface)] text-[var(--ink)] font-semibold border border-[var(--border)] shadow-sm"
            : "text-[var(--muted)] hover:text-[var(--ink)] border border-transparent"
        )}
      >
        {label}
      </button>
    );
  };

  return (
    <div className={cn(compact ? "space-y-4" : "space-y-5")}>
      {showModeTabs && (
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl border border-[var(--border)] bg-[var(--inset)]">
          {renderModeTab("login", "Student Sign In")}
          {renderModeTab("signup", "Create Account")}
        </div>
      )}

      {form.error && (
        <div
          role="alert"
          aria-live="polite"
          className="flex items-start gap-2.5 rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-3.5 py-2.5 text-xs text-[var(--hard)]"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{form.error}</span>
        </div>
      )}

      <form onSubmit={(e) => void form.handleSubmit(e)} className="space-y-3.5" noValidate>
        {isSignup && (
          <>
            <div>
              <label htmlFor={nameId} className={LABEL_CLASS}>
                Full Name <span className="text-[var(--hard)]">*</span>
              </label>
              <div className="relative">
                <User
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
                />
                <input
                  id={nameId}
                  name="name"
                  type="text"
                  required
                  autoComplete="name"
                  placeholder="e.g. Alex Johnson"
                  value={form.name}
                  onChange={(e) => form.setName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <label htmlFor={studentIdField} className={LABEL_CLASS}>
                Student ID / Roll Number{" "}
                <span className="text-[var(--hard)]">*</span>
              </label>
              <div className="relative">
                <IdCard
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
                />
                <input
                  id={studentIdField}
                  name="studentId"
                  type="text"
                  required
                  autoComplete="off"
                  placeholder="e.g. 2024-CS-108"
                  value={form.studentId}
                  onChange={(e) => form.setStudentId(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div>
              <label htmlFor={collegeId} className={LABEL_CLASS}>
                College / University Name{" "}
                <span className="text-[var(--hard)]">*</span>
              </label>
              <div className="relative">
                <Building
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
                />
                <input
                  id={collegeId}
                  name="collegeName"
                  type="text"
                  required
                  autoComplete="organization"
                  placeholder="e.g. MIT / IIT Delhi"
                  value={form.collegeName}
                  onChange={(e) => form.setCollegeName(e.target.value)}
                  className={INPUT_CLASS}
                />
              </div>
            </div>
          </>
        )}

        <div>
          <label htmlFor={emailId} className={LABEL_CLASS}>
            {isSignup ? "Email Address" : "Email Address or Student ID"}{" "}
            <span className="text-[var(--hard)]">*</span>
          </label>
          <div className="relative">
            <Mail
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
            />
            <input
              id={emailId}
              name="email"
              type={isSignup ? "email" : "text"}
              required
              autoComplete={isSignup ? "email" : "username"}
              placeholder={
                isSignup
                  ? "student@college.edu"
                  : "student@college.edu or 2024-CS-108"
              }
              value={form.email}
              onChange={(e) => form.setEmail(e.target.value)}
              className={INPUT_CLASS}
            />
          </div>
        </div>

        <div>
          <label htmlFor={passwordId} className={LABEL_CLASS}>
            Password <span className="text-[var(--hard)]">*</span>
          </label>
          <div className="relative">
            <Lock
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--subtle)]"
            />
            <input
              id={passwordId}
              name="password"
              type={form.showPassword ? "text" : "password"}
              required
              autoComplete={isSignup ? "new-password" : "current-password"}
              placeholder="Enter your password"
              value={form.password}
              onChange={(e) => form.setPassword(e.target.value)}
              className={cn(INPUT_CLASS, "pr-10")}
            />
            <button
              type="button"
              onClick={form.toggleShowPassword}
              aria-label={form.showPassword ? "Hide password" : "Show password"}
              aria-pressed={form.showPassword}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--subtle)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer"
            >
              {form.showPassword ? (
                <EyeOff className="w-3.5 h-3.5" />
              ) : (
                <Eye className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={form.loading}
          rightIcon={!form.loading ? <ArrowRight className="w-4 h-4" /> : undefined}
          className="w-full mt-2 rounded-xl text-xs font-semibold"
        >
          {form.loading ? "Authenticating…" : resolvedSubmitLabel}
        </Button>
      </form>
    </div>
  );
};
