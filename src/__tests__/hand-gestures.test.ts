import { describe, expect, it } from 'vitest';
import {
  canTriggerHandToggleClick,
  clampHandFpsCap,
  computeFrameCadenceMs,
  computeHandMetrics,
  computePinchProximity,
  cycleHologramPreset,
  cycleOrbitalNode,
  FrameCadenceGate,
  HAND_CAPTURE_RESOLUTION,
  HAND_FINGERTIP_INDICES,
  HAND_GESTURE_THRESHOLDS,
  HAND_PINCH_INTERACTION_THRESHOLDS,
  HAND_SKELETON_CONNECTIONS,
  HandGestureEngine,
  type HandLandmarkPoint,
  HandMotionSmoother,
  mapHandCursorPoint,
  normalizeHandSkeleton,
  PinchInteractionClassifier,
  resolveFistAction,
  resolveHandTrackingStatus,
  shouldTriggerHandShortcut
} from '../utils/hand-gestures';

function makeOpenHand(cx = 0.5, cy = 0.5, scale = 0.2): HandLandmarkPoint[] {
  const lm: HandLandmarkPoint[] = Array.from({ length: 21 }, () => ({ x: cx, y: cy, z: 0 }));
  // Wrist & thumb chain
  lm[0] = { x: cx, y: cy + 0.55 * scale, z: 0 };
  lm[1] = { x: cx - 0.28 * scale, y: cy + 0.4 * scale, z: 0 };
  lm[2] = { x: cx - 0.45 * scale, y: cy + 0.18 * scale, z: 0 };
  lm[3] = { x: cx - 0.62 * scale, y: cy - 0.02 * scale, z: 0 };
  lm[4] = { x: cx - 0.78 * scale, y: cy - 0.2 * scale, z: 0 };

  // Index
  lm[5] = { x: cx - 0.28 * scale, y: cy - 0.15 * scale, z: 0 };
  lm[6] = { x: cx - 0.3 * scale, y: cy - 0.6 * scale, z: 0 };
  lm[7] = { x: cx - 0.31 * scale, y: cy - 0.92 * scale, z: 0 };
  lm[8] = { x: cx - 0.32 * scale, y: cy - 1.2 * scale, z: 0 };

  // Middle
  lm[9] = { x: cx, y: cy - 0.45 * scale, z: 0 };
  lm[10] = { x: cx, y: cy - 0.92 * scale, z: 0 };
  lm[11] = { x: cx, y: cy - 1.25 * scale, z: 0 };
  lm[12] = { x: cx, y: cy - 1.55 * scale, z: 0 };

  // Ring
  lm[13] = { x: cx + 0.26 * scale, y: cy - 0.18 * scale, z: 0 };
  lm[14] = { x: cx + 0.28 * scale, y: cy - 0.62 * scale, z: 0 };
  lm[15] = { x: cx + 0.29 * scale, y: cy - 0.94 * scale, z: 0 };
  lm[16] = { x: cx + 0.3 * scale, y: cy - 1.22 * scale, z: 0 };

  // Pinky
  lm[17] = { x: cx + 0.48 * scale, y: cy - 0.05 * scale, z: 0 };
  lm[18] = { x: cx + 0.52 * scale, y: cy - 0.42 * scale, z: 0 };
  lm[19] = { x: cx + 0.54 * scale, y: cy - 0.68 * scale, z: 0 };
  lm[20] = { x: cx + 0.55 * scale, y: cy - 0.92 * scale, z: 0 };

  return lm;
}

function makePinchHand(
  cx = 0.5,
  cy = 0.5,
  pinchRatio = 0.22,
  scale = 0.2
): HandLandmarkPoint[] {
  const lm = makeOpenHand(cx, cy, scale);
  const metrics = computeHandMetrics(lm)!;
  const anchorX = cx - 0.35 * scale;
  const anchorY = cy - 0.72 * scale;
  const halfGap = 0.5 * pinchRatio * metrics.palmScale;
  lm[4] = { x: anchorX - halfGap, y: anchorY, z: 0 };
  lm[8] = { x: anchorX + halfGap, y: anchorY, z: 0 };
  return lm;
}

function makeFistHand(cx = 0.5, cy = 0.5, scale = 0.2): HandLandmarkPoint[] {
  const lm = makeOpenHand(cx, cy, scale);
  // Curl all 4 fingers tightly toward wrist and tuck thumb across index/middle
  lm[6] = { x: cx - 0.26 * scale, y: cy - 0.22 * scale, z: 0 };
  lm[7] = { x: cx - 0.24 * scale, y: cy + 0.04 * scale, z: 0 };
  lm[8] = { x: cx - 0.22 * scale, y: cy + 0.16 * scale, z: 0 };

  lm[10] = { x: cx, y: cy - 0.25 * scale, z: 0 };
  lm[11] = { x: cx, y: cy + 0.04 * scale, z: 0 };
  lm[12] = { x: cx, y: cy + 0.18 * scale, z: 0 };

  lm[14] = { x: cx + 0.24 * scale, y: cy - 0.22 * scale, z: 0 };
  lm[15] = { x: cx + 0.22 * scale, y: cy + 0.05 * scale, z: 0 };
  lm[16] = { x: cx + 0.2 * scale, y: cy + 0.18 * scale, z: 0 };

  lm[18] = { x: cx + 0.44 * scale, y: cy - 0.14 * scale, z: 0 };
  lm[19] = { x: cx + 0.4 * scale, y: cy + 0.08 * scale, z: 0 };
  lm[20] = { x: cx + 0.36 * scale, y: cy + 0.2 * scale, z: 0 };

  lm[4] = { x: cx - 0.12 * scale, y: cy - 0.12 * scale, z: 0 };
  return lm;
}

describe('MediaPipe hand landmark metrics & 4-gesture state machine', () => {
  it('enforces PINCH entry/exit hysteresis without initial jump and rejects closed fists', () => {
    const engine = new HandGestureEngine();

    // Above entry threshold (0.44 > 0.36) -> stays NONE
    const midOpen = engine.processFrame([makePinchHand(0.5, 0.5, 0.44)], 0);
    expect(midOpen.activeGesture).toBe('NONE');

    // Enter PINCH (0.24 <= 0.36) -> zero initial jump delta
    const enter = engine.processFrame([makePinchHand(0.5, 0.5, 0.24)], 56);
    expect(enter.activeGesture).toBe('PINCH');
    expect(enter.pinchDeltaX).toBe(0);
    expect(enter.pinchDeltaY).toBe(0);

    // Move pinched hand right while loosening slightly inside hysteresis band (0.44 < 0.50)
    const holdMove = engine.processFrame([makePinchHand(0.58, 0.46, 0.44)], 112);
    expect(holdMove.activeGesture).toBe('PINCH');
    expect(holdMove.pinchDeltaX).toBeGreaterThan(0.05);
    expect(holdMove.pinchDeltaY).toBeLessThan(-0.02);

    // Exceed exit threshold (0.56 >= 0.50) -> releases PINCH
    const released = engine.processFrame([makePinchHand(0.58, 0.46, 0.56)], 168);
    expect(released.activeGesture).toBe('NONE');

    // Closed FIST must never misfire as PINCH even if thumb/index tips are close
    const fistFrame = engine.processFrame([makeFistHand(0.5, 0.5)], 224);
    expect(fistFrame.activeGesture).toBe('FIST');
  });

  it('tracks two-hand SPREAD deltas with zero-jump baseline and safe clamping', () => {
    const engine = new HandGestureEngine();
    const smoother = new HandMotionSmoother();

    const baseFrame = engine.processFrame(
      [makeOpenHand(0.35, 0.5), makeOpenHand(0.65, 0.5)],
      0
    );
    expect(baseFrame.activeGesture).toBe('SPREAD');
    expect(baseFrame.handCount).toBe(2);
    expect(baseFrame.spreadDelta).toBe(0);

    // Widen hands apart -> positive spreadDelta
    const widenFrame = engine.processFrame(
      [makeOpenHand(0.25, 0.5), makeOpenHand(0.75, 0.5)],
      56
    );
    expect(widenFrame.activeGesture).toBe('SPREAD');
    expect(widenFrame.spreadDelta).toBeGreaterThan(0);
    expect(widenFrame.spreadDelta).toBeLessThanOrEqual(HAND_GESTURE_THRESHOLDS.spreadMaxStep);

    // Extreme spread updates clamp safely within hologram explode & scale bounds
    for (let i = 0; i < 12; i++) {
      smoother.applyGestureFrame(
        {
          timestampMs: 100 + i * 56,
          handCount: 2,
          activeGesture: 'SPREAD',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta: 0.14,
          swipeEvent: null,
          fistDwellProgress: 0,
          fistTriggered: false,
          pointingZone: 'CENTER'
        },
        { viewLocked: false, hologramActive: true, mouseActive: false }
      );
    }
    let settled = smoother.tick(0.016, { viewLocked: false, mouseActive: false });
    for (let k = 0; k < 60; k++) {
      settled = smoother.tick(0.016, { viewLocked: false, mouseActive: false });
    }
    expect(settled.explodeLevel).toBeLessThanOrEqual(0.85);
    expect(settled.explodeLevel).toBeGreaterThan(0.5);
    expect(settled.hologramScale).toBeLessThanOrEqual(1.36);

    // Narrow hands back together -> negative spreadDelta & clamped min scale
    const narrowFrame = engine.processFrame(
      [makeOpenHand(0.38, 0.5), makeOpenHand(0.62, 0.5)],
      112
    );
    expect(narrowFrame.spreadDelta).toBeLessThan(0);

    for (let i = 0; i < 20; i++) {
      smoother.applyGestureFrame(
        {
          timestampMs: 900 + i * 56,
          handCount: 2,
          activeGesture: 'SPREAD',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta: -0.14,
          swipeEvent: null,
          fistDwellProgress: 0,
          fistTriggered: false,
          pointingZone: 'CENTER'
        },
        { viewLocked: false, hologramActive: true, mouseActive: false }
      );
    }
    for (let k = 0; k < 60; k++) {
      settled = smoother.tick(0.016, { viewLocked: false, mouseActive: false });
    }
    expect(settled.explodeLevel).toBeGreaterThanOrEqual(0);
    expect(settled.hologramScale).toBeGreaterThanOrEqual(0.68);
  });

  it('requires decisive horizontal velocity for SWIPE and enforces post-trigger cooldown', () => {
    const engine = new HandGestureEngine();

    // Slow hand drift should NOT misfire SWIPE
    engine.processFrame([makeOpenHand(0.35, 0.5)], 0);
    engine.processFrame([makeOpenHand(0.45, 0.5)], 200);
    const slowDrift = engine.processFrame([makeOpenHand(0.58, 0.5)], 450);
    expect(slowDrift.swipeEvent).toBeNull();

    // Vertical wave should NOT misfire SWIPE
    engine.reset();
    engine.processFrame([makeOpenHand(0.5, 0.25)], 0);
    const verticalWave = engine.processFrame([makeOpenHand(0.53, 0.65)], 110);
    expect(verticalWave.swipeEvent).toBeNull();

    // Decisive horizontal right burst -> fires RIGHT once
    engine.reset();
    engine.processFrame([makeOpenHand(0.3, 0.5)], 0);
    engine.processFrame([makeOpenHand(0.43, 0.51)], 55);
    const swipeRight = engine.processFrame([makeOpenHand(0.58, 0.5)], 110);
    expect(swipeRight.swipeEvent).toBe('RIGHT');
    expect(swipeRight.activeGesture).toBe('SWIPE_RIGHT');

    // Immediate return stroke during cooldown is suppressed
    engine.processFrame([makeOpenHand(0.56, 0.5)], 220);
    const returnStroke = engine.processFrame([makeOpenHand(0.28, 0.5)], 330);
    expect(returnStroke.swipeEvent).toBeNull();

    // After cooldown expires (> 850ms), left swipe fires cleanly
    engine.processFrame([makeOpenHand(0.65, 0.5)], 1050);
    const swipeLeft = engine.processFrame([makeOpenHand(0.38, 0.5)], 1160);
    expect(swipeLeft.swipeEvent).toBe('LEFT');
    expect(swipeLeft.activeGesture).toBe('SWIPE_LEFT');
  });

  it('enforces FIST dwell threshold, single-shot latch, cooldown, hand-lost reset, and TTS vs lock routing', () => {
    const engine = new HandGestureEngine();

    // Hold FIST for < 520ms -> builds dwell progress without triggering prematurely
    let t = 0;
    const f0 = engine.processFrame([makeFistHand(0.5, 0.5)], t);
    expect(f0.fistTriggered).toBe(false);
    expect(f0.fistDwellProgress).toBe(0);

    for (let step = 0; step < 8; step++) {
      t += 55; // total 440ms < 520ms
      const hold = engine.processFrame([makeFistHand(0.5, 0.5)], t);
      expect(hold.activeGesture).toBe('FIST');
      expect(hold.fistTriggered).toBe(false);
      expect(hold.fistDwellProgress).toBeGreaterThan(0);
      expect(hold.fistDwellProgress).toBeLessThan(1);
    }

    // Crossing 520ms -> triggers once
    t += 100; // 540ms
    const fired = engine.processFrame([makeFistHand(0.5, 0.5)], t);
    expect(fired.fistTriggered).toBe(true);
    expect(fired.fistDwellProgress).toBe(1);

    // Continuing to hold stays latched (never double-fires)
    const latched = engine.processFrame([makeFistHand(0.5, 0.5)], t + 55);
    expect(latched.fistTriggered).toBe(false);

    // Losing hands decays & resets gesture state cleanly
    const lost1 = engine.processFrame([], t + 110);
    expect(lost1.activeGesture).toBe('NONE');
    expect(lost1.pointingZone).toBe('NONE');
    const lost2 = engine.processFrame([], t + 260);
    expect(lost2.fistDwellProgress).toBe(0);

    // Routing: speaking interrupts TTS without toggling lock; idle toggles view lock
    expect(resolveFistAction({ ttsSpeaking: true, viewLocked: false })).toEqual({
      action: 'INTERRUPT_TTS',
      nextViewLocked: false
    });
    expect(resolveFistAction({ ttsSpeaking: false, viewLocked: false })).toEqual({
      action: 'LOCK_VIEW',
      nextViewLocked: true
    });
    expect(resolveFistAction({ ttsSpeaking: false, viewLocked: true })).toEqual({
      action: 'UNLOCK_VIEW',
      nextViewLocked: false
    });
  });
});

describe('frame cadence throttling, 60fps smoothing, and keyboard/cycle guards', () => {
  it('throttles capture strictly to 15-20 FPS and enforces single in-flight backpressure', () => {
    expect(HAND_CAPTURE_RESOLUTION).toBe('320x240');
    expect(clampHandFpsCap(10)).toBe(15);
    expect(clampHandFpsCap(18)).toBe(18);
    expect(clampHandFpsCap(60)).toBe(20);
    expect(computeFrameCadenceMs(18)).toBeCloseTo(1000 / 18, 2);

    const gate = new FrameCadenceGate(18);
    expect(gate.shouldDispatch(1000)).toBe(true);
    gate.markDispatched(1000);

    // Blocked while in-flight even if interval elapsed
    expect(gate.shouldDispatch(1070)).toBe(false);
    gate.markCompleted();

    // Still blocked if < 55.5ms since last dispatch
    expect(gate.shouldDispatch(1040)).toBe(false);
    expect(gate.shouldDispatch(1060)).toBe(true);
  });

  it('smooths 18 FPS pinch updates across 60fps ticks and yields immediately to mouse or view lock', () => {
    const smoother = new HandMotionSmoother();
    smoother.applyGestureFrame(
      {
        timestampMs: 56,
        handCount: 1,
        activeGesture: 'PINCH',
        pinchDeltaX: 0.08,
        pinchDeltaY: -0.02,
        spreadDelta: 0,
        swipeEvent: null,
        fistDwellProgress: 0,
        fistTriggered: false,
        pointingZone: 'CENTER'
      },
      { viewLocked: false, hologramActive: false, mouseActive: false }
    );

    const frame1 = smoother.tick(1 / 60, { viewLocked: false, mouseActive: false });
    const frame2 = smoother.tick(1 / 60, { viewLocked: false, mouseActive: false });
    expect(frame1.orbitYawStep).toBeGreaterThan(0);
    expect(frame2.orbitYawStep).toBeGreaterThan(frame1.orbitYawStep * 0.8);

    // Passive mouse drag immediately zeroes hand velocities so they never fight
    const yielded = smoother.tick(1 / 60, { viewLocked: false, mouseActive: true });
    expect(yielded.orbitYawStep).toBe(0);
    expect(yielded.holoSpinVelY).toBe(0);
  });

  it('guards Alt+Shift+H identically to Focus/Snapshot shortcuts and cycles nodes/presets safely', () => {
    const validEv = {
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false,
      repeat: false,
      isComposing: false,
      code: 'KeyH',
      key: 'H'
    };
    expect(shouldTriggerHandShortcut(validEv, { activeTagName: 'BODY' })).toBe(true);
    expect(
      shouldTriggerHandShortcut(validEv, { activeTagName: 'TEXTAREA', activeInputValueLength: 0 })
    ).toBe(true);
    expect(
      shouldTriggerHandShortcut(validEv, { activeTagName: 'TEXTAREA', activeInputValueLength: 5 })
    ).toBe(false);
    expect(shouldTriggerHandShortcut(validEv, { vaultModalOpen: true })).toBe(false);
    expect(shouldTriggerHandShortcut({ ...validEv, ctrlKey: true })).toBe(false);

    expect(cycleOrbitalNode(null, 'RIGHT')).toBe('COGNITION');
    expect(cycleOrbitalNode('COGNITION', 'LEFT')).toBe('TELEMETRY');
    expect(cycleOrbitalNode('TELEMETRY', 'RIGHT')).toBe('COGNITION');
    expect(cycleHologramPreset('DNA DOUBLE HELIX', 'RIGHT')).toBe('atom');
    expect(cycleHologramPreset('DNA DOUBLE HELIX', 'LEFT')).toBe('torus_knot');
  });
});

describe('visible air cursor, 21-point wireframe telemetry, and pinch-tap vs pinch-drag routing', () => {
  it('resolves INIT -> NO_HAND -> TRACKING -> LOCKED -> FALLBACK states and telemetry hand counts cleanly', () => {
    expect(
      resolveHandTrackingStatus({
        enabled: false,
        workerReady: false,
        handsDetected: 0,
        viewLocked: false,
        fallbackReason: null
      })
    ).toBe('OFF');
    expect(
      resolveHandTrackingStatus({
        enabled: true,
        workerReady: false,
        handsDetected: 0,
        viewLocked: false,
        fallbackReason: null
      })
    ).toBe('INIT');
    expect(
      resolveHandTrackingStatus({
        enabled: true,
        workerReady: true,
        handsDetected: 0,
        viewLocked: false,
        fallbackReason: null
      })
    ).toBe('NO_HAND');
    expect(
      resolveHandTrackingStatus({
        enabled: true,
        workerReady: true,
        handsDetected: 1,
        viewLocked: false,
        fallbackReason: null
      })
    ).toBe('TRACKING');
    expect(
      resolveHandTrackingStatus({
        enabled: true,
        workerReady: true,
        handsDetected: 1,
        viewLocked: true,
        fallbackReason: null
      })
    ).toBe('LOCKED');
    expect(
      resolveHandTrackingStatus({
        enabled: true,
        workerReady: true,
        handsDetected: 2,
        viewLocked: false,
        fallbackReason: 'CAMERA_BUSY'
      })
    ).toBe('FALLBACK');

    const engine = new HandGestureEngine();
    const empty = engine.processFrame([], 0);
    expect(empty.telemetry.handsDetected).toBe(0);
    expect(empty.telemetry.primaryCursor).toBeNull();
    expect(empty.telemetry.secondaryCursor).toBeNull();
    expect(empty.telemetry.skeletons).toEqual([]);

    const oneHand = engine.processFrame([makeOpenHand(0.5, 0.5)], 56);
    expect(oneHand.telemetry.handsDetected).toBe(1);
    expect(oneHand.telemetry.primaryCursor).not.toBeNull();
    expect(oneHand.telemetry.secondaryCursor).toBeNull();
    expect(oneHand.telemetry.skeletons.length).toBe(1);

    const twoHands = engine.processFrame([makeOpenHand(0.3, 0.5), makeOpenHand(0.7, 0.5)], 112);
    expect(twoHands.telemetry.handsDetected).toBe(2);
    expect(twoHands.telemetry.primaryCursor).not.toBeNull();
    expect(twoHands.telemetry.secondaryCursor).not.toBeNull();
    expect(twoHands.telemetry.skeletons.length).toBe(2);
  });

  it('maps mirrored cursor coordinates with strict [0, 1] clamping and pinch proximity', () => {
    const mirrorRight = mapHandCursorPoint(0.25, 0.5, { mirrorX: true });
    const mirrorLeft = mapHandCursorPoint(0.75, 0.5, { mirrorX: true });
    expect(mirrorRight.x).toBeGreaterThan(0.5);
    expect(mirrorLeft.x).toBeLessThan(0.5);

    const preMirroredRight = mapHandCursorPoint(0.75, 0.5, { mirrorX: false });
    expect(preMirroredRight.x).toBeCloseTo(mirrorRight.x, 5);

    expect(mapHandCursorPoint(-0.4, 1.5)).toEqual({ x: 0, y: 1 });
    expect(mapHandCursorPoint(1.4, -0.2)).toEqual({ x: 1, y: 0 });
    expect(mapHandCursorPoint(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({ x: 0.5, y: 0.5 });

    expect(computePinchProximity(1.1)).toBe(0);
    expect(computePinchProximity(0.2)).toBe(1);
    expect(computePinchProximity(0.64)).toBeGreaterThan(0.3);
    expect(computePinchProximity(0.64)).toBeLessThan(0.7);
    expect(computePinchProximity(Number.NaN)).toBe(0);

    const engine = new HandGestureEngine();
    const f1 = engine.processFrame([makePinchHand(0.6, 0.5, 0.22)], 0);
    expect(f1.telemetry.primaryCursor!.x).toBeGreaterThan(0.5);
    expect(f1.telemetry.pinchRatio).toBe(1);
    const f2 = engine.processFrame([makeOpenHand(0.3, 0.5)], 56);
    expect(f2.telemetry.primaryCursor!.x).toBeLessThan(f1.telemetry.primaryCursor!.x);
    expect(f2.telemetry.pinchRatio).toBeLessThan(0.5);
  });

  it('normalizes 21-point wireframe skeletons, strips z depth, and validates bone connections', () => {
    const raw = makeOpenHand(0.5, 0.5);
    raw[0] = { x: -0.2, y: 1.3, z: 0.99 };
    raw[8] = { x: 0.8, y: 0.2, z: -0.45 };

    const norm = normalizeHandSkeleton(raw, { mirrorX: false });
    expect(norm).not.toBeNull();
    expect(norm!.length).toBe(21);
    expect(norm![0]).toEqual({ x: 0, y: 1 });
    expect(norm![8]).toEqual({ x: 0.8, y: 0.2 });
    expect('z' in norm![0]).toBe(false);

    const mirrored = normalizeHandSkeleton(raw, { mirrorX: true });
    expect(mirrored![8].x).toBeCloseTo(0.2, 4);

    for (const [a, b] of HAND_SKELETON_CONNECTIONS) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(21);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThan(21);
    }
    expect(HAND_FINGERTIP_INDICES).toEqual([4, 8, 12, 16, 20]);

    expect(normalizeHandSkeleton(raw.slice(0, 20))).toBeNull();
    const bad = makeOpenHand(0.5, 0.5);
    bad[10] = { x: Number.NaN, y: 0.5, z: 0 };
    expect(normalizeHandSkeleton(bad)).toBeNull();
  });

  it('distinguishes pinch-tap clicks from pinch-drags, enforces swipe guard, and guards [HANDS] toggle', () => {
    const classifier = new PinchInteractionClassifier();

    // 1. Quick pinch tap (< 24px, < 450ms) over a node triggers click without feeding camera orbit
    const tapDown = classifier.update({
      nowMs: 1000,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 400,
      cursorY: 300,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(tapDown.phase).toBe('PINCH_PENDING');
    expect(tapDown.allowOrbitFeed).toBe(false);
    expect(tapDown.suppressSwipe).toBe(true);

    const tapHold = classifier.update({
      nowMs: 1120,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 408,
      cursorY: 306,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(tapHold.phase).toBe('PINCH_PENDING');
    expect(tapHold.allowOrbitFeed).toBe(false);

    const tapUp = classifier.update({
      nowMs: 1200,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 410,
      cursorY: 305,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(tapUp.phase).toBe('IDLE');
    expect(tapUp.clickTriggered).toBe(true);
    expect(tapUp.clickTargetKey).toBe('node:MEMORY');
    expect(tapUp.suppressSwipe).toBe(true);

    // Swipe remains suppressed inside post-pinch window (< 260ms), then clears
    const withinGuard = classifier.update({
      nowMs: 1350,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 420,
      cursorY: 305,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });
    expect(withinGuard.suppressSwipe).toBe(true);

    const afterGuard = classifier.update({
      nowMs: 1500,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 420,
      cursorY: 305,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });
    expect(afterGuard.suppressSwipe).toBe(false);

    // 2. Long stationary pinch (>= 450ms) does NOT trigger a tap click
    classifier.update({
      nowMs: 2000,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 300,
      cursorY: 300,
      hoveredTargetKey: 'btn:btn-focus-mode',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    const longRelease = classifier.update({
      nowMs: 2520,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 304,
      cursorY: 302,
      hoveredTargetKey: 'btn:btn-focus-mode',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(longRelease.clickTriggered).toBe(false);

    // 3. Drag >= 24px on open Core/Hologram feeds orbit and suppresses click on release
    classifier.update({
      nowMs: 3000,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 500,
      cursorY: 400,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });
    const dragStep = classifier.update({
      nowMs: 3056,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 536,
      cursorY: 412,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });
    expect(dragStep.phase).toBe('PINCH_DRAG');
    expect(dragStep.isDragging).toBe(true);
    expect(dragStep.allowOrbitFeed).toBe(true);
    expect(dragStep.dragDeltaX).toBe(36);
    expect(dragStep.dragDeltaY).toBe(12);

    const dragRelease = classifier.update({
      nowMs: 3120,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 540,
      cursorY: 414,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });
    expect(dragRelease.clickTriggered).toBe(false);
    expect(dragRelease.phase).toBe('IDLE');

    // 4. Mouse takeover cancels active pinch cleanly with zero click
    classifier.update({
      nowMs: 4000,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 200,
      cursorY: 200,
      hoveredTargetKey: 'node:COGNITION',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    const mouseCancel = classifier.update({
      nowMs: 4050,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 200,
      cursorY: 200,
      hoveredTargetKey: 'node:COGNITION',
      canStartDrag: false,
      mouseActive: true,
      viewLocked: false
    });
    expect(mouseCancel.phase).toBe('IDLE');
    expect(mouseCancel.clickTriggered).toBe(false);

    // 5. [HANDS] toggle button requires startup cooldown + intentional hover dwell
    expect(
      canTriggerHandToggleClick({
        nowMs: 2500,
        handEnabledAtMs: 1000,
        hoverEnteredMs: 2000
      })
    ).toBe(false);
    expect(
      canTriggerHandToggleClick({
        nowMs: 3200,
        handEnabledAtMs: 1000,
        hoverEnteredMs: 3000
      })
    ).toBe(false);
    expect(
      canTriggerHandToggleClick({
        nowMs: 3000 + HAND_PINCH_INTERACTION_THRESHOLDS.handToggleHoverDwellMs,
        handEnabledAtMs: 1000,
        hoverEnteredMs: 3000
      })
    ).toBe(true);
  });
});
