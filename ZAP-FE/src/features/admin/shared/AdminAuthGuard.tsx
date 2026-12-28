"use client";

import React from "react";
import Link from "next/link";
import { Loader2, Lock, LogIn, ShieldAlert } from "lucide-react";
import { buildLoginHref } from "@/lib/authRedirect";
import { useAuthSession } from "@/hooks/useAuthSession";
import type { Student } from "@/types/auth";
import { Button } from "@/components/ui/Button";

export interface AdminAuthGuardProps {
  children: (ctx: { student: Student; logout: () => void }) => React.ReactNode;
  redirectPath?: string;
}

/**
 * Authoritative admin route guard using `adminApi.checkAdmin` via `useAuthSession`.
 * Never renders `AdminShell` or admin navigation links when unauthorized.
 */
export const AdminAuthGuard: React.FC<AdminAuthGuardProps> = ({
  children,
  redirectPath = "/admin",
}) => {
  const { student, isAdmin, authInitializing, adminChecking, logout } =
    useAuthSession();

  if (authInitializing || (student && adminChecking)) {
    return (
      <div className="min-h-dvh flex flex-col items-center justify-center gap-3 bg-[var(--bg)] text-[var(--ink)] p-6">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
        <p className="text-xs font-medium text-[var(--muted)]">
          Verifying administrator access...
        </p>
      </div>
    );
  }

  if (!student) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[var(--bg)] text-[var(--ink)] p-4">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-4">
          <div className="mx-auto w-11 h-11 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-[var(--ink)]">
              Administrator Sign In Required
            </h1>
            <p className="text-xs text-[var(--muted)] leading-relaxed">
              Sign in with an authorized faculty or administrator account to access ZAP Admin.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <Link href={buildLoginHref(redirectPath)}>
              <Button variant="primary" size="sm" leftIcon={<LogIn className="w-3.5 h-3.5" />}>
                Sign In to Continue
              </Button>
            </Link>
            <Link href="/">
              <Button variant="secondary" size="sm">
                Back to Arena
              </Button>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-[var(--bg)] text-[var(--ink)] p-4">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center space-y-4">
          <div className="mx-auto w-11 h-11 rounded-xl bg-[var(--hard-bg)] border border-[var(--hard)]/30 text-[var(--hard)] flex items-center justify-center">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-semibold text-[var(--ink)]">
              Access Restricted
            </h1>
            <p className="text-xs text-[var(--muted)] leading-relaxed">
              Signed in as <span className="font-mono text-[var(--ink)]">{student.email}</span>, which does not have administrator permissions.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
            <Link href="/">
              <Button variant="primary" size="sm">
                Return to Student Arena
              </Button>
            </Link>
            <Button variant="secondary" size="sm" onClick={logout}>
              Switch Account
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children({ student, logout })}</>;
};
