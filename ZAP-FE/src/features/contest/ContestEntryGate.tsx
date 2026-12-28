"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowLeft, BookOpen, CalendarClock, Code2, Loader2, Play, ShieldAlert, Trophy, Zap } from "lucide-react";
import { ThemeToggle } from "@/components/layout/ThemeToggle";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/ToastProvider";
import { useAuthSession } from "@/hooks/useAuthSession";
import { contestApi } from "@/services/contestApi";
import type { Student } from "@/types/auth";
import type { Contest, ContestStartResponse } from "@/types/contest";

export interface ContestEntryGateProps {
  contest: Contest;
  onSessionStarted: (session: ContestStartResponse, activeStudent: Student) => void;
}

function getScheduleMeta(contest: Contest) {
  const now = Date.now();
  const startMs = contest.startTime ? new Date(contest.startTime).getTime() : NaN;
  const endMs = contest.endTime ? new Date(contest.endTime).getTime() : NaN;
  if (!Number.isNaN(startMs) && now < startMs) return { state: "UPCOMING" as const, label: "Upcoming" };
  if (!Number.isNaN(endMs) && now > endMs) return { state: "ENDED" as const, label: "Window Ended" };
  if (!Number.isNaN(startMs) || !Number.isNaN(endMs)) return { state: "LIVE" as const, label: "Live Window" };
  return { state: "UNSCHEDULED" as const, label: "Open Access" };
}

function formatScheduleDate(iso?: string): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export const ContestEntryGate: React.FC<ContestEntryGateProps> = ({ contest, onSessionStarted }) => {
  const { student } = useAuthSession({ skipAdminCheck: true });
  const toast = useToast();

  const [starting, setStarting] = useState(false);
  const [archivedSession, setArchivedSession] = useState<ContestStartResponse | null>(null);
  const [checkingArchived, setCheckingArchived] = useState(false);

  const isArchived = contest.status === "ARCHIVED" || contest.status === "COMPLETED";
  const schedule = useMemo(() => getScheduleMeta(contest), [contest]);
  const startStr = formatScheduleDate(contest.startTime);
  const endStr = formatScheduleDate(contest.endTime);

  useEffect(() => {
    if (!isArchived || !student) { setArchivedSession(null); return; }
    let active = true;
    setCheckingArchived(true);
    const sid = student.id || student._id || student.studentId;
    void contestApi.start(contest.id || contest.slug, sid, student.email, student.name, student.collegeName)
      .then((res) => { if (active) setArchivedSession(res.alreadySubmitted && res.submission ? res : null); })
      .catch(() => { if (active) setArchivedSession(null); })
      .finally(() => { if (active) setCheckingArchived(false); });
    return () => { active = false; };
  }, [contest.id, contest.slug, isArchived, student]);

  const handleStart = async () => {
    if (!student) return;
    if (archivedSession) { onSessionStarted(archivedSession, student); return; }
    if (isArchived || schedule.state === "UPCOMING") return;
    setStarting(true);
    try {
      const sid = student.id || student._id || student.studentId;
      const session = await contestApi.start(contest.id || contest.slug, sid, student.email, student.name, student.collegeName);
      onSessionStarted(session, student);
    } catch (err: unknown) {
      toast.error("Unable to enter assessment", err instanceof Error ? err.message : "Please check your connection and retry.");
    } finally { setStarting(false); }
  };

  const mcqCount = contest.mcqConfig?.totalQuestions ?? (contest.hasMcq ? 25 : 0);
  const codingCount = contest.codingConfig?.totalQuestions ?? (contest.hasCoding ? 3 : 0);
  const requiredCollege = contest.targetCollege?.trim() || "";
  const requiredEmails = (contest.targetEmails ?? [])
    .map((em) => em.trim().toLowerCase())
    .filter(Boolean);
  const isEmailRestricted = requiredEmails.length > 0;
  const isRestrictedContest = Boolean(requiredCollege || isEmailRestricted);
  const isCollegeMismatch = Boolean(
    requiredCollege &&
      student &&
      (student.collegeName || "").trim().toLowerCase() !== requiredCollege.toLowerCase()
  );
  const isEmailMismatch = Boolean(
    isEmailRestricted &&
      student &&
      !requiredEmails.includes((student.email || "").trim().toLowerCase())
  );
  const enterDisabled =
    starting ||
    checkingArchived ||
    schedule.state === "UPCOMING" ||
    (isArchived && !archivedSession) ||
    isCollegeMismatch ||
    isEmailMismatch;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)] flex flex-col">
      <header className="h-[52px] border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/?tab=contest" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--muted)] hover:text-[var(--ink)] transition-colors">
            <ArrowLeft className="w-4 h-4" /><span className="hidden sm:inline">All Contests</span>
          </Link>
          <div className="h-4 w-px bg-[var(--border)]" />
          <div className="flex items-center gap-2 text-xs">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-ink)]"><Zap className="w-3.5 h-3.5 fill-current" /></span>
            <span className="font-bold text-[var(--ink)] truncate">Assessment Lobby</span>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          {student && (
            <div className="flex items-center gap-2 px-3 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs">
              <span className="w-2 h-2 rounded-full bg-[var(--easy)]" />
              <span className="font-semibold max-w-[140px] truncate">{student.name}</span>
            </div>
          )}
          <ThemeToggle className="w-8 h-8" />
        </div>
      </header>

      <main className="flex-1 max-w-4xl mx-auto px-4 py-8 sm:py-12 w-full">
        <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={isArchived ? "warning" : "success"} dot>{contest.status} Assessment</Badge>
            <Badge variant="info">{contest.durationMinutes} Minutes</Badge>
            <Badge variant="accent" icon={<Trophy className="w-3 h-3" />}>{contest.totalPoints} Total Marks</Badge>
            {(startStr || endStr) && (
              <Badge variant={schedule.state === "LIVE" ? "success" : schedule.state === "UPCOMING" ? "warning" : "neutral"} icon={<CalendarClock className="w-3 h-3" />}>
                {schedule.label}{startStr ? ` · ${startStr}` : ""}{endStr ? ` – ${endStr}` : ""}
              </Badge>
            )}
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl sm:text-3xl font-bold text-[var(--ink)] tracking-tight">{contest.title}</h1>
            <p className="text-sm text-[var(--muted)] leading-relaxed whitespace-pre-line">{contest.description}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {contest.hasMcq && (
              <div className="p-4 rounded-xl border border-[var(--info)]/30 bg-[var(--info-bg)] flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--info)] flex items-center justify-center shrink-0"><BookOpen className="w-4 h-4" /></div>
                <div>
                  <h4 className="text-xs font-bold text-[var(--ink)]">Section 1: Multiple Choice ({mcqCount})</h4>
                  <p className="text-[11px] text-[var(--muted)] leading-relaxed mt-0.5">Conceptual questions across DSA and CS fundamentals.</p>
                </div>
              </div>
            )}
            {contest.hasCoding && (
              <div className="p-4 rounded-xl border border-[var(--easy)]/30 bg-[var(--easy-bg)] flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--easy)] flex items-center justify-center shrink-0"><Code2 className="w-4 h-4" /></div>
                <div>
                  <h4 className="text-xs font-bold text-[var(--ink)]">Section 2: Coding Challenges ({codingCount})</h4>
                  <p className="text-[11px] text-[var(--muted)] leading-relaxed mt-0.5">Algorithmic problems in the Monaco IDE with live test execution.</p>
                </div>
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-[var(--inset)] border border-[var(--border)] text-xs space-y-2 text-[var(--muted)]">
            <div className="flex items-center gap-2 font-semibold text-[var(--ink)]"><ShieldAlert className="w-4 h-4 text-[var(--accent)]" /><span>Proctoring &amp; Integrity Guidelines</span></div>
            <ul className="space-y-1 pl-5 list-disc text-[11px]">
              <li>Timer starts immediately upon entering the assessment.</li>
              {(contest.proctoringConfig?.fullscreenExitEnabled ?? true) && <li>Assessment runs continuously in Fullscreen Mode.</li>}
              {(contest.proctoringConfig?.tabSwitchEnabled ?? true) && <li>Tab switches and window focus losses are recorded.</li>}
              {(contest.proctoringConfig?.copyPasteInterceptionEnabled ?? true) && <li>Copy, cut, paste, and right-click context actions are disabled.</li>}
              <li>Answers and code drafts synchronize automatically.</li>
            </ul>
          </div>

          {isArchived && !archivedSession && (
            <div className="p-4 rounded-xl bg-[var(--med-bg)] border border-[var(--med)]/30 text-[var(--med)] text-xs flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">This assessment has been archived.</p>
                <p className="opacity-90 mt-0.5 text-[var(--ink)]/80">New attempts are closed. Candidates with a submitted attempt can still view their scorecard.</p>
              </div>
            </div>
          )}

          {isRestrictedContest && (
            <div className="p-4 rounded-xl bg-[var(--accent-soft)] border border-[var(--accent-border)] text-xs flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              <div className="space-y-1">
                {requiredCollege && (
                  <p className="font-semibold text-[var(--ink)]">
                    Restricted to {requiredCollege} students
                  </p>
                )}
                {isEmailRestricted && (
                  <p className="font-semibold text-[var(--ink)]">
                    Restricted to invited participants only
                  </p>
                )}
                {isCollegeMismatch && student && (
                  <p className="text-[var(--hard)]">
                    Your account is registered under <strong>{student.collegeName || "another institution"}</strong>, so you are not eligible to enter this assessment.
                  </p>
                )}
                {isEmailMismatch && student && (
                  <p className="text-[var(--hard)]">
                    Your account (<strong>{student.email}</strong>) is not on the invited participants list for this assessment.
                  </p>
                )}
              </div>
            </div>
          )}

          {student && (
            <div className="pt-3 flex flex-col sm:flex-row items-center justify-between gap-4 border-t border-[var(--border-muted)]">
              <div className="text-xs text-[var(--muted)]">Participating as <strong className="text-[var(--ink)]">{student.name}</strong> ({student.email})</div>
              <Button variant="primary" size="lg" loading={starting || checkingArchived} disabled={enterDisabled} onClick={() => void handleStart()} leftIcon={starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4 fill-current" />}>
                {archivedSession ? "View Submitted Scorecard" : isArchived ? "Assessment Archived" : schedule.state === "UPCOMING" ? "Not Open Yet" : "Enter Assessment Now"}
              </Button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
