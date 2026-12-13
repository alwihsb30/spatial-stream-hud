import { describe, expect, it } from 'vitest';
import {
  canTriggerHandToggleClick,
  clampHandFpsCap,
  computeFrameCadenceMs,
  computeHandMetrics,
  computeOrbitalTimeDilation,
  computePinchProximity,
  cycleHologramPreset,
  cycleOrbitalNode,
  EdgeDeadZoneGuard,
  FistDragController,
  FrameCadenceGate,
  HAND_ANATOMY_LIMITS,
  HAND_CAPTURE_RESOLUTION,
  HAND_CURSOR_ACTIVE_BOUNDS,
  HAND_EDGE_DEAD_ZONE,
  HAND_FINGERTIP_INDICES,
  HAND_GESTURE_THRESHOLDS,
  HAND_LANDMARKER_CONFIDENCE,
  HAND_ORBIT_ERGONOMICS,
  HAND_PINCH_INTERACTION_THRESHOLDS,
  HAND_SKELETON_CONNECTIONS,
  type HandFrameMetadata,
  HandGestureEngine,
  type HandGestureFrameWithTelemetry,
  type HandLandmarkPoint,
  HandMotionSmoother,
  isValidSecondHandCandidate,
  mapHandCursorPoint,
  normalizeHandSkeleton,
  OneEuroFilter,
  PinchInteractionClassifier,
  resolveFistAction,
  resolveHandTrackingStatus,
  selectOrbitalMagneticTarget,
  shouldTriggerFistTtsInterrupt,
  shouldTriggerHandShortcut,
  validateHandAnatomy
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
  // Curl all 4 fingers tightly toward palm/wrist and tuck thumb across index/middle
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

/** Dorsal-view fist (back of hand facing camera; fingertips curled into palm with z > 0). */
function makeDorsalFistHand(cx = 0.5, cy = 0.5, scale = 0.2): HandLandmarkPoint[] {
  const lm = makeOpenHand(cx, cy, scale);
  // In dorsal orientation, PIPs sit slightly above MCPs while tips tuck behind/into palm center
  lm[6] = { x: cx - 0.24 * scale, y: cy - 0.26 * scale, z: -0.02 };
  lm[7] = { x: cx - 0.2 * scale, y: cy - 0.12 * scale, z: 0.04 };
  lm[8] = { x: cx - 0.12 * scale, y: cy - 0.02 * scale, z: 0.07 };

  lm[10] = { x: cx, y: cy - 0.28 * scale, z: -0.02 };
  lm[11] = { x: cx, y: cy - 0.12 * scale, z: 0.04 };
  lm[12] = { x: cx, y: cy - 0.01 * scale, z: 0.07 };

  lm[14] = { x: cx + 0.22 * scale, y: cy - 0.24 * scale, z: -0.02 };
  lm[15] = { x: cx + 0.18 * scale, y: cy - 0.1 * scale, z: 0.04 };
  lm[16] = { x: cx + 0.14 * scale, y: cy, z: 0.07 };

  lm[18] = { x: cx + 0.4 * scale, y: cy - 0.16 * scale, z: -0.02 };
  lm[19] = { x: cx + 0.34 * scale, y: cy - 0.04 * scale, z: 0.04 };
  lm[20] = { x: cx + 0.28 * scale, y: cy + 0.04 * scale, z: 0.07 };

  // Thumb tip tucked closely near index tip so naive pinch ratio looks pinched
  lm[4] = { x: cx - 0.16 * scale, y: cy - 0.04 * scale, z: 0.05 };
  return lm;
}

function makeWorldHand(palmWidthM = 0.082): HandLandmarkPoint[] {
  const lm: HandLandmarkPoint[] = Array.from({ length: 21 }, () => ({ x: 0, y: 0, z: 0 }));
  lm[0] = { x: 0, y: 0.05, z: 0 };
  lm[5] = { x: -palmWidthM * 0.5, y: -0.02, z: 0 };
  lm[9] = { x: 0, y: -0.04, z: 0 };
  lm[17] = { x: palmWidthM * 0.5, y: -0.01, z: 0 };
  return lm;
}

function confirmHandFrames(
  engine: HandGestureEngine,
  hands: readonly (readonly HandLandmarkPoint[])[],
  startMs = 0,
  stepMs = 56,
  metadata?: HandFrameMetadata
): HandGestureFrameWithTelemetry {
  let out = engine.processFrame(hands, startMs, metadata);
  for (let i = 1; i < HAND_ANATOMY_LIMITS.entryConfirmFrames; i++) {
    out = engine.processFrame(hands, startMs + i * stepMs, metadata);
  }
  return out;
}

describe('Phase 3C 3-layer false-positive suppression, anatomy guard & temporal entry', () => {
  it('enforces raised MediaPipe HandLandmarker confidence constants', () => {
    expect(HAND_LANDMARKER_CONFIDENCE).toEqual({
      minHandDetectionConfidence: 0.62,
      minHandPresenceConfidence: 0.58,
      minTrackingConfidence: 0.55
    });
  });

  it('rejects non-finite landmarks, tiny palms (< 0.042), degenerate face/collar palm triangles, world bounds, and adaptive handedness', () => {
    const valid = makeOpenHand(0.5, 0.5, 0.2);
    expect(validateHandAnatomy(valid, { worldLandmarks: makeWorldHand(0.085) }).valid).toBe(true);

    // Non-finite landmark
    const badNan = makeOpenHand(0.5, 0.5, 0.2);
    badNan[8] = { x: Number.NaN, y: 0.2, z: 0 };
    expect(validateHandAnatomy(badNan).valid).toBe(false);

    // Tiny background palm (< 0.042)
    const tiny = makeOpenHand(0.5, 0.5, 0.03);
    const tinyRes = validateHandAnatomy(tiny);
    expect(tinyRes.valid).toBe(false);
    expect(tinyRes.reason).toBe('PALM_TOO_SMALL');
    expect(computeHandMetrics(tiny)).toBeNull();

    // Degenerate collinear palm triangle (#0, #5, #17 from face/collar/shoulder ghost)
    const degenerate = makeOpenHand(0.5, 0.5, 0.2);
    degenerate[0] = { x: 0.5, y: 0.6, z: 0 };
    degenerate[5] = { x: 0.5, y: 0.5, z: 0 };
    degenerate[17] = { x: 0.5, y: 0.4, z: 0 };
    const degRes = validateHandAnatomy(degenerate);
    expect(degRes.valid).toBe(false);
    expect(degRes.reason).toBe('DEGENERATE_PALM_TRIANGLE');

    // worldLandmarks out of 0.042m - 0.145m human range
    expect(
      validateHandAnatomy(valid, { worldLandmarks: makeWorldHand(0.025) }).reason
    ).toBe('WORLD_PALM_WIDTH_OUT_OF_BOUNDS');
    expect(
      validateHandAnatomy(valid, { worldLandmarks: makeWorldHand(0.21) }).reason
    ).toBe('WORLD_PALM_WIDTH_OUT_OF_BOUNDS');

    // Adaptive handedness: >= 0.65 on entry, >= 0.50 once primary locked
    const engine = new HandGestureEngine();
    const lowEntryMeta: HandFrameMetadata = {
      handedness: [{ label: 'Right', score: 0.58 }]
    };
    const rejectedEntry = confirmHandFrames(engine, [valid], 0, 56, lowEntryMeta);
    expect(rejectedEntry.telemetry.handsDetected).toBe(0);

    // Confirm entry with >= 0.65, then maintain tracking down to 0.55 (>= 0.50)
    const highEntryMeta: HandFrameMetadata = {
      handedness: [{ label: 'Right', score: 0.78 }]
    };
    const confirmed = confirmHandFrames(engine, [valid], 200, 56, highEntryMeta);
    expect(confirmed.telemetry.handsDetected).toBe(1);

    const lockedHold = engine.processFrame([valid], 400, {
      handedness: [{ label: 'Right', score: 0.55 }]
    });
    expect(lockedHold.telemetry.handsDetected).toBe(1);

    // Duplicate overlapping and scale-mismatched 2nd hand rejection
    const m1 = computeHandMetrics(makeOpenHand(0.5, 0.5, 0.2))!;
    const mDup = computeHandMetrics(makeOpenHand(0.52, 0.51, 0.2))!;
    const mTinySecond = computeHandMetrics(makeOpenHand(0.75, 0.5, 0.08))!;
    const mValidSecond = computeHandMetrics(makeOpenHand(0.76, 0.5, 0.21))!;
    expect(
      isValidSecondHandCandidate(
        { palmCenterX: m1.palmCenterX, palmCenterY: m1.palmCenterY, palmScale: m1.palmScale, handedness: { label: 'Right', score: 0.9 } },
        { palmCenterX: mDup.palmCenterX, palmCenterY: mDup.palmCenterY, palmScale: mDup.palmScale, handedness: { label: 'Right', score: 0.9 } }
      )
    ).toBe(false);
    expect(
      isValidSecondHandCandidate(
        { palmCenterX: m1.palmCenterX, palmCenterY: m1.palmCenterY, palmScale: m1.palmScale },
        { palmCenterX: mTinySecond.palmCenterX, palmCenterY: mTinySecond.palmCenterY, palmScale: mTinySecond.palmScale }
      )
    ).toBe(false);
    expect(
      isValidSecondHandCandidate(
        { palmCenterX: m1.palmCenterX, palmCenterY: m1.palmCenterY, palmScale: m1.palmScale, handedness: { label: 'Right', score: 0.9 } },
        { palmCenterX: mValidSecond.palmCenterX, palmCenterY: mValidSecond.palmCenterY, palmScale: mValidSecond.palmScale, handedness: { label: 'Left', score: 0.9 } }
      )
    ).toBe(true);
  });

  it('requires 3 consecutive valid frames within 0.16 radius to enter and hides cursor instantly on exit', () => {
    const engine = new HandGestureEngine();
    const handA = makeOpenHand(0.45, 0.5, 0.2);

    const f1 = engine.processFrame([handA], 0);
    expect(f1.telemetry.handsDetected).toBe(0);
    expect(f1.telemetry.primaryCursor).toBeNull();
    expect(f1.telemetry.skeletons).toEqual([]);

    const f2 = engine.processFrame([makeOpenHand(0.47, 0.5, 0.2)], 56);
    expect(f2.telemetry.handsDetected).toBe(0);
    expect(f2.telemetry.primaryCursor).toBeNull();

    // Large teleport (> 0.16) resets confirmation counter back to 1
    const jumpReset = engine.processFrame([makeOpenHand(0.75, 0.5, 0.2)], 112);
    expect(jumpReset.telemetry.handsDetected).toBe(0);
    expect(jumpReset.telemetry.primaryCursor).toBeNull();

    const f2b = engine.processFrame([makeOpenHand(0.76, 0.51, 0.2)], 168);
    expect(f2b.telemetry.handsDetected).toBe(0);

    const f3 = engine.processFrame([makeOpenHand(0.77, 0.5, 0.2)], 224);
    expect(f3.telemetry.handsDetected).toBe(1);
    expect(f3.telemetry.primaryCursor).not.toBeNull();
    expect(f3.telemetry.skeletons.length).toBe(1);

    // Instant exit hide: single frame without hand immediately clears cursor so it never freezes
    const exitFrame = engine.processFrame([], 280);
    expect(exitFrame.telemetry.handsDetected).toBe(0);
    expect(exitFrame.telemetry.primaryCursor).toBeNull();
    expect(exitFrame.telemetry.skeletons).toEqual([]);
  });
});

describe('One-Euro Filter + Sub-Box Remapping (0.18..0.82 -> 0..1)', () => {
  it('suppresses stationary jitter while tracking fast sweeps with minimal lag', () => {
    const filter = new OneEuroFilter({ minCutoff: 1.15, beta: 5.5, dCutoff: 1.0 });
    const dt = 1 / 18;
    const jitterInputs = [0.5, 0.504, 0.496, 0.505, 0.495, 0.504, 0.497, 0.503];
    const jitterOutputs: number[] = [];
    for (const v of jitterInputs) {
      jitterOutputs.push(filter.filter(v, dt));
    }
    const maxJitterDev = Math.max(...jitterOutputs.slice(1).map((v) => Math.abs(v - 0.5)));
    expect(maxJitterDev).toBeLessThan(0.0028);

    // Fast intentional sweep -> high cutoff adapts quickly with low lag
    filter.reset();
    filter.filter(0.2, dt);
    const s1 = filter.filter(0.45, dt);
    const s2 = filter.filter(0.7, dt);
    expect(s1).toBeGreaterThan(0.37);
    expect(s2).toBeGreaterThan(0.64);
  });

  it('remaps ergonomic Sub-Box (0.18..0.82) onto [0, 1] with edge clamping and mirror option', () => {
    expect(HAND_CURSOR_ACTIVE_BOUNDS.minX).toBe(0.18);
    expect(HAND_CURSOR_ACTIVE_BOUNDS.maxX).toBe(0.82);

    expect(mapHandCursorPoint(0.18, 0.18)).toEqual({ x: 0, y: 0 });
    expect(mapHandCursorPoint(0.82, 0.82)).toEqual({ x: 1, y: 1 });
    expect(mapHandCursorPoint(0.5, 0.5)).toEqual({ x: 0.5, y: 0.5 });

    const mirrorRight = mapHandCursorPoint(0.25, 0.5, { mirrorX: true });
    const mirrorLeft = mapHandCursorPoint(0.75, 0.5, { mirrorX: true });
    expect(mirrorRight.x).toBeGreaterThan(0.85);
    expect(mirrorLeft.x).toBeLessThan(0.15);

    const preMirroredRight = mapHandCursorPoint(0.75, 0.5, { mirrorX: false });
    expect(preMirroredRight.x).toBeCloseTo(mirrorRight.x, 5);

    expect(mapHandCursorPoint(-0.4, 1.5)).toEqual({ x: 0, y: 1 });
    expect(mapHandCursorPoint(1.4, -0.2)).toEqual({ x: 1, y: 0 });
    expect(mapHandCursorPoint(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('Strict channel separation: Two-Hand > Fist > Pinch > Hover', () => {
  it('enforces PINCH entry/exit hysteresis and hard-blocks Pinch on palmar and dorsal Fists', () => {
    const engine = new HandGestureEngine();

    // Confirm entry with mid-open hand (0.44 > 0.36) -> stays NONE
    const midOpen = confirmHandFrames(engine, [makePinchHand(0.5, 0.5, 0.44)], 0);
    expect(midOpen.activeGesture).toBe('NONE');

    // Enter PINCH (0.24 <= 0.36) -> zero initial jump delta
    const enter = engine.processFrame([makePinchHand(0.5, 0.5, 0.24)], 168);
    expect(enter.activeGesture).toBe('PINCH');
    expect(enter.pinchDeltaX).toBe(0);
    expect(enter.pinchDeltaY).toBe(0);

    // Move pinched hand right while loosening slightly inside hysteresis band (0.44 < 0.50)
    const holdMove = engine.processFrame([makePinchHand(0.58, 0.46, 0.44)], 224);
    expect(holdMove.activeGesture).toBe('PINCH');
    expect(holdMove.pinchDeltaX).toBeGreaterThan(0.05);
    expect(holdMove.pinchDeltaY).toBeLessThan(-0.02);

    // Exceed exit threshold (0.56 >= 0.50) -> releases PINCH
    const released = engine.processFrame([makePinchHand(0.58, 0.46, 0.56)], 280);
    expect(released.activeGesture).toBe('NONE');

    // Palmar Fist and Dorsal Fist MUST trigger FIST and NEVER misfire as PINCH
    const palmarFist = engine.processFrame([makeFistHand(0.58, 0.46)], 336);
    expect(palmarFist.activeGesture).toBe('FIST');
    expect(palmarFist.telemetry.pinchRatio).toBe(0);

    const dorsalFist = engine.processFrame([makeDorsalFistHand(0.58, 0.46)], 392);
    expect(dorsalFist.activeGesture).toBe('FIST');
    expect(dorsalFist.telemetry.pinchRatio).toBe(0);

    // Partial fist (middle/ring/pinky curled tightly while index+thumb touch) hard-blocks Pinch
    const partialFist = makeFistHand(0.58, 0.46, 0.2);
    partialFist[8] = { x: partialFist[4].x + 0.01, y: partialFist[4].y, z: 0 };
    const mPartial = computeHandMetrics(partialFist)!;
    expect(mPartial.isFistAnatomyDominant).toBe(true);
    engine.reset();
    const partialRes = confirmHandFrames(engine, [partialFist], 500);
    expect(partialRes.activeGesture).not.toBe('PINCH');
  });

  it('prioritizes Two-Hand SPREAD over Fist/Pinch with clamped zoom, pan, tilt, and 650ms Open-5 recenter', () => {
    const engine = new HandGestureEngine();
    const smoother = new HandMotionSmoother();

    // Two fists still resolve as Priority 1 SPREAD
    const baseFrame = confirmHandFrames(
      engine,
      [makeFistHand(0.35, 0.5), makeFistHand(0.65, 0.5)],
      0
    );
    expect(baseFrame.activeGesture).toBe('SPREAD');
    expect(baseFrame.handCount).toBe(2);
    expect(baseFrame.spreadDelta).toBe(0);
    expect(baseFrame.twoHandPanDeltaX).toBe(0);
    expect(baseFrame.twoHandTiltDelta).toBe(0);

    // Widen + pan + tilt -> positive spreadDelta, pan, and tilt
    const widenPanTilt = engine.processFrame(
      [makeOpenHand(0.28, 0.48), makeOpenHand(0.78, 0.56)],
      224
    );
    expect(widenPanTilt.activeGesture).toBe('SPREAD');
    expect(widenPanTilt.spreadDelta).toBeGreaterThan(0);
    expect(widenPanTilt.twoHandPanDeltaX).toBeGreaterThan(0);
    expect(widenPanTilt.twoHandTiltDelta).toBeGreaterThan(0);

    // Extreme spread + pan + tilt clamp safely inside bounds
    for (let i = 0; i < 20; i++) {
      smoother.applyGestureFrame(
        {
          timestampMs: 300 + i * 56,
          handCount: 2,
          activeGesture: 'SPREAD',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta: 0.14,
          twoHandPanDeltaX: 0.12,
          twoHandPanDeltaY: 0.12,
          twoHandTiltDelta: 0.18,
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
    expect(settled.hologramScale).toBeLessThanOrEqual(1.36);
    expect(settled.stagePanX).toBeLessThanOrEqual(0.85);
    expect(settled.stagePanY).toBeLessThanOrEqual(0.55);
    expect(settled.stageTiltRoll).toBeLessThanOrEqual(0.22);

    // Narrow back down + negative pan/tilt clamps cleanly
    for (let i = 0; i < 25; i++) {
      smoother.applyGestureFrame(
        {
          timestampMs: 2000 + i * 56,
          handCount: 2,
          activeGesture: 'SPREAD',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta: -0.14,
          twoHandPanDeltaX: -0.12,
          twoHandPanDeltaY: -0.12,
          twoHandTiltDelta: -0.18,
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
    expect(settled.stagePanX).toBeGreaterThanOrEqual(-0.85);
    expect(settled.stagePanY).toBeGreaterThanOrEqual(-0.55);
    expect(settled.stageTiltRoll).toBeGreaterThanOrEqual(-0.22);

    // Steady Open-5 hold (~650ms) triggers single-shot recenter
    engine.reset();
    let t = 0;
    const open = makeOpenHand(0.5, 0.5, 0.2);
    confirmHandFrames(engine, [open], t, 56);
    t += 168;
    let recenteredCount = 0;
    for (let step = 0; step < 15; step++) {
      t += 56;
      const res = engine.processFrame([open], t);
      if (res.recenterTriggered) recenteredCount++;
    }
    expect(recenteredCount).toBe(1);
  });

  it('supports 170ms drag occlusion grace, Fist inertial Core coasting, orbital pull/dismiss, and TTS interrupt', () => {
    expect(HAND_GESTURE_THRESHOLDS.fistOcclusionGraceMs).toBeGreaterThanOrEqual(160);
    expect(HAND_GESTURE_THRESHOLDS.fistOcclusionGraceMs).toBeLessThanOrEqual(180);
    const engine = new HandGestureEngine();
    const smoother = new HandMotionSmoother();

    let t = 0;
    confirmHandFrames(engine, [makeFistHand(0.45, 0.5)], t, 56);
    t += 168;
    // Drag fist past fistDragStartTravelNorm (0.028)
    const drag1 = engine.processFrame([makeFistHand(0.54, 0.5)], t);
    expect(drag1.activeGesture).toBe('FIST');
    expect(drag1.fistDragging).toBe(true);
    expect(drag1.fistDragDeltaX).toBeGreaterThan(0);

    // Brief 2-frame occlusion (56ms, 112ms <= 170ms) keeps drag alive while hiding cursor
    const occ1 = engine.processFrame([], t + 56);
    expect(occ1.activeGesture).toBe('FIST');
    expect(occ1.fistOcclusionGracing).toBe(true);
    expect(occ1.fistReleased).toBe(false);
    expect(occ1.telemetry.primaryCursor).toBeNull();

    const resume = engine.processFrame([makeFistHand(0.56, 0.5)], t + 112);
    expect(resume.activeGesture).toBe('FIST');
    expect(resume.fistDragging).toBe(true);
    expect(resume.telemetry.handsDetected).toBe(1);

    // Exceeding 170ms occlusion grace releases drag cleanly
    engine.processFrame([], t + 168);
    const expired = engine.processFrame([], t + 360);
    expect(expired.activeGesture).toBe('NONE');
    expect(expired.fistReleased).toBe(true);

    // Fist-Drag drives Core inertia and coasts after release, yielding immediately to mouse
    smoother.applyGestureFrame(drag1, { viewLocked: false, hologramActive: false, mouseActive: false });
    const tickActive = smoother.tick(1 / 60, { viewLocked: false, mouseActive: false });
    expect(tickActive.orbitYawStep).toBeGreaterThan(0);
    expect(tickActive.coreInertiaSpinVel).toBeGreaterThan(0);

    smoother.applyGestureFrame(expired, { viewLocked: false, hologramActive: false, mouseActive: false });
    const coastTick = smoother.tick(1 / 60, { viewLocked: false, mouseActive: false });
    expect(coastTick.coreInertiaSpinVel).toBeGreaterThan(0);

    const mouseYield = smoother.tick(1 / 60, { viewLocked: false, mouseActive: true });
    expect(mouseYield.orbitYawStep).toBe(0);
    expect(mouseYield.coreInertiaSpinVel).toBe(0);

    // FistDragController: pull node inward toward Core -> OPEN_NODE; push outward over Pod -> DISMISS_POD
    const dragCtrl = new FistDragController();
    dragCtrl.update({
      nowMs: 1000,
      activeGesture: 'FIST',
      fistDragging: false,
      fistReleased: false,
      fistOcclusionGracing: false,
      handsDetected: 1,
      cursorX: 700,
      cursorY: 300,
      coreX: 500,
      coreY: 300,
      hoveredNodeId: 'MEMORY',
      openPodNodeId: null,
      isOverOpenPod: false,
      edgeBlocked: false,
      mouseActive: false,
      viewLocked: false,
      modalBlocking: false
    });
    const pullOpen = dragCtrl.update({
      nowMs: 1120,
      activeGesture: 'FIST',
      fistDragging: true,
      fistReleased: false,
      fistOcclusionGracing: false,
      handsDetected: 1,
      cursorX: 610,
      cursorY: 300,
      coreX: 500,
      coreY: 300,
      hoveredNodeId: 'MEMORY',
      openPodNodeId: null,
      isOverOpenPod: false,
      edgeBlocked: false,
      mouseActive: false,
      viewLocked: false,
      modalBlocking: false
    });
    expect(pullOpen.action).toBe('OPEN_NODE');
    expect(pullOpen.actionNodeId).toBe('MEMORY');
    expect(pullOpen.tetherTargetKind).toBe('NODE');

    dragCtrl.reset();
    dragCtrl.update({
      nowMs: 2000,
      activeGesture: 'FIST',
      fistDragging: false,
      fistReleased: false,
      fistOcclusionGracing: false,
      handsDetected: 1,
      cursorX: 600,
      cursorY: 300,
      coreX: 500,
      coreY: 300,
      hoveredNodeId: null,
      openPodNodeId: 'MEMORY',
      isOverOpenPod: true,
      edgeBlocked: false,
      mouseActive: false,
      viewLocked: false,
      modalBlocking: false
    });
    const pushDismiss = dragCtrl.update({
      nowMs: 2100,
      activeGesture: 'FIST',
      fistDragging: true,
      fistReleased: false,
      fistOcclusionGracing: false,
      handsDetected: 1,
      cursorX: 710,
      cursorY: 300,
      coreX: 500,
      coreY: 300,
      hoveredNodeId: null,
      openPodNodeId: 'MEMORY',
      isOverOpenPod: true,
      edgeBlocked: false,
      mouseActive: false,
      viewLocked: false,
      modalBlocking: false
    });
    expect(pushDismiss.action).toBe('DISMISS_POD');
    expect(pushDismiss.actionNodeId).toBe('MEMORY');

    // Stationary TTS interrupt (>= 25ms debounce, blocked when dragging)
    expect(
      shouldTriggerFistTtsInterrupt({
        ttsSpeaking: true,
        activeGesture: 'FIST',
        fistDragging: false,
        fistStationaryMs: 10,
        edgeBlocked: false,
        alreadyLatched: false
      })
    ).toBe(false);
    expect(
      shouldTriggerFistTtsInterrupt({
        ttsSpeaking: true,
        activeGesture: 'FIST',
        fistDragging: false,
        fistStationaryMs: 30,
        edgeBlocked: false,
        alreadyLatched: false
      })
    ).toBe(true);
    expect(
      shouldTriggerFistTtsInterrupt({
        ttsSpeaking: true,
        activeGesture: 'FIST',
        fistDragging: true,
        fistStationaryMs: 50,
        edgeBlocked: false,
        alreadyLatched: false
      })
    ).toBe(false);
  });

  it('requires decisive horizontal velocity for SWIPE and enforces post-trigger cooldown', () => {
    const engine = new HandGestureEngine();

    // Confirm slow drift -> must NOT misfire SWIPE
    confirmHandFrames(engine, [makeOpenHand(0.35, 0.5)], 0, 56);
    engine.processFrame([makeOpenHand(0.45, 0.5)], 360);
    const slowDrift = engine.processFrame([makeOpenHand(0.58, 0.5)], 650);
    expect(slowDrift.swipeEvent).toBeNull();

    // Vertical wave -> must NOT misfire SWIPE
    engine.reset();
    confirmHandFrames(engine, [makeOpenHand(0.5, 0.25)], 0, 56);
    const verticalWave = engine.processFrame([makeOpenHand(0.53, 0.65)], 280);
    expect(verticalWave.swipeEvent).toBeNull();

    // Decisive horizontal right burst -> fires RIGHT once
    engine.reset();
    confirmHandFrames(engine, [makeOpenHand(0.3, 0.5)], 0, 56);
    engine.processFrame([makeOpenHand(0.43, 0.51)], 220);
    const swipeRight = engine.processFrame([makeOpenHand(0.58, 0.5)], 275);
    expect(swipeRight.swipeEvent).toBe('RIGHT');
    expect(swipeRight.activeGesture).toBe('SWIPE_RIGHT');

    // Immediate return stroke during cooldown is suppressed
    engine.processFrame([makeOpenHand(0.56, 0.5)], 390);
    const returnStroke = engine.processFrame([makeOpenHand(0.28, 0.5)], 500);
    expect(returnStroke.swipeEvent).toBeNull();

    // After cooldown expires (> 850ms), left swipe fires cleanly
    engine.processFrame([makeOpenHand(0.65, 0.5)], 1250);
    const swipeLeft = engine.processFrame([makeOpenHand(0.38, 0.5)], 1360);
    expect(swipeLeft.swipeEvent).toBe('LEFT');
    expect(swipeLeft.activeGesture).toBe('SWIPE_LEFT');
  });

  it('enforces FIST dwell threshold, single-shot latch, and TTS vs lock routing', () => {
    const engine = new HandGestureEngine();

    let t = 0;
    const f0 = confirmHandFrames(engine, [makeFistHand(0.5, 0.5)], t, 56);
    expect(f0.fistTriggered).toBe(false);
    t = 112;

    // Total dwell after entry (< 520ms) builds progress cleanly (8 * 55ms = 440ms)
    for (let step = 0; step < 8; step++) {
      t += 55;
      const hold = engine.processFrame([makeFistHand(0.5, 0.5)], t);
      expect(hold.activeGesture).toBe('FIST');
      expect(hold.fistTriggered).toBe(false);
      expect(hold.fistDwellProgress).toBeGreaterThan(0);
      expect(hold.fistDwellProgress).toBeLessThan(1);
    }

    // Crossing 520ms (440 + 100 = 540ms) -> triggers once
    t += 100;
    const fired = engine.processFrame([makeFistHand(0.5, 0.5)], t);
    expect(fired.fistTriggered).toBe(true);
    expect(fired.fistDwellProgress).toBe(1);

    // Continuing to hold stays latched (never double-fires)
    const latched = engine.processFrame([makeFistHand(0.5, 0.5)], t + 55);
    expect(latched.fistTriggered).toBe(false);

    // Losing stationary hand resets cleanly
    const lost = engine.processFrame([], t + 260);
    expect(lost.activeGesture).toBe('NONE');
    expect(lost.fistDwellProgress).toBe(0);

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

describe('frame cadence throttling, orbital ergonomics, edge dead-zone & pinch-tap debounce', () => {
  it('throttles capture strictly to 15-20 FPS and enforces single in-flight backpressure', () => {
    expect(HAND_CAPTURE_RESOLUTION).toBe('320x240');
    expect(clampHandFpsCap(10)).toBe(15);
    expect(clampHandFpsCap(18)).toBe(18);
    expect(clampHandFpsCap(60)).toBe(20);
    expect(computeFrameCadenceMs(18)).toBeCloseTo(1000 / 18, 2);

    const gate = new FrameCadenceGate(18);
    expect(gate.shouldDispatch(1000)).toBe(true);
    gate.markDispatched(1000);
    expect(gate.shouldDispatch(1070)).toBe(false);
    gate.markCompleted();
    expect(gate.shouldDispatch(1040)).toBe(false);
    expect(gate.shouldDispatch(1060)).toBe(true);
  });

  it('applies orbital time-dilation (0.15-0.20), front-hemisphere Z-bias selection, and edge dead-zone guard', () => {
    expect(HAND_ORBIT_ERGONOMICS.timeDilationMin).toBeGreaterThanOrEqual(0.15);
    expect(HAND_ORBIT_ERGONOMICS.timeDilationMin).toBeLessThanOrEqual(0.2);
    expect(HAND_EDGE_DEAD_ZONE.topRatio).toBe(0.1);
    expect(HAND_EDGE_DEAD_ZONE.bottomRatio).toBe(0.12);

    expect(
      computeOrbitalTimeDilation({
        distancePx: 30,
        cardHit: false,
        inEdgeDeadZone: false,
        active: true
      })
    ).toBe(0.18);
    expect(
      computeOrbitalTimeDilation({
        distancePx: 30,
        cardHit: false,
        inEdgeDeadZone: true,
        active: true
      })
    ).toBe(1.0);

    // Front-hemisphere node strictly beats closer back-hemisphere node passing behind Core
    const selected = selectOrbitalMagneticTarget({
      cursorX: 500,
      cursorY: 400,
      inEdgeDeadZone: false,
      active: true,
      candidates: [
        {
          id: 'MEMORY',
          x: 505,
          y: 400,
          depthNorm: -0.6,
          frontHemisphere: false,
          frontBiasWeight: 0.2,
          behind: false,
          behindCore: false,
          occlusion: 0.25,
          depthScale: 0.72
        },
        {
          id: 'COGNITION',
          x: 530,
          y: 400,
          depthNorm: 0.75,
          frontHemisphere: true,
          frontBiasWeight: 0.88,
          behind: false,
          behindCore: false,
          occlusion: 0,
          depthScale: 1.04
        }
      ]
    });
    expect(selected.targetNodeId).toBe('COGNITION');
    expect(selected.timeDilationFactor).toBe(0.18);
    expect(selected.magnetX).toBeGreaterThan(500);

    // Edge Dead-Zone Guard: top 10% and bottom 12% require ~600ms steady dwell
    const edgeGuard = new EdgeDeadZoneGuard();
    const topEnter = edgeGuard.update({
      nowMs: 1000,
      cursorX: 500,
      cursorY: 50,
      viewportH: 1000,
      handActive: true,
      mouseActive: false
    });
    expect(topEnter.zone).toBe('TOP');
    expect(topEnter.inDeadZone).toBe(true);
    expect(topEnter.unlocked).toBe(false);
    expect(topEnter.suppressGestureActions).toBe(true);

    // Moving > 34px resets dwell timer
    const topDrift = edgeGuard.update({
      nowMs: 1400,
      cursorX: 550,
      cursorY: 50,
      viewportH: 1000,
      handActive: true,
      mouseActive: false
    });
    expect(topDrift.unlocked).toBe(false);

    // Holding steady >= 600ms unlocks
    const topUnlock = edgeGuard.update({
      nowMs: 2050,
      cursorX: 555,
      cursorY: 52,
      viewportH: 1000,
      handActive: true,
      mouseActive: false
    });
    expect(topUnlock.unlocked).toBe(true);
    expect(topUnlock.suppressGestureActions).toBe(false);

    // Bottom 12% also guarded
    const bottomEnter = edgeGuard.update({
      nowMs: 3000,
      cursorX: 500,
      cursorY: 910,
      viewportH: 1000,
      handActive: true,
      mouseActive: false
    });
    expect(bottomEnter.zone).toBe('BOTTOM');
    expect(bottomEnter.suppressGestureActions).toBe(true);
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

  it('resolves status states, normalizes 21-point wireframe skeletons, and enforces 25ms Pinch-Tap debounce without stealing Core orbit', () => {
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

    expect(computePinchProximity(1.1)).toBe(0);
    expect(computePinchProximity(0.2)).toBe(1);
    expect(computePinchProximity(Number.NaN)).toBe(0);

    const raw = makeOpenHand(0.5, 0.5);
    raw[0] = { x: -0.2, y: 1.3, z: 0.99 };
    raw[8] = { x: 0.8, y: 0.2, z: -0.45 };
    const norm = normalizeHandSkeleton(raw, { mirrorX: false });
    expect(norm).not.toBeNull();
    expect(norm!.length).toBe(21);
    expect(norm![0]).toEqual({ x: 0, y: 1 });
    expect('z' in norm![0]).toBe(false);
    expect(HAND_SKELETON_CONNECTIONS.length).toBe(21);
    expect(HAND_FINGERTIP_INDICES).toEqual([4, 8, 12, 16, 20]);

    const classifier = new PinchInteractionClassifier();

    // Micro-spike < 25ms debounce must NOT click
    classifier.update({
      nowMs: 500,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 400,
      cursorY: 300,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    const tooShort = classifier.update({
      nowMs: 515,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 402,
      cursorY: 301,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(tooShort.clickTriggered).toBe(false);

    // Valid Pinch-Tap (>= 25ms, < 420ms, < 24px) triggers click
    classifier.update({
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
    const tapUp = classifier.update({
      nowMs: 1120,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 408,
      cursorY: 305,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(tapUp.clickTriggered).toBe(true);
    expect(tapUp.clickTargetKey).toBe('node:MEMORY');

    // Edge-blocked Pinch-Tap must NOT trigger click
    classifier.update({
      nowMs: 1600,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 400,
      cursorY: 30,
      hoveredTargetKey: 'btn:btn-focus-mode',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false,
      edgeBlocked: true
    });
    const edgeBlockedUp = classifier.update({
      nowMs: 1700,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 402,
      cursorY: 30,
      hoveredTargetKey: 'btn:btn-focus-mode',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false,
      edgeBlocked: true
    });
    expect(edgeBlockedUp.clickTriggered).toBe(false);

    // Pinch-Drag (>= 24px) enables allowPrecisionDrag ONLY and NEVER steals allowOrbitFeed
    classifier.update({
      nowMs: 2200,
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
      nowMs: 2260,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 536,
      cursorY: 416,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });
    expect(dragStep.phase).toBe('PINCH_DRAG');
    expect(dragStep.allowPrecisionDrag).toBe(true);
    expect(dragStep.allowOrbitFeed).toBe(false);

    // [HANDS] toggle button guard
    expect(
      canTriggerHandToggleClick({
        nowMs: 2500,
        handEnabledAtMs: 1000,
        hoverEnteredMs: 2000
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
