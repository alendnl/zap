"use client";

import React, { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { ContestAnalyticsView } from "@/features/admin/analytics/ContestAnalyticsView";

function AnalyticsSkeleton() {
  return (
    <div className="min-h-dvh bg-[var(--bg)] flex items-center justify-center">
      <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
    </div>
  );
}

export default function AdminContestsAnalyticsPage() {
  return (
    <Suspense fallback={<AnalyticsSkeleton />}>
      <ContestAnalyticsView />
    </Suspense>
  );
}
