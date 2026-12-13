import type {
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

export interface HandMetrics {
  palmScale: number;
  palmCenterX: number;
  palmCenterY: number;
  pinchPointX: number;
  pinchPointY: number;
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
  }

  private clearPinch(): void {
    this.pinchActive = false;
    this.prevPinchAnchor = null;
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
  ): HandGestureFrame {
    const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
    const rawDtMs = this.lastFrameMs >= 0 ? Math.max(0, safeNow - this.lastFrameMs) : 0;
    const clampedDtMs = Math.min(120, rawDtMs);
    this.lastFrameMs = safeNow;

    const validMetrics: HandMetrics[] = [];
    if (Array.isArray(hands)) {
      for (let i = 0; i < hands.length && validMetrics.length < 2; i++) {
        const m = computeHandMetrics(hands[i]);
        if (m) validMetrics.push(m);
      }
    }

    if (validMetrics.length === 0) {
      this.clearPinch();
      this.clearSpread();
      this.swipeHistory = [];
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
        pointingZone: 'NONE'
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

    const primary = validMetrics[0];
    const pointingZone = classifyPointingZone(primary.palmCenterX, primary.palmCenterY);

    // 1. Two-Hand SPREAD (opposed widening / narrowing for bounded zoom & explode view)
    if (validMetrics.length >= 2) {
      const secondary = validMetrics[1];
      const span = dist2D(
        primary.palmCenterX,
        primary.palmCenterY,
        secondary.palmCenterX,
        secondary.palmCenterY
      );
      if (span >= HAND_GESTURE_THRESHOLDS.spreadMinSpan) {
        this.clearPinch();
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
          pointingZone
        };
      }
    }

    this.clearSpread();

    // 2. Single-Hand FIST with Anti-Fatigue Dwell & Post-Trigger Cooldown
    const fistMatched = this.fistHolding ? primary.isFistHold : primary.isFistEntry;
    if (fistMatched) {
      this.clearPinch();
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
        pointingZone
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
        pointingZone
      };
    }

    this.clearPinch();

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
        pointingZone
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
        pointingZone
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
      pointingZone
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
