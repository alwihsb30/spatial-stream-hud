import { describe, expect, it } from 'vitest';
import { buildInteractiveSandboxReply } from '../utils/local-ai-protocol';
import {
  type AegisRuntimeSnapshotInput,
  buildSanitizedRuntimeSnapshot,
  isSensitiveFieldKey,
  sanitizeSnapshotData
} from '../utils/runtime-snapshot';
import {
  appendSpatialVoiceContextToSystemInstruction,
  buildSpatialVoiceContext,
  resolveDeicticPodCommand
} from '../utils/spatial-voice-context';

function makeSnapshotInput(
  overrides: Partial<AegisRuntimeSnapshotInput> = {}
): AegisRuntimeSnapshotInput {
  return {
    capturedAtIso: '2026-12-13T08:45:00.000Z',
    uptimeMs: 9000,
    demoActive: false,
    demoSandboxActive: false,
    presentationActive: false,
    vaultConfigured: false,
    providerMode: 'SANDBOX',
    viewport: {
      width: 1920,
      height: 1080,
      devicePixelRatio: 1,
      documentHidden: false
    },
    system: {
      state: 'STANDBY',
      theme: 'DOOMSDAY',
      focusMode: false,
      gfxMode: 'OVERDRIVE',
      mood: 'CALM',
      focusTopic: 'STANDBY',
      audio: {
        sfxMuted: false,
        vocalOutEnabled: true,
        ttsSpeaking: false,
        micActive: false
      },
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
      orbitPitch: 0,
      camPos: [0, 0.58, 5.15],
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
      fadedOut: false,
      drained: true,
      handshakeSeeded: false,
      handshakePhase: false,
      streamCompleted: false,
      queuedLines: 0,
      queuedChars: 0,
      renderedDomLines: 0,
      currentCps: 0,
      packetCount: 0,
      turnGenId: 0
    },
    telemetry: {
      httpStatus: 0,
      modelVersion: 'aegis-sandbox-v4.9',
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
    recentEvents: [],
    ...overrides
  };
}

describe('spatial contextual voice flow', () => {
  it('omits spatial metadata on keyboard turns and idle voice turns', () => {
    const keyboardWithHolo = buildSpatialVoiceContext({
      source: 'keyboard',
      theme: 'OBSIDIAN_ARC',
      focusedNodeId: 'MEMORY',
      openPodNodeId: 'MEMORY',
      hologram: { active: true, mode: 'preset', label: 'QUANTUM ATOM MODEL' }
    });
    expect(keyboardWithHolo.relevant).toBe(false);
    expect(keyboardWithHolo.promptMetadataBlock).toBeNull();

    const idleVoice = buildSpatialVoiceContext({
      source: 'voice',
      theme: 'CLASSROOM',
      focusedNodeId: null,
      openPodNodeId: null,
      hologram: { active: false, mode: 'idle', label: 'SOVEREIGN CORE' },
      handControl: {
        enabled: true,
        status: 'TRACKING',
        activeGesture: 'NONE',
        viewLocked: false,
        pointingZone: 'NONE'
      }
    });
    expect(idleVoice.relevant).toBe(false);
    expect(idleVoice.promptMetadataBlock).toBeNull();
    expect(
      appendSpatialVoiceContextToSystemInstruction('Base prompt', idleVoice.promptMetadataBlock)
    ).toBe('Base prompt');

    const noHandVoice = buildSpatialVoiceContext({
      source: 'voice',
      theme: 'CLASSROOM',
      focusedNodeId: null,
      openPodNodeId: null,
      hologram: { active: false, mode: 'idle', label: 'SOVEREIGN CORE' },
      handControl: {
        enabled: true,
        status: 'NO_HAND',
        activeGesture: 'NONE',
        viewLocked: false,
        pointingZone: 'NONE'
      }
    });
    expect(noHandVoice.relevant).toBe(false);
    expect(noHandVoice.promptMetadataBlock).toBeNull();
  });

  it('attaches compact read-only spatial context for active hologram, focused pod, and hand state', () => {
    const ctx = buildSpatialVoiceContext({
      source: 'voice',
      theme: 'CLASSROOM',
      focusedNodeId: 'MEMORY',
      openPodNodeId: 'MEMORY',
      displayedPaneId: 'MEMORY',
      hologram: { active: true, mode: 'preset', label: 'QUANTUM ATOM MODEL' },
      handControl: {
        enabled: true,
        status: 'LOCKED',
        activeGesture: 'FIST',
        viewLocked: true,
        pointingZone: 'RIGHT'
      }
    });

    expect(ctx.relevant).toBe(true);
    expect(ctx.promptMetadataBlock).toContain('[AEGIS_SPATIAL_CONTEXT');
    expect(ctx.promptMetadataBlock).toContain('focused_node: MEMORY (04 // Catatan)');
    expect(ctx.promptMetadataBlock).toContain('active_pod_pane: MEMORY (04 // Catatan)');
    expect(ctx.promptMetadataBlock).toContain('active_hologram: QUANTUM ATOM MODEL (mode=preset)');
    expect(ctx.promptMetadataBlock).toContain(
      'hand_state: LOCKED | view_locked=true | gesture=FIST | pointing=RIGHT'
    );
    expect(ctx.promptMetadataBlock).not.toContain('landmarks');

    const enriched = appendSpatialVoiceContextToSystemInstruction(
      'You are AEGIS.',
      ctx.promptMetadataBlock
    );
    expect(enriched).toContain('You are AEGIS.');
    expect(enriched).toContain('QUANTUM ATOM MODEL');
  });

  it('resolves deictic voice commands and contextual sandbox responses without mutating DB', () => {
    expect(resolveDeicticPodCommand('buka catatan')).toBe('MEMORY');
    expect(resolveDeicticPodCommand('open artifact bay')).toBe('ARTIFACT_BAY');
    expect(resolveDeicticPodCommand('tutup panel sekarang')).toBe('CLOSE');
    expect(resolveDeicticPodCommand('apa fungsi catatan di sistem?')).toBeNull();

    const spatialHolo = buildSpatialVoiceContext({
      source: 'voice',
      theme: 'CLASSROOM',
      focusedNodeId: null,
      openPodNodeId: null,
      hologram: { active: true, mode: 'preset', label: 'DNA DOUBLE HELIX' }
    });
    const explainReply = buildInteractiveSandboxReply('jelaskan yang ini', 'CLASSROOM', spatialHolo);
    expect(explainReply.answerText).toContain('DNA DOUBLE HELIX');

    const morphReply = buildInteractiveSandboxReply(
      'ubah hologram ini jadi atom',
      'CLASSROOM',
      spatialHolo
    );
    expect(morphReply.hologramRequest).toEqual({ mode: 'preset', preset: 'atom' });

    const podReply = buildInteractiveSandboxReply('buka catatan', 'CLASSROOM', spatialHolo);
    expect(podReply.podAction).toBe('MEMORY');
  });
});

describe('Alt+Shift+D handControl diagnostics and biometric privacy guard', () => {
  it('captures sanitized handControl metadata and strips raw biometric or camera fields', () => {
    const unsafeInput = makeSnapshotInput({
      handControl: {
        enabled: true,
        status: 'TRACKING',
        fpsCap: 18,
        resolution: '320x240',
        activeGesture: 'PINCH',
        viewLocked: false,
        dwellProgress: 0.4567,
        fallbackReason: null,
        // Simulate accidental biometric/media/cursor/wireframe payload leak on object
        ...({
          landmarks: [[{ x: 0.5, y: 0.5, z: 0.1 }]],
          worldLandmarks: [[{ x: 0.1, y: 0.2, z: 0.3 }]],
          skeletons: [[{ x: 0.2, y: 0.4 }]],
          wireframeHands: [[{ x: 0.3, y: 0.5 }]],
          primaryCursor: { x: 0.45, y: 0.55 },
          secondaryCursor: { x: 0.72, y: 0.48 },
          airCursor: { x: 0.45, y: 0.55 },
          cameraFrame: 'data:image/png;base64,AAA',
          videoStream: 'MediaStream#1',
          imageBitmap: {}
        } as Record<string, unknown>)
      }
    });

    const snap = buildSanitizedRuntimeSnapshot(unsafeInput);
    expect(snap.handControl).toEqual({
      enabled: true,
      status: 'TRACKING',
      fpsCap: 18,
      resolution: '320x240',
      activeGesture: 'PINCH',
      viewLocked: false,
      dwellProgress: 0.457,
      fallbackReason: null
    });
    const snapJson = JSON.stringify(snap);
    expect(snapJson).not.toContain('landmarks');
    expect(snapJson).not.toContain('skeletons');
    expect(snapJson).not.toContain('wireframeHands');
    expect(snapJson).not.toContain('primaryCursor');
    expect(snapJson).not.toContain('secondaryCursor');
    expect(snapJson).not.toContain('airCursor');
    expect(snapJson).not.toContain('cameraFrame');
    expect(snapJson).not.toContain('videoStream');
    expect(snapJson).not.toContain('imageBitmap');

    expect(isSensitiveFieldKey('landmarks')).toBe(true);
    expect(isSensitiveFieldKey('handLandmarks')).toBe(true);
    expect(isSensitiveFieldKey('world_landmarks')).toBe(true);
    expect(isSensitiveFieldKey('skeletons')).toBe(true);
    expect(isSensitiveFieldKey('handSkeleton')).toBe(true);
    expect(isSensitiveFieldKey('wireframeHands')).toBe(true);
    expect(isSensitiveFieldKey('primaryCursor')).toBe(true);
    expect(isSensitiveFieldKey('secondaryCursor')).toBe(true);
    expect(isSensitiveFieldKey('airCursor')).toBe(true);
    expect(isSensitiveFieldKey('cursorCoords')).toBe(true);
    expect(isSensitiveFieldKey('palmAnchor')).toBe(true);
    expect(isSensitiveFieldKey('palm_anchor')).toBe(true);
    expect(isSensitiveFieldKey('cameraFrame')).toBe(true);
    expect(isSensitiveFieldKey('imageBitmap')).toBe(true);
    expect(isSensitiveFieldKey('activeGesture')).toBe(false);
    expect(isSensitiveFieldKey('handControl')).toBe(false);

    const highFpsSnap = buildSanitizedRuntimeSnapshot(
      makeSnapshotInput({
        handControl: {
          enabled: true,
          status: 'TRACKING',
          fpsCap: 24,
          resolution: '320x240',
          activeGesture: 'FIST',
          viewLocked: false,
          dwellProgress: 0,
          fallbackReason: null,
          numHands: 2,
          activeDelegate: 'CPU',
          perf: {
            activeDelegate: 'CPU',
            numHands: 2,
            inferenceMsP50: 32.12,
            inferenceMsP95: 44.67,
            workerHz: 18.42,
            rafDtP95: 17.24,
            rejectCount: 1,
            ...({
              skeletons: [[{ x: 0.2, y: 0.4 }]],
              palmAnchor: { x: 0.5, y: 0.5 }
            } as Record<string, unknown>)
          },
          ...({
            palmAnchor: { x: 0.48, y: 0.52 },
            skeletons: [[{ x: 0.1, y: 0.2 }]]
          } as Record<string, unknown>)
        }
      })
    );
    expect(highFpsSnap.handControl).toEqual({
      enabled: true,
      status: 'TRACKING',
      fpsCap: 24,
      resolution: '320x240',
      activeGesture: 'FIST',
      viewLocked: false,
      dwellProgress: 0,
      fallbackReason: null,
      numHands: 2,
      activeDelegate: 'CPU',
      perf: {
        activeDelegate: 'CPU',
        numHands: 2,
        inferenceMsP50: 32.1,
        inferenceMsP95: 44.7,
        workerHz: 18.4,
        rafDtP95: 17.2,
        rejectCount: 1
      }
    });
    expect(JSON.stringify(highFpsSnap)).not.toContain('palmAnchor');
    expect(JSON.stringify(highFpsSnap)).not.toContain('skeletons');

    const scrubbed = sanitizeSnapshotData({
      handControl: snap.handControl,
      nested: {
        landmarks: [1, 2, 3],
        skeletons: [[0.1, 0.2]],
        wireframePoints: [0.3, 0.4],
        primaryCursor: { x: 0.5, y: 0.5 },
        palmAnchor: { x: 0.5, y: 0.5 },
        cursorCoords: [0.5, 0.5],
        biometric: 'secret',
        resolution: '256x192'
      }
    });
    expect(scrubbed.nested.landmarks).toBe('[REDACTED]');
    expect(scrubbed.nested.skeletons).toBe('[REDACTED]');
    expect(scrubbed.nested.wireframePoints).toBe('[REDACTED]');
    expect(scrubbed.nested.primaryCursor).toBe('[REDACTED]');
    expect(scrubbed.nested.palmAnchor).toBe('[REDACTED]');
    expect(scrubbed.nested.cursorCoords).toBe('[REDACTED]');
    expect(scrubbed.nested.biometric).toBe('[REDACTED]');
    expect(scrubbed.nested.resolution).toBe('256x192');
  });
});
