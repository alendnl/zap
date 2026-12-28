"use client";

import React from "react";
import { Building2, CheckCircle2, ChevronRight, Users } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import type { UserAdminStats } from "@/types/admin";

export function formatShortDate(isoString?: string | null): string {
  if (!isoString) return "Never";
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) return isoString;
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function formatTimeAgo(isoString?: string | null): string {
  if (!isoString) return "No activity yet";
  const past = new Date(isoString).getTime();
  if (Number.isNaN(past)) return isoString;
  const diffMinutes = Math.floor((Date.now() - past) / 60000);
  if (diffMinutes < 1) return "Just now";
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return formatShortDate(isoString);
}

export interface UsersTableProps {
  users: UserAdminStats[];
  loading: boolean;
  currentPage: number;
  totalPages: number;
  totalUsersCount: number;
  pageSize: number;
  hasActiveFilters: boolean;
  onPageChange: (page: number) => void;
  onSelectUser: (userId: string) => void;
  onResetFilters: () => void;
}

export const UsersTable: React.FC<UsersTableProps> = ({
  users,
  loading,
  currentPage,
  totalPages,
  totalUsersCount,
  pageSize,
  hasActiveFilters,
  onPageChange,
  onSelectUser,
  onResetFilters,
}) => {
  if (!loading && users.length === 0) {
    return (
      <EmptyState
        icon={<Users className="w-5 h-5" />}
        title="No students matched your criteria"
        description="Adjust the college filter or search query to inspect other student records."
        action={
          hasActiveFilters ? (
            <Button variant="primary" size="sm" onClick={onResetFilters}>
              Reset All Filters
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[var(--bg-elevated)] text-[11px] font-semibold text-[var(--muted)]">
              <th className="py-3 px-4">Student</th>
              <th className="py-3 px-4">College</th>
              <th className="py-3 px-4">Questions Solved</th>
              <th className="py-3 px-4">Submissions</th>
              <th className="py-3 px-4">Accuracy</th>
              <th className="py-3 px-4">Last Active</th>
              <th className="py-3 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className={`divide-y divide-[var(--border)] text-xs transition-opacity ${loading && users.length > 0 ? "opacity-60" : ""}`}>
            {loading && users.length === 0
              ? Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    {Array.from({ length: 7 }).map((__, colIdx) => (
                      <td key={colIdx} className="py-3.5 px-4">
                        <div className="h-4 rounded bg-[var(--inset)] w-24" />
                      </td>
                    ))}
                  </tr>
                ))
              : users.map((u) => (
                  <tr
                    key={u.id}
                    onClick={() => onSelectUser(u.id)}
                    className="hover:bg-[var(--surface-hover)] transition-colors cursor-pointer group"
                  >
                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-[var(--inset)] border border-[var(--border)] text-[var(--ink)] text-xs font-bold flex items-center justify-center shrink-0">
                          {u.name.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--ink)] truncate group-hover:text-[var(--accent)] transition-colors">
                            {u.name}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                            <span className="truncate max-w-[170px]">{u.email}</span>
                            <span className="font-mono text-[10px] px-1.5 py-0.5 bg-[var(--inset)] border border-[var(--border-muted)] rounded text-[var(--subtle)]">
                              {u.studentId}
                            </span>
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--inset)] border border-[var(--border)] text-[11px] font-medium text-[var(--ink)] max-w-[200px] truncate">
                        <Building2 className="w-3 h-3 text-[var(--subtle)] shrink-0" />
                        <span className="truncate">{u.collegeName}</span>
                      </span>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="flex flex-col gap-1.5">
                        <Badge variant="easy" icon={<CheckCircle2 className="w-3 h-3" />} className="w-fit font-bold">
                          {u.totalSolved} Solved
                        </Badge>
                        <div className="flex items-center gap-1 text-[10px] font-mono">
                          <span title={`${u.solvedBreakdown?.easy ?? 0} Easy solved`} className="px-1.5 py-0.5 rounded bg-[var(--easy-bg)] text-[var(--easy)] font-semibold">
                            E:{u.solvedBreakdown?.easy ?? 0}
                          </span>
                          <span title={`${u.solvedBreakdown?.medium ?? 0} Medium solved`} className="px-1.5 py-0.5 rounded bg-[var(--med-bg)] text-[var(--med)] font-semibold">
                            M:{u.solvedBreakdown?.medium ?? 0}
                          </span>
                          <span title={`${u.solvedBreakdown?.hard ?? 0} Hard solved`} className="px-1.5 py-0.5 rounded bg-[var(--hard-bg)] text-[var(--hard)] font-semibold">
                            H:{u.solvedBreakdown?.hard ?? 0}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="font-semibold text-[var(--ink)] tabular-nums">{u.totalSubmissions} runs</div>
                      <div className="text-[11px] text-[var(--muted)] tabular-nums">{u.totalAttempted} problems attempted</div>
                    </td>

                    <td className="py-3.5 px-4">
                      <div className="flex items-center gap-2">
                        <div className="w-16 h-2 rounded-full bg-[var(--inset)] border border-[var(--border-muted)] overflow-hidden">
                          <div className="h-full bg-[var(--accent)] rounded-full" style={{ width: `${Math.min(100, u.accuracyRate)}%` }} />
                        </div>
                        <span className="font-mono font-bold text-[var(--ink)] tabular-nums">{u.accuracyRate}%</span>
                      </div>
                    </td>

                    <td className="py-3.5 px-4 text-[11px] text-[var(--muted)]">
                      <div className="text-[var(--ink)]">{formatTimeAgo(u.lastActiveAt)}</div>
                      <div className="text-[10px] text-[var(--subtle)]">Joined {formatShortDate(u.createdAt)}</div>
                    </td>

                    <td className="py-3.5 px-4 text-right">
                      <Button
                        variant="secondary"
                        size="xs"
                        rightIcon={<ChevronRight className="w-3.5 h-3.5" />}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectUser(u.id);
                        }}
                      >
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
          </tbody>
        </table>
      </div>

      {totalUsersCount > 0 && (
        <div className="px-4 pb-3 border-t border-[var(--border)] bg-[var(--bg-elevated)]">
          <PaginationBar
            page={currentPage}
            totalPages={totalPages}
            totalItems={totalUsersCount}
            pageSize={pageSize}
            itemLabel="students"
            disabled={loading}
            onPageChange={onPageChange}
          />
        </div>
      )}
    </div>
  );
};
