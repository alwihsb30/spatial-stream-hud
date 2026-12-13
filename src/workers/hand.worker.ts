import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import {
  HAND_LANDMARKER_CONFIDENCE,
  type HandednessInfo,
  type HandFrameMetadata,
  HandGestureEngine,
  type HandGestureFrame,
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
    }
  | {
      type: 'FRAME';
      bitmap: ImageBitmap;
      timestampMs: number;
    }
  | { type: 'RESET' }
  | { type: 'DISPOSE' };

export type HandWorkerOutMessage =
  | { type: 'READY'; delegate: 'CPU' }
  | {
      type: 'RESULT';
      frame: HandGestureFrame;
      telemetry: HandTrackingTelemetry;
      inferenceMs: number;
    }
  | { type: 'ERROR'; reason: string; message: string };

const workerCtx = self as unknown as {
  postMessage: (msg: HandWorkerOutMessage, transfer?: Transferable[]) => void;
  onmessage: ((ev: MessageEvent<HandWorkerInMessage>) => void) | null;
  import?: (url: string) => Promise<unknown>;
};

let landmarker: HandLandmarker | null = null;
let initializing = false;
let disposed = false;
let lastVideoTimestampMs = -1;
const gestureEngine = new HandGestureEngine();
const handednessSlotPool: [HandednessInfo, HandednessInfo] = [
  { label: '', score: 0 },
  { label: '', score: 0 }
];
const handednessScratch: Array<HandednessInfo | null> = [null, null];
const frameMetaScratch: HandFrameMetadata = {
  worldLandmarks: undefined,
  handedness: handednessScratch
};

function disposeLandmarker(): void {
  if (landmarker) {
    try {
      landmarker.close();
    } catch {
      // ignore cleanup failures
    }
    landmarker = null;
  }
  gestureEngine.reset();
  lastVideoTimestampMs = -1;
}

async function initHandLandmarker(wasmBaseUrl?: string, modelAssetPath?: string): Promise<void> {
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

    const created = await HandLandmarker.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: modelAssetPath || DEFAULT_HAND_MODEL_URL,
        delegate: 'CPU'
      },
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: HAND_LANDMARKER_CONFIDENCE.minHandDetectionConfidence,
      minHandPresenceConfidence: HAND_LANDMARKER_CONFIDENCE.minHandPresenceConfidence,
      minTrackingConfidence: HAND_LANDMARKER_CONFIDENCE.minTrackingConfidence
    });

    if (disposed) {
      created.close();
      return;
    }

    landmarker = created;
    gestureEngine.reset();
    lastVideoTimestampMs = -1;
    workerCtx.postMessage({ type: 'READY', delegate: 'CPU' });
  } catch (err) {
    disposeLandmarker();
    workerCtx.postMessage({
      type: 'ERROR',
      reason: 'MEDIAPIPE_INIT_FAILED',
      message: err instanceof Error ? err.message : 'Failed to initialize MediaPipe HandLandmarker.'
    });
  } finally {
    initializing = false;
  }
}

workerCtx.onmessage = (ev: MessageEvent<HandWorkerInMessage>) => {
  const msg = ev.data;
  if (!msg) return;

  switch (msg.type) {
    case 'INIT':
      void initHandLandmarker(msg.wasmBaseUrl, msg.modelAssetPath);
      break;

    case 'FRAME': {
      const t0 = performance.now();
      try {
        if (!landmarker || disposed) return;
        const rawTs = Number.isFinite(msg.timestampMs) ? Math.round(msg.timestampMs) : Math.round(t0);
        const monoTs = Math.max(lastVideoTimestampMs + 1, rawTs);
        lastVideoTimestampMs = monoTs;

        const res = landmarker.detectForVideo(msg.bitmap, monoTs);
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
        const inferenceMs = Math.max(1, Math.round(performance.now() - t0));
        workerCtx.postMessage({ type: 'RESULT', frame: gestureFrame, telemetry, inferenceMs });
      } catch (err) {
        workerCtx.postMessage({
          type: 'ERROR',
          reason: 'INFERENCE_ERROR',
          message: err instanceof Error ? err.message : 'Hand tracking inference failed.'
        });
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
      disposeLandmarker();
      break;
  }
};
