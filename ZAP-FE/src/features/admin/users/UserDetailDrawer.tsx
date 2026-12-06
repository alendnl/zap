"use client";

import React from "react";
import Link from "next/link";
import { Activity, AlertTriangle, CheckCircle2, Clock, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Drawer } from "@/components/ui/Drawer";
import { getDifficultyStyle, getVerdictStyle } from "@/config/statusStyles";
import type { UserDetailActivityResponse } from "@/types/admin";
import { formatShortDate, formatTimeAgo } from "./UsersTable";

export interface UserDetailDrawerProps {
  userId: string | null;
  userDetail: UserDetailActivityResponse | null;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onRetry: () => void;
}

export const UserDetailDrawer: React.FC<UserDetailDrawerProps> = ({
  userId,
  userDetail,
  loading,
  error,
  onClose,
  onRetry,
}) => {
  return (
    <Drawer
      open={Boolean(userId)}
      onClose={onClose}
      side="right"
      size="lg"
      title={
        <div className="flex items-center gap-2.5">
          <span className="w-8 h-8 rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] font-bold text-xs flex items-center justify-center shrink-0">
            {userDetail?.name?.charAt(0).toUpperCase() || "U"}
          </span>
          <span className="truncate">{userDetail?.name || "Student Details"}</span>
        </div>
      }
      subtitle={userDetail?.email || "Candidate performance dossier"}
    >
      <div className="space-y-6">
        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-6 h-6 text-[var(--accent)] animate-spin" />
            <p className="text-xs text-[var(--muted)]">Loading student activity...</p>
          </div>
        ) : error ? (
          <div className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] p-4 text-center space-y-3">
            <AlertTriangle className="w-6 h-6 text-[var(--hard)] mx-auto" />
            <p className="text-xs font-medium text-[var(--hard)]">{error}</p>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          </div>
        ) : userDetail ? (
          <>
            <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--inset)] grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <div className="text-[10px] text-[var(--subtle)] uppercase font-semibold">Student ID</div>
                <div className="font-mono font-medium text-[var(--ink)] mt-0.5">{userDetail.studentId}</div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--subtle)] uppercase font-semibold">Institution</div>
                <div className="font-medium text-[var(--ink)] truncate mt-0.5">{userDetail.collegeName}</div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--subtle)] uppercase font-semibold">Pass Rate</div>
                <div className="font-bold text-[var(--easy)] mt-0.5 tabular-nums">{userDetail.accuracyRate}%</div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--subtle)] uppercase font-semibold">Last Active</div>
                <div className="font-medium text-[var(--ink)] mt-0.5" title={formatShortDate(userDetail.lastActiveAt)}>
                  {formatTimeAgo(userDetail.lastActiveAt)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--subtle)] uppercase font-semibold">Account Created</div>
                <div className="text-[var(--ink)] mt-0.5">{formatShortDate(userDetail.createdAt)}</div>
              </div>
              <div>
                <div className="text-[10px] text-[var(--subtle)] uppercase font-semibold">Submissions</div>
                <div className="text-[var(--ink)] mt-0.5 tabular-nums">
                  {userDetail.totalSolved} solved / {userDetail.totalSubmissions} runs
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-2.5">
                <h4 className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[var(--easy)]" />
                  <span>Solved Problems ({userDetail.solvedQuestions?.length ?? 0})</span>
                </h4>
                <div className="flex items-center gap-1 text-[10px] font-mono">
                  <span className="px-1.5 py-0.5 rounded bg-[var(--easy-bg)] text-[var(--easy)] font-semibold">
                    E:{userDetail.solvedBreakdown?.easy ?? 0}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[var(--med-bg)] text-[var(--med)] font-semibold">
                    M:{userDetail.solvedBreakdown?.medium ?? 0}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-[var(--hard-bg)] text-[var(--hard)] font-semibold">
                    H:{userDetail.solvedBreakdown?.hard ?? 0}
                  </span>
                </div>
              </div>

              {userDetail.solvedQuestions && userDetail.solvedQuestions.length > 0 ? (
                <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-xl overflow-hidden text-xs bg-[var(--surface)]">
                  {userDetail.solvedQuestions.map((q) => {
                    const diffMeta = getDifficultyStyle(q.difficulty);
                    return (
                      <div key={q.id} className="p-3 flex items-center justify-between gap-3 hover:bg-[var(--surface-hover)] transition-colors">
                        <div className="min-w-0 flex-1">
                          <Link
                            href={`/?problem=${encodeURIComponent(q.slug)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-[var(--ink)] hover:text-[var(--accent)] inline-flex items-center gap-1.5 max-w-full"
                          >
                            <span className="truncate">{q.title}</span>
                            <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
                          </Link>
                          {q.solvedAt && (
                            <div className="text-[10px] text-[var(--subtle)] mt-0.5">
                              Solved {formatShortDate(q.solvedAt)}
                            </div>
                          )}
                        </div>
                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md uppercase shrink-0 ${diffMeta.className}`}>
                          {diffMeta.label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
                  No accepted solutions yet.
                </div>
              )}
            </div>

            <div>
              <h4 className="text-xs font-semibold text-[var(--ink)] mb-2.5 flex items-center gap-1.5">
                <Activity className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>Recent Submission Attempts</span>
              </h4>

              {userDetail.recentSubmissions && userDetail.recentSubmissions.length > 0 ? (
                <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-xl overflow-hidden text-xs bg-[var(--surface)]">
                  {userDetail.recentSubmissions.map((sub) => {
                    const verdictMeta = getVerdictStyle(sub.verdict || sub.status);
                    const problemLabel = sub.questionTitle || sub.questionSlug || sub.questionId;
                    return (
                      <div key={sub.id} className="p-3 flex items-center justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-[var(--ink)] truncate">
                            {sub.questionSlug ? (
                              <Link
                                href={`/?problem=${encodeURIComponent(sub.questionSlug)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="hover:text-[var(--accent)] inline-flex items-center gap-1 max-w-full"
                              >
                                <span className="truncate">{problemLabel}</span>
                                <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
                              </Link>
                            ) : (
                              problemLabel
                            )}
                          </div>
                          <div className="text-[10px] text-[var(--muted)] flex flex-wrap items-center gap-2 mt-0.5">
                            {sub.questionSlug && sub.questionTitle && (
                              <span className="font-mono text-[var(--subtle)]">{sub.questionSlug}</span>
                            )}
                            <span className="uppercase font-mono">{sub.language || "N/A"}</span>
                            {typeof sub.executionTimeMs === "number" && (
                              <span className="inline-flex items-center gap-0.5 font-mono text-[var(--ink)]">
                                <Clock className="w-2.5 h-2.5 text-[var(--subtle)]" />
                                {sub.executionTimeMs}ms
                              </span>
                            )}
                            <span>{formatTimeAgo(sub.createdAt)}</span>
                          </div>
                        </div>

                        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-md shrink-0 ${verdictMeta.className}`}>
                          {sub.verdict || sub.status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 text-center text-xs text-[var(--muted)] border border-dashed border-[var(--border)] rounded-xl">
                  No submission logs available.
                </div>
              )}
            </div>
          </>
        ) : (
          <div className="text-center text-xs text-[var(--muted)] py-10">
            Select a student to inspect their activity.
          </div>
        )}
      </div>
    </Drawer>
  );
};
