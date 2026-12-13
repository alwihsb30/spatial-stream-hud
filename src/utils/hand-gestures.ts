import type {
  HandControlStatus,
  HandGestureKind,
  HandPerfTelemetrySummary,
  HandPointingZone,
  HologramPresetId,
  OrbitalNodeId
} from '../types/protocol';
import type { SnapshotKeyEventLike, SnapshotShortcutContext } from './runtime-snapshot';

export const HAND_CAPTURE_MAX_EDGE = 256;
export const HAND_CAPTURE_WIDTH = 256;
export const HAND_CAPTURE_HEIGHT = 192;
export const HAND_CAPTURE_RESOLUTION = `${HAND_CAPTURE_WIDTH}x${HAND_CAPTURE_HEIGHT}`;
export const HAND_NATIVE_PASSTHROUGH_MAX_WIDTH = 320;
export const HAND_NATIVE_PASSTHROUGH_MAX_HEIGHT = 240;
export const HAND_DEFAULT_NUM_HANDS: 1 | 2 = 1;
export const HAND_MIN_FPS_CAP = 18;
export const HAND_MAX_FPS_CAP = 30;
export const HAND_DEFAULT_FPS_CAP = 24;

export type HandLandmarkerDelegate = 'GPU' | 'CPU';

export const HAND_PALM_ANCHOR_WEIGHTS = {
  wrist: 0.25,
  indexMcp: 0.3,
  middleMcp: 0.3,
  pinkyMcp: 0.15
} as const;

export const HAND_ONE_EURO_PIXEL_DEFAULTS = {
  minCutoff: 1.6,
  beta: 0.004,
  dCutoff: 1.0
} as const;

export const HAND_GLOBE_BOUNDS = {
  minZoomDist: 1.65,
  maxZoomDist: 11.5,
  defaultZoomDist: 5.15,
  maxPitchRad: 1.18,
  maxPanX: 1.35,
  maxPanY: 0.9,
  maxTiltRollRad: 0.26,
  logZoomSensitivity: 1.15
} as const;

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
  lockedMinPalmTriangleAreaNorm: 0.014,
  lockedMinPalmTriangleEdgeRatio: 0.1,
  lockedMinKnuckleSpanRatio: 0.12,
  lockedMaxWristLegAsymmetry: 3.4,
  lockedMinWorldPalmWidthM: 0.018,
  lockedMaxWorldPalmWidthM: 0.26,
  handednessEntryMin: 0.65,
  handednessLockedPrimaryMin: 0.5,
  handednessSecondaryMin: 0.65,
  duplicateCenterDistScaleFactor: 0.65,
  duplicateCenterDistMin: 0.055,
  maxSecondHandScaleRatio: 1.85,
  entryConfirmFrames: 2,
  entryMaxMoveRadius: 0.16
} as const;

export const HAND_GESTURE_THRESHOLDS = {
  prePinchEnterRatio: 0.42,
  prePinchExitRatio: 0.48,
  prePinchMaxDurationMs: 650,
  prePinchEscapePx: 48,
  pinchEnterRatio: 0.32,
  pinchExitRatio: 0.44,
  pinchDeadzone: 0.002,
  pinchMaxStep: 0.18,
  spreadMinSpan: 0.08,
  spreadDeadzone: 0.008,
  spreadMaxStep: 0.35,
  twoHandPanDeadzone: 0.0022,
  twoHandPanMaxStep: 0.14,
  twoHandTiltDeadzoneRad: 0.01,
  twoHandTiltMaxStepRad: 0.32,
  swipeWindowMinMs: 40,
  swipeWindowMaxMs: 280,
  swipeMinDistance: 0.19,
  swipeMinVelocity: 1.15,
  swipeHorizontalDominance: 1.8,
  swipeCooldownMs: 850,
  fistEntryDebounceMs: 25,
  fistDwellMs: 520,
  fistCooldownMs: 950,
  fistReleaseGraceMs: 90,
  fistOcclusionGraceMs: 160,
  trackingDropoutGraceMs: 140,
  fistDragStartTravelNorm: 0.02,
  fistDeadzone: 0.0018,
  fistMaxStep: 0.22,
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
  dragDistancePx: 20,
  tapMaxDurationMs: 450,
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
  /** Unfiltered, mirrored, Sub-Box-remapped Rigid Palm Anchor (0..1). */
  primaryCursor: NormalizedPoint2D | null;
  /** Unfiltered, mirrored, Sub-Box-remapped Rigid Palm Anchor for hand 2 (0..1). */
  secondaryCursor: NormalizedPoint2D | null;
  /** Normalized thumb-index proximity in [0, 1] for reticle ring UI: 0 = open, 1 = fully pinched. */
  pinchRatio: number;
  /** Scale-invariant raw distance ratio `dist(#4, #8) / palmScale` (>= 1.2 when fist-blocked or no hand). */
  rawPinchRatio: number;
  /** True while inside the Pre-Pinch Zone (< 0.52 enter, >= 0.56 exit) or Active Pinch. */
  prePinchActive: boolean;
  /** Compact normalized 21-point 2D skeletons (0..2 hands, clamped 0..1, no z). */
  skeletons: NormalizedHandSkeleton[];
}

export interface HandMetrics {
  palmScale: number;
  /** Rigid Palm Anchor: 0.25*#0 + 0.30*#5 + 0.30*#9 + 0.15*#17 (horizontally mirrored when mirrorX=true). */
  palmAnchorX: number;
  palmAnchorY: number;
  palmCenterX: number;
  palmCenterY: number;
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
  holoSpinVelZ: number;
  fieldTiltX: number;
  fieldTiltY: number;
  explodeLevel: number;
  hologramScale: number;
  cameraZoomStep: number;
  cameraLogZoomStep: number;
  stagePanX: number;
  stagePanY: number;
  stageTiltRoll: number;
  coreInertiaSpinVel: number;
  directExploreActive: boolean;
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

export function computeCompactCaptureDimensions(
  srcWidth: number,
  srcHeight: number,
  maxEdge = HAND_CAPTURE_MAX_EDGE
): { width: number; height: number } {
  if (
    !Number.isFinite(srcWidth) ||
    !Number.isFinite(srcHeight) ||
    srcWidth <= 0 ||
    srcHeight <= 0
  ) {
    return { width: HAND_CAPTURE_WIDTH, height: HAND_CAPTURE_HEIGHT };
  }
  const safeMax = Math.max(
    64,
    Math.round(Number.isFinite(maxEdge) ? maxEdge : HAND_CAPTURE_MAX_EDGE)
  );
  const longest = Math.max(srcWidth, srcHeight);
  const scale = longest > safeMax ? safeMax / longest : 1;
  const width = Math.max(64, Math.min(safeMax, Math.round((srcWidth * scale) / 2) * 2));
  const height = Math.max(48, Math.min(safeMax, Math.round((srcHeight * scale) / 2) * 2));
  return { width, height };
}

/**
 * Initializes MediaPipe HandLandmarker defaulting to the CPU WASM SIMD delegate
 * (zero WebGL2 GPU queue contention with Three.js PostPipeline), with optional
 * GPU-first + silent CPU fallback when `preferGpu: true` is explicitly requested.
 */
export async function createHandLandmarkerWithFallback<TLandmarker>(
  createForDelegate: (delegate: HandLandmarkerDelegate) => Promise<TLandmarker>,
  opts?: { preferGpu?: boolean }
): Promise<{
  landmarker: TLandmarker;
  delegate: HandLandmarkerDelegate;
  fellBackToCpu: boolean;
}> {
  const order: HandLandmarkerDelegate[] = opts?.preferGpu === true ? ['GPU', 'CPU'] : ['CPU'];
  let lastErr: unknown = null;
  for (let i = 0; i < order.length; i++) {
    const delegate = order[i];
    try {
      const landmarker = await createForDelegate(delegate);
      return {
        landmarker,
        delegate,
        fellBackToCpu: i > 0 && delegate === 'CPU'
      };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error('Failed to initialize MediaPipe HandLandmarker on GPU and CPU.');
}

/**
 * Computes the Rigid Palm Anchor strictly from stable metacarpal/wrist bones
 * (`0.25*#0 + 0.30*#5 + 0.30*#9 + 0.15*#17`) so pinching or curling fingers
 * induces zero anchor shift.
 */
export function computeRigidPalmAnchor(
  landmarks: readonly HandLandmarkPoint[],
  opts?: { mirrorX?: boolean }
): NormalizedPoint2D {
  const wrist = landmarks[0];
  const indexMcp = landmarks[5];
  const middleMcp = landmarks[9];
  const pinkyMcp = landmarks[17];
  const rawX =
    HAND_PALM_ANCHOR_WEIGHTS.wrist * wrist.x +
    HAND_PALM_ANCHOR_WEIGHTS.indexMcp * indexMcp.x +
    HAND_PALM_ANCHOR_WEIGHTS.middleMcp * middleMcp.x +
    HAND_PALM_ANCHOR_WEIGHTS.pinkyMcp * pinkyMcp.x;
  const rawY =
    HAND_PALM_ANCHOR_WEIGHTS.wrist * wrist.y +
    HAND_PALM_ANCHOR_WEIGHTS.indexMcp * indexMcp.y +
    HAND_PALM_ANCHOR_WEIGHTS.middleMcp * middleMcp.y +
    HAND_PALM_ANCHOR_WEIGHTS.pinkyMcp * pinkyMcp.y;
  return {
    x: opts?.mirrorX ? 1 - rawX : rawX,
    y: rawY
  };
}

/** Wraps an angular delta cleanly into `(-π, +π]` to eliminate ±π discontinuity jumps. */
export function wrapAngleDeltaPi(deltaRad: number): number {
  if (!Number.isFinite(deltaRad)) return 0;
  let wrapped = (deltaRad + Math.PI) % (Math.PI * 2);
  if (wrapped <= 0) wrapped += Math.PI * 2;
  return wrapped - Math.PI;
}

/** Computes incremental two-palm line angle delta wrapped cleanly across `±π`. */
export function computeTwoPalmAngleDelta(
  prevP1: NormalizedPoint2D,
  prevP2: NormalizedPoint2D,
  currP1: NormalizedPoint2D,
  currP2: NormalizedPoint2D
): number {
  const prevAngle = Math.atan2(prevP2.y - prevP1.y, prevP2.x - prevP1.x);
  const currAngle = Math.atan2(currP2.y - currP1.y, currP2.x - currP1.x);
  return wrapAngleDeltaPi(currAngle - prevAngle);
}

/**
 * Symmetric logarithmic zoom delta (`Math.log(currentSpan / prevSpan)`):
 * spreading 2x and contracting 0.5x produce exact opposite magnitudes.
 */
export function computeSymmetricLogZoomDelta(
  prevSpan: number,
  currentSpan: number,
  minSpan = HAND_GESTURE_THRESHOLDS.spreadMinSpan
): number {
  if (!Number.isFinite(prevSpan) || !Number.isFinite(currentSpan)) return 0;
  const floor = Math.max(0.01, minSpan);
  const safePrev = Math.max(floor, prevSpan);
  const safeCurr = Math.max(floor, currentSpan);
  return Math.log(safeCurr / safePrev);
}

/** Applies symmetric multiplicative log-Z zoom distance clamped safely inside stage bounds. */
export function applyLogZoomDistance(
  currentDistance: number,
  logZoomStep: number,
  opts?: { minDist?: number; maxDist?: number }
): number {
  const minDist = Math.max(0.5, opts?.minDist ?? HAND_GLOBE_BOUNDS.minZoomDist);
  const maxDist = Math.max(minDist, opts?.maxDist ?? HAND_GLOBE_BOUNDS.maxZoomDist);
  const safeDist = Number.isFinite(currentDistance)
    ? currentDistance
    : HAND_GLOBE_BOUNDS.defaultZoomDist;
  const safeStep = Number.isFinite(logZoomStep) ? clamp(logZoomStep, -1.5, 1.5) : 0;
  return clamp(safeDist * Math.exp(safeStep), minDist, maxDist);
}

/** Clamps globe elevation pitch strictly below ±π/2 to guarantee zero gimbal flip. */
export function clampGlobePitch(
  pitchRad: number,
  maxPitchRad = HAND_GLOBE_BOUNDS.maxPitchRad
): number {
  const safeMax = clamp(
    Number.isFinite(maxPitchRad) ? Math.abs(maxPitchRad) : HAND_GLOBE_BOUNDS.maxPitchRad,
    0.2,
    Math.PI * 0.45
  );
  if (!Number.isFinite(pitchRad)) return 0;
  return clamp(pitchRad, -safeMax, safeMax);
}

/**
 * Clamps two-palm stage pan offsets strictly inside the active camera frustum
 * so the 3D Sovereign Core never escapes viewport visibility at any zoom depth.
 */
export function clampStagePanToFrustum(params: {
  panX: number;
  panY: number;
  cameraDistance: number;
  fovDeg: number;
  aspect: number;
  frustumFillFraction?: number;
}): { panX: number; panY: number; maxPanX: number; maxPanY: number } {
  const safeDist = Math.max(
    0.5,
    Number.isFinite(params.cameraDistance) ? params.cameraDistance : HAND_GLOBE_BOUNDS.defaultZoomDist
  );
  const safeFov = clamp(Number.isFinite(params.fovDeg) ? params.fovDeg : 52, 20, 90);
  const safeAspect = clamp(Number.isFinite(params.aspect) ? params.aspect : 16 / 9, 0.5, 3.0);
  const fill = clamp(params.frustumFillFraction ?? 0.36, 0.15, 0.52);
  const halfFrustumH = safeDist * Math.tan((safeFov * Math.PI) / 360);
  const halfFrustumW = halfFrustumH * safeAspect;
  const maxPanX = Math.min(HAND_GLOBE_BOUNDS.maxPanX, halfFrustumW * fill);
  const maxPanY = Math.min(HAND_GLOBE_BOUNDS.maxPanY, halfFrustumH * fill);
  return {
    panX: clamp(Number.isFinite(params.panX) ? params.panX : 0, -maxPanX, maxPanX),
    panY: clamp(Number.isFinite(params.panY) ? params.panY : 0, -maxPanY, maxPanY),
    maxPanX,
    maxPanY
  };
}

export function clampHandFpsCap(fpsCap: number): number {
  if (!Number.isFinite(fpsCap)) return HAND_DEFAULT_FPS_CAP;
  return clamp(Math.round(fpsCap), HAND_MIN_FPS_CAP, HAND_MAX_FPS_CAP);
}

export function computeFrameCadenceMs(fpsCap: number): number {
  return 1000 / clampHandFpsCap(fpsCap);
}

/**
 * Throttles webcam frame capture & worker dispatch strictly within 18-30 FPS (default 24 FPS)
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
 * Single-layer velocity-adaptive 1D One-Euro filter (Casiez et al., 2012) tuned for
 * sensor-rate pixel coordinates (`minCutoff: 1.6`, `beta: 0.004`, `dCutoff: 1.0`).
 * Must be invoked strictly once per fresh sensor sample using true inter-packet `dtSec`.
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
        : HAND_ONE_EURO_PIXEL_DEFAULTS.minCutoff;
    this.beta =
      opts?.beta !== undefined && Number.isFinite(opts.beta) && opts.beta >= 0
        ? opts.beta
        : HAND_ONE_EURO_PIXEL_DEFAULTS.beta;
    this.dCutoff =
      opts?.dCutoff !== undefined && Number.isFinite(opts.dCutoff) && opts.dCutoff > 0
        ? opts.dCutoff
        : HAND_ONE_EURO_PIXEL_DEFAULTS.dCutoff;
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

  public seed(value: number): void {
    if (!Number.isFinite(value)) return;
    this.initialized = true;
    this.xHat = value;
    this.dxHat = 0;
  }

  public getValue(): number {
    return this.xHat;
  }

  public getVelocity(): number {
    return this.dxHat;
  }

  public filter(value: number, dtSec: number): number {
    if (!Number.isFinite(value)) return this.xHat;
    if (!this.initialized) {
      this.initialized = true;
      this.xHat = value;
      this.dxHat = 0;
      return value;
    }
    const safeDt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / HAND_DEFAULT_FPS_CAP, 1 / 240, 0.25);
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
 * Single-layer velocity-adaptive 2D One-Euro filter operating directly in screen pixel space.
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

  public seed(x: number, y: number): void {
    this.filterX.seed(x);
    this.filterY.seed(y);
  }

  public getValue(): NormalizedPoint2D {
    return { x: this.filterX.getValue(), y: this.filterY.getValue() };
  }

  public getVelocity(): NormalizedPoint2D {
    return { x: this.filterX.getVelocity(), y: this.filterY.getVelocity() };
  }

  public filter(
    x: number,
    y: number,
    dtSec: number,
    bounds?: { minX: number; maxX: number; minY: number; maxY: number }
  ): NormalizedPoint2D {
    const fx = this.filterX.filter(x, dtSec);
    const fy = this.filterY.filter(y, dtSec);
    if (!bounds) {
      return { x: fx, y: fy };
    }
    return {
      x: clamp(fx, bounds.minX, bounds.maxX),
      y: clamp(fy, bounds.minY, bounds.maxY)
    };
  }
}

function smoothDampAxis(
  current: number,
  target: number,
  vel: number,
  smoothTime: number,
  dtSec: number
): { value: number; velocity: number } {
  const safeSmooth = Math.max(0.008, smoothTime);
  const omega = 2 / safeSmooth;
  const x = omega * dtSec;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (vel + omega * change) * dtSec;
  const nextVel = (vel - omega * temp) * exp;
  let nextVal = target + (change + temp) * exp;
  if ((target - current > 0) === (nextVal > target)) {
    nextVal = target;
    return { value: nextVal, velocity: 0 };
  }
  return { value: nextVal, velocity: nextVel };
}

export interface SensorDisplayFollowerStepInput {
  dtSec: number;
  viewportW: number;
  viewportH: number;
  normX: number;
  normY: number;
  sampleSeq?: number;
  sensorTimestampMs?: number;
  magnetize?: (x: number, y: number) => { x: number; y: number };
}

export interface SensorDisplayFollowerStepOutput {
  displayX: number;
  displayY: number;
  palmDisplayX: number;
  palmDisplayY: number;
  targetX: number;
  targetY: number;
  velX: number;
  velY: number;
  avgPacketIntervalSec: number;
  filteredFreshPacket: boolean;
}

/**
 * Decouples sensor-rate `OneEuroFilter2D` (runs strictly ONCE per fresh worker `RESULT` packet
 * using true inter-packet `sensorDtSec`) from a critically damped 60 FPS display follower
 * with bounded short-horizon lead (`<= 0.5 * avgPacketIntervalSec`) and smooth magnetism blend.
 */
export class SensorDisplayFollower2D {
  private readonly filter: OneEuroFilter2D;
  private hasSensorSample = false;
  private lastSampleSeq: number | null = null;
  private lastSensorTsMs = -Infinity;
  private lastRawNormX = 0.5;
  private lastRawNormY = 0.5;
  private targetX = 0;
  private targetY = 0;
  private sensorVelX = 0;
  private sensorVelY = 0;
  private avgPacketIntervalSec = 1 / HAND_DEFAULT_FPS_CAP;
  private elapsedSincePacketSec = 0;

  private hasDisplay = false;
  private displayX = 0;
  private displayY = 0;
  private displayVelX = 0;
  private displayVelY = 0;
  private palmDisplayX = 0;
  private palmDisplayY = 0;
  private palmDisplayVelX = 0;
  private palmDisplayVelY = 0;
  private lastViewportW = 0;
  private lastViewportH = 0;
  private filterInvocations = 0;

  constructor(opts?: OneEuroFilterOptions) {
    this.filter = new OneEuroFilter2D(opts);
  }

  public reset(): void {
    this.filter.reset();
    this.hasSensorSample = false;
    this.lastSampleSeq = null;
    this.lastSensorTsMs = -Infinity;
    this.lastRawNormX = 0.5;
    this.lastRawNormY = 0.5;
    this.targetX = 0;
    this.targetY = 0;
    this.sensorVelX = 0;
    this.sensorVelY = 0;
    this.avgPacketIntervalSec = 1 / HAND_DEFAULT_FPS_CAP;
    this.elapsedSincePacketSec = 0;
    this.hasDisplay = false;
    this.displayX = 0;
    this.displayY = 0;
    this.displayVelX = 0;
    this.displayVelY = 0;
    this.palmDisplayX = 0;
    this.palmDisplayY = 0;
    this.palmDisplayVelX = 0;
    this.palmDisplayVelY = 0;
    this.lastViewportW = 0;
    this.lastViewportH = 0;
    this.filterInvocations = 0;
  }

  public getFilterInvocationCount(): number {
    return this.filterInvocations;
  }

  public getAvgPacketIntervalSec(): number {
    return this.avgPacketIntervalSec;
  }

  public snapDisplayTo(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.hasDisplay = true;
    this.displayX = x;
    this.displayY = y;
    this.displayVelX = 0;
    this.displayVelY = 0;
  }

  public step(input: SensorDisplayFollowerStepInput): SensorDisplayFollowerStepOutput {
    const safeW = Math.max(1, Number.isFinite(input.viewportW) ? input.viewportW : 1280);
    const safeH = Math.max(1, Number.isFinite(input.viewportH) ? input.viewportH : 720);
    const safeRafDt = clamp(Number.isFinite(input.dtSec) ? input.dtSec : 1 / 60, 1 / 240, 0.06);
    const normX = clamp(Number.isFinite(input.normX) ? input.normX : 0.5, 0, 1);
    const normY = clamp(Number.isFinite(input.normY) ? input.normY : 0.5, 0, 1);

    if (
      this.hasDisplay &&
      this.lastViewportW > 0 &&
      this.lastViewportH > 0 &&
      (this.lastViewportW !== safeW || this.lastViewportH !== safeH)
    ) {
      const sx = safeW / this.lastViewportW;
      const sy = safeH / this.lastViewportH;
      this.targetX = clamp(this.targetX * sx, 0, safeW);
      this.targetY = clamp(this.targetY * sy, 0, safeH);
      this.displayX = clamp(this.displayX * sx, 0, safeW);
      this.displayY = clamp(this.displayY * sy, 0, safeH);
      this.palmDisplayX = clamp(this.palmDisplayX * sx, 0, safeW);
      this.palmDisplayY = clamp(this.palmDisplayY * sy, 0, safeH);
      this.filter.seed(this.targetX, this.targetY);
    }
    this.lastViewportW = safeW;
    this.lastViewportH = safeH;

    let isFreshPacket = false;
    if (!this.hasSensorSample) {
      isFreshPacket = true;
    } else if (input.sampleSeq !== undefined) {
      isFreshPacket = input.sampleSeq !== this.lastSampleSeq;
    } else if (
      input.sensorTimestampMs !== undefined &&
      Number.isFinite(input.sensorTimestampMs)
    ) {
      isFreshPacket = input.sensorTimestampMs !== this.lastSensorTsMs;
    } else {
      isFreshPacket =
        Math.abs(normX - this.lastRawNormX) > 1e-7 || Math.abs(normY - this.lastRawNormY) > 1e-7;
    }

    if (isFreshPacket) {
      let sensorDtSec = this.avgPacketIntervalSec;
      if (
        this.hasSensorSample &&
        input.sensorTimestampMs !== undefined &&
        Number.isFinite(input.sensorTimestampMs) &&
        this.lastSensorTsMs >= 0
      ) {
        const rawSensorDt = (input.sensorTimestampMs - this.lastSensorTsMs) / 1000;
        if (rawSensorDt > 0) {
          sensorDtSec = clamp(rawSensorDt, 1 / 60, 0.25);
          if (rawSensorDt >= 0.015 && rawSensorDt <= 0.16) {
            const cadenceBlend = this.filterInvocations <= 3 ? 0.55 : 0.22;
            this.avgPacketIntervalSec = clamp(
              this.avgPacketIntervalSec * (1 - cadenceBlend) + sensorDtSec * cadenceBlend,
              1 / 30,
              0.14
            );
          }
        }
      } else if (this.hasSensorSample) {
        const rawElapsed = this.elapsedSincePacketSec + safeRafDt;
        sensorDtSec = clamp(rawElapsed, 1 / 60, 0.25);
        if (rawElapsed >= 0.015 && rawElapsed <= 0.16) {
          const cadenceBlend = this.filterInvocations <= 3 ? 0.55 : 0.22;
          this.avgPacketIntervalSec = clamp(
            this.avgPacketIntervalSec * (1 - cadenceBlend) + sensorDtSec * cadenceBlend,
            1 / 30,
            0.14
          );
        }
      }

      const rawPxX = normX * safeW;
      const rawPxY = normY * safeH;
      const filtered = this.filter.filter(rawPxX, rawPxY, sensorDtSec, {
        minX: 0,
        maxX: safeW,
        minY: 0,
        maxY: safeH
      });
      this.filterInvocations++;
      this.targetX = filtered.x;
      this.targetY = filtered.y;
      const vel = this.filter.getVelocity();
      this.sensorVelX = vel.x;
      this.sensorVelY = vel.y;
      this.hasSensorSample = true;
      this.lastSampleSeq = input.sampleSeq ?? null;
      if (input.sensorTimestampMs !== undefined && Number.isFinite(input.sensorTimestampMs)) {
        this.lastSensorTsMs = input.sensorTimestampMs;
      }
      this.lastRawNormX = normX;
      this.lastRawNormY = normY;
      this.elapsedSincePacketSec = 0;
    } else {
      this.elapsedSincePacketSec = Math.min(
        this.elapsedSincePacketSec + safeRafDt,
        this.avgPacketIntervalSec * 1.5
      );
      if (this.elapsedSincePacketSec > this.avgPacketIntervalSec * 0.6) {
        const velDecay = Math.exp(-10 * safeRafDt);
        this.sensorVelX *= velDecay;
        this.sensorVelY *= velDecay;
      }
    }

    // Bounded short-horizon lead (<= 0.45 * avgPacketIntervalSec, radial cap 28px)
    const leadHorizonSec = Math.min(this.elapsedSincePacketSec, 0.45 * this.avgPacketIntervalSec);
    const rawLeadX = this.sensorVelX * (leadHorizonSec * 0.45);
    const rawLeadY = this.sensorVelY * (leadHorizonSec * 0.45);
    const leadMag = Math.hypot(rawLeadX, rawLeadY);
    const leadScale = leadMag > 28 ? 28 / leadMag : 1;
    const unmagnetizedGoalX = clamp(this.targetX + rawLeadX * leadScale, 0, safeW);
    const unmagnetizedGoalY = clamp(this.targetY + rawLeadY * leadScale, 0, safeH);

    // Blend soft orbital magnetism inside the 60 FPS display follower (zero post-filter snap)
    const magnetized = input.magnetize
      ? input.magnetize(unmagnetizedGoalX, unmagnetizedGoalY)
      : { x: unmagnetizedGoalX, y: unmagnetizedGoalY };
    const displayGoalX = clamp(
      Number.isFinite(magnetized.x) ? magnetized.x : unmagnetizedGoalX,
      0,
      safeW
    );
    const displayGoalY = clamp(
      Number.isFinite(magnetized.y) ? magnetized.y : unmagnetizedGoalY,
      0,
      safeH
    );

    if (!this.hasDisplay) {
      this.hasDisplay = true;
      this.displayX = displayGoalX;
      this.displayY = displayGoalY;
      this.displayVelX = 0;
      this.displayVelY = 0;
      this.palmDisplayX = unmagnetizedGoalX;
      this.palmDisplayY = unmagnetizedGoalY;
      this.palmDisplayVelX = 0;
      this.palmDisplayVelY = 0;
    } else {
      const smoothTime = clamp(this.avgPacketIntervalSec * 0.9, 0.032, 0.092);
      const nextX = smoothDampAxis(
        this.displayX,
        displayGoalX,
        this.displayVelX,
        smoothTime,
        safeRafDt
      );
      const nextY = smoothDampAxis(
        this.displayY,
        displayGoalY,
        this.displayVelY,
        smoothTime,
        safeRafDt
      );
      this.displayX = clamp(nextX.value, 0, safeW);
      this.displayY = clamp(nextY.value, 0, safeH);
      this.displayVelX = nextX.velocity;
      this.displayVelY = nextY.velocity;

      const nextPalmX = smoothDampAxis(
        this.palmDisplayX,
        unmagnetizedGoalX,
        this.palmDisplayVelX,
        smoothTime,
        safeRafDt
      );
      const nextPalmY = smoothDampAxis(
        this.palmDisplayY,
        unmagnetizedGoalY,
        this.palmDisplayVelY,
        smoothTime,
        safeRafDt
      );
      this.palmDisplayX = clamp(nextPalmX.value, 0, safeW);
      this.palmDisplayY = clamp(nextPalmY.value, 0, safeH);
      this.palmDisplayVelX = nextPalmX.velocity;
      this.palmDisplayVelY = nextPalmY.velocity;
    }

    return {
      displayX: this.displayX,
      displayY: this.displayY,
      palmDisplayX: this.palmDisplayX,
      palmDisplayY: this.palmDisplayY,
      targetX: this.targetX,
      targetY: this.targetY,
      velX: this.sensorVelX,
      velY: this.sensorVelY,
      avgPacketIntervalSec: this.avgPacketIntervalSec,
      filteredFreshPacket: isFreshPacket
    };
  }
}

function computeRingPercentile(values: readonly number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(percentile * sorted.length) - 1)
  );
  return Number(sorted[idx].toFixed(1));
}

/**
 * Lightweight bounded non-biometric runtime performance tracker for MediaPipe worker
 * throughput and 60 FPS RAF frame timing (strictly zero coordinates/landmarks/frames).
 */
export class HandPerfTracker {
  private readonly maxSamples: number;
  private activeDelegate: HandLandmarkerDelegate | null = null;
  private numHands: 1 | 2 = HAND_DEFAULT_NUM_HANDS;
  private inferenceSamplesMs: number[] = [];
  private workerResultTimestampsMs: number[] = [];
  private rafDtSamplesMs: number[] = [];
  private rejectCount = 0;

  constructor(maxSamples = 60) {
    this.maxSamples = Math.max(8, Math.round(maxSamples));
  }

  public setDelegate(delegate: HandLandmarkerDelegate | null): void {
    this.activeDelegate = delegate;
  }

  public setNumHands(numHands: 1 | 2): void {
    this.numHands = numHands === 2 ? 2 : 1;
  }

  public getNumHands(): 1 | 2 {
    return this.numHands;
  }

  public recordWorkerResult(inferenceMs: number, nowMs: number, rejectedDelta = 0): void {
    if (Number.isFinite(inferenceMs) && inferenceMs >= 0) {
      this.inferenceSamplesMs.push(inferenceMs);
      if (this.inferenceSamplesMs.length > this.maxSamples) {
        this.inferenceSamplesMs.shift();
      }
    }
    if (Number.isFinite(nowMs) && nowMs >= 0) {
      this.workerResultTimestampsMs.push(nowMs);
      if (this.workerResultTimestampsMs.length > this.maxSamples) {
        this.workerResultTimestampsMs.shift();
      }
    }
    if (Number.isFinite(rejectedDelta) && rejectedDelta > 0) {
      this.rejectCount += Math.round(rejectedDelta);
    }
  }

  public recordRafDtMs(dtMs: number): void {
    if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > 500) return;
    this.rafDtSamplesMs.push(dtMs);
    if (this.rafDtSamplesMs.length > this.maxSamples) {
      this.rafDtSamplesMs.shift();
    }
  }

  public resetSession(): void {
    this.activeDelegate = null;
    this.inferenceSamplesMs = [];
    this.workerResultTimestampsMs = [];
    this.rejectCount = 0;
  }

  public getSummary(nowMs?: number): HandPerfTelemetrySummary {
    let workerHz = 0;
    const tsCount = this.workerResultTimestampsMs.length;
    if (tsCount >= 2) {
      const firstTs = this.workerResultTimestampsMs[0];
      const lastTs = this.workerResultTimestampsMs[tsCount - 1];
      const stale = nowMs !== undefined && Number.isFinite(nowMs) && nowMs - lastTs > 1500;
      const spanSec = (lastTs - firstTs) / 1000;
      if (!stale && spanSec > 0.02) {
        workerHz = Number(((tsCount - 1) / spanSec).toFixed(1));
      }
    }

    return {
      activeDelegate: this.activeDelegate,
      numHands: this.numHands,
      inferenceMsP50: computeRingPercentile(this.inferenceSamplesMs, 0.5),
      inferenceMsP95: computeRingPercentile(this.inferenceSamplesMs, 0.95),
      workerHz,
      rafDtP95: computeRingPercentile(this.rafDtSamplesMs, 0.95),
      rejectCount: this.rejectCount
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
 * implausible `worldLandmarks` palm widths, and low handedness scores.
 * Once a hand is locked (`opts.locked === true`), relaxes foreshortened palm triangle
 * and noisy `worldPalmWidthM` hard rejections to eliminate mid-motion dropout flicker.
 */
export function validateHandAnatomy(
  landmarks: readonly HandLandmarkPoint[],
  opts?: {
    worldLandmarks?: readonly HandLandmarkPoint[];
    handedness?: HandednessInfo | null;
    minHandednessScore?: number;
    locked?: boolean;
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

  const locked = Boolean(opts?.locked);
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

  const minAreaNorm = locked
    ? HAND_ANATOMY_LIMITS.lockedMinPalmTriangleAreaNorm
    : HAND_ANATOMY_LIMITS.minPalmTriangleAreaNorm;
  const minEdgeRatio = locked
    ? HAND_ANATOMY_LIMITS.lockedMinPalmTriangleEdgeRatio
    : HAND_ANATOMY_LIMITS.minPalmTriangleEdgeRatio;
  const minKnuckleRatio = locked
    ? HAND_ANATOMY_LIMITS.lockedMinKnuckleSpanRatio
    : HAND_ANATOMY_LIMITS.minKnuckleSpanRatio;
  const maxLegAsym = locked
    ? HAND_ANATOMY_LIMITS.lockedMaxWristLegAsymmetry
    : HAND_ANATOMY_LIMITS.maxWristLegAsymmetry;

  if (
    areaNorm < minAreaNorm ||
    edgeRatio < minEdgeRatio ||
    knuckleRatio < minKnuckleRatio ||
    knuckleRatio > HAND_ANATOMY_LIMITS.maxKnuckleSpanRatio ||
    legAsymmetry > maxLegAsym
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
    const minWorldW = locked
      ? HAND_ANATOMY_LIMITS.lockedMinWorldPalmWidthM
      : HAND_ANATOMY_LIMITS.minWorldPalmWidthM;
    const maxWorldW = locked
      ? HAND_ANATOMY_LIMITS.lockedMaxWorldPalmWidthM
      : HAND_ANATOMY_LIMITS.maxWorldPalmWidthM;
    if (
      !Number.isFinite(worldPalmWidthM) ||
      worldPalmWidthM < minWorldW ||
      worldPalmWidthM > maxWorldW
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
    mirrorX?: boolean;
    locked?: boolean;
  }
): HandMetrics | null {
  const anatomy = validateHandAnatomy(landmarks, opts);
  if (!anatomy.valid) return null;

  const wrist = landmarks[0];
  const thumbTip = landmarks[4];
  const indexMcp = landmarks[5];
  const indexTip = landmarks[8];
  const middlePip = landmarks[10];

  const palmScale = anatomy.rawPalmScale;
  // Unmirrored Rigid Palm Anchor used for internal landmark distances; mirrored output used for spatial cursor/gestures
  const rawAnchor = computeRigidPalmAnchor(landmarks, { mirrorX: false });
  const palmAnchorX = opts?.mirrorX ? 1 - rawAnchor.x : rawAnchor.x;
  const palmAnchorY = rawAnchor.y;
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

    const tipToPalmNorm = dist2D(tip.x, tip.y, rawAnchor.x, rawAnchor.y) / palmScale;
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
      tipToPalmNorm <= 0.7 ||
      tipToMcpNorm < 0.56 ||
      tipToWrist < pipToWrist * 1.06 ||
      (has3D && cosBend < 0.2 && tipToPalmNorm <= 0.92);

    if (curled) {
      curledCount++;
      if (i > 0) nonIndexCurledCount++;
    }
  }

  const meanFourTipPalmNorm = fourTipPalmSum * 0.25;
  const meanNonIndexPalmNorm = nonIndexPalmSum / 3;

  const thumbToIndexMcp = dist2D(thumbTip.x, thumbTip.y, indexMcp.x, indexMcp.y) / palmScale;
  const thumbToMiddlePip = dist2D(thumbTip.x, thumbTip.y, middlePip.x, middlePip.y) / palmScale;
  const thumbToPalmNorm = dist2D(thumbTip.x, thumbTip.y, rawAnchor.x, rawAnchor.y) / palmScale;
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
    palmAnchorX,
    palmAnchorY,
    palmCenterX: palmAnchorX,
    palmCenterY: palmAnchorY,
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
    hasAnchor: false
  };
}

function resetSlot(slot: HandSlotState): void {
  slot.confirmed = false;
  slot.pendingFrames = 0;
  slot.hasAnchor = false;
}

interface ConfirmedPrimarySnapshot {
  cursor: NormalizedPoint2D;
  skeleton: NormalizedHandSkeleton;
  pointingZone: HandPointingZone;
  pinchRatio: number;
  rawPinchRatio: number;
  prePinchActive: boolean;
}

/**
 * Pure deterministic state machine converting raw MediaPipe hand landmarks into strictly
 * prioritized spatial channels (`Two-Hand Explore > Fist Spin/Grab > Pinch Tap/Drag > Hover/Recenter/Swipe`)
 * anchored strictly to the Rigid Palm Anchor (`0.25*#0 + 0.30*#5 + 0.30*#9 + 0.15*#17`) with
 * horizontal mirroring, Sub-Box remapping, 3-layer anatomy validation (relaxed once locked),
 * fast 2-frame entry confirmation, 140ms tracking dropout grace, 25ms Fist entry debounce,
 * 160ms Fist occlusion grace, symmetric Log-Z spread, and ±π-wrapped two-palm angle.
 * Emits unfiltered Sub-Box cursor coordinates so the sensor-rate One-Euro filter + 60 FPS display
 * follower run cleanly on the main thread.
 */
export class HandGestureEngine {
  private readonly entryConfirmFrames: number;
  private readonly mirrorX: boolean;
  private readonly primarySlot: HandSlotState = createEmptySlot();
  private readonly secondarySlot: HandSlotState = createEmptySlot();
  private readonly candidateScratch: ValidatedHandCandidate[] = [];

  private prePinchActive = false;
  private pinchActive = false;
  private prevPinchAnchor: { x: number; y: number } | null = null;

  private spreadActive = false;
  private prevSpreadSpan: number | null = null;
  private prevSpreadMid: { x: number; y: number } | null = null;
  private prevSpreadAngle: number | null = null;

  private swipeHistory: SwipeSample[] = [];
  private swipeCooldownUntilMs = -Infinity;

  private fistPendingSinceMs = -Infinity;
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
  private primaryMissingSinceMs: number | null = null;
  private primaryInGrace = false;
  private lastConfirmedPrimary: ConfirmedPrimarySnapshot | null = null;
  private secondaryMissingSinceMs: number | null = null;
  private secondaryInGrace = false;
  private lastConfirmedSecondaryCursor: NormalizedPoint2D | null = null;
  private lastConfirmedSecondarySkeleton: NormalizedHandSkeleton | null = null;
  private rejectedCount = 0;

  constructor(opts?: { entryConfirmFrames?: number; mirrorX?: boolean }) {
    this.entryConfirmFrames =
      opts?.entryConfirmFrames !== undefined && Number.isFinite(opts.entryConfirmFrames)
        ? Math.max(1, Math.round(opts.entryConfirmFrames))
        : HAND_ANATOMY_LIMITS.entryConfirmFrames;
    this.mirrorX = opts?.mirrorX ?? true;
  }

  public consumeRejectedCount(): number {
    const out = this.rejectedCount;
    this.rejectedCount = 0;
    return out;
  }

  public getRejectedCount(): number {
    return this.rejectedCount;
  }

  public reset(): void {
    resetSlot(this.primarySlot);
    resetSlot(this.secondarySlot);
    this.candidateScratch.length = 0;
    this.prePinchActive = false;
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
    this.primaryMissingSinceMs = null;
    this.primaryInGrace = false;
    this.lastConfirmedPrimary = null;
    this.secondaryMissingSinceMs = null;
    this.secondaryInGrace = false;
    this.lastConfirmedSecondaryCursor = null;
    this.lastConfirmedSecondarySkeleton = null;
    this.rejectedCount = 0;
  }

  private clearPinch(safeNow?: number): void {
    if (this.pinchActive && safeNow !== undefined) {
      this.swipeCooldownUntilMs = Math.max(
        this.swipeCooldownUntilMs,
        safeNow + HAND_PINCH_INTERACTION_THRESHOLDS.postPinchSwipeSuppressMs
      );
    }
    this.prePinchActive = false;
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
    this.fistPendingSinceMs = -Infinity;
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
    const cx = candidate.metrics.palmAnchorX;
    const cy = candidate.metrics.palmAnchorY;

    if (allowImmediateGraceConfirm) {
      slot.confirmed = true;
      slot.pendingFrames = this.entryConfirmFrames;
      slot.anchorX = cx;
      slot.anchorY = cy;
      slot.hasAnchor = true;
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
    }

    if (slot.pendingFrames >= this.entryConfirmFrames) {
      slot.confirmed = true;
      return true;
    }
    return false;
  }

  private isNearConfirmedSlot(lm: readonly HandLandmarkPoint[]): boolean {
    if (!Array.isArray(lm) || lm.length < 21) return false;
    const p0 = lm[0];
    const p5 = lm[5];
    const p9 = lm[9];
    const p17 = lm[17];
    if (
      !p0 ||
      !p5 ||
      !p9 ||
      !p17 ||
      !Number.isFinite(p0.x) ||
      !Number.isFinite(p0.y) ||
      !Number.isFinite(p5.x) ||
      !Number.isFinite(p5.y) ||
      !Number.isFinite(p9.x) ||
      !Number.isFinite(p9.y) ||
      !Number.isFinite(p17.x) ||
      !Number.isFinite(p17.y)
    ) {
      return false;
    }
    const anchor = computeRigidPalmAnchor(lm, { mirrorX: this.mirrorX });
    const radius = HAND_ANATOMY_LIMITS.entryMaxMoveRadius * 1.5;
    if (
      this.primarySlot.confirmed &&
      this.primarySlot.hasAnchor &&
      dist2D(anchor.x, anchor.y, this.primarySlot.anchorX, this.primarySlot.anchorY) <= radius
    ) {
      return true;
    }
    if (
      this.secondarySlot.confirmed &&
      this.secondarySlot.hasAnchor &&
      dist2D(anchor.x, anchor.y, this.secondarySlot.anchorX, this.secondarySlot.anchorY) <= radius
    ) {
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
      let metrics = computeHandMetrics(lm, {
        worldLandmarks: worldLm,
        handedness,
        mirrorX: this.mirrorX,
        locked: false
      });
      if (!metrics && this.isNearConfirmedSlot(lm)) {
        metrics = computeHandMetrics(lm, {
          worldLandmarks: worldLm,
          handedness,
          mirrorX: this.mirrorX,
          locked: true
        });
      }
      if (!metrics) {
        this.rejectedCount++;
        continue;
      }
      const skeleton = normalizeHandSkeleton(lm, { mirrorX: this.mirrorX });
      if (!skeleton) {
        this.rejectedCount++;
        continue;
      }
      this.candidateScratch.push({
        index: i,
        metrics,
        skeleton,
        handedness
      });
    }
  }

  private makePrimaryGraceFrame(safeNow: number): HandGestureFrameWithTelemetry {
    const held = this.lastConfirmedPrimary;
    const isFist = this.fistActive;
    const isPinch = !isFist && this.pinchActive;
    const activeGesture: HandGestureKind = isFist ? 'FIST' : isPinch ? 'PINCH' : 'NONE';
    return {
      timestampMs: safeNow,
      handCount: 1,
      activeGesture,
      pinchDeltaX: 0,
      pinchDeltaY: 0,
      spreadDelta: 0,
      swipeEvent: null,
      fistDwellProgress: isFist
        ? this.fistDragging
          ? 0
          : this.fistLatched
            ? 1
            : Number(clamp(this.fistDwellMs / HAND_GESTURE_THRESHOLDS.fistDwellMs, 0, 1).toFixed(3))
        : 0,
      fistTriggered: false,
      pointingZone: held?.pointingZone ?? 'NONE',
      fistDragging: isFist ? this.fistDragging : false,
      fistDragDeltaX: 0,
      fistDragDeltaY: 0,
      fistReleased: false,
      fistStationaryMs: isFist ? Math.round(this.fistStationaryMs) : 0,
      fistOcclusionGracing: isFist,
      twoHandPanDeltaX: 0,
      twoHandPanDeltaY: 0,
      twoHandTiltDelta: 0,
      recenterDwellProgress: 0,
      recenterTriggered: false,
      telemetry: {
        handsDetected: 1,
        primaryCursor: held ? { x: held.cursor.x, y: held.cursor.y } : null,
        secondaryCursor: null,
        pinchRatio: isFist ? 0 : held?.pinchRatio ?? 0,
        rawPinchRatio: isFist ? 1.2 : held?.rawPinchRatio ?? 1.2,
        prePinchActive: isFist ? false : held?.prePinchActive ?? false,
        skeletons: held ? [held.skeleton] : []
      }
    };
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
      fistDwellProgress: gracing
        ? this.fistLatched
          ? 1
          : clamp(this.fistDwellMs / HAND_GESTURE_THRESHOLDS.fistDwellMs, 0, 1)
        : 0,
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
        rawPinchRatio: 1.2,
        prePinchActive: false,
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
    this.lastFrameMs = safeNow;

    this.collectCandidates(hands, metadata);

    // Match primary candidate (nearest to existing primary slot Rigid Palm Anchor when available)
    let primaryCand: ValidatedHandCandidate | null = null;
    const primaryMinHandedness = this.primarySlot.confirmed
      ? HAND_ANATOMY_LIMITS.handednessLockedPrimaryMin
      : HAND_ANATOMY_LIMITS.handednessEntryMin;

    let bestPrimaryDist = Infinity;
    let handednessRejected = 0;
    for (let i = 0; i < this.candidateScratch.length; i++) {
      const c = this.candidateScratch[i];
      const hScore = c.handedness?.score;
      if (hScore !== undefined && Number.isFinite(hScore) && hScore < primaryMinHandedness) {
        handednessRejected++;
        continue;
      }
      const dist = this.primarySlot.hasAnchor
        ? dist2D(
            c.metrics.palmAnchorX,
            c.metrics.palmAnchorY,
            this.primarySlot.anchorX,
            this.primarySlot.anchorY
          )
        : i;
      if (dist < bestPrimaryDist) {
        bestPrimaryDist = dist;
        primaryCand = c;
      }
    }
    if (!primaryCand && handednessRejected > 0) {
      this.rejectedCount += handednessRejected;
    }

    // 140ms tracking dropout grace (160ms for active Fist drag): never wipe confirmed slot,
    // hide cursor, or cancel active gestures on a 1-2 frame transient landmark miss.
    if (!primaryCand) {
      if (this.primarySlot.confirmed) {
        if (this.primaryMissingSinceMs === null) {
          this.primaryMissingSinceMs = safeNow;
        }
        const missingMs = Math.max(0, safeNow - this.primaryMissingSinceMs);
        const maxGraceMs =
          this.fistActive && this.fistDragging
            ? HAND_GESTURE_THRESHOLDS.fistOcclusionGraceMs
            : HAND_GESTURE_THRESHOLDS.trackingDropoutGraceMs;

        if (missingMs <= maxGraceMs) {
          this.primaryInGrace = true;
          this.clearSpread();
          this.swipeHistory = [];
          if (this.fistActive && this.fistGraceUntilMs < 0) {
            this.fistGraceUntilMs = safeNow + maxGraceMs;
            if (this.prevFistAnchor) {
              this.fistGraceAnchor = { x: this.prevFistAnchor.x, y: this.prevFistAnchor.y };
            }
          }
          return this.makePrimaryGraceFrame(safeNow);
        }

        // Grace window expired -> cleanly wipe confirmed tracking & gestures
        const wasFistActive = this.fistActive;
        resetSlot(this.primarySlot);
        resetSlot(this.secondarySlot);
        this.primaryMissingSinceMs = null;
        this.primaryInGrace = false;
        this.lastConfirmedPrimary = null;
        this.secondaryMissingSinceMs = null;
        this.secondaryInGrace = false;
        this.lastConfirmedSecondaryCursor = null;
        this.lastConfirmedSecondarySkeleton = null;
        this.clearPinch(safeNow);
        this.clearSpread();
        this.clearOpenFive(true);
        this.swipeHistory = [];
        this.clearFistState(true);
        this.handLostSinceMs = safeNow;
        if (wasFistActive) {
          this.swipeCooldownUntilMs = Math.max(
            this.swipeCooldownUntilMs,
            safeNow + HAND_GESTURE_THRESHOLDS.postFistSwipeSuppressMs
          );
        }
        return this.makeEmptyFrame(safeNow, { fistReleased: wasFistActive });
      }

      // Unconfirmed pending slot -> reset immediately without flicker
      resetSlot(this.primarySlot);
      resetSlot(this.secondarySlot);
      this.primaryMissingSinceMs = null;
      this.primaryInGrace = false;
      this.lastConfirmedPrimary = null;
      this.clearPinch(safeNow);
      this.clearSpread();
      this.clearOpenFive(true);
      this.swipeHistory = [];
      if (this.handLostSinceMs === null) {
        this.handLostSinceMs = safeNow;
      }
      return this.makeEmptyFrame(safeNow);
    }

    const resumedPrimaryFromGrace = this.primaryInGrace;
    this.primaryMissingSinceMs = null;
    this.primaryInGrace = false;

    // Allow 160ms drag-occlusion recovery if primary fist returns within entry radius
    const withinDragGrace =
      this.fistActive &&
      this.fistDragging &&
      this.fistGraceAnchor !== null &&
      safeNow <= this.fistGraceUntilMs;
    const canGraceConfirmPrimary =
      resumedPrimaryFromGrace ||
      (withinDragGrace &&
        primaryCand.metrics.isFistHold &&
        dist2D(
          primaryCand.metrics.palmAnchorX,
          primaryCand.metrics.palmAnchorY,
          this.fistGraceAnchor!.x,
          this.fistGraceAnchor!.y
        ) <= HAND_ANATOMY_LIMITS.entryMaxMoveRadius);

    const primaryConfirmed = this.advanceSlot(
      this.primarySlot,
      primaryCand,
      canGraceConfirmPrimary
    );

    // Match secondary candidate in parallel so 2-hand entry confirms cleanly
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
            palmCenterX: primaryCand.metrics.palmAnchorX,
            palmCenterY: primaryCand.metrics.palmAnchorY,
            palmScale: primaryCand.metrics.palmScale,
            handedness: primaryCand.handedness
          },
          {
            palmCenterX: c.metrics.palmAnchorX,
            palmCenterY: c.metrics.palmAnchorY,
            palmScale: c.metrics.palmScale,
            handedness: c.handedness
          }
        )
      ) {
        continue;
      }
      const dist = this.secondarySlot.hasAnchor
        ? dist2D(
            c.metrics.palmAnchorX,
            c.metrics.palmAnchorY,
            this.secondarySlot.anchorX,
            this.secondarySlot.anchorY
          )
        : i;
      if (dist < bestSecDist) {
        bestSecDist = dist;
        secondaryCand = c;
      }
    }

    let secondaryConfirmed = false;
    let secondaryGracing = false;
    let resumedSecondaryFromGrace = false;
    if (secondaryCand) {
      resumedSecondaryFromGrace = this.secondaryInGrace;
      this.secondaryMissingSinceMs = null;
      this.secondaryInGrace = false;
      secondaryConfirmed = this.advanceSlot(
        this.secondarySlot,
        secondaryCand,
        resumedSecondaryFromGrace
      );
    } else if (this.secondarySlot.confirmed) {
      if (this.secondaryMissingSinceMs === null) {
        this.secondaryMissingSinceMs = safeNow;
      }
      if (safeNow - this.secondaryMissingSinceMs <= HAND_GESTURE_THRESHOLDS.trackingDropoutGraceMs) {
        this.secondaryInGrace = true;
        secondaryGracing = true;
        secondaryConfirmed = true;
      } else {
        resetSlot(this.secondarySlot);
        this.secondaryMissingSinceMs = null;
        this.secondaryInGrace = false;
        this.lastConfirmedSecondaryCursor = null;
        this.lastConfirmedSecondarySkeleton = null;
      }
    } else {
      resetSlot(this.secondarySlot);
      this.secondaryMissingSinceMs = null;
      this.secondaryInGrace = false;
      this.lastConfirmedSecondaryCursor = null;
      this.lastConfirmedSecondarySkeleton = null;
    }

    if (!primaryConfirmed) {
      this.clearPinch(safeNow);
      this.clearSpread();
      this.clearOpenFive(true);
      this.swipeHistory = [];
      return this.makeEmptyFrame(safeNow);
    }

    if (resumedPrimaryFromGrace) {
      // Zero jump delta after brief tracking dropout grace recovery
      this.swipeHistory = [];
      if (this.prevFistAnchor) {
        this.prevFistAnchor = {
          x: primaryCand.metrics.palmAnchorX,
          y: primaryCand.metrics.palmAnchorY
        };
      }
      if (this.prevPinchAnchor) {
        this.prevPinchAnchor = {
          x: primaryCand.metrics.palmAnchorX,
          y: primaryCand.metrics.palmAnchorY
        };
      }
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
    // Unfiltered Sub-Box-remapped Rigid Palm Anchor (already mirrored when this.mirrorX=true)
    const primaryCursor = mapHandCursorPoint(primary.palmAnchorX, primary.palmAnchorY, {
      mirrorX: false
    });

    let secondaryCursor: NormalizedPoint2D | null = null;
    if (secondaryCand && secondaryConfirmed) {
      const sec = secondaryCand.metrics;
      secondaryCursor = mapHandCursorPoint(sec.palmAnchorX, sec.palmAnchorY, { mirrorX: false });
      this.lastConfirmedSecondaryCursor = secondaryCursor;
      this.lastConfirmedSecondarySkeleton = secondaryCand.skeleton;
    } else if (secondaryGracing && this.lastConfirmedSecondaryCursor) {
      secondaryCursor = { ...this.lastConfirmedSecondaryCursor };
    }

    const skeletons: NormalizedHandSkeleton[] =
      secondaryCand && secondaryConfirmed
        ? [primaryCand.skeleton, secondaryCand.skeleton]
        : secondaryGracing && this.lastConfirmedSecondarySkeleton
          ? [primaryCand.skeleton, this.lastConfirmedSecondarySkeleton]
          : [primaryCand.skeleton];

    const handsDetected: 1 | 2 = secondaryConfirmed && secondaryCursor !== null ? 2 : 1;
    const rawPinchRatio =
      handsDetected === 2 || primary.isFistAnatomyDominant ? 1.2 : primary.pinchRatio;

    if (handsDetected === 2 || primary.isFistAnatomyDominant) {
      this.prePinchActive = false;
    } else if (!this.prePinchActive && rawPinchRatio < HAND_GESTURE_THRESHOLDS.prePinchEnterRatio) {
      this.prePinchActive = true;
    } else if (this.prePinchActive && rawPinchRatio >= HAND_GESTURE_THRESHOLDS.prePinchExitRatio) {
      this.prePinchActive = false;
    }

    const telemetry: HandTrackingTelemetry = {
      handsDetected,
      primaryCursor,
      secondaryCursor,
      pinchRatio:
        handsDetected === 2 || primary.isFistAnatomyDominant
          ? 0
          : computePinchProximity(primary.pinchRatio),
      rawPinchRatio,
      prePinchActive: this.prePinchActive,
      skeletons
    };

    const pointingZone = classifyPointingZone(primary.palmAnchorX, primary.palmAnchorY);
    this.lastConfirmedPrimary = {
      cursor: { x: primaryCursor.x, y: primaryCursor.y },
      skeleton: primaryCand.skeleton,
      pointingZone,
      pinchRatio: telemetry.pinchRatio,
      rawPinchRatio: telemetry.rawPinchRatio,
      prePinchActive: telemetry.prePinchActive
    };

    // Priority 1: Two-Hand Explore (Symmetric Log-Z Zoom, Parallel 2-Palm Pan, ±π-Wrapped Line Angle Rotation)
    if (secondaryGracing && this.spreadActive) {
      return {
        timestampMs: safeNow,
        handCount: 2,
        activeGesture: 'SPREAD',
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
        fistReleased: false,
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

    if (secondaryCand && secondaryConfirmed) {
      if (resumedSecondaryFromGrace) {
        this.prevSpreadSpan = null;
        this.prevSpreadMid = null;
        this.prevSpreadAngle = null;
      }
      const secondary = secondaryCand.metrics;
      const span = dist2D(
        primary.palmAnchorX,
        primary.palmAnchorY,
        secondary.palmAnchorX,
        secondary.palmAnchorY
      );
      if (span >= HAND_GESTURE_THRESHOLDS.spreadMinSpan) {
        const wasFistActive = this.fistActive;
        this.clearPinch(safeNow);
        this.clearFistState(true);
        this.clearOpenFive(true);
        this.swipeHistory = [];

        const midX = (primary.palmAnchorX + secondary.palmAnchorX) * 0.5;
        const midY = (primary.palmAnchorY + secondary.palmAnchorY) * 0.5;
        const angle = Math.atan2(
          secondary.palmAnchorY - primary.palmAnchorY,
          secondary.palmAnchorX - primary.palmAnchorX
        );

        let spreadDelta = 0;
        let twoHandPanDeltaX = 0;
        let twoHandPanDeltaY = 0;
        let twoHandTiltDelta = 0;

        if (
          !this.spreadActive ||
          this.prevSpreadSpan === null ||
          !this.prevSpreadMid ||
          this.prevSpreadAngle === null
        ) {
          this.spreadActive = true;
          this.prevSpreadSpan = span;
          this.prevSpreadMid = { x: midX, y: midY };
          this.prevSpreadAngle = angle;
        } else {
          const rawLogZoom = computeSymmetricLogZoomDelta(this.prevSpreadSpan, span);
          spreadDelta = applyDeadzoneAndClamp(
            rawLogZoom,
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
          const wrappedAngleDelta = wrapAngleDeltaPi(angle - this.prevSpreadAngle);
          twoHandTiltDelta = applyDeadzoneAndClamp(
            wrappedAngleDelta,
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

    // Priority 2: Dorsal-Safe Fist (25ms Entry Debounce, 160ms Occlusion Grace, Direct 1:1 Globe Orbit, Pull/Dismiss, TTS Barge-In)
    let fistDirectMatched = false;
    if (this.fistActive) {
      fistDirectMatched = primary.isFistHold;
    } else if (primary.isFistEntry || (this.fistPendingSinceMs >= 0 && primary.isFistHold)) {
      if (this.fistPendingSinceMs < 0) {
        this.fistPendingSinceMs = safeNow;
      }
      if (safeNow - this.fistPendingSinceMs >= HAND_GESTURE_THRESHOLDS.fistEntryDebounceMs) {
        fistDirectMatched = true;
      }
    } else {
      this.fistPendingSinceMs = -Infinity;
    }

    let fistOcclusionGracing = false;
    let fistMatched = fistDirectMatched;

    if (fistDirectMatched) {
      this.fistGraceUntilMs = -Infinity;
      this.fistGraceAnchor = null;
    } else if (this.fistActive) {
      if (this.fistGraceUntilMs < 0) {
        this.fistGraceUntilMs = safeNow + HAND_GESTURE_THRESHOLDS.fistOcclusionGraceMs;
        this.fistGraceAnchor = { x: primary.palmAnchorX, y: primary.palmAnchorY };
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
      telemetry.pinchRatio = 0;
      telemetry.rawPinchRatio = 1.2;
      telemetry.prePinchActive = false;

      let fistDragDeltaX = 0;
      let fistDragDeltaY = 0;

      if (!this.fistActive) {
        this.fistActive = true;
        this.fistDragging = false;
        this.fistDwellMs = 0;
        this.fistStationaryMs = 0;
        this.fistStartAnchor = { x: primary.palmAnchorX, y: primary.palmAnchorY };
        this.prevFistAnchor = { x: primary.palmAnchorX, y: primary.palmAnchorY };
      } else if (canGraceConfirmPrimary) {
        // Recovering from brief occlusion: re-anchor cleanly with zero jump delta
        this.prevFistAnchor = { x: primary.palmAnchorX, y: primary.palmAnchorY };
      } else if (!fistOcclusionGracing) {
        if (this.prevFistAnchor) {
          fistDragDeltaX = applyDeadzoneAndClamp(
            primary.palmAnchorX - this.prevFistAnchor.x,
            HAND_GESTURE_THRESHOLDS.fistDeadzone,
            HAND_GESTURE_THRESHOLDS.fistMaxStep
          );
          fistDragDeltaY = applyDeadzoneAndClamp(
            primary.palmAnchorY - this.prevFistAnchor.y,
            HAND_GESTURE_THRESHOLDS.fistDeadzone,
            HAND_GESTURE_THRESHOLDS.fistMaxStep
          );
        }
        this.prevFistAnchor = { x: primary.palmAnchorX, y: primary.palmAnchorY };
        if (this.fistStartAnchor) {
          const totalTravel = dist2D(
            primary.palmAnchorX,
            primary.palmAnchorY,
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
        this.prevFistAnchor = { x: primary.palmAnchorX, y: primary.palmAnchorY };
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
      this.clearFistState(true);
    }

    // Priority 3: Pinch Precision (Strictly hard-blocked when fist anatomy is dominant; anchored to Rigid Palm Anchor)
    const canEnterPinch =
      !primary.isFistAnatomyDominant &&
      primary.pinchRatio < HAND_GESTURE_THRESHOLDS.pinchEnterRatio &&
      primary.nonIndexCurledCount <= 1;
    const canHoldPinch =
      !primary.isFistAnatomyDominant &&
      primary.pinchRatio <= HAND_GESTURE_THRESHOLDS.pinchExitRatio &&
      primary.nonIndexCurledCount <= 2;

    if (this.pinchActive ? canHoldPinch : canEnterPinch) {
      this.clearOpenFive(true);
      this.swipeHistory = [];
      let pinchDeltaX = 0;
      let pinchDeltaY = 0;

      if (!this.pinchActive || !this.prevPinchAnchor) {
        this.pinchActive = true;
        this.prevPinchAnchor = { x: primary.palmAnchorX, y: primary.palmAnchorY };
      } else {
        pinchDeltaX = applyDeadzoneAndClamp(
          primary.palmAnchorX - this.prevPinchAnchor.x,
          HAND_GESTURE_THRESHOLDS.pinchDeadzone,
          HAND_GESTURE_THRESHOLDS.pinchMaxStep
        );
        pinchDeltaY = applyDeadzoneAndClamp(
          primary.palmAnchorY - this.prevPinchAnchor.y,
          HAND_GESTURE_THRESHOLDS.pinchDeadzone,
          HAND_GESTURE_THRESHOLDS.pinchMaxStep
        );
        this.prevPinchAnchor = { x: primary.palmAnchorX, y: primary.palmAnchorY };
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

    if (this.pinchActive) {
      this.swipeCooldownUntilMs = Math.max(
        this.swipeCooldownUntilMs,
        safeNow + HAND_PINCH_INTERACTION_THRESHOLDS.postPinchSwipeSuppressMs
      );
      this.pinchActive = false;
      this.prevPinchAnchor = null;
    }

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

export type CursorFreezeState =
  | 'FREE'
  | 'PRE_PINCH_FROZEN'
  | 'PINCH_LOCKED'
  | 'PINCH_DRAG_UNLOCKED';

export interface HandCursorStabilizerInput {
  dtSec: number;
  nowMs?: number;
  viewportW: number;
  viewportH: number;
  primaryCursorNorm: NormalizedPoint2D | null;
  /** Monotonically incremented strictly on each fresh worker RESULT packet. */
  sensorSampleSeq?: number;
  /** Worker packet timestamp (ms) used to compute true inter-packet sensorDtSec. */
  sensorTimestampMs?: number;
  /** True ONLY when cursor is hovering an active clickable HUD button or orbital target. */
  overClickableTarget?: boolean;
  rawPinchRatio: number;
  activeGesture: HandGestureKind;
  handsDetected: number;
  mouseActive: boolean;
  magnetize?: (x: number, y: number) => { x: number; y: number };
}

export interface HandCursorStabilizerOutput {
  visible: boolean;
  /** Final 60 FPS screen cursor X (px) — 100% locked during PRE_PINCH_FROZEN & PINCH_LOCKED. */
  renderX: number;
  /** Final 60 FPS screen cursor Y (px) — 100% locked during PRE_PINCH_FROZEN & PINCH_LOCKED. */
  renderY: number;
  /** Unmagnetized 60 FPS smoothed Rigid Palm Anchor X (px). */
  livePalmX: number;
  /** Unmagnetized 60 FPS smoothed Rigid Palm Anchor Y (px). */
  livePalmY: number;
  freezeState: CursorFreezeState;
  frozen: boolean;
  prePinchRingActive: boolean;
  pinchDragUnlocked: boolean;
  palmTravelFromPinchStartPx: number;
}

/**
 * Decoupled sensor-rate + 60 FPS display cursor pipeline owning:
 * 1. `SensorDisplayFollower2D` — runs `OneEuroFilter2D` strictly ONCE per fresh worker packet
 *    using true inter-packet `sensorDtSec`, then advances a critically damped 60 FPS display
 *    follower (with bounded short-horizon lead and smooth magnetism blend).
 * 2. Target-Only Pre-Pinch Cursor Freeze (`overClickableTarget && rawPinchRatio < 0.42`,
 *    auto-releasing on finger open `>= 0.48`, safety timeout `650ms`, or palm escape `48px`).
 * 3. Active Pinch Anti-Drift Lock (`rawPinchRatio < 0.32`, stays 100% locked at target
 *    until Rigid Palm Anchor deliberately moves beyond `20 px` drag deadzone, or fires
 *    a crisp zero-drift Pinch-Tap on release `> 0.44`).
 */
export class HandCursorStabilizer {
  private readonly follower: SensorDisplayFollower2D;
  private freezeState: CursorFreezeState = 'FREE';
  private lockedX = 0;
  private lockedY = 0;
  private lastRenderX = 0;
  private lastRenderY = 0;
  private hasLastRender = false;
  private prePinchEnteredMs = -Infinity;
  private prePinchStartPalmX = 0;
  private prePinchStartPalmY = 0;
  private pinchStartPalmX = 0;
  private pinchStartPalmY = 0;
  private awaitingOpenRelease = false;
  private syntheticNowMs = 0;

  constructor(opts?: OneEuroFilterOptions) {
    this.follower = new SensorDisplayFollower2D(opts);
  }

  public getFilterInvocationCount(): number {
    return this.follower.getFilterInvocationCount();
  }

  public getAvgPacketIntervalSec(): number {
    return this.follower.getAvgPacketIntervalSec();
  }

  public reset(): void {
    this.follower.reset();
    this.freezeState = 'FREE';
    this.lockedX = 0;
    this.lockedY = 0;
    this.lastRenderX = 0;
    this.lastRenderY = 0;
    this.hasLastRender = false;
    this.prePinchEnteredMs = -Infinity;
    this.prePinchStartPalmX = 0;
    this.prePinchStartPalmY = 0;
    this.pinchStartPalmX = 0;
    this.pinchStartPalmY = 0;
    this.awaitingOpenRelease = false;
    this.syntheticNowMs = 0;
  }

  private buildOutput(params: {
    renderX: number;
    renderY: number;
    livePalmX: number;
    livePalmY: number;
    freezeState: CursorFreezeState;
    prePinchRingActive: boolean;
    palmTravelPx?: number;
  }): HandCursorStabilizerOutput {
    const frozen =
      params.freezeState === 'PRE_PINCH_FROZEN' || params.freezeState === 'PINCH_LOCKED';
    this.lastRenderX = params.renderX;
    this.lastRenderY = params.renderY;
    this.hasLastRender = true;
    return {
      visible: true,
      renderX: params.renderX,
      renderY: params.renderY,
      livePalmX: params.livePalmX,
      livePalmY: params.livePalmY,
      freezeState: params.freezeState,
      frozen,
      prePinchRingActive: params.prePinchRingActive,
      pinchDragUnlocked: params.freezeState === 'PINCH_DRAG_UNLOCKED',
      palmTravelFromPinchStartPx: params.palmTravelPx ?? 0
    };
  }

  public update(input: HandCursorStabilizerInput): HandCursorStabilizerOutput {
    const safeW = Math.max(1, Number.isFinite(input.viewportW) ? input.viewportW : 1280);
    const safeH = Math.max(1, Number.isFinite(input.viewportH) ? input.viewportH : 720);
    const safeDt = clamp(Number.isFinite(input.dtSec) ? input.dtSec : 1 / 60, 1 / 240, 0.06);
    if (input.nowMs !== undefined && Number.isFinite(input.nowMs)) {
      this.syntheticNowMs = input.nowMs;
    } else {
      this.syntheticNowMs += safeDt * 1000;
    }
    const curNowMs = this.syntheticNowMs;

    if (!input.primaryCursorNorm || input.handsDetected <= 0 || input.mouseActive) {
      this.reset();
      return {
        visible: false,
        renderX: safeW * 0.5,
        renderY: safeH * 0.5,
        livePalmX: safeW * 0.5,
        livePalmY: safeH * 0.5,
        freezeState: 'FREE',
        frozen: false,
        prePinchRingActive: false,
        pinchDragUnlocked: false,
        palmTravelFromPinchStartPx: 0
      };
    }

    const rawPinch = Number.isFinite(input.rawPinchRatio) ? input.rawPinchRatio : 1.2;
    const pinchBlocked =
      input.handsDetected >= 2 ||
      input.activeGesture === 'FIST' ||
      input.activeGesture === 'SPREAD';

    // Advance sensor-rate One-Euro filter (once per fresh packet) + 60 FPS display follower
    const stepOut = this.follower.step({
      dtSec: safeDt,
      viewportW: safeW,
      viewportH: safeH,
      normX: input.primaryCursorNorm.x,
      normY: input.primaryCursorNorm.y,
      sampleSeq: input.sensorSampleSeq,
      sensorTimestampMs: input.sensorTimestampMs,
      magnetize: !pinchBlocked && this.freezeState === 'FREE' ? input.magnetize : undefined
    });

    const livePalmX = stepOut.palmDisplayX;
    const livePalmY = stepOut.palmDisplayY;
    const sensorPalmX = stepOut.targetX;
    const sensorPalmY = stepOut.targetY;
    const freeDisplayX = stepOut.displayX;
    const freeDisplayY = stepOut.displayY;

    if (pinchBlocked) {
      this.freezeState = 'FREE';
      this.awaitingOpenRelease = false;
      return this.buildOutput({
        renderX: livePalmX,
        renderY: livePalmY,
        livePalmX,
        livePalmY,
        freezeState: 'FREE',
        prePinchRingActive: false
      });
    }

    const overTarget = Boolean(input.overClickableTarget);
    const wasPinched =
      this.freezeState === 'PINCH_LOCKED' || this.freezeState === 'PINCH_DRAG_UNLOCKED';
    const isPinchActive =
      input.activeGesture === 'PINCH' ||
      (wasPinched
        ? rawPinch <= HAND_GESTURE_THRESHOLDS.pinchExitRatio
        : rawPinch < HAND_GESTURE_THRESHOLDS.pinchEnterRatio);

    if (this.freezeState === 'FREE') {
      if (
        this.awaitingOpenRelease &&
        (rawPinch >= HAND_GESTURE_THRESHOLDS.prePinchExitRatio || !overTarget)
      ) {
        this.awaitingOpenRelease = false;
      }

      if (isPinchActive) {
        this.awaitingOpenRelease = false;
        this.lockedX = this.hasLastRender ? this.lastRenderX : freeDisplayX;
        this.lockedY = this.hasLastRender ? this.lastRenderY : freeDisplayY;
        this.pinchStartPalmX = sensorPalmX;
        this.pinchStartPalmY = sensorPalmY;
        this.freezeState = 'PINCH_LOCKED';
        return this.buildOutput({
          renderX: this.lockedX,
          renderY: this.lockedY,
          livePalmX,
          livePalmY,
          freezeState: 'PINCH_LOCKED',
          prePinchRingActive: true
        });
      }

      // Target-Only Pre-Pinch Freeze (< 0.42 ONLY when hovering an active clickable target)
      if (
        !this.awaitingOpenRelease &&
        overTarget &&
        rawPinch < HAND_GESTURE_THRESHOLDS.prePinchEnterRatio
      ) {
        this.lockedX = this.hasLastRender ? this.lastRenderX : freeDisplayX;
        this.lockedY = this.hasLastRender ? this.lastRenderY : freeDisplayY;
        this.prePinchEnteredMs = curNowMs;
        this.prePinchStartPalmX = sensorPalmX;
        this.prePinchStartPalmY = sensorPalmY;
        this.freezeState = 'PRE_PINCH_FROZEN';
        return this.buildOutput({
          renderX: this.lockedX,
          renderY: this.lockedY,
          livePalmX,
          livePalmY,
          freezeState: 'PRE_PINCH_FROZEN',
          prePinchRingActive: true
        });
      }

      return this.buildOutput({
        renderX: freeDisplayX,
        renderY: freeDisplayY,
        livePalmX,
        livePalmY,
        freezeState: 'FREE',
        prePinchRingActive: false
      });
    }

    if (this.freezeState === 'PRE_PINCH_FROZEN') {
      if (isPinchActive) {
        this.pinchStartPalmX = sensorPalmX;
        this.pinchStartPalmY = sensorPalmY;
        this.freezeState = 'PINCH_LOCKED';
        return this.buildOutput({
          renderX: this.lockedX,
          renderY: this.lockedY,
          livePalmX,
          livePalmY,
          freezeState: 'PINCH_LOCKED',
          prePinchRingActive: true
        });
      }

      const prePinchElapsedMs = Math.max(0, curNowMs - this.prePinchEnteredMs);
      const palmEscapePx = Math.hypot(
        sensorPalmX - this.prePinchStartPalmX,
        sensorPalmY - this.prePinchStartPalmY
      );
      const fingerOpened = rawPinch >= HAND_GESTURE_THRESHOLDS.prePinchExitRatio;
      const timedOut = prePinchElapsedMs >= HAND_GESTURE_THRESHOLDS.prePinchMaxDurationMs;
      const palmEscaped = palmEscapePx >= HAND_GESTURE_THRESHOLDS.prePinchEscapePx;

      if (fingerOpened || timedOut || palmEscaped || !overTarget) {
        this.freezeState = 'FREE';
        if (!fingerOpened) {
          this.awaitingOpenRelease = true;
        }
        // Release smoothly from locked position with zero snap teleport
        this.follower.snapDisplayTo(this.lockedX, this.lockedY);
        return this.buildOutput({
          renderX: this.lockedX,
          renderY: this.lockedY,
          livePalmX,
          livePalmY,
          freezeState: 'FREE',
          prePinchRingActive: false
        });
      }

      return this.buildOutput({
        renderX: this.lockedX,
        renderY: this.lockedY,
        livePalmX,
        livePalmY,
        freezeState: 'PRE_PINCH_FROZEN',
        prePinchRingActive: true
      });
    }

    if (this.freezeState === 'PINCH_LOCKED') {
      const palmTravelPx = Math.hypot(
        sensorPalmX - this.pinchStartPalmX,
        sensorPalmY - this.pinchStartPalmY
      );

      if (!isPinchActive) {
        const holdX = this.lockedX;
        const holdY = this.lockedY;
        if (overTarget && rawPinch < HAND_GESTURE_THRESHOLDS.prePinchExitRatio) {
          this.prePinchEnteredMs = curNowMs;
          this.prePinchStartPalmX = sensorPalmX;
          this.prePinchStartPalmY = sensorPalmY;
          this.freezeState = 'PRE_PINCH_FROZEN';
        } else {
          this.follower.snapDisplayTo(holdX, holdY);
          this.freezeState = 'FREE';
        }
        return this.buildOutput({
          renderX: holdX,
          renderY: holdY,
          livePalmX,
          livePalmY,
          freezeState: this.freezeState,
          prePinchRingActive: this.freezeState !== 'FREE',
          palmTravelPx
        });
      }

      if (palmTravelPx > HAND_PINCH_INTERACTION_THRESHOLDS.dragDistancePx) {
        this.freezeState = 'PINCH_DRAG_UNLOCKED';
        this.follower.snapDisplayTo(livePalmX, livePalmY);
        return this.buildOutput({
          renderX: livePalmX,
          renderY: livePalmY,
          livePalmX,
          livePalmY,
          freezeState: 'PINCH_DRAG_UNLOCKED',
          prePinchRingActive: true,
          palmTravelPx
        });
      }

      return this.buildOutput({
        renderX: this.lockedX,
        renderY: this.lockedY,
        livePalmX,
        livePalmY,
        freezeState: 'PINCH_LOCKED',
        prePinchRingActive: true,
        palmTravelPx
      });
    }

    // PINCH_DRAG_UNLOCKED
    const palmTravelPx = Math.hypot(
      sensorPalmX - this.pinchStartPalmX,
      sensorPalmY - this.pinchStartPalmY
    );
    if (!isPinchActive) {
      this.freezeState = 'FREE';
      this.awaitingOpenRelease = rawPinch < HAND_GESTURE_THRESHOLDS.prePinchExitRatio;
      this.follower.snapDisplayTo(livePalmX, livePalmY);
      return this.buildOutput({
        renderX: livePalmX,
        renderY: livePalmY,
        livePalmX,
        livePalmY,
        freezeState: 'FREE',
        prePinchRingActive: false,
        palmTravelPx
      });
    }

    return this.buildOutput({
      renderX: livePalmX,
      renderY: livePalmY,
      livePalmX,
      livePalmY,
      freezeState: 'PINCH_DRAG_UNLOCKED',
      prePinchRingActive: true,
      palmTravelPx
    });
  }
}

export type PinchInteractionPhase = 'IDLE' | 'PINCH_PENDING' | 'PINCH_DRAG';

export interface PinchInteractionInput {
  nowMs: number;
  activeGesture: HandGestureKind;
  handsDetected: number;
  cursorX: number;
  cursorY: number;
  /** Optional live Rigid Palm Anchor screen coords when cursorX/Y are frozen on target. */
  palmX?: number;
  palmY?: number;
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
 * Arbitrates crisp zero-drift Pinch-Taps (>= 25ms debounce, <= 20px palm travel, < 450ms)
 * against precision Pinch-Drags (> 20px Rigid Palm Anchor travel, e.g., Inspector Pod scrolling).
 * Never steals macro 3D globe orbit from Fist.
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
    const safeX =
      input.palmX !== undefined && Number.isFinite(input.palmX)
        ? input.palmX
        : Number.isFinite(input.cursorX)
          ? input.cursorX
          : 0;
    const safeY =
      input.palmY !== undefined && Number.isFinite(input.palmY)
        ? input.palmY
        : Number.isFinite(input.cursorY)
          ? input.cursorY
          : 0;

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

      let justEnteredDrag = false;
      if (
        this.phase === 'PINCH_PENDING' &&
        debounceConfirmed &&
        this.maxTravelPx > HAND_PINCH_INTERACTION_THRESHOLDS.dragDistancePx
      ) {
        this.phase = 'PINCH_DRAG';
        justEnteredDrag = true;
      }

      const isDragging = this.phase === 'PINCH_DRAG';
      return {
        phase: this.phase,
        clickTriggered: false,
        clickTargetKey: null,
        isDragging,
        // Zero snap jump on the transition frame into PINCH_DRAG
        dragDeltaX: isDragging && !justEnteredDrag ? dx : 0,
        dragDeltaY: isDragging && !justEnteredDrag ? dy : 0,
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
        finalTravel <= HAND_PINCH_INTERACTION_THRESHOLDS.dragDistancePx &&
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
 * Resolves the exact frame routed into the 3D globe motion smoother.
 * Crucially, during `fistOcclusionGracing` when Core orbit is allowed, passes a `FIST`
 * hold frame with `0, 0` delta instead of `activeGesture: 'NONE'` so `HandMotionSmoother`
 * preserves the active Fist hold without prematurely launching release coasting.
 */
export function resolveHandGlobeFeedFrame(params: {
  frame: HandGestureFrame;
  handsDetected: number;
  mouseActive: boolean;
  modalBlocking: boolean;
  edgeBlocked: boolean;
  fistDragMode: FistDragMode;
  allowCoreOrbitFeed: boolean;
}): {
  frame: HandGestureFrame;
  allowFocusedSatelliteOrbit: boolean;
} {
  const { frame } = params;
  const neutralizedFrame: HandGestureFrame = {
    ...frame,
    activeGesture: 'NONE',
    pinchDeltaX: 0,
    pinchDeltaY: 0,
    spreadDelta: 0,
    fistDragDeltaX: 0,
    fistDragDeltaY: 0,
    twoHandPanDeltaX: 0,
    twoHandPanDeltaY: 0,
    twoHandTiltDelta: 0
  };

  if (params.mouseActive || params.modalBlocking || params.edgeBlocked) {
    return { frame: neutralizedFrame, allowFocusedSatelliteOrbit: false };
  }

  if (frame.activeGesture === 'SPREAD' && params.handsDetected >= 2) {
    return { frame, allowFocusedSatelliteOrbit: false };
  }

  if (frame.activeGesture === 'FIST') {
    const coreOrbitAllowed = params.fistDragMode === 'IDLE' || params.allowCoreOrbitFeed;
    if (!coreOrbitAllowed) {
      return { frame: neutralizedFrame, allowFocusedSatelliteOrbit: false };
    }
    if (frame.fistOcclusionGracing) {
      return {
        frame: {
          ...frame,
          activeGesture: 'FIST',
          fistDragDeltaX: 0,
          fistDragDeltaY: 0,
          fistReleased: false,
          fistOcclusionGracing: true
        },
        allowFocusedSatelliteOrbit: false
      };
    }
    return { frame, allowFocusedSatelliteOrbit: true };
  }

  return {
    frame: frame.activeGesture === 'PINCH' ? neutralizedFrame : frame,
    allowFocusedSatelliteOrbit: false
  };
}

/**
 * 60 FPS decoupled 3D globe motion controller bridging variable-rate worker gesture deltas into:
 * - Rate-adaptive, evenly paced 1:1 Fist-Drag globe orbit (matched to `avgWorkerIntervalSec`,
 *   zero sawtooth impulse dumps) + smooth release inertial coasting.
 * - Two-Hand Free 3D Globe Exploration: symmetric Log-Z zoom, clamped parallel 2-palm pan,
 *   and ±π-wrapped two-palm line angle rotation.
 * Pinch never steals macro 3D globe orbit from Fist.
 */
export class HandMotionSmoother {
  private fistHolding = false;
  private lastFistFrameMs = -Infinity;
  private lastFistMoveMs = -Infinity;
  private lastMotionFrameMs = -Infinity;
  private avgWorkerIntervalSec = 1 / HAND_DEFAULT_FPS_CAP;
  private trackedFistYawVel = 0;
  private trackedFistPitchVel = 0;

  private pendingDirectYaw = 0;
  private pendingDirectPitch = 0;
  private pendingDirectRollVel = 0;
  private directPaceRemainingSec = 0;

  private coastYawVel = 0;
  private coastPitchVel = 0;
  private coastCoreSpinVel = 0;
  private directExploreHoldSec = 0;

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

  private pendingLogZoomDelta = 0;
  private zoomPaceRemainingSec = 0;

  public isFistHolding(): boolean {
    return this.fistHolding;
  }

  public getAvgWorkerIntervalMs(): number {
    return Number((this.avgWorkerIntervalSec * 1000).toFixed(1));
  }

  public resetHologramDispersion(): void {
    this.targetExplode = 0;
    this.targetHologramScale = 1.0;
  }

  public resetAll(): void {
    this.fistHolding = false;
    this.lastFistFrameMs = -Infinity;
    this.lastFistMoveMs = -Infinity;
    this.lastMotionFrameMs = -Infinity;
    this.avgWorkerIntervalSec = 1 / HAND_DEFAULT_FPS_CAP;
    this.trackedFistYawVel = 0;
    this.trackedFistPitchVel = 0;
    this.pendingDirectYaw = 0;
    this.pendingDirectPitch = 0;
    this.pendingDirectRollVel = 0;
    this.directPaceRemainingSec = 0;
    this.coastYawVel = 0;
    this.coastPitchVel = 0;
    this.coastCoreSpinVel = 0;
    this.directExploreHoldSec = 0;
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
    this.pendingLogZoomDelta = 0;
    this.zoomPaceRemainingSec = 0;
  }

  private updateWorkerCadence(nowMs: number): number {
    let dtSec = this.avgWorkerIntervalSec;
    if (Number.isFinite(nowMs) && this.lastMotionFrameMs >= 0) {
      const rawSec = (nowMs - this.lastMotionFrameMs) / 1000;
      if (rawSec > 0.004 && rawSec <= 0.25) {
        dtSec = clamp(rawSec, 1 / 60, 0.16);
        this.avgWorkerIntervalSec = clamp(
          this.avgWorkerIntervalSec * 0.72 + dtSec * 0.28,
          1 / 30,
          0.14
        );
      }
    }
    if (Number.isFinite(nowMs)) {
      this.lastMotionFrameMs = nowMs;
    }
    return dtSec;
  }

  private launchFistCoastIfNeeded(frameTsMs: number): void {
    if (!this.fistHolding) return;
    this.fistHolding = false;
    const recentMove =
      Number.isFinite(frameTsMs) &&
      this.lastFistMoveMs >= 0 &&
      frameTsMs - this.lastFistMoveMs <= Math.max(160, this.avgWorkerIntervalSec * 2600);
    if (recentMove) {
      this.coastYawVel = clamp(this.trackedFistYawVel * 0.84, -5.8, 5.8);
      this.coastPitchVel = clamp(this.trackedFistPitchVel * 0.72, -4.0, 4.0);
      this.coastCoreSpinVel = clamp(this.trackedFistYawVel * 1.08, -6.2, 6.2);
    }
    this.trackedFistYawVel = 0;
    this.trackedFistPitchVel = 0;
    this.lastFistFrameMs = -Infinity;
  }

  public applyGestureFrame(
    frame: HandGestureFrame,
    opts: { viewLocked: boolean; hologramActive: boolean; mouseActive: boolean }
  ): void {
    if (opts.mouseActive || opts.viewLocked) {
      this.fistHolding = false;
      this.trackedFistYawVel = 0;
      this.trackedFistPitchVel = 0;
      this.pendingDirectYaw = 0;
      this.pendingDirectPitch = 0;
      this.pendingDirectRollVel = 0;
      this.directPaceRemainingSec = 0;
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      this.coastCoreSpinVel = 0;
      this.directExploreHoldSec = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      this.pendingLogZoomDelta = 0;
      this.zoomPaceRemainingSec = 0;
      return;
    }

    const nowMs = Number.isFinite(frame.timestampMs) ? frame.timestampMs : 0;

    if (frame.activeGesture === 'SPREAD') {
      this.updateWorkerCadence(nowMs);
      this.fistHolding = false;
      this.trackedFistYawVel = 0;
      this.trackedFistPitchVel = 0;
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      this.coastCoreSpinVel = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      this.directExploreHoldSec = Math.max(0.16, this.avgWorkerIntervalSec * 2.4);

      this.targetStagePanX = clamp(
        this.targetStagePanX + (frame.twoHandPanDeltaX ?? 0) * 2.35,
        -HAND_GLOBE_BOUNDS.maxPanX,
        HAND_GLOBE_BOUNDS.maxPanX
      );
      this.targetStagePanY = clamp(
        this.targetStagePanY + (frame.twoHandPanDeltaY ?? 0) * 1.85,
        -HAND_GLOBE_BOUNDS.maxPanY,
        HAND_GLOBE_BOUNDS.maxPanY
      );

      const angleDelta = frame.twoHandTiltDelta ?? 0;
      if (Math.abs(angleDelta) > 0) {
        // Two-palm line angle smoothly rotates 3D globe orientation/orbit + gentle horizon roll
        this.pendingDirectYaw = clamp(this.pendingDirectYaw + angleDelta * 1.35, -1.2, 1.2);
        this.directPaceRemainingSec = clamp(this.avgWorkerIntervalSec * 1.15, 0.036, 0.16);
        this.pendingDirectRollVel = clamp(angleDelta * 12.0, -3.5, 3.5);
        this.targetStageTiltRoll = clamp(
          this.targetStageTiltRoll + angleDelta * 0.34,
          -HAND_GLOBE_BOUNDS.maxTiltRollRad,
          HAND_GLOBE_BOUNDS.maxTiltRollRad
        );
      }

      if (opts.hologramActive) {
        this.targetExplode = clamp(this.targetExplode + frame.spreadDelta * 1.15, 0, 0.85);
        this.targetHologramScale = clamp(
          this.targetHologramScale * Math.exp(frame.spreadDelta * 0.55),
          0.68,
          1.36
        );
        if (Math.abs(frame.spreadDelta) > 0) {
          this.pendingLogZoomDelta = clamp(
            this.pendingLogZoomDelta - frame.spreadDelta * 0.85,
            -0.85,
            0.85
          );
          this.zoomPaceRemainingSec = clamp(this.avgWorkerIntervalSec * 1.15, 0.036, 0.16);
        }
      } else if (Math.abs(frame.spreadDelta) > 0) {
        this.pendingLogZoomDelta = clamp(
          this.pendingLogZoomDelta - frame.spreadDelta * HAND_GLOBE_BOUNDS.logZoomSensitivity,
          -0.95,
          0.95
        );
        this.zoomPaceRemainingSec = clamp(this.avgWorkerIntervalSec * 1.15, 0.036, 0.16);
      }
      return;
    }

    if (frame.activeGesture === 'FIST') {
      const gestureDtSec =
        this.lastFistFrameMs >= 0
          ? clamp((nowMs - this.lastFistFrameMs) / 1000, 1 / 60, 0.16)
          : this.avgWorkerIntervalSec;
      this.updateWorkerCadence(nowMs);
      this.lastFistFrameMs = nowMs;

      // Gripping with a Fist immediately arrests prior inertial coast like grabbing a physical sphere
      this.fistHolding = true;
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      this.coastCoreSpinVel = 0;
      this.directExploreHoldSec = Math.max(0.16, this.avgWorkerIntervalSec * 2.4);

      if (frame.fistOcclusionGracing) {
        // Preserve active fist hold smoothly across brief occlusion without launching coast or slashing velocity
        this.trackedFistYawVel *= 0.85;
        this.trackedFistPitchVel *= 0.85;
        return;
      }

      const dx = frame.fistDragDeltaX ?? 0;
      const dy = frame.fistDragDeltaY ?? 0;
      if (Math.abs(dx) > 0 || Math.abs(dy) > 0) {
        const yawDelta = dx * 4.4;
        const pitchDelta = dy * 3.4;
        this.pendingDirectYaw = clamp(this.pendingDirectYaw + yawDelta, -1.2, 1.2);
        this.pendingDirectPitch = clamp(this.pendingDirectPitch + pitchDelta, -0.9, 0.9);
        this.directPaceRemainingSec = clamp(this.avgWorkerIntervalSec * 1.15, 0.036, 0.16);

        const instYawVel = clamp(yawDelta / gestureDtSec, -6.5, 6.5);
        const instPitchVel = clamp(pitchDelta / gestureDtSec, -4.5, 4.5);
        this.trackedFistYawVel = this.trackedFistYawVel * 0.4 + instYawVel * 0.6;
        this.trackedFistPitchVel = this.trackedFistPitchVel * 0.4 + instPitchVel * 0.6;
        this.lastFistMoveMs = nowMs;

        this.targetTiltY = clamp(dx * 3.6, -0.28, 0.28);
        this.targetTiltX = clamp(dy * 3.0, -0.24, 0.24);
      } else {
        this.trackedFistYawVel *= 0.3;
        this.trackedFistPitchVel *= 0.3;
        this.targetTiltX = 0;
        this.targetTiltY = 0;
      }
      return;
    }

    // Transition out of Fist -> impart smooth inertial coasting on release
    if (this.fistHolding || frame.fistReleased) {
      this.launchFistCoastIfNeeded(frame.timestampMs);
    }

    // Pinch & Hover never drive macro Core orbit
    this.targetTiltX = 0;
    this.targetTiltY = 0;
  }

  public tick(
    dt: number,
    opts: { viewLocked: boolean; mouseActive: boolean }
  ): HandMotionTickOutput {
    const clampedDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);

    if (opts.mouseActive || opts.viewLocked) {
      this.fistHolding = false;
      this.trackedFistYawVel = 0;
      this.trackedFistPitchVel = 0;
      this.pendingDirectYaw = 0;
      this.pendingDirectPitch = 0;
      this.pendingDirectRollVel = 0;
      this.directPaceRemainingSec = 0;
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      this.coastCoreSpinVel = 0;
      this.directExploreHoldSec = 0;
      this.targetTiltX = 0;
      this.targetTiltY = 0;
      this.tiltX = 0;
      this.tiltY = 0;
      this.pendingLogZoomDelta = 0;
      this.zoomPaceRemainingSec = 0;

      return {
        orbitYawStep: 0,
        orbitPitchStep: 0,
        holoSpinVelY: 0,
        holoSpinVelX: 0,
        holoSpinVelZ: 0,
        fieldTiltX: 0,
        fieldTiltY: 0,
        explodeLevel: this.explodeLevel,
        hologramScale: this.hologramScale,
        cameraZoomStep: 0,
        cameraLogZoomStep: 0,
        stagePanX: this.stagePanX,
        stagePanY: this.stagePanY,
        stageTiltRoll: this.stageTiltRoll,
        coreInertiaSpinVel: 0,
        directExploreActive: false
      };
    }

    if (this.directExploreHoldSec > 0) {
      this.directExploreHoldSec = Math.max(0, this.directExploreHoldSec - clampedDt);
    }

    // Rate-adaptive evenly paced delta follower matched to avgWorkerIntervalSec (zero sawtooth impulse dumps)
    let directYawStep = 0;
    let directPitchStep = 0;
    if (Math.abs(this.pendingDirectYaw) > 1e-5 || Math.abs(this.pendingDirectPitch) > 1e-5) {
      const paceFrac =
        this.directPaceRemainingSec > 1e-4
          ? clamp(clampedDt / Math.max(clampedDt, this.directPaceRemainingSec), 0.08, 1)
          : 1 - Math.exp(-clamp(1.6 / this.avgWorkerIntervalSec, 12, 26) * clampedDt);
      directYawStep = this.pendingDirectYaw * paceFrac;
      directPitchStep = this.pendingDirectPitch * paceFrac;
      this.pendingDirectYaw -= directYawStep;
      this.pendingDirectPitch -= directPitchStep;
      this.directPaceRemainingSec = Math.max(0, this.directPaceRemainingSec - clampedDt);
      if (Math.abs(this.pendingDirectYaw) < 1e-5) this.pendingDirectYaw = 0;
      if (Math.abs(this.pendingDirectPitch) < 1e-5) this.pendingDirectPitch = 0;
    }

    let coastYawStep = 0;
    let coastPitchStep = 0;
    let coreInertiaSpinVel = 0;

    if (this.fistHolding) {
      coreInertiaSpinVel = clamp((directYawStep / clampedDt) * 1.15, -6.2, 6.2);
    } else {
      coastYawStep = this.coastYawVel * clampedDt;
      coastPitchStep = this.coastPitchVel * clampedDt;
      coreInertiaSpinVel = this.coastCoreSpinVel;

      const coastDecay = Math.exp(-3.0 * clampedDt);
      const coreCoastDecay = Math.exp(-2.4 * clampedDt);
      this.coastYawVel *= coastDecay;
      this.coastPitchVel *= coastDecay;
      this.coastCoreSpinVel *= coreCoastDecay;
      if (Math.abs(this.coastYawVel) < 0.0005) this.coastYawVel = 0;
      if (Math.abs(this.coastPitchVel) < 0.0005) this.coastPitchVel = 0;
      if (Math.abs(this.coastCoreSpinVel) < 0.0005) this.coastCoreSpinVel = 0;
    }

    const orbitYawStep = directYawStep + coastYawStep;
    const orbitPitchStep = directPitchStep + coastPitchStep;

    const holoSpinVelZ = this.pendingDirectRollVel;
    this.pendingDirectRollVel *= Math.exp(-14 * clampedDt);
    if (Math.abs(this.pendingDirectRollVel) < 0.001) this.pendingDirectRollVel = 0;

    const tiltRate = 1 - Math.exp(-14 * clampedDt);
    this.tiltX += (this.targetTiltX - this.tiltX) * tiltRate;
    this.tiltY += (this.targetTiltY - this.tiltY) * tiltRate;
    const tiltDecay = Math.exp(-7 * clampedDt);
    this.targetTiltX *= tiltDecay;
    this.targetTiltY *= tiltDecay;

    const exploreRate = 1 - Math.exp(-clamp(1.2 / this.avgWorkerIntervalSec, 12, 22) * clampedDt);
    this.explodeLevel += (this.targetExplode - this.explodeLevel) * exploreRate;
    this.hologramScale += (this.targetHologramScale - this.hologramScale) * exploreRate;
    this.stagePanX += (this.targetStagePanX - this.stagePanX) * exploreRate;
    this.stagePanY += (this.targetStagePanY - this.stagePanY) * exploreRate;
    this.stageTiltRoll += (this.targetStageTiltRoll - this.stageTiltRoll) * exploreRate;

    let cameraLogZoomStep = 0;
    if (Math.abs(this.pendingLogZoomDelta) > 0.00015) {
      const zoomPaceFrac =
        this.zoomPaceRemainingSec > 1e-4
          ? clamp(clampedDt / Math.max(clampedDt, this.zoomPaceRemainingSec), 0.08, 1)
          : 1 - Math.exp(-clamp(1.6 / this.avgWorkerIntervalSec, 12, 26) * clampedDt);
      cameraLogZoomStep = this.pendingLogZoomDelta * zoomPaceFrac;
      this.pendingLogZoomDelta -= cameraLogZoomStep;
      this.zoomPaceRemainingSec = Math.max(0, this.zoomPaceRemainingSec - clampedDt);
      if (Math.abs(this.pendingLogZoomDelta) < 0.00015) {
        this.pendingLogZoomDelta = 0;
      }
    } else {
      this.pendingLogZoomDelta = 0;
      this.zoomPaceRemainingSec = 0;
    }

    const directExploreActive =
      this.fistHolding ||
      this.directExploreHoldSec > 0 ||
      Math.abs(this.pendingDirectYaw) > 0.0004 ||
      Math.abs(this.pendingDirectPitch) > 0.0004 ||
      Math.abs(this.pendingLogZoomDelta) > 0.0004;

    return {
      orbitYawStep,
      orbitPitchStep,
      holoSpinVelY: orbitYawStep / clampedDt,
      holoSpinVelX: orbitPitchStep / clampedDt,
      holoSpinVelZ,
      fieldTiltX: this.tiltX,
      fieldTiltY: this.tiltY,
      explodeLevel: clamp(this.explodeLevel, 0, 0.85),
      hologramScale: clamp(this.hologramScale, 0.68, 1.36),
      cameraZoomStep: cameraLogZoomStep * HAND_GLOBE_BOUNDS.defaultZoomDist,
      cameraLogZoomStep,
      stagePanX: clamp(this.stagePanX, -HAND_GLOBE_BOUNDS.maxPanX, HAND_GLOBE_BOUNDS.maxPanX),
      stagePanY: clamp(this.stagePanY, -HAND_GLOBE_BOUNDS.maxPanY, HAND_GLOBE_BOUNDS.maxPanY),
      stageTiltRoll: clamp(
        this.stageTiltRoll,
        -HAND_GLOBE_BOUNDS.maxTiltRollRad,
        HAND_GLOBE_BOUNDS.maxTiltRollRad
      ),
      coreInertiaSpinVel,
      directExploreActive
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
