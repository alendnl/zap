"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import jsQR from "jsqr";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  History,
  Loader2,
  LogIn,
  QrCode,
  RefreshCw,
  Search,
  SwitchCamera,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Modal } from "@/components/ui/Modal";
import { useToast } from "@/components/ui/ToastProvider";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { cn } from "@/lib/cn";
import { attendanceApi } from "@/services/attendanceApi";
import type {
  AttendanceRecord,
  MarkAttendanceResponse,
} from "@/types/attendance";
import type { Student } from "@/types/auth";

export type StudentAttendanceTab = "scan" | "history";

export interface StudentAttendanceModalProps {
  open: boolean;
  initialTab?: StudentAttendanceTab;
  onClose: () => void;
  student: Student | null;
  onSignInClick?: () => void;
}

interface BarcodeDetectorLike {
  detect(source: HTMLVideoElement | HTMLCanvasElement): Promise<Array<{ rawValue?: string }>>;
}

export const StudentAttendanceModal: React.FC<StudentAttendanceModalProps> = ({
  open,
  initialTab = "scan",
  onClose,
  student,
  onSignInClick,
}) => {
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<StudentAttendanceTab>(initialTab);
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraStatus, setCameraStatus] = useState<
    "idle" | "starting" | "scanning" | "error"
  >("idle");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [scanResult, setScanResult] = useState<MarkAttendanceResponse | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState("");

  // Attendance history state
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyItems, setHistoryItems] = useState<AttendanceRecord[]>([]);
  const [historySubjects, setHistorySubjects] = useState<string[]>([]);
  const [totalPresent, setTotalPresent] = useState(0);
  const [selectedSubject, setSelectedSubject] = useState("ALL");
  const [selectedMonth, setSelectedMonth] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebouncedValue(searchQuery, 200);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const submittingRef = useRef<boolean>(false);
  const lastScannedRef = useRef<{ token: string; ts: number }>({ token: "", ts: 0 });
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setScanResult(null);
      setScanError(null);
      setManualToken("");
    }
  }, [open, initialTab]);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const loadHistory = useCallback(async () => {
    if (!student) return;
    setHistoryLoading(true);
    try {
      const res = await attendanceApi.getMyHistory({
        email: student.email,
        userId: student.id,
        subject: selectedSubject,
        month: selectedMonth,
        search: debouncedSearch,
      });
      setHistoryItems(res.items);
      setHistorySubjects(res.subjects);
      setTotalPresent(res.totalPresent);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : "Failed to load attendance history.");
    } finally {
      setHistoryLoading(false);
    }
  }, [debouncedSearch, selectedMonth, selectedSubject, student, toast]);

  useEffect(() => {
    if (open && student && activeTab === "history") {
      void loadHistory();
    }
  }, [open, student, activeTab, loadHistory]);

  const submitScannedToken = useCallback(
    async (rawValue: string) => {
      if (!student || submittingRef.current) return;
      const trimmed = rawValue.trim();
      if (!trimmed.startsWith("ZAPQR1:")) return;

      const now = Date.now();
      if (
        lastScannedRef.current.token === trimmed &&
        now - lastScannedRef.current.ts < 2500
      ) {
        return;
      }

      lastScannedRef.current = { token: trimmed, ts: now };
      submittingRef.current = true;
      setSubmitting(true);
      setScanError(null);

      try {
        const res = await attendanceApi.markAttendance({
          qrToken: trimmed,
          userId: student.id,
          email: student.email,
        });
        setScanResult(res);
        stopCamera();
        toast.success(res.message);
        void loadHistory();
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : "Could not verify QR code.";
        setScanError(message);
        toast.error(message);
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    },
    [loadHistory, stopCamera, student, toast]
  );

  const startCamera = useCallback(async () => {
    if (!open || !student || activeTab !== "scan" || scanResult) return;

    stopCamera();
    setCameraError(null);
    setCameraStatus("starting");

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraStatus("error");
      setCameraError(
        "Camera access requires a modern mobile/desktop browser over HTTPS (or localhost)."
      );
      return;
    }

    let stream: MediaStream | null = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch {
        // Fallback for devices without a rear camera or strict constraint errors
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: false,
        });
      }

      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) {
        stopCamera();
        return;
      }

      video.srcObject = stream;
      video.setAttribute("playsinline", "true");
      await video.play();
      setCameraStatus("scanning");

      // Prepare BarcodeDetector when natively supported by Chrome/Android
      if (!detectorRef.current && typeof window !== "undefined" && "BarcodeDetector" in window) {
        try {
          const DetectorCtor = (
            window as unknown as {
              BarcodeDetector: new (opts: { formats: string[] }) => BarcodeDetectorLike;
            }
          ).BarcodeDetector;
          detectorRef.current = new DetectorCtor({ formats: ["qr_code"] });
        } catch {
          detectorRef.current = null;
        }
      }

      let lastDecodeAt = 0;
      const scanFrame = async (timestamp: number) => {
        if (!streamRef.current || !videoRef.current) return;

        if (
          !submittingRef.current &&
          videoRef.current.readyState >= 2 &&
          timestamp - lastDecodeAt >= 150
        ) {
          lastDecodeAt = timestamp;
          const v = videoRef.current;

          if (detectorRef.current) {
            try {
              const codes = await detectorRef.current.detect(v);
              const hit = codes.find((c) => c.rawValue?.trim().startsWith("ZAPQR1:"));
              if (hit?.rawValue) {
                void submitScannedToken(hit.rawValue);
              }
            } catch {
              // Fall through to jsQR canvas decoding below
            }
          }

          if (!submittingRef.current && v.videoWidth > 0 && v.videoHeight > 0) {
            const canvas = canvasRef.current ?? document.createElement("canvas");
            canvasRef.current = canvas;
            if (canvas.width !== v.videoWidth || canvas.height !== v.videoHeight) {
              canvas.width = v.videoWidth;
              canvas.height = v.videoHeight;
            }
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
              const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const decoded = jsQR(imageData.data, imageData.width, imageData.height, {
                inversionAttempts: "dontInvert",
              });
              if (decoded?.data?.trim().startsWith("ZAPQR1:")) {
                void submitScannedToken(decoded.data);
              }
            }
          }
        }

        rafRef.current = requestAnimationFrame((ts) => {
          void scanFrame(ts);
        });
      };

      rafRef.current = requestAnimationFrame((ts) => {
        void scanFrame(ts);
      });
    } catch (err: unknown) {
      stopCamera();
      setCameraStatus("error");
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Camera permission was denied. Please allow camera access in your browser settings."
          : err instanceof Error
          ? err.message
          : "Unable to access device camera.";
      setCameraError(msg);
    }
  }, [activeTab, facingMode, open, scanResult, stopCamera, student, submitScannedToken]);

  useEffect(() => {
    if (open && student && activeTab === "scan" && !scanResult) {
      void startCamera();
    } else {
      stopCamera();
    }
    return () => {
      stopCamera();
    };
  }, [open, student, activeTab, scanResult, startCamera, stopCamera]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    historyItems.forEach((item) => {
      if (item.sessionDate && item.sessionDate.length >= 7) {
        months.add(item.sessionDate.slice(0, 7));
      }
    });
    return Array.from(months).sort().reverse();
  }, [historyItems]);

  return (
    <Modal
      open={open}
      onClose={() => {
        stopCamera();
        onClose();
      }}
      size="lg"
      title={
        <span className="inline-flex items-center gap-2">
          <QrCode className="w-4 h-4 text-[var(--accent)]" />
          <span>Attendance</span>
        </span>
      }
      subtitle={
        student
          ? `${student.name} · ${student.email} · ${student.studentId}`
          : "Sign in to scan classroom QR codes and track your attendance"
      }
    >
      {!student ? (
        <div className="py-6 text-center space-y-4">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)] flex items-center justify-center">
            <LogIn className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-[var(--ink)]">
              Sign in required to mark attendance
            </h3>
            <p className="text-xs text-[var(--muted)] max-w-sm mx-auto">
              Your Name, Email ID, and College ID are automatically pulled from your signed-in profile when you scan the QR.
            </p>
          </div>
          <div className="flex justify-center gap-2">
            {onSignInClick ? (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<LogIn className="w-3.5 h-3.5" />}
                onClick={() => {
                  onClose();
                  onSignInClick();
                }}
              >
                Sign In to Scan
              </Button>
            ) : (
              <Link href="/login" onClick={onClose}>
                <Button variant="primary" size="sm" leftIcon={<LogIn className="w-3.5 h-3.5" />}>
                  Sign In to Scan
                </Button>
              </Link>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Two clean tabs: Scan QR & Attendance History (NO student form!) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Student attendance sections"
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--inset)] p-1 min-w-0"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "scan"}
                onClick={() => setActiveTab("scan")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                  activeTab === "scan"
                    ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)] font-semibold"
                    : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
                )}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Scan QR</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "history"}
                onClick={() => setActiveTab("history")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                  activeTab === "history"
                    ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)] font-semibold"
                    : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
                )}
              >
                <History className="w-3.5 h-3.5" />
                <span>Attendance History</span>
              </button>
            </div>

            <Badge variant="accent" className="font-mono">
              {totalPresent} Present
            </Badge>
          </div>

          {activeTab === "scan" ? (
            <div className="space-y-3">
              {scanResult ? (
                <div className="rounded-2xl border border-[var(--accent-border)] bg-[var(--surface)] p-5 space-y-4">
                  <div className="flex flex-col items-center text-center gap-2">
                    <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-[var(--accent)]">
                      <CheckCircle2 className="w-6 h-6" />
                    </span>
                    <h3 className="text-base font-bold text-[var(--accent)]">
                      {scanResult.alreadyMarked
                        ? "Already Marked Present"
                        : "Attendance Marked Present!"}
                    </h3>
                    <p className="text-xs text-[var(--muted)]">{scanResult.message}</p>
                  </div>

                  <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[var(--muted)] shrink-0">Name</span>
                      <span className="font-semibold text-[var(--ink)] text-right truncate">
                        {scanResult.record.studentName}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[var(--muted)] shrink-0">Email ID</span>
                      <span className="font-mono text-[var(--ink)] text-right break-all">
                        {scanResult.record.email}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[var(--muted)] shrink-0">College ID</span>
                      <span className="font-mono text-[var(--ink)] text-right">
                        {scanResult.record.studentId}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[var(--muted)] shrink-0">Batch · Subject</span>
                      <span className="font-medium text-[var(--ink)] text-right">
                        {scanResult.record.classBatch} · {scanResult.record.subject}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[var(--muted)] shrink-0">FCFS Slot</span>
                      <Badge variant="accent" className="font-mono">
                        #{scanResult.record.fcfsRank} / {scanResult.maxCapacity}
                      </Badge>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setScanResult(null);
                        setScanError(null);
                      }}
                    >
                      Scan Another
                    </Button>
                    <div className="flex items-center gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setActiveTab("history")}
                      >
                        History
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          stopCamera();
                          onClose();
                        }}
                      >
                        Done
                      </Button>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Camera Viewfinder */}
                  <div className="relative overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-black aspect-[4/3] sm:aspect-video max-h-[46dvh] w-full flex items-center justify-center">
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      className={cn(
                        "w-full h-full object-cover",
                        cameraStatus === "error" && "hidden"
                      )}
                    />

                    {/* Targeting Frame */}
                    {cameraStatus === "scanning" && (
                      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-3">
                        <div className="w-36 h-36 sm:w-48 sm:h-48 rounded-2xl border-2 border-dashed border-[var(--accent)] shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                        <span className="mt-2.5 px-3 py-1 rounded-full bg-black/75 text-[11px] font-medium text-white text-center">
                          {submitting
                            ? "Marking attendance..."
                            : "Point camera at QR — marks automatically"}
                        </span>
                      </div>
                    )}

                    {cameraStatus === "starting" && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-white">
                        <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
                        <span className="text-xs">Opening camera...</span>
                      </div>
                    )}

                    {cameraStatus === "error" && (
                      <div className="p-6 text-center space-y-3 text-white max-w-sm">
                        <AlertTriangle className="w-7 h-7 text-[var(--med)] mx-auto" />
                        <p className="text-xs leading-relaxed text-neutral-300">
                          {cameraError}
                        </p>
                        <Button
                          variant="primary"
                          size="sm"
                          leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                          onClick={() => void startCamera()}
                        >
                          Retry Camera
                        </Button>
                      </div>
                    )}

                    {cameraStatus === "scanning" && (
                      <button
                        type="button"
                        onClick={() =>
                          setFacingMode((m) =>
                            m === "environment" ? "user" : "environment"
                          )
                        }
                        aria-label="Switch camera"
                        title="Switch camera"
                        className="absolute top-3 right-3 inline-flex h-9 w-9 items-center justify-center rounded-full bg-black/65 text-white border border-white/20 hover:bg-black/80 cursor-pointer"
                      >
                        <SwitchCamera className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  {scanError && (
                    <div
                      role="alert"
                      className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-3.5 py-2.5 text-xs text-[var(--hard)] flex items-center justify-between gap-2"
                    >
                      <span>{scanError}</span>
                      <button
                        type="button"
                        onClick={() => setScanError(null)}
                        aria-label="Dismiss error"
                        className="shrink-0 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Fallback if device camera is blocked/unavailable (auto-submits when valid token pasted) */}
                  {cameraStatus === "error" && (
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 space-y-1.5">
                      <span className="text-[11px] font-mono uppercase text-[var(--muted)]">
                        Camera unavailable? Paste QR payload (auto-marks on paste)
                      </span>
                      <input
                        type="text"
                        value={manualToken}
                        onChange={(e) => {
                          const val = e.target.value;
                          setManualToken(val);
                          if (val.trim().startsWith("ZAPQR1:")) {
                            void submitScannedToken(val);
                          }
                        }}
                        placeholder="ZAPQR1:..."
                        className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 font-mono text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                  )}

                  <div className="rounded-xl border border-[var(--border-muted)] bg-[var(--inset)] px-3.5 py-2.5 text-[11px] text-[var(--muted)]">
                    Auto-submitting as{" "}
                    <span className="font-semibold text-[var(--ink)]">{student.name}</span>{" "}
                    (<span className="font-mono">{student.email}</span> ·{" "}
                    <span className="font-mono">{student.studentId}</span>)
                  </div>
                </>
              )}
            </div>
          ) : (
            /* Tab 2: Student Attendance History with Option A Filter Design (Subject Chips + Month) */
            <div className="space-y-3">
              {/* Mobile-first Subject Chips */}
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                <button
                  type="button"
                  onClick={() => setSelectedSubject("ALL")}
                  className={cn(
                    "px-3 py-1 rounded-full border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer",
                    selectedSubject === "ALL"
                      ? "bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)] font-semibold"
                      : "bg-[var(--inset)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--ink)]"
                  )}
                >
                  All Subjects
                </button>
                {historySubjects.map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => setSelectedSubject(subj)}
                    className={cn(
                      "px-3 py-1 rounded-full border text-xs font-medium whitespace-nowrap transition-colors cursor-pointer",
                      selectedSubject === subj
                        ? "bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent)] font-semibold"
                        : "bg-[var(--inset)] border-[var(--border)] text-[var(--muted)] hover:text-[var(--ink)]"
                    )}
                  >
                    {subj}
                  </button>
                ))}
              </div>

              {/* Search + Month Filter */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--subtle)]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search subject, batch, or date..."
                    aria-label="Search attendance history"
                    className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] pl-8 pr-8 text-xs text-[var(--ink)] placeholder:text-[var(--subtle)] focus:outline-none focus:border-[var(--accent)]"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--subtle)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <select
                  aria-label="Filter by month"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="h-9 rounded-lg border border-[var(--border)] bg-[var(--inset)] px-2.5 text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                >
                  <option value="ALL">All Months</option>
                  {availableMonths.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>

              {/* History List */}
              {historyLoading ? (
                <div className="py-10 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
                </div>
              ) : historyItems.length === 0 ? (
                <EmptyState
                  title="No attendance records yet"
                  description="Scan a classroom rolling QR code to record your attendance."
                />
              ) : (
                <div className="max-h-72 overflow-y-auto space-y-2 pr-0.5">
                  {historyItems.map((item) => (
                    <div
                      key={item.id}
                      className="rounded-xl border border-[var(--border)] bg-[var(--inset)] px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[var(--ink)] truncate">
                          {item.subject} · {item.classBatch}
                        </p>
                        <p className="text-[11px] font-mono text-[var(--muted)] mt-0.5">
                          {item.sessionDate} · {new Date(item.markedAt).toLocaleTimeString()} · FCFS #{item.fcfsRank}
                        </p>
                      </div>
                      <Badge variant="accent">Present</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
