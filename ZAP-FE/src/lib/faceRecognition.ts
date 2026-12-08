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
 * Lazily loads the lightweight TinyFaceDetector, 68-tiny landmarks, and
 * 128-D face recognition weights from `/models/face` once per browser session.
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
}

/**
 * Detects a single prominent face in the given video element and returns its
 * 128-dimensional descriptor vector, or null if no clear face is visible.
 */
export async function detectSingleFaceDescriptor(
  video: HTMLVideoElement
): Promise<DetectedFaceSample | null> {
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const faceapi = await loadFaceModels();
  const options = new faceapi.TinyFaceDetectorOptions({
    inputSize: 224,
    scoreThreshold: 0.45,
  });

  const detection = await faceapi
    .detectSingleFace(video, options)
    .withFaceLandmarks(true)
    .withFaceDescriptor();

  if (!detection || !detection.descriptor) {
    return null;
  }

  return {
    descriptor: Array.from(detection.descriptor),
    score: detection.detection.score,
    boxWidth: detection.detection.box.width,
  };
}

/**
 * Averages multiple 128-D descriptors across frames for higher stability
 * against slight lighting or angle changes.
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
