"use client";

import React from "react";
import { AdminAuthGuard } from "@/features/admin/shared/AdminAuthGuard";
import { AdminQuizConsole } from "@/features/admin/quiz/AdminQuizConsole";

export default function AdminQuizPage() {
  return (
    <AdminAuthGuard redirectPath="/admin/quiz">
      {({ student, logout }) => (
        <AdminQuizConsole student={student} onLogout={logout} />
      )}
    </AdminAuthGuard>
  );
}
