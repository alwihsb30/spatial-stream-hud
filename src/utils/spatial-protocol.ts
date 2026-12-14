import type { HandGestureKind } from '../types/protocol';
import {
  classifyPointingZone,
  computeSymmetricLogZoomDelta,
  HAND_GESTURE_THRESHOLDS,
  type HandGestureFrame,
  type HandTrackingTelemetry,
  type NormalizedPoint2D,
  wrapAngleDeltaPi
} from './hand-gestures';

export const DEFAULT_SPATIAL_WS_URL = 'ws://127.0.0.1:8765/v1/stream';
export const SPATIAL_PROTOCOL_VERSION = 1;
export const SPATIAL_RECONNECT_BASE_MS = 500;
export const SPATIAL_RECONNECT_MAX_MS = 8000;
export const SPATIAL_PING_INTERVAL_MS = 4000;

export type SpatialHandId = 'L' | 'R';
export type SpatialHandPose = 'OPEN' | 'PINCH' | 'FIST' | 'POINT';

export interface SpatialHandState {
  id: SpatialHandId;
  conf: number;
  palm: readonly [number, number, number];
  quat: readonly [number, number, number, number];
  scale: number;
  pinch: number;
  grab: number;
  pose: SpatialHandPose;
}

export interface SpatialHelloMessage {
  v: 1;
  ch: 'sys';
  type: 'hello';
  daemon: string;
  capabilities: string[];
  targetHz: number;
  coordSpace: string;
}

export interface SpatialHandFrameMessage {
  v: 1;
  ch: 'hands';
  type: 'frame';
  seq: number;
  ts: number;
  infMs: number;
  hands: SpatialHandState[];
}

export interface SpatialStatusMessage {
  v: 1;
  ch: 'hands';
  type: 'status';
  state: string;
  fps: number;
  infP50Ms: number;
  cameraState: string;
}

export interface SpatialPongMessage {
  v: 1;
  ch: 'sys';
  type: 'pong';
  t: number;
}

export type SpatialBusMessage =
  | SpatialHelloMessage
  | SpatialHandFrameMessage
  | SpatialStatusMessage
  | SpatialPongMessage;

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const VALID_POSES = new Set<SpatialHandPose>(['OPEN', 'PINCH', 'FIST', 'POINT']);

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function applyDeadzoneAndClamp(raw: number, deadzone: number, maxStep: number): number {
  if (!Number.isFinite(raw) || Math.abs(raw) <= deadzone) return 0;
  return clamp(raw - Math.sign(raw) * deadzone, -maxStep, maxStep);
}

export function isLoopbackWsUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return false;
    }
    return LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function computeReconnectDelayMs(
  attempt: number,
  baseMs = SPATIAL_RECONNECT_BASE_MS,
  maxMs = SPATIAL_RECONNECT_MAX_MS
): number {
  const safeBase = Math.max(50, isFiniteNumber(baseMs) ? baseMs : SPATIAL_RECONNECT_BASE_MS);
  const safeMax = Math.max(safeBase, isFiniteNumber(maxMs) ? maxMs : SPATIAL_RECONNECT_MAX_MS);
  const safeAttempt = Math.max(0, Math.floor(isFiniteNumber(attempt) ? attempt : 0));
  return Math.min(safeMax, safeBase * Math.pow(2, safeAttempt));
}

function parseHandState(raw: unknown): SpatialHandState | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = obj.id;
  if (id !== 'L' && id !== 'R') return null;

  const pose = obj.pose;
  if (typeof pose !== 'string' || !VALID_POSES.has(pose as SpatialHandPose)) return null;

  const conf = isFiniteNumber(obj.conf) ? clamp(obj.conf, 0, 1) : null;
  const scale = isFiniteNumber(obj.scale) ? clamp(obj.scale, 0, 2) : null;
  const pinch = isFiniteNumber(obj.pinch) ? clamp(obj.pinch, 0, 1) : null;
  const grab = isFiniteNumber(obj.grab) ? clamp(obj.grab, 0, 1) : null;
  if (conf === null || scale === null || pinch === null || grab === null) return null;

  if (!Array.isArray(obj.palm) || obj.palm.length < 3) return null;
  const px = obj.palm[0];
  const py = obj.palm[1];
  const pz = obj.palm[2];
  if (!isFiniteNumber(px) || !isFiniteNumber(py) || !isFiniteNumber(pz)) return null;

  if (!Array.isArray(obj.quat) || obj.quat.length < 4) return null;
  const qx = obj.quat[0];
  const qy = obj.quat[1];
  const qz = obj.quat[2];
  const qw = obj.quat[3];
  if (!isFiniteNumber(qx) || !isFiniteNumber(qy) || !isFiniteNumber(qz) || !isFiniteNumber(qw)) {
    return null;
  }

  return {
    id,
    conf,
    palm: [clamp(px, -1, 1), clamp(py, -1, 1), clamp(pz, -1, 1)],
    quat: [qx, qy, qz, qw],
    scale,
    pinch,
    grab,
    pose: pose as SpatialHandPose
  };
}

/**
 * Strictly validates and extracts canonical aegis-spatial-bus/v1 messages,
 * dropping any extraneous fields (such as raw landmarks or skeletons).
 */
export function parseSpatialBusMessage(raw: string): SpatialBusMessage | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 16384) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return null;
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.v !== SPATIAL_PROTOCOL_VERSION) return null;

  if (obj.ch === 'sys' && obj.type === 'hello') {
    const targetHz = isFiniteNumber(obj.targetHz) ? Math.max(15, Math.min(60, Math.round(obj.targetHz))) : 30;
    const capabilities = Array.isArray(obj.capabilities)
      ? obj.capabilities.filter((item): item is string => typeof item === 'string').slice(0, 16)
      : [];
    return {
      v: 1,
      ch: 'sys',
      type: 'hello',
      daemon: typeof obj.daemon === 'string' ? obj.daemon.slice(0, 64) : 'aegis-spatial-daemon',
      capabilities,
      targetHz,
      coordSpace: typeof obj.coordSpace === 'string' ? obj.coordSpace.slice(0, 32) : 'rh-norm-yup'
    };
  }

  if (obj.ch === 'sys' && obj.type === 'pong') {
    if (!isFiniteNumber(obj.t)) return null;
    return {
      v: 1,
      ch: 'sys',
      type: 'pong',
      t: obj.t
    };
  }

  if (obj.ch === 'hands' && obj.type === 'status') {
    return {
      v: 1,
      ch: 'hands',
      type: 'status',
      state: typeof obj.state === 'string' ? obj.state.slice(0, 32) : 'IDLE',
      fps: isFiniteNumber(obj.fps) ? Math.max(0, obj.fps) : 0,
      infP50Ms: isFiniteNumber(obj.infP50Ms) ? Math.max(0, obj.infP50Ms) : 0,
      cameraState: typeof obj.cameraState === 'string' ? obj.cameraState.slice(0, 32) : 'CLOSED'
    };
  }

  if (obj.ch === 'hands' && obj.type === 'frame') {
    if (!isFiniteNumber(obj.seq) || !isFiniteNumber(obj.ts) || !Array.isArray(obj.hands)) {
      return null;
    }
    const hands: SpatialHandState[] = [];
    for (let i = 0; i < Math.min(obj.hands.length, 2); i++) {
      const h = parseHandState(obj.hands[i]);
      if (h) hands.push(h);
    }
    return {
      v: 1,
      ch: 'hands',
      type: 'frame',
      seq: Math.max(0, Math.floor(obj.seq)),
      ts: obj.ts,
      infMs: isFiniteNumber(obj.infMs) ? Math.max(0, obj.infMs) : 0,
      hands
    };
  }

  return null;
}

function palmToNorm2D(palm: readonly [number, number, number]): NormalizedPoint2D {
  return {
    x: clamp((palm[0] + 1) * 0.5, 0, 1),
    y: clamp((1 - palm[1]) * 0.5, 0, 1)
  };
}

/**
 * Lightweight Slice 1B bridge adapting canonical RH Y-up SpatialHandFrameMessage packets
 * into the existing HandGestureFrame/HandTrackingTelemetry contract (zero skeletons) until
 * Slice 1D introduces full Pinch-Clutch 6-DoF flight.
 */
export class SpatialToLegacyFrameAdapter {
  private prevPinchNorm: NormalizedPoint2D | null = null;
  private prevFistNorm: NormalizedPoint2D | null = null;
  private fistStartNorm: NormalizedPoint2D | null = null;
  private fistDragging = false;
  private fistDwellMs = 0;
  private fistStationaryMs = 0;
  private fistLatched = false;
  private fistCooldownUntilMs = -Infinity;
  private prevSpreadSpan: number | null = null;
  private prevSpreadMid: NormalizedPoint2D | null = null;
  private prevSpreadAngle: number | null = null;
  private lastTsMs = -Infinity;
  private wasFist = false;

  public reset(): void {
    this.prevPinchNorm = null;
    this.prevFistNorm = null;
    this.fistStartNorm = null;
    this.fistDragging = false;
    this.fistDwellMs = 0;
    this.fistStationaryMs = 0;
    this.fistLatched = false;
    this.fistCooldownUntilMs = -Infinity;
    this.prevSpreadSpan = null;
    this.prevSpreadMid = null;
    this.prevSpreadAngle = null;
    this.lastTsMs = -Infinity;
    this.wasFist = false;
  }

  private clearFist(resetLatch = true): void {
    this.prevFistNorm = null;
    this.fistStartNorm = null;
    this.fistDragging = false;
    this.fistDwellMs = 0;
    this.fistStationaryMs = 0;
    if (resetLatch) this.fistLatched = false;
  }

  private clearSpread(): void {
    this.prevSpreadSpan = null;
    this.prevSpreadMid = null;
    this.prevSpreadAngle = null;
  }

  public adapt(msg: SpatialHandFrameMessage): {
    frame: HandGestureFrame;
    telemetry: HandTrackingTelemetry;
  } {
    const nowMs = Number.isFinite(msg.ts) ? msg.ts : 0;
    const dtMs = this.lastTsMs >= 0 ? clamp(nowMs - this.lastTsMs, 0, 120) : 0;
    this.lastTsMs = nowMs;

    const hands = msg.hands;
    if (hands.length === 0) {
      const fistReleased = this.wasFist;
      this.wasFist = false;
      this.prevPinchNorm = null;
      this.clearFist(true);
      this.clearSpread();
      return {
        frame: {
          timestampMs: nowMs,
          handCount: 0,
          activeGesture: 'NONE',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta: 0,
          swipeEvent: null,
          fistDwellProgress: 0,
          fistTriggered: false,
          pointingZone: 'NONE',
          fistDragging: false,
          fistDragDeltaX: 0,
          fistDragDeltaY: 0,
          fistReleased,
          fistStationaryMs: 0,
          fistOcclusionGracing: false,
          twoHandPanDeltaX: 0,
          twoHandPanDeltaY: 0,
          twoHandTiltDelta: 0
        },
        telemetry: {
          handsDetected: 0,
          primaryCursor: null,
          secondaryCursor: null,
          pinchRatio: 0,
          rawPinchRatio: 1.2,
          prePinchActive: false,
          skeletons: []
        }
      };
    }

    const primary = hands[0];
    const primaryNorm = palmToNorm2D(primary.palm);
    const pointingZone = classifyPointingZone(primaryNorm.x, primaryNorm.y);
    const handsDetected: 1 | 2 = hands.length >= 2 ? 2 : 1;
    const secondaryNorm = handsDetected === 2 ? palmToNorm2D(hands[1].palm) : null;

    if (handsDetected === 2 && secondaryNorm) {
      const fistReleased = this.wasFist;
      this.wasFist = false;
      this.prevPinchNorm = null;
      this.clearFist(true);

      const span = Math.hypot(secondaryNorm.x - primaryNorm.x, secondaryNorm.y - primaryNorm.y);
      const mid: NormalizedPoint2D = {
        x: (primaryNorm.x + secondaryNorm.x) * 0.5,
        y: (primaryNorm.y + secondaryNorm.y) * 0.5
      };
      const angle = Math.atan2(secondaryNorm.y - primaryNorm.y, secondaryNorm.x - primaryNorm.x);

      let spreadDelta = 0;
      let twoHandPanDeltaX = 0;
      let twoHandPanDeltaY = 0;
      let twoHandTiltDelta = 0;

      if (
        span >= HAND_GESTURE_THRESHOLDS.spreadMinSpan &&
        this.prevSpreadSpan !== null &&
        this.prevSpreadMid !== null &&
        this.prevSpreadAngle !== null
      ) {
        spreadDelta = applyDeadzoneAndClamp(
          computeSymmetricLogZoomDelta(this.prevSpreadSpan, span),
          HAND_GESTURE_THRESHOLDS.spreadDeadzone,
          HAND_GESTURE_THRESHOLDS.spreadMaxStep
        );
        twoHandPanDeltaX = applyDeadzoneAndClamp(
          mid.x - this.prevSpreadMid.x,
          HAND_GESTURE_THRESHOLDS.twoHandPanDeadzone,
          HAND_GESTURE_THRESHOLDS.twoHandPanMaxStep
        );
        twoHandPanDeltaY = applyDeadzoneAndClamp(
          mid.y - this.prevSpreadMid.y,
          HAND_GESTURE_THRESHOLDS.twoHandPanDeadzone,
          HAND_GESTURE_THRESHOLDS.twoHandPanMaxStep
        );
        twoHandTiltDelta = applyDeadzoneAndClamp(
          wrapAngleDeltaPi(angle - this.prevSpreadAngle),
          HAND_GESTURE_THRESHOLDS.twoHandTiltDeadzoneRad,
          HAND_GESTURE_THRESHOLDS.twoHandTiltMaxStepRad
        );
      }
      this.prevSpreadSpan = span >= HAND_GESTURE_THRESHOLDS.spreadMinSpan ? span : null;
      this.prevSpreadMid = span >= HAND_GESTURE_THRESHOLDS.spreadMinSpan ? mid : null;
      this.prevSpreadAngle = span >= HAND_GESTURE_THRESHOLDS.spreadMinSpan ? angle : null;

      return {
        frame: {
          timestampMs: nowMs,
          handCount: 2,
          activeGesture: 'SPREAD',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta,
          swipeEvent: null,
          fistDwellProgress: 0,
          fistTriggered: false,
          pointingZone,
          fistDragging: false,
          fistDragDeltaX: 0,
          fistDragDeltaY: 0,
          fistReleased,
          fistStationaryMs: 0,
          fistOcclusionGracing: false,
          twoHandPanDeltaX,
          twoHandPanDeltaY,
          twoHandTiltDelta
        },
        telemetry: {
          handsDetected: 2,
          primaryCursor: primaryNorm,
          secondaryCursor: secondaryNorm,
          pinchRatio: 0,
          rawPinchRatio: 1.2,
          prePinchActive: false,
          skeletons: []
        }
      };
    }

    this.clearSpread();
    let activeGesture: HandGestureKind = 'NONE';
    let pinchDeltaX = 0;
    let pinchDeltaY = 0;
    let fistDragDeltaX = 0;
    let fistDragDeltaY = 0;
    let fistReleased = false;
    let fistTriggered = false;
    let fistDwellProgress = 0;

    if (primary.pose === 'FIST') {
      this.prevPinchNorm = null;
      activeGesture = 'FIST';
      this.wasFist = true;
      if (!this.prevFistNorm || !this.fistStartNorm) {
        this.prevFistNorm = primaryNorm;
        this.fistStartNorm = primaryNorm;
        this.fistDragging = false;
        this.fistDwellMs = 0;
        this.fistStationaryMs = 0;
      } else {
        fistDragDeltaX = applyDeadzoneAndClamp(
          primaryNorm.x - this.prevFistNorm.x,
          HAND_GESTURE_THRESHOLDS.fistDeadzone,
          HAND_GESTURE_THRESHOLDS.fistMaxStep
        );
        fistDragDeltaY = applyDeadzoneAndClamp(
          primaryNorm.y - this.prevFistNorm.y,
          HAND_GESTURE_THRESHOLDS.fistDeadzone,
          HAND_GESTURE_THRESHOLDS.fistMaxStep
        );
        this.prevFistNorm = primaryNorm;

        const travel = Math.hypot(
          primaryNorm.x - this.fistStartNorm.x,
          primaryNorm.y - this.fistStartNorm.y
        );
        if (travel >= HAND_GESTURE_THRESHOLDS.fistDragStartTravelNorm) {
          this.fistDragging = true;
          this.fistDwellMs = 0;
        }
        if (!this.fistDragging) {
          this.fistStationaryMs += dtMs;
          if (!this.fistLatched && nowMs >= this.fistCooldownUntilMs) {
            this.fistDwellMs += dtMs;
          }
        }
      }

      if (
        !this.fistDragging &&
        !this.fistLatched &&
        nowMs >= this.fistCooldownUntilMs &&
        this.fistDwellMs >= HAND_GESTURE_THRESHOLDS.fistDwellMs
      ) {
        fistTriggered = true;
        this.fistLatched = true;
        this.fistDwellMs = 0;
        this.fistCooldownUntilMs = nowMs + HAND_GESTURE_THRESHOLDS.fistCooldownMs;
      }

      fistDwellProgress = this.fistDragging
        ? 0
        : this.fistLatched
          ? 1
          : clamp(this.fistDwellMs / HAND_GESTURE_THRESHOLDS.fistDwellMs, 0, 1);
    } else {
      if (this.wasFist) {
        fistReleased = true;
        this.wasFist = false;
      }
      this.clearFist(true);

      if (primary.pose === 'PINCH') {
        activeGesture = 'PINCH';
        if (this.prevPinchNorm) {
          pinchDeltaX = applyDeadzoneAndClamp(
            primaryNorm.x - this.prevPinchNorm.x,
            HAND_GESTURE_THRESHOLDS.pinchDeadzone,
            HAND_GESTURE_THRESHOLDS.pinchMaxStep
          );
          pinchDeltaY = applyDeadzoneAndClamp(
            primaryNorm.y - this.prevPinchNorm.y,
            HAND_GESTURE_THRESHOLDS.pinchDeadzone,
            HAND_GESTURE_THRESHOLDS.pinchMaxStep
          );
        }
        this.prevPinchNorm = primaryNorm;
      } else {
        this.prevPinchNorm = null;
      }
    }

    const rawPinchRatio =
      primary.pose === 'FIST'
        ? 1.2
        : Number((1.05 - primary.pinch * (1.05 - 0.34)).toFixed(4));

    return {
      frame: {
        timestampMs: nowMs,
        handCount: 1,
        activeGesture,
        pinchDeltaX,
        pinchDeltaY,
        spreadDelta: 0,
        swipeEvent: null,
        fistDwellProgress: Number(fistDwellProgress.toFixed(3)),
        fistTriggered,
        pointingZone,
        fistDragging: primary.pose === 'FIST' ? this.fistDragging : false,
        fistDragDeltaX,
        fistDragDeltaY,
        fistReleased,
        fistStationaryMs: primary.pose === 'FIST' ? Math.round(this.fistStationaryMs) : 0,
        fistOcclusionGracing: false,
        twoHandPanDeltaX: 0,
        twoHandPanDeltaY: 0,
        twoHandTiltDelta: 0
      },
      telemetry: {
        handsDetected: 1,
        primaryCursor: primaryNorm,
        secondaryCursor: null,
        pinchRatio: primary.pose === 'FIST' ? 0 : primary.pinch,
        rawPinchRatio,
        prePinchActive: primary.pose !== 'FIST' && rawPinchRatio < HAND_GESTURE_THRESHOLDS.prePinchEnterRatio,
        skeletons: []
      }
    };
  }
}
