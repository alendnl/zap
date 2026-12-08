"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import {
  averageFaceDescriptors,
  captureMirroredSnapshot,
  detectFaceInOval,
  euclideanDistance,
  loadFaceModels,
  type OvalFaceStatus,
} from "@/lib/faceRecognition";
import { authApi, setStoredStudent } from "@/services/authApi";
import type { Student } from "@/types/auth";

export interface AddFaceModalProps {
  open: boolean;
  onClose: () => void;
  student: Student | null;
  onEnrolled?: (updated: Student) => void;
}

type CaptureStage = "initializing" | "scanning" | "preview" | "saving" | "success" | "error";

const REQUIRED_SAMPLES = 4;
const POLL_INTERVAL_MS = 550;
const STABILITY_DISTANCE_THRESHOLD = 0.35;

const OVAL_GUIDANCE: Record<OvalFaceStatus, { text: string; tone: "neutral" | "warn" | "ok" }> = {
  no_face: { text: "Look directly at the camera", tone: "neutral" },
  outside_oval: { text: "Move your face inside the circle", tone: "warn" },
  too_far: { text: "Move closer to the camera", tone: "warn" },
  too_close: { text: "Move back slightly", tone: "warn" },
  ok: { text: "Hold still — capturing face signature...", tone: "ok" },
};

export function AddFaceModal({ open, onClose, student, onEnrolled }: AddFaceModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const samplesRef = useRef<number[][]>([]);
  const cancelledRef = useRef(false);

  const [stage, setStage] = useState<CaptureStage>("initializing");
  const [ovalStatus, setOvalStatus] = useState<OvalFaceStatus>("no_face");
  const [sampleCount, setSampleCount] = useState(0);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [capturedSignature, setCapturedSignature] = useState<number[] | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const startCapture = useCallback(async () => {
    stopCamera();
    cancelledRef.current = false;
    samplesRef.current = [];
    setSampleCount(0);
    setSnapshotUrl(null);
    setCapturedSignature(null);
    setErrorMessage(null);
    setOvalStatus("no_face");
    setStage("initializing");

    try {
      await loadFaceModels();
      if (cancelledRef.current) return;

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (cancelledRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setStage("scanning");
    } catch (err) {
      if (cancelledRef.current) return;
      const message =
        err instanceof Error
          ? err.message
          : "Unable to access camera or load face recognition models.";
      setErrorMessage(message);
      setStage("error");
    }
  }, [stopCamera]);

  useEffect(() => {
    if (!open) {
      cancelledRef.current = true;
      stopCamera();
      return;
    }
    void startCapture();
    return () => {
      cancelledRef.current = true;
      stopCamera();
    };
  }, [open, startCapture, stopCamera]);

  useEffect(() => {
    if (!open || stage !== "scanning") return;

    let active = true;
    let timerId: number | null = null;

    const tick = async () => {
      if (!active || cancelledRef.current) return;
      const video = videoRef.current;
      if (!video || video.readyState < 2) {
        timerId = window.setTimeout(tick, POLL_INTERVAL_MS);
        return;
      }

      try {
        const result = await detectFaceInOval(video);
        if (!active || cancelledRef.current) return;

        setOvalStatus(result.status);

        if (result.status === "ok" && result.sample) {
          const prevSamples = samplesRef.current;
          const lastSample = prevSamples[prevSamples.length - 1];
          const isStable =
            !lastSample ||
            euclideanDistance(lastSample, result.sample.descriptor) < STABILITY_DISTANCE_THRESHOLD;

          if (isStable) {
            const nextSamples = [...prevSamples, result.sample.descriptor];
            samplesRef.current = nextSamples;
            setSampleCount(nextSamples.length);

            if (nextSamples.length >= REQUIRED_SAMPLES) {
              const averaged = averageFaceDescriptors(nextSamples);
              const snapshot = captureMirroredSnapshot(video);
              stopCamera();
              setCapturedSignature(averaged);
              setSnapshotUrl(snapshot);
              setStage("preview");
              return;
            }
          } else {
            // Reset if head moved sharply so all 4 frames represent one steady pose.
            samplesRef.current = [result.sample.descriptor];
            setSampleCount(1);
          }
        } else if (result.status === "no_face") {
          samplesRef.current = [];
          setSampleCount(0);
        }
      } catch {
        // Ignore transient frame errors and retry on next tick.
      }

      if (active && !cancelledRef.current) {
        timerId = window.setTimeout(tick, POLL_INTERVAL_MS);
      }
    };

    timerId = window.setTimeout(tick, 400);

    return () => {
      active = false;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [open, stage, stopCamera]);

  const handleAcceptFace = async () => {
    if (!student || !capturedSignature) return;
    setStage("saving");
    setErrorMessage(null);
    try {
      const updated = await authApi.enrollFace({
        userId: student.id,
        email: student.email,
        faceSignature: capturedSignature,
      });
      setStoredStudent(updated);
      onEnrolled?.(updated);
      setStage("success");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to save face signature.");
      setStage("preview");
    }
  };

  const guidance = OVAL_GUIDANCE[ovalStatus];
  const progressPct = Math.min(100, Math.round((sampleCount / REQUIRED_SAMPLES) * 100));
  const ringStrokeClass =
    ovalStatus === "ok"
      ? "border-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.45)]"
      : ovalStatus === "no_face"
      ? "border-white/40"
      : "border-amber-400 shadow-[0_0_20px_rgba(251,191,36,0.35)]";

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="md"
      title={student?.faceEnrolled ? "Update Face ID" : "Add Face ID"}
      subtitle="Used for 2-step attendance verification when scanning QR codes"
    >
      <div className="space-y-4">
        <div className="relative mx-auto aspect-[4/3] w-full max-w-sm overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950">
          {(stage === "initializing" || stage === "scanning") && (
            <>
              <video
                ref={videoRef}
                playsInline
                muted
                className="h-full w-full -scale-x-100 object-cover"
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                <div
                  className={`h-52 w-40 rounded-full border-2 border-dashed transition-all duration-200 ${ringStrokeClass}`}
                />
              </div>
              {stage === "initializing" && (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-950/80 text-xs text-zinc-300">
                  <div className="mb-2 h-6 w-6 animate-spin rounded-full border-2 border-zinc-600 border-t-emerald-400" />
                  Loading camera &amp; face detector...
                </div>
              )}
            </>
          )}

          {(stage === "preview" || stage === "saving") && (
            <div className="relative flex h-full w-full items-center justify-center bg-zinc-950">
              {snapshotUrl ? (
                <img
                  src={snapshotUrl}
                  alt="Captured face preview"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="text-xs text-zinc-400">Face signature ready</div>
              )}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-52 w-40 rounded-full border-2 border-emerald-400 shadow-[0_0_24px_rgba(52,211,153,0.4)]" />
              </div>
              <span className="absolute bottom-3 rounded-full bg-emerald-500/90 px-3 py-1 text-xs font-medium text-zinc-950">
                Face captured ({REQUIRED_SAMPLES}/{REQUIRED_SAMPLES})
              </span>
            </div>
          )}

          {stage === "success" && (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-emerald-950/20 p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-400">
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <p className="text-sm font-semibold text-zinc-100">Face ID Saved</p>
              <p className="text-xs text-zinc-400">
                Your face signature is registered for 2-step QR attendance.
              </p>
            </div>
          )}

          {stage === "error" && (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center">
              <p className="text-sm font-medium text-rose-400">Camera Unavailable</p>
              <p className="text-xs text-zinc-400">{errorMessage}</p>
            </div>
          )}
        </div>

        {stage === "scanning" && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span
                className={
                  guidance.tone === "ok"
                    ? "font-medium text-emerald-400"
                    : guidance.tone === "warn"
                    ? "font-medium text-amber-300"
                    : "text-zinc-400"
                }
              >
                {guidance.text}
              </span>
              <span className="tabular-nums text-zinc-400">
                {sampleCount}/{REQUIRED_SAMPLES}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className="h-full rounded-full bg-emerald-400 transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {errorMessage && stage !== "error" && (
          <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
            {errorMessage}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          {stage === "preview" || stage === "saving" ? (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void startCapture()}
                disabled={stage === "saving"}
              >
                Retake
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => void handleAcceptFace()}
                disabled={stage === "saving"}
              >
                {stage === "saving" ? "Saving..." : "Accept Face"}
              </Button>
            </>
          ) : stage === "success" ? (
            <Button variant="primary" size="sm" onClick={onClose}>
              Done
            </Button>
          ) : stage === "error" ? (
            <>
              <Button variant="secondary" size="sm" onClick={onClose}>
                Close
              </Button>
              <Button variant="primary" size="sm" onClick={() => void startCapture()}>
                Retry Camera
              </Button>
            </>
          ) : (
            <Button variant="secondary" size="sm" onClick={onClose}>
              Cancel
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}
