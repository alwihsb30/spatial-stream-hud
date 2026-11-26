import type {
  HandControlDiagnosticsSnapshot,
  HandControlStatus,
  HandGestureKind,
  HandPointingZone
} from '../types/protocol';
import {
  computeCompactCaptureDimensions,
  FrameCadenceGate,
  HAND_CAPTURE_HEIGHT,
  HAND_CAPTURE_MAX_EDGE,
  HAND_CAPTURE_WIDTH,
  HAND_DEFAULT_FPS_CAP,
  HAND_MAX_FPS_CAP,
  type HandGestureFrame,
  type HandLandmarkerDelegate,
  type HandTrackingTelemetry,
  resolveHandTrackingStatus
} from '../utils/hand-gestures';
import type { HandWorkerInMessage, HandWorkerOutMessage } from '../workers/hand.worker';

const INIT_TIMEOUT_MS = 15000;

export interface HandControlCallbacks {
  onFrame: (frame: HandGestureFrame, telemetry: HandTrackingTelemetry) => void;
  onStatusChange: (diagnostics: HandControlDiagnosticsSnapshot) => void;
}

/**
 * Opt-in webcam capture + lazy Web Worker bridge for off-thread MediaPipe hand tracking.
 * Dispatches compact `<= 256px` off-thread `ImageBitmap` frames at `24 FPS` (`18-30 FPS`)
 * with zero synchronous main-thread 2D canvas pixel readbacks, strict single in-flight
 * backpressure, strict `ImageBitmap.close()`, and full teardown on disable or tab hide.
 */
export class HandControlController {
  private readonly callbacks: HandControlCallbacks;
  private readonly fpsCap = HAND_DEFAULT_FPS_CAP;
  private readonly cadenceGate = new FrameCadenceGate(HAND_DEFAULT_FPS_CAP);

  private enabled = false;
  private workerReady = false;
  private activeDelegate: HandLandmarkerDelegate | null = null;
  private captureWidth = HAND_CAPTURE_WIDTH;
  private captureHeight = HAND_CAPTURE_HEIGHT;
  private supportsBitmapResize = true;
  private handsDetected: 0 | 1 | 2 = 0;
  private status: HandControlStatus = 'OFF';
  private activeGesture: HandGestureKind = 'NONE';
  private viewLocked = false;
  private dwellProgress = 0;
  private pointingZone: HandPointingZone = 'NONE';
  private fallbackReason: string | null = null;

  private worker: Worker | null = null;
  private stream: MediaStream | null = null;
  private videoEl: HTMLVideoElement | null = null;

  private opGen = 0;
  private initTimeoutId: number | null = null;

  constructor(callbacks: HandControlCallbacks) {
    this.callbacks = callbacks;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public isViewLocked(): boolean {
    return this.viewLocked;
  }

  public getPointingZone(): HandPointingZone {
    return this.pointingZone;
  }

  public getHandsDetected(): 0 | 1 | 2 {
    return this.handsDetected;
  }

  public getActiveDelegate(): HandLandmarkerDelegate | null {
    return this.activeDelegate;
  }

  private recomputeStatus(): HandControlStatus {
    return resolveHandTrackingStatus({
      enabled: this.enabled,
      workerReady: this.workerReady,
      handsDetected: this.handsDetected,
      viewLocked: this.viewLocked,
      fallbackReason: this.fallbackReason
    });
  }

  public getDiagnostics(): HandControlDiagnosticsSnapshot {
    return {
      enabled: this.enabled,
      status: this.status,
      fpsCap: this.fpsCap,
      resolution: `${this.captureWidth}x${this.captureHeight}`,
      activeGesture: this.activeGesture,
      viewLocked: this.viewLocked,
      dwellProgress: this.dwellProgress,
      fallbackReason: this.fallbackReason
    };
  }

  public setViewLocked(locked: boolean): void {
    const next = Boolean(locked);
    if (this.viewLocked === next) return;
    this.viewLocked = next;
    this.status = this.recomputeStatus();
    this.emitStatus();
  }

  public resetGestureState(): void {
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'RESET' } satisfies HandWorkerInMessage);
      } catch {
        // ignore
      }
    }
    this.activeGesture = 'NONE';
    this.dwellProgress = 0;
    this.pointingZone = 'NONE';
    this.emitStatus();
  }

  public async toggle(): Promise<void> {
    if (this.enabled || this.status === 'INIT') {
      this.disable();
      return;
    }
    await this.enable();
  }

  public async enable(): Promise<void> {
    if (
      this.enabled &&
      (this.status === 'INIT' ||
        this.status === 'NO_HAND' ||
        this.status === 'TRACKING' ||
        this.status === 'LOCKED')
    ) {
      return;
    }

    if (typeof document !== 'undefined' && document.hidden) {
      this.enterFallback('TAB_HIDDEN');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.enterFallback('WEBCAM_UNAVAILABLE');
      return;
    }
    if (typeof Worker === 'undefined') {
      this.enterFallback('WORKER_UNSUPPORTED');
      return;
    }
    if (typeof createImageBitmap !== 'function') {
      this.enterFallback('IMAGE_BITMAP_UNSUPPORTED');
      return;
    }

    const myGen = ++this.opGen;
    this.cleanupRuntime();

    this.enabled = true;
    this.workerReady = false;
    this.activeDelegate = null;
    this.captureWidth = HAND_CAPTURE_WIDTH;
    this.captureHeight = HAND_CAPTURE_HEIGHT;
    this.handsDetected = 0;
    this.status = 'INIT';
    this.activeGesture = 'NONE';
    this.viewLocked = false;
    this.dwellProgress = 0;
    this.pointingZone = 'NONE';
    this.fallbackReason = null;
    this.emitStatus();

    let stream: MediaStream;
    try {
      stream = await this.requestLowResWebcam();
    } catch (err) {
      if (myGen !== this.opGen) return;
      this.enterFallback(this.classifyWebcamError(err));
      return;
    }

    if (myGen !== this.opGen) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    if (typeof document !== 'undefined' && document.hidden) {
      stream.getTracks().forEach((t) => t.stop());
      this.enterFallback('TAB_HIDDEN');
      return;
    }

    this.stream = stream;
    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        if (myGen === this.opGen) {
          this.enterFallback('CAMERA_TRACK_ENDED');
        }
      });
    }

    const videoEl = document.createElement('video');
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.autoplay = true;
    videoEl.srcObject = stream;
    this.videoEl = videoEl;

    try {
      await this.waitForVideoReady(videoEl);
    } catch {
      if (myGen !== this.opGen) return;
      this.enterFallback('VIDEO_STREAM_TIMEOUT');
      return;
    }

    if (myGen !== this.opGen) return;
    if (typeof document !== 'undefined' && document.hidden) {
      this.enterFallback('TAB_HIDDEN');
      return;
    }

    const compact = computeCompactCaptureDimensions(
      videoEl.videoWidth,
      videoEl.videoHeight,
      HAND_CAPTURE_MAX_EDGE
    );
    this.captureWidth = compact.width;
    this.captureHeight = compact.height;

    const worker = new Worker(new URL('../workers/hand.worker.ts', import.meta.url), {
      type: 'module'
    });
    this.worker = worker;

    this.clearInitTimeout();
    this.initTimeoutId = window.setTimeout(() => {
      if (myGen === this.opGen && this.status === 'INIT') {
        this.enterFallback('INIT_TIMEOUT');
      }
    }, INIT_TIMEOUT_MS);

    worker.onmessage = (ev: MessageEvent<HandWorkerOutMessage>) => {
      if (myGen !== this.opGen) return;
      const msg = ev.data;
      if (!msg) return;

      if (msg.type === 'READY') {
        this.clearInitTimeout();
        if (this.enabled) {
          this.workerReady = true;
          this.activeDelegate = msg.delegate;
          this.handsDetected = 0;
          this.status = this.recomputeStatus();
          this.emitStatus();
        }
        return;
      }

      if (msg.type === 'RESULT') {
        this.cadenceGate.markCompleted();
        const prevStatus = this.status;
        const prevGesture = this.activeGesture;
        const prevHandsDetected = this.handsDetected;
        const prevDwellPct = Math.round(this.dwellProgress * 100);
        const frame = msg.frame;
        const telemetry = msg.telemetry;
        this.activeGesture = frame.activeGesture;
        this.dwellProgress = Math.max(frame.fistDwellProgress, frame.recenterDwellProgress ?? 0);
        this.pointingZone = frame.pointingZone;
        this.handsDetected = telemetry.handsDetected;
        if (this.enabled) {
          this.status = this.recomputeStatus();
        }
        this.callbacks.onFrame(frame, telemetry);
        if (
          this.enabled &&
          (this.status !== prevStatus ||
            this.activeGesture !== prevGesture ||
            this.handsDetected !== prevHandsDetected ||
            Math.round(this.dwellProgress * 100) !== prevDwellPct)
        ) {
          this.emitStatus();
        }
        return;
      }

      if (msg.type === 'ERROR') {
        this.cadenceGate.markCompleted();
        this.enterFallback(msg.reason || 'MEDIAPIPE_ERROR');
      }
    };

    worker.onerror = () => {
      if (myGen !== this.opGen) return;
      this.enterFallback('WORKER_RUNTIME_ERROR');
    };

    worker.postMessage({ type: 'INIT' } satisfies HandWorkerInMessage);
  }

  public disable(): void {
    this.opGen++;
    this.cleanupRuntime();
    this.enabled = false;
    this.workerReady = false;
    this.activeDelegate = null;
    this.handsDetected = 0;
    this.status = 'OFF';
    this.activeGesture = 'NONE';
    this.viewLocked = false;
    this.dwellProgress = 0;
    this.pointingZone = 'NONE';
    this.fallbackReason = null;
    this.emitStatus();
  }

  public handleVisibilityChange(hidden: boolean): void {
    if (
      hidden &&
      (this.enabled || this.status === 'INIT' || this.stream !== null || this.worker !== null)
    ) {
      this.enterFallback('TAB_HIDDEN');
    }
  }

  public pumpCaptureFrame(nowMs: number): void {
    if (
      !this.enabled ||
      (this.status !== 'NO_HAND' && this.status !== 'TRACKING' && this.status !== 'LOCKED') ||
      !this.worker ||
      !this.videoEl ||
      this.videoEl.readyState < 2 ||
      this.videoEl.videoWidth <= 0 ||
      this.videoEl.videoHeight <= 0 ||
      (typeof document !== 'undefined' && document.hidden)
    ) {
      return;
    }

    if (!this.cadenceGate.shouldDispatch(nowMs)) return;

    const compact = computeCompactCaptureDimensions(
      this.videoEl.videoWidth,
      this.videoEl.videoHeight,
      HAND_CAPTURE_MAX_EDGE
    );
    this.captureWidth = compact.width;
    this.captureHeight = compact.height;

    const dispatchGen = this.opGen;
    const videoEl = this.videoEl;
    this.cadenceGate.markDispatched(nowMs);

    // Zero synchronous main-thread 2D canvas draw/readback: off-thread resize via createImageBitmap
    const capturePromise = this.supportsBitmapResize
      ? createImageBitmap(videoEl, {
          resizeWidth: compact.width,
          resizeHeight: compact.height,
          resizeQuality: 'low'
        }).catch(() => {
          this.supportsBitmapResize = false;
          return createImageBitmap(videoEl);
        })
      : createImageBitmap(videoEl);

    void capturePromise
      .then((bitmap) => {
        if (dispatchGen !== this.opGen || !this.worker || !this.enabled) {
          bitmap.close();
          this.cadenceGate.markCompleted();
          return;
        }
        try {
          this.worker.postMessage(
            {
              type: 'FRAME',
              bitmap,
              timestampMs: nowMs
            } satisfies HandWorkerInMessage,
            [bitmap]
          );
        } catch {
          bitmap.close();
          this.cadenceGate.markCompleted();
        }
      })
      .catch(() => {
        this.cadenceGate.markCompleted();
      });
  }

  private enterFallback(reason: string): void {
    this.opGen++;
    this.cleanupRuntime();
    this.enabled = false;
    this.workerReady = false;
    this.activeDelegate = null;
    this.handsDetected = 0;
    this.status = 'FALLBACK';
    this.activeGesture = 'NONE';
    this.viewLocked = false;
    this.dwellProgress = 0;
    this.pointingZone = 'NONE';
    this.fallbackReason = reason.slice(0, 96);
    this.emitStatus();
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange(this.getDiagnostics());
  }

  private clearInitTimeout(): void {
    if (this.initTimeoutId !== null) {
      window.clearTimeout(this.initTimeoutId);
      this.initTimeoutId = null;
    }
  }

  private cleanupRuntime(): void {
    this.clearInitTimeout();
    this.cadenceGate.reset();

    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'DISPOSE' } satisfies HandWorkerInMessage);
      } catch {
        // ignore
      }
      this.worker.onmessage = null;
      this.worker.onerror = null;
      this.worker.terminate();
      this.worker = null;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }

    if (this.videoEl) {
      try {
        this.videoEl.pause();
      } catch {
        // ignore
      }
      this.videoEl.srcObject = null;
      this.videoEl = null;
    }
  }

  private async requestLowResWebcam(): Promise<MediaStream> {
    try {
      return await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 320, max: 640 },
          height: { ideal: 240, max: 480 },
          frameRate: { ideal: HAND_DEFAULT_FPS_CAP, max: HAND_MAX_FPS_CAP },
          facingMode: 'user'
        },
        audio: false
      });
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
        return navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 320 },
            height: { ideal: 240 },
            facingMode: 'user'
          },
          audio: false
        });
      }
      throw err;
    }
  }

  private waitForVideoReady(video: HTMLVideoElement): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        video.onloadedmetadata = null;
        video.onerror = null;
        if (ok) resolve();
        else reject(new Error('Webcam metadata load failed'));
      };

      const timer = window.setTimeout(() => {
        done(video.readyState >= 2 && video.videoWidth > 0);
      }, 4500);

      video.onloadedmetadata = () => {
        void video.play().then(() => done(true)).catch(() => done(true));
      };
      video.onerror = () => done(false);

      if (video.readyState >= 1) {
        void video.play().then(() => done(true)).catch(() => done(true));
      }
    });
  }

  private classifyWebcamError(err: unknown): string {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'CAMERA_PERMISSION_DENIED';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'NO_CAMERA_DEVICE';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'CAMERA_BUSY';
    }
    return 'CAMERA_ACCESS_FAILED';
  }
}
