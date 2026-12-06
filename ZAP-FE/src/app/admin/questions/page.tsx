"use client";

import React, { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { AdminAuthGuard } from "@/features/admin/shared/AdminAuthGuard";
import { QuestionsManagerView } from "@/features/admin/questions/QuestionsManagerView";

export default function AdminQuestionsPage() {
  return (
    <AdminAuthGuard redirectPath="/admin/questions">
      {({ student, logout }) => (
        <Suspense
          fallback={
            <div className="min-h-dvh flex items-center justify-center bg-[var(--bg)] text-[var(--ink)]">
              <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
            </div>
          }
        >
          <QuestionsManagerView student={student} onLogout={logout} />
        </Suspense>
      )}
    </AdminAuthGuard>
  );
}
