export type CoreKineticGesture =
  | 'NONE'
  | 'INERTIA_SPIN'
  | 'SONAR_SWEEP'
  | 'IRIS_OVERCHARGE'
  | 'MAGNETIC_BRAKE'
  | 'RESONANCE_TAP';

export type CoreGestureBlockedReason =
  | 'NONE'
  | 'SONAR_COOLDOWN'
  | 'NOT_ON_CORE'
  | 'YIELDED_TO_POD';

export const CORE_KINETIC_CONSTANTS = {
  dragThresholdPx: 8,
  holdOverchargeMs: 250,
  doubleTapWindowMs: 320,
  doubleTapMaxDistPx: 44,
  sonarCooldownMs: 1450,
  sonarDurationSec: 1.45,
  sonarStartRadius: 0.56,
  sonarMaxRadius: 8.2,
  magneticBrakeMinSpeed: 1.85,
  maxSpinVel: 13.5,
  maxTiltVel: 6.5,
  viscousDrag: 1.18,
  coulombDrag: 0.28,
  vernierNotchRad: 0.24,
  vernierMinTickIntervalMs: 38,
  flickStaleMs: 95
} as const;

export interface CoreKineticFrame {
  spinVel: number;
  tiltVelX: number;
  tiltVelY: number;
  spinPhase: number;
  tiltPhaseX: number;
  tiltPhaseY: number;
  flywheelSpeed: number;
  flywheelSpeedNorm: number;
  overchargeLevel: number;
  brakeRecoilImpulse: number;
  brakeFlash: number;
  counterSettleOffset: number;
  resonancePulse: number;
  calibrationRecoil: number;
  irisApertureOffset: number;
  irisFlutterAmplitude: number;
  sonarActive: boolean;
  sonarProgress: number;
  sonarRadius: number;
  sonarStrength: number;
  datumEcho: number;
  satelliteEchoes: number[];
  emitVernierTick: boolean;
  vernierSpeedNorm: number;
  lastGesture: CoreKineticGesture;
}

export interface CoreKineticsDiagnostics {
  lastGesture: CoreKineticGesture;
  flywheelSpeed: number;
  overchargeLevel: number;
  sonarActive: boolean;
  sonarProgress: number;
  sonarCooldownRemainingMs: number;
  gestureCounts: Record<Exclude<CoreKineticGesture, 'NONE'>, number>;
}

export interface PointerDownOutcome {
  accepted: boolean;
  gesture: CoreKineticGesture;
  arrestSpeedNorm: number;
  shouldArmHoldTimer: boolean;
}

export interface PointerMoveOutcome {
  active: boolean;
  mode: 'PENDING' | 'CORE_SPIN' | 'CAMERA_ORBIT' | 'OVERCHARGE_HOLD';
  justEnteredDrag: boolean;
  dx: number;
  dy: number;
  emitVernierTick: boolean;
  vernierSpeedNorm: number;
}

export interface HoldThresholdOutcome {
  armed: boolean;
  shouldDismissPodFirst: boolean;
}

export interface PointerUpOutcome {
  gesture: CoreKineticGesture;
  blockedReason: CoreGestureBlockedReason;
  wasCoreSpinDrag: boolean;
  wasOrbitDrag: boolean;
  overchargeReleaseIntensity: number;
  shouldCloseOpenPod: boolean;
  shouldEmitShockwave: boolean;
}

interface PointerSession {
  active: boolean;
  hitCore: boolean;
  dragging: boolean;
  isCoreSpinDrag: boolean;
  overchargeArmed: boolean;
  brakedOnDown: boolean;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
  lastMoveMs: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function applyCoulombFriction(val: number, decel: number): number {
  if (Math.abs(val) <= decel) return 0;
  return val - Math.sign(val) * decel;
}

/**
 * Pure deterministic kinetic state machine & flywheel physics controller
 * for the 5 Sovereign Core gestures:
 *   1. INERTIA_SPIN
 *   2. SONAR_SWEEP
 *   3. IRIS_OVERCHARGE
 *   4. MAGNETIC_BRAKE
 *   5. RESONANCE_TAP
 */
export class CoreKineticController {
  private session: PointerSession = {
    active: false,
    hitCore: false,
    dragging: false,
    isCoreSpinDrag: false,
    overchargeArmed: false,
    brakedOnDown: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    lastMoveMs: 0
  };

  private spinVel = 0;
  private tiltVelX = 0;
  private tiltVelY = 0;
  private spinPhase = 0;
  private tiltPhaseX = 0;
  private tiltPhaseY = 0;

  private emaSpinRate = 0;
  private emaTiltVelX = 0;
  private emaTiltVelY = 0;

  private lastSpinSign = 1;
  private highSpeedSpinArmed = false;
  private counterSettleOffset = 0;
  private counterSettleVel = 0;

  private overchargeLevel = 0;
  private overchargeTarget = 0;

  private brakeRecoilImpulse = 0;
  private brakeFlash = 0;
  private resonanceTapPulse = 0;
  private calibrationRecoil = 0;
  private irisDetentPulse = 0;

  private vernierTravelAccum = 0;
  private lastVernierTickMs = -Infinity;

  private lastTapMs = -Infinity;
  private lastTapX = 0;
  private lastTapY = 0;

  private lastSonarMs = -Infinity;
  private sonarActive = false;
  private sonarElapsed = 0;
  private sonarRadius: number = CORE_KINETIC_CONSTANTS.sonarStartRadius;

  private lastGesture: CoreKineticGesture = 'NONE';
  private gestureCounts: Record<Exclude<CoreKineticGesture, 'NONE'>, number> = {
    INERTIA_SPIN: 0,
    SONAR_SWEEP: 0,
    IRIS_OVERCHARGE: 0,
    MAGNETIC_BRAKE: 0,
    RESONANCE_TAP: 0
  };

  public isPointerActive(): boolean {
    return this.session.active;
  }

  public isOverchargeArmed(): boolean {
    return this.session.active && this.session.overchargeArmed;
  }

  public getFlywheelSpeed(): number {
    return Math.hypot(this.spinVel, this.tiltVelX * 0.85, this.tiltVelY * 0.85);
  }

  public getFlywheelSpeedNorm(): number {
    return clamp(this.getFlywheelSpeed() / CORE_KINETIC_CONSTANTS.maxSpinVel, 0, 1);
  }

  public onPointerDown(input: {
    x: number;
    y: number;
    nowMs: number;
    hitCore: boolean;
    hasOpenPod: boolean;
    coreX: number;
    coreY: number;
    coreRadiusPx: number;
  }): PointerDownOutcome {
    // Reference spatial parameters cleanly for signature parity across call sites
    void input.hasOpenPod;
    void input.coreX;
    void input.coreY;
    void input.coreRadiusPx;

    this.session = {
      active: true,
      hitCore: input.hitCore,
      dragging: false,
      isCoreSpinDrag: false,
      overchargeArmed: false,
      brakedOnDown: false,
      startX: input.x,
      startY: input.y,
      lastX: input.x,
      lastY: input.y,
      lastMoveMs: input.nowMs
    };
    this.emaSpinRate = 0;
    this.emaTiltVelX = 0;
    this.emaTiltVelY = 0;

    const currentSpeed = this.getFlywheelSpeed();
    if (input.hitCore && currentSpeed >= CORE_KINETIC_CONSTANTS.magneticBrakeMinSpeed) {
      const arrestSpeedNorm = clamp(currentSpeed / CORE_KINETIC_CONSTANTS.maxSpinVel, 0.22, 1.0);
      const sign = Math.abs(this.spinVel) > 0.05 ? Math.sign(this.spinVel) : this.lastSpinSign;

      this.spinVel = 0;
      this.tiltVelX = 0;
      this.tiltVelY = 0;
      this.highSpeedSpinArmed = false;
      this.counterSettleOffset = 0;
      this.counterSettleVel = 0;

      this.brakeRecoilImpulse = -sign * (0.45 + 0.55 * arrestSpeedNorm);
      this.brakeFlash = 0.55 + 0.45 * arrestSpeedNorm;
      this.irisDetentPulse = -(0.62 + 0.38 * arrestSpeedNorm);
      this.lastTapMs = -Infinity;
      this.session.brakedOnDown = true;
      this.lastGesture = 'MAGNETIC_BRAKE';
      this.gestureCounts.MAGNETIC_BRAKE += 1;

      return {
        accepted: true,
        gesture: 'MAGNETIC_BRAKE',
        arrestSpeedNorm,
        shouldArmHoldTimer: true
      };
    }

    return {
      accepted: true,
      gesture: 'NONE',
      arrestSpeedNorm: 0,
      shouldArmHoldTimer: true
    };
  }

  public onPointerMove(input: {
    x: number;
    y: number;
    nowMs: number;
    hitCoreNow: boolean;
    hasOpenPod: boolean;
    coreX: number;
    coreY: number;
    coreRadiusPx: number;
  }): PointerMoveOutcome {
    if (!this.session.active) {
      return {
        active: false,
        mode: 'PENDING',
        justEnteredDrag: false,
        dx: 0,
        dy: 0,
        emitVernierTick: false,
        vernierSpeedNorm: 0
      };
    }

    const dx = input.x - this.session.lastX;
    const dy = input.y - this.session.lastY;
    const dtSec = clamp((input.nowMs - this.session.lastMoveMs) / 1000, 0.004, 0.06);
    this.session.lastX = input.x;
    this.session.lastY = input.y;
    this.session.lastMoveMs = input.nowMs;

    if (this.session.overchargeArmed) {
      return {
        active: true,
        mode: 'OVERCHARGE_HOLD',
        justEnteredDrag: false,
        dx,
        dy,
        emitVernierTick: false,
        vernierSpeedNorm: 0
      };
    }

    let justEnteredDrag = false;
    if (!this.session.dragging) {
      const totalMoved = Math.hypot(input.x - this.session.startX, input.y - this.session.startY);
      if (totalMoved < CORE_KINETIC_CONSTANTS.dragThresholdPx) {
        return {
          active: true,
          mode: 'PENDING',
          justEnteredDrag: false,
          dx,
          dy,
          emitVernierTick: false,
          vernierSpeedNorm: 0
        };
      }
      this.session.dragging = true;
      justEnteredDrag = true;
      this.lastTapMs = -Infinity;
      this.session.isCoreSpinDrag = this.session.hitCore && !input.hasOpenPod;
    }

    if (this.session.isCoreSpinDrag) {
      const rEff = Math.max(48, input.coreRadiusPx);
      const rx = (input.x - input.coreX) / rEff;
      const ry = (input.y - input.coreY) / rEff;
      const rNorm = Math.hypot(rx, ry);
      const centerWeight = Math.max(0, 1 - rNorm * 1.4);

      const tangentialTorque = -(rx * dy - ry * dx) / rEff;
      const centerSwipeTorque = (dx / rEff) * 1.65 * centerWeight;
      const dSpin = tangentialTorque * 2.8 + centerSwipeTorque;
      const dTiltX = (dy / rEff) * 1.45;
      const dTiltY = (dx / rEff) * 1.45;

      const instSpinVel = clamp(
        dSpin / dtSec,
        -CORE_KINETIC_CONSTANTS.maxSpinVel,
        CORE_KINETIC_CONSTANTS.maxSpinVel
      );
      const instTiltVelX = clamp(
        dTiltX / dtSec,
        -CORE_KINETIC_CONSTANTS.maxTiltVel,
        CORE_KINETIC_CONSTANTS.maxTiltVel
      );
      const instTiltVelY = clamp(
        dTiltY / dtSec,
        -CORE_KINETIC_CONSTANTS.maxTiltVel,
        CORE_KINETIC_CONSTANTS.maxTiltVel
      );

      this.spinVel = this.spinVel * 0.45 + instSpinVel * 0.55;
      this.tiltVelX = this.tiltVelX * 0.45 + instTiltVelX * 0.55;
      this.tiltVelY = this.tiltVelY * 0.45 + instTiltVelY * 0.55;
      this.spinPhase += dSpin;
      this.tiltPhaseX = clamp(this.tiltPhaseX + dTiltX, -0.55, 0.55);
      this.tiltPhaseY = clamp(this.tiltPhaseY + dTiltY, -0.55, 0.55);

      if (Math.abs(this.spinVel) > 0.08) {
        this.lastSpinSign = Math.sign(this.spinVel);
      }

      const emaBlend = 1 - Math.exp(-dtSec * 22);
      this.emaSpinRate += (instSpinVel - this.emaSpinRate) * emaBlend;
      this.emaTiltVelX += (instTiltVelX - this.emaTiltVelX) * emaBlend;
      this.emaTiltVelY += (instTiltVelY - this.emaTiltVelY) * emaBlend;

      this.vernierTravelAccum += Math.abs(dSpin) + Math.hypot(dTiltX, dTiltY) * 0.5;
      let emitVernierTick = false;
      if (
        this.vernierTravelAccum >= CORE_KINETIC_CONSTANTS.vernierNotchRad &&
        input.nowMs - this.lastVernierTickMs >= CORE_KINETIC_CONSTANTS.vernierMinTickIntervalMs
      ) {
        this.vernierTravelAccum %= CORE_KINETIC_CONSTANTS.vernierNotchRad;
        this.lastVernierTickMs = input.nowMs;
        emitVernierTick = true;
      }

      return {
        active: true,
        mode: 'CORE_SPIN',
        justEnteredDrag,
        dx,
        dy,
        emitVernierTick,
        vernierSpeedNorm: this.getFlywheelSpeedNorm()
      };
    }

    // Camera orbit drag outside Core or when Pod is open: optionally impart subtle sympathetic spin when swiping over Core
    if (!input.hasOpenPod && input.hitCoreNow) {
      const rEff = Math.max(48, input.coreRadiusPx);
      const symSpin = (dx / rEff) * 0.22;
      this.spinVel = clamp(
        this.spinVel + (symSpin / dtSec) * 0.14,
        -CORE_KINETIC_CONSTANTS.maxSpinVel * 0.45,
        CORE_KINETIC_CONSTANTS.maxSpinVel * 0.45
      );
      this.emaSpinRate = this.spinVel;
    }

    return {
      active: true,
      mode: 'CAMERA_ORBIT',
      justEnteredDrag,
      dx,
      dy,
      emitVernierTick: false,
      vernierSpeedNorm: 0
    };
  }

  public onHoldThresholdReached(input: {
    nowMs: number;
    hasOpenPod: boolean;
  }): HoldThresholdOutcome {
    void input.nowMs;
    if (!this.session.active || this.session.dragging || this.session.overchargeArmed) {
      return { armed: false, shouldDismissPodFirst: false };
    }
    this.session.overchargeArmed = true;
    this.session.brakedOnDown = false;
    this.overchargeTarget = 1;
    this.lastTapMs = -Infinity;
    this.lastGesture = 'IRIS_OVERCHARGE';
    this.gestureCounts.IRIS_OVERCHARGE += 1;
    return {
      armed: true,
      shouldDismissPodFirst: input.hasOpenPod
    };
  }

  public onPointerUp(input: {
    x: number;
    y: number;
    nowMs: number;
    hasOpenPod: boolean;
    cancelled?: boolean;
  }): PointerUpOutcome {
    if (!this.session.active) {
      return {
        gesture: 'NONE',
        blockedReason: 'NONE',
        wasCoreSpinDrag: false,
        wasOrbitDrag: false,
        overchargeReleaseIntensity: 0,
        shouldCloseOpenPod: false,
        shouldEmitShockwave: false
      };
    }

    const sess = { ...this.session };
    this.session.active = false;
    this.session.dragging = false;
    this.session.isCoreSpinDrag = false;
    this.session.overchargeArmed = false;
    this.session.brakedOnDown = false;

    const cancelled = Boolean(input.cancelled);

    if (sess.dragging) {
      if (sess.isCoreSpinDrag) {
        if (!cancelled && input.nowMs - sess.lastMoveMs <= CORE_KINETIC_CONSTANTS.flickStaleMs) {
          this.spinVel = clamp(
            this.emaSpinRate * 1.12,
            -CORE_KINETIC_CONSTANTS.maxSpinVel,
            CORE_KINETIC_CONSTANTS.maxSpinVel
          );
          this.tiltVelX = clamp(
            this.emaTiltVelX * 1.08,
            -CORE_KINETIC_CONSTANTS.maxTiltVel,
            CORE_KINETIC_CONSTANTS.maxTiltVel
          );
          this.tiltVelY = clamp(
            this.emaTiltVelY * 1.08,
            -CORE_KINETIC_CONSTANTS.maxTiltVel,
            CORE_KINETIC_CONSTANTS.maxTiltVel
          );
        } else {
          this.spinVel *= 0.35;
          this.tiltVelX *= 0.35;
          this.tiltVelY *= 0.35;
        }
        const speed = this.getFlywheelSpeed();
        this.highSpeedSpinArmed = speed >= CORE_KINETIC_CONSTANTS.magneticBrakeMinSpeed;
        if (speed >= 0.75) {
          this.lastGesture = 'INERTIA_SPIN';
          this.gestureCounts.INERTIA_SPIN += 1;
          return {
            gesture: 'INERTIA_SPIN',
            blockedReason: 'NONE',
            wasCoreSpinDrag: true,
            wasOrbitDrag: false,
            overchargeReleaseIntensity: 0,
            shouldCloseOpenPod: false,
            shouldEmitShockwave: false
          };
        }
        return {
          gesture: 'NONE',
          blockedReason: 'NONE',
          wasCoreSpinDrag: true,
          wasOrbitDrag: false,
          overchargeReleaseIntensity: 0,
          shouldCloseOpenPod: false,
          shouldEmitShockwave: false
        };
      }

      return {
        gesture: 'NONE',
        blockedReason: 'NONE',
        wasCoreSpinDrag: false,
        wasOrbitDrag: true,
        overchargeReleaseIntensity: 0,
        shouldCloseOpenPod: false,
        shouldEmitShockwave: false
      };
    }

    if (sess.overchargeArmed) {
      const intensity = Math.max(0.35, this.overchargeLevel);
      this.overchargeTarget = 0;
      if (cancelled) {
        return {
          gesture: 'NONE',
          blockedReason: 'NONE',
          wasCoreSpinDrag: false,
          wasOrbitDrag: false,
          overchargeReleaseIntensity: 0,
          shouldCloseOpenPod: false,
          shouldEmitShockwave: false
        };
      }

      this.irisDetentPulse = 0.95 * intensity;
      this.resonanceTapPulse = Math.max(this.resonanceTapPulse, 0.85 * intensity);
      const kickSign = this.spinVel >= 0 ? -1 : 1;
      this.spinVel = clamp(
        this.spinVel + kickSign * 1.45 * intensity,
        -CORE_KINETIC_CONSTANTS.maxSpinVel,
        CORE_KINETIC_CONSTANTS.maxSpinVel
      );
      this.lastGesture = 'IRIS_OVERCHARGE';
      return {
        gesture: 'IRIS_OVERCHARGE',
        blockedReason: 'NONE',
        wasCoreSpinDrag: false,
        wasOrbitDrag: false,
        overchargeReleaseIntensity: intensity,
        shouldCloseOpenPod: false,
        shouldEmitShockwave: true
      };
    }

    if (sess.brakedOnDown || cancelled) {
      return {
        gesture: 'NONE',
        blockedReason: 'NONE',
        wasCoreSpinDrag: false,
        wasOrbitDrag: false,
        overchargeReleaseIntensity: 0,
        shouldCloseOpenPod: false,
        shouldEmitShockwave: false
      };
    }

    if (sess.hitCore) {
      const withinTime =
        input.nowMs - this.lastTapMs <= CORE_KINETIC_CONSTANTS.doubleTapWindowMs;
      const withinDist =
        Math.hypot(input.x - this.lastTapX, input.y - this.lastTapY) <=
        CORE_KINETIC_CONSTANTS.doubleTapMaxDistPx;

      if (withinTime && withinDist) {
        this.lastTapMs = -Infinity;
        const launched = this.triggerSonarSweep(input.nowMs, false);
        if (!launched) {
          return {
            gesture: 'NONE',
            blockedReason: 'SONAR_COOLDOWN',
            wasCoreSpinDrag: false,
            wasOrbitDrag: false,
            overchargeReleaseIntensity: 0,
            shouldCloseOpenPod: false,
            shouldEmitShockwave: false
          };
        }
        return {
          gesture: 'SONAR_SWEEP',
          blockedReason: 'NONE',
          wasCoreSpinDrag: false,
          wasOrbitDrag: false,
          overchargeReleaseIntensity: 0,
          shouldCloseOpenPod: false,
          shouldEmitShockwave: true
        };
      }

      this.lastTapMs = input.nowMs;
      this.lastTapX = input.x;
      this.lastTapY = input.y;
      this.resonanceTapPulse = 1.0;
      this.irisDetentPulse = 0.42;
      this.calibrationRecoil = 1.0;
      this.lastGesture = 'RESONANCE_TAP';
      this.gestureCounts.RESONANCE_TAP += 1;

      return {
        gesture: 'RESONANCE_TAP',
        blockedReason: 'NONE',
        wasCoreSpinDrag: false,
        wasOrbitDrag: false,
        overchargeReleaseIntensity: 0,
        shouldCloseOpenPod: false,
        shouldEmitShockwave: true
      };
    }

    this.lastTapMs = -Infinity;
    return {
      gesture: 'NONE',
      blockedReason: 'NOT_ON_CORE',
      wasCoreSpinDrag: false,
      wasOrbitDrag: false,
      overchargeReleaseIntensity: 0,
      shouldCloseOpenPod: input.hasOpenPod,
      shouldEmitShockwave: true
    };
  }

  public triggerSonarSweep(nowMs: number, bypassCooldown = false): boolean {
    if (!bypassCooldown && nowMs - this.lastSonarMs < CORE_KINETIC_CONSTANTS.sonarCooldownMs) {
      return false;
    }
    this.lastSonarMs = nowMs;
    this.sonarActive = true;
    this.sonarElapsed = 0;
    this.sonarRadius = CORE_KINETIC_CONSTANTS.sonarStartRadius;
    this.irisDetentPulse = Math.max(this.irisDetentPulse, 0.52);
    this.calibrationRecoil = Math.max(this.calibrationRecoil, 0.48);
    this.lastGesture = 'SONAR_SWEEP';
    this.gestureCounts.SONAR_SWEEP += 1;
    return true;
  }

  public tick(
    dt: number,
    nowMs: number,
    satelliteRadii?: readonly number[]
  ): CoreKineticFrame {
    const clampedDt = clamp(dt, 0, 0.05);
    const isCoreDragging =
      this.session.active && this.session.dragging && this.session.isCoreSpinDrag;

    let emitVernierTick = false;

    if (!isCoreDragging) {
      const dragFactor = Math.exp(-CORE_KINETIC_CONSTANTS.viscousDrag * clampedDt);
      this.spinVel *= dragFactor;
      this.tiltVelX *= dragFactor;
      this.tiltVelY *= dragFactor;

      this.spinVel = applyCoulombFriction(
        this.spinVel,
        CORE_KINETIC_CONSTANTS.coulombDrag * clampedDt
      );
      this.tiltVelX = applyCoulombFriction(
        this.tiltVelX,
        CORE_KINETIC_CONSTANTS.coulombDrag * 0.65 * clampedDt
      );
      this.tiltVelY = applyCoulombFriction(
        this.tiltVelY,
        CORE_KINETIC_CONSTANTS.coulombDrag * 0.65 * clampedDt
      );

      this.spinPhase += this.spinVel * clampedDt;
      this.tiltPhaseX = clamp(this.tiltPhaseX + this.tiltVelX * clampedDt, -0.55, 0.55);
      this.tiltPhaseY = clamp(this.tiltPhaseY + this.tiltVelY * clampedDt, -0.55, 0.55);

      if (Math.abs(this.spinVel) > 0.08) {
        this.lastSpinSign = Math.sign(this.spinVel);
      }

      if (this.highSpeedSpinArmed && Math.abs(this.spinVel) < 0.85) {
        const dir = Math.abs(this.spinVel) > 0.02 ? Math.sign(this.spinVel) : this.lastSpinSign;
        this.counterSettleVel = -dir * 0.55;
        this.highSpeedSpinArmed = false;
      }

      const springAccel = -38 * this.counterSettleOffset - 9.5 * this.counterSettleVel;
      this.counterSettleVel += springAccel * clampedDt;
      this.counterSettleOffset += this.counterSettleVel * clampedDt;
      if (
        Math.abs(this.counterSettleOffset) < 0.0002 &&
        Math.abs(this.counterSettleVel) < 0.0005
      ) {
        this.counterSettleOffset = 0;
        this.counterSettleVel = 0;
      }

      const tiltReturn = Math.exp(-2.4 * clampedDt);
      this.tiltPhaseX *= tiltReturn;
      this.tiltPhaseY *= tiltReturn;

      const speed = this.getFlywheelSpeed();
      if (speed >= 0.45) {
        this.vernierTravelAccum += speed * clampedDt;
        if (
          this.vernierTravelAccum >= CORE_KINETIC_CONSTANTS.vernierNotchRad &&
          nowMs - this.lastVernierTickMs >= CORE_KINETIC_CONSTANTS.vernierMinTickIntervalMs
        ) {
          this.vernierTravelAccum %= CORE_KINETIC_CONSTANTS.vernierNotchRad;
          this.lastVernierTickMs = nowMs;
          emitVernierTick = true;
        }
      } else {
        this.vernierTravelAccum = 0;
      }
    }

    this.brakeRecoilImpulse *= Math.exp(-11 * clampedDt);
    this.brakeFlash *= Math.exp(-8.5 * clampedDt);
    this.resonanceTapPulse *= Math.exp(-6.5 * clampedDt);
    this.calibrationRecoil *= Math.exp(-9.0 * clampedDt);
    this.irisDetentPulse *= Math.exp(-7.8 * clampedDt);

    const ocRate =
      this.overchargeTarget > this.overchargeLevel
        ? 1 - Math.exp(-2.8 * clampedDt)
        : 1 - Math.exp(-9 * clampedDt);
    this.overchargeLevel += (this.overchargeTarget - this.overchargeLevel) * ocRate;

    let sonarProgress = 0;
    let sonarStrength = 0;
    if (this.sonarActive) {
      this.sonarElapsed += clampedDt;
      sonarProgress = clamp(
        this.sonarElapsed / CORE_KINETIC_CONSTANTS.sonarDurationSec,
        0,
        1
      );
      if (sonarProgress >= 1) {
        this.sonarActive = false;
        this.sonarRadius = CORE_KINETIC_CONSTANTS.sonarMaxRadius;
        sonarStrength = 0;
      } else {
        const ease = 1 - Math.pow(1 - sonarProgress, 1.35);
        this.sonarRadius =
          CORE_KINETIC_CONSTANTS.sonarStartRadius +
          (CORE_KINETIC_CONSTANTS.sonarMaxRadius - CORE_KINETIC_CONSTANTS.sonarStartRadius) * ease;
        sonarStrength = Math.sin(sonarProgress * Math.PI) * (1 - sonarProgress * 0.25);
      }
    }

    const datumEcho = this.sonarActive
      ? Math.exp(-Math.pow((this.sonarRadius - 6.4) / 0.55, 2)) * sonarStrength
      : 0;
    const satelliteEchoes = (satelliteRadii ?? []).map((r) =>
      this.sonarActive ? Math.exp(-Math.pow((this.sonarRadius - r) / 0.36, 2)) * sonarStrength : 0
    );

    const irisApertureOffset = clamp(
      this.irisDetentPulse * 0.036 + this.overchargeLevel * 0.022,
      -0.04,
      0.048
    );
    const irisFlutterAmplitude = clamp(
      this.resonanceTapPulse * 0.024 + this.brakeFlash * 0.014,
      0,
      0.028
    );

    const flywheelSpeed = this.getFlywheelSpeed();
    const flywheelSpeedNorm = this.getFlywheelSpeedNorm();

    return {
      spinVel: this.spinVel,
      tiltVelX: this.tiltVelX,
      tiltVelY: this.tiltVelY,
      spinPhase: this.spinPhase,
      tiltPhaseX: this.tiltPhaseX,
      tiltPhaseY: this.tiltPhaseY,
      flywheelSpeed,
      flywheelSpeedNorm,
      overchargeLevel: this.overchargeLevel,
      brakeRecoilImpulse: this.brakeRecoilImpulse,
      brakeFlash: this.brakeFlash,
      counterSettleOffset: this.counterSettleOffset,
      resonancePulse: this.resonanceTapPulse,
      calibrationRecoil: this.calibrationRecoil,
      irisApertureOffset,
      irisFlutterAmplitude,
      sonarActive: this.sonarActive,
      sonarProgress,
      sonarRadius: this.sonarRadius,
      sonarStrength,
      datumEcho,
      satelliteEchoes,
      emitVernierTick,
      vernierSpeedNorm: flywheelSpeedNorm,
      lastGesture: this.lastGesture
    };
  }

  public getDiagnosticsSnapshot(nowMs: number): CoreKineticsDiagnostics {
    const sonarProgress = this.sonarActive
      ? clamp(this.sonarElapsed / CORE_KINETIC_CONSTANTS.sonarDurationSec, 0, 1)
      : 0;
    const cooldownElapsed = nowMs - this.lastSonarMs;
    const sonarCooldownRemainingMs = Number.isFinite(cooldownElapsed)
      ? Math.max(0, Math.round(CORE_KINETIC_CONSTANTS.sonarCooldownMs - cooldownElapsed))
      : 0;

    return {
      lastGesture: this.lastGesture,
      flywheelSpeed: Number(this.getFlywheelSpeed().toFixed(2)),
      overchargeLevel: Number(this.overchargeLevel.toFixed(2)),
      sonarActive: this.sonarActive,
      sonarProgress: Number(sonarProgress.toFixed(2)),
      sonarCooldownRemainingMs,
      gestureCounts: { ...this.gestureCounts }
    };
  }
}
