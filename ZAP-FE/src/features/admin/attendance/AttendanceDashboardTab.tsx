"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Download, QrCode, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { DEFAULT_FACE_AUTH_ENABLED } from "@/config/attendance";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  attendanceApi,
  downloadAttendanceCsv,
} from "@/services/attendanceApi";
import type {
  AttendanceAttemptLog,
  AttendanceDashboardOverview,
  AttendanceRecord,
  AttendanceSessionSummary,
  StudentAttendanceAggregate,
} from "@/types/attendance";
import { FilterToolbar } from "@/features/admin/shared/FilterToolbar";
import { KpiStrip, type KpiMetricItem } from "@/features/admin/shared/KpiStrip";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PaginationBar } from "@/components/ui/PaginationBar";
import { useToast } from "@/components/ui/ToastProvider";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn } from "@/lib/cn";

type DashboardSubTab = "records" | "students" | "sessions" | "attempts";
type DateRangeOption = "today" | "7d" | "30d" | "all";

const PAGE_SIZE = 10;

export interface AttendanceDashboardTabProps {
  adminEmail: string;
  refreshSignal?: number;
  onResumeSession?: (session: AttendanceSessionSummary) => void;
}

export const AttendanceDashboardTab: React.FC<AttendanceDashboardTabProps> = ({
  adminEmail,
  refreshSignal = 0,
  onResumeSession,
}) => {
  const toast = useToast();

  const [subTab, setSubTab] = useState<DashboardSubTab>("records");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebouncedValue(searchQuery, 250);
  const [batchFilter, setBatchFilter] = useState("ALL");
  const [subjectFilter, setSubjectFilter] = useState("ALL");
  const [sessionFilter, setSessionFilter] = useState("ALL");
  const [dateRange, setDateRange] = useState<DateRangeOption>("all");
  const [exactDate, setExactDate] = useState("");
  const [page, setPage] = useState(1);

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [overview, setOverview] = useState<AttendanceDashboardOverview | null>(null);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [recordsTotal, setRecordsTotal] = useState(0);
  const [recordsTotalPages, setRecordsTotalPages] = useState(1);
  const [studentReports, setStudentReports] = useState<StudentAttendanceAggregate[]>([]);
  const [reportsTotal, setReportsTotal] = useState(0);
  const [reportsTotalPages, setReportsTotalPages] = useState(1);
  const [sessions, setSessions] = useState<AttendanceSessionSummary[]>([]);
  const [attempts, setAttempts] = useState<AttendanceAttemptLog[]>([]);
  const [deletingTarget, setDeletingTarget] = useState<AttendanceRecord | null>(null);
  const [confirmDeleteAllOpen, setConfirmDeleteAllOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [ov, sessList] = await Promise.all([
        attendanceApi.getOverview(adminEmail),
        attendanceApi.listSessions(adminEmail),
      ]);
      setOverview(ov);
      setSessions(sessList);

      const query = {
        classBatch: batchFilter,
        subject: subjectFilter,
        sessionId: sessionFilter,
        dateRange: exactDate ? "all" : dateRange,
        exactDate: exactDate || undefined,
        search: debouncedSearch,
        page,
        limit: PAGE_SIZE,
      };

      if (subTab === "records") {
        const res = await attendanceApi.listRecords(adminEmail, query);
        setRecords(res.items);
        setRecordsTotal(res.total);
        setRecordsTotalPages(res.totalPages);
      } else if (subTab === "students") {
        const res = await attendanceApi.getStudentReports(adminEmail, query);
        setStudentReports(res.items);
        setReportsTotal(res.total);
        setReportsTotalPages(res.totalPages);
      } else if (subTab === "attempts") {
        const res = await attendanceApi.listAttempts(
          adminEmail,
          sessionFilter !== "ALL" ? sessionFilter : undefined
        );
        setAttempts(res);
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load attendance data.");
    } finally {
      setLoading(false);
    }
  }, [
    adminEmail,
    batchFilter,
    dateRange,
    debouncedSearch,
    exactDate,
    page,
    sessionFilter,
    subTab,
    subjectFilter,
    toast,
  ]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshSignal]);

  const handleResetFilters = () => {
    setSearchQuery("");
    setBatchFilter("ALL");
    setSubjectFilter("ALL");
    setSessionFilter("ALL");
    setDateRange("all");
    setExactDate("");
    setPage(1);
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    batchFilter !== "ALL" ||
    subjectFilter !== "ALL" ||
    sessionFilter !== "ALL" ||
    dateRange !== "all" ||
    Boolean(exactDate);

  const handleExportCsv = async () => {
    setExporting(true);
    try {
      const res = await attendanceApi.listRecords(adminEmail, {
        classBatch: batchFilter,
        subject: subjectFilter,
        sessionId: sessionFilter,
        dateRange: exactDate ? "all" : dateRange,
        exactDate: exactDate || undefined,
        search: debouncedSearch,
        page: 1,
        limit: 500,
      });
      const count = downloadAttendanceCsv(res.items);
      if (count > 0) {
        toast.success(`Exported ${count} attendance record${count === 1 ? "" : "s"}.`);
      } else {
        toast.info("No matching records to export.");
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(false);
    }
  };

  const handleCloseSession = async (sessionId: string) => {
    try {
      await attendanceApi.closeSession(adminEmail, sessionId);
      toast.success("Session closed.");
      void loadData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to close session.");
    }
  };

  const handleConfirmDeleteSingle = async () => {
    if (!deletingTarget) return;
    setDeleting(true);
    try {
      await attendanceApi.deleteRecord(adminEmail, deletingTarget.id);
      toast.success(`Deleted attendance entry for ${deletingTarget.studentName}.`);
      setDeletingTarget(null);
      void loadData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to delete attendance entry.");
    } finally {
      setDeleting(false);
    }
  };

  const handleConfirmDeleteAll = async () => {
    setDeleting(true);
    try {
      const res = await attendanceApi.deleteAllRecords(adminEmail);
      toast.success(res.message);
      setConfirmDeleteAllOpen(false);
      setPage(1);
      void loadData();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to delete all attendance entries.");
    } finally {
      setDeleting(false);
    }
  };

  const kpiItems: KpiMetricItem[] = useMemo(
    () => [
      {
        id: "total-records",
        label: "Total Check-Ins",
        value: overview?.totalRecords ?? 0,
        hint: "Stored in attendance_records",
        tone: "accent",
      },
      {
        id: "unique-students",
        label: "Unique Students",
        value: overview?.uniqueStudents ?? 0,
        hint: "Distinct verified emails",
        tone: "easy",
      },
      {
        id: "active-sessions",
        label: "Active / Total Sessions",
        value: `${overview?.activeSessions ?? 0} / ${overview?.totalSessions ?? 0}`,
        hint: "Rolling QR sessions",
      },
      {
        id: "rejected-attempts",
        label: "Blocked / Expired Scans",
        value: overview?.rejectedAttempts ?? 0,
        hint: "Replay, expired QR, or full cap",
        tone: (overview?.rejectedAttempts ?? 0) > 0 ? "medium" : "default",
      },
    ],
    [overview]
  );

  return (
    <div className="space-y-4">
      <KpiStrip items={kpiItems} columns={4} />

      {/* Sub-navigation + Export */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Attendance dashboard views"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--inset)] p-1"
        >
          {(
            [
              { id: "records", label: "Real-Time Records" },
              { id: "students", label: "Student-Wise Report" },
              { id: "sessions", label: "Session History" },
              { id: "attempts", label: "Blocked Scans" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={subTab === item.id}
              onClick={() => {
                setSubTab(item.id);
                setPage(1);
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                subTab === item.id
                  ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)] font-semibold"
                  : "text-[var(--muted)] hover:text-[var(--ink)] border border-transparent"
              )}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            onClick={() => void loadData()}
            loading={loading}
          >
            Refresh
          </Button>
          <Button
            variant="primary"
            size="sm"
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={() => void handleExportCsv()}
            loading={exporting}
          >
            Export CSV
          </Button>
          <Button
            variant="danger"
            size="sm"
            leftIcon={<Trash2 className="w-3.5 h-3.5" />}
            disabled={(overview?.totalRecords ?? 0) === 0}
            onClick={() => setConfirmDeleteAllOpen(true)}
          >
            Delete All
          </Button>
        </div>
      </div>

      {/* Compact ZAP FilterToolbar (Option A) */}
      {(subTab === "records" || subTab === "students") && (
        <FilterToolbar
          searchValue={searchQuery}
          onSearchChange={(val) => {
            setSearchQuery(val);
            setPage(1);
          }}
          searchPlaceholder="Search student name, email ID, or college ID..."
          searchAriaLabel="Search attendance records"
          hasActiveFilters={hasActiveFilters}
          onReset={handleResetFilters}
        >
          <select
            aria-label="Filter by class or batch"
            value={batchFilter}
            onChange={(e) => {
              setBatchFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-2.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          >
            <option value="ALL">All Batches</option>
            {(overview?.batches ?? []).map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by subject"
            value={subjectFilter}
            onChange={(e) => {
              setSubjectFilter(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-2.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          >
            <option value="ALL">All Subjects</option>
            {(overview?.subjects ?? []).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          {subTab === "records" && (
            <select
              aria-label="Filter by session"
              value={sessionFilter}
              onChange={(e) => {
                setSessionFilter(e.target.value);
                setPage(1);
              }}
              className="h-9 max-w-[220px] rounded-lg border border-[var(--border)] bg-[var(--inset)] px-2.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
            >
              <option value="ALL">All Sessions</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.classBatch} · {s.subject} ({s.sessionDate})
                </option>
              ))}
            </select>
          )}

          <div
            role="group"
            aria-label="Quick date range"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1"
          >
            {(
              [
                { id: "today", label: "Today" },
                { id: "7d", label: "7d" },
                { id: "30d", label: "30d" },
                { id: "all", label: "All" },
              ] as const
            ).map((opt) => {
              const active = !exactDate && dateRange === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setExactDate("");
                    setDateRange(opt.id);
                    setPage(1);
                  }}
                  aria-pressed={active}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer",
                    active
                      ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)]"
                      : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <input
            type="date"
            aria-label="Filter by exact date"
            value={exactDate}
            onChange={(e) => {
              setExactDate(e.target.value);
              setPage(1);
            }}
            className="h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-2.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
          />
        </FilterToolbar>
      )}

      {/* Table Content */}
      {subTab === "records" && (
        <div className="space-y-3">
          {records.length === 0 && !loading ? (
            <EmptyState
              title="No attendance records match these filters"
              description="Start a rolling QR session or clear filters to inspect check-ins."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--bg-elevated)] font-mono text-[11px] uppercase tracking-wider text-[var(--muted)]">
                    <th className="py-2.5 px-3">FCFS #</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Email ID</th>
                    <th className="py-2.5 px-3">College ID</th>
                    <th className="py-2.5 px-3">Batch · Subject</th>
                    <th className="py-2.5 px-3">Date &amp; Timestamp</th>
                    <th className="py-2.5 px-3">Verification</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-muted)]">
                  {records.map((rec) => (
                    <tr key={rec.id} className="hover:bg-[var(--surface-hover)] transition-colors">
                      <td className="py-2.5 px-3 font-mono font-semibold text-[var(--accent)]">
                        #{rec.fcfsRank}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-[var(--ink)]">
                        {rec.studentName}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[var(--muted)]">{rec.email}</td>
                      <td className="py-2.5 px-3 font-mono text-[var(--ink)]">{rec.studentId}</td>
                      <td className="py-2.5 px-3">
                        <span className="font-medium text-[var(--ink)]">{rec.classBatch}</span>
                        <span className="text-[var(--muted)]"> · {rec.subject}</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[var(--muted)] whitespace-nowrap">
                        {rec.sessionDate} · {new Date(rec.markedAt).toLocaleTimeString()}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge variant="accent" className="font-mono">
                          {DEFAULT_FACE_AUTH_ENABLED ? rec.verificationMethod || "QR+FACE" : "QR"}
                          {DEFAULT_FACE_AUTH_ENABLED && typeof rec.faceMatchScore === "number"
                            ? ` · ${rec.faceMatchScore}%`
                            : ""}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <Button
                          variant="ghost"
                          size="xs"
                          leftIcon={<Trash2 className="w-3.5 h-3.5 text-[var(--hard)]" />}
                          aria-label={`Delete attendance entry for ${rec.studentName}`}
                          onClick={() => setDeletingTarget(rec)}
                          className="text-[var(--hard)] hover:bg-[var(--hard-bg)]"
                        >
                          Delete
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <PaginationBar
            page={page}
            totalPages={recordsTotalPages}
            onPageChange={setPage}
            totalItems={recordsTotal}
            pageSize={PAGE_SIZE}
            itemLabel="records"
          />
        </div>
      )}

      {subTab === "students" && (
        <div className="space-y-3">
          {studentReports.length === 0 && !loading ? (
            <EmptyState
              title="No student attendance summaries found"
              description="Student-wise reports aggregate automatically as sessions receive check-ins."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--bg-elevated)] font-mono text-[11px] uppercase tracking-wider text-[var(--muted)]">
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Email ID</th>
                    <th className="py-2.5 px-3">College ID</th>
                    <th className="py-2.5 px-3">Attended</th>
                    <th className="py-2.5 px-3">Attendance %</th>
                    <th className="py-2.5 px-3">Subjects</th>
                    <th className="py-2.5 px-3">Last Check-In</th>
                    {DEFAULT_FACE_AUTH_ENABLED && <th className="py-2.5 px-3 text-right">Face ID</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-muted)]">
                  {studentReports.map((row) => (
                    <tr key={row.email} className="hover:bg-[var(--surface-hover)] transition-colors">
                      <td className="py-2.5 px-3 font-medium text-[var(--ink)]">
                        {row.studentName}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[var(--muted)]">{row.email}</td>
                      <td className="py-2.5 px-3 font-mono text-[var(--ink)]">{row.studentId}</td>
                      <td className="py-2.5 px-3 font-mono">
                        {row.attendedCount} / {row.totalMatchingSessions}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge
                          variant={
                            row.attendanceRate >= 75
                              ? "easy"
                              : row.attendanceRate >= 50
                              ? "warning"
                              : "danger"
                          }
                        >
                          {row.attendanceRate}%
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap gap-1">
                          {row.subjects.map((subj) => (
                            <Badge key={subj} variant="neutral">
                              {subj}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[var(--muted)] whitespace-nowrap">
                        {new Date(row.lastMarkedAt).toLocaleString()}
                      </td>
                      {DEFAULT_FACE_AUTH_ENABLED && (
                        <td className="py-2.5 px-3 text-right">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={async () => {
                              try {
                                await attendanceApi.resetStudentFace(adminEmail, row.email);
                                toast.success(`Reset Face ID for ${row.studentName}. They will re-enroll on next login.`);
                              } catch (err: unknown) {
                                toast.error(err instanceof Error ? err.message : "Failed to reset face signature.");
                              }
                            }}
                          >
                            Reset Face
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <PaginationBar
            page={page}
            totalPages={reportsTotalPages}
            onPageChange={setPage}
            totalItems={reportsTotal}
            pageSize={PAGE_SIZE}
            itemLabel="students"
          />
        </div>
      )}

      {subTab === "sessions" && (
        <div className="space-y-3">
          {sessions.length === 0 && !loading ? (
            <EmptyState
              title="No attendance sessions created yet"
              description="Use the QR Session Studio tab to configure and open your first rolling QR."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--bg-elevated)] font-mono text-[11px] uppercase tracking-wider text-[var(--muted)]">
                    <th className="py-2.5 px-3">Batch · Subject</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Refresh</th>
                    <th className="py-2.5 px-3">FCFS Attendance</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-muted)]">
                  {sessions.map((sess) => (
                    <tr key={sess.id} className="hover:bg-[var(--surface-hover)] transition-colors">
                      <td className="py-2.5 px-3">
                        <span className="font-semibold text-[var(--ink)]">{sess.classBatch}</span>
                        <span className="text-[var(--muted)]"> · {sess.subject}</span>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[var(--muted)]">{sess.sessionDate}</td>
                      <td className="py-2.5 px-3 font-mono">{sess.rollingIntervalSeconds}s</td>
                      <td className="py-2.5 px-3 font-mono">
                        <span className="font-semibold text-[var(--ink)]">{sess.markedCount}</span>
                        <span className="text-[var(--muted)]"> / {sess.maxCapacity}</span>
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge variant={sess.status === "ACTIVE" ? "accent" : "neutral"} dot>
                          {sess.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {sess.status === "ACTIVE" && onResumeSession && (
                            <Button
                              variant="secondary"
                              size="xs"
                              leftIcon={<QrCode className="w-3 h-3" />}
                              onClick={() => onResumeSession(sess)}
                            >
                              Show QR
                            </Button>
                          )}
                          {sess.status === "ACTIVE" && (
                            <Button
                              variant="danger"
                              size="xs"
                              onClick={() => void handleCloseSession(sess.id)}
                            >
                              Close
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setSessionFilter(sess.id);
                              setSubTab("records");
                              setPage(1);
                            }}
                          >
                            Records
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {subTab === "attempts" && (
        <div className="space-y-3">
          {attempts.length === 0 && !loading ? (
            <EmptyState
              icon={<ShieldAlert className="w-5 h-5" />}
              title="No blocked or expired scan attempts"
              description="Rejected screenshot replays, expired QRs, and post-capacity scans appear here."
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] bg-[var(--bg-elevated)] font-mono text-[11px] uppercase tracking-wider text-[var(--muted)]">
                    <th className="py-2.5 px-3">Student</th>
                    <th className="py-2.5 px-3">Email</th>
                    <th className="py-2.5 px-3">College ID</th>
                    <th className="py-2.5 px-3">Reason</th>
                    <th className="py-2.5 px-3">Attempted At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-muted)]">
                  {attempts.map((att) => (
                    <tr key={att.id} className="hover:bg-[var(--surface-hover)] transition-colors">
                      <td className="py-2.5 px-3 font-medium text-[var(--ink)]">
                        {att.studentName || "Unknown"}
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[var(--muted)]">{att.email}</td>
                      <td className="py-2.5 px-3 font-mono">{att.studentId}</td>
                      <td className="py-2.5 px-3">
                        <Badge variant="danger">{att.reason}</Badge>
                      </td>
                      <td className="py-2.5 px-3 font-mono text-[var(--muted)]">
                        {new Date(att.attemptedAt).toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deletingTarget)}
        onClose={() => setDeletingTarget(null)}
        onConfirm={handleConfirmDeleteSingle}
        loading={deleting}
        variant="danger"
        title="Delete Attendance Entry?"
        description={
          deletingTarget
            ? `Remove ${deletingTarget.studentName} (${deletingTarget.email}) from ${deletingTarget.classBatch} · ${deletingTarget.subject}? This also frees their FCFS slot.`
            : undefined
        }
        confirmLabel="Delete Entry"
      />

      <ConfirmDialog
        open={confirmDeleteAllOpen}
        onClose={() => setConfirmDeleteAllOpen(false)}
        onConfirm={handleConfirmDeleteAll}
        loading={deleting}
        variant="danger"
        title="Delete All Attendance Entries?"
        description={`This permanently removes all ${overview?.totalRecords ?? 0} attendance record(s) from the database and resets all session check-in counts to 0.`}
        confirmLabel="Delete All Entries"
      />
    </div>
  );
};
