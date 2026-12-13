import { describe, expect, it } from 'vitest';
import { CORE_KINETIC_CONSTANTS, CoreKineticController } from '../gl/core-kinetics';
import { computeSpeechSafeSfxGain } from '../services/audio-engine';

describe('CoreKineticController 5 kinetic gestures & conflict guards', () => {
  const coreCenter = { coreX: 500, coreY: 400, coreRadiusPx: 140 };

  it('triggers RESONANCE_TAP on idle Core tap without closing open Pod, and closes open Pod only when tapping outside Core', () => {
    const ctrl = new CoreKineticController();

    ctrl.onPointerDown({
      x: 500,
      y: 400,
      nowMs: 100,
      hitCore: true,
      hasOpenPod: true,
      ...coreCenter
    });
    const coreTap = ctrl.onPointerUp({
      x: 502,
      y: 401,
      nowMs: 165,
      hasOpenPod: true
    });
    expect(coreTap.gesture).toBe('RESONANCE_TAP');
    expect(coreTap.shouldCloseOpenPod).toBe(false);
    expect(coreTap.shouldEmitShockwave).toBe(true);

    const frame = ctrl.tick(0.016, 181);
    expect(frame.resonancePulse).toBeGreaterThan(0.5);
    expect(frame.irisApertureOffset).toBeGreaterThan(0);
    expect(frame.irisFlutterAmplitude).toBeGreaterThan(0);
    expect(frame.calibrationRecoil).toBeGreaterThan(0.5);

    // Tapping empty background outside Core while Pod is open still closes Pod cleanly
    ctrl.onPointerDown({
      x: 120,
      y: 120,
      nowMs: 600,
      hitCore: false,
      hasOpenPod: true,
      ...coreCenter
    });
    const bgTap = ctrl.onPointerUp({
      x: 121,
      y: 121,
      nowMs: 650,
      hasOpenPod: true
    });
    expect(bgTap.gesture).toBe('NONE');
    expect(bgTap.blockedReason).toBe('NOT_ON_CORE');
    expect(bgTap.shouldCloseOpenPod).toBe(true);
    expect(bgTap.shouldEmitShockwave).toBe(true);
  });

  it('imparts flywheel INERTIA_SPIN with clamped speed, rate-limited vernier ticks, viscous+Coulomb damping to zero, and counter-rotational settling', () => {
    const ctrl = new CoreKineticController();

    ctrl.onPointerDown({
      x: 500,
      y: 320,
      nowMs: 1000,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });

    let vernierTicks = 0;
    let lastTickMs = -Infinity;
    for (let i = 1; i <= 8; i++) {
      const nowMs = 1000 + i * 16;
      const move = ctrl.onPointerMove({
        x: 500 + i * 24,
        y: 320 + i * 2,
        nowMs,
        hitCoreNow: true,
        hasOpenPod: false,
        ...coreCenter
      });
      expect(move.mode).toBe(i === 1 && 24 < CORE_KINETIC_CONSTANTS.dragThresholdPx ? 'PENDING' : 'CORE_SPIN');
      if (move.emitVernierTick) {
        if (lastTickMs >= 0) {
          expect(nowMs - lastTickMs).toBeGreaterThanOrEqual(
            CORE_KINETIC_CONSTANTS.vernierMinTickIntervalMs
          );
        }
        lastTickMs = nowMs;
        vernierTicks += 1;
      }
    }
    expect(vernierTicks).toBeGreaterThanOrEqual(1);

    const release = ctrl.onPointerUp({
      x: 692,
      y: 336,
      nowMs: 1132,
      hasOpenPod: false
    });
    expect(release.gesture).toBe('INERTIA_SPIN');
    expect(release.wasCoreSpinDrag).toBe(true);
    expect(release.wasOrbitDrag).toBe(false);
    expect(ctrl.getFlywheelSpeed()).toBeGreaterThanOrEqual(
      CORE_KINETIC_CONSTANTS.magneticBrakeMinSpeed
    );
    expect(ctrl.getFlywheelSpeed()).toBeLessThanOrEqual(
      Math.hypot(CORE_KINETIC_CONSTANTS.maxSpinVel, CORE_KINETIC_CONSTANTS.maxTiltVel, CORE_KINETIC_CONSTANTS.maxTiltVel)
    );

    // Coast down through settling threshold (< 0.85 rad/s) and verify counter-rotational settling & exact zero rest
    let sawCounterSettle = false;
    let tMs = 1132;
    let latestFrame = ctrl.tick(0.016, tMs);
    for (let step = 0; step < 320; step++) {
      tMs += 16;
      latestFrame = ctrl.tick(0.016, tMs);
      if (Math.abs(latestFrame.counterSettleOffset) > 0.002) {
        sawCounterSettle = true;
      }
    }
    expect(sawCounterSettle).toBe(true);
    expect(latestFrame.flywheelSpeed).toBe(0);
    expect(Math.abs(latestFrame.counterSettleOffset)).toBeLessThan(0.001);
  });

  it('yields drag gestures strictly to CAMERA_ORBIT when an Inspector Pod is open', () => {
    const ctrl = new CoreKineticController();

    ctrl.onPointerDown({
      x: 500,
      y: 400,
      nowMs: 200,
      hitCore: true,
      hasOpenPod: true,
      ...coreCenter
    });
    const move = ctrl.onPointerMove({
      x: 540,
      y: 412,
      nowMs: 220,
      hitCoreNow: true,
      hasOpenPod: true,
      ...coreCenter
    });
    expect(move.mode).toBe('CAMERA_ORBIT');
    expect(move.emitVernierTick).toBe(false);

    const up = ctrl.onPointerUp({
      x: 540,
      y: 412,
      nowMs: 235,
      hasOpenPod: true
    });
    expect(up.gesture).toBe('NONE');
    expect(up.wasOrbitDrag).toBe(true);
    expect(up.wasCoreSpinDrag).toBe(false);
    expect(ctrl.getFlywheelSpeed()).toBe(0);
  });

  it('immediately engages MAGNETIC_BRAKE on pointerdown during fast spin and suppresses accidental follow-up tap or double-tap sonar', () => {
    const ctrl = new CoreKineticController();

    // Spin up flywheel
    ctrl.onPointerDown({
      x: 500,
      y: 310,
      nowMs: 100,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    for (let i = 1; i <= 5; i++) {
      ctrl.onPointerMove({
        x: 500 + i * 28,
        y: 310,
        nowMs: 100 + i * 16,
        hitCoreNow: true,
        hasOpenPod: false,
        ...coreCenter
      });
    }
    ctrl.onPointerUp({
      x: 640,
      y: 310,
      nowMs: 185,
      hasOpenPod: false
    });
    expect(ctrl.getFlywheelSpeed()).toBeGreaterThanOrEqual(
      CORE_KINETIC_CONSTANTS.magneticBrakeMinSpeed
    );

    // Tap Core while spinning fast -> immediate Magnetic Brake on pointerdown
    const downBrake = ctrl.onPointerDown({
      x: 505,
      y: 405,
      nowMs: 240,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    expect(downBrake.gesture).toBe('MAGNETIC_BRAKE');
    expect(downBrake.arrestSpeedNorm).toBeGreaterThanOrEqual(0.22);
    expect(ctrl.getFlywheelSpeed()).toBe(0);

    const brakedFrame = ctrl.tick(0.016, 256);
    expect(brakedFrame.brakeFlash).toBeGreaterThan(0.3);
    expect(brakedFrame.irisApertureOffset).toBeLessThan(0);
    expect(Math.abs(brakedFrame.brakeRecoilImpulse)).toBeGreaterThan(0.2);

    // Release must NOT emit RESONANCE_TAP or SONAR_SWEEP
    const upAfterBrake = ctrl.onPointerUp({
      x: 505,
      y: 405,
      nowMs: 290,
      hasOpenPod: false
    });
    expect(upAfterBrake.gesture).toBe('NONE');
    expect(upAfterBrake.shouldEmitShockwave).toBe(false);
    expect(upAfterBrake.shouldCloseOpenPod).toBe(false);

    // Subsequent single tap right after brake must register RESONANCE_TAP, NOT double-tap SONAR_SWEEP
    ctrl.onPointerDown({
      x: 505,
      y: 405,
      nowMs: 360,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    const nextTap = ctrl.onPointerUp({
      x: 505,
      y: 405,
      nowMs: 410,
      hasOpenPod: false
    });
    expect(nextTap.gesture).toBe('RESONANCE_TAP');
  });

  it('triggers 3D SONAR_SWEEP on Core double-tap, enforces cooldown, and sweeps satellites in radial distance order', () => {
    const ctrl = new CoreKineticController();

    // First tap
    ctrl.onPointerDown({
      x: 500,
      y: 400,
      nowMs: 1000,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    const firstTap = ctrl.onPointerUp({ x: 500, y: 400, nowMs: 1040, hasOpenPod: false });
    expect(firstTap.gesture).toBe('RESONANCE_TAP');

    // Second tap within 320ms & 44px -> SONAR_SWEEP
    ctrl.onPointerDown({
      x: 510,
      y: 408,
      nowMs: 1180,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    const secondTap = ctrl.onPointerUp({ x: 510, y: 408, nowMs: 1220, hasOpenPod: false });
    expect(secondTap.gesture).toBe('SONAR_SWEEP');

    // Track distance-timed echo peaks across the 5 orbital radii + datum ring (6.4)
    const radii = [2.22, 2.26, 2.30, 2.34, 2.40] as const;
    const peakTimes = [0, 0, 0, 0, 0];
    const peakVals = [0, 0, 0, 0, 0];
    let datumPeakTime = 0;
    let datumPeakVal = 0;

    let tMs = 1220;
    for (let i = 0; i < 100; i++) {
      tMs += 16;
      const f = ctrl.tick(0.016, tMs, radii);
      for (let k = 0; k < radii.length; k++) {
        if (f.satelliteEchoes[k] > peakVals[k]) {
          peakVals[k] = f.satelliteEchoes[k];
          peakTimes[k] = tMs;
        }
      }
      if (f.datumEcho > datumPeakVal) {
        datumPeakVal = f.datumEcho;
        datumPeakTime = tMs;
      }
    }

    for (let k = 0; k < radii.length; k++) {
      expect(peakVals[k]).toBeGreaterThan(0.15);
    }
    expect(datumPeakVal).toBeGreaterThan(0.08);
    expect(peakTimes[0]).toBeLessThanOrEqual(peakTimes[1]);
    expect(peakTimes[1]).toBeLessThanOrEqual(peakTimes[2]);
    expect(peakTimes[2]).toBeLessThanOrEqual(peakTimes[3]);
    expect(peakTimes[3]).toBeLessThanOrEqual(peakTimes[4]);
    expect(peakTimes[4]).toBeLessThan(datumPeakTime);

    const finishedFrame = ctrl.tick(0.05, tMs + 50);
    expect(finishedFrame.sonarActive).toBe(false);

    // Double-tap during cooldown is cleanly blocked
    ctrl.onPointerDown({
      x: 500,
      y: 400,
      nowMs: 1500,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    ctrl.onPointerUp({ x: 500, y: 400, nowMs: 1540, hasOpenPod: false });
    ctrl.onPointerDown({
      x: 502,
      y: 401,
      nowMs: 1640,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    const cooldownTap = ctrl.onPointerUp({ x: 502, y: 401, nowMs: 1680, hasOpenPod: false });
    expect(cooldownTap.gesture).toBe('NONE');
    expect(cooldownTap.blockedReason).toBe('SONAR_COOLDOWN');

    // After cooldown expires, double-tap triggers SONAR_SWEEP again
    const postCooldown = 1220 + CORE_KINETIC_CONSTANTS.sonarCooldownMs + 50;
    ctrl.onPointerDown({
      x: 500,
      y: 400,
      nowMs: postCooldown,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    ctrl.onPointerUp({ x: 500, y: 400, nowMs: postCooldown + 30, hasOpenPod: false });
    ctrl.onPointerDown({
      x: 503,
      y: 402,
      nowMs: postCooldown + 130,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    const recoveredTap = ctrl.onPointerUp({
      x: 503,
      y: 402,
      nowMs: postCooldown + 160,
      hasOpenPod: false
    });
    expect(recoveredTap.gesture).toBe('SONAR_SWEEP');
  });

  it('arms IRIS_OVERCHARGE after 250ms hold with open-Pod dismissal ordering, survives tremor, discharges on release, and cancels cleanly', () => {
    const ctrl = new CoreKineticController();

    ctrl.onPointerDown({
      x: 500,
      y: 400,
      nowMs: 100,
      hitCore: true,
      hasOpenPod: true,
      ...coreCenter
    });
    const holdOutcome = ctrl.onHoldThresholdReached({
      nowMs: 360,
      hasOpenPod: true
    });
    expect(holdOutcome.armed).toBe(true);
    expect(holdOutcome.shouldDismissPodFirst).toBe(true);
    expect(ctrl.isOverchargeArmed()).toBe(true);

    // Slight pointer tremor while holding must NOT abort overcharge
    const tremorMove = ctrl.onPointerMove({
      x: 518,
      y: 416,
      nowMs: 440,
      hitCoreNow: true,
      hasOpenPod: false,
      ...coreCenter
    });
    expect(tremorMove.mode).toBe('OVERCHARGE_HOLD');

    let chargedFrame = ctrl.tick(0.05, 490);
    for (let i = 0; i < 12; i++) {
      chargedFrame = ctrl.tick(0.05, 540 + i * 50);
    }
    expect(chargedFrame.overchargeLevel).toBeGreaterThan(0.65);

    const release = ctrl.onPointerUp({
      x: 518,
      y: 416,
      nowMs: 1150,
      hasOpenPod: false
    });
    expect(release.gesture).toBe('IRIS_OVERCHARGE');
    expect(release.overchargeReleaseIntensity).toBeGreaterThan(0.65);
    expect(release.shouldEmitShockwave).toBe(true);

    // Cancel path
    ctrl.onPointerDown({
      x: 500,
      y: 400,
      nowMs: 2000,
      hitCore: true,
      hasOpenPod: false,
      ...coreCenter
    });
    ctrl.onHoldThresholdReached({ nowMs: 2260, hasOpenPod: false });
    ctrl.tick(0.05, 2400);
    const cancelledUp = ctrl.onPointerUp({
      x: 500,
      y: 400,
      nowMs: 2450,
      hasOpenPod: false,
      cancelled: true
    });
    expect(cancelledUp.gesture).toBe('NONE');
    expect(cancelledUp.overchargeReleaseIntensity).toBe(0);
    expect(cancelledUp.shouldEmitShockwave).toBe(false);
  });
});

describe('computeSpeechSafeSfxGain audio headroom & TTS ducking', () => {
  it('mutes cleanly, ducks by 0.28x during TTS speech, and enforces headroom ceiling', () => {
    expect(
      computeSpeechSafeSfxGain({
        baseGain: 0.32,
        intensity: 1.0,
        ttsSpeaking: false,
        muted: true
      })
    ).toBe(0);

    const normal = computeSpeechSafeSfxGain({
      baseGain: 0.30,
      intensity: 1.0,
      ttsSpeaking: false,
      muted: false
    });
    const ducked = computeSpeechSafeSfxGain({
      baseGain: 0.30,
      intensity: 1.0,
      ttsSpeaking: true,
      muted: false
    });
    expect(normal).toBeCloseTo(0.30, 5);
    expect(ducked).toBeCloseTo(0.30 * 0.28, 5);

    // Ceiling capped <= 0.44 even with hot inputs
    expect(
      computeSpeechSafeSfxGain({
        baseGain: 0.95,
        intensity: 1.5,
        ttsSpeaking: false,
        muted: false,
        maxGain: 0.90
      })
    ).toBeLessThanOrEqual(0.44);
  });
});
