"use client";

import React, { useCallback, useMemo } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Code2,
  Flame,
  HelpCircle,
  QrCode,
  Radio,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Users,
} from "lucide-react";
import { ATTENDANCE_ENABLED } from "@/config/attendance";
import { AdminShell } from "@/components/layout/AdminShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/ToastProvider";
import type { AdminNavItemId } from "@/config/adminNav";
import { AdminAuthGuard } from "@/features/admin/shared/AdminAuthGuard";
import { KpiStrip, type KpiMetricItem } from "@/features/admin/shared/KpiStrip";
import { queryKeys } from "@/lib/queryKeys";
import { adminApi, type AdminOverviewResponse } from "@/services/adminApi";
import type { Student } from "@/types/auth";

interface NestedOverviewPayload {
  users?: { totalStudents?: number; totalColleges?: number; totalSolvedQuestions?: number; totalSubmissions?: number };
  questions?: { total?: number; published?: number };
  mcq?: { total?: number; published?: number };
  contests?: { total?: number; published?: number };
}

type RawOverview = AdminOverviewResponse & NestedOverviewPayload;

function extractMetrics(raw: RawOverview | null) {
  return {
    totalStudents: raw?.users?.totalStudents ?? raw?.totalStudents ?? 0,
    totalColleges: raw?.users?.totalColleges ?? raw?.totalColleges ?? 0,
    totalSolved: raw?.users?.totalSolvedQuestions ?? raw?.totalSolvedQuestions ?? 0,
    totalSubmissions: raw?.users?.totalSubmissions ?? raw?.totalSubmissions ?? 0,
    questionsTotal: raw?.questions?.total ?? raw?.questionsCount ?? raw?.contentCounts?.questions ?? 0,
    questionsPublished: raw?.questions?.published ?? raw?.publishedQuestionsCount ?? raw?.contentCounts?.publishedQuestions,
    mcqsTotal: raw?.mcq?.total ?? raw?.mcqsCount ?? raw?.contentCounts?.mcqs ?? 0,
    mcqsPublished: raw?.mcq?.published ?? raw?.publishedMcqsCount ?? raw?.contentCounts?.publishedMcqs,
    contestsTotal: raw?.contests?.total ?? raw?.contestsCount ?? raw?.contentCounts?.contests ?? 0,
    contestsPublished: raw?.contests?.published ?? raw?.publishedContestsCount ?? raw?.contentCounts?.publishedContests,
  };
}

const MODULE_ROWS: Array<{
  id: AdminNavItemId;
  title: string;
  pillar: string;
  description: string;
  href: string;
  actionLabel: string;
  icon: typeof Users;
  qaOnly?: boolean;
}> = [
  { id: "users", title: "Users Dashboard", pillar: "Observe", description: "Student profiles, college cohorts, solve velocity, and submission drill-down.", href: "/admin/users", actionLabel: "Explore Users", icon: Users },
  { id: "contests-analytics", title: "Contest Analytics", pillar: "Observe", description: "Score distribution histograms, question pass rates, code inspection, and proctoring logs.", href: "/admin/contests/analytics", actionLabel: "View Telemetry", icon: BarChart3 },
  { id: "questions", title: "Coding Questions", pillar: "Author Studio", description: "Compose algorithmic problems, starter templates, and public/hidden test cases.", href: "/admin/questions", actionLabel: "Author Code", icon: Code2 },
  { id: "mcq", title: "MCQs", pillar: "Author Studio", description: "Create conceptual and code-snippet MCQs with explanations and category tags.", href: "/admin/mcq", actionLabel: "Manage MCQs", icon: HelpCircle },
  { id: "contests", title: "Contests", pillar: "Author Studio", description: "Assemble timed assessments combining MCQs, coding tasks, and proctoring limits.", href: "/admin/contests", actionLabel: "Manage Contests", icon: Trophy },
  { id: "quiz", title: "Live Quiz", pillar: "Author Studio", description: "Host real-time admin-paced speed quizzes with JSON bulk upload and Top-10/Top-6 leaderboards.", href: "/admin/quiz", actionLabel: "Open Quiz Console", icon: Radio },
  { id: "attendance", title: "Attendance Studio", pillar: "Author Studio", description: "Run 5–20s rolling QR attendance sessions with FCFS caps and student-wise reports.", href: "/admin/attendance", actionLabel: "Open Studio", icon: QrCode },
  { id: "load-test", title: "Load Testing Studio", pillar: "Load Testing", description: "In-browser REST API and compiler sandbox stress runner locked to QA lower DB isolation.", href: "/admin/load-test", actionLabel: "Launch Studio", icon: Flame, qaOnly: true },
];
const VISIBLE_MODULES = MODULE_ROWS.filter((row) => row.id !== "attendance" || ATTENDANCE_ENABLED);

const AdminOverviewContent: React.FC<{ student: Student; onLogout: () => void }> = ({ student, onLogout }) => {
  const toast = useToast();
  const {
    data: overviewData,
    isLoading: loading,
    error: queryError,
    refetch,
  } = useQuery({
    queryKey: queryKeys.admin.overview(student.email),
    queryFn: ({ signal }) => adminApi.getOverview(student.email, signal),
  });
  const overviewRaw = (overviewData as RawOverview | undefined) ?? null;
  const error = queryError instanceof Error ? queryError.message : queryError ? "Failed to load admin overview." : null;

  const loadOverview = useCallback(async (notifyOnError = false) => {
    const result = await refetch();
    if (result.error && notifyOnError) {
      const message = result.error instanceof Error ? result.error.message : "Failed to load admin overview.";
      toast.error("Overview refresh failed", message);
    }
  }, [refetch, toast]);

  const m = useMemo(() => extractMetrics(overviewRaw), [overviewRaw]);
  const shellCounts = useMemo<Partial<Record<AdminNavItemId, number>>>(
    () => (overviewRaw ? { users: m.totalStudents, questions: m.questionsTotal, mcq: m.mcqsTotal, contests: m.contestsTotal } : {}),
    [overviewRaw, m]
  );

  const kpiItems = useMemo<KpiMetricItem[]>(() => [
    { id: "students", label: "Registered Students", value: loading && !overviewRaw ? "…" : m.totalStudents, hint: `${m.totalColleges} institutions · ${m.totalSolved} solves` },
    { id: "questions", label: "Coding Challenges", value: loading && !overviewRaw ? "…" : m.questionsTotal, tone: "accent", hint: m.questionsPublished !== undefined ? `${m.questionsPublished} published in arena` : "Unit-test backed problems" },
    { id: "mcqs", label: "MCQs in Database", value: loading && !overviewRaw ? "…" : m.mcqsTotal, tone: "easy", hint: m.mcqsPublished !== undefined ? `${m.mcqsPublished} published in bank` : "Conceptual assessment bank" },
    { id: "contests", label: "Contest Events", value: loading && !overviewRaw ? "…" : m.contestsTotal, tone: "medium", hint: m.contestsPublished !== undefined ? `${m.contestsPublished} published events` : "Timed competitive arenas" },
  ], [loading, overviewRaw, m]);

  const countLabels: Record<AdminNavItemId, string> = {
    overview: "",
    users: `${m.totalStudents} students`,
    "contests-analytics": `${m.contestsTotal} contests`,
    questions: `${m.questionsTotal} problems`,
    mcq: `${m.mcqsTotal} questions`,
    contests: `${m.contestsTotal} events`,
    quiz: "Live Speed Quiz",
    attendance: "Rolling QR",
    "load-test": "zap_platform_lower",
  };

  return (
    <AdminShell
      activeItem="overview"
      counts={shellCounts}
      student={student}
      onLogout={onLogout}
      rightAction={
        <Button variant="secondary" size="sm" loading={loading} leftIcon={<RefreshCw className="w-3.5 h-3.5" />} onClick={() => void loadOverview(true)}>
          Refresh
        </Button>
      }
    >
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--ink)]">Operations & Studio Hub</h1>
            <p className="mt-1 text-xs text-[var(--muted)]">Monitor cohort telemetry, author assessments, and stress-test QA infrastructure.</p>
          </div>
          <Badge variant="accent" dot>{m.totalSubmissions.toLocaleString()} total submissions</Badge>
        </div>

        {error && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-4 py-3 text-xs text-[var(--hard)]">
            <div className="flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /><span>{error}</span></div>
            <Button variant="secondary" size="xs" onClick={() => void loadOverview(true)}>Retry</Button>
          </div>
        )}

        <KpiStrip items={kpiItems} columns={4} />

        <section className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border)] bg-[var(--bg-elevated)]">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink)]">Platform Module Directory</h2>
              <p className="text-[11px] text-[var(--muted)]">Observe telemetry, Author Studio content, and QA Load Testing.</p>
            </div>
            <span className="text-[11px] font-mono text-[var(--subtle)]">{VISIBLE_MODULES.length} modules</span>
          </div>
          <div className="divide-y divide-[var(--border)]">
            {VISIBLE_MODULES.map((row) => {
              const Icon = row.icon;
              return (
                <div key={row.id} className="flex flex-col md:flex-row md:items-center justify-between gap-3 px-4 py-3.5 hover:bg-[var(--surface-hover)] transition-colors">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-lg border border-[var(--border)] bg-[var(--inset)] text-[var(--accent)] flex items-center justify-center shrink-0 mt-0.5">
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link href={row.href} className="text-sm font-semibold text-[var(--ink)] hover:text-[var(--accent)] transition-colors">{row.title}</Link>
                        <Badge variant="neutral">{row.pillar}</Badge>
                        {row.qaOnly && <Badge variant="warning">QA Only</Badge>}
                      </div>
                      <p className="mt-1 text-xs text-[var(--muted)] leading-relaxed">{row.description}</p>
                    </div>
                  </div>
                  <div className="flex items-center justify-between md:justify-end gap-4 shrink-0 pl-11 md:pl-0">
                    <span className="text-xs font-mono text-[var(--subtle)] tabular-nums">
                      {loading && !overviewRaw && !row.qaOnly ? "…" : countLabels[row.id]}
                    </span>
                    <Link href={row.href} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-[var(--accent-border)] hover:text-[var(--accent)] transition-colors whitespace-nowrap">
                      <span>{row.actionLabel}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-[var(--easy-bg)] border border-[var(--easy)]/25 text-[var(--easy)] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-semibold text-[var(--ink)]">QA Environment Isolation Guardrail</p>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                Load testing strictly injects <code className="font-mono text-[var(--easy)]">X-ZAP-ENV: qa</code> to isolate synthetic records inside <code className="font-mono text-[var(--ink)]">zap_platform_lower</code>.
              </p>
            </div>
          </div>
          <Link href="/admin/load-test" className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)] transition-colors shrink-0">
            <span>Manage QA Lower Data</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      </div>
    </AdminShell>
  );
};

export const AdminOverviewView: React.FC = () => (
  <AdminAuthGuard redirectPath="/admin">
    {({ student, logout }) => <AdminOverviewContent student={student} onLogout={logout} />}
  </AdminAuthGuard>
);
