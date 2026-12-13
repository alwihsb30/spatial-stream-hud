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

export const HAND_LANDMARKER_CONFIDENCE = {
  minHandDetectionConfidence: 0.62,
  minHandPresenceConfidence: 0.58,
  minTrackingConfidence: 0.55
} as const;

export const HAND_ANATOMY_LIMITS = {
  minPalmScale: 0.042,
  maxPalmScale: 0.85,
  minPalmTriangleAreaNorm: 0.045,
  minPalmTriangleEdgeRatio: 0.22,
  minKnuckleSpanRatio: 0.22,
  maxKnuckleSpanRatio: 1.65,
  maxWristLegAsymmetry: 2.4,
  minWorldPalmWidthM: 0.042,
  maxWorldPalmWidthM: 0.145,
  handednessEntryMin: 0.65,
  handednessLockedPrimaryMin: 0.50,
  handednessSecondaryMin: 0.65,
  duplicateCenterDistScaleFactor: 0.65,
  duplicateCenterDistMin: 0.055,
  maxSecondHandScaleRatio: 1.85,
  entryConfirmFrames: 3,
  entryMaxMoveRadius: 0.16
} as const;

export const HAND_GESTURE_THRESHOLDS = {
  pinchEnterRatio: 0.36,
  pinchExitRatio: 0.50,
  pinchDeadzone: 0.0025,
  pinchMaxStep: 0.18,
  spreadMinSpan: 0.08,
  spreadDeadzone: 0.004,
  spreadMaxStep: 0.14,
  twoHandPanDeadzone: 0.003,
  twoHandPanMaxStep: 0.12,
  twoHandTiltDeadzoneRad: 0.012,
  twoHandTiltMaxStepRad: 0.18,
  swipeWindowMinMs: 40,
  swipeWindowMaxMs: 280,
  swipeMinDistance: 0.19,
  swipeMinVelocity: 1.15,
  swipeHorizontalDominance: 1.8,
  swipeCooldownMs: 850,
  fistDwellMs: 520,
  fistCooldownMs: 950,
  fistReleaseGraceMs: 90,
  fistOcclusionGraceMs: 170,
  fistDragStartTravelNorm: 0.028,
  fistDeadzone: 0.0025,
  fistMaxStep: 0.18,
  fistTtsDebounceMs: 25,
  postFistSwipeSuppressMs: 320,
  openFiveRecenterDwellMs: 650,
  openFiveRecenterCooldownMs: 1400,
  openFiveMaxDriftNorm: 0.036,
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

/**
 * Ergonomic Sub-Box remapping (0.18..0.82 -> 0..1) so full-screen sweeps require
 * relaxed wrist motion while elbows stay rested on the desk.
 */
export const HAND_CURSOR_ACTIVE_BOUNDS = {
  minX: 0.18,
  maxX: 0.82,
  minY: 0.18,
  maxY: 0.82,
  marginX: 0.18,
  marginY: 0.18
} as const;

export const HAND_PINCH_INTERACTION_THRESHOLDS = {
  dragDistancePx: 24,
  tapMaxDurationMs: 420,
  pinchDebounceMs: 25,
  postPinchSwipeSuppressMs: 260,
  clickCooldownMs: 320,
  handToggleGuardMs: 2000,
  handToggleHoverDwellMs: 350,
  mouseTakeoverSuppressMs: 1200
} as const;

export const HAND_EDGE_DEAD_ZONE = {
  topRatio: 0.10,
  bottomRatio: 0.12,
  dwellUnlockMs: 600,
  maxDwellDriftPx: 34
} as const;

export const HAND_ORBIT_ERGONOMICS = {
  timeDilationMin: 0.18,
  innerRadiusPx: 78,
  outerRadiusPx: 165,
  magnetRadiusPx: 86,
  maxMagnetPullPx: 22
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

export interface HandednessInfo {
  label?: string;
  score?: number;
}

export interface HandFrameMetadata {
  worldLandmarks?: readonly (readonly HandLandmarkPoint[])[];
  handedness?: readonly (HandednessInfo | null | undefined)[];
}

export interface HandAnatomyValidationResult {
  valid: boolean;
  rawPalmScale: number;
  worldPalmWidthM: number | null;
  reason: string | null;
}

export interface HandCandidateSummary {
  palmCenterX: number;
  palmCenterY: number;
  palmScale: number;
  handedness?: HandednessInfo | null;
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
  isFistAnatomyDominant: boolean;
  isOpenFive: boolean;
  meanFourTipPalmNorm: number;
  meanNonIndexPalmNorm: number;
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
  fistDragging?: boolean;
  fistDragDeltaX?: number;
  fistDragDeltaY?: number;
  fistReleased?: boolean;
  fistStationaryMs?: number;
  fistOcclusionGracing?: boolean;
  twoHandPanDeltaX?: number;
  twoHandPanDeltaY?: number;
  twoHandTiltDelta?: number;
  recenterDwellProgress?: number;
  recenterTriggered?: boolean;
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
  stagePanX: number;
  stagePanY: number;
  stageTiltRoll: number;
  coreInertiaSpinVel: number;
}

interface SwipeSample {
  x: number;
  y: number;
  t: number;
}

interface ValidatedHandCandidate {
  index: number;
  metrics: HandMetrics;
  skeleton: NormalizedPoint2D[];
  handedness: HandednessInfo | null;
}

interface HandSlotState {
  confirmed: boolean;
  pendingFrames: number;
  anchorX: number;
  anchorY: number;
  hasAnchor: boolean;
  filter: OneEuroFilter2D;
}

const FINGER_TRIPLETS: ReadonlyArray<readonly [number, number, number]> = [
  [8, 6, 5],
  [12, 10, 9],
  [16, 14, 13],
  [20, 18, 17]
];

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function dist2D(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(ax - bx, ay - by);
}

function dist3D(a: HandLandmarkPoint, b: HandLandmarkPoint): number {
  const dz =
    a.z !== undefined && b.z !== undefined && Number.isFinite(a.z) && Number.isFinite(b.z)
      ? a.z - b.z
      : 0;
  return Math.hypot(a.x - b.x, a.y - b.y, dz);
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

export interface OneEuroFilterOptions {
  minCutoff?: number;
  beta?: number;
  dCutoff?: number;
}

/**
 * Single-layer velocity-adaptive 1D One-Euro filter (Casiez et al., 2012):
 * suppresses stationary monocular jitter while tracking fast sweeps with minimal lag.
 */
export class OneEuroFilter {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;
  private initialized = false;
  private xHat = 0;
  private dxHat = 0;

  constructor(opts?: OneEuroFilterOptions) {
    this.minCutoff =
      opts?.minCutoff !== undefined && Number.isFinite(opts.minCutoff) && opts.minCutoff > 0
        ? opts.minCutoff
        : 1.15;
    this.beta =
      opts?.beta !== undefined && Number.isFinite(opts.beta) && opts.beta >= 0 ? opts.beta : 5.5;
    this.dCutoff =
      opts?.dCutoff !== undefined && Number.isFinite(opts.dCutoff) && opts.dCutoff > 0
        ? opts.dCutoff
        : 1.0;
  }

  private alpha(cutoffHz: number, dtSec: number): number {
    const r = 2 * Math.PI * cutoffHz * dtSec;
    return r / (1 + r);
  }

  public reset(): void {
    this.initialized = false;
    this.xHat = 0;
    this.dxHat = 0;
  }

  public filter(value: number, dtSec: number): number {
    if (!Number.isFinite(value)) return this.xHat;
    if (!this.initialized) {
      this.initialized = true;
      this.xHat = value;
      this.dxHat = 0;
      return value;
    }
    const safeDt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / 60, 1 / 240, 0.25);
    const dx = (value - this.xHat) / safeDt;
    const aD = this.alpha(this.dCutoff, safeDt);
    const edx = this.dxHat + aD * (dx - this.dxHat);
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const a = this.alpha(cutoff, safeDt);
    this.xHat = this.xHat + a * (value - this.xHat);
    this.dxHat = edx;
    return this.xHat;
  }
}

/**
 * Velocity-adaptive 2D One-Euro filter operating purely on mirrored 2D cursor coordinates.
 */
export class OneEuroFilter2D {
  private readonly filterX: OneEuroFilter;
  private readonly filterY: OneEuroFilter;

  constructor(opts?: OneEuroFilterOptions) {
    this.filterX = new OneEuroFilter(opts);
    this.filterY = new OneEuroFilter(opts);
  }

  public reset(): void {
    this.filterX.reset();
    this.filterY.reset();
  }

  public filter(x: number, y: number, dtSec: number): NormalizedPoint2D {
    return {
      x: clamp(this.filterX.filter(x, dtSec), 0, 1),
      y: clamp(this.filterY.filter(y, dtSec), 0, 1)
    };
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
 * Remaps camera-normalized coordinates inside the ergonomic Sub-Box (`0.18..0.82 -> 0..1`)
 * cleanly clamped at edges so full-screen sweeps require minimal wrist motion.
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
    0.45
  );
  const marginY = clamp(
    opts?.marginY !== undefined && Number.isFinite(opts.marginY)
      ? opts.marginY
      : HAND_CURSOR_ACTIVE_BOUNDS.marginY,
    0,
    0.45
  );
  const spanX = Math.max(0.01, 1 - 2 * marginX);
  const spanY = Math.max(0.01, 1 - 2 * marginY);
  const x =
    orientedX <= marginX + 1e-9
      ? 0
      : orientedX >= 1 - marginX - 1e-9
        ? 1
        : clamp((orientedX - marginX) / spanX, 0, 1);
  const y =
    safeY <= marginY + 1e-9
      ? 0
      : safeY >= 1 - marginY - 1e-9
        ? 1
        : clamp((safeY - marginY) / spanY, 0, 1);
  return { x, y };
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

/**
 * Lightweight 3-layer anatomy validator rejecting non-finite landmarks, tiny background
 * palms (< 0.042), degenerate `#0/#5/#17` palm triangles from face/collar ghosts,
 * implausible `worldLandmarks` palm widths outside `0.042m-0.145m`, and low handedness scores.
 */
export function validateHandAnatomy(
  landmarks: readonly HandLandmarkPoint[],
  opts?: {
    worldLandmarks?: readonly HandLandmarkPoint[];
    handedness?: HandednessInfo | null;
    minHandednessScore?: number;
  }
): HandAnatomyValidationResult {
  if (!Array.isArray(landmarks) || landmarks.length < 21) {
    return { valid: false, rawPalmScale: 0, worldPalmWidthM: null, reason: 'INCOMPLETE_LANDMARKS' };
  }

  for (let i = 0; i < 21; i++) {
    const pt = landmarks[i];
    if (
      !pt ||
      !Number.isFinite(pt.x) ||
      !Number.isFinite(pt.y) ||
      (pt.z !== undefined && !Number.isFinite(pt.z))
    ) {
      return { valid: false, rawPalmScale: 0, worldPalmWidthM: null, reason: 'NON_FINITE_LANDMARK' };
    }
  }

  const wrist = landmarks[0];
  const indexMcp = landmarks[5];
  const middleMcp = landmarks[9];
  const pinkyMcp = landmarks[17];

  const wristToMiddle = dist2D(wrist.x, wrist.y, middleMcp.x, middleMcp.y);
  const knuckleSpan = dist2D(indexMcp.x, indexMcp.y, pinkyMcp.x, pinkyMcp.y);
  const rawPalmScale = Math.max(wristToMiddle, knuckleSpan * 1.15);

  if (!Number.isFinite(rawPalmScale) || rawPalmScale < HAND_ANATOMY_LIMITS.minPalmScale) {
    return { valid: false, rawPalmScale, worldPalmWidthM: null, reason: 'PALM_TOO_SMALL' };
  }
  if (rawPalmScale > HAND_ANATOMY_LIMITS.maxPalmScale) {
    return { valid: false, rawPalmScale, worldPalmWidthM: null, reason: 'PALM_TOO_LARGE' };
  }

  const legIndex = dist2D(wrist.x, wrist.y, indexMcp.x, indexMcp.y);
  const legPinky = dist2D(wrist.x, wrist.y, pinkyMcp.x, pinkyMcp.y);
  const minEdge = Math.min(legIndex, legPinky, knuckleSpan);
  const maxEdge = Math.max(legIndex, legPinky, knuckleSpan);
  const triArea =
    0.5 *
    Math.abs(
      (indexMcp.x - wrist.x) * (pinkyMcp.y - wrist.y) -
        (pinkyMcp.x - wrist.x) * (indexMcp.y - wrist.y)
    );
  const areaNorm = triArea / (rawPalmScale * rawPalmScale);
  const edgeRatio = maxEdge > 1e-6 ? minEdge / maxEdge : 0;
  const knuckleRatio = knuckleSpan / rawPalmScale;
  const minLeg = Math.min(legIndex, legPinky);
  const maxLeg = Math.max(legIndex, legPinky);
  const legAsymmetry = minLeg > 1e-6 ? maxLeg / minLeg : Infinity;

  if (
    areaNorm < HAND_ANATOMY_LIMITS.minPalmTriangleAreaNorm ||
    edgeRatio < HAND_ANATOMY_LIMITS.minPalmTriangleEdgeRatio ||
    knuckleRatio < HAND_ANATOMY_LIMITS.minKnuckleSpanRatio ||
    knuckleRatio > HAND_ANATOMY_LIMITS.maxKnuckleSpanRatio ||
    legAsymmetry > HAND_ANATOMY_LIMITS.maxWristLegAsymmetry
  ) {
    return {
      valid: false,
      rawPalmScale,
      worldPalmWidthM: null,
      reason: 'DEGENERATE_PALM_TRIANGLE'
    };
  }

  let worldPalmWidthM: number | null = null;
  if (opts?.worldLandmarks && opts.worldLandmarks.length > 0) {
    if (opts.worldLandmarks.length < 21) {
      return {
        valid: false,
        rawPalmScale,
        worldPalmWidthM: null,
        reason: 'INCOMPLETE_WORLD_LANDMARKS'
      };
    }
    for (let i = 0; i < 21; i++) {
      const wpt = opts.worldLandmarks[i];
      if (
        !wpt ||
        !Number.isFinite(wpt.x) ||
        !Number.isFinite(wpt.y) ||
        (wpt.z !== undefined && !Number.isFinite(wpt.z))
      ) {
        return {
          valid: false,
          rawPalmScale,
          worldPalmWidthM: null,
          reason: 'NON_FINITE_WORLD_LANDMARK'
        };
      }
    }
    worldPalmWidthM = dist3D(opts.worldLandmarks[5], opts.worldLandmarks[17]);
    if (
      !Number.isFinite(worldPalmWidthM) ||
      worldPalmWidthM < HAND_ANATOMY_LIMITS.minWorldPalmWidthM ||
      worldPalmWidthM > HAND_ANATOMY_LIMITS.maxWorldPalmWidthM
    ) {
      return {
        valid: false,
        rawPalmScale,
        worldPalmWidthM,
        reason: 'WORLD_PALM_WIDTH_OUT_OF_BOUNDS'
      };
    }
  }

  if (
    opts?.minHandednessScore !== undefined &&
    opts.handedness &&
    opts.handedness.score !== undefined &&
    Number.isFinite(opts.handedness.score) &&
    opts.handedness.score < opts.minHandednessScore
  ) {
    return {
      valid: false,
      rawPalmScale,
      worldPalmWidthM,
      reason: 'LOW_HANDEDNESS_CONFIDENCE'
    };
  }

  return {
    valid: true,
    rawPalmScale,
    worldPalmWidthM,
    reason: null
  };
}

/**
 * Rejects duplicate overlapping ghost detections or scale-mismatched second-hand candidates.
 */
export function isValidSecondHandCandidate(
  primary: HandCandidateSummary,
  candidate: HandCandidateSummary
): boolean {
  if (
    !Number.isFinite(primary.palmScale) ||
    !Number.isFinite(candidate.palmScale) ||
    primary.palmScale <= 0 ||
    candidate.palmScale <= 0
  ) {
    return false;
  }

  const centerDist = dist2D(
    primary.palmCenterX,
    primary.palmCenterY,
    candidate.palmCenterX,
    candidate.palmCenterY
  );
  const avgScale = (primary.palmScale + candidate.palmScale) * 0.5;
  const minCenterDist = Math.max(
    HAND_ANATOMY_LIMITS.duplicateCenterDistMin,
    avgScale * HAND_ANATOMY_LIMITS.duplicateCenterDistScaleFactor
  );
  if (centerDist < minCenterDist) {
    return false;
  }

  const pLabel = primary.handedness?.label?.trim().toLowerCase() ?? '';
  const cLabel = candidate.handedness?.label?.trim().toLowerCase() ?? '';
  const pScore = primary.handedness?.score ?? 0;
  const cScore = candidate.handedness?.score ?? 0;
  if (pLabel && cLabel && pLabel === cLabel && pScore >= 0.8 && cScore >= 0.8 && centerDist < avgScale * 1.15) {
    return false;
  }

  const minScale = Math.min(primary.palmScale, candidate.palmScale);
  const maxScale = Math.max(primary.palmScale, candidate.palmScale);
  if (maxScale / minScale > HAND_ANATOMY_LIMITS.maxSecondHandScaleRatio) {
    return false;
  }

  return true;
}

export function computeHandMetrics(
  landmarks: readonly HandLandmarkPoint[],
  opts?: {
    worldLandmarks?: readonly HandLandmarkPoint[];
    handedness?: HandednessInfo | null;
    minHandednessScore?: number;
  }
): HandMetrics | null {
  const anatomy = validateHandAnatomy(landmarks, opts);
  if (!anatomy.valid) return null;

  const wrist = landmarks[0];
  const thumbTip = landmarks[4];
  const indexMcp = landmarks[5];
  const middleMcp = landmarks[9];
  const middlePip = landmarks[10];
  const pinkyMcp = landmarks[17];

  const palmScale = anatomy.rawPalmScale;
  const palmCenterX = (wrist.x + indexMcp.x + middleMcp.x + pinkyMcp.x) * 0.25;
  const palmCenterY = (wrist.y + indexMcp.y + middleMcp.y + pinkyMcp.y) * 0.25;

  const indexTip = landmarks[8];
  const pinchPointX = (thumbTip.x + indexTip.x) * 0.5;
  const pinchPointY = (thumbTip.y + indexTip.y) * 0.5;
  // Weight index tip with thumb tip and index knuckle to avoid downward "pinch dip" on quick taps.
  const cursorRawX = indexTip.x * 0.55 + thumbTip.x * 0.25 + indexMcp.x * 0.2;
  const cursorRawY = indexTip.y * 0.55 + thumbTip.y * 0.25 + indexMcp.y * 0.2;
  const pinchRatio = dist2D(thumbTip.x, thumbTip.y, indexTip.x, indexTip.y) / palmScale;

  let curledCount = 0;
  let nonIndexCurledCount = 0;
  let fourTipPalmSum = 0;
  let nonIndexPalmSum = 0;

  for (let i = 0; i < FINGER_TRIPLETS.length; i++) {
    const [tipIdx, pipIdx, mcpIdx] = FINGER_TRIPLETS[i];
    const tip = landmarks[tipIdx];
    const pip = landmarks[pipIdx];
    const mcp = landmarks[mcpIdx];

    const tipToPalmNorm = dist2D(tip.x, tip.y, palmCenterX, palmCenterY) / palmScale;
    const tipToMcpNorm = dist2D(tip.x, tip.y, mcp.x, mcp.y) / palmScale;
    fourTipPalmSum += tipToPalmNorm;
    if (i > 0) nonIndexPalmSum += tipToPalmNorm;

    const has3D =
      tip.z !== undefined &&
      pip.z !== undefined &&
      mcp.z !== undefined &&
      wrist.z !== undefined;
    const tipToWrist = has3D ? dist3D(tip, wrist) : dist2D(tip.x, tip.y, wrist.x, wrist.y);
    const pipToWrist = has3D ? dist3D(pip, wrist) : dist2D(pip.x, pip.y, wrist.x, wrist.y);

    let cosBend = 1;
    if (has3D) {
      const vx1 = pip.x - mcp.x;
      const vy1 = pip.y - mcp.y;
      const vz1 = (pip.z ?? 0) - (mcp.z ?? 0);
      const vx2 = tip.x - pip.x;
      const vy2 = tip.y - pip.y;
      const vz2 = (tip.z ?? 0) - (pip.z ?? 0);
      const len1 = Math.hypot(vx1, vy1, vz1);
      const len2 = Math.hypot(vx2, vy2, vz2);
      if (len1 > 1e-5 && len2 > 1e-5) {
        cosBend = (vx1 * vx2 + vy1 * vy2 + vz1 * vz2) / (len1 * len2);
      }
    }

    const curled =
      tipToPalmNorm <= 0.70 ||
      tipToMcpNorm < 0.56 ||
      tipToWrist < pipToWrist * 1.06 ||
      (has3D && cosBend < 0.20 && tipToPalmNorm <= 0.92);

    if (curled) {
      curledCount++;
      if (i > 0) nonIndexCurledCount++;
    }
  }

  const meanFourTipPalmNorm = fourTipPalmSum * 0.25;
  const meanNonIndexPalmNorm = nonIndexPalmSum / 3;

  const thumbToIndexMcp = dist2D(thumbTip.x, thumbTip.y, indexMcp.x, indexMcp.y) / palmScale;
  const thumbToMiddlePip = dist2D(thumbTip.x, thumbTip.y, middlePip.x, middlePip.y) / palmScale;
  const thumbToPalmNorm = dist2D(thumbTip.x, thumbTip.y, palmCenterX, palmCenterY) / palmScale;
  const thumbTucked =
    thumbToIndexMcp < 0.78 || thumbToMiddlePip < 0.84 || thumbToPalmNorm < 0.78;

  const isFistAnatomyDominant =
    nonIndexCurledCount >= 3 || (nonIndexCurledCount >= 2 && meanNonIndexPalmNorm <= 0.78);

  const isFistEntry =
    (curledCount === 4 && thumbTucked) || (curledCount === 4 && meanFourTipPalmNorm <= 0.62);
  const isFistHold =
    (curledCount >= 3 && (thumbTucked || meanFourTipPalmNorm <= 0.76)) ||
    (nonIndexCurledCount >= 3 && meanFourTipPalmNorm <= 0.84);

  const isOpenFive =
    curledCount === 0 &&
    nonIndexCurledCount === 0 &&
    pinchRatio >= 0.65 &&
    thumbToPalmNorm >= 0.72 &&
    meanFourTipPalmNorm >= 1.0;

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
    isFistHold,
    isFistAnatomyDominant,
    isOpenFive,
    meanFourTipPalmNorm,
    meanNonIndexPalmNorm
  };
}

function createEmptySlot(): HandSlotState {
  return {
    confirmed: false,
    pendingFrames: 0,
    anchorX: 0.5,
    anchorY: 0.5,
    hasAnchor: false,
    filter: new OneEuroFilter2D()
  };
}

function resetSlot(slot: HandSlotState): void {
  slot.confirmed = false;
  slot.pendingFrames = 0;
  slot.hasAnchor = false;
  slot.filter.reset();
}

/**
 * Pure deterministic state machine converting raw MediaPipe hand landmarks into strictly
 * prioritized spatial channels (`Two-Hand Spatial > Fist Macro > Pinch Precision > Hover/Recenter/Swipe`)
 * with 3-layer anatomy validation, 3-frame entry confirmation, instant exit hide,
 * single-layer One-Euro filtering, Sub-Box remapping, and 170ms Fist-Drag occlusion grace.
 */
export class HandGestureEngine {
  private readonly entryConfirmFrames: number;
  private readonly primarySlot: HandSlotState = createEmptySlot();
  private readonly secondarySlot: HandSlotState = createEmptySlot();
  private readonly candidateScratch: ValidatedHandCandidate[] = [];

  private pinchActive = false;
  private prevPinchAnchor: { x: number; y: number } | null = null;

  private spreadActive = false;
  private prevSpreadSpan: number | null = null;
  private prevSpreadMid: { x: number; y: number } | null = null;
  private prevSpreadAngle: number | null = null;

  private swipeHistory: SwipeSample[] = [];
  private swipeCooldownUntilMs = -Infinity;

  private fistActive = false;
  private fistDragging = false;
  private fistDwellMs = 0;
  private fistStationaryMs = 0;
  private fistLatched = false;
  private fistCooldownUntilMs = -Infinity;
  private fistStartAnchor: { x: number; y: number } | null = null;
  private prevFistAnchor: { x: number; y: number } | null = null;
  private fistGraceUntilMs = -Infinity;
  private fistGraceAnchor: { x: number; y: number } | null = null;

  private openFiveAnchor: { x: number; y: number } | null = null;
  private openFiveDwellMs = 0;
  private openFiveLatched = false;
  private recenterCooldownUntilMs = -Infinity;

  private lastFrameMs = -Infinity;
  private handLostSinceMs: number | null = null;

  constructor(opts?: { entryConfirmFrames?: number }) {
    this.entryConfirmFrames =
      opts?.entryConfirmFrames !== undefined && Number.isFinite(opts.entryConfirmFrames)
        ? Math.max(1, Math.round(opts.entryConfirmFrames))
        : HAND_ANATOMY_LIMITS.entryConfirmFrames;
  }

  public reset(): void {
    resetSlot(this.primarySlot);
    resetSlot(this.secondarySlot);
    this.candidateScratch.length = 0;
    this.pinchActive = false;
    this.prevPinchAnchor = null;
    this.spreadActive = false;
    this.prevSpreadSpan = null;
    this.prevSpreadMid = null;
    this.prevSpreadAngle = null;
    this.swipeHistory = [];
    this.swipeCooldownUntilMs = -Infinity;
    this.clearFistState(true);
    this.fistCooldownUntilMs = -Infinity;
    this.clearOpenFive(true);
    this.recenterCooldownUntilMs = -Infinity;
    this.lastFrameMs = -Infinity;
    this.handLostSinceMs = null;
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

  private clearSpread(): void {
    this.spreadActive = false;
    this.prevSpreadSpan = null;
    this.prevSpreadMid = null;
    this.prevSpreadAngle = null;
  }

  private clearFistState(resetLatch = true): void {
    this.fistActive = false;
    this.fistDragging = false;
    this.fistDwellMs = 0;
    this.fistStationaryMs = 0;
    this.fistStartAnchor = null;
    this.prevFistAnchor = null;
    this.fistGraceUntilMs = -Infinity;
    this.fistGraceAnchor = null;
    if (resetLatch) {
      this.fistLatched = false;
    }
  }

  private clearOpenFive(resetLatch = true): void {
    this.openFiveAnchor = null;
    this.openFiveDwellMs = 0;
    if (resetLatch) {
      this.openFiveLatched = false;
    }
  }

  private advanceSlot(
    slot: HandSlotState,
    candidate: ValidatedHandCandidate | null,
    allowImmediateGraceConfirm = false
  ): boolean {
    if (!candidate) {
      resetSlot(slot);
      return false;
    }
    const cx = candidate.metrics.palmCenterX;
    const cy = candidate.metrics.palmCenterY;

    if (allowImmediateGraceConfirm) {
      slot.confirmed = true;
      slot.pendingFrames = this.entryConfirmFrames;
      slot.anchorX = cx;
      slot.anchorY = cy;
      slot.hasAnchor = true;
      slot.filter.reset();
      return true;
    }

    if (slot.confirmed) {
      slot.anchorX = cx;
      slot.anchorY = cy;
      slot.hasAnchor = true;
      return true;
    }

    if (!slot.hasAnchor) {
      slot.anchorX = cx;
      slot.anchorY = cy;
      slot.hasAnchor = true;
      slot.pendingFrames = 1;
    } else if (dist2D(cx, cy, slot.anchorX, slot.anchorY) <= HAND_ANATOMY_LIMITS.entryMaxMoveRadius) {
      slot.anchorX = cx;
      slot.anchorY = cy;
      slot.pendingFrames++;
    } else {
      slot.anchorX = cx;
      slot.anchorY = cy;
      slot.pendingFrames = 1;
      slot.filter.reset();
    }

    if (slot.pendingFrames >= this.entryConfirmFrames) {
      slot.confirmed = true;
      return true;
    }
    return false;
  }

  private collectCandidates(
    hands: readonly (readonly HandLandmarkPoint[])[],
    metadata?: HandFrameMetadata
  ): void {
    this.candidateScratch.length = 0;
    if (!Array.isArray(hands) || hands.length === 0) return;

    const maxScan = Math.min(hands.length, 4);
    for (let i = 0; i < maxScan; i++) {
      const lm = hands[i];
      const worldLm = metadata?.worldLandmarks?.[i];
      const handedness = metadata?.handedness?.[i] ?? null;
      const metrics = computeHandMetrics(lm, {
        worldLandmarks: worldLm,
        handedness
      });
      if (!metrics) continue;
      const skeleton = normalizeHandSkeleton(lm, { mirrorX: false });
      if (!skeleton) continue;
      this.candidateScratch.push({
        index: i,
        metrics,
        skeleton,
        handedness
      });
    }
  }

  private makeEmptyFrame(
    safeNow: number,
    opts?: { fistOcclusionGracing?: boolean; fistReleased?: boolean; fistDragging?: boolean }
  ): HandGestureFrameWithTelemetry {
    const gracing = Boolean(opts?.fistOcclusionGracing);
    return {
      timestampMs: safeNow,
      handCount: 0,
      activeGesture: gracing ? 'FIST' : 'NONE',
      pinchDeltaX: 0,
      pinchDeltaY: 0,
      spreadDelta: 0,
      swipeEvent: null,
      fistDwellProgress: gracing ? (this.fistLatched ? 1 : clamp(this.fistDwellMs / HAND_GESTURE_THRESHOLDS.fistDwellMs, 0, 1)) : 0,
      fistTriggered: false,
      pointingZone: 'NONE',
      fistDragging: gracing ? Boolean(opts?.fistDragging) : false,
      fistDragDeltaX: 0,
      fistDragDeltaY: 0,
      fistReleased: Boolean(opts?.fistReleased),
      fistStationaryMs: 0,
      fistOcclusionGracing: gracing,
      twoHandPanDeltaX: 0,
      twoHandPanDeltaY: 0,
      twoHandTiltDelta: 0,
      recenterDwellProgress: 0,
      recenterTriggered: false,
      telemetry: {
        handsDetected: 0,
        primaryCursor: null,
        secondaryCursor: null,
        pinchRatio: 0,
        skeletons: []
      }
    };
  }

  public processFrame(
    hands: readonly (readonly HandLandmarkPoint[])[],
    nowMs: number,
    metadata?: HandFrameMetadata
  ): HandGestureFrameWithTelemetry {
    const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
    const rawDtMs = this.lastFrameMs >= 0 ? Math.max(0, safeNow - this.lastFrameMs) : 0;
    const clampedDtMs = Math.min(120, rawDtMs);
    const dtSec = rawDtMs > 0 ? clamp(rawDtMs / 1000, 1 / 240, 0.25) : 1 / 60;
    this.lastFrameMs = safeNow;

    this.collectCandidates(hands, metadata);

    // Match primary candidate (nearest to existing primary slot anchor when available)
    let primaryCand: ValidatedHandCandidate | null = null;
    const primaryMinHandedness = this.primarySlot.confirmed
      ? HAND_ANATOMY_LIMITS.handednessLockedPrimaryMin
      : HAND_ANATOMY_LIMITS.handednessEntryMin;

    let bestPrimaryDist = Infinity;
    for (let i = 0; i < this.candidateScratch.length; i++) {
      const c = this.candidateScratch[i];
      const hScore = c.handedness?.score;
      if (hScore !== undefined && Number.isFinite(hScore) && hScore < primaryMinHandedness) {
        continue;
      }
      const dist = this.primarySlot.hasAnchor
        ? dist2D(c.metrics.palmCenterX, c.metrics.palmCenterY, this.primarySlot.anchorX, this.primarySlot.anchorY)
        : i;
      if (dist < bestPrimaryDist) {
        bestPrimaryDist = dist;
        primaryCand = c;
      }
    }

    // Allow 170ms drag-occlusion recovery if primary fist returns within entry radius
    const withinDragGrace =
      this.fistActive &&
      this.fistDragging &&
      this.fistGraceAnchor !== null &&
      safeNow <= this.fistGraceUntilMs;
    const canGraceConfirmPrimary =
      withinDragGrace &&
      primaryCand !== null &&
      primaryCand.metrics.isFistHold &&
      dist2D(
        primaryCand.metrics.palmCenterX,
        primaryCand.metrics.palmCenterY,
        this.fistGraceAnchor!.x,
        this.fistGraceAnchor!.y
      ) <= HAND_ANATOMY_LIMITS.entryMaxMoveRadius;

    const primaryConfirmed = this.advanceSlot(
      this.primarySlot,
      primaryCand,
      canGraceConfirmPrimary
    );

    if (!primaryCand) {
      resetSlot(this.secondarySlot);
      this.clearPinch(safeNow);
      this.clearSpread();
      this.clearOpenFive(true);
      this.swipeHistory = [];

      if (this.handLostSinceMs === null) {
        this.handLostSinceMs = safeNow;
      }

      if (this.fistActive && this.fistDragging) {
        if (this.fistGraceUntilMs < 0) {
          this.fistGraceUntilMs = safeNow + HAND_GESTURE_THRESHOLDS.fistOcclusionGraceMs;
          if (this.prevFistAnchor) {
            this.fistGraceAnchor = { x: this.prevFistAnchor.x, y: this.prevFistAnchor.y };
          }
        }
        if (safeNow <= this.fistGraceUntilMs) {
          return this.makeEmptyFrame(safeNow, {
            fistOcclusionGracing: true,
            fistDragging: this.fistDragging,
            fistReleased: false
          });
        }
        this.clearFistState(true);
        this.swipeCooldownUntilMs = Math.max(
          this.swipeCooldownUntilMs,
          safeNow + HAND_GESTURE_THRESHOLDS.postFistSwipeSuppressMs
        );
        return this.makeEmptyFrame(safeNow, { fistReleased: true });
      }

      if (safeNow - this.handLostSinceMs >= HAND_GESTURE_THRESHOLDS.fistReleaseGraceMs) {
        const wasFistActive = this.fistActive;
        this.clearFistState(true);
        return this.makeEmptyFrame(safeNow, { fistReleased: wasFistActive });
      }

      return this.makeEmptyFrame(safeNow);
    }

    // Match secondary candidate in parallel so 2-hand entry confirms cleanly within 3 frames
    let secondaryCand: ValidatedHandCandidate | null = null;
    let bestSecDist = Infinity;
    for (let i = 0; i < this.candidateScratch.length; i++) {
      const c = this.candidateScratch[i];
      if (c === primaryCand) continue;
      const hScore = c.handedness?.score;
      if (
        hScore !== undefined &&
        Number.isFinite(hScore) &&
        hScore < HAND_ANATOMY_LIMITS.handednessSecondaryMin
      ) {
        continue;
      }
      if (
        !isValidSecondHandCandidate(
          {
            palmCenterX: primaryCand.metrics.palmCenterX,
            palmCenterY: primaryCand.metrics.palmCenterY,
            palmScale: primaryCand.metrics.palmScale,
            handedness: primaryCand.handedness
          },
          {
            palmCenterX: c.metrics.palmCenterX,
            palmCenterY: c.metrics.palmCenterY,
            palmScale: c.metrics.palmScale,
            handedness: c.handedness
          }
        )
      ) {
        continue;
      }
      const dist = this.secondarySlot.hasAnchor
        ? dist2D(c.metrics.palmCenterX, c.metrics.palmCenterY, this.secondarySlot.anchorX, this.secondarySlot.anchorY)
        : i;
      if (dist < bestSecDist) {
        bestSecDist = dist;
        secondaryCand = c;
      }
    }

    const secondaryConfirmed = this.advanceSlot(this.secondarySlot, secondaryCand, false);

    if (!primaryConfirmed) {
      this.clearPinch(safeNow);
      this.clearSpread();
      this.clearOpenFive(true);
      this.swipeHistory = [];
      return this.makeEmptyFrame(safeNow);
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

    const primary = primaryCand.metrics;
    const primaryTarget = mapHandCursorPoint(primary.cursorRawX, primary.cursorRawY, {
      mirrorX: false
    });
    const filteredPrimary = this.primarySlot.filter.filter(primaryTarget.x, primaryTarget.y, dtSec);

    let filteredSecondary: NormalizedPoint2D | null = null;
    if (secondaryCand && secondaryConfirmed) {
      const sec = secondaryCand.metrics;
      const secTarget = mapHandCursorPoint(sec.cursorRawX, sec.cursorRawY, { mirrorX: false });
      filteredSecondary = this.secondarySlot.filter.filter(secTarget.x, secTarget.y, dtSec);
    }

    const skeletons: NormalizedHandSkeleton[] =
      secondaryCand && secondaryConfirmed
        ? [primaryCand.skeleton, secondaryCand.skeleton]
        : [primaryCand.skeleton];

    const telemetry: HandTrackingTelemetry = {
      handsDetected: secondaryCand && secondaryConfirmed ? 2 : 1,
      primaryCursor: filteredPrimary,
      secondaryCursor: filteredSecondary,
      pinchRatio: primary.isFistAnatomyDominant ? 0 : computePinchProximity(primary.pinchRatio),
      skeletons
    };

    const pointingZone = classifyPointingZone(primary.palmCenterX, primary.palmCenterY);

    // Priority 1: Two-Hand Spatial (Global Camera Zoom, Hologram Explode/Scale, Clamped Pan & Tilt)
    if (secondaryCand && secondaryConfirmed) {
      const secondary = secondaryCand.metrics;
      const span = dist2D(
        primary.palmCenterX,
        primary.palmCenterY,
        secondary.palmCenterX,
        secondary.palmCenterY
      );
      if (span >= HAND_GESTURE_THRESHOLDS.spreadMinSpan) {
        const wasFistActive = this.fistActive;
        this.clearPinch(safeNow);
        this.clearFistState(true);
        this.clearOpenFive(true);
        this.swipeHistory = [];

        const midX = (primary.palmCenterX + secondary.palmCenterX) * 0.5;
        const midY = (primary.palmCenterY + secondary.palmCenterY) * 0.5;
        const leftHand = primary.palmCenterX <= secondary.palmCenterX ? primary : secondary;
        const rightHand = primary.palmCenterX <= secondary.palmCenterX ? secondary : primary;
        const angle = Math.atan2(
          rightHand.palmCenterY - leftHand.palmCenterY,
          Math.max(0.04, rightHand.palmCenterX - leftHand.palmCenterX)
        );

        let spreadDelta = 0;
        let twoHandPanDeltaX = 0;
        let twoHandPanDeltaY = 0;
        let twoHandTiltDelta = 0;

        if (!this.spreadActive || this.prevSpreadSpan === null || !this.prevSpreadMid || this.prevSpreadAngle === null) {
          this.spreadActive = true;
          this.prevSpreadSpan = span;
          this.prevSpreadMid = { x: midX, y: midY };
          this.prevSpreadAngle = angle;
        } else {
          spreadDelta = applyDeadzoneAndClamp(
            span - this.prevSpreadSpan,
            HAND_GESTURE_THRESHOLDS.spreadDeadzone,
            HAND_GESTURE_THRESHOLDS.spreadMaxStep
          );
          twoHandPanDeltaX = applyDeadzoneAndClamp(
            midX - this.prevSpreadMid.x,
            HAND_GESTURE_THRESHOLDS.twoHandPanDeadzone,
            HAND_GESTURE_THRESHOLDS.twoHandPanMaxStep
          );
          twoHandPanDeltaY = applyDeadzoneAndClamp(
            midY - this.prevSpreadMid.y,
            HAND_GESTURE_THRESHOLDS.twoHandPanDeadzone,
            HAND_GESTURE_THRESHOLDS.twoHandPanMaxStep
          );
          twoHandTiltDelta = applyDeadzoneAndClamp(
            angle - this.prevSpreadAngle,
            HAND_GESTURE_THRESHOLDS.twoHandTiltDeadzoneRad,
            HAND_GESTURE_THRESHOLDS.twoHandTiltMaxStepRad
          );
          this.prevSpreadSpan = span;
          this.prevSpreadMid = { x: midX, y: midY };
          this.prevSpreadAngle = angle;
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
          fistDragging: false,
          fistDragDeltaX: 0,
          fistDragDeltaY: 0,
          fistReleased: wasFistActive,
          fistStationaryMs: 0,
          fistOcclusionGracing: false,
          twoHandPanDeltaX,
          twoHandPanDeltaY,
          twoHandTiltDelta,
          recenterDwellProgress: 0,
          recenterTriggered: false,
          telemetry
        };
      }
    }

    this.clearSpread();

    // Priority 2: Dorsal-Safe Fist (Macro Grab, Inertial Core Drag, Orbital Pull/Dismiss, Stationary TTS Interrupt)
    const fistDirectMatched = this.fistActive ? primary.isFistHold : primary.isFistEntry;
    let fistOcclusionGracing = false;
    let fistMatched = fistDirectMatched;

    if (fistDirectMatched) {
      this.fistGraceUntilMs = -Infinity;
      this.fistGraceAnchor = null;
    } else if (this.fistActive) {
      if (this.fistGraceUntilMs < 0) {
        this.fistGraceUntilMs = safeNow + HAND_GESTURE_THRESHOLDS.fistOcclusionGraceMs;
        this.fistGraceAnchor = { x: primary.palmCenterX, y: primary.palmCenterY };
      }
      if (safeNow <= this.fistGraceUntilMs) {
        fistMatched = true;
        fistOcclusionGracing = true;
      }
    }

    if (fistMatched) {
      this.clearPinch(safeNow);
      this.clearOpenFive(true);
      this.swipeHistory = [];

      let fistDragDeltaX = 0;
      let fistDragDeltaY = 0;

      if (!this.fistActive) {
        this.fistActive = true;
        this.fistDragging = false;
        this.fistDwellMs = 0;
        this.fistStationaryMs = 0;
        this.fistStartAnchor = { x: primary.palmCenterX, y: primary.palmCenterY };
        this.prevFistAnchor = { x: primary.palmCenterX, y: primary.palmCenterY };
      } else if (!fistOcclusionGracing) {
        if (this.prevFistAnchor) {
          fistDragDeltaX = applyDeadzoneAndClamp(
            primary.palmCenterX - this.prevFistAnchor.x,
            HAND_GESTURE_THRESHOLDS.fistDeadzone,
            HAND_GESTURE_THRESHOLDS.fistMaxStep
          );
          fistDragDeltaY = applyDeadzoneAndClamp(
            primary.palmCenterY - this.prevFistAnchor.y,
            HAND_GESTURE_THRESHOLDS.fistDeadzone,
            HAND_GESTURE_THRESHOLDS.fistMaxStep
          );
        }
        this.prevFistAnchor = { x: primary.palmCenterX, y: primary.palmCenterY };
        if (this.fistStartAnchor) {
          const totalTravel = dist2D(
            primary.palmCenterX,
            primary.palmCenterY,
            this.fistStartAnchor.x,
            this.fistStartAnchor.y
          );
          if (totalTravel >= HAND_GESTURE_THRESHOLDS.fistDragStartTravelNorm) {
            this.fistDragging = true;
            this.fistDwellMs = 0;
          }
        }
        if (!this.fistDragging) {
          this.fistStationaryMs += clampedDtMs;
          if (!this.fistLatched && safeNow >= this.fistCooldownUntilMs) {
            this.fistDwellMs += clampedDtMs;
          }
        }
      } else {
        // Occlusion gracing: preserve grab without injecting positional jump
        this.prevFistAnchor = { x: primary.palmCenterX, y: primary.palmCenterY };
      }

      let fistTriggered = false;
      let dwellProgress = this.fistDragging
        ? 0
        : this.fistLatched
          ? 1
          : clamp(this.fistDwellMs / HAND_GESTURE_THRESHOLDS.fistDwellMs, 0, 1);

      if (
        !this.fistDragging &&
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
        fistDragging: this.fistDragging,
        fistDragDeltaX,
        fistDragDeltaY,
        fistReleased: false,
        fistStationaryMs: Math.round(this.fistStationaryMs),
        fistOcclusionGracing,
        twoHandPanDeltaX: 0,
        twoHandPanDeltaY: 0,
        twoHandTiltDelta: 0,
        recenterDwellProgress: 0,
        recenterTriggered: false,
        telemetry
      };
    }

    let fistReleased = false;
    if (this.fistActive) {
      fistReleased = true;
      this.swipeCooldownUntilMs = Math.max(
        this.swipeCooldownUntilMs,
        safeNow + HAND_GESTURE_THRESHOLDS.postFistSwipeSuppressMs
      );
    }
    this.clearFistState(true);

    // Priority 3: Pinch Precision (Strictly hard-blocked when fist anatomy is dominant)
    const canEnterPinch =
      !primary.isFistAnatomyDominant &&
      primary.pinchRatio <= HAND_GESTURE_THRESHOLDS.pinchEnterRatio &&
      primary.nonIndexCurledCount <= 1;
    const canHoldPinch =
      !primary.isFistAnatomyDominant &&
      primary.pinchRatio < HAND_GESTURE_THRESHOLDS.pinchExitRatio &&
      primary.nonIndexCurledCount <= 2;

    if (this.pinchActive ? canHoldPinch : canEnterPinch) {
      this.clearOpenFive(true);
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
        fistDragging: false,
        fistDragDeltaX: 0,
        fistDragDeltaY: 0,
        fistReleased,
        fistStationaryMs: 0,
        fistOcclusionGracing: false,
        twoHandPanDeltaX: 0,
        twoHandPanDeltaY: 0,
        twoHandTiltDelta: 0,
        recenterDwellProgress: 0,
        recenterTriggered: false,
        telemetry
      };
    }

    this.clearPinch(safeNow);

    // Priority 4A: Steady Open-5 Palm Hold (~650ms) -> Quick Stage Recenter
    let recenterDwellProgress = 0;
    let recenterTriggered = false;
    if (primary.isOpenFive) {
      if (!this.openFiveAnchor) {
        this.openFiveAnchor = { x: primary.palmCenterX, y: primary.palmCenterY };
        this.openFiveDwellMs = 0;
      } else {
        const drift = dist2D(
          primary.palmCenterX,
          primary.palmCenterY,
          this.openFiveAnchor.x,
          this.openFiveAnchor.y
        );
        if (drift > HAND_GESTURE_THRESHOLDS.openFiveMaxDriftNorm) {
          this.openFiveAnchor = { x: primary.palmCenterX, y: primary.palmCenterY };
          this.openFiveDwellMs = 0;
          this.openFiveLatched = false;
        } else if (!this.openFiveLatched && safeNow >= this.recenterCooldownUntilMs) {
          this.openFiveDwellMs += clampedDtMs;
        }
      }

      if (
        !this.openFiveLatched &&
        safeNow >= this.recenterCooldownUntilMs &&
        this.openFiveDwellMs >= HAND_GESTURE_THRESHOLDS.openFiveRecenterDwellMs
      ) {
        recenterTriggered = true;
        this.openFiveLatched = true;
        this.openFiveDwellMs = 0;
        this.recenterCooldownUntilMs = safeNow + HAND_GESTURE_THRESHOLDS.openFiveRecenterCooldownMs;
        recenterDwellProgress = 1;
      } else if (this.openFiveLatched) {
        recenterDwellProgress = 1;
      } else if (safeNow >= this.recenterCooldownUntilMs) {
        recenterDwellProgress = clamp(
          this.openFiveDwellMs / HAND_GESTURE_THRESHOLDS.openFiveRecenterDwellMs,
          0,
          1
        );
      }
    } else {
      this.clearOpenFive(true);
    }

    // Priority 4B: Single-Hand SWIPE (decisive horizontal velocity burst + cooldown)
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
        fistDragging: false,
        fistDragDeltaX: 0,
        fistDragDeltaY: 0,
        fistReleased,
        fistStationaryMs: 0,
        fistOcclusionGracing: false,
        twoHandPanDeltaX: 0,
        twoHandPanDeltaY: 0,
        twoHandTiltDelta: 0,
        recenterDwellProgress: Number(recenterDwellProgress.toFixed(3)),
        recenterTriggered,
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
        fistDragging: false,
        fistDragDeltaX: 0,
        fistDragDeltaY: 0,
        fistReleased,
        fistStationaryMs: 0,
        fistOcclusionGracing: false,
        twoHandPanDeltaX: 0,
        twoHandPanDeltaY: 0,
        twoHandTiltDelta: 0,
        recenterDwellProgress: 0,
        recenterTriggered: false,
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
      fistDragging: false,
      fistDragDeltaX: 0,
      fistDragDeltaY: 0,
      fistReleased,
      fistStationaryMs: 0,
      fistOcclusionGracing: false,
      twoHandPanDeltaX: 0,
      twoHandPanDeltaY: 0,
      twoHandTiltDelta: 0,
      recenterDwellProgress: Number(recenterDwellProgress.toFixed(3)),
      recenterTriggered,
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
  edgeBlocked?: boolean;
}

export interface PinchInteractionOutput {
  phase: PinchInteractionPhase;
  clickTriggered: boolean;
  clickTargetKey: string | null;
  isDragging: boolean;
  dragDeltaX: number;
  dragDeltaY: number;
  allowOrbitFeed: boolean;
  allowPrecisionDrag: boolean;
  debounceConfirmed: boolean;
  suppressSwipe: boolean;
  holdDurationMs: number;
  travelPx: number;
}

/**
 * Arbitrates quick pinch-taps (>= 25ms debounce, < 24px, < 420ms) against precision
 * pinch-drags (>= 24px, e.g., Inspector Pod scrolling). Never steals macro Core orbit from Fist.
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
        allowPrecisionDrag: false,
        debounceConfirmed: false,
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
        this.canDragSession = input.canStartDrag;

        return {
          phase: 'PINCH_PENDING',
          clickTriggered: false,
          clickTargetKey: null,
          isDragging: false,
          dragDeltaX: 0,
          dragDeltaY: 0,
          allowOrbitFeed: false,
          allowPrecisionDrag: false,
          debounceConfirmed: false,
          suppressSwipe: true,
          holdDurationMs: 0,
          travelPx: 0
        };
      }

      const distFromStart = Math.hypot(safeX - this.startX, safeY - this.startY);
      this.maxTravelPx = Math.max(this.maxTravelPx, distFromStart);
      const holdDurationMs = Math.max(0, safeNow - this.pinchDownMs);
      const debounceConfirmed = holdDurationMs >= HAND_PINCH_INTERACTION_THRESHOLDS.pinchDebounceMs;
      const dx = safeX - this.lastX;
      const dy = safeY - this.lastY;
      this.lastX = safeX;
      this.lastY = safeY;

      if (
        this.phase === 'PINCH_PENDING' &&
        debounceConfirmed &&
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
        allowOrbitFeed: false,
        allowPrecisionDrag:
          isDragging && this.canDragSession && !input.viewLocked && !input.edgeBlocked,
        debounceConfirmed,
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
      const debounceConfirmed = holdDurationMs >= HAND_PINCH_INTERACTION_THRESHOLDS.pinchDebounceMs;
      this.lastPinchReleaseMs = safeNow;

      let clickTriggered = false;
      let clickTargetKey: string | null = null;
      if (
        prevPhase === 'PINCH_PENDING' &&
        input.activeGesture === 'NONE' &&
        !input.edgeBlocked &&
        debounceConfirmed &&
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
        allowPrecisionDrag: false,
        debounceConfirmed,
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
      allowPrecisionDrag: false,
      debounceConfirmed: false,
      suppressSwipe: this.isSwipeSuppressed(safeNow),
      holdDurationMs: 0,
      travelPx: 0
    };
  }
}

export type EdgeDeadZoneRegion = 'TOP' | 'BOTTOM' | null;

export interface EdgeDeadZoneState {
  zone: EdgeDeadZoneRegion;
  inDeadZone: boolean;
  unlocked: boolean;
  dwellProgress: number;
  suppressGestureActions: boolean;
}

export function classifyEdgeDeadZone(cursorNormY: number): EdgeDeadZoneRegion {
  if (!Number.isFinite(cursorNormY)) return null;
  if (cursorNormY <= HAND_EDGE_DEAD_ZONE.topRatio) return 'TOP';
  if (cursorNormY >= 1 - HAND_EDGE_DEAD_ZONE.bottomRatio) return 'BOTTOM';
  return null;
}

/**
 * Protects top toolbar (~10%) and bottom CMD:// bar (~12%) from accidental hand clicks/drags
 * while raising/lowering hands; requires a steady ~600ms dwell-hold to unlock hand actions inside edges.
 */
export class EdgeDeadZoneGuard {
  private activeZone: EdgeDeadZoneRegion = null;
  private enteredMs = -Infinity;
  private anchorX = 0;
  private anchorY = 0;
  private unlocked = false;

  public reset(): void {
    this.activeZone = null;
    this.enteredMs = -Infinity;
    this.anchorX = 0;
    this.anchorY = 0;
    this.unlocked = false;
  }

  public update(params: {
    nowMs: number;
    cursorX: number;
    cursorY: number;
    viewportH: number;
    handActive: boolean;
    mouseActive: boolean;
  }): EdgeDeadZoneState {
    if (!params.handActive || params.mouseActive || !Number.isFinite(params.viewportH) || params.viewportH <= 0) {
      this.reset();
      return {
        zone: null,
        inDeadZone: false,
        unlocked: false,
        dwellProgress: 0,
        suppressGestureActions: false
      };
    }

    const safeNow = Number.isFinite(params.nowMs) ? params.nowMs : 0;
    const normY = clamp(params.cursorY / params.viewportH, 0, 1);
    const zone = classifyEdgeDeadZone(normY);

    if (!zone) {
      this.reset();
      return {
        zone: null,
        inDeadZone: false,
        unlocked: false,
        dwellProgress: 0,
        suppressGestureActions: false
      };
    }

    if (zone !== this.activeZone) {
      this.activeZone = zone;
      this.enteredMs = safeNow;
      this.anchorX = params.cursorX;
      this.anchorY = params.cursorY;
      this.unlocked = false;
    } else if (!this.unlocked) {
      const drift = Math.hypot(params.cursorX - this.anchorX, params.cursorY - this.anchorY);
      if (drift > HAND_EDGE_DEAD_ZONE.maxDwellDriftPx) {
        this.enteredMs = safeNow;
        this.anchorX = params.cursorX;
        this.anchorY = params.cursorY;
      } else if (safeNow - this.enteredMs >= HAND_EDGE_DEAD_ZONE.dwellUnlockMs) {
        this.unlocked = true;
      }
    }

    const dwellProgress = this.unlocked
      ? 1
      : clamp((safeNow - this.enteredMs) / HAND_EDGE_DEAD_ZONE.dwellUnlockMs, 0, 1);

    return {
      zone,
      inDeadZone: true,
      unlocked: this.unlocked,
      dwellProgress: Number(dwellProgress.toFixed(3)),
      suppressGestureActions: !this.unlocked
    };
  }
}

export type FistDragMode = 'IDLE' | 'CORE_ORBIT' | 'NODE_PULL' | 'POD_DISMISS';

export interface FistDragInput {
  nowMs: number;
  activeGesture: HandGestureKind;
  fistDragging: boolean;
  fistReleased: boolean;
  fistOcclusionGracing: boolean;
  handsDetected: number;
  cursorX: number;
  cursorY: number;
  coreX: number;
  coreY: number;
  hoveredNodeId: OrbitalNodeId | null;
  openPodNodeId: OrbitalNodeId | null;
  isOverOpenPod: boolean;
  edgeBlocked: boolean;
  mouseActive: boolean;
  viewLocked: boolean;
  modalBlocking: boolean;
}

export interface FistDragOutput {
  mode: FistDragMode;
  active: boolean;
  grabbedNodeId: OrbitalNodeId | null;
  action: 'NONE' | 'OPEN_NODE' | 'DISMISS_POD';
  actionNodeId: OrbitalNodeId | null;
  allowCoreOrbitFeed: boolean;
  suppressSwipe: boolean;
  tetherTargetKind: 'NONE' | 'CORE' | 'NODE';
}

/**
 * Arbitrates Priority 2 Fist grabs across Core/Hologram inertial orbit, pulling an orbital
 * satellite node toward Core center to focus & open its Pod, and flinging outward to dismiss.
 */
export class FistDragController {
  private mode: FistDragMode = 'IDLE';
  private grabbedNodeId: OrbitalNodeId | null = null;
  private startCursorX = 0;
  private startCursorY = 0;
  private startDistToCore = 0;
  private prevCursorX = 0;
  private prevCursorY = 0;
  private prevMs = -Infinity;
  private actionFired = false;
  private lastReleaseMs = -Infinity;

  public reset(): void {
    this.mode = 'IDLE';
    this.grabbedNodeId = null;
    this.startCursorX = 0;
    this.startCursorY = 0;
    this.startDistToCore = 0;
    this.prevCursorX = 0;
    this.prevCursorY = 0;
    this.prevMs = -Infinity;
    this.actionFired = false;
    this.lastReleaseMs = -Infinity;
  }

  public cancel(nowMs?: number): void {
    if (this.mode !== 'IDLE' && nowMs !== undefined && Number.isFinite(nowMs)) {
      this.lastReleaseMs = nowMs;
    }
    this.mode = 'IDLE';
    this.grabbedNodeId = null;
    this.actionFired = false;
  }

  private isSwipeSuppressed(nowMs: number): boolean {
    return (
      this.mode !== 'IDLE' ||
      (this.lastReleaseMs >= 0 &&
        nowMs - this.lastReleaseMs < HAND_GESTURE_THRESHOLDS.postFistSwipeSuppressMs)
    );
  }

  public update(input: FistDragInput): FistDragOutput {
    const safeNow = Number.isFinite(input.nowMs) ? input.nowMs : 0;

    if (input.mouseActive || input.modalBlocking || input.activeGesture === 'SPREAD') {
      this.cancel(safeNow);
      return {
        mode: 'IDLE',
        active: false,
        grabbedNodeId: null,
        action: 'NONE',
        actionNodeId: null,
        allowCoreOrbitFeed: false,
        suppressSwipe: this.isSwipeSuppressed(safeNow),
        tetherTargetKind: 'NONE'
      };
    }

    // Preserve active grab smoothly across 160-180ms brief occlusion
    if (input.fistOcclusionGracing && this.mode !== 'IDLE') {
      return {
        mode: this.mode,
        active: true,
        grabbedNodeId: this.grabbedNodeId,
        action: 'NONE',
        actionNodeId: null,
        allowCoreOrbitFeed: this.mode === 'CORE_ORBIT' && !input.viewLocked && !input.edgeBlocked,
        suppressSwipe: true,
        tetherTargetKind: this.mode === 'CORE_ORBIT' ? 'CORE' : 'NODE'
      };
    }

    if (input.activeGesture !== 'FIST' || input.fistReleased || input.handsDetected === 0) {
      if (this.mode !== 'IDLE') {
        this.cancel(safeNow);
      }
      return {
        mode: 'IDLE',
        active: false,
        grabbedNodeId: null,
        action: 'NONE',
        actionNodeId: null,
        allowCoreOrbitFeed: false,
        suppressSwipe: this.isSwipeSuppressed(safeNow),
        tetherTargetKind: 'NONE'
      };
    }

    if (this.mode === 'IDLE') {
      if (input.edgeBlocked) {
        return {
          mode: 'IDLE',
          active: false,
          grabbedNodeId: null,
          action: 'NONE',
          actionNodeId: null,
          allowCoreOrbitFeed: false,
          suppressSwipe: true,
          tetherTargetKind: 'NONE'
        };
      }

      if (input.hoveredNodeId && input.hoveredNodeId !== input.openPodNodeId) {
        this.mode = 'NODE_PULL';
        this.grabbedNodeId = input.hoveredNodeId;
      } else if (
        input.openPodNodeId &&
        (input.isOverOpenPod || input.hoveredNodeId === input.openPodNodeId)
      ) {
        this.mode = 'POD_DISMISS';
        this.grabbedNodeId = input.openPodNodeId;
      } else {
        this.mode = 'CORE_ORBIT';
        this.grabbedNodeId = null;
      }
      this.startCursorX = input.cursorX;
      this.startCursorY = input.cursorY;
      this.startDistToCore = Math.hypot(input.cursorX - input.coreX, input.cursorY - input.coreY);
      this.prevCursorX = input.cursorX;
      this.prevCursorY = input.cursorY;
      this.prevMs = safeNow;
      this.actionFired = false;
    }

    const dtSec = Math.max(0.012, (safeNow - this.prevMs) / 1000);
    const curDistToCore = Math.hypot(input.cursorX - input.coreX, input.cursorY - input.coreY);
    const prevDistToCore = Math.hypot(this.prevCursorX - input.coreX, this.prevCursorY - input.coreY);
    const outwardVelPxPerSec = (curDistToCore - prevDistToCore) / dtSec;
    this.prevCursorX = input.cursorX;
    this.prevCursorY = input.cursorY;
    this.prevMs = safeNow;

    let action: 'NONE' | 'OPEN_NODE' | 'DISMISS_POD' = 'NONE';
    let actionNodeId: OrbitalNodeId | null = null;

    if (this.mode === 'NODE_PULL' && !this.actionFired && this.grabbedNodeId) {
      const inwardPull = this.startDistToCore - curDistToCore;
      const pullThreshold = clamp(this.startDistToCore * 0.28, 38, 72);
      const downPull = input.cursorY - this.startCursorY;
      if (inwardPull >= pullThreshold || (this.startDistToCore < 90 && downPull >= 48)) {
        this.actionFired = true;
        action = 'OPEN_NODE';
        actionNodeId = this.grabbedNodeId;
      }
    } else if (this.mode === 'POD_DISMISS' && !this.actionFired && input.openPodNodeId) {
      const outwardPush = curDistToCore - this.startDistToCore;
      const dragTravel = Math.hypot(input.cursorX - this.startCursorX, input.cursorY - this.startCursorY);
      if (
        outwardPush >= 64 ||
        (outwardPush >= 36 && outwardVelPxPerSec >= 380) ||
        (dragTravel >= 76 && outwardVelPxPerSec >= 240)
      ) {
        this.actionFired = true;
        action = 'DISMISS_POD';
        actionNodeId = input.openPodNodeId;
      }
    }

    return {
      mode: this.mode,
      active: true,
      grabbedNodeId: this.grabbedNodeId,
      action,
      actionNodeId,
      allowCoreOrbitFeed: this.mode === 'CORE_ORBIT' && !input.viewLocked && !input.edgeBlocked,
      suppressSwipe: true,
      tetherTargetKind: this.mode === 'CORE_ORBIT' ? 'CORE' : 'NODE'
    };
  }
}

export function shouldTriggerFistTtsInterrupt(params: {
  ttsSpeaking: boolean;
  activeGesture: HandGestureKind;
  fistDragging: boolean;
  fistStationaryMs: number;
  edgeBlocked: boolean;
  alreadyLatched: boolean;
}): boolean {
  return (
    params.ttsSpeaking &&
    params.activeGesture === 'FIST' &&
    !params.fistDragging &&
    !params.edgeBlocked &&
    !params.alreadyLatched &&
    params.fistStationaryMs >= HAND_GESTURE_THRESHOLDS.fistTtsDebounceMs
  );
}

export interface OrbitalMagnetCandidate {
  id: OrbitalNodeId;
  x: number;
  y: number;
  depthNorm: number;
  frontHemisphere?: boolean;
  frontBiasWeight?: number;
  behind: boolean;
  behindCore: boolean;
  occlusion: number;
  depthScale: number;
  cardRect?: { left: number; top: number; width: number; height: number } | null;
}

export interface OrbitalMagnetSelection {
  targetNodeId: OrbitalNodeId | null;
  magnetX: number;
  magnetY: number;
  timeDilationFactor: number;
  proximityNorm: number;
  cardHit: boolean;
}

export function computeOrbitalTimeDilation(params: {
  distancePx: number;
  cardHit: boolean;
  inEdgeDeadZone: boolean;
  active: boolean;
}): number {
  if (!params.active || params.inEdgeDeadZone) return 1.0;
  if (params.cardHit || params.distancePx <= HAND_ORBIT_ERGONOMICS.innerRadiusPx) {
    return HAND_ORBIT_ERGONOMICS.timeDilationMin;
  }
  if (params.distancePx >= HAND_ORBIT_ERGONOMICS.outerRadiusPx) {
    return 1.0;
  }
  const t = clamp(
    (params.distancePx - HAND_ORBIT_ERGONOMICS.innerRadiusPx) /
      Math.max(1, HAND_ORBIT_ERGONOMICS.outerRadiusPx - HAND_ORBIT_ERGONOMICS.innerRadiusPx),
    0,
    1
  );
  const smooth = t * t * (3 - 2 * t);
  return Number((HAND_ORBIT_ERGONOMICS.timeDilationMin + smooth * (1.0 - HAND_ORBIT_ERGONOMICS.timeDilationMin)).toFixed(3));
}

/**
 * Computes screen-space orbital magnetism & time-dilation speed scaling with strict
 * front-hemisphere Z-bias (foreground satellites always beat small back-hemisphere nodes
 * passing behind the Core; zero DOM layout reads).
 */
export function selectOrbitalMagneticTarget(params: {
  cursorX: number;
  cursorY: number;
  candidates: readonly OrbitalMagnetCandidate[];
  inEdgeDeadZone: boolean;
  active: boolean;
}): OrbitalMagnetSelection {
  if (!params.active || params.inEdgeDeadZone || params.candidates.length === 0) {
    return {
      targetNodeId: null,
      magnetX: params.cursorX,
      magnetY: params.cursorY,
      timeDilationFactor: 1.0,
      proximityNorm: 0,
      cardHit: false
    };
  }

  let bestScore = Infinity;
  let bestCandidate: OrbitalMagnetCandidate | null = null;
  let bestRawDist = Infinity;
  let bestCardHit = false;
  let bestAnchorX = params.cursorX;
  let bestAnchorY = params.cursorY;

  for (let i = 0; i < params.candidates.length; i++) {
    const c = params.candidates[i];
    if (c.behind || c.behindCore || c.occlusion > 0.72) continue;

    let cardHit = false;
    let cardCenterDist = Infinity;
    let cardAnchorX = c.x;
    let cardAnchorY = c.y;
    if (c.cardRect) {
      const r = c.cardRect;
      cardHit =
        params.cursorX >= r.left - 8 &&
        params.cursorX <= r.left + r.width + 8 &&
        params.cursorY >= r.top - 8 &&
        params.cursorY <= r.top + r.height + 8;
      cardAnchorX = r.left + r.width * 0.5;
      cardAnchorY = r.top + r.height * 0.5;
      cardCenterDist = Math.hypot(params.cursorX - cardAnchorX, params.cursorY - cardAnchorY);
    }

    const beaconDist = Math.hypot(params.cursorX - c.x, params.cursorY - c.y);
    const rawDist = Math.min(beaconDist, cardCenterDist);
    const inRange = cardHit || rawDist <= HAND_ORBIT_ERGONOMICS.outerRadiusPx;
    if (!inRange) continue;

    const isFront = c.frontHemisphere ?? c.depthNorm >= -0.05;
    const frontWeight = c.frontBiasWeight ?? clamp((c.depthNorm + 1) * 0.5, 0, 1);
    const hemispherePenalty = isFront ? 0 : 48 + Math.max(0, -c.depthNorm) * 44;
    const depthPenalty = (1 - frontWeight) * 18;
    const score = (cardHit ? rawDist * 0.72 : rawDist) + hemispherePenalty + depthPenalty;

    if (score < bestScore) {
      bestScore = score;
      bestCandidate = c;
      bestRawDist = rawDist;
      bestCardHit = cardHit;
      bestAnchorX = beaconDist <= cardCenterDist ? c.x : cardAnchorX;
      bestAnchorY = beaconDist <= cardCenterDist ? c.y : cardAnchorY;
    }
  }

  if (!bestCandidate) {
    return {
      targetNodeId: null,
      magnetX: params.cursorX,
      magnetY: params.cursorY,
      timeDilationFactor: 1.0,
      proximityNorm: 0,
      cardHit: false
    };
  }

  const timeDilationFactor = computeOrbitalTimeDilation({
    distancePx: bestRawDist,
    cardHit: bestCardHit,
    inEdgeDeadZone: false,
    active: true
  });

  const proximityNorm = clamp(1 - bestRawDist / HAND_ORBIT_ERGONOMICS.outerRadiusPx, 0, 1);
  let magnetX = params.cursorX;
  let magnetY = params.cursorY;

  const magnetDist = Math.hypot(bestAnchorX - params.cursorX, bestAnchorY - params.cursorY);
  if (magnetDist > 1 && magnetDist <= HAND_ORBIT_ERGONOMICS.magnetRadiusPx) {
    const t = 1 - magnetDist / HAND_ORBIT_ERGONOMICS.magnetRadiusPx;
    const pullFactor = 0.24 * t * (2 - t);
    const pullPx = Math.min(HAND_ORBIT_ERGONOMICS.maxMagnetPullPx, magnetDist * pullFactor);
    magnetX = params.cursorX + ((bestAnchorX - params.cursorX) / magnetDist) * pullPx;
    magnetY = params.cursorY + ((bestAnchorY - params.cursorY) / magnetDist) * pullPx;
  }

  return {
    targetNodeId: bestCandidate.id,
    magnetX,
    magnetY,
    timeDilationFactor,
    proximityNorm: Number(proximityNorm.toFixed(3)),
    cardHit: bestCardHit
  };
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
 * Three.js inertial Fist Core/hologram coasting and clamped Two-Hand zoom/pan/tilt.
 * Pinch never steals macro Core orbit from Fist.
 */
export class HandMotionSmoother {
  private targetYawVel = 0;
  private targetPitchVel = 0;
  private yawVel = 0;
  private pitchVel = 0;

  private targetCoreInertiaSpin = 0;
  private coreInertiaSpinVel = 0;

  private targetTiltX = 0;
  private targetTiltY = 0;
  private tiltX = 0;
  private tiltY = 0;

  private targetExplode = 0;
  private explodeLevel = 0;

  private targetHologramScale = 1.0;
  private hologramScale = 1.0;

  private targetStagePanX = 0;
  private targetStagePanY = 0;
  private stagePanX = 0;
  private stagePanY = 0;

  private targetStageTiltRoll = 0;
  private stageTiltRoll = 0;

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
    this.targetCoreInertiaSpin = 0;
    this.coreInertiaSpinVel = 0;
    this.targetTiltX = 0;
    this.targetTiltY = 0;
    this.tiltX = 0;
    this.tiltY = 0;
    this.targetExplode = 0;
    this.explodeLevel = 0;
    this.targetHologramScale = 1.0;
    this.hologramScale = 1.0;
    this.targetStagePanX = 0;
    this.targetStagePanY = 0;
    this.stagePanX = 0;
    this.stagePanY = 0;
    this.targetStageTiltRoll = 0;
    this.stageTiltRoll = 0;
    this.pendingCameraZoomDelta = 0;
  }

  public applyGestureFrame(
    frame: HandGestureFrame,
    opts: { viewLocked: boolean; hologramActive: boolean; mouseActive: boolean }
  ): void {
    if (opts.mouseActive || opts.viewLocked) {
      this.targetYawVel = 0;
      this.targetPitchVel = 0;
      this.targetCoreInertiaSpin = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      this.pendingCameraZoomDelta = 0;
      return;
    }

    if (frame.activeGesture === 'SPREAD') {
      this.targetYawVel = 0;
      this.targetPitchVel = 0;
      this.targetCoreInertiaSpin = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      this.targetStagePanX = clamp(
        this.targetStagePanX + (frame.twoHandPanDeltaX ?? 0) * 1.45,
        -0.85,
        0.85
      );
      this.targetStagePanY = clamp(
        this.targetStagePanY + (frame.twoHandPanDeltaY ?? 0) * 1.15,
        -0.55,
        0.55
      );
      this.targetStageTiltRoll = clamp(
        this.targetStageTiltRoll + (frame.twoHandTiltDelta ?? 0) * 0.72,
        -0.22,
        0.22
      );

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

    if (frame.activeGesture === 'FIST') {
      const dx = frame.fistDragDeltaX ?? 0;
      const dy = frame.fistDragDeltaY ?? 0;
      if (Math.abs(dx) > 0 || Math.abs(dy) > 0) {
        this.targetYawVel = clamp(dx * 32.0, -4.6, 4.6);
        this.targetPitchVel = clamp(dy * 24.0, -3.2, 3.2);
        this.targetTiltY = clamp(dx * 4.5, -0.35, 0.35);
        this.targetTiltX = clamp(dy * 3.8, -0.30, 0.30);
        this.targetCoreInertiaSpin = clamp(dx * 36.0, -5.2, 5.2);
      } else {
        this.targetYawVel = 0;
        this.targetPitchVel = 0;
        this.targetTiltX = 0;
        this.targetTiltY = 0;
        this.targetCoreInertiaSpin = 0;
      }
      return;
    }

    // Pinch & Hover never drive macro Core orbit
    this.targetYawVel = 0;
    this.targetPitchVel = 0;
    this.targetCoreInertiaSpin = 0;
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
      this.targetCoreInertiaSpin = 0;
      this.coreInertiaSpinVel = 0;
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
        cameraZoomStep: 0,
        stagePanX: this.stagePanX,
        stagePanY: this.stagePanY,
        stageTiltRoll: this.stageTiltRoll,
        coreInertiaSpinVel: 0
      };
    }

    if (
      Math.abs(this.targetYawVel) > 0.0005 ||
      Math.abs(this.targetPitchVel) > 0.0005 ||
      Math.abs(this.targetCoreInertiaSpin) > 0.0005
    ) {
      const blend = 1 - Math.exp(-13 * clampedDt);
      this.yawVel += (this.targetYawVel - this.yawVel) * blend;
      this.pitchVel += (this.targetPitchVel - this.pitchVel) * blend;
      this.coreInertiaSpinVel += (this.targetCoreInertiaSpin - this.coreInertiaSpinVel) * blend;

      const targetDecay = Math.exp(-5.0 * clampedDt);
      this.targetYawVel *= targetDecay;
      this.targetPitchVel *= targetDecay;
      this.targetCoreInertiaSpin *= targetDecay;
    } else {
      // Inertial coasting after Fist release
      const coast = Math.exp(-2.6 * clampedDt);
      const coreCoast = Math.exp(-2.2 * clampedDt);
      this.yawVel *= coast;
      this.pitchVel *= coast;
      this.coreInertiaSpinVel *= coreCoast;
      if (Math.abs(this.yawVel) < 0.0005) this.yawVel = 0;
      if (Math.abs(this.pitchVel) < 0.0005) this.pitchVel = 0;
      if (Math.abs(this.coreInertiaSpinVel) < 0.0005) this.coreInertiaSpinVel = 0;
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
    this.stagePanX += (this.targetStagePanX - this.stagePanX) * dispRate;
    this.stagePanY += (this.targetStagePanY - this.stagePanY) * dispRate;
    this.stageTiltRoll += (this.targetStageTiltRoll - this.stageTiltRoll) * dispRate;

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
      cameraZoomStep,
      stagePanX: clamp(this.stagePanX, -0.85, 0.85),
      stagePanY: clamp(this.stagePanY, -0.55, 0.55),
      stageTiltRoll: clamp(this.stageTiltRoll, -0.22, 0.22),
      coreInertiaSpinVel: this.coreInertiaSpinVel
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
