"use client";

import React from "react";
import type { MCQCountsResponse } from "@/types/mcq";
import { KpiStrip, type KpiMetricItem } from "@/features/admin/shared/KpiStrip";

export const MCQ_CATEGORIES = ["DSA", "DBMS", "NETWORKS", "OOPS", "OS"] as const;

export interface McqCategoryCardsProps {
  counts: MCQCountsResponse | null;
  loadingCounts: boolean;
  selectedCategory: string;
  onSelectCategory: (category: string) => void;
}

const CATEGORY_LABELS: Record<string, string> = {
  DSA: "DSA",
  DBMS: "DBMS",
  NETWORKS: "Networks",
  OOPS: "OOPS",
  OS: "OS",
};

export const McqCategoryCards: React.FC<McqCategoryCardsProps> = ({
  counts,
  loadingCounts,
  selectedCategory,
  onSelectCategory,
}) => {
  const total = counts?.total ?? 0;

  const items: KpiMetricItem[] = [
    {
      id: "ALL",
      label: "All Categories",
      value: loadingCounts && !counts ? "…" : total,
      hint: counts
        ? `${counts.byStatus?.PUBLISHED ?? counts.published ?? 0} published`
        : "Total bank",
      tone: "accent",
      active: selectedCategory === "ALL",
      onClick: () => onSelectCategory("ALL"),
    },
    ...MCQ_CATEGORIES.map((cat): KpiMetricItem => {
      const catCount = counts?.byCategory?.[cat] ?? 0;
      const pct = total > 0 ? Math.round((catCount / total) * 100) : 0;
      return {
        id: cat,
        label: CATEGORY_LABELS[cat] ?? cat,
        value: loadingCounts && !counts ? "…" : catCount,
        hint: total > 0 ? `${pct}% of bank` : "0% of bank",
        active: selectedCategory === cat,
        onClick: () =>
          onSelectCategory(selectedCategory === cat ? "ALL" : cat),
      };
    }),
  ];

  return <KpiStrip items={items} columns={6} />;
};
