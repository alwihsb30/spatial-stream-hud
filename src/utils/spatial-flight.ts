import { OneEuroFilter, wrapAngleDeltaPi } from './hand-gestures';
import type { SpatialHandFrameMessage, SpatialHandId, SpatialHandPose, SpatialHandState } from './spatial-protocol';

export type SpatialFlightManeuver =
  | 'IDLE'
  | 'NEUTRAL'
  | 'ORBIT'
  | 'FLY_IN'
  | 'FLY_OUT'
  | 'PAN'
  | 'FIST_HOLD'
  | 'LOCKED';

export interface OneEuroFilter3DOptions {
  minCutoff?: number;
  beta?: number;
  dCutoff?: number;
  /** Scales normalized [-1, 1] coordinates into velocity-adaptive units so beta ~0.04 locks fast motion. */
  velocityScale?: number;
}

/**
 * Single-stage 60 FPS velocity-adaptive 3D One-Euro filter for RH Y-up normalized coordinates.
 * Defaults (`minCutoff: 1.65`, `beta: 0.04`, `velocityScale: 100`) give strong idle jitter suppression
 * with fast cutoff lock during deliberate motion.
 */
export class OneEuroFilter3D {
  private readonly fx: OneEuroFilter;
  private readonly fy: OneEuroFilter;
  private readonly fz: OneEuroFilter;
  private readonly velocityScale: number;

  constructor(opts?: OneEuroFilter3DOptions) {
    const minCutoff =
      opts?.minCutoff !== undefined && Number.isFinite(opts.minCutoff) && opts.minCutoff > 0
        ? opts.minCutoff
        : 1.65;
    const beta =
      opts?.beta !== undefined && Number.isFinite(opts.beta) && opts.beta >= 0
        ? opts.beta
        : 0.04;
    const dCutoff =
      opts?.dCutoff !== undefined && Number.isFinite(opts.dCutoff) && opts.dCutoff > 0
        ? opts.dCutoff
        : 1.0;
    this.velocityScale =
      opts?.velocityScale !== undefined &&
      Number.isFinite(opts.velocityScale) &&
      opts.velocityScale > 0
        ? opts.velocityScale
        : 100;

    this.fx = new OneEuroFilter({ minCutoff, beta, dCutoff });
    this.fy = new OneEuroFilter({ minCutoff, beta, dCutoff });
    this.fz = new OneEuroFilter({ minCutoff, beta, dCutoff });
  }

  public reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }

  public seed(x: number, y: number, z: number): void {
    this.fx.seed(x * this.velocityScale);
    this.fy.seed(y * this.velocityScale);
    this.fz.seed(z * this.velocityScale);
  }

  public filter(x: number, y: number, z: number, dtSec: number): [number, number, number] {
    const s = this.velocityScale;
    const inv = 1 / s;
    return [
      this.fx.filter(x * s, dtSec) * inv,
      this.fy.filter(y * s, dtSec) * inv,
      this.fz.filter(z * s, dtSec) * inv
    ];
  }
}

export interface SpatialFlightConfig {
  enableHorizonRoll: boolean;
  oneEuroMinCutoff: number;
  oneEuroBeta: number;
  oneEuroDCutoff: number;
  interpMaxDurationSec: number;
  handSlotResetMs: number;
  orbitYawGain: number;
  orbitPitchGain: number;
  orbitDeadzone: number;
  maxOrbitStepRad: number;
  orbitReleaseInertiaDecay: number;
  orbitMinReleaseSpeed: number;
  orbitMaxReleaseSpeed: number;
  spreadLogGain: number;
  spreadLogDeadzone: number;
  maxLogZoomStep: number;
  panGain: number;
  panDeadzone: number;
  maxPanStep: number;
  depthGlideGain: number;
  depthDeadzone: number;
  maxDepthStep: number;
  axisDominanceStartRatio: number;
  axisDominanceFullRatio: number;
  spreadDominanceDamp: number;
  panDominanceDamp: number;
  twoHandReleaseInertiaDecay: number;
  twoHandMinReleaseSpeed: number;
  twoHandMaxReleaseLogZoomSpeed: number;
  twoHandMaxReleasePanSpeed: number;
  twoHandMaxReleaseDollySpeed: number;
  rollGain: number;
  rollDeadzone: number;
  maxRollStepRad: number;
  staleFrameTimeoutMs: number;
  fistStationaryRadius: number;
  fistTtsDebounceMs: number;
  fistDwellMs: number;
  fistLockCooldownMs: number;
  mouseTakeoverMinMovePx: number;
}

export interface SpatialFlightPushOptions {
  viewLocked: boolean;
  mouseActive: boolean;
  modalBlocking: boolean;
}

export interface SpatialFlightTickOptions {
  viewLocked: boolean;
  mouseActive: boolean;
  modalBlocking: boolean;
  ttsSpeaking: boolean;
  panSpeedScale?: number;
}

export interface FovEdgeProximity {
  proximity: number;
  dirX: number;
  dirY: number;
}

export interface SpatialHandVisualSlotState {
  id: SpatialHandId;
  visible: boolean;
  palm: readonly [number, number, number];
  quat: readonly [number, number, number, number];
  pinch: number;
  grab: number;
  pose: SpatialHandPose;
  clutched: boolean;
  edgeProximity: number;
  edgeDirX: number;
  edgeDirY: number;
  fistDwellProgress: number;
}

export interface SpatialTetherVisualState {
  active: boolean;
  midpoint: readonly [number, number, number];
  span: number;
  spanRatio: number;
}

export interface SpatialFlightVisualState {
  active: boolean;
  viewLocked: boolean;
  maneuver: SpatialFlightManeuver;
  left: SpatialHandVisualSlotState;
  right: SpatialHandVisualSlotState;
  tether: SpatialTetherVisualState;
}

export interface SpatialFlightTickOutput {
  yawDelta: number;
  pitchDelta: number;
  logZoomDelta: number;
  dollyDelta: number;
  panRight: number;
  panUp: number;
  rollDelta: number;
  maneuver: SpatialFlightManeuver;
  activeFlight: boolean;
  releaseSatelliteFocus: boolean;
  fistStationaryMs: number;
  fistDwellProgress: number;
  fistTtsInterruptTriggered: boolean;
  fistLockTriggered: boolean;
  visual: SpatialFlightVisualState;
}

export const DEFAULT_SPATIAL_FLIGHT_CONFIG: Readonly<SpatialFlightConfig> = {
  enableHorizonRoll: false,
  oneEuroMinCutoff: 1.65,
  oneEuroBeta: 0.04,
  oneEuroDCutoff: 1.0,
  interpMaxDurationSec: 0.036,
  handSlotResetMs: 180,
  orbitYawGain: 3.1,
  orbitPitchGain: 2.2,
  orbitDeadzone: 0.0035,
  maxOrbitStepRad: 0.38,
  orbitReleaseInertiaDecay: 4.8,
  orbitMinReleaseSpeed: 0.1,
  orbitMaxReleaseSpeed: 4.5,
  spreadLogGain: 2.05,
  spreadLogDeadzone: 0.008,
  maxLogZoomStep: 0.42,
  panGain: 2.6,
  panDeadzone: 0.0045,
  maxPanStep: 0.45,
  depthGlideGain: 0.45,
  depthDeadzone: 0.022,
  maxDepthStep: 0.1,
  axisDominanceStartRatio: 1.15,
  axisDominanceFullRatio: 2.15,
  spreadDominanceDamp: 0.55,
  panDominanceDamp: 0.58,
  twoHandReleaseInertiaDecay: 11.5,
  twoHandMinReleaseSpeed: 0.08,
  twoHandMaxReleaseLogZoomSpeed: 3.2,
  twoHandMaxReleasePanSpeed: 3.5,
  twoHandMaxReleaseDollySpeed: 1.2,
  rollGain: 0.85,
  rollDeadzone: 0.035,
  maxRollStepRad: 0.18,
  staleFrameTimeoutMs: 240,
  fistStationaryRadius: 0.08,
  fistTtsDebounceMs: 25,
  fistDwellMs: 520,
  fistLockCooldownMs: 950,
  mouseTakeoverMinMovePx: 18
};

const MIN_SPAN_FLOOR = 0.08;
const DELTA_ZERO_EPS = 1e-6;
const ORBIT_VEL_ZERO_EPS = 0.002;
const TWO_HAND_VEL_ZERO_EPS = 0.006;
const VEL_EMA_TAU_SEC = 0.025;
const QUAT_SMOOTH_TAU_SEC = 0.018;
const ANALOG_SMOOTH_TAU_SEC = 0.016;
const BROWSER_MOUSE_TAKEOVER_PX = 4;

type ClutchMode = 'NONE' | 'ORBIT_1H' | 'FLY_2H' | 'FIST_1H';

interface SpatialHandSlot {
  active: boolean;
  pose: SpatialHandPose;
  absentMs: number;
  seeded: boolean;
  interpFrom: [number, number, number];
  interpTo: [number, number, number];
  interpCurrent: [number, number, number];
  interpElapsedSec: number;
  interpDurationSec: number;
  filter: OneEuroFilter3D;
  filteredPalm: [number, number, number];
  rawQuat: [number, number, number, number];
  smoothQuat: [number, number, number, number];
  rawPinch: number;
  smoothPinch: number;
  rawGrab: number;
  smoothGrab: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function deadzoneClamp(raw: number, deadzone: number, maxAbs: number): number {
  if (!Number.isFinite(raw) || Math.abs(raw) <= deadzone) return 0;
  return clamp(raw - Math.sign(raw) * deadzone, -maxAbs, maxAbs);
}

function normalizeQuatTuple(
  raw: readonly [number, number, number, number]
): [number, number, number, number] {
  const qx = Number.isFinite(raw[0]) ? raw[0] : 0;
  const qy = Number.isFinite(raw[1]) ? raw[1] : 0;
  const qz = Number.isFinite(raw[2]) ? raw[2] : 0;
  const qw = Number.isFinite(raw[3]) ? raw[3] : 1;
  const len = Math.hypot(qx, qy, qz, qw);
  if (len < 1e-6) return [0, 0, 0, 1];
  const inv = qw < 0 ? -1 / len : 1 / len;
  return [qx * inv, qy * inv, qz * inv, qw * inv];
}

/**
 * Maps canonical RH Y-up hand XY coordinates in [-1, 1] to a smooth FOV boundary proximity cue
 * and normalized unit vector pointing toward the nearest breached camera edge.
 */
export function computeFovEdgeProximity(
  x: number,
  y: number,
  startThreshold = 0.76,
  fullThreshold = 0.96
): FovEdgeProximity {
  const safeX = Number.isFinite(x) ? clamp(x, -1, 1) : 0;
  const safeY = Number.isFinite(y) ? clamp(y, -1, 1) : 0;
  const ex = smoothstep(startThreshold, fullThreshold, Math.abs(safeX));
  const ey = smoothstep(startThreshold, fullThreshold, Math.abs(safeY));
  const proximity = clamp(Math.max(ex, ey), 0, 1);
  const rawDx = Math.sign(safeX) * ex;
  const rawDy = Math.sign(safeY) * ey;
  const mag = Math.hypot(rawDx, rawDy);
  if (mag < 1e-4) {
    return { proximity: 0, dirX: 0, dirY: 0 };
  }
  return {
    proximity,
    dirX: rawDx / mag,
    dirY: rawDy / mag
  };
}

function createHandSlot(config: SpatialFlightConfig): SpatialHandSlot {
  return {
    active: false,
    pose: 'OPEN',
    absentMs: 0,
    seeded: false,
    interpFrom: [0, 0, 0],
    interpTo: [0, 0, 0],
    interpCurrent: [0, 0, 0],
    interpElapsedSec: 0,
    interpDurationSec: 1 / 30,
    filter: new OneEuroFilter3D({
      minCutoff: config.oneEuroMinCutoff,
      beta: config.oneEuroBeta,
      dCutoff: config.oneEuroDCutoff
    }),
    filteredPalm: [0, 0, 0],
    rawQuat: [0, 0, 0, 1],
    smoothQuat: [0, 0, 0, 1],
    rawPinch: 0,
    smoothPinch: 0,
    rawGrab: 0,
    smoothGrab: 0
  };
}

function resetHandSlot(slot: SpatialHandSlot): void {
  slot.active = false;
  slot.pose = 'OPEN';
  slot.absentMs = 0;
  slot.seeded = false;
  slot.interpFrom[0] = 0;
  slot.interpFrom[1] = 0;
  slot.interpFrom[2] = 0;
  slot.interpTo[0] = 0;
  slot.interpTo[1] = 0;
  slot.interpTo[2] = 0;
  slot.interpCurrent[0] = 0;
  slot.interpCurrent[1] = 0;
  slot.interpCurrent[2] = 0;
  slot.interpElapsedSec = 0;
  slot.interpDurationSec = 1 / 30;
  slot.filteredPalm[0] = 0;
  slot.filteredPalm[1] = 0;
  slot.filteredPalm[2] = 0;
  slot.rawQuat[0] = 0;
  slot.rawQuat[1] = 0;
  slot.rawQuat[2] = 0;
  slot.rawQuat[3] = 1;
  slot.smoothQuat[0] = 0;
  slot.smoothQuat[1] = 0;
  slot.smoothQuat[2] = 0;
  slot.smoothQuat[3] = 1;
  slot.rawPinch = 0;
  slot.smoothPinch = 0;
  slot.rawGrab = 0;
  slot.smoothGrab = 0;
  slot.filter.reset();
}

function makeEmptyVisualSlot(id: SpatialHandId): SpatialHandVisualSlotState {
  return {
    id,
    visible: false,
    palm: [0, 0, 0],
    quat: [0, 0, 0, 1],
    pinch: 0,
    grab: 0,
    pose: 'OPEN',
    clutched: false,
    edgeProximity: 0,
    edgeDirX: 0,
    edgeDirY: 0,
    fistDwellProgress: 0
  };
}

function makeEmptyVisualState(
  maneuver: SpatialFlightManeuver,
  viewLocked: boolean
): SpatialFlightVisualState {
  return {
    active: false,
    viewLocked,
    maneuver,
    left: makeEmptyVisualSlot('L'),
    right: makeEmptyVisualSlot('R'),
    tether: {
      active: false,
      midpoint: [0, 0, 0],
      span: 0,
      spanRatio: 0
    }
  };
}

/**
 * Raises mouse takeover deadzone in native spatial mode so light desk vibrations
 * do not interrupt 2-hand flight while deliberate mouse movement still takes over.
 */
export function shouldTriggerMouseTakeover(
  moveDistPx: number,
  isNativeSpatial: boolean,
  minNativePx = DEFAULT_SPATIAL_FLIGHT_CONFIG.mouseTakeoverMinMovePx
): boolean {
  if (!Number.isFinite(moveDistPx)) return false;
  return isNativeSpatial ? moveDistPx > minNativePx : moveDistPx > BROWSER_MOUSE_TAKEOVER_PX;
}

/**
 * Pure, DOM-free 60 FPS Pinch-Clutch spatial flight mapper consuming unsmoothed 30 Hz `aegis-spatial-bus/v1` frames.
 * - Runs a single-stage 60 FPS `OneEuroFilter3D` per hand with minimal 30->60 Hz packet interpolation.
 * - Open palms / `POINT` produce strict zero drift (Stage 2 voice-safe).
 * - 1-hand `PINCH` orbits around the movable pivot with exponential release inertia.
 * - 2-hand `PINCH` drives log zoom dolly-through, camera-relative 3D pan, and subtle deadzoned Z glide
 *   with soft axis dominance and short exponential release coasting (~0.18-0.22s decay).
 *   Horizon Roll remains strictly disabled by default.
 * - 1-hand stationary `FIST` instantly brakes all 1H and 2H inertia, triggers TTS barge-in when speaking,
 *   or toggles view lock.
 */
export class SpatialFlightController {
  private readonly config: SpatialFlightConfig;
  private readonly slots: Record<SpatialHandId, SpatialHandSlot>;

  private handsCount: 0 | 1 | 2 = 0;
  private timeSinceLastPacketMs = Infinity;
  private prevPacketTsMs: number | null = null;

  private clutchMode: ClutchMode = 'NONE';
  private clutchNeedsAnchor = false;
  private pendingReleaseFocus = false;

  // 1-hand pinch orbit state
  private orbitHandId: SpatialHandId | null = null;
  private prevOrbitX = 0;
  private prevOrbitY = 0;
  private trackedYawVel = 0;
  private trackedPitchVel = 0;
  private coastYawVel = 0;
  private coastPitchVel = 0;

  // 2-hand pinch flight state
  private flyLeftId: SpatialHandId = 'L';
  private flyRightId: SpatialHandId = 'R';
  private anchorTwoHandSpan = MIN_SPAN_FLOOR;
  private prevSpan = MIN_SPAN_FLOOR;
  private prevMidX = 0;
  private prevMidY = 0;
  private prevMidZ = 0;
  private prevAngle = 0;
  private activeTwoHandLabel: 'FLY_IN' | 'FLY_OUT' | 'PAN' = 'PAN';
  private trackedLogZoomVel = 0;
  private trackedDollyVel = 0;
  private trackedPanRightVel = 0;
  private trackedPanUpVel = 0;
  private coastLogZoomVel = 0;
  private coastDollyVel = 0;
  private coastPanRightVel = 0;
  private coastPanUpVel = 0;

  // 1-hand stationary fist state
  private fistHandId: SpatialHandId | null = null;
  private fistAnchorX = 0;
  private fistAnchorY = 0;
  private fistIsStationary = false;
  private fistStationaryMs = 0;
  private fistDwellMs = 0;
  private fistLockLatched = false;
  private fistTtsLatched = false;
  private cooldownRemainingMs = 0;

  constructor(config?: Partial<SpatialFlightConfig>) {
    this.config = {
      ...DEFAULT_SPATIAL_FLIGHT_CONFIG,
      ...config
    };
    this.slots = {
      L: createHandSlot(this.config),
      R: createHandSlot(this.config)
    };
  }

  public getConfig(): Readonly<SpatialFlightConfig> {
    return this.config;
  }

  public pushSpatialFrame(msg: SpatialHandFrameMessage, opts: SpatialFlightPushOptions): void {
    this.timeSinceLastPacketMs = 0;
    const packetDtSec = this.computePacketDtSec(msg.ts);
    this.handsCount = Math.min(2, msg.hands.length) as 0 | 1 | 2;

    if (opts.mouseActive || opts.modalBlocking) {
      this.resetTransient();
      return;
    }

    const seenL = this.ingestHandPacket(msg.hands, 'L', packetDtSec);
    const seenR = this.ingestHandPacket(msg.hands, 'R', packetDtSec);
    if (!seenL) this.slots.L.active = false;
    if (!seenR) this.slots.R.active = false;

    const pinchingHands: SpatialHandState[] = [];
    const fistHands: SpatialHandState[] = [];
    for (let i = 0; i < msg.hands.length; i++) {
      const h = msg.hands[i];
      if (h.pose === 'PINCH') {
        pinchingHands.push(h);
      } else if (h.pose === 'FIST') {
        fistHands.push(h);
      }
    }

    // Priority 1: 2-Hand PINCH (continuous 6-DoF free-fly with horizon roll off by default)
    if (pinchingHands.length >= 2) {
      this.resetFistState();
      this.clearAllCoastVelocities();
      this.trackedYawVel = 0;
      this.trackedPitchVel = 0;
      this.orbitHandId = null;

      if (opts.viewLocked) {
        this.clutchMode = 'NONE';
        this.clutchNeedsAnchor = false;
        this.clearTwoHandTrackedVelocities();
        return;
      }

      const sorted = pinchingHands
        .slice(0, 2)
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const nextLeftId = sorted[0].id;
      const nextRightId = sorted[1].id;

      if (
        this.clutchMode !== 'FLY_2H' ||
        this.flyLeftId !== nextLeftId ||
        this.flyRightId !== nextRightId
      ) {
        this.flyLeftId = nextLeftId;
        this.flyRightId = nextRightId;
        this.clutchMode = 'FLY_2H';
        this.clutchNeedsAnchor = true;
        this.activeTwoHandLabel = 'PAN';
        this.pendingReleaseFocus = true;
        this.clearTwoHandTrackedVelocities();
      }
      return;
    }

    // Priority 2: 1-Hand PINCH (360 deg orbit around freePivotPos with release inertia)
    if (pinchingHands.length === 1) {
      this.resetFistState();
      this.clearAllCoastVelocities();
      this.clearTwoHandTrackedVelocities();

      if (opts.viewLocked) {
        this.clutchMode = 'NONE';
        this.clutchNeedsAnchor = false;
        this.orbitHandId = null;
        this.trackedYawVel = 0;
        this.trackedPitchVel = 0;
        return;
      }

      const hand = pinchingHands[0];
      if (this.clutchMode !== 'ORBIT_1H' || this.orbitHandId !== hand.id) {
        this.orbitHandId = hand.id;
        this.clutchMode = 'ORBIT_1H';
        this.clutchNeedsAnchor = true;
        this.trackedYawVel = 0;
        this.trackedPitchVel = 0;
        this.pendingReleaseFocus = true;
      }
      return;
    }

    // Priority 3: 1-Hand Stationary FIST (instant brake for all 1H & 2H inertia, TTS barge-in, lock/unlock)
    if (fistHands.length === 1) {
      this.clearAllCoastVelocities();
      this.clearTwoHandTrackedVelocities();
      this.trackedYawVel = 0;
      this.trackedPitchVel = 0;
      this.orbitHandId = null;
      this.clutchNeedsAnchor = false;
      this.pendingReleaseFocus = false;

      const hand = fistHands[0];
      const fx = hand.palm[0];
      const fy = hand.palm[1];

      if (this.clutchMode !== 'FIST_1H' || this.fistHandId !== hand.id) {
        this.clutchMode = 'FIST_1H';
        this.fistHandId = hand.id;
        this.fistAnchorX = fx;
        this.fistAnchorY = fy;
        this.fistIsStationary = true;
        this.fistStationaryMs = 0;
        this.fistDwellMs = 0;
        this.fistLockLatched = false;
        this.fistTtsLatched = false;
        return;
      }

      const travel = Math.hypot(fx - this.fistAnchorX, fy - this.fistAnchorY);
      if (travel > this.config.fistStationaryRadius) {
        this.fistAnchorX = fx;
        this.fistAnchorY = fy;
        this.fistStationaryMs = 0;
        this.fistDwellMs = 0;
        this.fistIsStationary = false;
      } else {
        this.fistIsStationary = true;
      }
      return;
    }

    // Priority 4: Open Palms / POINT / 0 Hands (release clutch cleanly into optional short inertia)
    this.releaseCurrentClutch(opts.viewLocked);
  }

  public tick(dtSec: number, opts: SpatialFlightTickOptions): SpatialFlightTickOutput {
    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / 60, 0.001, 0.05);
    const dtMs = dt * 1000;
    this.cooldownRemainingMs = Math.max(0, this.cooldownRemainingMs - dtMs);
    this.timeSinceLastPacketMs += dtMs;

    if (opts.mouseActive || opts.modalBlocking) {
      this.resetTransient();
      return this.emptyOutput(opts.viewLocked ? 'LOCKED' : 'IDLE', opts.viewLocked);
    }

    this.advanceSlotFilters(dt, dtMs);

    const isStale = this.timeSinceLastPacketMs > this.config.staleFrameTimeoutMs;
    if (isStale && this.clutchMode !== 'NONE') {
      this.releaseCurrentClutch(opts.viewLocked);
    }

    let fistTtsInterruptTriggered = false;
    let fistLockTriggered = false;
    if (this.clutchMode === 'FIST_1H' && this.fistIsStationary) {
      this.fistStationaryMs += dtMs;
      if (
        opts.ttsSpeaking &&
        !this.fistTtsLatched &&
        this.fistStationaryMs >= this.config.fistTtsDebounceMs
      ) {
        fistTtsInterruptTriggered = true;
        this.fistTtsLatched = true;
        this.fistDwellMs = 0;
      } else if (
        !opts.ttsSpeaking &&
        !this.fistTtsLatched &&
        !this.fistLockLatched &&
        this.cooldownRemainingMs <= 0
      ) {
        this.fistDwellMs += dtMs;
        if (this.fistDwellMs >= this.config.fistDwellMs) {
          fistLockTriggered = true;
          this.fistLockLatched = true;
          this.cooldownRemainingMs = this.config.fistLockCooldownMs;
        }
      }
    }
    const fistDwellProgress =
      this.clutchMode === 'FIST_1H'
        ? this.fistLockLatched
          ? 1
          : clamp(this.fistDwellMs / Math.max(1, this.config.fistDwellMs), 0, 1)
        : 0;

    if (opts.viewLocked) {
      this.clearAllCoastVelocities();
      this.clearTwoHandTrackedVelocities();
      this.trackedYawVel = 0;
      this.trackedPitchVel = 0;
      this.clutchNeedsAnchor = false;
      this.pendingReleaseFocus = false;
      return {
        ...this.emptyOutput('LOCKED', true),
        fistStationaryMs: this.fistStationaryMs,
        fistDwellProgress,
        fistTtsInterruptTriggered,
        fistLockTriggered,
        visual: this.buildVisualState('LOCKED', true, isStale, fistDwellProgress)
      };
    }

    let yawDelta = 0;
    let pitchDelta = 0;
    let logZoomDelta = 0;
    let dollyDelta = 0;
    let panRight = 0;
    let panUp = 0;
    let rollDelta = 0;
    let orbitCoasting = false;
    let twoHandCoasting = false;

    const panScale = clamp(
      Number.isFinite(opts.panSpeedScale) ? (opts.panSpeedScale as number) : 1.0,
      0.25,
      2.5
    );
    const dtScale = dt * 30;
    const velBlend = 1 - Math.exp(-dt / VEL_EMA_TAU_SEC);

    if (this.clutchMode === 'FLY_2H') {
      const slotL = this.slots[this.flyLeftId];
      const slotR = this.slots[this.flyRightId];
      const pL = slotL.filteredPalm;
      const pR = slotR.filteredPalm;
      const span = Math.max(MIN_SPAN_FLOOR, Math.hypot(pR[0] - pL[0], pR[1] - pL[1]));
      const midX = (pL[0] + pR[0]) * 0.5;
      const midY = (pL[1] + pR[1]) * 0.5;
      const midZ = (pL[2] + pR[2]) * 0.5;
      const angle = Math.atan2(pR[1] - pL[1], pR[0] - pL[0]);

      if (this.clutchNeedsAnchor) {
        this.anchorTwoHandSpan = span;
        this.prevSpan = span;
        this.prevMidX = midX;
        this.prevMidY = midY;
        this.prevMidZ = midZ;
        this.prevAngle = angle;
        this.clutchNeedsAnchor = false;
      } else {
        const rawLog = Math.log(span / this.prevSpan);
        const maxLogInput = this.config.maxLogZoomStep / Math.max(1e-4, this.config.spreadLogGain);
        const rawDLog =
          -deadzoneClamp(rawLog, this.config.spreadLogDeadzone * dtScale, maxLogInput) *
          this.config.spreadLogGain;

        const maxPanInput = this.config.maxPanStep / Math.max(1e-4, this.config.panGain);
        const rawDPanRight =
          -deadzoneClamp(midX - this.prevMidX, this.config.panDeadzone * dtScale, maxPanInput) *
          this.config.panGain;
        const rawDPanUp =
          -deadzoneClamp(midY - this.prevMidY, this.config.panDeadzone * dtScale, maxPanInput) *
          this.config.panGain;

        const maxDepthInput = this.config.maxDepthStep / Math.max(1e-4, this.config.depthGlideGain);
        const rawDDolly =
          -deadzoneClamp(midZ - this.prevMidZ, this.config.depthDeadzone * dtScale, maxDepthInput) *
          this.config.depthGlideGain;

        // Soft axis dominance: keep straight zoom/dolly locked on rail and prevent pan jitter from zooming
        const spreadEnergy = Math.abs(rawDLog);
        const panEnergy = Math.hypot(rawDPanRight, rawDPanUp);
        const spreadDomStrength =
          spreadEnergy > DELTA_ZERO_EPS
            ? smoothstep(
                this.config.axisDominanceStartRatio,
                this.config.axisDominanceFullRatio,
                spreadEnergy / Math.max(panEnergy, DELTA_ZERO_EPS)
              )
            : 0;
        const panDomStrength =
          panEnergy > DELTA_ZERO_EPS
            ? smoothstep(
                this.config.axisDominanceStartRatio,
                this.config.axisDominanceFullRatio,
                panEnergy / Math.max(spreadEnergy, DELTA_ZERO_EPS)
              )
            : 0;

        logZoomDelta = rawDLog * (1 - this.config.panDominanceDamp * panDomStrength) || 0;
        const basePanRight =
          rawDPanRight * (1 - this.config.spreadDominanceDamp * spreadDomStrength) || 0;
        const basePanUp =
          rawDPanUp * (1 - this.config.spreadDominanceDamp * spreadDomStrength) || 0;
        dollyDelta =
          rawDDolly *
            (1 - this.config.spreadDominanceDamp * spreadDomStrength) *
            (1 - this.config.panDominanceDamp * panDomStrength) || 0;

        panRight = basePanRight * panScale || 0;
        panUp = basePanUp * panScale || 0;

        if (this.config.enableHorizonRoll) {
          const rawAngle = wrapAngleDeltaPi(angle - this.prevAngle);
          const maxRollInput = this.config.maxRollStepRad / Math.max(1e-4, this.config.rollGain);
          rollDelta =
            deadzoneClamp(rawAngle, this.config.rollDeadzone * dtScale, maxRollInput) *
            this.config.rollGain;
        }

        const instLogZoomVel = clamp(
          logZoomDelta / dt,
          -this.config.twoHandMaxReleaseLogZoomSpeed,
          this.config.twoHandMaxReleaseLogZoomSpeed
        );
        const instDollyVel = clamp(
          dollyDelta / dt,
          -this.config.twoHandMaxReleaseDollySpeed,
          this.config.twoHandMaxReleaseDollySpeed
        );
        const instPanRightVel = clamp(
          basePanRight / dt,
          -this.config.twoHandMaxReleasePanSpeed,
          this.config.twoHandMaxReleasePanSpeed
        );
        const instPanUpVel = clamp(
          basePanUp / dt,
          -this.config.twoHandMaxReleasePanSpeed,
          this.config.twoHandMaxReleasePanSpeed
        );

        this.trackedLogZoomVel += (instLogZoomVel - this.trackedLogZoomVel) * velBlend;
        this.trackedDollyVel += (instDollyVel - this.trackedDollyVel) * velBlend;
        this.trackedPanRightVel += (instPanRightVel - this.trackedPanRightVel) * velBlend;
        this.trackedPanUpVel += (instPanUpVel - this.trackedPanUpVel) * velBlend;

        const outSpreadMag = Math.abs(logZoomDelta) + Math.abs(dollyDelta);
        const outPanMag = Math.hypot(basePanRight, basePanUp);
        if (outSpreadMag > 0.001 && outSpreadMag >= outPanMag) {
          this.activeTwoHandLabel = logZoomDelta + dollyDelta <= 0 ? 'FLY_IN' : 'FLY_OUT';
        } else if (outPanMag > 0.0015) {
          this.activeTwoHandLabel = 'PAN';
        }

        this.prevSpan = span;
        this.prevMidX = midX;
        this.prevMidY = midY;
        this.prevMidZ = midZ;
        this.prevAngle = angle;
      }
    } else if (this.clutchMode === 'ORBIT_1H' && this.orbitHandId !== null) {
      const palm = this.slots[this.orbitHandId].filteredPalm;
      const px = palm[0];
      const py = palm[1];

      if (this.clutchNeedsAnchor) {
        this.prevOrbitX = px;
        this.prevOrbitY = py;
        this.clutchNeedsAnchor = false;
      } else {
        const maxYawInput = this.config.maxOrbitStepRad / Math.max(1e-4, this.config.orbitYawGain);
        const maxPitchInput = this.config.maxOrbitStepRad / Math.max(1e-4, this.config.orbitPitchGain);
        yawDelta =
          -deadzoneClamp(px - this.prevOrbitX, this.config.orbitDeadzone * dtScale, maxYawInput) *
          this.config.orbitYawGain;
        pitchDelta =
          -deadzoneClamp(py - this.prevOrbitY, this.config.orbitDeadzone * dtScale, maxPitchInput) *
          this.config.orbitPitchGain;

        const instYawVel = clamp(
          yawDelta / dt,
          -this.config.orbitMaxReleaseSpeed,
          this.config.orbitMaxReleaseSpeed
        );
        const instPitchVel = clamp(
          pitchDelta / dt,
          -this.config.orbitMaxReleaseSpeed,
          this.config.orbitMaxReleaseSpeed
        );
        this.trackedYawVel += (instYawVel - this.trackedYawVel) * velBlend;
        this.trackedPitchVel += (instPitchVel - this.trackedPitchVel) * velBlend;

        this.prevOrbitX = px;
        this.prevOrbitY = py;
      }
    } else if (this.clutchMode === 'NONE') {
      const orbitSpeed = Math.hypot(this.coastYawVel, this.coastPitchVel);
      if (orbitSpeed > ORBIT_VEL_ZERO_EPS) {
        orbitCoasting = true;
        yawDelta = this.coastYawVel * dt;
        pitchDelta = this.coastPitchVel * dt;
        const damp = Math.exp(-this.config.orbitReleaseInertiaDecay * dt);
        this.coastYawVel *= damp;
        this.coastPitchVel *= damp;
        if (Math.hypot(this.coastYawVel, this.coastPitchVel) <= ORBIT_VEL_ZERO_EPS) {
          this.coastYawVel = 0;
          this.coastPitchVel = 0;
        }
      }

      const twoHandSpeed = Math.hypot(
        this.coastLogZoomVel,
        this.coastDollyVel,
        this.coastPanRightVel,
        this.coastPanUpVel
      );
      if (twoHandSpeed > TWO_HAND_VEL_ZERO_EPS) {
        twoHandCoasting = true;
        logZoomDelta = this.coastLogZoomVel * dt;
        dollyDelta = this.coastDollyVel * dt;
        panRight = this.coastPanRightVel * dt * panScale;
        panUp = this.coastPanUpVel * dt * panScale;
        const damp2H = Math.exp(-this.config.twoHandReleaseInertiaDecay * dt);
        this.coastLogZoomVel *= damp2H;
        this.coastDollyVel *= damp2H;
        this.coastPanRightVel *= damp2H;
        this.coastPanUpVel *= damp2H;
        if (
          Math.hypot(
            this.coastLogZoomVel,
            this.coastDollyVel,
            this.coastPanRightVel,
            this.coastPanUpVel
          ) <= TWO_HAND_VEL_ZERO_EPS
        ) {
          this.clearTwoHandCoastVelocities();
        }
      }
    }

    const hasMotion =
      Math.abs(yawDelta) > DELTA_ZERO_EPS ||
      Math.abs(pitchDelta) > DELTA_ZERO_EPS ||
      Math.abs(logZoomDelta) > DELTA_ZERO_EPS ||
      Math.abs(dollyDelta) > DELTA_ZERO_EPS ||
      Math.abs(panRight) > DELTA_ZERO_EPS ||
      Math.abs(panUp) > DELTA_ZERO_EPS ||
      Math.abs(rollDelta) > DELTA_ZERO_EPS;

    const activeFlight =
      this.clutchMode === 'ORBIT_1H' || this.clutchMode === 'FLY_2H' || hasMotion;

    const releaseSatelliteFocus = this.pendingReleaseFocus && activeFlight;
    if (releaseSatelliteFocus) {
      this.pendingReleaseFocus = false;
    }

    let maneuver: SpatialFlightManeuver;
    if (this.clutchMode === 'FIST_1H') {
      maneuver = 'FIST_HOLD';
    } else if (this.clutchMode === 'FLY_2H' || twoHandCoasting) {
      maneuver = this.activeTwoHandLabel;
    } else if (this.clutchMode === 'ORBIT_1H' || orbitCoasting) {
      maneuver = 'ORBIT';
    } else if (this.handsCount > 0) {
      maneuver = 'NEUTRAL';
    } else {
      maneuver = 'IDLE';
    }

    return {
      yawDelta,
      pitchDelta,
      logZoomDelta,
      dollyDelta,
      panRight,
      panUp,
      rollDelta,
      maneuver,
      activeFlight,
      releaseSatelliteFocus,
      fistStationaryMs: this.fistStationaryMs,
      fistDwellProgress,
      fistTtsInterruptTriggered,
      fistLockTriggered,
      visual: this.buildVisualState(maneuver, false, isStale, fistDwellProgress)
    };
  }

  public reset(): void {
    this.resetTransient();
    this.handsCount = 0;
    this.timeSinceLastPacketMs = Infinity;
    this.prevPacketTsMs = null;
    this.cooldownRemainingMs = 0;
  }

  private ingestHandPacket(
    hands: SpatialHandState[],
    id: SpatialHandId,
    packetDtSec: number
  ): boolean {
    const hand = hands.find((h) => h.id === id);
    if (!hand) return false;

    const slot = this.slots[id];
    const [rx, ry, rz] = hand.palm;
    const normQuat = normalizeQuatTuple(hand.quat);
    const pinch = Number.isFinite(hand.pinch) ? clamp(hand.pinch, 0, 1) : 0;
    const grab = Number.isFinite(hand.grab) ? clamp(hand.grab, 0, 1) : 0;

    slot.active = true;
    slot.pose = hand.pose;
    slot.absentMs = 0;
    slot.rawQuat[0] = normQuat[0];
    slot.rawQuat[1] = normQuat[1];
    slot.rawQuat[2] = normQuat[2];
    slot.rawQuat[3] = normQuat[3];
    slot.rawPinch = pinch;
    slot.rawGrab = grab;

    if (!slot.seeded) {
      slot.seeded = true;
      slot.interpFrom[0] = rx;
      slot.interpFrom[1] = ry;
      slot.interpFrom[2] = rz;
      slot.interpTo[0] = rx;
      slot.interpTo[1] = ry;
      slot.interpTo[2] = rz;
      slot.interpCurrent[0] = rx;
      slot.interpCurrent[1] = ry;
      slot.interpCurrent[2] = rz;
      slot.interpElapsedSec = 0;
      slot.interpDurationSec = clamp(packetDtSec, 1 / 120, this.config.interpMaxDurationSec);
      slot.filteredPalm[0] = rx;
      slot.filteredPalm[1] = ry;
      slot.filteredPalm[2] = rz;
      slot.smoothQuat[0] = normQuat[0];
      slot.smoothQuat[1] = normQuat[1];
      slot.smoothQuat[2] = normQuat[2];
      slot.smoothQuat[3] = normQuat[3];
      slot.smoothPinch = pinch;
      slot.smoothGrab = grab;
      slot.filter.seed(rx, ry, rz);
      return true;
    }

    slot.interpFrom[0] = slot.interpCurrent[0];
    slot.interpFrom[1] = slot.interpCurrent[1];
    slot.interpFrom[2] = slot.interpCurrent[2];
    slot.interpTo[0] = rx;
    slot.interpTo[1] = ry;
    slot.interpTo[2] = rz;
    slot.interpElapsedSec = 0;
    slot.interpDurationSec = clamp(packetDtSec, 1 / 120, this.config.interpMaxDurationSec);
    return true;
  }

  private advanceSlotFilters(dtSec: number, dtMs: number): void {
    for (const id of ['L', 'R'] as const) {
      const slot = this.slots[id];
      if (!slot.active) {
        if (slot.seeded) {
          slot.absentMs += dtMs;
          if (slot.absentMs >= this.config.handSlotResetMs) {
            resetHandSlot(slot);
          }
        }
        continue;
      }

      slot.interpElapsedSec += dtSec;
      const u = clamp(slot.interpElapsedSec / Math.max(1 / 120, slot.interpDurationSec), 0, 1);
      const ix = slot.interpFrom[0] + (slot.interpTo[0] - slot.interpFrom[0]) * u;
      const iy = slot.interpFrom[1] + (slot.interpTo[1] - slot.interpFrom[1]) * u;
      const iz = slot.interpFrom[2] + (slot.interpTo[2] - slot.interpFrom[2]) * u;
      slot.interpCurrent[0] = ix;
      slot.interpCurrent[1] = iy;
      slot.interpCurrent[2] = iz;

      const filtered = slot.filter.filter(ix, iy, iz, dtSec);
      slot.filteredPalm[0] = filtered[0];
      slot.filteredPalm[1] = filtered[1];
      slot.filteredPalm[2] = filtered[2];

      // Hemisphere-aligned 60 FPS quaternion NLERP + analog pinch/grab smoothing
      const alphaQ = 1 - Math.exp(-dtSec / QUAT_SMOOTH_TAU_SEC);
      const sx = slot.smoothQuat[0];
      const sy = slot.smoothQuat[1];
      const sz = slot.smoothQuat[2];
      const sw = slot.smoothQuat[3];
      const tx = slot.rawQuat[0];
      const ty = slot.rawQuat[1];
      const tz = slot.rawQuat[2];
      const tw = slot.rawQuat[3];
      const dot = sx * tx + sy * ty + sz * tz + sw * tw;
      const sign = dot < 0 ? -1 : 1;
      const qx = sx + (tx * sign - sx) * alphaQ;
      const qy = sy + (ty * sign - sy) * alphaQ;
      const qz = sz + (tz * sign - sz) * alphaQ;
      const qw = sw + (tw * sign - sw) * alphaQ;
      const qLen = Math.hypot(qx, qy, qz, qw);
      if (qLen > 1e-6) {
        const inv = qw < 0 ? -1 / qLen : 1 / qLen;
        slot.smoothQuat[0] = qx * inv;
        slot.smoothQuat[1] = qy * inv;
        slot.smoothQuat[2] = qz * inv;
        slot.smoothQuat[3] = qw * inv;
      }

      const alphaA = 1 - Math.exp(-dtSec / ANALOG_SMOOTH_TAU_SEC);
      slot.smoothPinch = clamp(slot.smoothPinch + (slot.rawPinch - slot.smoothPinch) * alphaA, 0, 1);
      slot.smoothGrab = clamp(slot.smoothGrab + (slot.rawGrab - slot.smoothGrab) * alphaA, 0, 1);
    }
  }

  private releaseCurrentClutch(viewLocked: boolean): void {
    if (this.clutchMode === 'ORBIT_1H' && !viewLocked) {
      this.clearTwoHandCoastVelocities();
      const releaseSpeed = Math.hypot(this.trackedYawVel, this.trackedPitchVel);
      if (releaseSpeed >= this.config.orbitMinReleaseSpeed) {
        this.coastYawVel = clamp(
          this.trackedYawVel,
          -this.config.orbitMaxReleaseSpeed,
          this.config.orbitMaxReleaseSpeed
        );
        this.coastPitchVel = clamp(
          this.trackedPitchVel,
          -this.config.orbitMaxReleaseSpeed,
          this.config.orbitMaxReleaseSpeed
        );
      } else {
        this.coastYawVel = 0;
        this.coastPitchVel = 0;
      }
    } else if (this.clutchMode === 'FLY_2H' && !viewLocked) {
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      const speed2H = Math.hypot(
        this.trackedLogZoomVel,
        this.trackedDollyVel,
        this.trackedPanRightVel,
        this.trackedPanUpVel
      );
      if (speed2H >= this.config.twoHandMinReleaseSpeed) {
        this.coastLogZoomVel = clamp(
          this.trackedLogZoomVel,
          -this.config.twoHandMaxReleaseLogZoomSpeed,
          this.config.twoHandMaxReleaseLogZoomSpeed
        );
        this.coastDollyVel = clamp(
          this.trackedDollyVel,
          -this.config.twoHandMaxReleaseDollySpeed,
          this.config.twoHandMaxReleaseDollySpeed
        );
        this.coastPanRightVel = clamp(
          this.trackedPanRightVel,
          -this.config.twoHandMaxReleasePanSpeed,
          this.config.twoHandMaxReleasePanSpeed
        );
        this.coastPanUpVel = clamp(
          this.trackedPanUpVel,
          -this.config.twoHandMaxReleasePanSpeed,
          this.config.twoHandMaxReleasePanSpeed
        );
      } else {
        this.clearTwoHandCoastVelocities();
      }
    }

    this.clutchMode = 'NONE';
    this.clutchNeedsAnchor = false;
    this.orbitHandId = null;
    this.trackedYawVel = 0;
    this.trackedPitchVel = 0;
    this.clearTwoHandTrackedVelocities();
    this.pendingReleaseFocus = false;
    this.resetFistState();
  }

  private resetTransient(): void {
    this.clutchMode = 'NONE';
    this.clutchNeedsAnchor = false;
    this.pendingReleaseFocus = false;
    this.orbitHandId = null;
    this.trackedYawVel = 0;
    this.trackedPitchVel = 0;
    this.clearTwoHandTrackedVelocities();
    this.clearAllCoastVelocities();
    resetHandSlot(this.slots.L);
    resetHandSlot(this.slots.R);
    this.resetFistState();
  }

  private clearTwoHandTrackedVelocities(): void {
    this.trackedLogZoomVel = 0;
    this.trackedDollyVel = 0;
    this.trackedPanRightVel = 0;
    this.trackedPanUpVel = 0;
  }

  private clearTwoHandCoastVelocities(): void {
    this.coastLogZoomVel = 0;
    this.coastDollyVel = 0;
    this.coastPanRightVel = 0;
    this.coastPanUpVel = 0;
  }

  private clearAllCoastVelocities(): void {
    this.coastYawVel = 0;
    this.coastPitchVel = 0;
    this.clearTwoHandCoastVelocities();
  }

  private resetFistState(): void {
    this.fistHandId = null;
    this.fistIsStationary = false;
    this.fistStationaryMs = 0;
    this.fistDwellMs = 0;
    this.fistLockLatched = false;
    this.fistTtsLatched = false;
  }

  private computePacketDtSec(tsMs: number): number {
    if (!Number.isFinite(tsMs)) {
      return 1 / 30;
    }
    const prev = this.prevPacketTsMs;
    this.prevPacketTsMs = tsMs;
    if (prev === null || tsMs <= prev) {
      return 1 / 30;
    }
    return clamp((tsMs - prev) / 1000, 0.016, 0.08);
  }

  private buildVisualSlot(
    id: SpatialHandId,
    viewLocked: boolean,
    isStale: boolean,
    fistDwellProgress: number
  ): SpatialHandVisualSlotState {
    const slot = this.slots[id];
    const visible = !isStale && slot.active && slot.seeded;
    if (!visible) {
      return makeEmptyVisualSlot(id);
    }
    const px = slot.filteredPalm[0];
    const py = slot.filteredPalm[1];
    const pz = slot.filteredPalm[2];
    const edge = computeFovEdgeProximity(px, py);
    const clutched =
      !viewLocked &&
      (this.clutchMode === 'FLY_2H' ||
        (this.clutchMode === 'ORBIT_1H' && this.orbitHandId === id));
    const slotDwell =
      this.clutchMode === 'FIST_1H' && this.fistHandId === id ? fistDwellProgress : 0;

    return {
      id,
      visible: true,
      palm: [px, py, pz],
      quat: [
        slot.smoothQuat[0],
        slot.smoothQuat[1],
        slot.smoothQuat[2],
        slot.smoothQuat[3]
      ],
      pinch: slot.smoothPinch,
      grab: slot.smoothGrab,
      pose: slot.pose,
      clutched,
      edgeProximity: edge.proximity,
      edgeDirX: edge.dirX,
      edgeDirY: edge.dirY,
      fistDwellProgress: slotDwell
    };
  }

  private buildVisualState(
    maneuver: SpatialFlightManeuver,
    viewLocked: boolean,
    isStale: boolean,
    fistDwellProgress: number
  ): SpatialFlightVisualState {
    const left = this.buildVisualSlot('L', viewLocked, isStale, fistDwellProgress);
    const right = this.buildVisualSlot('R', viewLocked, isStale, fistDwellProgress);
    const active = left.visible || right.visible;

    const tetherActive =
      !isStale &&
      !viewLocked &&
      this.clutchMode === 'FLY_2H' &&
      left.visible &&
      right.visible;

    let midpoint: [number, number, number] = [0, 0, 0];
    let span = 0;
    let spanRatio = 0;
    if (tetherActive) {
      midpoint = [
        (left.palm[0] + right.palm[0]) * 0.5,
        (left.palm[1] + right.palm[1]) * 0.5,
        (left.palm[2] + right.palm[2]) * 0.5
      ];
      span = Math.hypot(right.palm[0] - left.palm[0], right.palm[1] - left.palm[1]);
      spanRatio = clamp(
        Math.log(Math.max(MIN_SPAN_FLOOR, span) / Math.max(MIN_SPAN_FLOOR, this.anchorTwoHandSpan)),
        -1.5,
        1.5
      );
    }

    return {
      active,
      viewLocked,
      maneuver,
      left,
      right,
      tether: {
        active: tetherActive,
        midpoint,
        span,
        spanRatio
      }
    };
  }

  private emptyOutput(
    maneuver: SpatialFlightManeuver,
    viewLocked = false
  ): SpatialFlightTickOutput {
    return {
      yawDelta: 0,
      pitchDelta: 0,
      logZoomDelta: 0,
      dollyDelta: 0,
      panRight: 0,
      panUp: 0,
      rollDelta: 0,
      maneuver,
      activeFlight: false,
      releaseSatelliteFocus: false,
      fistStationaryMs: 0,
      fistDwellProgress: 0,
      fistTtsInterruptTriggered: false,
      fistLockTriggered: false,
      visual: makeEmptyVisualState(maneuver, viewLocked)
    };
  }
}
