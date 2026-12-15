import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import {
  computeCompactCaptureDimensions,
  createHandLandmarkerWithFallback,
  HAND_CAPTURE_MAX_EDGE,
  HAND_DEFAULT_NUM_HANDS,
  HAND_LANDMARKER_CONFIDENCE,
  HAND_NATIVE_PASSTHROUGH_MAX_HEIGHT,
  HAND_NATIVE_PASSTHROUGH_MAX_WIDTH,
  type HandednessInfo,
  type HandFrameMetadata,
  HandGestureEngine,
  type HandGestureFrame,
  type HandLandmarkerDelegate,
  type HandLandmarkPoint,
  type HandTrackingTelemetry
} from '../utils/hand-gestures';

export const DEFAULT_MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm';
export const DEFAULT_HAND_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export type HandWorkerInMessage =
  | {
      type: 'INIT';
      wasmBaseUrl?: string;
      modelAssetPath?: string;
      numHands?: 1 | 2;
      preferGpu?: boolean;
    }
  | {
      type: 'CONFIGURE';
      numHands: 1 | 2;
    }
  | {
      type: 'FRAME';
      bitmap: ImageBitmap;
      timestampMs: number;
    }
  | { type: 'RESET' }
  | { type: 'DISPOSE' };

export type HandWorkerOutMessage =
  | { type: 'READY'; delegate: HandLandmarkerDelegate; numHands: 1 | 2 }
  | {
      type: 'RESULT';
      frame: HandGestureFrame;
      telemetry: HandTrackingTelemetry;
      inferenceMs: number;
      rejectedCount: number;
    }
  | { type: 'DROPPED'; reason: string }
  | { type: 'ERROR'; reason: string; message: string };

const workerCtx = self as unknown as {
  postMessage: (msg: HandWorkerOutMessage, transfer?: Transferable[]) => void;
  onmessage: ((ev: MessageEvent<HandWorkerInMessage>) => void) | null;
  import?: (url: string) => Promise<unknown>;
};

let landmarker: HandLandmarker | null = null;
let activeDelegate: HandLandmarkerDelegate = 'CPU';
let activeNumHands: 1 | 2 = HAND_DEFAULT_NUM_HANDS;
let desiredNumHands: 1 | 2 = HAND_DEFAULT_NUM_HANDS;
let cachedVision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>> | null = null;
let cachedModelAssetPath = DEFAULT_HAND_MODEL_URL;
let initializing = false;
let reconfiguring = false;
let recoveringToCpu = false;
let disposed = false;
let lastVideoTimestampMs = -1;
let downscaleCanvas: OffscreenCanvas | null = null;
let downscaleCtx: OffscreenCanvasRenderingContext2D | null = null;

// Mirror raw unmirrored webcam coordinates mathematically inside HandGestureEngine (zero canvas flip)
const gestureEngine = new HandGestureEngine({ mirrorX: true });
const handednessSlotPool: [HandednessInfo, HandednessInfo] = [
  { label: '', score: 0 },
  { label: '', score: 0 }
];
const handednessScratch: Array<HandednessInfo | null> = [null, null];
const frameMetaScratch: HandFrameMetadata = {
  worldLandmarks: undefined,
  handedness: handednessScratch
};

function sanitizeNumHands(val: number | undefined): 1 | 2 {
  return val === 2 ? 2 : 1;
}

function disposeLandmarker(clearVision = true): void {
  if (landmarker) {
    try {
      landmarker.close();
    } catch {
      // ignore cleanup failures
    }
    landmarker = null;
  }
  if (clearVision) {
    cachedVision = null;
  }
  downscaleCtx = null;
  downscaleCanvas = null;
  gestureEngine.reset();
  lastVideoTimestampMs = -1;
}

async function buildLandmarker(
  vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
  modelAssetPath: string,
  delegate: HandLandmarkerDelegate,
  numHands: 1 | 2
): Promise<HandLandmarker> {
  return HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath,
      delegate
    },
    runningMode: 'VIDEO',
    numHands,
    minHandDetectionConfidence: HAND_LANDMARKER_CONFIDENCE.minHandDetectionConfidence,
    minHandPresenceConfidence: HAND_LANDMARKER_CONFIDENCE.minHandPresenceConfidence,
    minTrackingConfidence: HAND_LANDMARKER_CONFIDENCE.minTrackingConfidence
  });
}

function prepareCompactInferenceSource(bitmap: ImageBitmap): ImageBitmap | OffscreenCanvas {
  // Pass native <= 320x240 streams straight to MediaPipe without redundant 2D canvas readback
  if (
    bitmap.width <= HAND_NATIVE_PASSTHROUGH_MAX_WIDTH &&
    bitmap.height <= HAND_NATIVE_PASSTHROUGH_MAX_HEIGHT
  ) {
    return bitmap;
  }
  if (typeof OffscreenCanvas === 'undefined') {
    return bitmap;
  }
  const { width, height } = computeCompactCaptureDimensions(
    bitmap.width,
    bitmap.height,
    HAND_CAPTURE_MAX_EDGE
  );
  if (!downscaleCanvas || downscaleCanvas.width !== width || downscaleCanvas.height !== height) {
    downscaleCanvas = new OffscreenCanvas(width, height);
    downscaleCtx = downscaleCanvas.getContext('2d', { alpha: false });
  }
  if (!downscaleCtx) {
    return bitmap;
  }
  downscaleCtx.drawImage(bitmap, 0, 0, width, height);
  return downscaleCanvas;
}

async function applyDesiredNumHands(): Promise<void> {
  if (reconfiguring || initializing || recoveringToCpu || disposed || !landmarker || !cachedVision) {
    return;
  }
  if (desiredNumHands === activeNumHands) {
    workerCtx.postMessage({ type: 'READY', delegate: activeDelegate, numHands: activeNumHands });
    return;
  }

  reconfiguring = true;
  try {
    while (!disposed && landmarker && cachedVision && desiredNumHands !== activeNumHands) {
      const targetNumHands = desiredNumHands;
      try {
        await landmarker.setOptions({ numHands: targetNumHands });
        if (disposed) return;
        activeNumHands = targetNumHands;
        gestureEngine.reset();
      } catch {
        // Fallback: cleanly close and rebuild without leaking handles
        disposeLandmarker(false);
        if (disposed || !cachedVision) return;
        const rebuilt = await buildLandmarker(
          cachedVision,
          cachedModelAssetPath,
          activeDelegate,
          targetNumHands
        );
        if (disposed) {
          rebuilt.close();
          return;
        }
        landmarker = rebuilt;
        activeNumHands = targetNumHands;
        gestureEngine.reset();
        lastVideoTimestampMs = -1;
      }
    }
    if (!disposed && landmarker) {
      workerCtx.postMessage({ type: 'READY', delegate: activeDelegate, numHands: activeNumHands });
    }
  } catch (err) {
    if (!disposed) {
      disposeLandmarker(true);
      workerCtx.postMessage({
        type: 'ERROR',
        reason: 'RECONFIGURE_FAILED',
        message:
          err instanceof Error ? err.message : 'Failed to reconfigure MediaPipe HandLandmarker.'
      });
    }
  } finally {
    reconfiguring = false;
  }
}

async function initHandLandmarker(
  wasmBaseUrl?: string,
  modelAssetPath?: string,
  requestedNumHands?: 1 | 2,
  preferGpu = false
): Promise<void> {
  desiredNumHands = sanitizeNumHands(requestedNumHands);
  if (initializing || landmarker) return;
  if (typeof OffscreenCanvas === 'undefined') {
    workerCtx.postMessage({
      type: 'ERROR',
      reason: 'OFFSCREEN_UNSUPPORTED',
      message: 'OffscreenCanvas unavailable for worker MediaPipe runtime.'
    });
    return;
  }

  initializing = true;
  disposed = false;
  try {
    if (!workerCtx.import) {
      workerCtx.import = (url: string) => import(/* @vite-ignore */ url);
    }
    const vision = await FilesetResolver.forVisionTasks(
      wasmBaseUrl || DEFAULT_MEDIAPIPE_WASM_URL,
      true
    );
    if (disposed) return;

    const resolvedModelPath = modelAssetPath || DEFAULT_HAND_MODEL_URL;
    cachedVision = vision;
    cachedModelAssetPath = resolvedModelPath;
    const initNumHands = desiredNumHands;

    const initRes = await createHandLandmarkerWithFallback(
      (delegate) => buildLandmarker(vision, resolvedModelPath, delegate, initNumHands),
      { preferGpu }
    );

    if (disposed) {
      initRes.landmarker.close();
      return;
    }

    landmarker = initRes.landmarker;
    activeDelegate = initRes.delegate;
    activeNumHands = initNumHands;
    gestureEngine.reset();
    lastVideoTimestampMs = -1;
    workerCtx.postMessage({ type: 'READY', delegate: activeDelegate, numHands: activeNumHands });
  } catch (err) {
    disposeLandmarker(true);
    workerCtx.postMessage({
      type: 'ERROR',
      reason: 'MEDIAPIPE_INIT_FAILED',
      message: err instanceof Error ? err.message : 'Failed to initialize MediaPipe HandLandmarker.'
    });
  } finally {
    initializing = false;
  }

  if (!disposed && landmarker && desiredNumHands !== activeNumHands) {
    void applyDesiredNumHands();
  }
}

async function fallbackRuntimeGpuToCpu(): Promise<void> {
  if (recoveringToCpu || disposed || !cachedVision) return;
  recoveringToCpu = true;
  try {
    disposeLandmarker(false);
    const targetNumHands = desiredNumHands;
    const created = await buildLandmarker(cachedVision, cachedModelAssetPath, 'CPU', targetNumHands);
    if (disposed) {
      created.close();
      return;
    }
    landmarker = created;
    activeDelegate = 'CPU';
    activeNumHands = targetNumHands;
    gestureEngine.reset();
    lastVideoTimestampMs = -1;
    workerCtx.postMessage({ type: 'READY', delegate: 'CPU', numHands: activeNumHands });
  } catch (err) {
    disposeLandmarker(true);
    workerCtx.postMessage({
      type: 'ERROR',
      reason: 'INFERENCE_ERROR',
      message: err instanceof Error ? err.message : 'Hand tracking CPU fallback failed.'
    });
  } finally {
    recoveringToCpu = false;
  }
}

workerCtx.onmessage = (ev: MessageEvent<HandWorkerInMessage>) => {
  const msg = ev.data;
  if (!msg) return;

  switch (msg.type) {
    case 'INIT':
      void initHandLandmarker(
        msg.wasmBaseUrl,
        msg.modelAssetPath,
        msg.numHands,
        Boolean(msg.preferGpu)
      );
      break;

    case 'CONFIGURE':
      desiredNumHands = sanitizeNumHands(msg.numHands);
      if (landmarker && !initializing && !recoveringToCpu) {
        void applyDesiredNumHands();
      }
      break;

    case 'FRAME': {
      const t0 = performance.now();
      try {
        if (disposed) return;
        if (!landmarker || recoveringToCpu || reconfiguring) {
          // Never silently drop a frame without releasing main-thread cadenceGate.inFlight
          const reason = recoveringToCpu
            ? 'RECOVERING_CPU'
            : reconfiguring
              ? 'RECONFIGURING'
              : 'NOT_READY';
          workerCtx.postMessage({ type: 'DROPPED', reason });
          return;
        }
        const rawTs = Number.isFinite(msg.timestampMs) ? Math.round(msg.timestampMs) : Math.round(t0);
        const monoTs = Math.max(lastVideoTimestampMs + 1, rawTs);
        lastVideoTimestampMs = monoTs;

        const source = prepareCompactInferenceSource(msg.bitmap);
        const res = landmarker.detectForVideo(source as ImageBitmap, monoTs);
        const rawHandedness = res.handedness ?? res.handednesses;
        for (let i = 0; i < 2; i++) {
          const cat = rawHandedness?.[i]?.[0];
          if (cat && Number.isFinite(cat.score)) {
            handednessSlotPool[i].label = cat.categoryName || cat.displayName || '';
            handednessSlotPool[i].score = cat.score;
            handednessScratch[i] = handednessSlotPool[i];
          } else {
            handednessScratch[i] = null;
          }
        }
        frameMetaScratch.worldLandmarks = (res.worldLandmarks ?? undefined) as
          | HandLandmarkPoint[][]
          | undefined;
        const { telemetry, ...gestureFrame } = gestureEngine.processFrame(
          (res.landmarks ?? []) as HandLandmarkPoint[][],
          monoTs,
          frameMetaScratch
        );
        const inferenceMs = Math.max(0.1, Number((performance.now() - t0).toFixed(1)));
        const rejectedCount = gestureEngine.consumeRejectedCount();
        workerCtx.postMessage({
          type: 'RESULT',
          frame: gestureFrame,
          telemetry,
          inferenceMs,
          rejectedCount
        });
      } catch (err) {
        if (activeDelegate === 'GPU' && cachedVision && !disposed) {
          // Silent runtime recovery from GPU delegate failure to CPU delegate
          const empty = gestureEngine.processFrame([], Math.max(lastVideoTimestampMs + 1, Math.round(t0)));
          const { telemetry, ...gestureFrame } = empty;
          workerCtx.postMessage({
            type: 'RESULT',
            frame: gestureFrame,
            telemetry,
            inferenceMs: Math.max(0.1, Number((performance.now() - t0).toFixed(1))),
            rejectedCount: gestureEngine.consumeRejectedCount()
          });
          void fallbackRuntimeGpuToCpu();
        } else {
          workerCtx.postMessage({
            type: 'ERROR',
            reason: 'INFERENCE_ERROR',
            message: err instanceof Error ? err.message : 'Hand tracking inference failed.'
          });
        }
      } finally {
        msg.bitmap.close();
      }
      break;
    }

    case 'RESET':
      gestureEngine.reset();
      lastVideoTimestampMs = -1;
      break;

    case 'DISPOSE':
      disposed = true;
      disposeLandmarker(true);
      break;
  }
};
