"use client";

import React, { Suspense, useEffect, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { StudentAuthView } from "@/components/StudentAuthView";
import { sanitizeNextPath } from "@/lib/authRedirect";
import { authApi, clearStoredSession, getStoredStudent, getStoredToken } from "@/services/authApi";

function buildPostLoginUrl(searchParams: URLSearchParams): string {
  const nextParam = searchParams.get("next") ?? searchParams.get("redirect");
  if (nextParam && nextParam.trim()) {
    return sanitizeNextPath(nextParam);
  }

  const nextParams = new URLSearchParams();
  const tabParam = searchParams.get("tab");
  const contestParam = searchParams.get("contest");
  const problemParam = searchParams.get("problem");
  const idParam = searchParams.get("id");

  if (tabParam) {
    nextParams.set("tab", tabParam);
  }
  if (contestParam) {
    if (!tabParam) {
      nextParams.set("tab", "contest");
    }
    nextParams.set("contest", contestParam);
  }
  if (problemParam) {
    nextParams.set("problem", problemParam);
  } else if (idParam) {
    nextParams.set("id", idParam);
  }

  const qs = nextParams.toString();
  return qs ? `/?${qs}` : "/";
}

function LoginContent() {
  const searchParams = useSearchParams();
  const problemParam = searchParams.get("problem") || searchParams.get("id");
  const initialMode =
    searchParams.get("mode") === "signup" ? "signup" : "login";
  const initialEmail = searchParams.get("email") || "";
  const passwordChanged = searchParams.get("reset") === "1";

  const destination = useMemo(
    () => buildPostLoginUrl(searchParams),
    [searchParams]
  );

  useEffect(() => {
    const token = getStoredToken();
    const student = getStoredStudent();
    if (!token || !student) return;
    const controller = new AbortController();
    authApi
      .me(controller.signal)
      .then(() => {
        if (!controller.signal.aborted) {
          // Full navigation bypasses stalled App Router transitions off /login.
          window.location.replace(destination);
        }
      })
      .catch((err: { status?: number }) => {
        if (controller.signal.aborted) return;
        if (err?.status === 401) {
          clearStoredSession();
        }
      });
    return () => controller.abort();
  }, [destination]);

  return (
    <StudentAuthView
      intendedProblemSlug={problemParam}
      initialMode={initialMode}
      initialEmail={initialEmail}
      passwordChanged={passwordChanged}
      onSuccess={() => {
        // Full navigation bypasses stalled App Router transitions off /login.
        window.location.replace(destination);
      }}
    />
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[var(--bg)] flex items-center justify-center">
          <Loader2 className="w-7 h-7 text-[var(--accent)] animate-spin" />
        </div>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
