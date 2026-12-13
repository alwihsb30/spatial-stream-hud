import type {
  HandControlDiagnosticsSnapshot,
  HandControlStatus,
  HandGestureKind,
  HandPerfTelemetrySummary,
  HandPointingZone
} from '../types/protocol';
import {
  computeCompactCaptureDimensions,
  FrameCadenceGate,
  HAND_CAPTURE_HEIGHT,
  HAND_CAPTURE_MAX_EDGE,
  HAND_CAPTURE_WIDTH,
  HAND_DEFAULT_FPS_CAP,
  HAND_DEFAULT_NUM_HANDS,
  HAND_MAX_FPS_CAP,
  HAND_NATIVE_PASSTHROUGH_MAX_HEIGHT,
  HAND_NATIVE_PASSTHROUGH_MAX_WIDTH,
  type HandGestureFrame,
  type HandLandmarkerDelegate,
  HandPerfTracker,
  type HandTrackingTelemetry,
  resolveHandTrackingStatus
} from '../utils/hand-gestures';
import type { HandWorkerInMessage, HandWorkerOutMessage } from '../workers/hand.worker';

const INIT_TIMEOUT_MS = 15000;

interface VideoFrameCallbackMetadataLike {
  presentedFrames?: number;
  mediaTime?: number;
}

type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: DOMHighResTimeStamp, metadata: VideoFrameCallbackMetadataLike) => void
  ) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

export interface HandControlCallbacks {
  onFrame: (frame: HandGestureFrame, telemetry: HandTrackingTelemetry) => void;
  onStatusChange: (diagnostics: HandControlDiagnosticsSnapshot) => void;
}

/**
 * Opt-in webcam capture + lazy Web Worker bridge for off-thread MediaPipe hand tracking.
 * Defaults to 1-hand CPU WASM SIMD (zero WebGL2 contention with Three.js PostPipeline),
 * mounts the hidden `<video>` in the DOM with non-throttled compositor visibility, drives
 * frame dispatch via `requestVideoFrameCallback` (with `currentTime` deduplication fallback),
 * passes native `<= 320x240` `ImageBitmap` frames without main-thread Skia resize stalls,
 * enforces strict single in-flight backpressure & `ImageBitmap.close()`, and exposes
 * non-biometric runtime perf telemetry.
 */
export class HandControlController {
  private readonly callbacks: HandControlCallbacks;
  private readonly fpsCap = HAND_DEFAULT_FPS_CAP;
  private readonly cadenceGate = new FrameCadenceGate(HAND_DEFAULT_FPS_CAP);
  private readonly perfTracker = new HandPerfTracker(60);

  private enabled = false;
  private workerReady = false;
  private activeDelegate: HandLandmarkerDelegate | null = null;
  private numHands: 1 | 2 = HAND_DEFAULT_NUM_HANDS;
  private captureWidth = HAND_CAPTURE_WIDTH;
  private captureHeight = HAND_CAPTURE_HEIGHT;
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
  private usingVideoFrameCallback = false;
  private videoFrameCallbackId: number | null = null;
  private lastVideoPresentedFrames = -1;
  private lastVideoTimeSec = -1;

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

  public getNumHands(): 1 | 2 {
    return this.numHands;
  }

  public setNumHands(numHands: 1 | 2): void {
    const next: 1 | 2 = numHands === 2 ? 2 : 1;
    if (this.numHands === next) return;
    this.numHands = next;
    this.perfTracker.setNumHands(next);
    if (this.worker && this.enabled) {
      try {
        this.worker.postMessage({
          type: 'CONFIGURE',
          numHands: next
        } satisfies HandWorkerInMessage);
      } catch {
        // ignore
      }
    }
    this.emitStatus();
  }

  public toggleTwoHandMode(): 1 | 2 {
    const next: 1 | 2 = this.numHands === 2 ? 1 : 2;
    this.setNumHands(next);
    return next;
  }

  public recordRafDtMs(dtMs: number): void {
    this.perfTracker.recordRafDtMs(dtMs);
  }

  public getPerfTelemetry(nowMs = performance.now()): HandPerfTelemetrySummary {
    return this.perfTracker.getSummary(nowMs);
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
      fallbackReason: this.fallbackReason,
      numHands: this.numHands,
      activeDelegate: this.activeDelegate,
      perf: this.getPerfTelemetry()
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
    this.perfTracker.resetSession();
    this.perfTracker.setNumHands(this.numHands);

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

    // Mount hidden <video> in DOM with non-throttled compositor visibility
    const videoEl = document.createElement('video');
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.autoplay = true;
    videoEl.setAttribute('aria-hidden', 'true');
    videoEl.style.position = 'fixed';
    videoEl.style.left = '0';
    videoEl.style.top = '0';
    videoEl.style.width = '1px';
    videoEl.style.height = '1px';
    videoEl.style.opacity = '0.001';
    videoEl.style.pointerEvents = 'none';
    videoEl.style.zIndex = '-1';
    videoEl.srcObject = stream;
    if (typeof document !== 'undefined' && document.body) {
      document.body.appendChild(videoEl);
    }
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

    this.updateCaptureDimensions(videoEl.videoWidth, videoEl.videoHeight);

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
        this.cadenceGate.markCompleted();
        if (this.enabled) {
          this.workerReady = true;
          this.activeDelegate = msg.delegate;
          this.numHands = msg.numHands === 2 ? 2 : 1;
          this.perfTracker.setDelegate(msg.delegate);
          this.perfTracker.setNumHands(this.numHands);
          this.handsDetected = 0;
          this.status = this.recomputeStatus();
          this.startVideoFramePumpIfSupported(myGen);
          this.emitStatus();
        }
        return;
      }

      if (msg.type === 'DROPPED') {
        this.cadenceGate.markCompleted();
        return;
      }

      if (msg.type === 'RESULT') {
        this.cadenceGate.markCompleted();
        this.perfTracker.recordWorkerResult(
          msg.inferenceMs,
          performance.now(),
          msg.rejectedCount ?? 0
        );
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

    worker.postMessage({
      type: 'INIT',
      numHands: this.numHands,
      preferGpu: false
    } satisfies HandWorkerInMessage);
  }

  public disable(): void {
    this.opGen++;
    this.cleanupRuntime();
    this.perfTracker.resetSession();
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

  /**
   * Fallback frame pump invoked from RAF ONLY when `requestVideoFrameCallback` is unsupported.
   * Deduplicates on `videoEl.currentTime` so MediaPipe never processes duplicate webcam frames.
   */
  public pumpCaptureFrame(nowMs: number): void {
    if (this.usingVideoFrameCallback) return;
    if (!this.videoEl) return;
    const curTime = this.videoEl.currentTime;
    if (curTime > 0 && curTime === this.lastVideoTimeSec) {
      return;
    }
    this.dispatchVideoFrame(nowMs, undefined, curTime);
  }

  private startVideoFramePumpIfSupported(myGen: number): void {
    const videoEl = this.videoEl as VideoWithFrameCallback | null;
    if (!videoEl || typeof videoEl.requestVideoFrameCallback !== 'function') {
      this.usingVideoFrameCallback = false;
      return;
    }
    this.usingVideoFrameCallback = true;
    if (this.videoFrameCallbackId !== null) return;
    this.scheduleNextVideoFrame(myGen);
  }

  private scheduleNextVideoFrame(myGen: number): void {
    const videoEl = this.videoEl as VideoWithFrameCallback | null;
    if (
      myGen !== this.opGen ||
      !this.enabled ||
      !videoEl ||
      typeof videoEl.requestVideoFrameCallback !== 'function'
    ) {
      this.videoFrameCallbackId = null;
      return;
    }
    this.videoFrameCallbackId = videoEl.requestVideoFrameCallback((nowMs, metadata) => {
      this.videoFrameCallbackId = null;
      if (myGen !== this.opGen || !this.enabled || !this.videoEl) return;
      this.scheduleNextVideoFrame(myGen);
      this.dispatchVideoFrame(nowMs, metadata?.presentedFrames, this.videoEl.currentTime);
    });
  }

  private updateCaptureDimensions(videoW: number, videoH: number): void {
    if (videoW <= 0 || videoH <= 0) return;
    if (
      videoW <= HAND_NATIVE_PASSTHROUGH_MAX_WIDTH &&
      videoH <= HAND_NATIVE_PASSTHROUGH_MAX_HEIGHT
    ) {
      this.captureWidth = videoW;
      this.captureHeight = videoH;
    } else {
      const compact = computeCompactCaptureDimensions(videoW, videoH, HAND_CAPTURE_MAX_EDGE);
      this.captureWidth = compact.width;
      this.captureHeight = compact.height;
    }
  }

  private dispatchVideoFrame(
    nowMs: number,
    presentedFrames?: number,
    videoTimeSec?: number
  ): void {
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

    if (
      presentedFrames !== undefined &&
      presentedFrames === this.lastVideoPresentedFrames
    ) {
      return;
    }
    if (
      presentedFrames === undefined &&
      videoTimeSec !== undefined &&
      videoTimeSec > 0 &&
      videoTimeSec === this.lastVideoTimeSec
    ) {
      return;
    }

    if (!this.cadenceGate.shouldDispatch(nowMs)) return;

    if (presentedFrames !== undefined) {
      this.lastVideoPresentedFrames = presentedFrames;
    }
    if (videoTimeSec !== undefined) {
      this.lastVideoTimeSec = videoTimeSec;
    }

    this.updateCaptureDimensions(this.videoEl.videoWidth, this.videoEl.videoHeight);

    const dispatchGen = this.opGen;
    const videoEl = this.videoEl;
    this.cadenceGate.markDispatched(nowMs);

    // Native createImageBitmap(videoEl) directly: zero main-thread CPU Skia resize stalls or aliasing.
    // Streams <= 320x240 pass directly into MediaPipe; larger streams downscale off-thread in the worker.
    void createImageBitmap(videoEl)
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
    this.perfTracker.resetSession();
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
    this.usingVideoFrameCallback = false;
    this.lastVideoPresentedFrames = -1;
    this.lastVideoTimeSec = -1;

    if (this.videoEl && this.videoFrameCallbackId !== null) {
      const videoWithCb = this.videoEl as VideoWithFrameCallback;
      try {
        videoWithCb.cancelVideoFrameCallback?.(this.videoFrameCallbackId);
      } catch {
        // ignore
      }
      this.videoFrameCallbackId = null;
    }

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
      this.videoEl.remove();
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
