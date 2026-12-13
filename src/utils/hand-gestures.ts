import type {
  HandControlStatus,
  HandGestureKind,
  HandPointingZone,
  HologramPresetId,
  OrbitalNodeId
} from '../types/protocol';
import type { SnapshotKeyEventLike, SnapshotShortcutContext } from './runtime-snapshot';

export const HAND_CAPTURE_WIDTH = 320;
export const HAND_CAPTURE_HEIGHT = 240;
export const HAND_CAPTURE_RESOLUTION = `${HAND_CAPTURE_WIDTH}x${HAND_CAPTURE_HEIGHT}`;
export const HAND_MIN_FPS_CAP = 15;
export const HAND_MAX_FPS_CAP = 20;
export const HAND_DEFAULT_FPS_CAP = 18;

export const HAND_GESTURE_THRESHOLDS = {
  pinchEnterRatio: 0.36,
  pinchExitRatio: 0.50,
  pinchDeadzone: 0.0025,
  pinchMaxStep: 0.18,
  spreadMinSpan: 0.08,
  spreadDeadzone: 0.004,
  spreadMaxStep: 0.14,
  swipeWindowMinMs: 40,
  swipeWindowMaxMs: 280,
  swipeMinDistance: 0.19,
  swipeMinVelocity: 1.15,
  swipeHorizontalDominance: 1.8,
  swipeCooldownMs: 850,
  fistDwellMs: 520,
  fistCooldownMs: 950,
  fistReleaseGraceMs: 90,
  handLostResetMs: 180
} as const;

export const HAND_SKELETON_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [0, 17],
  [17, 18],
  [18, 19],
  [19, 20]
];

export const HAND_FINGERTIP_INDICES = [4, 8, 12, 16, 20] as const;

export const HAND_CURSOR_ACTIVE_BOUNDS = {
  marginX: 0.11,
  marginY: 0.11
} as const;

export const HAND_PINCH_INTERACTION_THRESHOLDS = {
  dragDistancePx: 24,
  tapMaxDurationMs: 450,
  postPinchSwipeSuppressMs: 260,
  clickCooldownMs: 320,
  handToggleGuardMs: 2000,
  handToggleHoverDwellMs: 350,
  mouseTakeoverSuppressMs: 1200
} as const;

export const HAND_HOLOGRAM_CYCLE_PRESETS: readonly HologramPresetId[] = [
  'dna',
  'atom',
  'latveria_crest',
  'mobius',
  'torus_knot'
];

export const HAND_ORBITAL_NODE_ORDER: readonly OrbitalNodeId[] = [
  'COGNITION',
  'AGENT_OPS',
  'ARTIFACT_BAY',
  'MEMORY',
  'TELEMETRY'
];

export interface HandLandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

export interface NormalizedPoint2D {
  x: number;
  y: number;
}

export type NormalizedHandSkeleton = readonly NormalizedPoint2D[];

export interface HandTrackingTelemetry {
  handsDetected: 0 | 1 | 2;
  primaryCursor: NormalizedPoint2D | null;
  secondaryCursor: NormalizedPoint2D | null;
  /** Normalized thumb-index proximity in [0, 1]: 0 = open, 1 = fully pinched. */
  pinchRatio: number;
  /** Compact normalized 21-point 2D skeletons (0..2 hands, clamped 0..1, no z). */
  skeletons: NormalizedHandSkeleton[];
}

export interface HandMetrics {
  palmScale: number;
  palmCenterX: number;
  palmCenterY: number;
  pinchPointX: number;
  pinchPointY: number;
  cursorRawX: number;
  cursorRawY: number;
  pinchRatio: number;
  curledCount: number;
  nonIndexCurledCount: number;
  thumbTucked: boolean;
  isFistEntry: boolean;
  isFistHold: boolean;
}

export interface HandGestureFrame {
  timestampMs: number;
  handCount: number;
  activeGesture: HandGestureKind;
  pinchDeltaX: number;
  pinchDeltaY: number;
  spreadDelta: number;
  swipeEvent: 'LEFT' | 'RIGHT' | null;
  fistDwellProgress: number;
  fistTriggered: boolean;
  pointingZone: HandPointingZone;
  telemetry?: HandTrackingTelemetry;
}

export interface HandGestureFrameWithTelemetry extends HandGestureFrame {
  telemetry: HandTrackingTelemetry;
}

export interface FistRoutingResult {
  action: 'INTERRUPT_TTS' | 'LOCK_VIEW' | 'UNLOCK_VIEW';
  nextViewLocked: boolean;
}

export interface HandMotionTickOutput {
  orbitYawStep: number;
  orbitPitchStep: number;
  holoSpinVelY: number;
  holoSpinVelX: number;
  fieldTiltX: number;
  fieldTiltY: number;
  explodeLevel: number;
  hologramScale: number;
  cameraZoomStep: number;
}

interface SwipeSample {
  x: number;
  y: number;
  t: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function dist2D(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

function applyDeadzoneAndClamp(raw: number, deadzone: number, maxStep: number): number {
  if (!Number.isFinite(raw) || Math.abs(raw) <= deadzone) return 0;
  const adjusted = raw - Math.sign(raw) * deadzone;
  return clamp(adjusted, -maxStep, maxStep);
}

export function clampHandFpsCap(fpsCap: number): number {
  if (!Number.isFinite(fpsCap)) return HAND_DEFAULT_FPS_CAP;
  return clamp(Math.round(fpsCap), HAND_MIN_FPS_CAP, HAND_MAX_FPS_CAP);
}

export function computeFrameCadenceMs(fpsCap: number): number {
  return 1000 / clampHandFpsCap(fpsCap);
}

/**
 * Throttles webcam frame capture & worker dispatch strictly within 15-20 FPS
 * and prevents queue buildup with single in-flight backpressure.
 */
export class FrameCadenceGate {
  private readonly minIntervalMs: number;
  private readonly maxInFlightTimeoutMs: number;
  private lastDispatchMs = -Infinity;
  private inFlight = false;
  private inFlightSinceMs = -Infinity;

  constructor(fpsCap = HAND_DEFAULT_FPS_CAP, maxInFlightTimeoutMs = 1500) {
    this.minIntervalMs = computeFrameCadenceMs(fpsCap);
    this.maxInFlightTimeoutMs = Math.max(250, maxInFlightTimeoutMs);
  }

  public getIntervalMs(): number {
    return this.minIntervalMs;
  }

  public isInFlight(): boolean {
    return this.inFlight;
  }

  public shouldDispatch(nowMs: number): boolean {
    if (!Number.isFinite(nowMs)) return false;
    if (this.inFlight && nowMs - this.inFlightSinceMs < this.maxInFlightTimeoutMs) {
      return false;
    }
    if (this.lastDispatchMs >= 0 && nowMs - this.lastDispatchMs < this.minIntervalMs) {
      return false;
    }
    return true;
  }

  public markDispatched(nowMs: number): void {
    this.lastDispatchMs = nowMs;
    this.inFlight = true;
    this.inFlightSinceMs = nowMs;
  }

  public markCompleted(): void {
    this.inFlight = false;
  }

  public reset(): void {
    this.lastDispatchMs = -Infinity;
    this.inFlight = false;
    this.inFlightSinceMs = -Infinity;
  }
}

export function classifyPointingZone(normX: number, normY: number): HandPointingZone {
  if (!Number.isFinite(normX) || !Number.isFinite(normY)) return 'NONE';
  if (normX < 0.36) return 'LEFT';
  if (normX > 0.64) return 'RIGHT';
  if (normY < 0.34) return 'UPPER';
  if (normY > 0.66) return 'LOWER';
  return 'CENTER';
}

export function resolveHandTrackingStatus(params: {
  enabled: boolean;
  workerReady: boolean;
  handsDetected: number;
  viewLocked: boolean;
  fallbackReason: string | null;
}): HandControlStatus {
  if (params.fallbackReason) return 'FALLBACK';
  if (!params.enabled) return 'OFF';
  if (!params.workerReady) return 'INIT';
  if (params.viewLocked) return 'LOCKED';
  return params.handsDetected > 0 ? 'TRACKING' : 'NO_HAND';
}

/**
 * Remaps camera-normalized coordinates inside the ergonomic active frame to [0, 1] viewport space.
 * Pass `mirrorX: true` for raw un-mirrored frames; keep `false` when capture already mirrored X.
 */
export function mapHandCursorPoint(
  rawX: number,
  rawY: number,
  opts?: { mirrorX?: boolean; marginX?: number; marginY?: number }
): NormalizedPoint2D {
  const safeX = Number.isFinite(rawX) ? rawX : 0.5;
  const safeY = Number.isFinite(rawY) ? rawY : 0.5;
  const orientedX = opts?.mirrorX ? 1 - safeX : safeX;
  const marginX = clamp(
    opts?.marginX !== undefined && Number.isFinite(opts.marginX)
      ? opts.marginX
      : HAND_CURSOR_ACTIVE_BOUNDS.marginX,
    0,
    0.4
  );
  const marginY = clamp(
    opts?.marginY !== undefined && Number.isFinite(opts.marginY)
      ? opts.marginY
      : HAND_CURSOR_ACTIVE_BOUNDS.marginY,
    0,
    0.4
  );
  const spanX = Math.max(0.01, 1 - 2 * marginX);
  const spanY = Math.max(0.01, 1 - 2 * marginY);
  return {
    x: clamp((orientedX - marginX) / spanX, 0, 1),
    y: clamp((safeY - marginY) / spanY, 0, 1)
  };
}

export function computePinchProximity(rawPinchDistRatio: number): number {
  if (!Number.isFinite(rawPinchDistRatio)) return 0;
  const openRatio = 1.05;
  const closedRatio = 0.24;
  return clamp((openRatio - rawPinchDistRatio) / (openRatio - closedRatio), 0, 1);
}

export function normalizeHandSkeleton(
  landmarks: readonly HandLandmarkPoint[],
  opts?: { mirrorX?: boolean }
): NormalizedPoint2D[] | null {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return null;
  const out: NormalizedPoint2D[] = new Array(21);
  for (let i = 0; i < 21; i++) {
    const pt = landmarks[i];
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
      return null;
    }
    const rawX = opts?.mirrorX ? 1 - pt.x : pt.x;
    out[i] = {
      x: Number(clamp(rawX, 0, 1).toFixed(4)),
      y: Number(clamp(pt.y, 0, 1).toFixed(4))
    };
  }
  return out;
}

export function canTriggerHandToggleClick(params: {
  nowMs: number;
  handEnabledAtMs: number;
  hoverEnteredMs: number;
}): boolean {
  return (
    params.nowMs - params.handEnabledAtMs >= HAND_PINCH_INTERACTION_THRESHOLDS.handToggleGuardMs &&
    params.nowMs - params.hoverEnteredMs >= HAND_PINCH_INTERACTION_THRESHOLDS.handToggleHoverDwellMs
  );
}

export function computeHandMetrics(landmarks: readonly HandLandmarkPoint[]): HandMetrics | null {
  if (!Array.isArray(landmarks) || landmarks.length < 21) return null;
  for (let i = 0; i < 21; i++) {
    const pt = landmarks[i];
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) {
      return null;
    }
  }

  const wrist = landmarks[0];
  const thumbTip = landmarks[4];
  const indexMcp = landmarks[5];
  const middleMcp = landmarks[9];
  const middlePip = landmarks[10];
  const pinkyMcp = landmarks[17];

  const palmScale = Math.max(
    0.06,
    dist2D(wrist.x, wrist.y, middleMcp.x, middleMcp.y),
    dist2D(indexMcp.x, indexMcp.y, pinkyMcp.x, pinkyMcp.y) * 1.15
  );

  const palmCenterX = (wrist.x + indexMcp.x + middleMcp.x + pinkyMcp.x) * 0.25;
  const palmCenterY = (wrist.y + indexMcp.y + middleMcp.y + pinkyMcp.y) * 0.25;

  const indexTip = landmarks[8];
  const pinchPointX = (thumbTip.x + indexTip.x) * 0.5;
  const pinchPointY = (thumbTip.y + indexTip.y) * 0.5;
  // Weight index tip with thumb tip and index knuckle to avoid downward "pinch dip" on quick taps.
  const cursorRawX = indexTip.x * 0.55 + thumbTip.x * 0.25 + indexMcp.x * 0.2;
  const cursorRawY = indexTip.y * 0.55 + thumbTip.y * 0.25 + indexMcp.y * 0.2;
  const pinchRatio = dist2D(thumbTip.x, thumbTip.y, indexTip.x, indexTip.y) / palmScale;

  const fingerTriplets: ReadonlyArray<readonly [number, number, number]> = [
    [8, 6, 5],
    [12, 10, 9],
    [16, 14, 13],
    [20, 18, 17]
  ];

  let curledCount = 0;
  let nonIndexCurledCount = 0;

  for (let i = 0; i < fingerTriplets.length; i++) {
    const [tipIdx, pipIdx, mcpIdx] = fingerTriplets[i];
    const tip = landmarks[tipIdx];
    const pip = landmarks[pipIdx];
    const mcp = landmarks[mcpIdx];

    const tipToWrist = dist2D(tip.x, tip.y, wrist.x, wrist.y);
    const pipToWrist = dist2D(pip.x, pip.y, wrist.x, wrist.y);
    const tipToMcpNorm = dist2D(tip.x, tip.y, mcp.x, mcp.y) / palmScale;

    const curled = tipToWrist < pipToWrist * 1.06 || tipToMcpNorm < 0.56;
    if (curled) {
      curledCount++;
      if (i > 0) nonIndexCurledCount++;
    }
  }

  const thumbToIndexMcp = dist2D(thumbTip.x, thumbTip.y, indexMcp.x, indexMcp.y) / palmScale;
  const thumbToMiddlePip = dist2D(thumbTip.x, thumbTip.y, middlePip.x, middlePip.y) / palmScale;
  const thumbTucked = thumbToIndexMcp < 0.72 || thumbToMiddlePip < 0.78;

  const isFistEntry = curledCount === 4 && thumbTucked;
  const isFistHold = curledCount >= 3 && thumbTucked;

  return {
    palmScale,
    palmCenterX,
    palmCenterY,
    pinchPointX,
    pinchPointY,
    cursorRawX,
    cursorRawY,
    pinchRatio,
    curledCount,
    nonIndexCurledCount,
    thumbTucked,
    isFistEntry,
    isFistHold
  };
}

/**
 * Pure deterministic state machine converting raw MediaPipe hand landmarks into the
 * 4 anti-fatigue Core/Hologram gestures (`PINCH`, `SPREAD`, `SWIPE`, `FIST`).
 */
export class HandGestureEngine {
  private pinchActive = false;
  private prevPinchAnchor: { x: number; y: number } | null = null;

  private spreadActive = false;
  private prevSpreadSpan: number | null = null;

  private swipeHistory: SwipeSample[] = [];
  private swipeCooldownUntilMs = -Infinity;

  private fistHolding = false;
  private fistDwellMs = 0;
  private fistLatched = false;
  private fistCooldownUntilMs = -Infinity;

  private lastFrameMs = -Infinity;
  private handLostSinceMs: number | null = null;
  private smoothedPrimaryCursor: NormalizedPoint2D | null = null;
  private smoothedSecondaryCursor: NormalizedPoint2D | null = null;

  public reset(): void {
    this.pinchActive = false;
    this.prevPinchAnchor = null;
    this.spreadActive = false;
    this.prevSpreadSpan = null;
    this.swipeHistory = [];
    this.swipeCooldownUntilMs = -Infinity;
    this.fistHolding = false;
    this.fistDwellMs = 0;
    this.fistLatched = false;
    this.fistCooldownUntilMs = -Infinity;
    this.lastFrameMs = -Infinity;
    this.handLostSinceMs = null;
    this.smoothedPrimaryCursor = null;
    this.smoothedSecondaryCursor = null;
  }

  private clearPinch(safeNow?: number): void {
    if (this.pinchActive && safeNow !== undefined) {
      this.swipeCooldownUntilMs = Math.max(
        this.swipeCooldownUntilMs,
        safeNow + HAND_PINCH_INTERACTION_THRESHOLDS.postPinchSwipeSuppressMs
      );
    }
    this.pinchActive = false;
    this.prevPinchAnchor = null;
  }

  private smoothCursor(
    prev: NormalizedPoint2D | null,
    target: NormalizedPoint2D
  ): NormalizedPoint2D {
    if (!prev) {
      return { x: target.x, y: target.y };
    }
    const delta = dist2D(prev.x, prev.y, target.x, target.y);
    const t = clamp((delta - 0.004) / 0.06, 0, 1);
    const alpha = 0.36 + t * (0.86 - 0.36);
    return {
      x: clamp(prev.x + (target.x - prev.x) * alpha, 0, 1),
      y: clamp(prev.y + (target.y - prev.y) * alpha, 0, 1)
    };
  }

  private clearSpread(): void {
    this.spreadActive = false;
    this.prevSpreadSpan = null;
  }

  private clearFistDwell(resetLatch = true): void {
    this.fistHolding = false;
    this.fistDwellMs = 0;
    if (resetLatch) {
      this.fistLatched = false;
    }
  }

  public processFrame(
    hands: readonly (readonly HandLandmarkPoint[])[],
    nowMs: number
  ): HandGestureFrameWithTelemetry {
    const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
    const rawDtMs = this.lastFrameMs >= 0 ? Math.max(0, safeNow - this.lastFrameMs) : 0;
    const clampedDtMs = Math.min(120, rawDtMs);
    this.lastFrameMs = safeNow;

    const validHands: Array<{ metrics: HandMetrics; skeleton: NormalizedPoint2D[] }> = [];
    if (Array.isArray(hands)) {
      for (let i = 0; i < hands.length && validHands.length < 2; i++) {
        const metrics = computeHandMetrics(hands[i]);
        const skeleton = normalizeHandSkeleton(hands[i], { mirrorX: false });
        if (metrics && skeleton) {
          validHands.push({ metrics, skeleton });
        }
      }
    }

    if (validHands.length === 0) {
      this.clearPinch(safeNow);
      this.clearSpread();
      this.swipeHistory = [];
      this.smoothedPrimaryCursor = null;
      this.smoothedSecondaryCursor = null;
      if (this.handLostSinceMs === null) {
        this.handLostSinceMs = safeNow;
      }
      if (safeNow - this.handLostSinceMs >= HAND_GESTURE_THRESHOLDS.fistReleaseGraceMs) {
        this.clearFistDwell(true);
      }
      return {
        timestampMs: safeNow,
        handCount: 0,
        activeGesture: 'NONE',
        pinchDeltaX: 0,
        pinchDeltaY: 0,
        spreadDelta: 0,
        swipeEvent: null,
        fistDwellProgress: 0,
        fistTriggered: false,
        pointingZone: 'NONE',
        telemetry: {
          handsDetected: 0,
          primaryCursor: null,
          secondaryCursor: null,
          pinchRatio: 0,
          skeletons: []
        }
      };
    }

    if (
      this.handLostSinceMs !== null &&
      safeNow - this.handLostSinceMs >= HAND_GESTURE_THRESHOLDS.handLostResetMs
    ) {
      this.clearPinch();
      this.clearSpread();
      this.swipeHistory = [];
    }
    this.handLostSinceMs = null;

    const primary = validHands[0].metrics;
    const primaryTarget = mapHandCursorPoint(primary.cursorRawX, primary.cursorRawY, {
      mirrorX: false
    });
    this.smoothedPrimaryCursor = this.smoothCursor(this.smoothedPrimaryCursor, primaryTarget);

    if (validHands.length >= 2) {
      const secondary = validHands[1].metrics;
      const secondaryTarget = mapHandCursorPoint(secondary.cursorRawX, secondary.cursorRawY, {
        mirrorX: false
      });
      this.smoothedSecondaryCursor = this.smoothCursor(
        this.smoothedSecondaryCursor,
        secondaryTarget
      );
    } else {
      this.smoothedSecondaryCursor = null;
    }

    const telemetry: HandTrackingTelemetry = {
      handsDetected: validHands.length >= 2 ? 2 : 1,
      primaryCursor: { ...this.smoothedPrimaryCursor },
      secondaryCursor: this.smoothedSecondaryCursor ? { ...this.smoothedSecondaryCursor } : null,
      pinchRatio: computePinchProximity(primary.pinchRatio),
      skeletons: validHands.map((item) => item.skeleton)
    };

    const pointingZone = classifyPointingZone(primary.palmCenterX, primary.palmCenterY);

    // 1. Two-Hand SPREAD (opposed widening / narrowing for bounded zoom & explode view)
    if (validHands.length >= 2) {
      const secondary = validHands[1].metrics;
      const span = dist2D(
        primary.palmCenterX,
        primary.palmCenterY,
        secondary.palmCenterX,
        secondary.palmCenterY
      );
      if (span >= HAND_GESTURE_THRESHOLDS.spreadMinSpan) {
        this.clearPinch(safeNow);
        this.clearFistDwell(true);
        this.swipeHistory = [];

        let spreadDelta = 0;
        if (!this.spreadActive || this.prevSpreadSpan === null) {
          this.spreadActive = true;
          this.prevSpreadSpan = span;
        } else {
          spreadDelta = applyDeadzoneAndClamp(
            span - this.prevSpreadSpan,
            HAND_GESTURE_THRESHOLDS.spreadDeadzone,
            HAND_GESTURE_THRESHOLDS.spreadMaxStep
          );
          this.prevSpreadSpan = span;
        }

        return {
          timestampMs: safeNow,
          handCount: 2,
          activeGesture: 'SPREAD',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta,
          swipeEvent: null,
          fistDwellProgress: 0,
          fistTriggered: false,
          pointingZone,
          telemetry
        };
      }
    }

    this.clearSpread();

    // 2. Single-Hand FIST with Anti-Fatigue Dwell & Post-Trigger Cooldown
    const fistMatched = this.fistHolding ? primary.isFistHold : primary.isFistEntry;
    if (fistMatched) {
      this.clearPinch(safeNow);
      this.swipeHistory = [];

      if (!this.fistHolding) {
        this.fistHolding = true;
        this.fistDwellMs = 0;
      } else if (!this.fistLatched && safeNow >= this.fistCooldownUntilMs) {
        this.fistDwellMs += clampedDtMs;
      }

      let fistTriggered = false;
      let dwellProgress = this.fistLatched
        ? 1
        : clamp(this.fistDwellMs / HAND_GESTURE_THRESHOLDS.fistDwellMs, 0, 1);

      if (
        !this.fistLatched &&
        safeNow >= this.fistCooldownUntilMs &&
        this.fistDwellMs >= HAND_GESTURE_THRESHOLDS.fistDwellMs
      ) {
        fistTriggered = true;
        this.fistLatched = true;
        this.fistDwellMs = 0;
        this.fistCooldownUntilMs = safeNow + HAND_GESTURE_THRESHOLDS.fistCooldownMs;
        dwellProgress = 1;
      }

      return {
        timestampMs: safeNow,
        handCount: 1,
        activeGesture: 'FIST',
        pinchDeltaX: 0,
        pinchDeltaY: 0,
        spreadDelta: 0,
        swipeEvent: null,
        fistDwellProgress: Number(dwellProgress.toFixed(3)),
        fistTriggered,
        pointingZone,
        telemetry
      };
    }

    this.clearFistDwell(true);

    // 3. Single-Hand PINCH with Hysteresis
    const canEnterPinch =
      primary.pinchRatio <= HAND_GESTURE_THRESHOLDS.pinchEnterRatio &&
      primary.nonIndexCurledCount <= 2;
    const canHoldPinch = primary.pinchRatio < HAND_GESTURE_THRESHOLDS.pinchExitRatio;

    if (this.pinchActive ? canHoldPinch : canEnterPinch) {
      this.swipeHistory = [];
      let pinchDeltaX = 0;
      let pinchDeltaY = 0;

      if (!this.pinchActive || !this.prevPinchAnchor) {
        this.pinchActive = true;
        this.prevPinchAnchor = { x: primary.pinchPointX, y: primary.pinchPointY };
      } else {
        pinchDeltaX = applyDeadzoneAndClamp(
          primary.pinchPointX - this.prevPinchAnchor.x,
          HAND_GESTURE_THRESHOLDS.pinchDeadzone,
          HAND_GESTURE_THRESHOLDS.pinchMaxStep
        );
        pinchDeltaY = applyDeadzoneAndClamp(
          primary.pinchPointY - this.prevPinchAnchor.y,
          HAND_GESTURE_THRESHOLDS.pinchDeadzone,
          HAND_GESTURE_THRESHOLDS.pinchMaxStep
        );
        this.prevPinchAnchor = { x: primary.pinchPointX, y: primary.pinchPointY };
      }

      return {
        timestampMs: safeNow,
        handCount: 1,
        activeGesture: 'PINCH',
        pinchDeltaX,
        pinchDeltaY,
        spreadDelta: 0,
        swipeEvent: null,
        fistDwellProgress: 0,
        fistTriggered: false,
        pointingZone,
        telemetry
      };
    }

    this.clearPinch(safeNow);

    // 4. Single-Hand SWIPE (decisive horizontal velocity burst + cooldown)
    if (safeNow < this.swipeCooldownUntilMs) {
      this.swipeHistory = [];
      return {
        timestampMs: safeNow,
        handCount: 1,
        activeGesture: 'NONE',
        pinchDeltaX: 0,
        pinchDeltaY: 0,
        spreadDelta: 0,
        swipeEvent: null,
        fistDwellProgress: 0,
        fistTriggered: false,
        pointingZone,
        telemetry
      };
    }

    this.swipeHistory.push({ x: primary.palmCenterX, y: primary.palmCenterY, t: safeNow });
    const minWindowStart = safeNow - HAND_GESTURE_THRESHOLDS.swipeWindowMaxMs;
    while (this.swipeHistory.length > 0 && this.swipeHistory[0].t < minWindowStart) {
      this.swipeHistory.shift();
    }

    let swipeEvent: 'LEFT' | 'RIGHT' | null = null;
    if (this.swipeHistory.length >= 2) {
      const latest = this.swipeHistory[this.swipeHistory.length - 1];
      for (let i = 0; i < this.swipeHistory.length - 1; i++) {
        const anchor = this.swipeHistory[i];
        const dtMs = latest.t - anchor.t;
        if (dtMs < HAND_GESTURE_THRESHOLDS.swipeWindowMinMs) break;
        const dx = latest.x - anchor.x;
        const dy = latest.y - anchor.y;
        const absDx = Math.abs(dx);
        const absDy = Math.abs(dy);
        const velocity = absDx / (dtMs / 1000);
        if (
          absDx >= HAND_GESTURE_THRESHOLDS.swipeMinDistance &&
          velocity >= HAND_GESTURE_THRESHOLDS.swipeMinVelocity &&
          absDx >= absDy * HAND_GESTURE_THRESHOLDS.swipeHorizontalDominance
        ) {
          swipeEvent = dx > 0 ? 'RIGHT' : 'LEFT';
          break;
        }
      }
    }

    if (swipeEvent !== null) {
      this.swipeHistory = [];
      this.swipeCooldownUntilMs = safeNow + HAND_GESTURE_THRESHOLDS.swipeCooldownMs;
      return {
        timestampMs: safeNow,
        handCount: 1,
        activeGesture: swipeEvent === 'RIGHT' ? 'SWIPE_RIGHT' : 'SWIPE_LEFT',
        pinchDeltaX: 0,
        pinchDeltaY: 0,
        spreadDelta: 0,
        swipeEvent,
        fistDwellProgress: 0,
        fistTriggered: false,
        pointingZone,
        telemetry
      };
    }

    return {
      timestampMs: safeNow,
      handCount: 1,
      activeGesture: 'NONE',
      pinchDeltaX: 0,
      pinchDeltaY: 0,
      spreadDelta: 0,
      swipeEvent: null,
      fistDwellProgress: 0,
      fistTriggered: false,
      pointingZone,
      telemetry
    };
  }
}

export type PinchInteractionPhase = 'IDLE' | 'PINCH_PENDING' | 'PINCH_DRAG';

export interface PinchInteractionInput {
  nowMs: number;
  activeGesture: HandGestureKind;
  handsDetected: number;
  cursorX: number;
  cursorY: number;
  hoveredTargetKey: string | null;
  canStartDrag: boolean;
  mouseActive: boolean;
  viewLocked: boolean;
}

export interface PinchInteractionOutput {
  phase: PinchInteractionPhase;
  clickTriggered: boolean;
  clickTargetKey: string | null;
  isDragging: boolean;
  dragDeltaX: number;
  dragDeltaY: number;
  allowOrbitFeed: boolean;
  suppressSwipe: boolean;
  holdDurationMs: number;
  travelPx: number;
}

/**
 * Arbitrates quick pinch-taps (< 24px and < 450ms) against pinch-drags (>= 24px)
 * and prevents accidental swipe misfires on pinch release.
 */
export class PinchInteractionClassifier {
  private phase: PinchInteractionPhase = 'IDLE';
  private pinchDownMs = -Infinity;
  private startX = 0;
  private startY = 0;
  private lastX = 0;
  private lastY = 0;
  private maxTravelPx = 0;
  private targetKeyAtDown: string | null = null;
  private canDragSession = false;
  private lastPinchReleaseMs = -Infinity;
  private lastClickMs = -Infinity;

  public reset(): void {
    this.phase = 'IDLE';
    this.pinchDownMs = -Infinity;
    this.startX = 0;
    this.startY = 0;
    this.lastX = 0;
    this.lastY = 0;
    this.maxTravelPx = 0;
    this.targetKeyAtDown = null;
    this.canDragSession = false;
    this.lastPinchReleaseMs = -Infinity;
    this.lastClickMs = -Infinity;
  }

  public cancel(nowMs?: number): void {
    if (this.phase !== 'IDLE' && nowMs !== undefined && Number.isFinite(nowMs)) {
      this.lastPinchReleaseMs = nowMs;
    }
    this.phase = 'IDLE';
    this.pinchDownMs = -Infinity;
    this.maxTravelPx = 0;
    this.targetKeyAtDown = null;
    this.canDragSession = false;
  }

  private isSwipeSuppressed(nowMs: number): boolean {
    return (
      this.phase !== 'IDLE' ||
      (this.lastPinchReleaseMs >= 0 &&
        nowMs - this.lastPinchReleaseMs < HAND_PINCH_INTERACTION_THRESHOLDS.postPinchSwipeSuppressMs)
    );
  }

  public update(input: PinchInteractionInput): PinchInteractionOutput {
    const safeNow = Number.isFinite(input.nowMs) ? input.nowMs : 0;
    const safeX = Number.isFinite(input.cursorX) ? input.cursorX : 0;
    const safeY = Number.isFinite(input.cursorY) ? input.cursorY : 0;

    if (
      input.mouseActive ||
      input.handsDetected === 0 ||
      input.activeGesture === 'SPREAD' ||
      input.activeGesture === 'FIST'
    ) {
      this.cancel(safeNow);
      return {
        phase: 'IDLE',
        clickTriggered: false,
        clickTargetKey: null,
        isDragging: false,
        dragDeltaX: 0,
        dragDeltaY: 0,
        allowOrbitFeed: false,
        suppressSwipe: this.isSwipeSuppressed(safeNow),
        holdDurationMs: 0,
        travelPx: 0
      };
    }

    if (input.activeGesture === 'PINCH') {
      if (this.phase === 'IDLE') {
        this.phase = 'PINCH_PENDING';
        this.pinchDownMs = safeNow;
        this.startX = safeX;
        this.startY = safeY;
        this.lastX = safeX;
        this.lastY = safeY;
        this.maxTravelPx = 0;
        this.targetKeyAtDown = input.hoveredTargetKey;
        this.canDragSession = input.canStartDrag && input.hoveredTargetKey === null;

        return {
          phase: 'PINCH_PENDING',
          clickTriggered: false,
          clickTargetKey: null,
          isDragging: false,
          dragDeltaX: 0,
          dragDeltaY: 0,
          allowOrbitFeed: false,
          suppressSwipe: true,
          holdDurationMs: 0,
          travelPx: 0
        };
      }

      const distFromStart = Math.hypot(safeX - this.startX, safeY - this.startY);
      this.maxTravelPx = Math.max(this.maxTravelPx, distFromStart);
      const holdDurationMs = Math.max(0, safeNow - this.pinchDownMs);
      const dx = safeX - this.lastX;
      const dy = safeY - this.lastY;
      this.lastX = safeX;
      this.lastY = safeY;

      if (
        this.phase === 'PINCH_PENDING' &&
        this.maxTravelPx >= HAND_PINCH_INTERACTION_THRESHOLDS.dragDistancePx
      ) {
        this.phase = 'PINCH_DRAG';
      }

      const isDragging = this.phase === 'PINCH_DRAG';
      return {
        phase: this.phase,
        clickTriggered: false,
        clickTargetKey: null,
        isDragging,
        dragDeltaX: isDragging ? dx : 0,
        dragDeltaY: isDragging ? dy : 0,
        allowOrbitFeed: isDragging && this.canDragSession && !input.viewLocked,
        suppressSwipe: true,
        holdDurationMs,
        travelPx: this.maxTravelPx
      };
    }

    if (this.phase !== 'IDLE') {
      const prevPhase = this.phase;
      const finalTravel = Math.max(
        this.maxTravelPx,
        Math.hypot(safeX - this.startX, safeY - this.startY)
      );
      const holdDurationMs = Math.max(0, safeNow - this.pinchDownMs);
      this.lastPinchReleaseMs = safeNow;

      let clickTriggered = false;
      let clickTargetKey: string | null = null;
      if (
        prevPhase === 'PINCH_PENDING' &&
        input.activeGesture === 'NONE' &&
        finalTravel < HAND_PINCH_INTERACTION_THRESHOLDS.dragDistancePx &&
        holdDurationMs < HAND_PINCH_INTERACTION_THRESHOLDS.tapMaxDurationMs &&
        (this.lastClickMs < 0 ||
          safeNow - this.lastClickMs >= HAND_PINCH_INTERACTION_THRESHOLDS.clickCooldownMs)
      ) {
        const resolved = this.targetKeyAtDown ?? input.hoveredTargetKey;
        if (resolved !== null) {
          clickTriggered = true;
          clickTargetKey = resolved;
          this.lastClickMs = safeNow;
        }
      }

      this.phase = 'IDLE';
      this.pinchDownMs = -Infinity;
      this.maxTravelPx = 0;
      this.targetKeyAtDown = null;
      this.canDragSession = false;

      return {
        phase: 'IDLE',
        clickTriggered,
        clickTargetKey,
        isDragging: false,
        dragDeltaX: 0,
        dragDeltaY: 0,
        allowOrbitFeed: false,
        suppressSwipe: true,
        holdDurationMs,
        travelPx: finalTravel
      };
    }

    return {
      phase: 'IDLE',
      clickTriggered: false,
      clickTargetKey: null,
      isDragging: false,
      dragDeltaX: 0,
      dragDeltaY: 0,
      allowOrbitFeed: false,
      suppressSwipe: this.isSwipeSuppressed(safeNow),
      holdDurationMs: 0,
      travelPx: 0
    };
  }
}

export function resolveFistAction(params: {
  ttsSpeaking: boolean;
  viewLocked: boolean;
}): FistRoutingResult {
  if (params.ttsSpeaking) {
    return {
      action: 'INTERRUPT_TTS',
      nextViewLocked: params.viewLocked
    };
  }
  return {
    action: params.viewLocked ? 'UNLOCK_VIEW' : 'LOCK_VIEW',
    nextViewLocked: !params.viewLocked
  };
}

/**
 * 60fps exponential smoother bridging 15-20 FPS hand landmark updates into silky
 * Three.js rotation, zoom, and hologram dispersion without fighting passive mouse orbit.
 */
export class HandMotionSmoother {
  private targetYawVel = 0;
  private targetPitchVel = 0;
  private yawVel = 0;
  private pitchVel = 0;

  private targetTiltX = 0;
  private targetTiltY = 0;
  private tiltX = 0;
  private tiltY = 0;

  private targetExplode = 0;
  private explodeLevel = 0;

  private targetHologramScale = 1.0;
  private hologramScale = 1.0;

  private pendingCameraZoomDelta = 0;

  public resetHologramDispersion(): void {
    this.targetExplode = 0;
    this.targetHologramScale = 1.0;
  }

  public resetAll(): void {
    this.targetYawVel = 0;
    this.targetPitchVel = 0;
    this.yawVel = 0;
    this.pitchVel = 0;
    this.targetTiltX = 0;
    this.targetTiltY = 0;
    this.tiltX = 0;
    this.tiltY = 0;
    this.targetExplode = 0;
    this.explodeLevel = 0;
    this.targetHologramScale = 1.0;
    this.hologramScale = 1.0;
    this.pendingCameraZoomDelta = 0;
  }

  public applyGestureFrame(
    frame: HandGestureFrame,
    opts: { viewLocked: boolean; hologramActive: boolean; mouseActive: boolean }
  ): void {
    if (opts.mouseActive || opts.viewLocked) {
      this.targetYawVel = 0;
      this.targetPitchVel = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      this.pendingCameraZoomDelta = 0;
      return;
    }

    if (frame.activeGesture === 'PINCH') {
      this.targetYawVel = clamp(frame.pinchDeltaX * 28.0, -4.2, 4.2);
      this.targetPitchVel = clamp(frame.pinchDeltaY * 22.0, -3.0, 3.0);
      this.targetTiltY = clamp(frame.pinchDeltaX * 4.5, -0.35, 0.35);
      this.targetTiltX = clamp(frame.pinchDeltaY * 3.8, -0.30, 0.30);
      return;
    }

    if (frame.activeGesture === 'SPREAD') {
      this.targetYawVel = 0;
      this.targetPitchVel = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      if (opts.hologramActive) {
        this.targetExplode = clamp(this.targetExplode + frame.spreadDelta * 2.4, 0, 0.85);
        this.targetHologramScale = clamp(
          this.targetHologramScale + frame.spreadDelta * 1.45,
          0.68,
          1.36
        );
        this.pendingCameraZoomDelta = clamp(
          this.pendingCameraZoomDelta - frame.spreadDelta * 1.4,
          -0.65,
          0.65
        );
      } else {
        this.pendingCameraZoomDelta = clamp(
          this.pendingCameraZoomDelta - frame.spreadDelta * 5.2,
          -1.6,
          1.6
        );
      }
      return;
    }

    this.targetYawVel = 0;
    this.targetPitchVel = 0;
    this.targetTiltX = 0;
    this.targetTiltY = 0;
  }

  public tick(
    dt: number,
    opts: { viewLocked: boolean; mouseActive: boolean }
  ): HandMotionTickOutput {
    const clampedDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);

    if (opts.mouseActive || opts.viewLocked) {
      this.targetYawVel = 0;
      this.targetPitchVel = 0;
      this.yawVel = 0;
      this.pitchVel = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      this.tiltX = 0;
      this.tiltY = 0;
      this.pendingCameraZoomDelta = 0;

      return {
        orbitYawStep: 0,
        orbitPitchStep: 0,
        holoSpinVelY: 0,
        holoSpinVelX: 0,
        fieldTiltX: 0,
        fieldTiltY: 0,
        explodeLevel: this.explodeLevel,
        hologramScale: this.hologramScale,
        cameraZoomStep: 0
      };
    }

    if (Math.abs(this.targetYawVel) > 0.0005 || Math.abs(this.targetPitchVel) > 0.0005) {
      const blend = 1 - Math.exp(-13 * clampedDt);
      this.yawVel += (this.targetYawVel - this.yawVel) * blend;
      this.pitchVel += (this.targetPitchVel - this.pitchVel) * blend;

      const targetDecay = Math.exp(-5.0 * clampedDt);
      this.targetYawVel *= targetDecay;
      this.targetPitchVel *= targetDecay;
    } else {
      const coast = Math.exp(-4.8 * clampedDt);
      this.yawVel *= coast;
      this.pitchVel *= coast;
      if (Math.abs(this.yawVel) < 0.0005) this.yawVel = 0;
      if (Math.abs(this.pitchVel) < 0.0005) this.pitchVel = 0;
    }

    const tiltRate = 1 - Math.exp(-11 * clampedDt);
    this.tiltX += (this.targetTiltX - this.tiltX) * tiltRate;
    this.tiltY += (this.targetTiltY - this.tiltY) * tiltRate;
    const tiltDecay = Math.exp(-6 * clampedDt);
    this.targetTiltX *= tiltDecay;
    this.targetTiltY *= tiltDecay;

    const dispRate = 1 - Math.exp(-9.5 * clampedDt);
    this.explodeLevel += (this.targetExplode - this.explodeLevel) * dispRate;
    this.hologramScale += (this.targetHologramScale - this.hologramScale) * dispRate;

    const zoomDrain = 1 - Math.exp(-12 * clampedDt);
    const cameraZoomStep = this.pendingCameraZoomDelta * zoomDrain;
    this.pendingCameraZoomDelta -= cameraZoomStep;
    if (Math.abs(this.pendingCameraZoomDelta) < 0.0002) {
      this.pendingCameraZoomDelta = 0;
    }

    return {
      orbitYawStep: this.yawVel * clampedDt,
      orbitPitchStep: this.pitchVel * clampedDt,
      holoSpinVelY: this.yawVel,
      holoSpinVelX: this.pitchVel,
      fieldTiltX: this.tiltX,
      fieldTiltY: this.tiltY,
      explodeLevel: clamp(this.explodeLevel, 0, 0.85),
      hologramScale: clamp(this.hologramScale, 0.68, 1.36),
      cameraZoomStep
    };
  }
}

export function cycleOrbitalNode(
  current: OrbitalNodeId | null,
  dir: 'LEFT' | 'RIGHT'
): OrbitalNodeId {
  const len = HAND_ORBITAL_NODE_ORDER.length;
  if (!current) {
    return dir === 'RIGHT' ? HAND_ORBITAL_NODE_ORDER[0] : HAND_ORBITAL_NODE_ORDER[len - 1];
  }
  const idx = HAND_ORBITAL_NODE_ORDER.indexOf(current);
  if (idx < 0) return HAND_ORBITAL_NODE_ORDER[0];
  const step = dir === 'RIGHT' ? 1 : -1;
  return HAND_ORBITAL_NODE_ORDER[(idx + step + len) % len];
}

export function cycleHologramPreset(
  currentLabelOrPreset: string | null | undefined,
  dir: 'LEFT' | 'RIGHT'
): HologramPresetId {
  const len = HAND_HOLOGRAM_CYCLE_PRESETS.length;
  const key = (currentLabelOrPreset || '').toLowerCase();
  let idx = -1;
  if (key.includes('dna') || key.includes('helix')) idx = 0;
  else if (key.includes('atom') || key.includes('quantum')) idx = 1;
  else if (key.includes('latveria') || key.includes('crest') || key.includes('shield')) idx = 2;
  else if (key.includes('mobius')) idx = 3;
  else if (key.includes('torus') || key.includes('knot') || key.includes('trefoil')) idx = 4;

  if (idx < 0) {
    return dir === 'RIGHT'
      ? HAND_HOLOGRAM_CYCLE_PRESETS[0]
      : HAND_HOLOGRAM_CYCLE_PRESETS[len - 1];
  }
  const step = dir === 'RIGHT' ? 1 : -1;
  return HAND_HOLOGRAM_CYCLE_PRESETS[(idx + step + len) % len];
}

export function shouldTriggerHandShortcut(
  ev: SnapshotKeyEventLike,
  context?: SnapshotShortcutContext
): boolean {
  if (!ev.altKey || !ev.shiftKey || ev.ctrlKey || ev.metaKey) return false;
  if (ev.repeat || ev.isComposing) return false;

  const isKeyH =
    ev.code === 'KeyH' || (typeof ev.key === 'string' && ev.key.toLowerCase() === 'h');
  if (!isKeyH) return false;

  if (context?.vaultModalOpen) return false;
  if (context?.isContentEditable) return false;
  if (context?.activeInputType?.toLowerCase() === 'password') return false;

  const tag = context?.activeTagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'SELECT') return false;
  if (tag === 'TEXTAREA' && (context?.activeInputValueLength ?? 0) > 0) return false;

  return true;
}
