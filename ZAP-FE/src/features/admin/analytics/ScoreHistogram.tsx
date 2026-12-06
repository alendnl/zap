"use client";

import React from "react";
import { BarChart3 } from "lucide-react";
import type { ScoreBucket } from "@/types/contest";

export interface ScoreHistogramProps {
  buckets: ScoreBucket[];
  completedCount: number;
}

export const ScoreHistogram: React.FC<ScoreHistogramProps> = ({
  buckets,
  completedCount,
}) => {
  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  return (
    <div className="lg:col-span-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 flex flex-col justify-between gap-4">
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--border)]">
        <div className="flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[var(--accent)]" />
          <h3 className="font-semibold text-sm text-[var(--ink)]">
            Score Distribution Histogram
          </h3>
        </div>
        <span className="text-xs font-mono text-[var(--muted)] tabular-nums">
          {completedCount} Submissions Evaluated
        </span>
      </div>

      {buckets.length === 0 ? (
        <div className="h-44 flex items-center justify-center text-xs text-[var(--muted)]">
          No score distribution buckets recorded yet.
        </div>
      ) : (
        <div className="flex items-end justify-between gap-2 sm:gap-4 pt-2 px-1">
          {buckets.map((bucket) => {
            const hasCount = bucket.count > 0;
            const heightPercent = hasCount
              ? Math.max(8, Math.round((bucket.count / maxCount) * 100))
              : 0;

            return (
              <div
                key={bucket.range}
                className="flex-1 min-w-0 flex flex-col items-center gap-2 group"
              >
                <div className="text-xs font-mono font-bold text-[var(--ink)] tabular-nums transition-transform group-hover:-translate-y-0.5">
                  {bucket.count}
                </div>

                <div
                  className="w-full max-w-[56px] h-28 bg-[var(--inset)] rounded-xl overflow-hidden flex flex-col justify-end p-1 border border-[var(--border)]"
                  title={`${bucket.range}: ${bucket.count} submissions (${bucket.percentage}%)`}
                >
                  <div
                    className={
                      hasCount
                        ? "w-full rounded-lg bg-[var(--accent)] group-hover:bg-[var(--accent-hover)] transition-all duration-300"
                        : "w-full rounded-sm bg-[var(--border-strong)]"
                    }
                    style={{
                      height: hasCount ? `${heightPercent}%` : "3px",
                    }}
                  />
                </div>

                <div className="text-[11px] font-mono text-[var(--muted)] text-center whitespace-nowrap">
                  {bucket.range}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
