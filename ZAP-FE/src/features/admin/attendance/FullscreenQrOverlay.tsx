"use client";

import React, { useEffect } from "react";
import { Clock, Minimize2, Radio, Users } from "lucide-react";
import type { AttendanceRecord, AttendanceSessionSummary, RollingQrPayload } from "@/types/attendance";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { RollingQrCanvas } from "./RollingQrCanvas";

export interface FullscreenQrOverlayProps {
  open: boolean;
  session: AttendanceSessionSummary | null;
  qrPayload: RollingQrPayload | null;
  secondsLeft: number;
  recentCheckIns: AttendanceRecord[];
  onClose: () => void;
  onEndSession: () => void;
  closingSession?: boolean;
}

export const FullscreenQrOverlay: React.FC<FullscreenQrOverlayProps> = ({
  open,
  session,
  qrPayload,
  secondsLeft,
  recentCheckIns,
  onClose,
  onEndSession,
  closingSession = false,
}) => {
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", handleKey);
    };
  }, [open, onClose]);

  if (!open || !session) return null;

  const markedCount = qrPayload?.markedCount ?? session.markedCount;
  const maxCapacity = qrPayload?.maxCapacity ?? session.maxCapacity;
  const pct = maxCapacity > 0 ? Math.min(100, Math.round((markedCount / maxCapacity) * 100)) : 0;
  const isFull = markedCount >= maxCapacity;
  const isClosed = (qrPayload?.status ?? session.status) === "CLOSED";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Full page rolling QR projector"
      className="fixed inset-0 z-50 flex flex-col bg-[var(--bg)] text-[var(--ink)]"
    >
      {/* Top Projector Bar */}
      <header className="h-14 shrink-0 border-b border-[var(--border)] bg-[var(--bg-elevated)] px-4 sm:px-8 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Badge variant={isClosed ? "danger" : isFull ? "warning" : "accent"} dot>
            {isClosed ? "Session Closed" : isFull ? "Capacity Full" : "Live Rolling QR"}
          </Badge>
          <span className="text-sm font-semibold truncate">
            {session.classBatch} · {session.subject} · {session.sessionDate}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isClosed && (
            <Button
              variant="danger"
              size="sm"
              onClick={onEndSession}
              loading={closingSession}
            >
              End Session
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            leftIcon={<Minimize2 className="w-3.5 h-3.5" />}
            onClick={onClose}
          >
            Exit Full Page
          </Button>
        </div>
      </header>

      {/* Main Projector Body */}
      <div className="flex-1 overflow-y-auto flex flex-col items-center justify-center p-6 sm:p-10 gap-6">
        <div className="text-center space-y-1">
          <p className="text-xs font-mono uppercase tracking-wider text-[var(--accent)]">
            First-Come, First-Served · Refreshes every {session.rollingIntervalSeconds}s
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
            {session.subject}
          </h1>
          <p className="text-sm text-[var(--muted)]">
            {session.classBatch} · {session.sessionDate}
          </p>
        </div>

        <div className="relative flex flex-col items-center">
          <RollingQrCanvas
            value={qrPayload?.qrToken ?? ""}
            size={320}
            className="shadow-2xl"
          />
          {(isClosed || isFull) && (
            <div className="mt-3">
              <Badge variant={isClosed ? "danger" : "warning"} size="md">
                {isClosed
                  ? "Session has ended — scanning disabled"
                  : `Capacity reached (${markedCount}/${maxCapacity})`}
              </Badge>
            </div>
          )}
        </div>

        <div className="w-full max-w-xl grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Clock className="w-5 h-5 text-[var(--med)] shrink-0" />
              <div>
                <p className="text-[11px] font-mono uppercase text-[var(--muted)]">Next QR Rotation</p>
                <p className="text-xl font-bold font-mono tabular-nums text-[var(--ink)]">
                  {isClosed ? "Stopped" : `${secondsLeft}s`}
                </p>
              </div>
            </div>
            <Badge variant="neutral" className="font-mono">
              Epoch #{qrPayload?.epoch ?? 0}
            </Badge>
          </div>

          <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase text-[var(--muted)]">
                <Users className="w-4 h-4 text-[var(--accent)]" />
                FCFS Attendance
              </span>
              <span className="text-lg font-bold font-mono tabular-nums text-[var(--accent)]">
                {markedCount} / {maxCapacity}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[var(--inset)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        </div>

        {recentCheckIns.length > 0 && (
          <div className="w-full max-w-xl rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3.5">
            <p className="text-[11px] font-mono uppercase tracking-wider text-[var(--muted)] mb-2 flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5 text-[var(--accent)]" />
              Latest Check-Ins
            </p>
            <div className="flex flex-wrap gap-2">
              {recentCheckIns.slice(0, 6).map((item) => (
                <span
                  key={item.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--inset)] border border-[var(--border-muted)] text-xs"
                >
                  <span className="font-mono text-[var(--accent)]">#{item.fcfsRank}</span>
                  <span className="font-medium text-[var(--ink)]">{item.studentName}</span>
                  <span className="font-mono text-[var(--muted)]">({item.studentId})</span>
                </span>
              ))}
            </div>
          </div>
        )}

        <p className="text-xs text-[var(--muted)] text-center">
          Students: Click <span className="font-semibold text-[var(--ink)]">Scan QR</span> near your profile icon in ZAP — attendance marks automatically on scan.
        </p>
      </div>
    </div>
  );
};
