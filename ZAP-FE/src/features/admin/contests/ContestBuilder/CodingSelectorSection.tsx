"use client";

import React, { useMemo, useState } from "react";
import { Check, Code2, ListChecks, Search, Shuffle } from "lucide-react";
import type { CodingSectionConfig } from "@/types/contest";
import type { QuestionSummary } from "@/types/question";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/cn";
import { getQuestionStatusStyle } from "@/config/statusStyles";

const DIFFICULTY_OPTS = [["ALL", "All Difficulties"], ["EASY", "Easy"], ["MEDIUM", "Medium"], ["HARD", "Hard"]] as const;
const OPT_CLS = "bg-[var(--surface)] text-[var(--ink)]";

export interface CodingSelectorSectionProps {
  config: CodingSectionConfig;
  dbCodingQuestions: QuestionSummary[];
  loading: boolean;
  onChange: (next: CodingSectionConfig) => void;
}

export const CodingSelectorSection: React.FC<CodingSelectorSectionProps> = ({
  config,
  dbCodingQuestions,
  loading,
  onChange,
}) => {
  const [search, setSearch] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState("ALL");

  const filteredCoding = useMemo(() => {
    const query = search.trim().toLowerCase();
    return dbCodingQuestions.filter((q) => {
      const mSearch = !query || q.title.toLowerCase().includes(query) || q.slug.toLowerCase().includes(query);
      const mDiff = difficultyFilter === "ALL" || q.difficulty.toUpperCase() === difficultyFilter.toUpperCase();
      return mSearch && mDiff;
    });
  }, [dbCodingQuestions, search, difficultyFilter]);

  const randomTotal = useMemo(() => config.randomRules.reduce((acc, r) => acc + (r.count || 0), 0), [config.randomRules]);

  const toggleProblem = (qid: string) => {
    const exists = config.questionIds.includes(qid);
    const questionIds = exists ? config.questionIds.filter((id) => id !== qid) : [...config.questionIds, qid];
    onChange({ ...config, questionIds, totalQuestions: questionIds.length });
  };

  const selectAllVisible = () => {
    const questionIds = Array.from(new Set([...config.questionIds, ...filteredCoding.map((q) => q.id)]));
    onChange({ ...config, questionIds, totalQuestions: questionIds.length });
  };

  return (
    <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
        <h2 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
          <Code2 className="w-4 h-4 text-[var(--easy)]" />
          <span>4. Coding Section Configuration</span>
        </h2>
        <div className="flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1 text-xs">
          {([["MANUAL", `Manual (${config.questionIds.length})`, ListChecks], ["RANDOM", `Random (${randomTotal})`, Shuffle]] as const).map(([mode, label, Icon]) => (
            <button
              key={mode}
              type="button"
              onClick={() => onChange({ ...config, mode })}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1 rounded-md font-medium transition-colors cursor-pointer",
                config.mode === mode ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)]" : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
              )}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      {config.mode === "MANUAL" ? (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[180px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-[var(--subtle)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search DB coding problems..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full h-8 pl-8 pr-3 rounded-lg border border-[var(--border)] bg-[var(--inset)] text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <select
                aria-label="Filter coding difficulty"
                value={difficultyFilter}
                onChange={(e) => setDifficultyFilter(e.target.value)}
                className="h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
              >
                {DIFFICULTY_OPTS.map(([val, lbl]) => <option key={val} value={val} className={OPT_CLS}>{lbl}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button type="button" onClick={selectAllVisible} className="text-xs font-semibold text-[var(--accent)] hover:underline cursor-pointer">Select All Visible</button>
              <span className="text-[var(--subtle)]">·</span>
              <button type="button" onClick={() => onChange({ ...config, questionIds: [], totalQuestions: 0 })} className="text-xs font-semibold text-[var(--hard)] hover:underline cursor-pointer">Clear Selection</button>
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto rounded-xl border border-[var(--border)] divide-y divide-[var(--border)] bg-[var(--inset)]">
            {loading ? (
              <div className="p-8 text-center text-xs text-[var(--muted)]">Loading coding problems...</div>
            ) : filteredCoding.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--muted)]">No coding problems match the active filters.</div>
            ) : (
              filteredCoding.map((q) => {
                const isSelected = config.questionIds.includes(q.id);
                const statusMeta = getQuestionStatusStyle(q.status);
                return (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => toggleProblem(q.id)}
                    className={cn("w-full text-left p-3 text-xs flex items-center justify-between gap-3 transition-colors cursor-pointer", isSelected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-hover)]")}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className={cn("w-4 h-4 rounded flex items-center justify-center shrink-0 border", isSelected ? "bg-[var(--accent)] border-transparent text-[var(--accent-ink)]" : "border-[var(--border-strong)] bg-[var(--surface)]")}>
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <div className="min-w-0">
                        <span className="block font-semibold text-[var(--ink)] truncate">{q.title}</span>
                        <span className="block text-[10px] font-mono text-[var(--subtle)] truncate">/{q.slug}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                      {q.status !== "PUBLISHED" && <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${statusMeta.className}`}>{q.status}</span>}
                      <Badge variant="neutral" size="sm" className="font-mono">{q.difficulty}</Badge>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5 text-xs text-[var(--ink)] leading-relaxed">
            <strong>Dynamic Random Allocation:</strong> During contest entry, the backend samples published coding challenges matching these difficulty quotas.
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {config.randomRules.map((rule, idx) => (
              <div key={rule.difficulty} className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 space-y-2">
                <span className="block text-xs font-bold font-mono text-[var(--ink)] uppercase">{rule.difficulty} Problems</span>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={rule.count}
                  onChange={(e) => {
                    const count = Math.max(0, Number.parseInt(e.target.value, 10) || 0);
                    const randomRules = [...config.randomRules];
                    randomRules[idx] = { ...randomRules[idx], count };
                    onChange({ ...config, randomRules, totalQuestions: randomRules.reduce((s, r) => s + (r.count || 0), 0) });
                  }}
                  className="w-full h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-mono font-semibold text-center text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
            ))}
          </div>
          <div className="text-right text-xs font-mono font-semibold text-[var(--accent)]">Total Random Coding Challenges: {randomTotal} problems</div>
        </div>
      )}
    </section>
  );
};
