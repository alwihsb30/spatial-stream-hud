import { describe, expect, it } from 'vitest';
import {
  applyDollyThroughStep,
  computeLogDollyDistanceDelta,
  FREE_FLY_BOUNDS,
  type FreeFlyDollyState
} from '../utils/free-fly-camera';
import {
  DEFAULT_SPATIAL_FLIGHT_CONFIG,
  shouldTriggerMouseTakeover,
  SpatialFlightController
} from '../utils/spatial-flight';
import type { SpatialHandFrameMessage, SpatialHandId, SpatialHandPose, SpatialHandState } from '../utils/spatial-protocol';

function makeHand(
  id: SpatialHandId,
  pose: SpatialHandPose,
  palm: readonly [number, number, number]
): SpatialHandState {
  return {
    id,
    conf: 0.96,
    palm,
    quat: [0, 0, 0, 1],
    scale: 0.2,
    pinch: pose === 'PINCH' ? 0.9 : 0.05,
    grab: pose === 'FIST' ? 0.92 : 0.08,
    pose
  };
}

function makeFrame(
  seq: number,
  ts: number,
  hands: SpatialHandState[]
): SpatialHandFrameMessage {
  return {
    v: 1,
    ch: 'hands',
    type: 'frame',
    seq,
    ts,
    infMs: 6.5,
    hands
  };
}

const ACTIVE_PUSH = { viewLocked: false, mouseActive: false, modalBlocking: false };
const ACTIVE_TICK = {
  viewLocked: false,
  mouseActive: false,
  modalBlocking: false,
  ttsSpeaking: false
};

describe('SpatialFlightController', () => {
  it('enforces strict neutrality for open palms and pointing gestures (Stage 2 voice-safe)', () => {
    const ctrl = new SpatialFlightController();
    const cases: SpatialHandState[][] = [
      [makeHand('R', 'OPEN', [0.0, 0.0, 0.0])],
      [makeHand('R', 'OPEN', [0.6, 0.4, 0.3])],
      [makeHand('R', 'POINT', [-0.5, 0.2, -0.2])],
      [makeHand('L', 'OPEN', [-0.6, -0.1, 0.0]), makeHand('R', 'OPEN', [0.6, 0.3, 0.1])],
      [makeHand('L', 'OPEN', [-0.2, 0.5, 0.2]), makeHand('R', 'POINT', [0.2, -0.4, -0.2])]
    ];

    let seq = 1;
    for (const hands of cases) {
      ctrl.pushSpatialFrame(makeFrame(seq, seq * 33.3, hands), ACTIVE_PUSH);
      seq++;
      for (let i = 0; i < 4; i++) {
        const out = ctrl.tick(1 / 60, ACTIVE_TICK);
        expect(out.yawDelta).toBe(0);
        expect(out.pitchDelta).toBe(0);
        expect(out.logZoomDelta).toBe(0);
        expect(out.dollyDelta).toBe(0);
        expect(out.panRight).toBe(0);
        expect(out.panUp).toBe(0);
        expect(out.rollDelta).toBe(0);
        expect(out.activeFlight).toBe(false);
        expect(out.releaseSatelliteFocus).toBe(false);
        expect(out.maneuver).toBe('NEUTRAL');
      }
    }
  });

  it('orbits smoothly on 1-hand pinch with zero anchor jump, release inertia, and clean hand switch', () => {
    const ctrl = new SpatialFlightController();

    // First frame anchors with zero jump
    ctrl.pushSpatialFrame(makeFrame(1, 0, [makeHand('R', 'PINCH', [0.0, 0.0, 0.0])]), ACTIVE_PUSH);
    const anchorTick = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(anchorTick.yawDelta).toBe(0);
    expect(anchorTick.pitchDelta).toBe(0);
    expect(anchorTick.activeFlight).toBe(true);
    expect(anchorTick.releaseSatelliteFocus).toBe(true);
    expect(anchorTick.maneuver).toBe('ORBIT');

    // Drag right & up -> negative yaw/pitch matching grab-space polarity, distributed over 60 FPS ticks
    let totalYaw = 0;
    let totalPitch = 0;
    for (let s = 1; s <= 4; s++) {
      ctrl.pushSpatialFrame(
        makeFrame(1 + s, s * 33.3, [makeHand('R', 'PINCH', [0.08 * s, 0.05 * s, 0.0])]),
        ACTIVE_PUSH
      );
      const t1 = ctrl.tick(1 / 60, ACTIVE_TICK);
      const t2 = ctrl.tick(1 / 60, ACTIVE_TICK);
      expect(t1.yawDelta).toBeLessThan(0);
      expect(t2.yawDelta).toBeLessThan(0);
      expect(t1.pitchDelta).toBeLessThan(0);
      expect(t1.maneuver).toBe('ORBIT');
      expect(t1.releaseSatelliteFocus).toBe(false);
      totalYaw += t1.yawDelta + t2.yawDelta;
      totalPitch += t1.pitchDelta + t2.pitchDelta;
    }
    expect(totalYaw).toBeLessThan(-0.5);
    expect(totalPitch).toBeLessThan(-0.2);

    // Switching active pinch hand re-anchors with zero teleport jump
    ctrl.pushSpatialFrame(makeFrame(6, 166.5, [makeHand('L', 'PINCH', [-0.75, 0.65, 0.0])]), ACTIVE_PUSH);
    const switchTick = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(Math.abs(switchTick.yawDelta)).toBeLessThan(0.15);

    // Build velocity again and release to OPEN -> smoothly decaying coasting to exact 0
    for (let s = 0; s < 3; s++) {
      ctrl.pushSpatialFrame(
        makeFrame(7 + s, 200 + s * 33.3, [makeHand('L', 'PINCH', [-0.75 + 0.09 * (s + 1), 0.65, 0.0])]),
        ACTIVE_PUSH
      );
      ctrl.tick(1 / 60, ACTIVE_TICK);
      ctrl.tick(1 / 60, ACTIVE_TICK);
    }

    ctrl.pushSpatialFrame(makeFrame(10, 300, [makeHand('L', 'OPEN', [-0.48, 0.65, 0.0])]), ACTIVE_PUSH);
    const coastSteps: number[] = [];
    for (let i = 0; i < 120; i++) {
      const out = ctrl.tick(1 / 60, ACTIVE_TICK);
      coastSteps.push(Math.abs(out.yawDelta));
    }
    expect(coastSteps[4]).toBeGreaterThan(0.002);
    // Late coasting decays strictly below early coasting and settles to exact 0
    expect(coastSteps[40]).toBeLessThan(coastSteps[4]);
    expect(coastSteps[119]).toBe(0);
  });

  it('flies smoothly inside core on 2-hand pinch spread, pans in 3D, deadzones Z noise, and stops with zero coast', () => {
    const ctrl = new SpatialFlightController();
    const coreOrigin = { x: 0, y: FREE_FLY_BOUNDS.defaultOriginY, z: 0 };
    let dollyState: FreeFlyDollyState = {
      pivot: { ...coreOrigin },
      radius: FREE_FLY_BOUNDS.defaultRadius,
      azimuth: 0,
      elevation: FREE_FLY_BOUNDS.defaultElevation
    };
    let totalTranslatedForward = 0;
    let sawFlyIn = false;

    // Initial anchor with narrow 2-hand pinch span
    ctrl.pushSpatialFrame(
      makeFrame(1, 0, [
        makeHand('L', 'PINCH', [-0.1, 0.0, 0.0]),
        makeHand('R', 'PINCH', [0.1, 0.0, 0.0])
      ]),
      ACTIVE_PUSH
    );
    const anchor = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(anchor.logZoomDelta).toBe(0);
    expect(anchor.releaseSatelliteFocus).toBe(true);

    // Progressively spread hands wide apart (order reversed intentionally to verify L/R sort invariance)
    let seq = 2;
    for (let step = 1; step <= 14; step++) {
      const halfSpan = 0.1 + step * 0.06;
      ctrl.pushSpatialFrame(
        makeFrame(seq++, step * 33.3, [
          makeHand('R', 'PINCH', [halfSpan, 0.0, 0.0]),
          makeHand('L', 'PINCH', [-halfSpan, 0.0, 0.0])
        ]),
        ACTIVE_PUSH
      );
      for (let t = 0; t < 2; t++) {
        const out = ctrl.tick(1 / 60, ACTIVE_TICK);
        if (out.maneuver === 'FLY_IN') sawFlyIn = true;
        expect(out.rollDelta).toBe(0);
        const dollyDelta = computeLogDollyDistanceDelta(dollyState.radius, out.logZoomDelta) + out.dollyDelta;
        if (dollyDelta !== 0) {
          const res = applyDollyThroughStep(dollyState, dollyDelta, coreOrigin);
          dollyState = {
            ...dollyState,
            pivot: res.pivot,
            radius: res.radius
          };
          totalTranslatedForward += res.translatedForward;
        }
      }
    }

    expect(sawFlyIn).toBe(true);
    expect(dollyState.radius).toBe(FREE_FLY_BOUNDS.dollyPivotThreshold);
    expect(totalTranslatedForward).toBeGreaterThan(0);
    // Camera position along forward must be inside the interior spin-halt radius around coreOrigin
    const camZ = dollyState.pivot.z + dollyState.radius * Math.cos(dollyState.elevation) * Math.cos(dollyState.azimuth);
    const camCoreDist = Math.hypot(
      dollyState.pivot.x - coreOrigin.x,
      dollyState.pivot.y + dollyState.radius * Math.sin(dollyState.elevation) - coreOrigin.y,
      camZ - coreOrigin.z
    );
    expect(camCoreDist).toBeLessThan(FREE_FLY_BOUNDS.interiorSpinHaltRadius);

    // Camera-relative 3D pan & panSpeedScale
    ctrl.pushSpatialFrame(
      makeFrame(seq++, 600, [
        makeHand('L', 'PINCH', [-0.2, 0.1, 0.0]),
        makeHand('R', 'PINCH', [0.2, 0.1, 0.0])
      ]),
      ACTIVE_PUSH
    );
    ctrl.tick(1 / 60, ACTIVE_TICK);
    ctrl.pushSpatialFrame(
      makeFrame(seq++, 633, [
        makeHand('L', 'PINCH', [-0.1, 0.18, 0.015]), // Z jitter within deadzone (0.022)
        makeHand('R', 'PINCH', [0.3, 0.18, 0.015])
      ]),
      ACTIVE_PUSH
    );
    const panOut = ctrl.tick(1 / 60, { ...ACTIVE_TICK, panSpeedScale: 1.2 });
    expect(panOut.panRight).toBeLessThan(0);
    expect(panOut.panUp).toBeLessThan(0);
    expect(panOut.dollyDelta).toBe(0);

    // Deliberate forward Z push exceeds deadzone and yields subtle negative dollyDelta
    ctrl.pushSpatialFrame(
      makeFrame(seq++, 666, [
        makeHand('L', 'PINCH', [-0.1, 0.18, 0.18]),
        makeHand('R', 'PINCH', [0.3, 0.18, 0.18])
      ]),
      ACTIVE_PUSH
    );
    const zOut = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(zOut.dollyDelta).toBeLessThan(0);
    expect(zOut.dollyDelta).toBeGreaterThan(-DEFAULT_SPATIAL_FLIGHT_CONFIG.maxDepthStep);

    // Releasing 2H pinch drops to zero coast immediately
    ctrl.pushSpatialFrame(
      makeFrame(seq++, 700, [
        makeHand('L', 'OPEN', [-0.1, 0.18, 0.18]),
        makeHand('R', 'OPEN', [0.3, 0.18, 0.18])
      ]),
      ACTIVE_PUSH
    );
    // Drain any residual paced queue, then verify zero coast velocity
    for (let i = 0; i < 16; i++) {
      ctrl.tick(1 / 60, ACTIVE_TICK);
    }
    const postRelease = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(postRelease.yawDelta).toBe(0);
    expect(postRelease.pitchDelta).toBe(0);
    expect(postRelease.logZoomDelta).toBe(0);
    expect(postRelease.dollyDelta).toBe(0);
    expect(postRelease.activeFlight).toBe(false);
    expect(postRelease.maneuver).toBe('NEUTRAL');
  });

  it('keeps Horizon Roll strictly disabled by default and enables it only when configured', () => {
    const defaultCtrl = new SpatialFlightController();
    const rollCtrl = new SpatialFlightController({ enableHorizonRoll: true });

    const f1 = makeFrame(1, 0, [
      makeHand('L', 'PINCH', [-0.3, 0.0, 0.0]),
      makeHand('R', 'PINCH', [0.3, 0.0, 0.0])
    ]);
    // Rotate pair by ~45 deg
    const f2 = makeFrame(2, 33.3, [
      makeHand('L', 'PINCH', [-0.212, -0.212, 0.0]),
      makeHand('R', 'PINCH', [0.212, 0.212, 0.0])
    ]);

    defaultCtrl.pushSpatialFrame(f1, ACTIVE_PUSH);
    defaultCtrl.tick(1 / 60, ACTIVE_TICK);
    defaultCtrl.pushSpatialFrame(f2, ACTIVE_PUSH);
    expect(defaultCtrl.tick(1 / 60, ACTIVE_TICK).rollDelta).toBe(0);
    expect(defaultCtrl.getConfig().enableHorizonRoll).toBe(false);

    rollCtrl.pushSpatialFrame(f1, ACTIVE_PUSH);
    rollCtrl.tick(1 / 60, ACTIVE_TICK);
    rollCtrl.pushSpatialFrame(f2, ACTIVE_PUSH);
    expect(rollCtrl.tick(1 / 60, ACTIVE_TICK).rollDelta).toBeGreaterThan(0.05);
  });

  it('handles 1-hand stationary fist braking, TTS barge-in, lock/unlock while locked, and movement reset', () => {
    const ctrl = new SpatialFlightController();

    // Build 1H orbit momentum first
    ctrl.pushSpatialFrame(makeFrame(1, 0, [makeHand('R', 'PINCH', [0.0, 0.0, 0.0])]), ACTIVE_PUSH);
    ctrl.tick(1 / 60, ACTIVE_TICK);
    ctrl.pushSpatialFrame(makeFrame(2, 33.3, [makeHand('R', 'PINCH', [0.15, 0.0, 0.0])]), ACTIVE_PUSH);
    ctrl.tick(1 / 60, ACTIVE_TICK);
    ctrl.pushSpatialFrame(makeFrame(3, 66.6, [makeHand('R', 'OPEN', [0.15, 0.0, 0.0])]), ACTIVE_PUSH);
    expect(ctrl.tick(1 / 60, ACTIVE_TICK).yawDelta).not.toBe(0);

    // Fist immediately brakes momentum to exact 0 and interrupts TTS at >= 25ms
    ctrl.pushSpatialFrame(makeFrame(4, 100, [makeHand('R', 'FIST', [0.15, 0.0, 0.0])]), ACTIVE_PUSH);
    const brakeTick = ctrl.tick(0.03, { ...ACTIVE_TICK, ttsSpeaking: true });
    expect(brakeTick.yawDelta).toBe(0);
    expect(brakeTick.fistTtsInterruptTriggered).toBe(true);
    expect(brakeTick.fistLockTriggered).toBe(false);
    expect(brakeTick.maneuver).toBe('FIST_HOLD');

    // Holding the same fist past 520ms after TTS interrupt (while streaming) must NOT toggle view lock
    for (let i = 0; i < 30; i++) {
      ctrl.pushSpatialFrame(
        makeFrame(100 + i, 130 + i * 25, [makeHand('R', 'FIST', [0.15, 0.0, 0.0])]),
        ACTIVE_PUSH
      );
      const held = ctrl.tick(0.025, { ...ACTIVE_TICK, ttsSpeaking: false });
      expect(held.fistLockTriggered).toBe(false);
      expect(held.fistTtsInterruptTriggered).toBe(false);
    }

    // Open then hold stationary fist without TTS -> movement resets dwell; stationary 520ms locks
    ctrl.pushSpatialFrame(makeFrame(5, 900, [makeHand('R', 'OPEN', [0.15, 0.0, 0.0])]), ACTIVE_PUSH);
    ctrl.tick(0.02, ACTIVE_TICK);
    let seq = 6;
    let ts = 933;
    for (let i = 0; i < 10; i++) {
      ctrl.pushSpatialFrame(makeFrame(seq++, ts, [makeHand('R', 'FIST', [0.15, 0.0, 0.0])]), ACTIVE_PUSH);
      ctrl.tick(0.03, ACTIVE_TICK); // 300ms cumulative while streaming at ~33 Hz
      ts += 30;
    }
    // Move fist past stationary radius (0.08) -> resets dwell and marks not-stationary for this frame
    ctrl.pushSpatialFrame(makeFrame(seq++, ts, [makeHand('R', 'FIST', [0.35, 0.0, 0.0])]), ACTIVE_PUSH);
    const movedOut = ctrl.tick(0.02, ACTIVE_TICK);
    expect(movedOut.fistDwellProgress).toBe(0);
    ts += 20;

    // Hold steady for ~650ms (streaming frames) -> triggers lock once
    let lockHits = 0;
    for (let i = 0; i < 26; i++) {
      ctrl.pushSpatialFrame(makeFrame(seq++, ts, [makeHand('R', 'FIST', [0.35, 0.0, 0.0])]), ACTIVE_PUSH);
      const out = ctrl.tick(0.025, ACTIVE_TICK);
      if (out.fistLockTriggered) lockHits++;
      ts += 25;
    }
    expect(lockHits).toBe(1);

    // While locked: pinch emits exact 0 deltas and maneuver LOCKED
    ctrl.pushSpatialFrame(makeFrame(seq++, ts, [makeHand('R', 'PINCH', [0.0, 0.0, 0.0])]), {
      ...ACTIVE_PUSH,
      viewLocked: true
    });
    ctrl.tick(0.02, { ...ACTIVE_TICK, viewLocked: true });
    ts += 33;
    ctrl.pushSpatialFrame(makeFrame(seq++, ts, [makeHand('R', 'PINCH', [0.4, 0.3, 0.2])]), {
      ...ACTIVE_PUSH,
      viewLocked: true
    });
    const lockedPinch = ctrl.tick(0.02, { ...ACTIVE_TICK, viewLocked: true });
    expect(lockedPinch.yawDelta).toBe(0);
    expect(lockedPinch.pitchDelta).toBe(0);
    expect(lockedPinch.logZoomDelta).toBe(0);
    expect(lockedPinch.maneuver).toBe('LOCKED');
    ts += 20;

    // Wait out 950ms cooldown, then stationary 1H fist still unlocks while viewLocked: true
    for (let i = 0; i < 40; i++) {
      ctrl.tick(0.03, { ...ACTIVE_TICK, viewLocked: true });
      ts += 30;
    }
    let unlockHits = 0;
    for (let i = 0; i < 26; i++) {
      ctrl.pushSpatialFrame(makeFrame(seq++, ts, [makeHand('R', 'FIST', [0.0, 0.0, 0.0])]), {
        ...ACTIVE_PUSH,
        viewLocked: true
      });
      const out = ctrl.tick(0.025, { ...ACTIVE_TICK, viewLocked: true });
      if (out.fistLockTriggered) unlockHits++;
      ts += 25;
    }
    expect(unlockHits).toBe(1);
  });

  it('guards against desk-bump mouse takeovers and resets clutch anchors cleanly on mouse handoff', () => {
    expect(shouldTriggerMouseTakeover(12, true)).toBe(false);
    expect(shouldTriggerMouseTakeover(18, true)).toBe(false);
    expect(shouldTriggerMouseTakeover(19, true)).toBe(true);
    expect(shouldTriggerMouseTakeover(5, false)).toBe(true);
    expect(shouldTriggerMouseTakeover(3, false)).toBe(false);
    expect(shouldTriggerMouseTakeover(Number.NaN, true)).toBe(false);

    const ctrl = new SpatialFlightController();
    ctrl.pushSpatialFrame(makeFrame(1, 0, [makeHand('R', 'PINCH', [0.0, 0.0, 0.0])]), ACTIVE_PUSH);
    ctrl.tick(1 / 60, ACTIVE_TICK);
    ctrl.pushSpatialFrame(makeFrame(2, 33.3, [makeHand('R', 'PINCH', [0.25, 0.0, 0.0])]), ACTIVE_PUSH);

    // Mouse takes over -> zeroes motion and clears anchors
    const suppressed = ctrl.tick(1 / 60, { ...ACTIVE_TICK, mouseActive: true });
    expect(suppressed.yawDelta).toBe(0);
    expect(suppressed.activeFlight).toBe(false);

    // Resuming pinch at a completely different position re-anchors with zero snap jump
    ctrl.pushSpatialFrame(makeFrame(3, 800, [makeHand('R', 'PINCH', [-0.7, 0.5, 0.0])]), ACTIVE_PUSH);
    const resumed = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(resumed.yawDelta).toBe(0);
    expect(resumed.pitchDelta).toBe(0);
  });
});
