"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Loader2,
  LogOut,
  RefreshCw,
  ScanFace,
  ShieldCheck,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/ToastProvider";
import {
  averageFaceDescriptors,
  detectSingleFaceDescriptor,
  loadFaceModels,
} from "@/lib/faceRecognition";
import { authApi } from "@/services/authApi";
import type { Student } from "@/types/auth";

export interface FaceEnrollmentGateProps {
  student: Student;
  isAdmin?: boolean;
  onEnrolled: (updated: Student) => void;
  onLogout: () => void;
  onSkipAsAdmin?: () => void;
}

const REQUIRED_SAMPLES = 2;

export const FaceEnrollmentGate: React.FC<FaceEnrollmentGateProps> = ({
  student,
  isAdmin = false,
  onEnrolled,
  onLogout,
  onSkipAsAdmin,
}) => {
  const toast = useToast();

  const [status, setStatus] = useState<
    "loading_models" | "ready" | "capturing" | "saving" | "done" | "error"
  >("loading_models");
  const [statusText, setStatusText] = useState("Loading face recognition models...");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [samplesCount, setSamplesCount] = useState(0);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const samplesRef = useRef<number[][]>([]);
  const busyRef = useRef<boolean>(false);
  const loopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopCamera = useCallback(() => {
    if (loopTimerRef.current) {
      clearTimeout(loopTimerRef.current);
      loopTimerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const saveDescriptor = useCallback(
    async (descriptor: number[]) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setStatus("saving");
      setStatusText("Storing your face signature...");
      setErrorMsg(null);
      try {
        const updated = await authApi.enrollFace({
          userId: student.id,
          email: student.email,
          faceSignature: descriptor,
        });
        stopCamera();
        setStatus("done");
        setStatusText("Face signature saved to your profile!");
        toast.success("Face registration complete.");
        onEnrolled(updated);
      } catch (err: unknown) {
        busyRef.current = false;
        setStatus("ready");
        const msg =
          err instanceof Error ? err.message : "Failed to save face signature.";
        setErrorMsg(msg);
        toast.error(msg);
      }
    },
    [onEnrolled, stopCamera, student.email, student.id, toast]
  );

  const startEnrollment = useCallback(async () => {
    stopCamera();
    samplesRef.current = [];
    setSamplesCount(0);
    setErrorMsg(null);
    busyRef.current = false;
    setStatus("loading_models");
    setStatusText("Loading face recognition models...");

    try {
      await loadFaceModels();
    } catch (err: unknown) {
      setStatus("error");
      setErrorMsg(
        err instanceof Error
          ? `Could not load face recognition models: ${err.message}`
          : "Could not load face recognition models."
      );
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setStatus("error");
      setErrorMsg("Camera access requires HTTPS or localhost in a modern browser.");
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
      const video = videoRef.current;
      if (!video) {
        stopCamera();
        return;
      }
      video.srcObject = stream;
      video.setAttribute("playsinline", "true");
      await video.play();

      setStatus("ready");
      setStatusText("Center your face inside the oval");

      const tick = async () => {
        if (!streamRef.current || !videoRef.current || busyRef.current) return;

        try {
          const sample = await detectSingleFaceDescriptor(videoRef.current);
          if (sample && sample.score >= 0.5 && sample.boxWidth >= 75) {
            samplesRef.current.push(sample.descriptor);
            const count = samplesRef.current.length;
            setSamplesCount(count);
            setStatus("capturing");
            setStatusText(
              `Face detected — hold still (${count}/${REQUIRED_SAMPLES})...`
            );

            if (count >= REQUIRED_SAMPLES) {
              const averaged = averageFaceDescriptors(samplesRef.current);
              await saveDescriptor(averaged);
              return;
            }
          } else {
            if (samplesRef.current.length === 0) {
              setStatus("ready");
              setStatusText("Position your face inside the oval in good light");
            }
          }
        } catch {
          // Ignore single frame detection errors
        }

        if (streamRef.current && !busyRef.current) {
          loopTimerRef.current = setTimeout(() => {
            void tick();
          }, 420);
        }
      };

      loopTimerRef.current = setTimeout(() => {
        void tick();
      }, 450);
    } catch (err: unknown) {
      stopCamera();
      setStatus("error");
      setErrorMsg(
        err instanceof Error && err.name === "NotAllowedError"
          ? "Camera permission denied. Allow camera access in your browser to register your face."
          : err instanceof Error
          ? err.message
          : "Unable to open front camera."
      );
    }
  }, [saveDescriptor, stopCamera]);

  useEffect(() => {
    void startEnrollment();
    return () => {
      stopCamera();
    };
  }, [startEnrollment, stopCamera]);

  const handleManualCapture = async () => {
    if (!videoRef.current || busyRef.current) return;
    setErrorMsg(null);
    const sample = await detectSingleFaceDescriptor(videoRef.current);
    if (!sample) {
      setErrorMsg("No clear face detected. Look directly at the camera in good lighting.");
      return;
    }
    await saveDescriptor(sample.descriptor);
  };

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--ink)] flex items-center justify-center p-3 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl overflow-hidden">
        <div className="border-b border-[var(--border)] bg-[var(--bg-elevated)] px-5 py-4 flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] border border-[var(--accent-border)] text-[var(--accent)]">
                <ScanFace className="w-4 h-4" />
              </span>
              <h1 className="text-base font-bold tracking-tight">
                Face Registration Required
              </h1>
            </div>
            <p className="text-xs text-[var(--muted)] break-words">
              {student.name} · <span className="font-mono">{student.email}</span> ·{" "}
              <span className="font-mono">{student.studentId}</span>
            </p>
          </div>
          <Badge variant="warning">One-Time Setup</Badge>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-xs text-[var(--muted)] leading-relaxed">
            Before entering the workspace or marking attendance, store your{" "}
            <strong className="text-[var(--ink)]">face signature</strong>. It will be
            used as Step 2 verification after scanning an attendance QR code.
          </p>

          {/* Front Camera Viewfinder */}
          <div className="relative overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-black aspect-[4/3] w-full flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={
                status === "error"
                  ? "hidden"
                  : "w-full h-full object-cover scale-x-[-1]"
              }
            />

            {(status === "ready" || status === "capturing") && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-3">
                <div className="w-36 h-44 sm:w-40 sm:h-48 rounded-full border-2 border-dashed border-[var(--accent)] shadow-[0_0_0_9999px_rgba(0,0,0,0.38)]" />
                <span className="mt-2.5 px-3 py-1 rounded-full bg-black/75 text-[11px] font-medium text-white text-center">
                  {statusText}
                </span>
              </div>
            )}

            {(status === "loading_models" || status === "saving") && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/75 text-white px-4 text-center">
                <Loader2 className="w-6 h-6 animate-spin text-[var(--accent)]" />
                <span className="text-xs">{statusText}</span>
              </div>
            )}

            {status === "done" && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/80 text-white">
                <CheckCircle2 className="w-8 h-8 text-[var(--accent)]" />
                <span className="text-xs font-semibold text-[var(--accent)]">
                  Face Signature Saved!
                </span>
              </div>
            )}

            {status === "error" && (
              <div className="p-5 text-center space-y-3 text-white max-w-xs">
                <AlertTriangle className="w-7 h-7 text-[var(--med)] mx-auto" />
                <p className="text-xs text-neutral-300 leading-relaxed">
                  {errorMsg}
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
                  onClick={() => void startEnrollment()}
                >
                  Retry Camera
                </Button>
              </div>
            )}
          </div>

          {errorMsg && status !== "error" && (
            <div
              role="alert"
              className="rounded-xl border border-[var(--hard)]/30 bg-[var(--hard-bg)] px-3.5 py-2 text-xs text-[var(--hard)]"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-between text-[11px] text-[var(--muted)] rounded-xl border border-[var(--border-muted)] bg-[var(--inset)] px-3.5 py-2.5">
            <span>Samples captured</span>
            <span className="font-mono font-semibold text-[var(--accent)]">
              {samplesCount} / {REQUIRED_SAMPLES}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <Button
              variant="ghost"
              size="sm"
              leftIcon={<LogOut className="w-3.5 h-3.5" />}
              onClick={onLogout}
            >
              Sign Out
            </Button>

            <div className="flex items-center gap-2">
              {isAdmin && onSkipAsAdmin && (
                <Link href="/admin" onClick={onSkipAsAdmin}>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<ShieldCheck className="w-3.5 h-3.5" />}
                  >
                    Admin Console
                  </Button>
                </Link>
              )}
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Camera className="w-3.5 h-3.5" />}
                disabled={status === "loading_models" || status === "saving" || status === "error"}
                onClick={() => void handleManualCapture()}
              >
                Capture Now
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
