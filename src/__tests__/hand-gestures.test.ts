import { describe, expect, it } from 'vitest';
import {
  applyLogZoomDistance,
  canTriggerHandToggleClick,
  clampGlobePitch,
  clampHandFpsCap,
  clampStagePanToFrustum,
  computeCompactCaptureDimensions,
  computeFrameCadenceMs,
  computeHandMetrics,
  computeOrbitalTimeDilation,
  computePinchProximity,
  computeRigidPalmAnchor,
  computeSymmetricLogZoomDelta,
  computeTwoPalmAngleDelta,
  createHandLandmarkerWithFallback,
  cycleHologramPreset,
  cycleOrbitalNode,
  FrameCadenceGate,
  HAND_ANATOMY_LIMITS,
  HAND_CAPTURE_MAX_EDGE,
  HAND_CAPTURE_RESOLUTION,
  HAND_CURSOR_ACTIVE_BOUNDS,
  HAND_DEFAULT_FPS_CAP,
  HAND_DEFAULT_NUM_HANDS,
  HAND_FINGERTIP_INDICES,
  HAND_FIST_ORBIT_GAIN,
  HAND_GESTURE_THRESHOLDS,
  HAND_GLOBE_BOUNDS,
  HAND_LANDMARKER_CONFIDENCE,
  HAND_MAX_FPS_CAP,
  HAND_MIN_FPS_CAP,
  HAND_NATIVE_PASSTHROUGH_MAX_HEIGHT,
  HAND_NATIVE_PASSTHROUGH_MAX_WIDTH,
  HAND_ONE_EURO_PIXEL_DEFAULTS,
  HAND_ORBIT_ERGONOMICS,
  HAND_PINCH_INTERACTION_THRESHOLDS,
  HAND_SKELETON_CONNECTIONS,
  HandCursorStabilizer,
  type HandFrameMetadata,
  HandGestureEngine,
  type HandGestureFrameWithTelemetry,
  type HandLandmarkPoint,
  HandMotionSmoother,
  HandPerfTracker,
  isValidSecondHandCandidate,
  mapHandCursorPoint,
  normalizeHandSkeleton,
  OneEuroFilter,
  OneEuroFilter2D,
  PinchInteractionClassifier,
  resolveFistAction,
  resolveHandGlobeFeedFrame,
  resolveHandTrackingStatus,
  selectOrbitalMagneticTarget,
  SensorDisplayFollower2D,
  shouldTriggerFistTtsInterrupt,
  shouldTriggerHandShortcut,
  validateHandAnatomy,
  wrapAngleDeltaPi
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
  scale = 0.2,
  fingertipShift?: { dx: number; dy: number }
): HandLandmarkPoint[] {
  const lm = makeOpenHand(cx, cy, scale);
  const metrics = computeHandMetrics(lm, { mirrorX: false })!;
  const anchorX = cx - 0.35 * scale + (fingertipShift?.dx ?? 0);
  const anchorY = cy - 0.72 * scale + (fingertipShift?.dy ?? 0);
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
  stepMs = 42,
  metadata?: HandFrameMetadata
): HandGestureFrameWithTelemetry {
  let out = engine.processFrame(hands, startMs, metadata);
  for (let i = 1; i < HAND_ANATOMY_LIMITS.entryConfirmFrames; i++) {
    out = engine.processFrame(hands, startMs + i * stepMs, metadata);
  }
  return out;
}

/** Confirms hand entry + 25ms Fist entry debounce cleanly. */
function confirmFistFrames(
  engine: HandGestureEngine,
  hand: readonly HandLandmarkPoint[],
  startMs = 0,
  stepMs = 42
): { frame: HandGestureFrameWithTelemetry; nextMs: number } {
  confirmHandFrames(engine, [hand], startMs, stepMs);
  const debounceMs = startMs + HAND_ANATOMY_LIMITS.entryConfirmFrames * stepMs;
  const frame = engine.processFrame([hand], debounceMs);
  return { frame, nextMs: debounceMs + stepMs };
}

describe('Pillar 1: Rigid Palm Anchor + Pre-Pinch Cursor Freeze + Zero-Drift Pinch-Tap / Pinch-Drag', () => {
  it('computes Rigid Palm Anchor strictly from #0/#5/#9/#17 with horizontal mirroring and Sub-Box remapping', () => {
    const hand = makeOpenHand(0.35, 0.45, 0.2);
    const expectedRawX =
      0.25 * hand[0].x + 0.3 * hand[5].x + 0.3 * hand[9].x + 0.15 * hand[17].x;
    const expectedRawY =
      0.25 * hand[0].y + 0.3 * hand[5].y + 0.3 * hand[9].y + 0.15 * hand[17].y;

    const unmirrored = computeRigidPalmAnchor(hand, { mirrorX: false });
    expect(unmirrored.x).toBeCloseTo(expectedRawX, 8);
    expect(unmirrored.y).toBeCloseTo(expectedRawY, 8);

    const mirrored = computeRigidPalmAnchor(hand, { mirrorX: true });
    expect(mirrored.x).toBeCloseTo(1 - expectedRawX, 8);
    expect(mirrored.y).toBeCloseTo(expectedRawY, 8);

    // Wildly moving fingertips (#4/#8) while keeping #0/#5/#9/#17 stationary MUST NOT shift the anchor
    const pinchedWildTips = makePinchHand(0.35, 0.45, 0.18, 0.2, { dx: 0.18, dy: 0.22 });
    const anchorAfterPinch = computeRigidPalmAnchor(pinchedWildTips, { mirrorX: true });
    expect(anchorAfterPinch.x).toBeCloseTo(mirrored.x, 10);
    expect(anchorAfterPinch.y).toBeCloseTo(mirrored.y, 10);

    // Engine emits unfiltered mirrored Sub-Box Rigid Palm Anchor (zero double-smoothing inside worker)
    const engine = new HandGestureEngine({ mirrorX: true });
    const confirmed = confirmHandFrames(engine, [hand], 0, 42);
    const expectedSubBox = mapHandCursorPoint(expectedRawX, expectedRawY, { mirrorX: true });
    expect(confirmed.telemetry.primaryCursor!.x).toBeCloseTo(expectedSubBox.x, 8);
    expect(confirmed.telemetry.primaryCursor!.y).toBeCloseTo(expectedSubBox.y, 8);

    // Pinching with shifted #4/#8 still yields exact 0.0 difference on primaryCursor
    const afterPinch = engine.processFrame([pinchedWildTips], 84);
    expect(afterPinch.telemetry.primaryCursor!.x).toBeCloseTo(expectedSubBox.x, 10);
    expect(afterPinch.telemetry.primaryCursor!.y).toBeCloseTo(expectedSubBox.y, 10);
  });

  it('produces 0.0 px cursor drift on hovered targets across pinch closure 0.60 -> 0.39 -> 0.25 -> 0.52 and emits a crisp Pinch-Tap', () => {
    const engine = new HandGestureEngine({ mirrorX: true });
    const stabilizer = new HandCursorStabilizer();
    const classifier = new PinchInteractionClassifier();
    const viewportW = 1920;
    const viewportH = 1080;

    // 1. Open hover over target (pinchRatio = 0.60)
    const hOpen = makePinchHand(0.45, 0.48, 0.6, 0.2);
    const fOpen = confirmHandFrames(engine, [hOpen], 0, 42);
    expect(fOpen.activeGesture).toBe('NONE');
    const sOpen = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 42,
      viewportW,
      viewportH,
      primaryCursorNorm: fOpen.telemetry.primaryCursor,
      sensorSampleSeq: 1,
      sensorTimestampMs: 42,
      overClickableTarget: true,
      rawPinchRatio: fOpen.telemetry.rawPinchRatio,
      activeGesture: fOpen.activeGesture,
      handsDetected: fOpen.telemetry.handsDetected,
      mouseActive: false
    });
    expect(sOpen.freezeState).toBe('FREE');
    const targetX = sOpen.renderX;
    const targetY = sOpen.renderY;

    // 2. Enter Target-Only Pre-Pinch Zone (0.39 < 0.46) with fingertip dip -> cursor freezes with 0.0 px drift
    const hPre = makePinchHand(0.45, 0.48, 0.43, 0.2, { dx: 0.09, dy: 0.11 });
    const fPre = engine.processFrame([hPre], 100);
    expect(fPre.activeGesture).toBe('NONE');
    expect(fPre.telemetry.prePinchActive).toBe(true);
    const sPre = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 100,
      viewportW,
      viewportH,
      primaryCursorNorm: fPre.telemetry.primaryCursor,
      sensorSampleSeq: 2,
      sensorTimestampMs: 100,
      overClickableTarget: true,
      rawPinchRatio: fPre.telemetry.rawPinchRatio,
      activeGesture: fPre.activeGesture,
      handsDetected: fPre.telemetry.handsDetected,
      mouseActive: false
    });
    expect(sPre.freezeState).toBe('PRE_PINCH_FROZEN');
    expect(sPre.frozen).toBe(true);
    expect(sPre.prePinchRingActive).toBe(true);
    expect(Math.hypot(sPre.renderX - targetX, sPre.renderY - targetY)).toBe(0);

    // 3. Active Pinch (0.25 < 0.40) with further fingertip displacement -> still 0.0 px drift
    const hPinch1 = makePinchHand(0.45, 0.48, 0.25, 0.2, { dx: 0.14, dy: 0.16 });
    const fPinch1 = engine.processFrame([hPinch1], 142);
    expect(fPinch1.activeGesture).toBe('PINCH');
    const sPinch1 = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 142,
      viewportW,
      viewportH,
      primaryCursorNorm: fPinch1.telemetry.primaryCursor,
      sensorSampleSeq: 3,
      sensorTimestampMs: 142,
      overClickableTarget: true,
      rawPinchRatio: fPinch1.telemetry.rawPinchRatio,
      activeGesture: fPinch1.activeGesture,
      handsDetected: fPinch1.telemetry.handsDetected,
      mouseActive: false
    });
    expect(sPinch1.freezeState).toBe('PINCH_LOCKED');
    expect(sPinch1.frozen).toBe(true);
    expect(Math.hypot(sPinch1.renderX - targetX, sPinch1.renderY - targetY)).toBe(0);

    const pDown = classifier.update({
      nowMs: 142,
      activeGesture: fPinch1.activeGesture,
      handsDetected: fPinch1.telemetry.handsDetected,
      cursorX: sPinch1.renderX,
      cursorY: sPinch1.renderY,
      palmX: sPinch1.livePalmX,
      palmY: sPinch1.livePalmY,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(pDown.phase).toBe('PINCH_PENDING');

    // Hold pinch >= 25ms debounce with tiny sub-deadzone palm tremor (~4px < 36px) -> STILL 0.0 px cursor drift
    const hPinch2 = makePinchHand(0.451, 0.481, 0.25, 0.2, { dx: 0.16, dy: 0.18 });
    const fPinch2 = engine.processFrame([hPinch2], 184);
    const sPinch2 = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 184,
      viewportW,
      viewportH,
      primaryCursorNorm: fPinch2.telemetry.primaryCursor,
      sensorSampleSeq: 4,
      sensorTimestampMs: 184,
      overClickableTarget: true,
      rawPinchRatio: fPinch2.telemetry.rawPinchRatio,
      activeGesture: fPinch2.activeGesture,
      handsDetected: fPinch2.telemetry.handsDetected,
      mouseActive: false
    });
    expect(sPinch2.freezeState).toBe('PINCH_LOCKED');
    expect(Math.hypot(sPinch2.renderX - targetX, sPinch2.renderY - targetY)).toBe(0);

    classifier.update({
      nowMs: 184,
      activeGesture: fPinch2.activeGesture,
      handsDetected: fPinch2.telemetry.handsDetected,
      cursorX: sPinch2.renderX,
      cursorY: sPinch2.renderY,
      palmX: sPinch2.livePalmX,
      palmY: sPinch2.livePalmY,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });

    // 4. Release Pinch (0.52 > 0.50) -> 0.0 px cursor drift & clean Pinch-Tap click emitted
    const hRelease = makePinchHand(0.45, 0.48, 0.52, 0.2);
    const fRelease = engine.processFrame([hRelease], 226);
    expect(fRelease.activeGesture).toBe('NONE');
    const sRelease = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 226,
      viewportW,
      viewportH,
      primaryCursorNorm: fRelease.telemetry.primaryCursor,
      sensorSampleSeq: 5,
      sensorTimestampMs: 226,
      overClickableTarget: true,
      rawPinchRatio: fRelease.telemetry.rawPinchRatio,
      activeGesture: fRelease.activeGesture,
      handsDetected: fRelease.telemetry.handsDetected,
      mouseActive: false
    });
    expect(sRelease.freezeState).toBe('FREE');
    expect(Math.hypot(sRelease.renderX - targetX, sRelease.renderY - targetY)).toBe(0);

    const pUp = classifier.update({
      nowMs: 226,
      activeGesture: fRelease.activeGesture,
      handsDetected: fRelease.telemetry.handsDetected,
      cursorX: sRelease.renderX,
      cursorY: sRelease.renderY,
      palmX: sRelease.livePalmX,
      palmY: sRelease.livePalmY,
      hoveredTargetKey: 'node:MEMORY',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(pUp.clickTriggered).toBe(true);
    expect(pUp.clickTargetKey).toBe('node:MEMORY');

    // 5. Open fingers back above >= 0.54 -> remains calm FREE
    const hOpenAgain = makePinchHand(0.45, 0.48, 0.6, 0.2);
    const fOpenAgain = engine.processFrame([hOpenAgain], 268);
    const sOpenAgain = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 268,
      viewportW,
      viewportH,
      primaryCursorNorm: fOpenAgain.telemetry.primaryCursor,
      sensorSampleSeq: 6,
      sensorTimestampMs: 268,
      overClickableTarget: true,
      rawPinchRatio: fOpenAgain.telemetry.rawPinchRatio,
      activeGesture: fOpenAgain.activeGesture,
      handsDetected: fOpenAgain.telemetry.handsDetected,
      mouseActive: false
    });
    expect(sOpenAgain.freezeState).toBe('FREE');
    expect(sOpenAgain.frozen).toBe(false);
  });

  it('restricts Pre-Pinch Freeze strictly to hovered clickable targets (< 0.46 + safety timeout) and unlocks Pinch-Drag > 36px', () => {
    expect(HAND_GESTURE_THRESHOLDS.prePinchEnterRatio).toBe(0.46);
    expect(HAND_GESTURE_THRESHOLDS.pinchEnterRatio).toBe(0.4);
    expect(HAND_GESTURE_THRESHOLDS.pinchExitRatio).toBe(0.5);
    expect(HAND_PINCH_INTERACTION_THRESHOLDS.dragDistancePx).toBe(36);
    expect(HAND_PINCH_INTERACTION_THRESHOLDS.tapMaxDurationMs).toBe(550);
    const engine = new HandGestureEngine({ mirrorX: true });
    const stabilizer = new HandCursorStabilizer();
    const classifier = new PinchInteractionClassifier();
    const viewportW = 1920;
    const viewportH = 1080;

    // 1. In open space (overClickableTarget: false), rawPinchRatio = 0.43 (< 0.46) MUST NOT freeze
    const fOpen0 = confirmHandFrames(engine, [makePinchHand(0.5, 0.5, 0.62)], 0, 42);
    const sOpen0 = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 42,
      viewportW,
      viewportH,
      primaryCursorNorm: fOpen0.telemetry.primaryCursor,
      sensorSampleSeq: 1,
      sensorTimestampMs: 42,
      overClickableTarget: false,
      rawPinchRatio: fOpen0.telemetry.rawPinchRatio,
      activeGesture: fOpen0.activeGesture,
      handsDetected: 1,
      mouseActive: false
    });
    const fOpenSpaceSemiPinch = engine.processFrame([makePinchHand(0.46, 0.5, 0.43)], 84);
    const sOpenSpace = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 84,
      viewportW,
      viewportH,
      primaryCursorNorm: fOpenSpaceSemiPinch.telemetry.primaryCursor,
      sensorSampleSeq: 2,
      sensorTimestampMs: 84,
      overClickableTarget: false,
      rawPinchRatio: fOpenSpaceSemiPinch.telemetry.rawPinchRatio,
      activeGesture: fOpenSpaceSemiPinch.activeGesture,
      handsDetected: 1,
      mouseActive: false
    });
    expect(sOpenSpace.freezeState).toBe('FREE');
    expect(sOpenSpace.frozen).toBe(false);
    expect(Math.abs(sOpenSpace.renderX - sOpen0.renderX)).toBeGreaterThan(2);

    // 2. Over clickable target: < 0.46 freezes, then auto-releases on safety timeout without getting stuck
    const fTargetPre = engine.processFrame([makePinchHand(0.46, 0.5, 0.43)], 126);
    const sTargetPre = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 126,
      viewportW,
      viewportH,
      primaryCursorNorm: fTargetPre.telemetry.primaryCursor,
      sensorSampleSeq: 3,
      sensorTimestampMs: 126,
      overClickableTarget: true,
      rawPinchRatio: fTargetPre.telemetry.rawPinchRatio,
      activeGesture: fTargetPre.activeGesture,
      handsDetected: 1,
      mouseActive: false
    });
    expect(sTargetPre.freezeState).toBe('PRE_PINCH_FROZEN');

    // Exceed prePinchMaxDurationMs (420ms) while still at 0.43 -> safety release to FREE
    const sTimeout = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 126 + HAND_GESTURE_THRESHOLDS.prePinchMaxDurationMs + 10,
      viewportW,
      viewportH,
      primaryCursorNorm: fTargetPre.telemetry.primaryCursor,
      sensorSampleSeq: 3,
      sensorTimestampMs: 126,
      overClickableTarget: true,
      rawPinchRatio: fTargetPre.telemetry.rawPinchRatio,
      activeGesture: fTargetPre.activeGesture,
      handsDetected: 1,
      mouseActive: false
    });
    expect(sTimeout.freezeState).toBe('FREE');

    // Next frame still at 0.43 stays FREE (awaitingOpenRelease prevents instant re-stick)
    const sNoRestick = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 126 + HAND_GESTURE_THRESHOLDS.prePinchMaxDurationMs + 26,
      viewportW,
      viewportH,
      primaryCursorNorm: fTargetPre.telemetry.primaryCursor,
      sensorSampleSeq: 3,
      sensorTimestampMs: 126,
      overClickableTarget: true,
      rawPinchRatio: fTargetPre.telemetry.rawPinchRatio,
      activeGesture: fTargetPre.activeGesture,
      handsDetected: 1,
      mouseActive: false
    });
    expect(sNoRestick.freezeState).toBe('FREE');

    // 3. Active Pinch + deliberate >36px Rigid Palm Anchor travel -> unlocks freeze into Pinch-Drag
    const tPinchStart = 1000;
    const fDown = engine.processFrame([makePinchHand(0.5, 0.5, 0.24)], tPinchStart);
    const sDown = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: tPinchStart,
      viewportW,
      viewportH,
      primaryCursorNorm: fDown.telemetry.primaryCursor,
      sensorSampleSeq: 10,
      sensorTimestampMs: tPinchStart,
      overClickableTarget: false,
      rawPinchRatio: fDown.telemetry.rawPinchRatio,
      activeGesture: fDown.activeGesture,
      handsDetected: 1,
      mouseActive: false
    });
    expect(sDown.freezeState).toBe('PINCH_LOCKED');
    classifier.update({
      nowMs: tPinchStart,
      activeGesture: fDown.activeGesture,
      handsDetected: 1,
      cursorX: sDown.renderX,
      cursorY: sDown.renderY,
      palmX: sDown.livePalmX,
      palmY: sDown.livePalmY,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });

    // Move Rigid Palm Anchor > 36px and advance 4 RAF frames so 60 FPS palm follower crosses > 36px cleanly
    const fDrag1 = engine.processFrame([makePinchHand(0.45, 0.56, 0.24)], tPinchStart + 42);
    let sDrag1 = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: tPinchStart + 42,
      viewportW,
      viewportH,
      primaryCursorNorm: fDrag1.telemetry.primaryCursor,
      sensorSampleSeq: 11,
      sensorTimestampMs: tPinchStart + 42,
      overClickableTarget: false,
      rawPinchRatio: fDrag1.telemetry.rawPinchRatio,
      activeGesture: fDrag1.activeGesture,
      handsDetected: 1,
      mouseActive: false
    });
    for (let k = 1; k <= 4; k++) {
      sDrag1 = stabilizer.update({
        dtSec: 1 / 60,
        nowMs: tPinchStart + 42 + k * 16.7,
        viewportW,
        viewportH,
        primaryCursorNorm: fDrag1.telemetry.primaryCursor,
        sensorSampleSeq: 11,
        sensorTimestampMs: tPinchStart + 42,
        overClickableTarget: false,
        rawPinchRatio: fDrag1.telemetry.rawPinchRatio,
        activeGesture: fDrag1.activeGesture,
        handsDetected: 1,
        mouseActive: false
      });
    }
    expect(sDrag1.freezeState).toBe('PINCH_DRAG_UNLOCKED');
    expect(sDrag1.frozen).toBe(false);
    expect(sDrag1.pinchDragUnlocked).toBe(true);
    expect(sDrag1.palmTravelFromPinchStartPx).toBeGreaterThan(
      HAND_PINCH_INTERACTION_THRESHOLDS.dragDistancePx
    );

    const pDrag1 = classifier.update({
      nowMs: tPinchStart + 109,
      activeGesture: fDrag1.activeGesture,
      handsDetected: 1,
      cursorX: sDrag1.renderX,
      cursorY: sDrag1.renderY,
      palmX: sDrag1.livePalmX,
      palmY: sDrag1.livePalmY,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });
    expect(pDrag1.phase).toBe('PINCH_DRAG');
    expect(pDrag1.allowPrecisionDrag).toBe(true);
    expect(pDrag1.allowOrbitFeed).toBe(false);
    expect(pDrag1.dragDeltaX).toBe(0);
    expect(pDrag1.dragDeltaY).toBe(0);

    // Subsequent drag move emits smooth relative delta
    const fDrag2 = engine.processFrame([makePinchHand(0.435, 0.61, 0.24)], tPinchStart + 150);
    let sDrag2 = sDrag1;
    for (let k = 0; k < 3; k++) {
      sDrag2 = stabilizer.update({
        dtSec: 1 / 60,
        nowMs: tPinchStart + 150 + k * 16.7,
        viewportW,
        viewportH,
        primaryCursorNorm: fDrag2.telemetry.primaryCursor,
        sensorSampleSeq: 12,
        sensorTimestampMs: tPinchStart + 150,
        overClickableTarget: false,
        rawPinchRatio: fDrag2.telemetry.rawPinchRatio,
        activeGesture: fDrag2.activeGesture,
        handsDetected: 1,
        mouseActive: false
      });
    }
    const pDrag2 = classifier.update({
      nowMs: tPinchStart + 184,
      activeGesture: fDrag2.activeGesture,
      handsDetected: 1,
      cursorX: sDrag2.renderX,
      cursorY: sDrag2.renderY,
      palmX: sDrag2.livePalmX,
      palmY: sDrag2.livePalmY,
      hoveredTargetKey: null,
      canStartDrag: true,
      mouseActive: false,
      viewLocked: false
    });
    expect(pDrag2.phase).toBe('PINCH_DRAG');
    expect(pDrag2.dragDeltaY).toBeGreaterThan(10);
  });
});

describe('Pillar 2: Sensor/Display Decoupling, 1-Hand CPU Default, 140ms Dropout Grace & Perf Telemetry', () => {
  it('runs OneEuroFilter2D strictly once per fresh worker packet and glides evenly across 5 intermediate 60 FPS RAF frames', () => {
    expect(HAND_ONE_EURO_PIXEL_DEFAULTS.minCutoff).toBeGreaterThanOrEqual(1.4);
    expect(HAND_ONE_EURO_PIXEL_DEFAULTS.minCutoff).toBeLessThanOrEqual(2.0);
    expect(HAND_ONE_EURO_PIXEL_DEFAULTS.beta).toBeGreaterThanOrEqual(0.002);
    expect(HAND_ONE_EURO_PIXEL_DEFAULTS.beta).toBeLessThanOrEqual(0.006);
    expect(HAND_ONE_EURO_PIXEL_DEFAULTS.dCutoff).toBe(1.0);

    const filter = new OneEuroFilter(HAND_ONE_EURO_PIXEL_DEFAULTS);
    const dt24 = 1 / 24;
    // Stationary micro-jitter (+/- 3px around 960px) stays calm
    const jitterSamples = [960, 963, 957, 963, 957, 962, 958, 962];
    const jitterOut = jitterSamples.map((v) => filter.filter(v, dt24));
    const maxJitterDev = Math.max(...jitterOut.slice(1).map((v) => Math.abs(v - 960)));
    expect(maxJitterDev).toBeLessThan(1.5);

    // Fast horizontal sweep tracks responsively with properly scaled beta
    const filter2D = new OneEuroFilter2D(HAND_ONE_EURO_PIXEL_DEFAULTS);
    filter2D.filter(240, 540, dt24);
    const sweep1 = filter2D.filter(600, 540, dt24);
    const sweep2 = filter2D.filter(960, 540, dt24);
    const sweep3 = filter2D.filter(1320, 540, dt24);
    expect(sweep1.x).toBeGreaterThan(450);
    expect(sweep2.x).toBeGreaterThan(840);
    expect(sweep3.x).toBeGreaterThan(1230);

    // SensorDisplayFollower2D / HandCursorStabilizer: 12 Hz worker packets (83.3ms apart = 5 RAF frames at 60 FPS)
    const stabilizer = new HandCursorStabilizer();
    const viewportW = 1920;
    const viewportH = 1080;

    // Packet 1 at x = 0.20 (384px)
    const p1 = stabilizer.update({
      dtSec: 1 / 60,
      nowMs: 0,
      viewportW,
      viewportH,
      primaryCursorNorm: { x: 0.2, y: 0.5 },
      sensorSampleSeq: 1,
      sensorTimestampMs: 0,
      rawPinchRatio: 0.9,
      activeGesture: 'NONE',
      handsDetected: 1,
      mouseActive: false
    });
    expect(stabilizer.getFilterInvocationCount()).toBe(1);

    // Packet 2 at t = 83.3ms, x = 0.30 (576px, +192px) followed by 4 stale intermediate RAF frames (5 total)
    const steps: number[] = [];
    let prevX = p1.renderX;
    for (let f = 0; f < 5; f++) {
      const out = stabilizer.update({
        dtSec: 1 / 60,
        nowMs: 83.3 + f * 16.67,
        viewportW,
        viewportH,
        primaryCursorNorm: { x: 0.3, y: 0.5 },
        sensorSampleSeq: 2,
        sensorTimestampMs: 83.3,
        rawPinchRatio: 0.9,
        activeGesture: 'NONE',
        handsDetected: 1,
        mouseActive: false
      });
      steps.push(out.renderX - prevX);
      prevX = out.renderX;
    }

    // OneEuroFilter2D MUST have run strictly ONCE for packet 2 (total = 2, NOT 6!)
    expect(stabilizer.getFilterInvocationCount()).toBe(2);
    // Every single one of the 5 RAF frames MUST move forward smoothly (zero lurch-then-dead-stop!)
    for (const dx of steps) {
      expect(dx).toBeGreaterThan(5);
    }
    const maxStep = Math.max(...steps);
    const minStep = Math.min(...steps);
    expect(maxStep / minStep).toBeLessThan(3.5);

    // Soft orbital magnetism blends smoothly inside the 60 FPS display follower (no 1-frame snap)
    const follower = new SensorDisplayFollower2D();
    follower.step({ dtSec: 1 / 60, viewportW, viewportH, normX: 0.5, normY: 0.5, sampleSeq: 1, sensorTimestampMs: 0 });
    const magFrame1 = follower.step({
      dtSec: 1 / 60,
      viewportW,
      viewportH,
      normX: 0.5,
      normY: 0.5,
      sampleSeq: 1,
      sensorTimestampMs: 0,
      magnetize: (x, y) => ({ x: x + 20, y })
    });
    // Should glide only a fraction of the 20px magnet offset on frame 1 (zero unsmoothed snap)
    expect(magFrame1.displayX - 960).toBeGreaterThan(1);
    expect(magFrame1.displayX - 960).toBeLessThan(12);
  });

  it('defaults to numHands: 1 + CPU WASM delegate, preserves GPU->CPU fallback, and tracks non-biometric perf telemetry', async () => {
    expect(HAND_DEFAULT_NUM_HANDS).toBe(1);
    expect(HAND_NATIVE_PASSTHROUGH_MAX_WIDTH).toBe(320);
    expect(HAND_NATIVE_PASSTHROUGH_MAX_HEIGHT).toBe(240);
    expect(HAND_CAPTURE_MAX_EDGE).toBe(256);
    expect(HAND_CAPTURE_RESOLUTION).toBe('256x192');
    expect(HAND_MIN_FPS_CAP).toBe(18);
    expect(HAND_MAX_FPS_CAP).toBe(30);
    expect(HAND_DEFAULT_FPS_CAP).toBe(24);

    expect(clampHandFpsCap(10)).toBe(18);
    expect(clampHandFpsCap(24)).toBe(24);
    expect(clampHandFpsCap(60)).toBe(30);
    expect(computeFrameCadenceMs(24)).toBeCloseTo(1000 / 24, 2);

    expect(computeCompactCaptureDimensions(640, 480)).toEqual({ width: 256, height: 192 });
    expect(computeCompactCaptureDimensions(1280, 720)).toEqual({ width: 256, height: 144 });
    expect(computeCompactCaptureDimensions(320, 240)).toEqual({ width: 256, height: 192 });
    expect(computeCompactCaptureDimensions(200, 150)).toEqual({ width: 200, height: 150 });

    const gate = new FrameCadenceGate(24);
    expect(gate.shouldDispatch(1000)).toBe(true);
    gate.markDispatched(1000);
    expect(gate.shouldDispatch(1060)).toBe(false);
    gate.markCompleted();
    expect(gate.shouldDispatch(1030)).toBe(false);
    expect(gate.shouldDispatch(1045)).toBe(true);

    // Default initialization uses CPU WASM SIMD directly (zero WebGL2 contention)
    const defaultAttempts: string[] = [];
    const cpuDefault = await createHandLandmarkerWithFallback(async (delegate) => {
      defaultAttempts.push(delegate);
      return { id: `landmarker-${delegate}` };
    });
    expect(defaultAttempts).toEqual(['CPU']);
    expect(cpuDefault.delegate).toBe('CPU');
    expect(cpuDefault.fellBackToCpu).toBe(false);

    // Explicit opt-in preferGpu: true tries GPU first and falls back to CPU silently on error
    const fallbackAttempts: string[] = [];
    const cpuFallback = await createHandLandmarkerWithFallback(
      async (delegate) => {
        fallbackAttempts.push(delegate);
        if (delegate === 'GPU') {
          throw new Error('WebGL GPU delegate unsupported in worker');
        }
        return { id: `landmarker-${delegate}` };
      },
      { preferGpu: true }
    );
    expect(fallbackAttempts).toEqual(['GPU', 'CPU']);
    expect(cpuFallback.delegate).toBe('CPU');
    expect(cpuFallback.fellBackToCpu).toBe(true);
    expect(cpuFallback.landmarker.id).toBe('landmarker-CPU');

    // Non-biometric HandPerfTracker: numHands 1 default -> 2-hand toggle, P50/P95, workerHz, rafDtP95, rejectCount
    const perf = new HandPerfTracker(20);
    expect(perf.getNumHands()).toBe(1);
    perf.setDelegate('CPU');
    for (let i = 0; i < 10; i++) {
      perf.recordWorkerResult(18 + i, 1000 + i * 50, i % 3 === 0 ? 1 : 0);
      perf.recordRafDtMs(16.6 + (i === 9 ? 2.4 : 0));
    }
    const summary1H = perf.getSummary(1500);
    expect(summary1H.activeDelegate).toBe('CPU');
    expect(summary1H.numHands).toBe(1);
    expect(summary1H.inferenceMsP50).toBeGreaterThanOrEqual(22);
    expect(summary1H.inferenceMsP95).toBeGreaterThanOrEqual(26);
    expect(summary1H.workerHz).toBeCloseTo(20, 1);
    expect(summary1H.rafDtP95).toBeCloseTo(19, 1);
    expect(summary1H.rejectCount).toBe(4);

    perf.setNumHands(2);
    expect(perf.getSummary(1500).numHands).toBe(2);
  });

  it('preserves entry anatomy checks, relaxes locked foreshortened/world/handedness checks, and holds 220ms dropout grace', () => {
    expect(HAND_LANDMARKER_CONFIDENCE).toEqual({
      minHandDetectionConfidence: 0.62,
      minHandPresenceConfidence: 0.58,
      minTrackingConfidence: 0.55
    });
    expect(HAND_ANATOMY_LIMITS.entryConfirmFrames).toBeGreaterThanOrEqual(2);
    expect(HAND_ANATOMY_LIMITS.entryConfirmFrames).toBeLessThanOrEqual(3);
    expect(HAND_GESTURE_THRESHOLDS.trackingDropoutGraceMs).toBe(220);
    expect(HAND_GESTURE_THRESHOLDS.fistOcclusionGraceMs).toBeLessThanOrEqual(50);

    const valid = makeOpenHand(0.5, 0.5, 0.2);
    expect(validateHandAnatomy(valid, { worldLandmarks: makeWorldHand(0.085) }).valid).toBe(true);

    // Entry checks reject non-finite, tiny background palm, degenerate face/collar triangle, and noisy world bounds
    const badNan = makeOpenHand(0.5, 0.5, 0.2);
    badNan[8] = { x: Number.NaN, y: 0.2, z: 0 };
    expect(validateHandAnatomy(badNan).valid).toBe(false);

    const tiny = makeOpenHand(0.5, 0.5, 0.03);
    expect(validateHandAnatomy(tiny).reason).toBe('PALM_TOO_SMALL');
    expect(computeHandMetrics(tiny)).toBeNull();

    const degenerate = makeOpenHand(0.5, 0.5, 0.2);
    degenerate[0] = { x: 0.5, y: 0.6, z: 0 };
    degenerate[5] = { x: 0.5, y: 0.5, z: 0 };
    degenerate[17] = { x: 0.5, y: 0.4, z: 0 };
    expect(validateHandAnatomy(degenerate).reason).toBe('DEGENERATE_PALM_TRIANGLE');

    expect(
      validateHandAnatomy(valid, { worldLandmarks: makeWorldHand(0.025) }).reason
    ).toBe('WORLD_PALM_WIDTH_OUT_OF_BOUNDS');
    expect(
      validateHandAnatomy(valid, { worldLandmarks: makeWorldHand(0.21) }).reason
    ).toBe('WORLD_PALM_WIDTH_OUT_OF_BOUNDS');

    // Once locked, foreshortened palm triangle & noisy worldPalmWidthM stay accepted so cursor never blinks out
    expect(validateHandAnatomy(degenerate, { locked: true }).valid).toBe(true);
    expect(
      validateHandAnatomy(valid, { worldLandmarks: makeWorldHand(0.025), locked: true }).valid
    ).toBe(true);
    expect(
      validateHandAnatomy(valid, { worldLandmarks: makeWorldHand(0.21), locked: true }).valid
    ).toBe(true);

    // Adaptive handedness: >= 0.65 on entry, >= 0.25 once primary locked
    const engine = new HandGestureEngine();
    const rejectedEntry = confirmHandFrames(engine, [valid], 0, 42, {
      handedness: [{ label: 'Right', score: 0.58 }]
    });
    expect(rejectedEntry.telemetry.handsDetected).toBe(0);

    const confirmed = confirmHandFrames(engine, [valid], 200, 42, {
      handedness: [{ label: 'Right', score: 0.78 }]
    });
    expect(confirmed.telemetry.handsDetected).toBe(1);

    const lockedHold = engine.processFrame([valid], 320, {
      handedness: [{ label: 'Right', score: 0.35 }]
    });
    expect(lockedHold.telemetry.handsDetected).toBe(1);

    // Duplicate overlapping & scale-mismatched 2nd hand rejection
    const m1 = computeHandMetrics(makeOpenHand(0.5, 0.5, 0.2))!;
    const mDup = computeHandMetrics(makeOpenHand(0.52, 0.51, 0.2))!;
    const mTinySecond = computeHandMetrics(makeOpenHand(0.75, 0.5, 0.08))!;
    const mValidSecond = computeHandMetrics(makeOpenHand(0.76, 0.5, 0.21))!;
    expect(
      isValidSecondHandCandidate(
        {
          palmCenterX: m1.palmCenterX,
          palmCenterY: m1.palmCenterY,
          palmScale: m1.palmScale,
          handedness: { label: 'Right', score: 0.9 }
        },
        {
          palmCenterX: mDup.palmCenterX,
          palmCenterY: mDup.palmCenterY,
          palmScale: mDup.palmScale,
          handedness: { label: 'Right', score: 0.9 }
        }
      )
    ).toBe(false);
    expect(
      isValidSecondHandCandidate(
        { palmCenterX: m1.palmCenterX, palmCenterY: m1.palmCenterY, palmScale: m1.palmScale },
        {
          palmCenterX: mTinySecond.palmCenterX,
          palmCenterY: mTinySecond.palmCenterY,
          palmScale: mTinySecond.palmScale
        }
      )
    ).toBe(false);
    expect(
      isValidSecondHandCandidate(
        {
          palmCenterX: m1.palmCenterX,
          palmCenterY: m1.palmCenterY,
          palmScale: m1.palmScale,
          handedness: { label: 'Right', score: 0.9 }
        },
        {
          palmCenterX: mValidSecond.palmCenterX,
          palmCenterY: mValidSecond.palmCenterY,
          palmScale: mValidSecond.palmScale,
          handedness: { label: 'Left', score: 0.9 }
        }
      )
    ).toBe(true);

    // Entry teleport resets pending count; transient misses up to 210ms hold 220ms dropout grace without wiping cursor
    const entryEngine = new HandGestureEngine();
    const e1 = entryEngine.processFrame([makeOpenHand(0.45, 0.5, 0.2)], 0);
    expect(e1.telemetry.handsDetected).toBe(0);
    expect(e1.telemetry.primaryCursor).toBeNull();

    const jumpReset = entryEngine.processFrame([makeOpenHand(0.75, 0.5, 0.2)], 42);
    expect(jumpReset.telemetry.handsDetected).toBe(0);

    const eConfirmed = entryEngine.processFrame([makeOpenHand(0.76, 0.51, 0.2)], 84);
    expect(eConfirmed.telemetry.handsDetected).toBe(1);
    expect(eConfirmed.telemetry.primaryCursor).not.toBeNull();
    const confirmedCursor = eConfirmed.telemetry.primaryCursor!;

    // Misses at 180ms and 210ms stay alive inside 220ms dropout grace (zero cursor flicker)
    const miss1 = entryEngine.processFrame([], 126);
    expect(miss1.telemetry.handsDetected).toBe(1);
    expect(miss1.telemetry.primaryCursor).toEqual(confirmedCursor);
    expect(miss1.telemetry.skeletons.length).toBe(1);

    const miss180 = entryEngine.processFrame([], 264);
    expect(miss180.telemetry.handsDetected).toBe(1);
    expect(miss180.telemetry.primaryCursor).toEqual(confirmedCursor);

    const miss210 = entryEngine.processFrame([], 294);
    expect(miss210.telemetry.handsDetected).toBe(1);
    expect(miss210.telemetry.primaryCursor).toEqual(confirmedCursor);

    // Returning within 220ms recovers immediately on frame 1 (no 2-frame re-confirm penalty!)
    const recovered = entryEngine.processFrame([makeOpenHand(0.74, 0.51, 0.2)], 310);
    expect(recovered.telemetry.handsDetected).toBe(1);
    expect(recovered.telemetry.primaryCursor).not.toBeNull();

    // Missing longer than 220ms (> trackingDropoutGraceMs) cleanly wipes cursor & confirmed state
    entryEngine.processFrame([], 350);
    const exitFrame = entryEngine.processFrame([], 600);
    expect(exitFrame.telemetry.handsDetected).toBe(0);
    expect(exitFrame.telemetry.primaryCursor).toBeNull();
    expect(exitFrame.telemetry.skeletons).toEqual([]);
  });

  it('remaps ergonomic Sub-Box (0.18..0.82 -> 0..1) cleanly with mirror option and edge clamping', () => {
    expect(HAND_CURSOR_ACTIVE_BOUNDS.minX).toBe(0.18);
    expect(HAND_CURSOR_ACTIVE_BOUNDS.maxX).toBe(0.82);
    expect(mapHandCursorPoint(0.18, 0.18)).toEqual({ x: 0, y: 0 });
    expect(mapHandCursorPoint(0.82, 0.82)).toEqual({ x: 1, y: 1 });
    expect(mapHandCursorPoint(0.5, 0.5)).toEqual({ x: 0.5, y: 0.5 });

    const mirrorRight = mapHandCursorPoint(0.25, 0.5, { mirrorX: true });
    const mirrorLeft = mapHandCursorPoint(0.75, 0.5, { mirrorX: true });
    expect(mirrorRight.x).toBeGreaterThan(0.85);
    expect(mirrorLeft.x).toBeLessThan(0.15);

    expect(mapHandCursorPoint(-0.4, 1.5)).toEqual({ x: 0, y: 1 });
    expect(mapHandCursorPoint(1.4, -0.2)).toEqual({ x: 1, y: 0 });
    expect(mapHandCursorPoint(Number.NaN, Number.POSITIVE_INFINITY)).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('Pillar 3: Relative-Delta 3D Globe Exploration (Two-Hand Explore > Fist Spin/Grab > Pinch > Hover)', () => {
  it('enforces symmetric log-Z zoom, ±π-wrapped two-palm angle delta, clamped frustum pan, and pitch anti-flip clamp', () => {
    // Symmetric log-Z zoom: log(span2 / span1)
    const spreadOut = computeSymmetricLogZoomDelta(0.2, 0.4);
    const contractBack = computeSymmetricLogZoomDelta(0.4, 0.2);
    expect(spreadOut).toBeCloseTo(Math.log(2), 8);
    expect(contractBack).toBeCloseTo(-Math.log(2), 8);
    expect(spreadOut + contractBack).toBeCloseTo(0, 10);

    // Round-trip multiplicative zoom distance returns to exact start and clamps safely
    const startZ = 5.15;
    const zoomedIn = applyLogZoomDistance(startZ, -spreadOut * HAND_GLOBE_BOUNDS.logZoomSensitivity);
    const backOut = applyLogZoomDistance(zoomedIn, -contractBack * HAND_GLOBE_BOUNDS.logZoomSensitivity);
    expect(zoomedIn).toBeLessThan(startZ);
    expect(backOut).toBeCloseTo(startZ, 6);
    expect(applyLogZoomDistance(1.8, -1.5)).toBe(HAND_GLOBE_BOUNDS.minZoomDist);
    expect(applyLogZoomDistance(10.0, 1.5)).toBe(HAND_GLOBE_BOUNDS.maxZoomDist);
    expect(HAND_GLOBE_BOUNDS.minZoomDist).toBeGreaterThan(1.5); // Safely above camera.near (0.1) + core assembly (1.43)

    // ±π-wrapped two-palm angle delta: zero 2π discontinuity jump
    expect(wrapAngleDeltaPi(-3.05 - 3.05)).toBeCloseTo(Math.PI * 2 - 6.1, 6);
    expect(wrapAngleDeltaPi(3.05 - -3.05)).toBeCloseTo(-(Math.PI * 2 - 6.1), 6);

    const p1 = { x: 0.5, y: 0.5 };
    const prevP2 = { x: 0.5 + Math.cos(3.05) * 0.2, y: 0.5 + Math.sin(3.05) * 0.2 };
    const currP2 = { x: 0.5 + Math.cos(-3.05) * 0.2, y: 0.5 + Math.sin(-3.05) * 0.2 };
    const angleStep = computeTwoPalmAngleDelta(p1, prevP2, p1, currP2);
    expect(angleStep).toBeCloseTo(Math.PI * 2 - 6.1, 6);
    expect(Math.abs(angleStep)).toBeLessThan(0.25);

    // Frustum-clamped pan keeps Core inside viewport at both close and far zoom
    const closePan = clampStagePanToFrustum({
      panX: 5.0,
      panY: -5.0,
      cameraDistance: HAND_GLOBE_BOUNDS.minZoomDist,
      fovDeg: 52,
      aspect: 16 / 9
    });
    const farPan = clampStagePanToFrustum({
      panX: 5.0,
      panY: -5.0,
      cameraDistance: HAND_GLOBE_BOUNDS.maxZoomDist,
      fovDeg: 52,
      aspect: 16 / 9
    });
    expect(closePan.panX).toBeLessThan(farPan.panX);
    expect(Math.abs(closePan.panY)).toBeLessThan(0.45);
    expect(farPan.panX).toBeLessThanOrEqual(HAND_GLOBE_BOUNDS.maxPanX);
    expect(Math.abs(farPan.panY)).toBeLessThanOrEqual(HAND_GLOBE_BOUNDS.maxPanY);

    // Pitch anti-gimbal-flip clamp strictly < π/2
    expect(clampGlobePitch(3.0)).toBe(HAND_GLOBE_BOUNDS.maxPitchRad);
    expect(clampGlobePitch(-3.0)).toBe(-HAND_GLOBE_BOUNDS.maxPitchRad);
    expect(HAND_GLOBE_BOUNDS.maxPitchRad).toBeLessThan(Math.PI / 2 - 0.3);
  });

  it('prioritizes Two-Hand Explore over Fist/Pinch and keeps Open-5 calm HOVER with zero auto-recenter', () => {
    const engine = new HandGestureEngine({ mirrorX: false });
    const smoother = new HandMotionSmoother();

    // Two fists still resolve as Priority 1 SPREAD with zero entry snapping jump
    const baseFrame = confirmHandFrames(
      engine,
      [makeFistHand(0.35, 0.5), makeFistHand(0.65, 0.5)],
      0,
      42
    );
    expect(baseFrame.activeGesture).toBe('SPREAD');
    expect(baseFrame.handCount).toBe(2);
    expect(baseFrame.spreadDelta).toBe(0);
    expect(baseFrame.twoHandPanDeltaX).toBe(0);
    expect(baseFrame.twoHandPanDeltaY).toBe(0);
    expect(baseFrame.twoHandTiltDelta).toBe(0);

    // Widen + pan + rotate palms -> positive log-Z spreadDelta, panX, and tilt angle
    const widenPanRotate = engine.processFrame(
      [makeOpenHand(0.28, 0.48), makeOpenHand(0.78, 0.56)],
      126
    );
    expect(widenPanRotate.activeGesture).toBe('SPREAD');
    expect(widenPanRotate.spreadDelta).toBeGreaterThan(0);
    expect(widenPanRotate.twoHandPanDeltaX).toBeGreaterThan(0);
    expect(widenPanRotate.twoHandTiltDelta).toBeGreaterThan(0);

    // Crossing ±π branch cut between p1 and p2 produces small smooth angle delta (zero 2π jump)
    engine.reset();
    confirmHandFrames(engine, [makeOpenHand(0.6, 0.5), makeOpenHand(0.4, 0.515)], 0, 42);
    const crossPi = engine.processFrame(
      [makeOpenHand(0.6, 0.5), makeOpenHand(0.4, 0.485)],
      126
    );
    expect(crossPi.activeGesture).toBe('SPREAD');
    expect(Math.abs(crossPi.twoHandTiltDelta ?? 0)).toBeGreaterThan(0.05);
    expect(Math.abs(crossPi.twoHandTiltDelta ?? 0)).toBeLessThan(0.35);

    // Smoother applies symmetric log-Z zoom, globe rotation, and clamped pan/roll cleanly
    smoother.applyGestureFrame(widenPanRotate, {
      viewLocked: false,
      hologramActive: false,
      mouseActive: false
    });
    const exploreTick = smoother.tick(1 / 60, { viewLocked: false, mouseActive: false });
    expect(exploreTick.cameraLogZoomStep).toBeLessThan(0); // Spreading zooms IN
    expect(exploreTick.orbitYawStep).toBeGreaterThan(0); // Two-palm angle rotates globe orientation
    expect(exploreTick.directExploreActive).toBe(true);

    // Extreme spread + pan + tilt clamp safely inside bounds
    for (let i = 0; i < 25; i++) {
      smoother.applyGestureFrame(
        {
          timestampMs: 300 + i * 42,
          handCount: 2,
          activeGesture: 'SPREAD',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta: 0.35,
          twoHandPanDeltaX: 0.14,
          twoHandPanDeltaY: 0.14,
          twoHandTiltDelta: 0.32,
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
    expect(settled.stagePanX).toBeLessThanOrEqual(HAND_GLOBE_BOUNDS.maxPanX);
    expect(settled.stagePanY).toBeLessThanOrEqual(HAND_GLOBE_BOUNDS.maxPanY);
    expect(settled.stageTiltRoll).toBeLessThanOrEqual(HAND_GLOBE_BOUNDS.maxTiltRollRad);

    // Open hand (palmar, tilted/foreshortened with noisy z, and 2-fingers-extended) stays 100% calm HOVER (zero FIST / zero dwell ring)
    engine.reset();
    let t = 0;
    const open = makeOpenHand(0.5, 0.5, 0.2);
    const tiltedOpen = makeOpenHand(0.5, 0.5, 0.2).map((pt, idx) => {
      if (idx === 0) return pt;
      const dx = pt.x - 0.5;
      const dy = (pt.y - 0.5) * 0.55; // foreshortened vertical compression
      const noisyZ = idx >= 5 ? -0.06 : 0;
      return { x: 0.5 + dx * 0.9, y: 0.5 + dy, z: noisyZ };
    });
    tiltedOpen[4] = { x: 0.48, y: 0.49, z: 0.02 }; // thumb tucked inward toward palm

    const twoExtended = makeFistHand(0.5, 0.5, 0.2);
    twoExtended[6] = { x: 0.44, y: 0.38, z: 0 };
    twoExtended[7] = { x: 0.44, y: 0.31, z: 0 };
    twoExtended[8] = { x: 0.44, y: 0.24, z: 0 };
    twoExtended[10] = { x: 0.5, y: 0.36, z: 0 };
    twoExtended[11] = { x: 0.5, y: 0.28, z: 0 };
    twoExtended[12] = { x: 0.5, y: 0.2, z: 0 };

    confirmHandFrames(engine, [open], t, 42);
    t += 84;
    for (const pose of [open, tiltedOpen, twoExtended]) {
      for (let step = 0; step < 20; step++) {
        t += 42;
        const res = engine.processFrame([pose], t);
        expect(res.activeGesture).toBe('NONE');
        expect(res.fistDwellProgress).toBe(0);
        expect(res.fistTriggered).toBe(false);
        expect(res.fistDragging).toBe(false);
      }
    }
  });

  it('enforces strict 4-finger Fist entry, instant open-finger release, 45ms occlusion vs 220ms cursor grace, 3.5x globe spin, and TTS interrupt', () => {
    expect(HAND_GESTURE_THRESHOLDS.fistEntryDebounceMs).toBe(25);
    expect(HAND_GESTURE_THRESHOLDS.fistOcclusionGraceMs).toBe(45);
    expect(HAND_FIST_ORBIT_GAIN.yaw).toBeGreaterThanOrEqual(12);
    expect(HAND_FIST_ORBIT_GAIN.pitch).toBeGreaterThanOrEqual(9);

    const engine = new HandGestureEngine({ mirrorX: false });
    const smoother = new HandMotionSmoother();

    // Palmar & Dorsal Fist strictly block Pinch even on the very first debounce frame
    confirmHandFrames(engine, [makeOpenHand(0.5, 0.5)], 0, 42);
    const dorsal1 = engine.processFrame([makeDorsalFistHand(0.5, 0.5)], 100);
    expect(dorsal1.activeGesture).not.toBe('PINCH');
    expect(dorsal1.telemetry.pinchRatio).toBe(0);
    expect(dorsal1.telemetry.prePinchActive).toBe(false);

    // Holding >= 25ms confirms dorsal FIST with zero initial jump delta
    const dorsalConfirmed = engine.processFrame([makeDorsalFistHand(0.5, 0.5)], 142);
    expect(dorsalConfirmed.activeGesture).toBe('FIST');
    expect(dorsalConfirmed.fistDragDeltaX).toBe(0);
    expect(dorsalConfirmed.fistDragDeltaY).toBe(0);

    // Opening hand releases FIST immediately on frame 0 (zero sticky yellow tether)
    const immediateOpen = engine.processFrame([makeOpenHand(0.5, 0.5)], 184);
    expect(immediateOpen.activeGesture).toBe('NONE');
    expect(immediateOpen.fistReleased).toBe(true);
    expect(immediateOpen.fistOcclusionGracing).toBe(false);

    // All 3 other fingers (#12, #16, #20) tightly curled blocks Pinch; 2 curled fingers allows comfortable Pinch
    const tightThreeCurled = makeFistHand(0.5, 0.5, 0.2);
    tightThreeCurled[8] = { x: tightThreeCurled[4].x + 0.01, y: tightThreeCurled[4].y, z: 0 };
    expect(computeHandMetrics(tightThreeCurled)!.isFistAnatomyDominant).toBe(true);
    engine.reset();
    const blockedPinchRes = confirmHandFrames(engine, [tightThreeCurled], 500, 42);
    expect(blockedPinchRes.activeGesture).not.toBe('PINCH');
    expect(blockedPinchRes.telemetry.prePinchActive).toBe(false);

    const comfortablePinch = makePinchHand(0.5, 0.5, 0.36, 0.2);
    // Curl ring & pinky casually while keeping middle relaxed -> NOT a fist, MUST enter PINCH
    comfortablePinch[15] = { x: comfortablePinch[13].x, y: 0.51, z: 0 };
    comfortablePinch[16] = { x: comfortablePinch[13].x, y: 0.54, z: 0 };
    comfortablePinch[19] = { x: comfortablePinch[17].x, y: 0.52, z: 0 };
    comfortablePinch[20] = { x: comfortablePinch[17].x, y: 0.54, z: 0 };
    expect(computeHandMetrics(comfortablePinch)!.isFistAnatomyDominant).toBe(false);
    engine.reset();
    const pinchRes = confirmHandFrames(engine, [comfortablePinch], 600, 42);
    expect(pinchRes.activeGesture).toBe('PINCH');

    // Fist-Drag occlusion drops Fist cleanly past 45ms while keeping cursor alive through 220ms
    engine.reset();
    const { frame: fEntry, nextMs } = confirmFistFrames(engine, makeFistHand(0.4, 0.5), 0, 42);
    expect(fEntry.activeGesture).toBe('FIST');
    expect(fEntry.fistDragDeltaX).toBe(0);

    const drag1 = engine.processFrame([makeFistHand(0.49, 0.5)], nextMs);
    expect(drag1.activeGesture).toBe('FIST');
    expect(drag1.fistDragging).toBe(true);
    expect(drag1.fistDragDeltaX).toBeGreaterThan(0.08);

    // Within 45ms (30ms miss): still gracing FIST + cursor alive
    const occWithin = engine.processFrame([], nextMs + 30);
    expect(occWithin.activeGesture).toBe('FIST');
    expect(occWithin.fistOcclusionGracing).toBe(true);
    expect(occWithin.telemetry.handsDetected).toBe(1);
    expect(occWithin.telemetry.primaryCursor).not.toBeNull();

    // Past 45ms (84ms miss) within 220ms: FIST drops immediately while cursor stays visible
    const occDropped = engine.processFrame([], nextMs + 84);
    expect(occDropped.activeGesture).toBe('NONE');
    expect(occDropped.fistReleased).toBe(true);
    expect(occDropped.fistOcclusionGracing).toBe(false);
    expect(occDropped.telemetry.handsDetected).toBe(1);
    expect(occDropped.telemetry.primaryCursor).not.toBeNull();

    // Past 220ms grace: cursor wipes cleanly
    const expired = engine.processFrame([], nextMs + 260);
    expect(expired.telemetry.handsDetected).toBe(0);
    expect(expired.telemetry.primaryCursor).toBeNull();

    // ~3.5x Globe Spin Sensitivity: half-viewport Sub-Box sweep (Δx = 0.28 over 10 frames) rotates ~180-240 deg
    engine.reset();
    const { frame: spinStart, nextMs: spinNextMs } = confirmFistFrames(
      engine,
      makeFistHand(0.36, 0.5),
      0,
      42
    );
    smoother.resetAll();
    smoother.applyGestureFrame(spinStart, {
      viewLocked: false,
      hologramActive: false,
      mouseActive: false
    });
    let totalYawRad = 0;
    let tSpin = spinNextMs;
    for (let step = 1; step <= 10; step++) {
      const fMove = engine.processFrame([makeFistHand(0.36 + step * 0.028, 0.5)], tSpin);
      const routed = resolveHandGlobeFeedFrame({
        frame: fMove,
        handsDetected: fMove.telemetry.handsDetected,
        mouseActive: false,
        modalBlocking: false
      });
      // Proves open Pod macro focus releases cleanly into free 360 globe spin on Fist-Drag
      expect(routed.releaseSatelliteFocus).toBe(true);
      smoother.applyGestureFrame(routed.frame, {
        viewLocked: false,
        hologramActive: false,
        mouseActive: false
      });
      for (let sub = 0; sub < 3; sub++) {
        totalYawRad += smoother.tick(1 / 60, { viewLocked: false, mouseActive: false }).orbitYawStep;
      }
      tSpin += 42;
    }
    for (let settle = 0; settle < 12; settle++) {
      totalYawRad += smoother.tick(1 / 60, { viewLocked: false, mouseActive: false }).orbitYawStep;
    }
    expect(totalYawRad).toBeGreaterThanOrEqual(Math.PI);
    expect(totalYawRad).toBeLessThanOrEqual(4.35);
    expect(smoother.isFistHolding()).toBe(true);

    // Release imparts smooth inertial coasting that glides down naturally
    smoother.applyGestureFrame(
      { ...immediateOpen, timestampMs: tSpin },
      { viewLocked: false, hologramActive: false, mouseActive: false }
    );
    expect(smoother.isFistHolding()).toBe(false);
    const coast1 = smoother.tick(1 / 60, { viewLocked: false, mouseActive: false });
    const coast2 = smoother.tick(1 / 60, { viewLocked: false, mouseActive: false });
    expect(coast1.orbitYawStep).toBeGreaterThan(0);
    expect(coast1.coreInertiaSpinVel).toBeGreaterThan(0);
    expect(coast2.coreInertiaSpinVel).toBeLessThan(coast1.coreInertiaSpinVel);

    // Rate-adaptive globe delta pacing at 12 Hz worker cadence (83.3ms packets -> 5 even 60 FPS steps, zero sawtooth dump)
    const pacedSmoother = new HandMotionSmoother();
    for (let p = 0; p < 4; p++) {
      pacedSmoother.applyGestureFrame(
        {
          timestampMs: p * 83.3,
          handCount: 1,
          activeGesture: 'FIST',
          pinchDeltaX: 0,
          pinchDeltaY: 0,
          spreadDelta: 0,
          swipeEvent: null,
          fistDwellProgress: 0,
          fistTriggered: false,
          pointingZone: 'CENTER',
          fistDragging: true,
          fistDragDeltaX: p === 0 ? 0 : 0.05,
          fistDragDeltaY: 0,
          fistReleased: false
        },
        { viewLocked: false, hologramActive: false, mouseActive: false }
      );
      if (p < 3) {
        for (let f = 0; f < 5; f++) {
          pacedSmoother.tick(1 / 60, { viewLocked: false, mouseActive: false });
        }
      }
    }
    const pacedSteps: number[] = [];
    for (let f = 0; f < 5; f++) {
      pacedSteps.push(pacedSmoother.tick(1 / 60, { viewLocked: false, mouseActive: false }).orbitYawStep);
    }
    const maxYawStep = Math.max(...pacedSteps);
    const minYawStep = Math.min(...pacedSteps);
    expect(minYawStep).toBeGreaterThan(0.05);
    expect(maxYawStep / minYawStep).toBeLessThan(1.5);

    const mouseYield = smoother.tick(1 / 60, { viewLocked: false, mouseActive: true });
    expect(mouseYield.orbitYawStep).toBe(0);
    expect(mouseYield.coreInertiaSpinVel).toBe(0);

    // Stationary TTS interrupt (>= 25ms debounce, blocked when dragging)
    expect(
      shouldTriggerFistTtsInterrupt({
        ttsSpeaking: true,
        activeGesture: 'FIST',
        fistDragging: false,
        fistStationaryMs: 10,
        alreadyLatched: false
      })
    ).toBe(false);
    expect(
      shouldTriggerFistTtsInterrupt({
        ttsSpeaking: true,
        activeGesture: 'FIST',
        fistDragging: false,
        fistStationaryMs: 30,
        alreadyLatched: false
      })
    ).toBe(true);
    expect(
      shouldTriggerFistTtsInterrupt({
        ttsSpeaking: true,
        activeGesture: 'FIST',
        fistDragging: true,
        fistStationaryMs: 50,
        alreadyLatched: false
      })
    ).toBe(false);
  });

  it('clicks orbital cards, top HUD/Pod X buttons, and empty canvas to close Pod cleanly (mouse-simple parity)', () => {
    const engine = new HandGestureEngine({ mirrorX: false });

    // Slow drift -> no SWIPE
    confirmHandFrames(engine, [makeOpenHand(0.35, 0.5)], 0, 42);
    engine.processFrame([makeOpenHand(0.45, 0.5)], 360);
    expect(engine.processFrame([makeOpenHand(0.58, 0.5)], 650).swipeEvent).toBeNull();

    // Decisive horizontal right burst -> fires RIGHT once, cooldown suppresses immediate return
    engine.reset();
    confirmHandFrames(engine, [makeOpenHand(0.3, 0.5)], 0, 42);
    engine.processFrame([makeOpenHand(0.43, 0.51)], 126);
    const swipeRight = engine.processFrame([makeOpenHand(0.58, 0.5)], 175);
    expect(swipeRight.swipeEvent).toBe('RIGHT');
    expect(swipeRight.activeGesture).toBe('SWIPE_RIGHT');

    engine.processFrame([makeOpenHand(0.56, 0.5)], 290);
    expect(engine.processFrame([makeOpenHand(0.28, 0.5)], 390).swipeEvent).toBeNull();

    engine.processFrame([makeOpenHand(0.65, 0.5)], 1150);
    const swipeLeft = engine.processFrame([makeOpenHand(0.38, 0.5)], 1260);
    expect(swipeLeft.swipeEvent).toBe('LEFT');
    expect(swipeLeft.activeGesture).toBe('SWIPE_LEFT');

    // Stationary FIST dwell threshold + single-shot latch
    engine.reset();
    const { frame: f0, nextMs } = confirmFistFrames(engine, makeFistHand(0.5, 0.5), 0, 42);
    expect(f0.fistTriggered).toBe(false);
    let t = nextMs - 42;
    for (let step = 0; step < 8; step++) {
      t += 55;
      const hold = engine.processFrame([makeFistHand(0.5, 0.5)], t);
      expect(hold.activeGesture).toBe('FIST');
      expect(hold.fistTriggered).toBe(false);
    }
    t += 100;
    const fired = engine.processFrame([makeFistHand(0.5, 0.5)], t);
    expect(fired.fistTriggered).toBe(true);
    expect(fired.fistDwellProgress).toBe(1);
    expect(engine.processFrame([makeFistHand(0.5, 0.5)], t + 42).fistTriggered).toBe(false);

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

    // Orbital time-dilation & direct visible cardHit priority even with occlusion/behindCore
    expect(HAND_ORBIT_ERGONOMICS.timeDilationMin).toBeGreaterThanOrEqual(0.15);
    expect(HAND_ORBIT_ERGONOMICS.timeDilationMin).toBeLessThanOrEqual(0.2);
    expect(
      computeOrbitalTimeDilation({
        distancePx: 30,
        cardHit: false,
        active: true
      })
    ).toBe(0.18);

    const selected = selectOrbitalMagneticTarget({
      cursorX: 500,
      cursorY: 400,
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

    const directCardOverOccluded = selectOrbitalMagneticTarget({
      cursorX: 250,
      cursorY: 320,
      active: true,
      candidates: [
        {
          id: 'AGENT_OPS',
          x: 245,
          y: 315,
          depthNorm: -0.2,
          behind: false,
          behindCore: true,
          occlusion: 0.9,
          depthScale: 0.85,
          cardRect: { left: 200, top: 295, width: 110, height: 48 }
        }
      ]
    });
    expect(directCardOverOccluded.targetNodeId).toBe('AGENT_OPS');
    expect(directCardOverOccluded.cardHit).toBe(true);

    // Pinch-Tap clicks Pod X button near top edge immediately (zero EdgeDeadZone lock) with up to 30px travel & 480ms duration
    const classifier = new PinchInteractionClassifier();
    classifier.update({
      nowMs: 100,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 1200,
      cursorY: 20,
      palmX: 1200,
      palmY: 20,
      hoveredTargetKey: 'pod:close',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    classifier.update({
      nowMs: 360,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 1222,
      cursorY: 40,
      palmX: 1222,
      palmY: 40, // ~29.7px travel (< 36px)
      hoveredTargetKey: 'pod:close',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    const podCloseTap = classifier.update({
      nowMs: 580, // 480ms duration (< 550ms)
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 1222,
      cursorY: 40,
      palmX: 1222,
      palmY: 40,
      hoveredTargetKey: 'pod:close',
      canStartDrag: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(podCloseTap.clickTriggered).toBe(true);
    expect(podCloseTap.clickTargetKey).toBe('pod:close');

    // Empty-canvas Pinch-Tap with open Pod closes the Pod (clickTriggered: true, clickTargetKey: null)
    classifier.update({
      nowMs: 1000,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 400,
      cursorY: 500,
      hoveredTargetKey: null,
      canStartDrag: false,
      canClickEmptyCanvas: true,
      mouseActive: false,
      viewLocked: false
    });
    const emptyCanvasTap = classifier.update({
      nowMs: 1120,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 404,
      cursorY: 502,
      hoveredTargetKey: null,
      canStartDrag: false,
      canClickEmptyCanvas: true,
      mouseActive: false,
      viewLocked: false
    });
    expect(emptyCanvasTap.clickTriggered).toBe(true);
    expect(emptyCanvasTap.clickTargetKey).toBeNull();

    // Tapping inside open Pod (canStartDrag: true, canClickEmptyCanvas: false) does NOT dismiss Pod
    classifier.update({
      nowMs: 1500,
      activeGesture: 'PINCH',
      handsDetected: 1,
      cursorX: 1400,
      cursorY: 450,
      hoveredTargetKey: null,
      canStartDrag: true,
      canClickEmptyCanvas: false,
      mouseActive: false,
      viewLocked: false
    });
    const insidePodTap = classifier.update({
      nowMs: 1620,
      activeGesture: 'NONE',
      handsDetected: 1,
      cursorX: 1404,
      cursorY: 452,
      hoveredTargetKey: null,
      canStartDrag: true,
      canClickEmptyCanvas: false,
      mouseActive: false,
      viewLocked: false
    });
    expect(insidePodTap.clickTriggered).toBe(false);

    // Shortcuts, status states, 21-point skeleton normalization, and 1200ms [HANDS] toggle guard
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
    expect(shouldTriggerHandShortcut(validEv, { vaultModalOpen: true })).toBe(false);
    expect(cycleOrbitalNode(null, 'RIGHT')).toBe('COGNITION');
    expect(cycleOrbitalNode('COGNITION', 'LEFT')).toBe('TELEMETRY');
    expect(cycleHologramPreset('DNA DOUBLE HELIX', 'RIGHT')).toBe('atom');

    expect(
      resolveHandTrackingStatus({
        enabled: true,
        workerReady: true,
        handsDetected: 1,
        viewLocked: false,
        fallbackReason: null
      })
    ).toBe('TRACKING');
    expect(computePinchProximity(1.1)).toBe(0);
    expect(computePinchProximity(0.2)).toBe(1);

    const raw = makeOpenHand(0.5, 0.5);
    raw[0] = { x: -0.2, y: 1.3, z: 0.99 };
    const norm = normalizeHandSkeleton(raw, { mirrorX: false });
    expect(norm!.length).toBe(21);
    expect(norm![0]).toEqual({ x: 0, y: 1 });
    expect('z' in norm![0]).toBe(false);
    expect(HAND_SKELETON_CONNECTIONS.length).toBe(21);
    expect(HAND_FINGERTIP_INDICES).toEqual([4, 8, 12, 16, 20]);

    expect(HAND_PINCH_INTERACTION_THRESHOLDS.handToggleGuardMs).toBe(1200);
    expect(
      canTriggerHandToggleClick({
        nowMs: 2100,
        handEnabledAtMs: 1000
      })
    ).toBe(false);
    expect(
      canTriggerHandToggleClick({
        nowMs: 2250,
        handEnabledAtMs: 1000
      })
    ).toBe(true);
  });
});
