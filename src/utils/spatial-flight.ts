import { wrapAngleDeltaPi } from './hand-gestures';
import type { SpatialHandFrameMessage, SpatialHandId, SpatialHandState } from './spatial-protocol';

export type SpatialFlightManeuver =
  | 'IDLE'
  | 'NEUTRAL'
  | 'ORBIT'
  | 'FLY_IN'
  | 'FLY_OUT'
  | 'PAN'
  | 'FIST_HOLD'
  | 'LOCKED';

export interface SpatialFlightConfig {
  enableHorizonRoll: boolean;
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
  rollGain: number;
  rollDeadzone: number;
  maxRollStepRad: number;
  paceTauSec: number;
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
}

export const DEFAULT_SPATIAL_FLIGHT_CONFIG: Readonly<SpatialFlightConfig> = {
  enableHorizonRoll: false,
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
  rollGain: 0.85,
  rollDeadzone: 0.035,
  maxRollStepRad: 0.18,
  paceTauSec: 0.022,
  staleFrameTimeoutMs: 240,
  fistStationaryRadius: 0.08,
  fistTtsDebounceMs: 25,
  fistDwellMs: 520,
  fistLockCooldownMs: 950,
  mouseTakeoverMinMovePx: 18
};

const MIN_SPAN_FLOOR = 0.08;
const PENDING_ZERO_EPS = 1e-6;
const VEL_ZERO_EPS = 0.002;
const BACKLOG_MULT = 2.5;
const BROWSER_MOUSE_TAKEOVER_PX = 4;

type ClutchMode = 'NONE' | 'ORBIT_1H' | 'FLY_2H' | 'FIST_1H';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function deadzoneClamp(raw: number, deadzone: number, maxAbs: number): number {
  if (!Number.isFinite(raw) || Math.abs(raw) <= deadzone) return 0;
  return clamp(raw - Math.sign(raw) * deadzone, -maxAbs, maxAbs);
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
 * Pure, DOM-free 60 FPS Pinch-Clutch spatial flight mapper consuming 30 Hz `aegis-spatial-bus/v1` frames.
 * - Open palms / `POINT` produce strict zero drift (Stage 2 voice-safe).
 * - 1-hand `PINCH` orbits around the movable pivot with critically-damped release inertia.
 * - 2-hand `PINCH` drives log zoom dolly-through, camera-relative 3D pan, and subtle deadzoned Z glide
 *   with Horizon Roll strictly disabled by default.
 * - 1-hand stationary `FIST` brakes inertia, triggers TTS barge-in when speaking, or toggles view lock.
 */
export class SpatialFlightController {
  private readonly config: SpatialFlightConfig;

  private handsCount: 0 | 1 | 2 = 0;
  private timeSinceLastPacketMs = Infinity;
  private prevPacketTsMs: number | null = null;

  private clutchMode: ClutchMode = 'NONE';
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
  private prevSpan = MIN_SPAN_FLOOR;
  private prevMidX = 0;
  private prevMidY = 0;
  private prevMidZ = 0;
  private prevAngle = 0;
  private activeTwoHandLabel: 'FLY_IN' | 'FLY_OUT' | 'PAN' = 'PAN';

  // Paced pending deltas distributed smoothly across 60-144 FPS ticks
  private pendingYaw = 0;
  private pendingPitch = 0;
  private pendingLogZoom = 0;
  private pendingDolly = 0;
  private pendingPanRight = 0;
  private pendingPanUp = 0;
  private pendingRoll = 0;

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
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      this.trackedYawVel = 0;
      this.trackedPitchVel = 0;
      this.pendingYaw = 0;
      this.pendingPitch = 0;
      this.orbitHandId = null;

      if (opts.viewLocked) {
        this.clutchMode = 'NONE';
        this.clearPendingMotion();
        return;
      }

      const sorted = pinchingHands.slice(0, 2).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      const hL = sorted[0];
      const hR = sorted[1];
      const pL = hL.palm;
      const pR = hR.palm;

      const span = Math.max(MIN_SPAN_FLOOR, Math.hypot(pR[0] - pL[0], pR[1] - pL[1]));
      const midX = (pL[0] + pR[0]) * 0.5;
      const midY = (pL[1] + pR[1]) * 0.5;
      const midZ = (pL[2] + pR[2]) * 0.5;
      const angle = Math.atan2(pR[1] - pL[1], pR[0] - pL[0]);

      if (this.clutchMode !== 'FLY_2H') {
        this.prevSpan = span;
        this.prevMidX = midX;
        this.prevMidY = midY;
        this.prevMidZ = midZ;
        this.prevAngle = angle;
        this.clutchMode = 'FLY_2H';
        this.activeTwoHandLabel = 'PAN';
        this.pendingReleaseFocus = true;
        return;
      }

      const rawLog = Math.log(span / this.prevSpan);
      const maxLogInput = this.config.maxLogZoomStep / Math.max(1e-4, this.config.spreadLogGain);
      const dLog =
        -deadzoneClamp(rawLog, this.config.spreadLogDeadzone, maxLogInput) * this.config.spreadLogGain;

      const maxPanInput = this.config.maxPanStep / Math.max(1e-4, this.config.panGain);
      const dPanRight =
        -deadzoneClamp(midX - this.prevMidX, this.config.panDeadzone, maxPanInput) * this.config.panGain;
      const dPanUp =
        -deadzoneClamp(midY - this.prevMidY, this.config.panDeadzone, maxPanInput) * this.config.panGain;

      const maxDepthInput = this.config.maxDepthStep / Math.max(1e-4, this.config.depthGlideGain);
      const dDolly =
        -deadzoneClamp(midZ - this.prevMidZ, this.config.depthDeadzone, maxDepthInput) *
        this.config.depthGlideGain;

      let dRoll = 0;
      if (this.config.enableHorizonRoll) {
        const rawAngle = wrapAngleDeltaPi(angle - this.prevAngle);
        const maxRollInput = this.config.maxRollStepRad / Math.max(1e-4, this.config.rollGain);
        dRoll =
          deadzoneClamp(rawAngle, this.config.rollDeadzone, maxRollInput) * this.config.rollGain;
      }

      this.pendingLogZoom = clamp(
        this.pendingLogZoom + dLog,
        -this.config.maxLogZoomStep * BACKLOG_MULT,
        this.config.maxLogZoomStep * BACKLOG_MULT
      );
      this.pendingPanRight = clamp(
        this.pendingPanRight + dPanRight,
        -this.config.maxPanStep * BACKLOG_MULT,
        this.config.maxPanStep * BACKLOG_MULT
      );
      this.pendingPanUp = clamp(
        this.pendingPanUp + dPanUp,
        -this.config.maxPanStep * BACKLOG_MULT,
        this.config.maxPanStep * BACKLOG_MULT
      );
      this.pendingDolly = clamp(
        this.pendingDolly + dDolly,
        -this.config.maxDepthStep * BACKLOG_MULT,
        this.config.maxDepthStep * BACKLOG_MULT
      );
      this.pendingRoll = this.config.enableHorizonRoll
        ? clamp(
            this.pendingRoll + dRoll,
            -this.config.maxRollStepRad * BACKLOG_MULT,
            this.config.maxRollStepRad * BACKLOG_MULT
          )
        : 0;

      if (dLog < -0.002 || dDolly < -0.002) {
        this.activeTwoHandLabel = 'FLY_IN';
      } else if (dLog > 0.002 || dDolly > 0.002) {
        this.activeTwoHandLabel = 'FLY_OUT';
      } else if (Math.hypot(dPanRight, dPanUp) > 0.003) {
        this.activeTwoHandLabel = 'PAN';
      }

      this.prevSpan = span;
      this.prevMidX = midX;
      this.prevMidY = midY;
      this.prevMidZ = midZ;
      this.prevAngle = angle;
      return;
    }

    // Priority 2: 1-Hand PINCH (360 deg orbit around freePivotPos with release inertia)
    if (pinchingHands.length === 1) {
      this.resetFistState();
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      this.pendingLogZoom = 0;
      this.pendingDolly = 0;
      this.pendingPanRight = 0;
      this.pendingPanUp = 0;
      this.pendingRoll = 0;

      if (opts.viewLocked) {
        this.clutchMode = 'NONE';
        this.orbitHandId = null;
        this.trackedYawVel = 0;
        this.trackedPitchVel = 0;
        this.clearPendingMotion();
        return;
      }

      const hand = pinchingHands[0];
      const px = hand.palm[0];
      const py = hand.palm[1];

      if (this.clutchMode !== 'ORBIT_1H' || this.orbitHandId !== hand.id) {
        this.prevOrbitX = px;
        this.prevOrbitY = py;
        this.orbitHandId = hand.id;
        this.clutchMode = 'ORBIT_1H';
        this.trackedYawVel = 0;
        this.trackedPitchVel = 0;
        this.pendingReleaseFocus = true;
        return;
      }

      const maxYawInput = this.config.maxOrbitStepRad / Math.max(1e-4, this.config.orbitYawGain);
      const maxPitchInput = this.config.maxOrbitStepRad / Math.max(1e-4, this.config.orbitPitchGain);
      const dYaw =
        -deadzoneClamp(px - this.prevOrbitX, this.config.orbitDeadzone, maxYawInput) *
        this.config.orbitYawGain;
      const dPitch =
        -deadzoneClamp(py - this.prevOrbitY, this.config.orbitDeadzone, maxPitchInput) *
        this.config.orbitPitchGain;

      this.pendingYaw = clamp(
        this.pendingYaw + dYaw,
        -this.config.maxOrbitStepRad * BACKLOG_MULT,
        this.config.maxOrbitStepRad * BACKLOG_MULT
      );
      this.pendingPitch = clamp(
        this.pendingPitch + dPitch,
        -this.config.maxOrbitStepRad * BACKLOG_MULT,
        this.config.maxOrbitStepRad * BACKLOG_MULT
      );

      const instYawVel = clamp(
        dYaw / packetDtSec,
        -this.config.orbitMaxReleaseSpeed,
        this.config.orbitMaxReleaseSpeed
      );
      const instPitchVel = clamp(
        dPitch / packetDtSec,
        -this.config.orbitMaxReleaseSpeed,
        this.config.orbitMaxReleaseSpeed
      );
      this.trackedYawVel = this.trackedYawVel * 0.45 + instYawVel * 0.55;
      this.trackedPitchVel = this.trackedPitchVel * 0.45 + instPitchVel * 0.55;

      this.prevOrbitX = px;
      this.prevOrbitY = py;
      return;
    }

    // Priority 3: 1-Hand Stationary FIST (brake inertia, TTS barge-in, lock/unlock even while locked)
    if (fistHands.length === 1) {
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      this.trackedYawVel = 0;
      this.trackedPitchVel = 0;
      this.orbitHandId = null;
      this.pendingReleaseFocus = false;
      this.clearPendingMotion();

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

    // Priority 4: Open Palms / POINT / 0 Hands (strict neutral, zero drift)
    this.releaseCurrentClutch(opts.viewLocked);
  }

  public tick(dtSec: number, opts: SpatialFlightTickOptions): SpatialFlightTickOutput {
    const dt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / 60, 0.001, 0.05);
    const dtMs = dt * 1000;
    this.cooldownRemainingMs = Math.max(0, this.cooldownRemainingMs - dtMs);
    this.timeSinceLastPacketMs += dtMs;

    if (opts.mouseActive || opts.modalBlocking) {
      this.resetTransient();
      return this.emptyOutput(opts.viewLocked ? 'LOCKED' : 'IDLE');
    }

    if (this.timeSinceLastPacketMs > this.config.staleFrameTimeoutMs && this.clutchMode !== 'NONE') {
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
      this.clearPendingMotion();
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
      this.trackedYawVel = 0;
      this.trackedPitchVel = 0;
      this.pendingReleaseFocus = false;
      return {
        ...this.emptyOutput('LOCKED'),
        fistStationaryMs: this.fistStationaryMs,
        fistDwellProgress,
        fistTtsInterruptTriggered,
        fistLockTriggered
      };
    }

    const alpha = 1 - Math.exp(-dt / Math.max(0.004, this.config.paceTauSec));
    let yawDelta = this.consumePending('pendingYaw', alpha);
    let pitchDelta = this.consumePending('pendingPitch', alpha);
    const logZoomDelta = this.consumePending('pendingLogZoom', alpha);
    const dollyDelta = this.consumePending('pendingDolly', alpha);
    const panScale = clamp(
      Number.isFinite(opts.panSpeedScale) ? (opts.panSpeedScale as number) : 1.0,
      0.25,
      2.5
    );
    const panRight = this.consumePending('pendingPanRight', alpha) * panScale;
    const panUp = this.consumePending('pendingPanUp', alpha) * panScale;
    const emittedRoll = this.consumePending('pendingRoll', alpha);
    const rollDelta = this.config.enableHorizonRoll ? emittedRoll : 0;

    const coastSpeed = Math.hypot(this.coastYawVel, this.coastPitchVel);
    let coasting = false;
    if (this.clutchMode === 'NONE' && coastSpeed > VEL_ZERO_EPS) {
      coasting = true;
      yawDelta += this.coastYawVel * dt;
      pitchDelta += this.coastPitchVel * dt;
      const damp = Math.exp(-this.config.orbitReleaseInertiaDecay * dt);
      this.coastYawVel *= damp;
      this.coastPitchVel *= damp;
      if (Math.hypot(this.coastYawVel, this.coastPitchVel) <= VEL_ZERO_EPS) {
        this.coastYawVel = 0;
        this.coastPitchVel = 0;
      }
    }

    const hasMotion =
      Math.abs(yawDelta) > PENDING_ZERO_EPS ||
      Math.abs(pitchDelta) > PENDING_ZERO_EPS ||
      Math.abs(logZoomDelta) > PENDING_ZERO_EPS ||
      Math.abs(dollyDelta) > PENDING_ZERO_EPS ||
      Math.abs(panRight) > PENDING_ZERO_EPS ||
      Math.abs(panUp) > PENDING_ZERO_EPS ||
      Math.abs(rollDelta) > PENDING_ZERO_EPS;

    const activeFlight =
      this.clutchMode === 'ORBIT_1H' || this.clutchMode === 'FLY_2H' || hasMotion;

    const releaseSatelliteFocus = this.pendingReleaseFocus && activeFlight;
    if (releaseSatelliteFocus) {
      this.pendingReleaseFocus = false;
    }

    const hasTwoHandDrain =
      Math.abs(logZoomDelta) > PENDING_ZERO_EPS ||
      Math.abs(dollyDelta) > PENDING_ZERO_EPS ||
      Math.abs(panRight) > PENDING_ZERO_EPS ||
      Math.abs(panUp) > PENDING_ZERO_EPS ||
      Math.abs(rollDelta) > PENDING_ZERO_EPS;

    let maneuver: SpatialFlightManeuver;
    if (this.clutchMode === 'FIST_1H') {
      maneuver = 'FIST_HOLD';
    } else if (this.clutchMode === 'FLY_2H' || hasTwoHandDrain) {
      maneuver = this.activeTwoHandLabel;
    } else if (this.clutchMode === 'ORBIT_1H' || coasting) {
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
      fistLockTriggered
    };
  }

  public reset(): void {
    this.resetTransient();
    this.handsCount = 0;
    this.timeSinceLastPacketMs = Infinity;
    this.prevPacketTsMs = null;
    this.cooldownRemainingMs = 0;
  }

  private releaseCurrentClutch(viewLocked: boolean): void {
    if (this.clutchMode === 'ORBIT_1H' && !viewLocked) {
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
    } else if (this.clutchMode === 'FLY_2H') {
      // Zero coast after 2-hand fly so interior exploration stops rock-solid
      this.coastYawVel = 0;
      this.coastPitchVel = 0;
    }

    this.clutchMode = 'NONE';
    this.orbitHandId = null;
    this.trackedYawVel = 0;
    this.trackedPitchVel = 0;
    this.pendingReleaseFocus = false;
    this.resetFistState();
  }

  private resetTransient(): void {
    this.clutchMode = 'NONE';
    this.pendingReleaseFocus = false;
    this.orbitHandId = null;
    this.trackedYawVel = 0;
    this.trackedPitchVel = 0;
    this.coastYawVel = 0;
    this.coastPitchVel = 0;
    this.clearPendingMotion();
    this.resetFistState();
  }

  private clearPendingMotion(): void {
    this.pendingYaw = 0;
    this.pendingPitch = 0;
    this.pendingLogZoom = 0;
    this.pendingDolly = 0;
    this.pendingPanRight = 0;
    this.pendingPanUp = 0;
    this.pendingRoll = 0;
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

  private consumePending(
    field:
      | 'pendingYaw'
      | 'pendingPitch'
      | 'pendingLogZoom'
      | 'pendingDolly'
      | 'pendingPanRight'
      | 'pendingPanUp'
      | 'pendingRoll',
    alpha: number
  ): number {
    const cur = this[field];
    if (Math.abs(cur) <= PENDING_ZERO_EPS) {
      this[field] = 0;
      return 0;
    }
    const emitted = cur * alpha;
    const rem = cur - emitted;
    this[field] = Math.abs(rem) <= PENDING_ZERO_EPS ? 0 : rem;
    return emitted;
  }

  private emptyOutput(maneuver: SpatialFlightManeuver): SpatialFlightTickOutput {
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
      fistLockTriggered: false
    };
  }
}
