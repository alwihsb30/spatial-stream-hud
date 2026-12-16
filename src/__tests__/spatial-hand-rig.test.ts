import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  computeHandVisualStyle,
  computeInnerRingRadius,
  computePreClutchTension,
  computeTetherEndpoints,
  HAND_RIG_CONSTANTS,
  projectPalmToCameraLocal,
  SpatialHandRig,
  stepFadeOpacity
} from '../gl/SpatialHandRig';
import { FREE_FLY_BOUNDS } from '../utils/free-fly-camera';
import {
  buildSanitizedRuntimeSnapshot,
  sanitizeSnapshotData
} from '../utils/runtime-snapshot';
import {
  computeFovEdgeProximity,
  SpatialFlightController,
  type SpatialHandVisualSlotState
} from '../utils/spatial-flight';
import type {
  SpatialHandFrameMessage,
  SpatialHandId,
  SpatialHandPose,
  SpatialHandState
} from '../utils/spatial-protocol';

function makeHand(
  id: SpatialHandId,
  pose: SpatialHandPose,
  palm: readonly [number, number, number],
  overrides?: Partial<SpatialHandState>
): SpatialHandState {
  return {
    id,
    conf: 0.96,
    palm,
    quat: [0, 0, 0, 1],
    scale: 0.2,
    pinch: pose === 'PINCH' ? 0.92 : pose === 'FIST' ? 0 : 0.08,
    grab: pose === 'FIST' ? 0.94 : 0.06,
    pose,
    ...overrides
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
    infMs: 6.2,
    hands
  };
}

function makeSlot(
  overrides: Partial<SpatialHandVisualSlotState> = {}
): SpatialHandVisualSlotState {
  return {
    id: 'R',
    visible: true,
    palm: [0, 0, 0],
    quat: [0, 0, 0, 1],
    pinch: 0.05,
    grab: 0.05,
    pose: 'OPEN',
    clutched: false,
    edgeProximity: 0,
    edgeDirX: 0,
    edgeDirY: 0,
    fistDwellProgress: 0,
    ...overrides
  };
}

const ACTIVE_PUSH = { viewLocked: false, mouseActive: false, modalBlocking: false };
const ACTIVE_TICK = {
  viewLocked: false,
  mouseActive: false,
  modalBlocking: false,
  ttsSpeaking: false
};

describe('SpatialHandRig visual math and diegetic 3D rig', () => {
  it('maps analog pre-clutch pinch monotonically and separates OPEN, PINCH, FIST, and LOCKED states', () => {
    const openStyle = computeHandVisualStyle(makeSlot({ pose: 'OPEN', pinch: 0.05 }), false);
    expect(openStyle.mode).toBe('OPEN');
    expect(openStyle.outerOpacity).toBeCloseTo(HAND_RIG_CONSTANTS.openOuterOpacity, 2);
    expect(openStyle.showLockPip).toBe(false);
    expect(openStyle.showBrakeCross).toBe(false);

    // Monotonic pre-clutch contraction and brightening as analog pinch approaches lock
    const tLow = computePreClutchTension(0.22, 'OPEN');
    const tMid = computePreClutchTension(0.50, 'OPEN');
    const tHigh = computePreClutchTension(0.76, 'OPEN');
    expect(tLow).toBeGreaterThan(0);
    expect(tMid).toBeGreaterThan(tLow);
    expect(tHigh).toBeGreaterThan(tMid);
    expect(tHigh).toBeLessThan(1);

    const rLow = computeInnerRingRadius(tLow, 'OPEN');
    const rMid = computeInnerRingRadius(tMid, 'OPEN');
    const rHigh = computeInnerRingRadius(tHigh, 'OPEN');
    expect(rLow).toBeGreaterThan(rMid);
    expect(rMid).toBeGreaterThan(rHigh);
    expect(rHigh).toBeGreaterThan(HAND_RIG_CONSTANTS.innerRadiusLock);

    const preStyle = computeHandVisualStyle(makeSlot({ pose: 'OPEN', pinch: 0.72 }), false);
    expect(preStyle.mode).toBe('PRE_CLUTCH');
    expect(preStyle.outerOpacity).toBeGreaterThan(openStyle.outerOpacity);
    expect(preStyle.innerOpacity).toBeGreaterThan(openStyle.innerOpacity);
    expect(preStyle.innerRadius).toBeLessThan(openStyle.innerRadius);

    const pinchStyle = computeHandVisualStyle(
      makeSlot({ pose: 'PINCH', pinch: 0.94, clutched: true }),
      false
    );
    expect(pinchStyle.mode).toBe('PINCH');
    expect(pinchStyle.tension).toBe(1);
    expect(pinchStyle.innerRadius).toBe(HAND_RIG_CONSTANTS.innerRadiusLock);
    expect(pinchStyle.outerOpacity).toBe(HAND_RIG_CONSTANTS.pinchOuterOpacity);
    expect(pinchStyle.showLockPip).toBe(true);
    expect(pinchStyle.showBrakeCross).toBe(false);

    const fistStyle = computeHandVisualStyle(
      makeSlot({ pose: 'FIST', pinch: 0, grab: 0.95, fistDwellProgress: 0.65 }),
      false
    );
    expect(fistStyle.mode).toBe('FIST');
    expect(fistStyle.showBrakeCross).toBe(true);
    expect(fistStyle.showDwellArc).toBe(true);
    expect(fistStyle.dwellProgress).toBeCloseTo(0.65, 4);

    // Fist dwell stays clearly visible even when viewLocked is true so the user sees unlock progress
    const lockedFistStyle = computeHandVisualStyle(
      makeSlot({ pose: 'FIST', fistDwellProgress: 0.4 }),
      true
    );
    expect(lockedFistStyle.mode).toBe('FIST');
    expect(lockedFistStyle.showDwellArc).toBe(true);

    const lockedOpenStyle = computeHandVisualStyle(makeSlot({ pose: 'OPEN', pinch: 0.6 }), true);
    expect(lockedOpenStyle.mode).toBe('LOCKED');
    expect(lockedOpenStyle.showLockPip).toBe(false);
  });

  it('computes FOV edge-proximity warnings with accurate directional angles', () => {
    const center = computeFovEdgeProximity(0.0, 0.0);
    expect(center.proximity).toBe(0);
    expect(center.dirX).toBe(0);
    expect(center.dirY).toBe(0);

    const safeInterior = computeFovEdgeProximity(0.55, -0.6);
    expect(safeInterior.proximity).toBe(0);

    const nearRight = computeFovEdgeProximity(0.90, 0.0);
    expect(nearRight.proximity).toBeGreaterThan(0.5);
    expect(nearRight.dirX).toBeCloseTo(1, 5);
    expect(nearRight.dirY).toBeCloseTo(0, 5);

    const topLeftCorner = computeFovEdgeProximity(-0.98, 0.98);
    expect(topLeftCorner.proximity).toBe(1);
    expect(topLeftCorner.dirX).toBeCloseTo(-Math.SQRT1_2, 4);
    expect(topLeftCorner.dirY).toBeCloseTo(Math.SQRT1_2, 4);

    const styleWithEdge = computeHandVisualStyle(
      makeSlot({
        edgeProximity: topLeftCorner.proximity,
        edgeDirX: topLeftCorner.dirX,
        edgeDirY: topLeftCorner.dirY
      }),
      false
    );
    expect(styleWithEdge.edgeCueOpacity).toBeGreaterThan(0.7);
    expect(styleWithEdge.edgeCueAngleRad).toBeCloseTo((3 * Math.PI) / 4, 4);
  });

  it('projects palms cleanly past camera.near with Z-invariant screen XY and clipped 2H tether math', () => {
    const farProj = projectPalmToCameraLocal([0.5, -0.4, -0.8], 52, 16 / 9);
    const nearProj = projectPalmToCameraLocal([0.5, -0.4, 0.8], 52, 16 / 9);
    expect(nearProj.depth).toBeGreaterThan(FREE_FLY_BOUNDS.cameraNear * 10);
    expect(farProj.depth).toBeGreaterThan(nearProj.depth);
    // Screen projection ratios x/depth and y/depth stay locked across Z depth changes
    expect(nearProj.x / nearProj.depth).toBeCloseTo(farProj.x / farProj.depth, 5);
    expect(nearProj.y / nearProj.depth).toBeCloseTo(farProj.y / farProj.depth, 5);

    const leftPos = { x: -0.5, y: 0.1, z: -1.4 };
    const rightPos = { x: 0.5, y: 0.3, z: -1.5 };
    const layout = computeTetherEndpoints(leftPos, rightPos, 0.1, 0.025);
    expect(layout.visible).toBe(true);
    expect(layout.lineVisible).toBe(true);
    expect(layout.midpoint.x).toBeCloseTo(0, 5);
    expect(layout.midpoint.y).toBeCloseTo(0.2, 5);
    expect(layout.midpoint.z).toBeCloseTo(-1.45, 5);
    // Endpoints clip cleanly outside each palm ring's outer radius
    const startDistFromLeft = Math.hypot(
      layout.start.x - leftPos.x,
      layout.start.y - leftPos.y,
      layout.start.z - leftPos.z
    );
    const endDistFromRight = Math.hypot(
      layout.end.x - rightPos.x,
      layout.end.y - rightPos.y,
      layout.end.z - rightPos.z
    );
    expect(startDistFromLeft).toBeCloseTo(0.1, 5);
    expect(endDistFromRight).toBeCloseTo(0.1, 5);

    // Overlapping rings hide the line cleanly while retaining midpoint anchor
    const closeLayout = computeTetherEndpoints(
      { x: -0.04, y: 0, z: -1.45 },
      { x: 0.04, y: 0, z: -1.45 },
      0.1,
      0.025
    );
    expect(closeLayout.visible).toBe(true);
    expect(closeLayout.lineVisible).toBe(false);
  });

  it('activates 2H tether strictly in FLY_2H from exact filtered coordinates and fades cleanly on dropout or takeover', () => {
    const ctrl = new SpatialFlightController();

    // 2 open hands: both visible, tether strictly inactive
    ctrl.pushSpatialFrame(
      makeFrame(1, 0, [
        makeHand('L', 'OPEN', [-0.3, 0.1, 0.0], { pinch: 0.35 }),
        makeHand('R', 'OPEN', [0.3, -0.1, 0.0], { pinch: 0.45 })
      ]),
      ACTIVE_PUSH
    );
    const openTick = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(openTick.visual.active).toBe(true);
    expect(openTick.visual.left.visible).toBe(true);
    expect(openTick.visual.right.visible).toBe(true);
    expect(openTick.visual.left.pinch).toBeCloseTo(0.35, 2);
    expect(openTick.visual.right.pinch).toBeCloseTo(0.45, 2);
    expect(openTick.visual.tether.active).toBe(false);

    // Engage 2H pinch (FLY_2H): tether activates with exact midpoint and 0 initial spanRatio
    ctrl.pushSpatialFrame(
      makeFrame(2, 33.3, [
        makeHand('L', 'PINCH', [-0.3, 0.1, 0.0], { quat: [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)] }),
        makeHand('R', 'PINCH', [0.3, -0.1, 0.0])
      ]),
      ACTIVE_PUSH
    );
    const anchorTick = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(anchorTick.visual.tether.active).toBe(true);
    expect(anchorTick.visual.left.clutched).toBe(true);
    expect(anchorTick.visual.right.clutched).toBe(true);
    expect(anchorTick.visual.tether.midpoint[0]).toBeCloseTo(
      (anchorTick.visual.left.palm[0] + anchorTick.visual.right.palm[0]) * 0.5,
      6
    );
    expect(anchorTick.visual.tether.midpoint[1]).toBeCloseTo(
      (anchorTick.visual.left.palm[1] + anchorTick.visual.right.palm[1]) * 0.5,
      6
    );
    expect(anchorTick.visual.tether.spanRatio).toBeCloseTo(0, 4);

    // Spread hands wider -> tether spanRatio becomes strictly positive
    ctrl.pushSpatialFrame(
      makeFrame(3, 66.6, [
        makeHand('L', 'PINCH', [-0.55, 0.1, 0.0]),
        makeHand('R', 'PINCH', [0.55, -0.1, 0.0])
      ]),
      ACTIVE_PUSH
    );
    ctrl.tick(1 / 60, ACTIVE_TICK);
    const spreadTick = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(spreadTick.visual.tether.active).toBe(true);
    expect(spreadTick.visual.tether.spanRatio).toBeGreaterThan(0.15);

    // Mount into actual SpatialHandRig (headless Three.js, zero WebGL context required)
    const rig = new SpatialHandRig();
    const camera = new THREE.PerspectiveCamera(52, 16 / 9, FREE_FLY_BOUNDS.cameraNear, 100);
    camera.position.set(0.2, 0.1, 0.8);
    camera.lookAt(0, 0.12, 0);
    camera.updateMatrixWorld();

    rig.setVisualState(spreadTick.visual);
    for (let i = 0; i < 12; i++) {
      rig.update({
        dt: 1 / 60,
        camera,
        primaryColor: new THREE.Color('#00F0FF'),
        theme: 'OBSIDIAN_ARC',
        camCoreDist: 0.8,
        hologramActive: true,
        elapsedTime: i / 60
      });
    }
    expect(rig.group.visible).toBe(true);
    expect(rig.group.position.distanceTo(camera.position)).toBeLessThan(1e-6);
    // Left palm ring orientGroup matches filtered quat 1:1 in camera-local space
    const leftOrientGroup = rig.group.children[0].children[0];
    expect(leftOrientGroup.quaternion.z).toBeCloseTo(spreadTick.visual.left.quat[2], 3);
    expect(leftOrientGroup.quaternion.w).toBeCloseTo(spreadTick.visual.left.quat[3], 3);

    // Verify all rig materials disable depthTest/depthWrite for guaranteed interior legibility
    let materialCount = 0;
    rig.group.traverse((obj) => {
      const mat = (obj as THREE.Mesh | THREE.Line).material as THREE.Material | undefined;
      if (mat) {
        materialCount++;
        expect(mat.depthTest).toBe(false);
        expect(mat.depthWrite).toBe(false);
      }
    });
    expect(materialCount).toBeGreaterThanOrEqual(12);

    // Single-hand dropout hides the missing hand and deactivates the 2H tether immediately
    ctrl.pushSpatialFrame(
      makeFrame(4, 100, [makeHand('R', 'PINCH', [0.55, -0.1, 0.0])]),
      ACTIVE_PUSH
    );
    const dropOne = ctrl.tick(1 / 60, ACTIVE_TICK);
    expect(dropOne.visual.left.visible).toBe(false);
    expect(dropOne.visual.right.visible).toBe(true);
    expect(dropOne.visual.tether.active).toBe(false);

    // Stale frame timeout (> 240ms with no packets) hides remaining hand cleanly
    let staleOut = dropOne;
    for (let i = 0; i < 16; i++) {
      staleOut = ctrl.tick(1 / 60, ACTIVE_TICK);
    }
    expect(staleOut.visual.active).toBe(false);
    expect(staleOut.visual.right.visible).toBe(false);

    // Re-activate then trigger mouse takeover -> marks visual inactive and rig dissolves to invisible (0 draw calls)
    ctrl.pushSpatialFrame(
      makeFrame(5, 400, [makeHand('R', 'OPEN', [0.2, 0.0, 0.0])]),
      ACTIVE_PUSH
    );
    expect(ctrl.tick(1 / 60, ACTIVE_TICK).visual.active).toBe(true);
    const takeoverTick = ctrl.tick(1 / 60, { ...ACTIVE_TICK, mouseActive: true });
    expect(takeoverTick.visual.active).toBe(false);
    expect(takeoverTick.visual.left.visible).toBe(false);
    expect(takeoverTick.visual.right.visible).toBe(false);
    expect(takeoverTick.visual.tether.active).toBe(false);

    rig.setVisualState(takeoverTick.visual);
    for (let i = 0; i < 45; i++) {
      rig.update({
        dt: 1 / 60,
        camera,
        primaryColor: new THREE.Color('#00F0FF'),
        theme: 'OBSIDIAN_ARC',
        camCoreDist: 0.8,
        hologramActive: true,
        elapsedTime: 0.5 + i / 60
      });
    }
    expect(rig.group.visible).toBe(false);
    rig.dispose();

    // Pure fade helper converges monotonically to 1 and back to exact 0
    let fade = 0;
    for (let i = 0; i < 30; i++) fade = stepFadeOpacity(fade, true, 1 / 60);
    expect(fade).toBeGreaterThan(0.98);
    for (let i = 0; i < 45; i++) fade = stepFadeOpacity(fade, false, 1 / 60);
    expect(fade).toBe(0);
  });

  it('preserves Alt+Shift+D zero-biometric invariants against ephemeral 3D hand rig visual state', () => {
    const ctrl = new SpatialFlightController();
    ctrl.pushSpatialFrame(
      makeFrame(1, 0, [
        makeHand('L', 'PINCH', [-0.32, 0.14, 0.05], { quat: [0.05, 0.02, 0.1, 0.99] }),
        makeHand('R', 'PINCH', [0.34, -0.08, 0.02], { quat: [0.01, -0.04, -0.08, 0.99] })
      ]),
      ACTIVE_PUSH
    );
    const tickOut = ctrl.tick(1 / 60, ACTIVE_TICK);

    // Even if someone attempted to attach visual telemetry onto handControl, snapshot allowlist drops it completely
    const snap = buildSanitizedRuntimeSnapshot({
      capturedAtIso: '2026-12-14T12:00:00.000Z',
      uptimeMs: 5000,
      demoActive: false,
      demoSandboxActive: false,
      presentationActive: false,
      vaultConfigured: true,
      viewport: { width: 1920, height: 1080, devicePixelRatio: 1, documentHidden: false },
      system: {
        state: 'STANDBY',
        theme: 'OBSIDIAN_ARC',
        gfxMode: 'OVERDRIVE',
        mood: 'CALM',
        focusTopic: 'STANDBY',
        audio: { sfxMuted: false, vocalOutEnabled: true, ttsSpeaking: false, micActive: false },
        kernel: {
          personaId: 'architect',
          temperature: 0.7,
          thinkingMode: 'LEVEL',
          thinkingLevel: 'HIGH',
          thinkingBudget: 4096
        }
      },
      camera: {
        focusedNodeId: null,
        hasActiveSatelliteFocus: false,
        hasManualFocusDisplacement: false,
        cameraSettled: true,
        flightProgress: 1,
        zoomRatio: 1,
        fov: 52,
        rackFocus: 0,
        orbitalBrake: 1,
        orbitYaw: 0,
        orbitPitch: 0.09,
        camPos: [0, 0.58, 5.13],
        camLook: [0, 0.12, 0],
        director: {
          target: 'IDLE',
          zone: null,
          gear: 'STATE_A',
          gearMultiplier: 1,
          manualOverride: false,
          queuedSatellites: 0,
          answerStaged: false
        }
      },
      pod: {
        open: false,
        activeNodeId: null,
        displayedPaneId: null,
        zone: 'NONE',
        dockSide: 'NONE',
        shellAnimState: 'CLOSED',
        pointerInside: false,
        interactionPaused: false,
        paneStreaming: false,
        autoBloomNodeId: null,
        lockedBrakeNodeId: null,
        stagedArtifactsCount: 0,
        agentStepsCount: 0,
        storedTurnsCount: 0
      },
      protocolRail: {
        active: false,
        fadedOut: true,
        drained: true,
        handshakeSeeded: false,
        handshakePhase: false,
        streamCompleted: true,
        queuedLines: 0,
        queuedChars: 0,
        renderedDomLines: 0,
        currentCps: 0,
        packetCount: 0,
        turnGenId: 0
      },
      telemetry: {
        httpStatus: 200,
        modelVersion: 'gemini-3.1-flash-lite',
        ttfbMs: 0,
        lastDeltaMs: 0,
        tokPerSec: 0,
        tokens: { prompt: 0, thoughts: 0, output: 0 },
        signatureBytes: 0,
        exposure: 0.98,
        bloomThreshold: 0.68,
        corePulseActive: false,
        kineticActiveStreams: 0
      },
      handControl: {
        enabled: true,
        status: 'TRACKING',
        fpsCap: 30,
        resolution: 'NATIVE_2H',
        activeGesture: 'SPREAD',
        viewLocked: false,
        dwellProgress: 0,
        fallbackReason: null,
        numHands: 2,
        activeDelegate: null,
        transport: 'NATIVE_WS',
        wsConnected: true,
        wsRttMs: 14.0,
        ...({
          visual: tickOut.visual,
          tether: tickOut.visual.tether,
          spatialHands: [tickOut.visual.left, tickOut.visual.right]
        } as Record<string, unknown>)
      },
      recentEvents: []
    });

    const json = JSON.stringify(snap);
    for (const forbidden of [
      '"palm"',
      '"quat"',
      '"pose"',
      '"tether"',
      '"edgeProximity"',
      '"spatialHands"',
      '"midpoint"',
      '"spanRatio"'
    ]) {
      expect(json).not.toContain(forbidden);
    }

    // Direct recursive sanitizer also redacts raw palm/quat/pose/tether biometric keys
    const sanitized = sanitizeSnapshotData({
      palmPos: tickOut.visual.left.palm,
      quat: tickOut.visual.left.quat,
      pose: tickOut.visual.left.pose,
      tetherAnchor: tickOut.visual.tether.midpoint
    });
    expect(sanitized.palmPos).toBe('[REDACTED]');
    expect(sanitized.quat).toBe('[REDACTED]');
    expect(sanitized.pose).toBe('[REDACTED]');
    expect(sanitized.tetherAnchor).toBe('[REDACTED]');
  });
});
