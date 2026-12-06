"use client";

import React, { Suspense, useEffect, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { StudentAuthView } from "@/components/StudentAuthView";
import { getStoredStudent } from "@/services/authApi";

function isSafeRelativeRedirect(value: string): boolean {
  return (
    value.startsWith("/") &&
    !value.startsWith("//") &&
    !value.startsWith("/\\")
  );
}

function buildPostLoginUrl(searchParams: URLSearchParams): string {
  const redirectParam = searchParams.get("redirect")?.trim() ?? "";
  if (redirectParam && isSafeRelativeRedirect(redirectParam)) {
    return redirectParam;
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
  const router = useRouter();
  const searchParams = useSearchParams();
  const problemParam = searchParams.get("problem") || searchParams.get("id");
  const initialMode =
    searchParams.get("mode") === "signup" ? "signup" : "login";

  const destination = useMemo(
    () => buildPostLoginUrl(searchParams),
    [searchParams]
  );

  useEffect(() => {
    const student = getStoredStudent();
    if (student) {
      router.replace(destination);
    }
  }, [router, destination]);

  return (
    <StudentAuthView
      intendedProblemSlug={problemParam}
      initialMode={initialMode}
      onSuccess={() => {
        router.replace(destination);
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
