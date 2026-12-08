"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Calendar,
  Clock,
  Maximize2,
  QrCode,
  Radio,
  StopCircle,
  Trash2,
  Users,
} from "lucide-react";
import { AdminShell } from "@/components/layout/AdminShell";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { EmptyState } from "@/components/ui/EmptyState";
import { useToast } from "@/components/ui/ToastProvider";
import { cn } from "@/lib/cn";
import { attendanceApi } from "@/services/attendanceApi";
import type {
  AttendanceRecord,
  AttendanceSessionSummary,
  RollingInterval,
  RollingQrPayload,
} from "@/types/attendance";
import type { Student } from "@/types/auth";
import { AttendanceDashboardTab } from "./AttendanceDashboardTab";
import { FullscreenQrOverlay } from "./FullscreenQrOverlay";
import { RollingQrCanvas } from "./RollingQrCanvas";

const ROLLING_INTERVAL_OPTIONS: readonly RollingInterval[] = [5, 10, 15, 20];

type StudioMainTab = "studio" | "dashboard";

function todayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export interface AttendanceStudioViewProps {
  student: Student;
  onLogout: () => void;
}

export const AttendanceStudioView: React.FC<AttendanceStudioViewProps> = ({
  student,
  onLogout,
}) => {
  const toast = useToast();
  const adminEmail = student.email;

  const [mainTab, setMainTab] = useState<StudioMainTab>("studio");

  // Session configuration form state
  const [classBatch, setClassBatch] = useState("CSE-A (2026)");
  const [subject, setSubject] = useState("");
  const [sessionDate, setSessionDate] = useState(todayDateString);
  const [rollingInterval, setRollingInterval] = useState<RollingInterval>(10);
  const [maxCapacity, setMaxCapacity] = useState<string>("180");
  const [creating, setCreating] = useState(false);

  // Active session & live QR state
  const [activeSessions, setActiveSessions] = useState<AttendanceSessionSummary[]>([]);
  const [selectedSession, setSelectedSession] = useState<AttendanceSessionSummary | null>(null);
  const [qrPayload, setQrPayload] = useState<RollingQrPayload | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);
  const [recentCheckIns, setRecentCheckIns] = useState<AttendanceRecord[]>([]);
  const [fullscreenOpen, setFullscreenOpen] = useState(false);
  const [closingSession, setClosingSession] = useState(false);
  const [deletingCheckIn, setDeletingCheckIn] = useState<AttendanceRecord | null>(null);
  const [deletingCheckInBusy, setDeletingCheckInBusy] = useState(false);
  const [dashboardRefreshSignal, setDashboardRefreshSignal] = useState(0);

  const knownBatchesRef = useRef<string[]>([]);
  const knownSubjectsRef = useRef<string[]>([]);

  const loadActiveSessions = useCallback(async () => {
    try {
      const [activeList, overview] = await Promise.all([
        attendanceApi.listSessions(adminEmail, "ACTIVE"),
        attendanceApi.getOverview(adminEmail),
      ]);
      setActiveSessions(activeList);
      knownBatchesRef.current = overview.batches;
      knownSubjectsRef.current = overview.subjects;
      setSelectedSession((prev) => {
        if (prev) {
          const refreshed = activeList.find((s) => s.id === prev.id);
          return refreshed ?? prev;
        }
        return activeList[0] ?? null;
      });
    } catch {
      // Non-fatal on initial load; user can still create a new session.
    }
  }, [adminEmail]);

  useEffect(() => {
    void loadActiveSessions();
  }, [loadActiveSessions]);

  const fetchLiveQrAndCheckIns = useCallback(
    async (session: AttendanceSessionSummary) => {
      try {
        const [qr, recs] = await Promise.all([
          attendanceApi.getRollingQr(adminEmail, session.id),
          attendanceApi.listRecords(adminEmail, {
            sessionId: session.id,
            page: 1,
            limit: 8,
          }),
        ]);
        setQrPayload(qr);
        setSecondsLeft(qr.secondsRemaining);
        setRecentCheckIns(recs.items);
        setSelectedSession((prev) =>
          prev && prev.id === session.id
            ? { ...prev, markedCount: qr.markedCount, status: qr.status }
            : prev
        );
      } catch (err: unknown) {
        toast.error(err instanceof Error ? err.message : "Failed to refresh QR token.");
      }
    },
    [adminEmail, toast]
  );

  // Sequential polling loop for live QR rotation & real-time check-ins
  useEffect(() => {
    if (!selectedSession || selectedSession.status !== "ACTIVE") {
      return;
    }

    let cancelled = false;
    let pollTimeout: ReturnType<typeof setTimeout> | null = null;

    const pollOnce = async () => {
      if (cancelled) return;
      await fetchLiveQrAndCheckIns(selectedSession);
      if (cancelled) return;
      // Poll every 2.5s so live headcount and epoch boundaries stay crisp without overlap.
      pollTimeout = setTimeout(() => {
        void pollOnce();
      }, 2500);
    };

    void pollOnce();

    return () => {
      cancelled = true;
      if (pollTimeout) clearTimeout(pollTimeout);
    };
  }, [selectedSession?.id, selectedSession?.status, fetchLiveQrAndCheckIns]);

  // Smooth 1-second visual countdown tick + immediate fetch at rotation boundary
  useEffect(() => {
    if (!selectedSession || selectedSession.status !== "ACTIVE" || !qrPayload) return;

    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          void fetchLiveQrAndCheckIns(selectedSession);
          return selectedSession.rollingIntervalSeconds;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [
    selectedSession,
    qrPayload?.epoch,
    fetchLiveQrAndCheckIns,
  ]);

  const handleOpenRollingQr = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanBatch = classBatch.trim();
    const cleanSubject = subject.trim();
    const parsedCap = Number.parseInt(maxCapacity, 10);

    if (!cleanBatch) {
      toast.error("Please enter a class or batch name.");
      return;
    }
    if (!cleanSubject) {
      toast.error("Please enter a subject name.");
      return;
    }
    if (!sessionDate) {
      toast.error("Please choose a session date.");
      return;
    }
    if (!Number.isFinite(parsedCap) || parsedCap < 1 || parsedCap > 5000) {
      toast.error("Max students capacity must be between 1 and 5000.");
      return;
    }

    setCreating(true);
    try {
      const created = await attendanceApi.createSession(adminEmail, {
        classBatch: cleanBatch,
        subject: cleanSubject,
        sessionDate,
        rollingIntervalSeconds: rollingInterval,
        maxCapacity: parsedCap,
      });
      setSelectedSession(created);
      setActiveSessions((prev) => [created, ...prev.filter((s) => s.id !== created.id)]);
      setDashboardRefreshSignal((n) => n + 1);
      toast.success(`Rolling QR opened (${rollingInterval}s refresh, max ${parsedCap} students).`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to create attendance session.");
    } finally {
      setCreating(false);
    }
  };

  const handleEndSession = async () => {
    if (!selectedSession) return;
    setClosingSession(true);
    try {
      const closed = await attendanceApi.closeSession(adminEmail, selectedSession.id);
      setSelectedSession(closed);
      setQrPayload((prev) => (prev ? { ...prev, status: "CLOSED" } : prev));
      setActiveSessions((prev) => prev.filter((s) => s.id !== closed.id));
      setDashboardRefreshSignal((n) => n + 1);
      toast.success("Attendance session closed.");
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to close session.");
    } finally {
      setClosingSession(false);
    }
  };

  const handleResumeFromDashboard = (sess: AttendanceSessionSummary) => {
    setSelectedSession(sess);
    setMainTab("studio");
  };

  const handleConfirmDeleteCheckIn = async () => {
    if (!deletingCheckIn) return;
    setDeletingCheckInBusy(true);
    try {
      await attendanceApi.deleteRecord(adminEmail, deletingCheckIn.id);
      toast.success(`Deleted attendance entry for ${deletingCheckIn.studentName}.`);
      setDeletingCheckIn(null);
      setDashboardRefreshSignal((n) => n + 1);
      if (selectedSession) {
        void fetchLiveQrAndCheckIns(selectedSession);
      }
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to delete attendance entry.");
    } finally {
      setDeletingCheckInBusy(false);
    }
  };

  const markedCount = qrPayload?.markedCount ?? selectedSession?.markedCount ?? 0;
  const sessionCap = qrPayload?.maxCapacity ?? selectedSession?.maxCapacity ?? 0;
  const capacityPct = sessionCap > 0 ? Math.min(100, Math.round((markedCount / sessionCap) * 100)) : 0;

  return (
    <AdminShell
      activeItem="attendance"
      pageTitle="Attendance Studio"
      student={student}
      onLogout={onLogout}
      rightAction={
        <div
          role="tablist"
          aria-label="Attendance studio sections"
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--inset)] p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "studio"}
            onClick={() => setMainTab("studio")}
            className={cn(
              "px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer",
              mainTab === "studio"
                ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)] font-semibold"
                : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
            )}
          >
            QR Session Studio
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mainTab === "dashboard"}
            onClick={() => setMainTab("dashboard")}
            className={cn(
              "px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer",
              mainTab === "dashboard"
                ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)] font-semibold"
                : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
            )}
          >
            Attendance Dashboard
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        {mainTab === "studio" ? (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Left: Session Configuration */}
              <form
                onSubmit={handleOpenRollingQr}
                className="lg:col-span-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-[var(--ink)]">
                      Configure Rolling QR Session
                    </h2>
                    <p className="text-xs text-[var(--muted)] mt-0.5">
                      Students mark instantly on scan using their account Name, Email, and College ID.
                    </p>
                  </div>
                  <Badge variant="accent">FCFS</Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[var(--muted)]">
                      Class / Batch *
                    </span>
                    <input
                      type="text"
                      list="zap-attendance-batches"
                      value={classBatch}
                      onChange={(e) => setClassBatch(e.target.value)}
                      placeholder="e.g. CSE-A (2026)"
                      required
                      className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <datalist id="zap-attendance-batches">
                      {knownBatchesRef.current.map((b) => (
                        <option key={b} value={b} />
                      ))}
                    </datalist>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[var(--muted)]">
                      Subject *
                    </span>
                    <input
                      type="text"
                      list="zap-attendance-subjects"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="e.g. Data Structures"
                      required
                      className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-3 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
                    />
                    <datalist id="zap-attendance-subjects">
                      {knownSubjectsRef.current.map((s) => (
                        <option key={s} value={s} />
                      ))}
                    </datalist>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[var(--muted)]">
                      Session Date *
                    </span>
                    <div className="relative">
                      <Calendar className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--subtle)]" />
                      <input
                        type="date"
                        value={sessionDate}
                        onChange={(e) => setSessionDate(e.target.value)}
                        required
                        className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] pl-8 pr-2.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[var(--muted)]">
                      Max Students (FCFS Cap) *
                    </span>
                    <div className="relative">
                      <Users className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--subtle)]" />
                      <input
                        type="number"
                        min={1}
                        max={5000}
                        value={maxCapacity}
                        onChange={(e) => setMaxCapacity(e.target.value)}
                        required
                        className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] pl-8 pr-3 font-mono text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                  </label>
                </div>

                {/* Strictly 4 rolling refresh options: 5s, 10s, 15s, 20s */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[var(--muted)]">
                      Rolling Refresh Time
                    </span>
                    <span className="text-[11px] font-mono text-[var(--subtle)]">
                      5s – 20s anti-screenshot rotation
                    </span>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label="Rolling QR refresh interval"
                    className="grid grid-cols-4 gap-2"
                  >
                    {ROLLING_INTERVAL_OPTIONS.map((sec) => {
                      const active = rollingInterval === sec;
                      return (
                        <button
                          key={sec}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setRollingInterval(sec)}
                          className={cn(
                            "h-9 rounded-lg border font-mono text-xs font-semibold transition-colors cursor-pointer",
                            active
                              ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]"
                              : "border-[var(--border)] bg-[var(--inset)] text-[var(--muted)] hover:text-[var(--ink)]"
                          )}
                        >
                          {sec}s
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  className="w-full"
                  leftIcon={<QrCode className="w-4 h-4" />}
                  loading={creating}
                >
                  Open Rolling QR
                </Button>
              </form>

              {/* Right: Live Rolling QR Preview & Controls */}
              <div className="lg:col-span-7 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
                {!selectedSession ? (
                  <EmptyState
                    icon={<QrCode className="w-6 h-6" />}
                    title="No rolling QR open yet"
                    description="Configure the batch, subject, date, max students, and refresh interval on the left, then click Open Rolling QR."
                  />
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge
                            variant={selectedSession.status === "ACTIVE" ? "accent" : "neutral"}
                            dot
                          >
                            {selectedSession.status === "ACTIVE" ? "Live Rolling QR" : "Closed"}
                          </Badge>
                          <span className="text-xs font-mono text-[var(--muted)]">
                            Refresh: {selectedSession.rollingIntervalSeconds}s · Epoch #{qrPayload?.epoch ?? 0}
                          </span>
                        </div>
                        <h3 className="text-base font-semibold text-[var(--ink)] truncate pt-1">
                          {selectedSession.classBatch} · {selectedSession.subject}
                        </h3>
                        <p className="text-xs text-[var(--muted)] font-mono">
                          {selectedSession.sessionDate}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <Button
                          variant="secondary"
                          size="sm"
                          leftIcon={<Maximize2 className="w-3.5 h-3.5" />}
                          onClick={() => setFullscreenOpen(true)}
                        >
                          Show Full Page
                        </Button>
                        {selectedSession.status === "ACTIVE" && (
                          <Button
                            variant="danger"
                            size="sm"
                            leftIcon={<StopCircle className="w-3.5 h-3.5" />}
                            onClick={() => void handleEndSession()}
                            loading={closingSession}
                          >
                            End Session
                          </Button>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-5 flex flex-col items-center gap-3 text-center">
                      <RollingQrCanvas value={qrPayload?.qrToken ?? ""} size={220} />

                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Badge
                          variant={selectedSession.status === "ACTIVE" ? "warning" : "neutral"}
                          icon={<Clock className="w-3 h-3" />}
                          className="font-mono"
                        >
                          {selectedSession.status === "ACTIVE"
                            ? `Next QR in ${secondsLeft}s`
                            : "Session Ended"}
                        </Badge>
                        <Badge
                          variant={markedCount >= sessionCap ? "warning" : "accent"}
                          icon={<Users className="w-3 h-3" />}
                          className="font-mono"
                        >
                          {markedCount} / {sessionCap} Marked (FCFS)
                        </Badge>
                      </div>

                      <div className="w-full max-w-sm h-1.5 rounded-full bg-[var(--surface)] overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                          style={{ width: `${capacityPct}%` }}
                        />
                      </div>
                    </div>

                    {/* Recent Check-Ins Live Ticker */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--muted)] flex items-center gap-1.5">
                          <Radio className="w-3.5 h-3.5 text-[var(--accent)]" />
                          Recent Check-Ins
                        </span>
                        <button
                          type="button"
                          onClick={() => setMainTab("dashboard")}
                          className="text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          Open Full Dashboard →
                        </button>
                      </div>

                      {recentCheckIns.length === 0 ? (
                        <p className="text-xs text-[var(--subtle)] rounded-lg border border-[var(--border-muted)] bg-[var(--inset)] px-3 py-2.5">
                          Waiting for students to scan the QR code...
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {recentCheckIns.slice(0, 6).map((rec) => (
                            <div
                              key={rec.id}
                              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-muted)] bg-[var(--inset)] px-3 py-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-[var(--ink)] truncate">
                                  <span className="font-mono text-[var(--accent)] mr-1.5">
                                    #{rec.fcfsRank}
                                  </span>
                                  {rec.studentName}
                                </p>
                                <p className="font-mono text-[11px] text-[var(--muted)] truncate">
                                  {rec.email} · {rec.studentId}
                                </p>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono text-[10px] text-[var(--subtle)]">
                                  {new Date(rec.markedAt).toLocaleTimeString()}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setDeletingCheckIn(rec)}
                                  aria-label={`Delete attendance entry for ${rec.studentName}`}
                                  title="Delete entry"
                                  className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--hard)] hover:bg-[var(--hard-bg)] transition-colors cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Active Sessions Quick Switcher */}
            {activeSessions.length > 0 && (
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-mono uppercase tracking-wider text-[var(--muted)]">
                    Active Sessions ({activeSessions.length})
                  </h3>
                </div>
                <div className="flex flex-wrap gap-2">
                  {activeSessions.map((sess) => {
                    const isSelected = selectedSession?.id === sess.id;
                    return (
                      <button
                        key={sess.id}
                        type="button"
                        onClick={() => setSelectedSession(sess)}
                        className={cn(
                          "inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors cursor-pointer",
                          isSelected
                            ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)] font-semibold"
                            : "border-[var(--border)] bg-[var(--inset)] text-[var(--ink)] hover:bg-[var(--surface-hover)]"
                        )}
                      >
                        <span>
                          {sess.classBatch} · {sess.subject}
                        </span>
                        <span className="font-mono text-[11px] opacity-80">
                          ({sess.markedCount}/{sess.maxCapacity} · {sess.rollingIntervalSeconds}s)
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : (
          <AttendanceDashboardTab
            adminEmail={adminEmail}
            refreshSignal={dashboardRefreshSignal}
            onResumeSession={handleResumeFromDashboard}
          />
        )}
      </div>

      <FullscreenQrOverlay
        open={fullscreenOpen}
        session={selectedSession}
        qrPayload={qrPayload}
        secondsLeft={secondsLeft}
        recentCheckIns={recentCheckIns}
        onClose={() => setFullscreenOpen(false)}
        onEndSession={() => void handleEndSession()}
        closingSession={closingSession}
      />

      <ConfirmDialog
        open={Boolean(deletingCheckIn)}
        onClose={() => setDeletingCheckIn(null)}
        onConfirm={handleConfirmDeleteCheckIn}
        loading={deletingCheckInBusy}
        variant="danger"
        title="Delete Attendance Entry?"
        description={
          deletingCheckIn
            ? `Remove ${deletingCheckIn.studentName} (${deletingCheckIn.email}) from this session? This also frees their FCFS slot.`
            : undefined
        }
        confirmLabel="Delete Entry"
      />
    </AdminShell>
  );
};
