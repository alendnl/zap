"use client";

import React, { useMemo } from "react";
import { BookOpen, Code2, Flame } from "lucide-react";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { getDifficultyStyle } from "@/config/statusStyles";
import type { ProblemAcceptanceStat, QuestionAccuracyStat } from "@/types/contest";

const STATS_PER_PAGE = 10;

export interface QuestionBreakdownTabsProps {
  activeTab: "mcq" | "coding";
  onTabChange: (tab: "mcq" | "coding") => void;
  mcqQuestions: QuestionAccuracyStat[];
  codingProblems: ProblemAcceptanceStat[];
  mcqPage: number;
  onMcqPageChange: (page: number) => void;
  codingPage: number;
  onCodingPageChange: (page: number) => void;
}

export const QuestionBreakdownTabs: React.FC<QuestionBreakdownTabsProps> = ({
  activeTab,
  onTabChange,
  mcqQuestions,
  codingProblems,
  mcqPage,
  onMcqPageChange,
  codingPage,
  onCodingPageChange,
}) => {
  const paginatedMcqs = useMemo(
    () => mcqQuestions.slice((mcqPage - 1) * STATS_PER_PAGE, mcqPage * STATS_PER_PAGE),
    [mcqQuestions, mcqPage]
  );
  const totalMcqPages = Math.max(1, Math.ceil(mcqQuestions.length / STATS_PER_PAGE));

  const paginatedCoding = useMemo(
    () => codingProblems.slice((codingPage - 1) * STATS_PER_PAGE, codingPage * STATS_PER_PAGE),
    [codingProblems, codingPage]
  );
  const totalCodingPages = Math.max(1, Math.ceil(codingProblems.length / STATS_PER_PAGE));

  const rateColor = (rate: number) =>
    rate >= 70
      ? { bar: "bg-[var(--easy)]", text: "text-[var(--easy)]" }
      : rate < 40
        ? { bar: "bg-[var(--hard)]", text: "text-[var(--hard)]" }
        : { bar: "bg-[var(--med)]", text: "text-[var(--med)]" };

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
        <div className="flex items-center gap-2">
          <Flame className="w-4 h-4 text-[var(--accent)]" />
          <h3 className="font-semibold text-sm text-[var(--ink)]">
            Question Performance & Accuracy Analysis
          </h3>
        </div>

        <div className="inline-flex items-center gap-1 bg-[var(--inset)] p-1 rounded-xl border border-[var(--border)] text-xs w-fit">
          <button
            type="button"
            onClick={() => onTabChange("mcq")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer font-medium ${
              activeTab === "mcq"
                ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border)] font-semibold"
                : "text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            <BookOpen className="w-3.5 h-3.5 text-[var(--info)]" />
            <span>MCQ Questions ({mcqQuestions.length})</span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange("coding")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-colors cursor-pointer font-medium ${
              activeTab === "coding"
                ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border)] font-semibold"
                : "text-[var(--muted)] hover:text-[var(--ink)]"
            }`}
          >
            <Code2 className="w-3.5 h-3.5 text-[var(--easy)]" />
            <span>Coding Challenges ({codingProblems.length})</span>
          </button>
        </div>
      </div>

      {activeTab === "mcq" && (
        <div className="overflow-x-auto">
          {mcqQuestions.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--muted)]">
              No MCQ questions found.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--muted)] font-mono uppercase text-[11px]">
                  <th className="py-2.5 px-3 font-semibold">Question Title</th>
                  <th className="py-2.5 px-3 font-semibold">Category</th>
                  <th className="py-2.5 px-3 font-semibold">Difficulty</th>
                  <th className="py-2.5 px-3 font-semibold text-center">Attempts</th>
                  <th className="py-2.5 px-3 font-semibold text-center">Correct</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Accuracy Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {paginatedMcqs.map((q, idx) => {
                  const itemIdx = (mcqPage - 1) * STATS_PER_PAGE + idx;
                  const diffMeta = getDifficultyStyle(q.difficulty);
                  const tone = rateColor(q.accuracyRate);
                  return (
                    <tr key={q.questionId} className="hover:bg-[var(--surface-hover)] transition-colors">
                      <td className="py-3 px-3 font-medium text-[var(--ink)]">
                        <span className="font-mono text-[var(--subtle)] mr-1.5">Q{itemIdx + 1}.</span>
                        {q.title}
                      </td>
                      <td className="py-3 px-3">
                        <span className="text-[10px] font-mono px-2 py-0.5 rounded-md bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)]">
                          {q.category}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <span className={`text-[10px] font-mono px-2 py-0.5 rounded font-semibold ${diffMeta.className}`}>
                          {diffMeta.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center font-mono tabular-nums">{q.totalAttempts}</td>
                      <td className="py-3 px-3 text-center font-mono font-semibold text-[var(--easy)] tabular-nums">
                        {q.correctCount}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <div className="w-16 h-1.5 rounded-full bg-[var(--inset)] border border-[var(--border-muted)] overflow-hidden">
                            <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${q.accuracyRate}%` }} />
                          </div>
                          <span className={`font-mono font-bold tabular-nums ${tone.text}`}>
                            {q.accuracyRate}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <PaginationBar
            page={mcqPage}
            totalPages={totalMcqPages}
            totalItems={mcqQuestions.length}
            pageSize={STATS_PER_PAGE}
            itemLabel="MCQs"
            onPageChange={onMcqPageChange}
          />
        </div>
      )}

      {activeTab === "coding" && (
        <div className="overflow-x-auto">
          {codingProblems.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--muted)]">
              No coding challenges found.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border)] text-[var(--muted)] font-mono uppercase text-[11px]">
                  <th className="py-2.5 px-3 font-semibold">Problem Title</th>
                  <th className="py-2.5 px-3 font-semibold">Difficulty</th>
                  <th className="py-2.5 px-3 font-semibold text-center">Attempted</th>
                  <th className="py-2.5 px-3 font-semibold text-center">Accepted</th>
                  <th className="py-2.5 px-3 font-semibold">Languages Used</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Acceptance Rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {paginatedCoding.map((p, idx) => {
                  const itemIdx = (codingPage - 1) * STATS_PER_PAGE + idx;
                  const diffMeta = getDifficultyStyle(p.difficulty);
                  const tone = rateColor(p.acceptanceRate);
                  const langs = Object.entries(p.languagesUsed || {});
                  return (
                    <tr key={p.questionId} className="hover:bg-[var(--surface-hover)] transition-colors">
                      <td className="py-3 px-3 font-medium text-[var(--ink)]">
                        <span className="font-mono text-[var(--subtle)] mr-1.5">P{itemIdx + 1}.</span>
                        {p.title}
                      </td>
                      <td className="py-3 px-3">
                        <span className={`text-[10px] font-mono px-2 py-0.5 rounded font-semibold ${diffMeta.className}`}>
                          {diffMeta.label}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center font-mono tabular-nums">{p.attemptedCount}</td>
                      <td className="py-3 px-3 text-center font-mono font-semibold text-[var(--easy)] tabular-nums">
                        {p.acceptedCount}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {langs.length > 0 ? (
                            langs.map(([lang, cnt]) => (
                              <span
                                key={lang}
                                className="text-[10px] font-mono px-2 py-0.5 rounded bg-[var(--inset)] text-[var(--muted)] border border-[var(--border)]"
                              >
                                {lang}: {cnt}
                              </span>
                            ))
                          ) : (
                            <span className="text-[10px] text-[var(--subtle)]">None recorded</span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <div className="w-16 h-1.5 rounded-full bg-[var(--inset)] border border-[var(--border-muted)] overflow-hidden">
                            <div className={`h-full rounded-full ${tone.bar}`} style={{ width: `${p.acceptanceRate}%` }} />
                          </div>
                          <span className={`font-mono font-bold tabular-nums ${tone.text}`}>
                            {p.acceptanceRate}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          <PaginationBar
            page={codingPage}
            totalPages={totalCodingPages}
            totalItems={codingProblems.length}
            pageSize={STATS_PER_PAGE}
            itemLabel="challenges"
            onPageChange={onCodingPageChange}
          />
        </div>
      )}
    </div>
  );
};
