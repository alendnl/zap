"use client";

type FaceApiModule = typeof import("@vladmandic/face-api");

let faceApiPromise: Promise<FaceApiModule> | null = null;
let modelsPromise: Promise<void> | null = null;

const MODEL_BASE_URL = "/models/face";

async function getFaceApi(): Promise<FaceApiModule> {
  if (!faceApiPromise) {
    faceApiPromise = import("@vladmandic/face-api");
  }
  return faceApiPromise;
}

/**
 * Lazily loads TinyFaceDetector, 68-tiny landmarks, and 128-D face recognition
 * weights from `/models/face` once per browser session.
 */
export async function loadFaceModels(): Promise<FaceApiModule> {
  const faceapi = await getFaceApi();
  if (!modelsPromise) {
    modelsPromise = Promise.all([
      faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_BASE_URL),
      faceapi.nets.faceLandmark68TinyNet.loadFromUri(MODEL_BASE_URL),
      faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_BASE_URL),
    ]).then(() => undefined);
  }
  await modelsPromise;
  return faceapi;
}

export interface DetectedFaceSample {
  descriptor: number[];
  score: number;
  boxWidth: number;
  boxHeight: number;
}

export type OvalAlignmentStatus =
  | "no_face"
  | "outside_oval"
  | "too_far"
  | "too_close"
  | "ok";

export interface OvalDetectionResult {
  status: OvalAlignmentStatus;
  sample: DetectedFaceSample | null;
}

export type OvalFaceStatus = OvalAlignmentStatus;

/**
 * Detects a single prominent face with higher resolution (`inputSize: 320`,
 * `scoreThreshold: 0.70`) and validates that the face is centered and properly
 * sized inside the target circle/oval before returning its 128-D descriptor.
 */
export async function detectFaceInOval(
  video: HTMLVideoElement
): Promise<OvalDetectionResult> {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return { status: "no_face", sample: null };
  }

  const faceapi = await loadFaceModels();
  const options = new faceapi.TinyFaceDetectorOptions({
    inputSize: 320,
    scoreThreshold: 0.7,
  });

  const detection = await faceapi
    .detectSingleFace(video, options)
    .withFaceLandmarks(true)
    .withFaceDescriptor();

  if (!detection || !detection.descriptor) {
    return { status: "no_face", sample: null };
  }

  const box = detection.detection.box;
  const vw = video.videoWidth;
  const vh = video.videoHeight;

  const cxRatio = (box.x + box.width / 2) / vw;
  const cyRatio = (box.y + box.height / 2) / vh;
  const heightRatio = box.height / vh;

  if (heightRatio < 0.24) {
    return { status: "too_far", sample: null };
  }
  if (heightRatio > 0.78) {
    return { status: "too_close", sample: null };
  }
  if (cxRatio < 0.30 || cxRatio > 0.70 || cyRatio < 0.22 || cyRatio > 0.78) {
    return { status: "outside_oval", sample: null };
  }

  return {
    status: "ok",
    sample: {
      descriptor: Array.from(detection.descriptor),
      score: detection.detection.score,
      boxWidth: box.width,
      boxHeight: box.height,
    },
  };
}

export function euclideanDistance(a: number[], b: number[]): number {
  if (!a.length || a.length !== b.length) return 999;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/**
 * Averages multiple 128-D descriptors across stable frames.
 */
export function averageFaceDescriptors(samples: number[][]): number[] {
  if (samples.length === 0) return [];
  const dim = samples[0].length;
  const sum = new Array<number>(dim).fill(0);
  for (const vec of samples) {
    for (let i = 0; i < dim; i += 1) {
      sum[i] += vec[i] ?? 0;
    }
  }
  return sum.map((val) => Number((val / samples.length).toFixed(6)));
}

/**
 * Captures a mirrored JPEG preview snapshot of the current front-camera frame
 * so the user can review and explicitly click "Accept Face".
 */
export function captureMirroredSnapshot(video: HTMLVideoElement): string | null {
  if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.translate(canvas.width, 0);
  ctx.scale(-1, 1);
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.85);
}
