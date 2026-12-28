"use client";

import React, { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { formatScore } from "@/features/quiz/QuizLeaderboards";
import { queryKeys } from "@/lib/queryKeys";
import { quizApi } from "@/services/quizApi";

/** All players of a completed quiz. */
export const QuizResultsTable: React.FC<{ quizId: string; questionCount: number }> = ({ quizId, questionCount }) => {
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: queryKeys.quizzes.hostResults(quizId, page),
    queryFn: ({ signal }) => quizApi.hostResults(quizId, page, signal),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-elevated)] overflow-hidden">
      <h3 className="px-5 py-3.5 border-b border-[var(--border-muted)] bg-[var(--surface)] text-sm font-semibold text-[var(--ink)]">
        All players {data ? `(${data.total})` : ""}
      </h3>
      {error ? (
        <p className="p-6 text-center text-xs text-[var(--hard)]">
          The results could not be loaded.{" "}
          <button type="button" className="underline cursor-pointer" onClick={() => void refetch()}>
            Try again
          </button>
        </p>
      ) : isLoading || !data ? (
        <p className="p-6 text-center text-xs text-[var(--muted)]">Loading results...</p>
      ) : data.players.length === 0 ? (
        <p className="p-6 text-center text-xs text-[var(--muted)]">Nobody has played this quiz.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-[var(--muted)]">
                <tr className="border-b border-[var(--border-muted)]">
                  <th className="px-5 py-2.5 font-semibold">Rank</th>
                  <th className="px-3 py-2.5 font-semibold">Player</th>
                  <th className="px-3 py-2.5 font-semibold">College</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Points</th>
                  <th className="px-3 py-2.5 font-semibold text-right">Right</th>
                  <th className="px-5 py-2.5 font-semibold text-right">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-muted)] text-[var(--ink)]">
                {data.players.map((p, index) => (
                  <tr key={(page - 1) * data.pageSize + index}>
                    <td className="px-5 py-2.5 font-mono">#{p.rank}</td>
                    <td className="px-3 py-2.5">
                      <span className="block font-semibold">{p.name}</span>
                      <span className="block text-[11px] text-[var(--muted)]">{p.studentId || p.email}</span>
                    </td>
                    <td className="px-3 py-2.5 text-[var(--muted)]">{p.college}</td>
                    <td className="px-3 py-2.5 text-right font-mono font-bold">{formatScore(p.points)}</td>
                    <td className="px-3 py-2.5 text-right font-mono">{p.right}/{questionCount}</td>
                    <td className="px-5 py-2.5 text-right font-mono">{(p.timeMs / 1000).toFixed(1)}s</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.total > data.pageSize && (
            <PaginationBar
              page={page}
              totalPages={Math.ceil(data.total / data.pageSize)}
              onPageChange={setPage}
              totalItems={data.total}
              pageSize={data.pageSize}
              itemLabel="players"
              className="px-5 py-3"
            />
          )}
        </>
      )}
    </div>
  );
};
