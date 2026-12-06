"use client";

import React from "react";
import { AdminAuthGuard } from "@/features/admin/shared/AdminAuthGuard";
import { ContestStudioView } from "@/features/admin/contests/ContestStudioView";

export default function AdminContestsPage() {
  return (
    <AdminAuthGuard redirectPath="/admin/contests">
      {({ student, logout }) => (
        <ContestStudioView student={student} onLogout={logout} />
      )}
    </AdminAuthGuard>
  );
}
