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
  RotateCcw,
  ScanFace,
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
import {
  averageFaceDescriptors,
  captureMirroredSnapshot,
  detectFaceInOval,
  euclideanDistance,
  loadFaceModels,
  type OvalFaceStatus,
} from "@/lib/faceRecognition";
import { attendanceApi } from "@/services/attendanceApi";
import type {
  AttendanceRecord,
  MarkAttendanceResponse,
  VerifyQrResponse,
} from "@/types/attendance";
import type { Student } from "@/types/auth";

export type StudentAttendanceTab = "scan" | "history";
type TwoFactorStep = "qr" | "face" | "done";

export interface StudentAttendanceModalProps {
  open: boolean;
  initialTab?: StudentAttendanceTab;
  onClose: () => void;
  student: Student | null;
  onSignInClick?: () => void;
  faceAuthEnabled?: boolean;
  onOpenAddFace?: () => void;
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
  faceAuthEnabled = false,
  onOpenAddFace,
}) => {
  const toast = useToast();

  const [activeTab, setActiveTab] = useState<StudentAttendanceTab>(initialTab);
  const [step, setStep] = useState<TwoFactorStep>("qr");

  // Step 1 QR state
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [cameraStatus, setCameraStatus] = useState<
    "idle" | "starting" | "scanning" | "error"
  >("idle");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [verifyingQr, setVerifyingQr] = useState(false);
  const [qrChallenge, setQrChallenge] = useState<VerifyQrResponse | null>(null);
  const [manualToken, setManualToken] = useState("");

  // Step 2 Face Verification state
  const [faceStatus, setFaceStatus] = useState<
    "idle" | "loading" | "scanning" | "preview" | "verifying" | "error"
  >("idle");
  const [ovalStatus, setOvalStatus] = useState<OvalFaceStatus>("no_face");
  const [faceSampleCount, setFaceSampleCount] = useState(0);
  const [faceSnapshotUrl, setFaceSnapshotUrl] = useState<string | null>(null);
  const [capturedFaceSignature, setCapturedFaceSignature] = useState<number[] | null>(null);
  const [faceStatusText, setFaceStatusText] = useState("Preparing face verification...");
  const [faceError, setFaceError] = useState<string | null>(null);

  // Result & Errors
  const [scanResult, setScanResult] = useState<MarkAttendanceResponse | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);

  // Attendance history state
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyItems, setHistoryItems] = useState<AttendanceRecord[]>([]);
  const [historySubjects, setHistorySubjects] = useState<string[]>([]);
  const [totalPresent, setTotalPresent] = useState(0);
  const [selectedSubject, setSelectedSubject] = useState("ALL");
  const [selectedMonth, setSelectedMonth] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const debouncedSearch = useDebouncedValue(searchQuery, 200);

  const qrVideoRef = useRef<HTMLVideoElement | null>(null);
  const faceVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const faceLoopRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const faceSamplesRef = useRef<number[][]>([]);
  const submittingRef = useRef<boolean>(false);
  const lastScannedRef = useRef<{ token: string; ts: number }>({ token: "", ts: 0 });
  const detectorRef = useRef<BarcodeDetectorLike | null>(null);
  const qrChallengeRef = useRef<VerifyQrResponse | null>(null);
  qrChallengeRef.current = qrChallenge;

  const stopAllCameras = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (faceLoopRef.current) {
      clearTimeout(faceLoopRef.current);
      faceLoopRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (qrVideoRef.current) {
      qrVideoRef.current.srcObject = null;
    }
    if (faceVideoRef.current) {
      faceVideoRef.current.srcObject = null;
    }
  }, []);

  const abortPendingChallengeIfAny = useCallback(() => {
    const active = qrChallengeRef.current;
    if (active?.qrChallengeToken && student) {
      void attendanceApi
        .cancelChallenge({
          qrChallengeToken: active.qrChallengeToken,
          userId: student.id,
          email: student.email,
        })
        .catch(() => {});
    }
  }, [student]);

  const resetToStep1 = useCallback(
    (cancelExisting = true) => {
      if (cancelExisting) {
        abortPendingChallengeIfAny();
      }
      stopAllCameras();
      submittingRef.current = false;
      faceSamplesRef.current = [];
      setFaceSampleCount(0);
      setFaceSnapshotUrl(null);
      setCapturedFaceSignature(null);
      setOvalStatus("no_face");
      setQrChallenge(null);
      setScanResult(null);
      setFaceError(null);
      setManualToken("");
      setStep("qr");
    },
    [abortPendingChallengeIfAny, stopAllCameras]
  );

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
      setStep("qr");
      faceSamplesRef.current = [];
      setFaceSampleCount(0);
      setFaceSnapshotUrl(null);
      setCapturedFaceSignature(null);
      setOvalStatus("no_face");
      setQrChallenge(null);
      setScanResult(null);
      setScanError(null);
      setFaceError(null);
      setManualToken("");
      submittingRef.current = false;
    } else {
      abortPendingChallengeIfAny();
      stopAllCameras();
    }
  }, [open, initialTab, abortPendingChallengeIfAny, stopAllCameras]);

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

  // Step 1: Verify Rolling QR (does NOT mark attendance yet; proceeds to Step 2 Face Verification)
  const submitStep1Qr = useCallback(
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
      setVerifyingQr(true);
      setScanError(null);

      try {
        if (!faceAuthEnabled) {
          const res = await attendanceApi.markAttendance({
            qrToken: trimmed,
            userId: student.id,
            email: student.email,
          });
          stopAllCameras();
          setScanResult(res);
          setStep("done");
          if (res.alreadyMarked) {
            toast.info(res.message);
          } else {
            toast.success(res.message);
            void loadHistory();
          }
          return;
        }

        const res = await attendanceApi.verifyQr({
          qrToken: trimmed,
          userId: student.id,
          email: student.email,
        });

        stopAllCameras();

        if (res.alreadyMarked && res.record) {
          setScanResult({
            marked: true,
            alreadyMarked: true,
            message: res.message,
            record: res.record,
            markedCount: res.markedCount,
            maxCapacity: res.maxCapacity,
          });
          setStep("done");
          toast.info(res.message);
          return;
        }

        // Step 1 succeeded -> move to Step 2 Face Recognition (QR expiry no longer blocks Step 2)
        setQrChallenge(res);
        setFaceError(null);
        setStep("face");
        toast.success("QR Validated! Now verify your face to complete attendance.");
      } catch (err: unknown) {
        const message =
          err instanceof Error ? err.message : "Could not verify QR code.";
        setScanError(message);
        toast.error(message);
      } finally {
        submittingRef.current = false;
        setVerifyingQr(false);
      }
    },
    [faceAuthEnabled, loadHistory, stopAllCameras, student, toast]
  );

  // Step 2: Verify Live Face Signature and commit attendance
  const submitStep2Face = useCallback(
    async (faceSignature: number[]) => {
      const activeChallenge = qrChallengeRef.current;
      if (!student || !activeChallenge?.qrChallengeToken || submittingRef.current) return;

      submittingRef.current = true;
      setFaceStatus("verifying");
      setFaceStatusText("Confirming your face signature...");
      setFaceError(null);

      try {
        const res = await attendanceApi.markAttendance({
          qrChallengeToken: activeChallenge.qrChallengeToken,
          faceSignature,
          userId: student.id,
          email: student.email,
        });
        stopAllCameras();
        setQrChallenge(null);
        setScanResult(res);
        setStep("done");
        toast.success(res.message);
        void loadHistory();
      } catch (err: unknown) {
        const msg =
          err instanceof Error
            ? err.message
            : "Face verification failed. Please scan the QR code again.";
        stopAllCameras();
        setQrChallenge(null);
        setScanError(msg);
        setStep("qr");
        toast.error(msg);
      } finally {
        submittingRef.current = false;
      }
    },
    [loadHistory, stopAllCameras, student, toast]
  );

  // Camera Effect for Step 1 (Rear Camera QR Scan)
  const startQrCamera = useCallback(async () => {
    if (
      !open ||
      !student ||
      (faceAuthEnabled && !student.faceEnrolled) ||
      activeTab !== "scan" ||
      step !== "qr"
    ) {
      return;
    }

    stopAllCameras();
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
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      streamRef.current = stream;
      const video = qrVideoRef.current;
      if (!video) {
        stopAllCameras();
        return;
      }

      video.srcObject = stream;
      video.setAttribute("playsinline", "true");
      await video.play();
      setCameraStatus("scanning");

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
        if (!streamRef.current || !qrVideoRef.current) return;

        if (
          !submittingRef.current &&
          qrVideoRef.current.readyState >= 2 &&
          timestamp - lastDecodeAt >= 150
        ) {
          lastDecodeAt = timestamp;
          const v = qrVideoRef.current;

          if (detectorRef.current) {
            try {
              const codes = await detectorRef.current.detect(v);
              const hit = codes.find((c) => c.rawValue?.trim().startsWith("ZAPQR1:"));
              if (hit?.rawValue) {
                void submitStep1Qr(hit.rawValue);
              }
            } catch {
              // Fall through to jsQR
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
                void submitStep1Qr(decoded.data);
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
      stopAllCameras();
      setCameraStatus("error");
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "Camera permission was denied. Please allow camera access in your browser settings."
          : err instanceof Error
          ? err.message
          : "Unable to access device camera.";
      setCameraError(msg);
    }
  }, [activeTab, faceAuthEnabled, facingMode, open, step, stopAllCameras, student, submitStep1Qr]);

  // Camera Effect for Step 2 (Front Camera Face Recognition)
  const startFaceCamera = useCallback(async () => {
    if (!open || !student || activeTab !== "scan" || step !== "face") return;

    stopAllCameras();
    faceSamplesRef.current = [];
    setFaceSampleCount(0);
    setFaceSnapshotUrl(null);
    setCapturedFaceSignature(null);
    setOvalStatus("no_face");
    setFaceError(null);
    setFaceStatus("loading");
    setFaceStatusText("Loading face verification...");
    submittingRef.current = false;

    try {
      await loadFaceModels();
    } catch (err: unknown) {
      setFaceStatus("error");
      setFaceError(
        err instanceof Error
          ? `Could not load face recognition models: ${err.message}`
          : "Could not load face recognition models."
      );
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setFaceStatus("error");
      setFaceError("Front camera access requires HTTPS or localhost.");
      return;
    }

    let stream: MediaStream | null = null;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "user" }, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }

      streamRef.current = stream;
      const video = faceVideoRef.current;
      if (!video) {
        stopAllCameras();
        return;
      }

      video.srcObject = stream;
      video.setAttribute("playsinline", "true");
      await video.play();

      setFaceStatus("scanning");
      setFaceStatusText("Move your face inside the circle");

      const REQUIRED_FACE_SAMPLES = 4;
      const OVAL_PROMPT: Record<OvalFaceStatus, string> = {
        no_face: "Look directly at the front camera",
        outside_oval: "Move your face inside the circle",
        too_far: "Move closer to the camera",
        too_close: "Move back slightly",
        ok: "Hold still — capturing face signature...",
      };

      const tickFace = async () => {
        if (!streamRef.current || !faceVideoRef.current || submittingRef.current) return;

        try {
          const result = await detectFaceInOval(faceVideoRef.current);
          setOvalStatus(result.status);

          if (result.status === "ok" && result.sample) {
            const prev = faceSamplesRef.current;
            const last = prev[prev.length - 1];
            const isStable =
              !last || euclideanDistance(last, result.sample.descriptor) < 0.35;

            if (isStable) {
              const next = [...prev, result.sample.descriptor];
              faceSamplesRef.current = next;
              setFaceSampleCount(next.length);
              setFaceStatusText(
                `Hold still — capturing (${next.length}/${REQUIRED_FACE_SAMPLES})...`
              );

              if (next.length >= REQUIRED_FACE_SAMPLES) {
                const averaged = averageFaceDescriptors(next);
                const snapshot = captureMirroredSnapshot(faceVideoRef.current);
                stopAllCameras();
                setCapturedFaceSignature(averaged);
                setFaceSnapshotUrl(snapshot);
                setFaceStatus("preview");
                setFaceStatusText("Face signature captured — click Accept Face to verify");
                return;
              }
            } else {
              faceSamplesRef.current = [result.sample.descriptor];
              setFaceSampleCount(1);
              setFaceStatusText("Hold still — recapturing steady pose (1/4)...");
            }
          } else {
            if (result.status === "no_face") {
              faceSamplesRef.current = [];
              setFaceSampleCount(0);
            }
            setFaceStatusText(OVAL_PROMPT[result.status]);
          }
        } catch {
          // Continue polling next frame
        }

        if (streamRef.current && !submittingRef.current) {
          faceLoopRef.current = setTimeout(() => {
            void tickFace();
          }, 550);
        }
      };

      faceLoopRef.current = setTimeout(() => {
        void tickFace();
      }, 450);
    } catch (err: unknown) {
      stopAllCameras();
      setFaceStatus("error");
      setFaceError(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Front camera permission denied. Allow camera access and restart from Step 1."
          : err instanceof Error
          ? err.message
          : "Unable to open front camera."
      );
    }
  }, [activeTab, open, step, stopAllCameras, student]);

  useEffect(() => {
    if (!open || !student || activeTab !== "scan") {
      stopAllCameras();
      return;
    }

    if (step === "qr" && (!faceAuthEnabled || student.faceEnrolled)) {
      void startQrCamera();
    } else if (step === "face") {
      void startFaceCamera();
    } else {
      stopAllCameras();
    }

    return () => {
      stopAllCameras();
    };
  }, [open, student, faceAuthEnabled, activeTab, step, startQrCamera, startFaceCamera, stopAllCameras]);

  const handleAcceptCapturedFace = async () => {
    if (!capturedFaceSignature || submittingRef.current) return;
    setFaceError(null);
    await submitStep2Face(capturedFaceSignature);
  };

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    historyItems.forEach((item) => {
      if (item.sessionDate && item.sessionDate.length >= 7) {
        months.add(item.sessionDate.slice(0, 7));
      }
    });
    return Array.from(months).sort().reverse();
  }, [historyItems]);

  const handleTabSwitch = (nextTab: StudentAttendanceTab) => {
    if (nextTab === "history" && step === "face") {
      // Aborting mid-face-verification cancels Step 1 challenge and resets to Step 1!
      resetToStep1(true);
    }
    setActiveTab(nextTab);
  };

  const handleCloseModal = () => {
    if (step === "face") {
      abortPendingChallengeIfAny();
    }
    stopAllCameras();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleCloseModal}
      size="lg"
      title={
        <span className="inline-flex items-center gap-2">
          <QrCode className="w-4 h-4 text-[var(--accent)]" />
          <span>{faceAuthEnabled ? "Attendance (2-Step Auth)" : "Attendance"}</span>
        </span>
      }
      subtitle={
        student
          ? `${student.name} · ${student.email} · ${student.studentId}`
          : faceAuthEnabled ? "Sign in to scan classroom QR codes and verify your face" : "Sign in to scan classroom QR codes"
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
              Your Name, Email ID, College ID, and Face Signature are pulled from your signed-in profile.
            </p>
          </div>
          <div className="flex justify-center gap-2">
            {onSignInClick ? (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<LogIn className="w-3.5 h-3.5" />}
                onClick={() => {
                  handleCloseModal();
                  onSignInClick();
                }}
              >
                Sign In to Scan
              </Button>
            ) : (
              <Link href="/login" onClick={handleCloseModal}>
                <Button variant="primary" size="sm" leftIcon={<LogIn className="w-3.5 h-3.5" />}>
                  Sign In to Scan
                </Button>
              </Link>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Two clean tabs: Scan QR & Attendance History */}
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
                onClick={() => handleTabSwitch("scan")}
                className={cn(
                  "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer",
                  activeTab === "scan"
                    ? "bg-[var(--surface)] text-[var(--ink)] border border-[var(--border-strong)] font-semibold"
                    : "text-[var(--muted)] border border-transparent hover:text-[var(--ink)]"
                )}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Mark Attendance</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "history"}
                onClick={() => handleTabSwitch("history")}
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
            faceAuthEnabled && !student.faceEnrolled ? (
              <div className="rounded-2xl border border-[var(--med)]/35 bg-[var(--med-bg)] p-5 text-center space-y-3">
                <ScanFace className="w-8 h-8 text-[var(--med)] mx-auto" />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-[var(--ink)]">
                    Add Face ID First
                  </h3>
                  <p className="text-xs text-[var(--muted)] max-w-sm mx-auto">
                    Two-step attendance is enabled. Please add your Face ID before scanning classroom QR codes.
                  </p>
                </div>
                {onOpenAddFace ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      handleCloseModal();
                      onOpenAddFace();
                    }}
                  >
                    Add Face Now
                  </Button>
                ) : (
                  <Link href="/" onClick={handleCloseModal}>
                    <Button variant="primary" size="sm">
                      Add Face Now
                    </Button>
                  </Link>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {/* 2-Step Verification Checklist Strip */}
                {faceAuthEnabled && (
                <div className="grid grid-cols-2 gap-2">
                  <div
                    className={cn(
                      "rounded-xl border px-3 py-2 text-xs flex items-center justify-between gap-2",
                      step === "qr"
                        ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent)]"
                        : "border-[var(--easy)]/35 bg-[var(--easy-bg)] text-[var(--easy)]"
                    )}
                  >
                    <span className="font-semibold truncate">1. Rolling QR</span>
                    {step === "qr" ? (
                      <Badge variant="accent">Scan</Badge>
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    )}
                  </div>

                  <div
                    className={cn(
                      "rounded-xl border px-3 py-2 text-xs flex items-center justify-between gap-2",
                      step === "qr"
                        ? "border-[var(--border)] bg-[var(--inset)] text-[var(--muted)]"
                        : step === "face"
                        ? "border-[var(--med)]/40 bg-[var(--med-bg)] text-[var(--med)]"
                        : "border-[var(--easy)]/35 bg-[var(--easy-bg)] text-[var(--easy)]"
                    )}
                  >
                    <span className="font-semibold truncate">2. Face Verify</span>
                    {step === "qr" ? (
                      <span className="font-mono text-[10px]">Locked</span>
                    ) : step === "face" ? (
                      <span className="font-mono text-[10px] font-semibold">Pending</span>
                    ) : (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    )}
                  </div>
                </div>
                )}

                {step === "done" && scanResult ? (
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
                        <span className="text-[var(--muted)] shrink-0">Verification</span>
                        <Badge variant="accent" className="font-mono">
                          {scanResult.record.verificationMethod || (faceAuthEnabled ? "QR+FACE" : "QR")}
                          {typeof scanResult.record.faceMatchScore === "number"
                            ? ` (${scanResult.record.faceMatchScore}%)`
                            : ""}
                        </Badge>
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
                        onClick={() => resetToStep1(false)}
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
                          onClick={handleCloseModal}
                        >
                          Done
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : step === "face" && qrChallenge ? (
                  /* Step 2: Live Face Recognition View */
                  <div className="space-y-3">
                    <div className="rounded-xl border border-[var(--easy)]/30 bg-[var(--easy-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[var(--easy)] inline-flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        QR Validated · {qrChallenge.classBatch} · {qrChallenge.subject}
                      </span>
                      <Badge variant="warning">Validation Pending</Badge>
                    </div>

                    <div className="relative overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-black aspect-[4/3] sm:aspect-video max-h-[46dvh] w-full flex items-center justify-center">
                      {faceStatus === "preview" && faceSnapshotUrl ? (
                        <div className="relative h-full w-full">
                          <img
                            src={faceSnapshotUrl}
                            alt="Captured face preview"
                            className="h-full w-full object-cover"
                          />
                          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-3">
                            <div className="w-32 h-40 sm:w-40 sm:h-48 rounded-full border-2 border-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.45)]" />
                            <span className="mt-2.5 px-3 py-1 rounded-full bg-emerald-500/90 text-[11px] font-semibold text-zinc-950 text-center">
                              Face captured (4/4) — ready to verify
                            </span>
                          </div>
                        </div>
                      ) : (
                        <video
                          ref={faceVideoRef}
                          playsInline
                          muted
                          autoPlay
                          className={cn(
                            "w-full h-full object-cover scale-x-[-1]",
                            faceStatus === "error" && "hidden"
                          )}
                        />
                      )}

                      {faceStatus === "scanning" && (
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-3">
                          <div
                            className={cn(
                              "w-32 h-40 sm:w-40 sm:h-48 rounded-full border-2 border-dashed shadow-[0_0_0_9999px_rgba(0,0,0,0.38)] transition-colors duration-200",
                              ovalStatus === "ok"
                                ? "border-emerald-400"
                                : ovalStatus === "no_face"
                                ? "border-white/50"
                                : "border-amber-400"
                            )}
                          />
                          <span className="mt-2.5 px-3 py-1 rounded-full bg-black/75 text-[11px] font-medium text-white text-center">
                            {faceStatusText}
                          </span>
                        </div>
                      )}

                      {(faceStatus === "loading" || faceStatus === "verifying") && (
                        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-white px-4 text-center">
                          <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
                          <span className="text-xs">{faceStatusText}</span>
                        </div>
                      )}

                      {faceStatus === "error" && (
                        <div className="p-5 text-center space-y-3 text-white max-w-sm">
                          <AlertTriangle className="w-7 h-7 text-[var(--med)] mx-auto" />
                          <p className="text-xs leading-relaxed text-neutral-300">
                            {faceError}
                          </p>
                          <Button
                            variant="primary"
                            size="sm"
                            leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                            onClick={() => resetToStep1(true)}
                          >
                            Restart from Step 1 (Scan QR)
                          </Button>
                        </div>
                      )}
                    </div>

                    {faceError && faceStatus !== "error" && (
                      <div
                        role="alert"
                        className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-3.5 py-2 text-xs text-[var(--hard)]"
                      >
                        {faceError}
                      </div>
                    )}

                    {faceStatus === "scanning" && (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                          <span>Position face inside circle</span>
                          <span className="tabular-nums font-mono">{faceSampleCount}/4</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--inset)]">
                          <div
                            className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                            style={{ width: `${Math.min(100, faceSampleCount * 25)}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                        onClick={() => resetToStep1(true)}
                      >
                        Restart from QR
                      </Button>
                      {(faceStatus === "preview" || faceStatus === "verifying") && (
                        <div className="flex items-center gap-2">
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled={faceStatus === "verifying"}
                            onClick={() => void startFaceCamera()}
                          >
                            Retake
                          </Button>
                          <Button
                            variant="primary"
                            size="sm"
                            leftIcon={<ScanFace className="w-3.5 h-3.5" />}
                            disabled={faceStatus === "verifying" || !capturedFaceSignature}
                            onClick={() => void handleAcceptCapturedFace()}
                          >
                            {faceStatus === "verifying" ? "Verifying..." : "Accept Face"}
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* Step 1: Rear Camera Rolling QR Scan */
                  <>
                    <div className="relative overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-black aspect-[4/3] sm:aspect-video max-h-[46dvh] w-full flex items-center justify-center">
                      <video
                        ref={qrVideoRef}
                        playsInline
                        muted
                        autoPlay
                        className={cn(
                          "w-full h-full object-cover",
                          cameraStatus === "error" && "hidden"
                        )}
                      />

                      {cameraStatus === "scanning" && (
                        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-3">
                          <div className="w-36 h-36 sm:w-48 sm:h-48 rounded-2xl border-2 border-dashed border-[var(--accent)] shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                          <span className="mt-2.5 px-3 py-1 rounded-full bg-black/75 text-[11px] font-medium text-white text-center">
                            {verifyingQr
                              ? "Validating QR..."
                              : faceAuthEnabled ? "Step 1: Scan classroom QR code" : "Scan classroom QR code"}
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
                            onClick={() => void startQrCamera()}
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

                    {cameraStatus === "error" && (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--inset)] p-3 space-y-1.5">
                        <span className="text-[11px] font-mono uppercase text-[var(--muted)]">
                          Camera unavailable? Paste QR payload (auto-validates Step 1)
                        </span>
                        <input
                          type="text"
                          value={manualToken}
                          onChange={(e) => {
                            const val = e.target.value;
                            setManualToken(val);
                            if (val.trim().startsWith("ZAPQR1:")) {
                              void submitStep1Qr(val);
                            }
                          }}
                          placeholder="ZAPQR1:..."
                          className="w-full h-9 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 font-mono text-xs text-[var(--ink)] focus:outline-none focus:border-[var(--accent)]"
                        />
                      </div>
                    )}

                    <div className="rounded-xl border border-[var(--border-muted)] bg-[var(--inset)] px-3.5 py-2.5 text-[11px] text-[var(--muted)]">
                      {faceAuthEnabled
                        ? "Step 1 validates the rolling QR. Step 2 confirms your face signature before marking present."
                        : "Scanning the rolling QR marks you present."}
                    </div>
                  </>
                )}
              </div>
            )
          ) : (
            /* Tab 2: Student Attendance History with Subject Chips + Month Filter */
            <div className="space-y-3">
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

              {historyLoading ? (
                <div className="py-10 flex items-center justify-center">
                  <Loader2 className="w-5 h-5 animate-spin text-[var(--accent)]" />
                </div>
              ) : historyItems.length === 0 ? (
                <EmptyState
                  title="No attendance records yet"
                  description="Scan a classroom rolling QR code and verify your face to record attendance."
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
