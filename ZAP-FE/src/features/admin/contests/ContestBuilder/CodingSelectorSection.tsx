"use client";

import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Code2, Database, ListChecks, Search, Shuffle } from "lucide-react";
import { questionsApi } from "@/services/questionsApi";
import type { CodingSectionConfig } from "@/types/contest";
import type { QuestionSummary } from "@/types/question";
import { Badge } from "@/components/ui/Badge";
import { cn } from "@/lib/cn";
import { getQuestionStatusStyle } from "@/config/statusStyles";

const DIFFICULTY_OPTS = [["ALL", "All Difficulties"], ["EASY", "Easy"], ["MEDIUM", "Medium"], ["HARD", "Hard"]] as const;
const OPT_CLS = "bg-[var(--surface)] text-[var(--ink)]";
const PAGE_SIZE = 10;

export interface CodingSelectorSectionProps {
  config: CodingSectionConfig;
  onChange: (next: CodingSectionConfig) => void;
}

function useDebouncedValue(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

function usePagedQuestions(params: {
  enabled: boolean;
  page: number;
  difficulty: string;
  search: string;
}) {
  const [items, setItems] = useState<QuestionSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!params.enabled) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    questionsApi
      .listPage(
        {
          status: "ALL",
          page: params.page,
          limit: PAGE_SIZE,
          difficulty: params.difficulty,
          search: params.search,
        },
        controller.signal
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        setItems(res.items);
        setTotal(res.total);
        setTotalPages(res.totalPages);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setItems([]);
        setTotal(0);
        setTotalPages(1);
        setError(err instanceof Error ? err.message : "Failed to load coding problems.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [params.enabled, params.page, params.difficulty, params.search]);

  return { items, total, totalPages, loading, error };
}

export const CodingSelectorSection: React.FC<CodingSelectorSectionProps> = ({
  config,
  onChange,
}) => {
  const [search, setSearch] = useState("");
  const [difficultyFilter, setDifficultyFilter] = useState("ALL");
  const [manualPage, setManualPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search, 250);

  const hasAnyCustomPool = useMemo(
    () => config.randomRules.some((r) => (r.questionIds?.length ?? 0) > 0),
    [config.randomRules]
  );
  const [useCustomPool, setUseCustomPool] = useState<boolean>(hasAnyCustomPool);
  const [activePoolDifficulty, setActivePoolDifficulty] = useState<string>("EASY");
  const [poolSearch, setPoolSearch] = useState("");
  const [poolPage, setPoolPage] = useState(1);
  const debouncedPoolSearch = useDebouncedValue(poolSearch, 250);

  useEffect(() => {
    if (hasAnyCustomPool) setUseCustomPool(true);
  }, [hasAnyCustomPool]);

  const manualResult = usePagedQuestions({
    enabled: config.mode === "MANUAL",
    page: manualPage,
    difficulty: difficultyFilter,
    search: debouncedSearch,
  });

  const poolResult = usePagedQuestions({
    enabled: config.mode === "RANDOM" && useCustomPool,
    page: poolPage,
    difficulty: activePoolDifficulty,
    search: debouncedPoolSearch,
  });

  const randomTotal = useMemo(
    () => config.randomRules.reduce((acc, r) => acc + (r.count || 0), 0),
    [config.randomRules]
  );

  const activeRuleSelectedIds = useMemo(() => {
    const rule = config.randomRules.find(
      (r) => r.difficulty.toUpperCase() === activePoolDifficulty.toUpperCase()
    );
    return rule?.questionIds ?? [];
  }, [config.randomRules, activePoolDifficulty]);

  const toggleProblem = (qid: string) => {
    const exists = config.questionIds.includes(qid);
    const questionIds = exists
      ? config.questionIds.filter((id) => id !== qid)
      : [...config.questionIds, qid];
    onChange({ ...config, questionIds, totalQuestions: questionIds.length });
  };

  const selectAllVisible = () => {
    const questionIds = Array.from(
      new Set([...config.questionIds, ...manualResult.items.map((q) => q.id)])
    );
    onChange({ ...config, questionIds, totalQuestions: questionIds.length });
  };

  const handleToggleCustomPool = (checked: boolean) => {
    setUseCustomPool(checked);
    if (!checked) {
      const randomRules = config.randomRules.map((r) => ({ ...r, questionIds: [] }));
      onChange({ ...config, randomRules });
    } else if (config.randomRules.length > 0) {
      setActivePoolDifficulty(config.randomRules[0].difficulty.toUpperCase());
      setPoolPage(1);
      setPoolSearch("");
    }
  };

  const toggleRandomPoolProblem = (difficulty: string, qid: string) => {
    const randomRules = config.randomRules.map((rule) => {
      if (rule.difficulty.toUpperCase() !== difficulty.toUpperCase()) return rule;
      const current = rule.questionIds ?? [];
      const exists = current.includes(qid);
      const nextIds = exists ? current.filter((id) => id !== qid) : [...current, qid];
      return { ...rule, questionIds: nextIds };
    });
    onChange({ ...config, randomRules });
  };

  const selectAllOnPoolPage = () => {
    const pageIds = poolResult.items.map((q) => q.id);
    const randomRules = config.randomRules.map((rule) => {
      if (rule.difficulty.toUpperCase() !== activePoolDifficulty.toUpperCase()) return rule;
      const nextIds = Array.from(new Set([...(rule.questionIds ?? []), ...pageIds]));
      return { ...rule, questionIds: nextIds };
    });
    onChange({ ...config, randomRules });
  };

  const clearPoolForDifficulty = (difficulty: string) => {
    const randomRules = config.randomRules.map((rule) =>
      rule.difficulty.toUpperCase() === difficulty.toUpperCase() ? { ...rule, questionIds: [] } : rule
    );
    onChange({ ...config, randomRules });
  };

  const renderPagination = (
    page: number,
    total: number,
    totalPages: number,
    label: string,
    onPage: (next: number) => void
  ) => (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1 text-xs font-mono text-[var(--muted)]">
      <span>
        {total === 0
          ? "0 problems"
          : `Showing ${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} of ${total} ${label}`}
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onPage(Math.max(1, page - 1))}
          disabled={page <= 1}
          className="h-7 px-2 rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] inline-flex items-center gap-1 disabled:opacity-40 hover:border-[var(--accent)] cursor-pointer"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Prev</span>
        </button>
        <span className="px-2 text-[var(--ink)]">
          Page {page} / {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPage(Math.min(totalPages, page + 1))}
          disabled={page >= totalPages}
          className="h-7 px-2 rounded-md border border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] inline-flex items-center gap-1 disabled:opacity-40 hover:border-[var(--accent)] cursor-pointer"
        >
          <span>Next</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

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
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setManualPage(1);
                  }}
                  className="w-full h-8 pl-8 pr-3 rounded-lg border border-[var(--border)] bg-[var(--inset)] text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>
              <select
                aria-label="Filter coding difficulty"
                value={difficultyFilter}
                onChange={(e) => {
                  setDifficultyFilter(e.target.value);
                  setManualPage(1);
                }}
                className="h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-mono text-[var(--ink)] focus:outline-none focus:border-[var(--accent)] cursor-pointer"
              >
                {DIFFICULTY_OPTS.map(([val, lbl]) => <option key={val} value={val} className={OPT_CLS}>{lbl}</option>)}
              </select>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={selectAllVisible}
                disabled={manualResult.items.length === 0}
                className="text-xs font-semibold text-[var(--accent)] hover:underline disabled:opacity-40 cursor-pointer"
              >
                Select Page
              </button>
              <span className="text-[var(--subtle)]">·</span>
              <button
                type="button"
                onClick={() => onChange({ ...config, questionIds: [], totalQuestions: 0 })}
                className="text-xs font-semibold text-[var(--hard)] hover:underline cursor-pointer"
              >
                Clear Selection
              </button>
            </div>
          </div>

          {manualResult.error && (
            <div className="rounded-lg border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-2.5 text-xs text-[var(--hard)] flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{manualResult.error}</span>
            </div>
          )}

          <div className="max-h-72 overflow-y-auto rounded-xl border border-[var(--border)] divide-y divide-[var(--border)] bg-[var(--inset)]">
            {manualResult.loading ? (
              <div className="p-8 text-center text-xs text-[var(--muted)]">Loading coding problems...</div>
            ) : manualResult.items.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--muted)]">No coding problems match the active filters.</div>
            ) : (
              manualResult.items.map((q) => {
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
          {renderPagination(manualPage, manualResult.total, manualResult.totalPages, "problems", setManualPage)}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5 text-xs text-[var(--ink)] leading-relaxed">
            <strong>Dynamic Random Allocation:</strong> During contest entry, the backend samples coding challenges matching these difficulty quotas — either from all published DB problems or from the custom DB problem list you select per difficulty.
          </div>

          <label className="flex items-start gap-3 rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 cursor-pointer hover:border-[var(--border-strong)] transition-colors">
            <input
              type="checkbox"
              checked={useCustomPool}
              onChange={(e) => handleToggleCustomPool(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-[var(--border-strong)] accent-[var(--accent)] cursor-pointer"
            />
            <div className="space-y-0.5">
              <span className="block text-xs font-semibold text-[var(--ink)]">
                Select custom problem list from DB for random sampling
              </span>
              <span className="block text-[11px] text-[var(--muted)]">
                When enabled, choose specific Easy, Medium, and Hard problems from the DB (10 per page) to form each difficulty&apos;s random pool.
              </span>
            </div>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {config.randomRules.map((rule, idx) => {
              const diffKey = rule.difficulty.toUpperCase();
              const selectedCount = rule.questionIds?.length ?? 0;
              const exceedsPool = useCustomPool && selectedCount > 0 && rule.count > selectedCount;
              const isActiveDiff = useCustomPool && activePoolDifficulty.toUpperCase() === diffKey;

              return (
                <div
                  key={rule.difficulty}
                  className={cn(
                    "rounded-xl border bg-[var(--inset)] p-3.5 space-y-2.5 transition-colors",
                    isActiveDiff ? "border-[var(--accent)]" : "border-[var(--border)]"
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold font-mono text-[var(--ink)] uppercase">
                      {rule.difficulty} Problems
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[10px] font-mono text-[var(--muted)] uppercase">
                      Random Count
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={50}
                      value={rule.count}
                      onChange={(e) => {
                        const count = Math.max(0, Number.parseInt(e.target.value, 10) || 0);
                        const randomRules = [...config.randomRules];
                        randomRules[idx] = { ...randomRules[idx], count };
                        onChange({
                          ...config,
                          randomRules,
                          totalQuestions: randomRules.reduce((s, r) => s + (r.count || 0), 0),
                        });
                      }}
                      className="w-full h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-mono font-semibold text-center text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                    />
                  </div>

                  {useCustomPool && (
                    <div className="pt-1 space-y-1.5 border-t border-[var(--border)]">
                      <button
                        type="button"
                        onClick={() => {
                          setActivePoolDifficulty(diffKey);
                          setPoolPage(1);
                          setPoolSearch("");
                        }}
                        className={cn(
                          "w-full h-7 rounded-lg px-2.5 text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer border",
                          isActiveDiff
                            ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent"
                            : "bg-[var(--surface)] text-[var(--ink)] border-[var(--border)] hover:border-[var(--accent)]"
                        )}
                      >
                        <Database className="w-3 h-3" />
                        <span>Select {rule.difficulty} ({selectedCount})</span>
                      </button>
                      <p
                        className={cn(
                          "text-[10px] font-mono text-center",
                          exceedsPool ? "text-[var(--hard)] font-semibold" : "text-[var(--muted)]"
                        )}
                      >
                        {exceedsPool
                          ? `Count (${rule.count}) exceeds ${selectedCount} selected`
                          : selectedCount > 0
                            ? `${rule.count} random from ${selectedCount} selected`
                            : `0 selected (uses all published)`}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {useCustomPool && (
            <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2.5 border-b border-[var(--border)]">
                <div className="flex flex-wrap items-center gap-1.5">
                  {config.randomRules.map((rule) => {
                    const diffKey = rule.difficulty.toUpperCase();
                    const selCount = rule.questionIds?.length ?? 0;
                    const isActive = activePoolDifficulty.toUpperCase() === diffKey;
                    return (
                      <button
                        key={diffKey}
                        type="button"
                        onClick={() => {
                          setActivePoolDifficulty(diffKey);
                          setPoolPage(1);
                          setPoolSearch("");
                        }}
                        className={cn(
                          "px-2.5 py-1 rounded-md text-xs font-mono font-medium transition-colors cursor-pointer border",
                          isActive
                            ? "bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent-border)]"
                            : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
                        )}
                      >
                        {diffKey} ({selCount})
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={selectAllOnPoolPage}
                    disabled={poolResult.items.length === 0}
                    className="text-xs font-semibold text-[var(--accent)] hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    Select Page ({poolResult.items.length})
                  </button>
                  <span className="text-[var(--subtle)]">·</span>
                  <button
                    type="button"
                    onClick={() => clearPoolForDifficulty(activePoolDifficulty)}
                    disabled={activeRuleSelectedIds.length === 0}
                    className="text-xs font-semibold text-[var(--hard)] hover:underline disabled:opacity-40 cursor-pointer"
                  >
                    Clear {activePoolDifficulty}
                  </button>
                </div>
              </div>

              <div className="relative max-w-sm">
                <Search className="w-3.5 h-3.5 text-[var(--subtle)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder={`Search ${activePoolDifficulty.toLowerCase()} problems...`}
                  value={poolSearch}
                  onChange={(e) => {
                    setPoolSearch(e.target.value);
                    setPoolPage(1);
                  }}
                  className="w-full h-8 pl-8 pr-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
                />
              </div>

              {poolResult.error && (
                <div className="rounded-lg border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-2.5 text-xs text-[var(--hard)] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{poolResult.error}</span>
                </div>
              )}

              <div className="rounded-xl border border-[var(--border)] divide-y divide-[var(--border)] bg-[var(--surface)]">
                {poolResult.loading ? (
                  <div className="p-6 text-center text-xs text-[var(--muted)]">Loading {activePoolDifficulty.toLowerCase()} problems...</div>
                ) : poolResult.items.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[var(--muted)]">No {activePoolDifficulty.toLowerCase()} problems found.</div>
                ) : (
                  poolResult.items.map((q) => {
                    const isSelected = activeRuleSelectedIds.includes(q.id);
                    const statusMeta = getQuestionStatusStyle(q.status);
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => toggleRandomPoolProblem(activePoolDifficulty, q.id)}
                        className={cn(
                          "w-full text-left p-2.5 text-xs flex items-center justify-between gap-3 transition-colors cursor-pointer",
                          isSelected ? "bg-[var(--accent-soft)]" : "hover:bg-[var(--surface-hover)]"
                        )}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={cn(
                              "w-4 h-4 rounded flex items-center justify-center shrink-0 border",
                              isSelected
                                ? "bg-[var(--accent)] border-transparent text-[var(--accent-ink)]"
                                : "border-[var(--border-strong)] bg-[var(--inset)]"
                            )}
                          >
                            {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                          </span>
                          <div className="min-w-0">
                            <span className="block font-semibold text-[var(--ink)] truncate">{q.title}</span>
                            <span className="block text-[10px] font-mono text-[var(--subtle)] truncate">/{q.slug}</span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
                          {q.status !== "PUBLISHED" && (
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${statusMeta.className}`}>
                              {q.status}
                            </span>
                          )}
                          <Badge variant="neutral" size="sm" className="font-mono">
                            {q.difficulty}
                          </Badge>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>

              {renderPagination(
                poolPage,
                poolResult.total,
                poolResult.totalPages,
                `${activePoolDifficulty} problems`,
                setPoolPage
              )}
            </div>
          )}

          <div className="text-right text-xs font-mono font-semibold text-[var(--accent)]">
            Total Random Coding Challenges: {randomTotal} problems
          </div>
        </div>
      )}
    </section>
  );
};
