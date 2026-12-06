"use client";

import React, { useMemo } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/cn";

export interface PaginationBarProps {
  page: number;
  totalPages: number;
  onPageChange: (nextPage: number) => void;
  totalItems?: number;
  pageSize?: number;
  itemLabel?: string;
  disabled?: boolean;
  className?: string;
}

type PageToken = number | "ellipsis-left" | "ellipsis-right";

function buildPageTokens(currentPage: number, totalPages: number): PageToken[] {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }

  const tokens: PageToken[] = [1];
  if (currentPage <= 4) {
    tokens.push(2, 3, 4, 5, "ellipsis-right", totalPages);
    return tokens;
  }

  if (currentPage >= totalPages - 3) {
    tokens.push(
      "ellipsis-left",
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages
    );
    return tokens;
  }

  tokens.push(
    "ellipsis-left",
    currentPage - 1,
    currentPage,
    currentPage + 1,
    "ellipsis-right",
    totalPages
  );
  return tokens;
}

export const PaginationBar: React.FC<PaginationBarProps> = ({
  page,
  totalPages,
  onPageChange,
  totalItems,
  pageSize = 10,
  itemLabel = "items",
  disabled = false,
  className,
}) => {
  const safeTotalPages = Math.max(1, totalPages);
  const safePage = Math.min(Math.max(1, page), safeTotalPages);

  const tokens = useMemo(
    () => buildPageTokens(safePage, safeTotalPages),
    [safePage, safeTotalPages]
  );

  const rangeText = useMemo(() => {
    if (typeof totalItems !== "number" || totalItems <= 0) return null;
    const start = (safePage - 1) * pageSize + 1;
    const end = Math.min(totalItems, safePage * pageSize);
    return `Showing ${start}–${end} of ${totalItems} ${itemLabel}`;
  }, [itemLabel, pageSize, safePage, totalItems]);

  if (safeTotalPages <= 1 && !rangeText) return null;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-3 pt-2",
        className
      )}
    >
      {rangeText ? (
        <p className="text-xs text-[var(--muted)] tabular-nums">{rangeText}</p>
      ) : (
        <span className="text-xs text-[var(--muted)] tabular-nums">
          Page {safePage} of {safeTotalPages}
        </span>
      )}

      {safeTotalPages > 1 && (
        <nav aria-label="Pagination" className="flex items-center gap-1">
          <button
            type="button"
            disabled={disabled || safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label="Previous page"
            className={cn(
              "inline-flex items-center justify-center h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer",
              "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]",
              "disabled:opacity-40 disabled:cursor-not-allowed"
            )}
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline ml-1">Prev</span>
          </button>

          {tokens.map((token) => {
            if (token === "ellipsis-left" || token === "ellipsis-right") {
              return (
                <span
                  key={token}
                  aria-hidden="true"
                  className="px-1.5 text-xs text-[var(--subtle)] select-none"
                >
                  …
                </span>
              );
            }

            const isActive = token === safePage;
            return (
              <button
                key={token}
                type="button"
                disabled={disabled}
                onClick={() => onPageChange(token)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "inline-flex items-center justify-center min-w-[32px] h-8 px-2 rounded-lg border text-xs font-medium tabular-nums transition-colors cursor-pointer",
                  isActive
                    ? "bg-[var(--accent)] text-[var(--accent-ink)] border-transparent font-semibold"
                    : "bg-[var(--surface)] text-[var(--muted)] border-[var(--border)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]",
                  "disabled:opacity-40 disabled:cursor-not-allowed"
                )}
              >
                {token}
              </button>
            );
          })}

          <button
            type="button"
            disabled={disabled || safePage >= safeTotalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label="Next page"
            className={cn(
              "inline-flex items-center justify-center h-8 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer",
              "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--surface-hover)]",
              "disabled:opacity-40 disabled:cursor-not-allowed"
            )}
          >
            <span className="hidden sm:inline mr-1">Next</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </nav>
      )}
    </div>
  );
};
