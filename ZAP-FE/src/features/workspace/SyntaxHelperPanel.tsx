"use client";

import React, { useEffect, useMemo, useState } from "react";
import { BookOpen, Search, X } from "lucide-react";
import { getLanguageConfig, normalizeLanguageId } from "@/config/languages";
import { SYNTAX_REFERENCE } from "@/config/syntaxReference";
import { cn } from "@/lib/cn";

export interface SyntaxHelperPanelProps {
  language: string;
}

export const SyntaxHelperPanel: React.FC<SyntaxHelperPanelProps> = ({ language }) => {
  const normalizedLang = normalizeLanguageId(language);
  const langConfig = getLanguageConfig(normalizedLang);
  const categories = useMemo(
    () => SYNTAX_REFERENCE[normalizedLang] ?? SYNTAX_REFERENCE.python,
    [normalizedLang]
  );

  const [query, setQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");

  useEffect(() => {
    if (selectedCategory !== "all" && !categories.some((cat) => cat.id === selectedCategory)) {
      setSelectedCategory("all");
    }
  }, [categories, selectedCategory]);

  const filteredCategories = useMemo(() => {
    const q = query.trim().toLowerCase();
    return categories
      .filter((cat) => selectedCategory === "all" || cat.id === selectedCategory)
      .map((cat) => {
        if (!q) return cat;
        const matchedItems = cat.items.filter(
          (item) =>
            item.operation.toLowerCase().includes(q) ||
            item.syntax.toLowerCase().includes(q) ||
            (item.note && item.note.toLowerCase().includes(q))
        );
        return { ...cat, items: matchedItems };
      })
      .filter((cat) => cat.items.length > 0);
  }, [categories, query, selectedCategory]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-[var(--accent)] shrink-0" />
          <span className="text-xs font-semibold text-[var(--ink)]">
            {langConfig.label} Syntax Reference
          </span>
          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[var(--inset)] border border-[var(--border)] text-[var(--muted)]">
            {langConfig.badge}
          </span>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter syntax (e.g. append, sort, set)..."
            aria-label="Filter syntax reference"
            className="w-full h-7 pl-8 pr-7 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear syntax filter"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--ink)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
        <button
          type="button"
          onClick={() => setSelectedCategory("all")}
          className={cn(
            "px-2.5 py-1 rounded-md text-[11px] font-semibold border shrink-0 transition-colors cursor-pointer",
            selectedCategory === "all"
              ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent"
              : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
          )}
        >
          All
        </button>
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setSelectedCategory(cat.id)}
            className={cn(
              "px-2.5 py-1 rounded-md text-[11px] font-semibold border shrink-0 transition-colors cursor-pointer",
              selectedCategory === cat.id
                ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent"
                : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)]"
            )}
          >
            {cat.title}
          </button>
        ))}
      </div>

      {filteredCategories.length === 0 ? (
        <div className="py-8 text-center rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)]">
          <p className="text-xs text-[var(--muted)]">
            No syntax entries match &ldquo;{query}&rdquo; in {langConfig.shortLabel}.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setSelectedCategory("all");
            }}
            className="mt-2 text-[11px] font-semibold text-[var(--accent)] hover:underline cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {filteredCategories.map((cat) => (
            <section
              key={cat.id}
              className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden"
            >
              <header className="px-3.5 py-2 bg-[var(--bg-elevated)] border-b border-[var(--border)] flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-[var(--ink)]">{cat.title}</h3>
                <span className="text-[10px] font-mono text-[var(--muted)] tabular-nums">
                  {cat.items.length}
                </span>
              </header>
              <div className="divide-y divide-[var(--border)]">
                {cat.items.map((item) => (
                  <div
                    key={`${cat.id}-${item.operation}`}
                    className="px-3.5 py-2 grid grid-cols-1 sm:grid-cols-[minmax(130px,0.85fr)_minmax(0,1.4fr)] items-start gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--ink)] leading-snug">
                        {item.operation}
                      </div>
                      {item.note && (
                        <div className="text-[10px] text-[var(--muted)] mt-0.5 leading-snug">
                          {item.note}
                        </div>
                      )}
                    </div>
                    <code className="block font-mono text-[11px] leading-relaxed bg-[var(--inset)] border border-[var(--border)] rounded-md px-2.5 py-1 text-[var(--ink)] overflow-x-auto whitespace-pre">
                      {item.syntax}
                    </code>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
