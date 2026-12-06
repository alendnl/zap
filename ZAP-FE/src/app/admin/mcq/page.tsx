"use client";

import React from "react";
import { AdminAuthGuard } from "@/features/admin/shared/AdminAuthGuard";
import { McqManagerView } from "@/features/admin/mcq/McqManagerView";

export default function AdminMcqPage() {
  return (
    <AdminAuthGuard redirectPath="/admin/mcq">
      {({ student, logout }) => (
        <McqManagerView student={student} onLogout={logout} />
      )}
    </AdminAuthGuard>
  );
}
