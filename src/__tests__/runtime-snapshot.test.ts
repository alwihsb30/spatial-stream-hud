import { describe, expect, it } from 'vitest';
import {
  AegisRuntimeSnapshotInput,
  buildSanitizedRuntimeSnapshot,
  isSensitiveFieldKey,
  MAX_RUNTIME_EVENTS,
  pushBoundedRuntimeEvent,
  RuntimeEventEntry,
  sanitizeDiagnosticString,
  sanitizeSnapshotData,
  shouldTriggerSnapshotShortcut
} from '../utils/runtime-snapshot';

function makeBaseSnapshotInput(
  overrides: Partial<AegisRuntimeSnapshotInput> = {}
): AegisRuntimeSnapshotInput {
  return {
    capturedAtIso: '2026-12-07T08:00:00.000Z',
    uptimeMs: 12345.6,
    demoActive: false,
    demoSandboxActive: false,
    presentationActive: false,
    vaultConfigured: true,
    viewport: {
      width: 1920,
      height: 1080,
      devicePixelRatio: 1.5,
      documentHidden: false
    },
    system: {
      state: 'STANDBY',
      theme: 'OBSIDIAN_ARC',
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
      focusedNodeId: 'COGNITION',
      hasActiveSatelliteFocus: true,
      hasManualFocusDisplacement: false,
      cameraSettled: true,
      flightProgress: 1,
      zoomRatio: 2.1543,
      fov: 42.5,
      rackFocus: 0.85,
      orbitalBrake: 0.9,
      orbitYaw: 0.1234,
      orbitPitch: -0.0512,
      camPos: [1.234, 0.567, 3.891],
      camLook: [0.1, 0.2, 0.3],
      director: {
        target: 'COGNITION',
        zone: 'left-upper',
        gear: 'STATE_A',
        gearMultiplier: 1.0,
        manualOverride: false,
        queuedSatellites: 1,
        answerStaged: false
      }
    },
    pod: {
      open: true,
      activeNodeId: 'COGNITION',
      displayedPaneId: 'COGNITION',
      zone: 'left-upper',
      dockSide: 'left',
      shellAnimState: 'OPEN_STEADY',
      pointerInside: false,
      interactionPaused: false,
      paneStreaming: true,
      autoBloomNodeId: 'COGNITION',
      lockedBrakeNodeId: 'COGNITION',
      stagedArtifactsCount: 2,
      agentStepsCount: 4,
      storedTurnsCount: 3
    },
    protocolRail: {
      active: true,
      fadedOut: false,
      drained: false,
      handshakeSeeded: true,
      handshakePhase: false,
      streamCompleted: false,
      queuedLines: 5,
      queuedChars: 240,
      renderedDomLines: 4,
      currentCps: 74.24,
      packetCount: 12,
      turnGenId: 3
    },
    telemetry: {
      httpStatus: 200,
      modelVersion: 'gemini-3.1-flash-lite',
      ttfbMs: 118,
      lastDeltaMs: 14,
      tokPerSec: 68.44,
      tokens: {
        prompt: 512,
        thoughts: 386,
        output: 318
      },
      signatureBytes: 164,
      exposure: 0.96,
      bloomThreshold: 0.64,
      corePulseActive: false,
      kineticActiveStreams: 2
    },
    recentEvents: [
      {
        seq: 1,
        tsIso: '2026-12-07T07:59:58.000Z',
        elapsedMs: 10000,
        kind: 'STATE',
        summary: 'BOOT_CHECK -> STANDBY'
      }
    ],
    ...overrides
  };
}

describe('sanitized runtime snapshot schema and secret redaction', () => {
  it('captures complete structured runtime state for LIVE and DEMO_SANDBOX modes', () => {
    const liveSnap = buildSanitizedRuntimeSnapshot(makeBaseSnapshotInput());
    expect(liveSnap.schemaVersion).toBe('aegis-runtime-snapshot/v1');
    expect(liveSnap.environment.mode).toBe('LIVE');
    expect(liveSnap.environment.providerMode).toBe('GEMINI');
    expect(liveSnap.environment.vaultConfigured).toBe(true);
    expect(liveSnap.system.focusMode).toBe(false);
    expect(liveSnap.environment.viewport).toEqual({
      width: 1920,
      height: 1080,
      devicePixelRatio: 1.5,
      documentHidden: false
    });
    expect(liveSnap.camera.focusedNodeId).toBe('COGNITION');
    expect(liveSnap.camera.cameraSettled).toBe(true);
    expect(liveSnap.camera.zoomRatio).toBe(2.154);
    expect(liveSnap.pod.activeNodeId).toBe('COGNITION');
    expect(liveSnap.protocolRail.queuedLines).toBe(5);
    expect(liveSnap.protocolRail.renderedDomLines).toBe(4);
    expect(liveSnap.protocolRail.anchor).toBe('bottom-left');
    expect(liveSnap.protocolRail.responsiveHidden).toBe(false);
    expect(liveSnap.protocolRail.commandBarClearancePx).toBeNull();
    expect(liveSnap.protocolRail.visibleLines).toEqual([]);
    expect(liveSnap.telemetry.tokens).toEqual({ prompt: 512, thoughts: 386, output: 318 });
    expect(liveSnap.coreKinetics).toBeUndefined();

    const kineticsSnap = buildSanitizedRuntimeSnapshot(
      makeBaseSnapshotInput({
        coreKinetics: {
          lastGesture: 'INERTIA_SPIN',
          flywheelSpeed: 6.4281,
          overchargeLevel: 0.746,
          sonarActive: true,
          sonarProgress: 0.344,
          sonarCooldownRemainingMs: 1120.7,
          gestureCounts: {
            INERTIA_SPIN: 3,
            SONAR_SWEEP: 1,
            IRIS_OVERCHARGE: 2,
            MAGNETIC_BRAKE: 1,
            RESONANCE_TAP: 4
          }
        }
      })
    );
    expect(kineticsSnap.coreKinetics).toEqual({
      lastGesture: 'INERTIA_SPIN',
      flywheelSpeed: 6.43,
      overchargeLevel: 0.75,
      sonarActive: true,
      sonarProgress: 0.34,
      sonarCooldownRemainingMs: 1121,
      gestureCounts: {
        INERTIA_SPIN: 3,
        SONAR_SWEEP: 1,
        IRIS_OVERCHARGE: 2,
        MAGNETIC_BRAKE: 1,
        RESONANCE_TAP: 4
      }
    });

    const railDiagSnap = buildSanitizedRuntimeSnapshot(
      makeBaseSnapshotInput({
        protocolRail: {
          active: true,
          fadedOut: false,
          drained: false,
          handshakeSeeded: true,
          handshakePhase: false,
          streamCompleted: false,
          queuedLines: 12,
          queuedChars: 420,
          renderedDomLines: 4,
          currentCps: 98.4,
          packetCount: 8,
          turnGenId: 4,
          anchor: 'bottom-left',
          responsiveHidden: false,
          commandBarClearancePx: 142.4,
          visibleLines: [
            '{"line": 0}',
            '{"candidates": [{"content": {"parts": [{"thought": true}]}}]}',
            '{"endpoint": "https://example.invalid/v1?key=AIzaSySecretLeak1234567890"}',
            '{"usageMetadata": {"promptTokenCount": 512, "totalTokenCount": 898}}',
            '{"finishReason": "STOP"}'
          ]
        }
      })
    );
    expect(railDiagSnap.protocolRail.anchor).toBe('bottom-left');
    expect(railDiagSnap.protocolRail.commandBarClearancePx).toBe(142);
    expect(railDiagSnap.protocolRail.visibleLines.length).toBe(4);
    expect(railDiagSnap.protocolRail.visibleLines.join('\n')).not.toContain('AIzaSySecretLeak');
    expect(railDiagSnap.protocolRail.visibleLines.join('\n')).toContain('key=[REDACTED]');
    expect(railDiagSnap.protocolRail.visibleLines.join('\n')).toContain('"totalTokenCount": 898');

    const demoSnap = buildSanitizedRuntimeSnapshot(
      makeBaseSnapshotInput({ demoActive: true, demoSandboxActive: true })
    );
    expect(demoSnap.environment.mode).toBe('DEMO_SANDBOX');
    expect(demoSnap.environment.providerMode).toBe('SANDBOX');
    expect(demoSnap.environment.demoActive).toBe(true);
    expect(demoSnap.environment.demoSandboxActive).toBe(true);

    const localFocusSnap = buildSanitizedRuntimeSnapshot(
      makeBaseSnapshotInput({
        providerMode: 'LOCAL_OPENAI',
        system: {
          ...makeBaseSnapshotInput().system,
          theme: 'DOOMSDAY',
          focusMode: true
        }
      })
    );
    expect(localFocusSnap.environment.providerMode).toBe('LOCAL_OPENAI');
    expect(localFocusSnap.system.theme).toBe('DOOMSDAY');
    expect(localFocusSnap.system.focusMode).toBe(true);

    const noHandSnap = buildSanitizedRuntimeSnapshot(
      makeBaseSnapshotInput({
        handControl: {
          enabled: true,
          status: 'NO_HAND',
          fpsCap: 18,
          resolution: '320x240',
          activeGesture: 'NONE',
          viewLocked: false,
          dwellProgress: 0,
          fallbackReason: null,
          ...({
            primaryCursor: { x: 0.42, y: 0.61 },
            secondaryCursor: { x: 0.77, y: 0.32 },
            skeletons: [[{ x: 0.5, y: 0.5 }]],
            wireframeHands: [[{ x: 0.1, y: 0.2 }]],
            tetherCoords: { x1: 0.2, y1: 0.3, x2: 0.5, y2: 0.5 },
            palmCenter: { x: 0.4, y: 0.5 },
            handedness: 'Right',
            pinchRatio: 0.28
          } as Record<string, unknown>)
        }
      })
    );
    expect(noHandSnap.handControl).toEqual({
      enabled: true,
      status: 'NO_HAND',
      fpsCap: 18,
      resolution: '320x240',
      activeGesture: 'NONE',
      viewLocked: false,
      dwellProgress: 0,
      fallbackReason: null
    });
    const noHandJson = JSON.stringify(noHandSnap);
    expect(noHandJson).not.toContain('primaryCursor');
    expect(noHandJson).not.toContain('secondaryCursor');
    expect(noHandJson).not.toContain('skeletons');
    expect(noHandJson).not.toContain('wireframeHands');
    expect(noHandJson).not.toContain('tetherCoords');
    expect(noHandJson).not.toContain('palmCenter');
    expect(noHandJson).not.toContain('handedness');
    expect(noHandJson).not.toContain('pinchRatio');

    const perfSnap = buildSanitizedRuntimeSnapshot(
      makeBaseSnapshotInput({
        handControl: {
          enabled: true,
          status: 'TRACKING',
          fpsCap: 24,
          resolution: '320x240',
          activeGesture: 'FIST',
          viewLocked: false,
          dwellProgress: 0.25,
          fallbackReason: null,
          numHands: 1,
          activeDelegate: 'CPU',
          perf: {
            activeDelegate: 'CPU',
            numHands: 1,
            inferenceMsP50: 21.44,
            inferenceMsP95: 29.88,
            workerHz: 22.73,
            rafDtP95: 16.91,
            rejectCount: 3,
            ...({
              landmarks: [[{ x: 0.1, y: 0.2 }]],
              primaryCursor: { x: 0.5, y: 0.5 }
            } as Record<string, unknown>)
          }
        }
      })
    );
    expect(perfSnap.handControl).toEqual({
      enabled: true,
      status: 'TRACKING',
      fpsCap: 24,
      resolution: '320x240',
      activeGesture: 'FIST',
      viewLocked: false,
      dwellProgress: 0.25,
      fallbackReason: null,
      numHands: 1,
      activeDelegate: 'CPU',
      perf: {
        activeDelegate: 'CPU',
        numHands: 1,
        inferenceMsP50: 21.4,
        inferenceMsP95: 29.9,
        workerHz: 22.7,
        rafDtP95: 16.9,
        rejectCount: 3
      }
    });
    const perfJson = JSON.stringify(perfSnap);
    expect(perfJson).not.toContain('landmarks');
    expect(perfJson).not.toContain('primaryCursor');

    const nativeWsSnap = buildSanitizedRuntimeSnapshot(
      makeBaseSnapshotInput({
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
          wsRttMs: 1.46,
          ...({
            spatialHands: [{ id: 'R', palm: [0.1, 0.2, 0.3], quat: [0, 0, 0, 1], pose: 'PINCH' }],
            palmPos: [0.1, 0.2, 0.3],
            palmNormal: [0, 0, 1],
            quat: [0, 0, 0, 1],
            joints: [[0, 0, 0]],
            wrist: [0, 0, 0],
            handPose: 'PINCH',
            pose: 'PINCH',
            pinchRatio: 0.91,
            grabRatio: 0.14
          } as Record<string, unknown>)
        }
      })
    );
    expect(nativeWsSnap.handControl).toEqual({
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
      wsRttMs: 1.5
    });
    const nativeWsJson = JSON.stringify(nativeWsSnap);
    expect(nativeWsJson).toContain('"numHands":2');
    for (const leaked of [
      'spatialHands',
      'palmPos',
      'palmNormal',
      'quat',
      'joints',
      'wrist',
      'handPose',
      '"pose"',
      'pinchRatio',
      'grabRatio'
    ]) {
      expect(nativeWsJson).not.toContain(leaked);
    }

    const sanitizedRawWire = sanitizeSnapshotData({
      spatialHands: [{ id: 'L', palm: [0, 0, 0], quat: [0, 0, 0, 1], pose: 'PINCH' }],
      palmPos: [0.2, 0.3, 0.1],
      palmNormal: [0, 0, 1],
      quat: [0, 0, 0, 1],
      joints: [[0, 1, 2]],
      wrist: [0, 0, 0],
      handPose: 'FIST',
      pose: 'OPEN',
      pinchRatio: 0.85,
      grabRatio: 0.3,
      numHands: 2,
      transport: 'NATIVE_WS',
      wsConnected: true,
      wsRttMs: 1.2
    });
    expect(sanitizedRawWire.spatialHands).toBe('[REDACTED]');
    expect(sanitizedRawWire.palmPos).toBe('[REDACTED]');
    expect(sanitizedRawWire.palmNormal).toBe('[REDACTED]');
    expect(sanitizedRawWire.quat).toBe('[REDACTED]');
    expect(sanitizedRawWire.joints).toBe('[REDACTED]');
    expect(sanitizedRawWire.wrist).toBe('[REDACTED]');
    expect(sanitizedRawWire.handPose).toBe('[REDACTED]');
    expect(sanitizedRawWire.pose).toBe('[REDACTED]');
    expect(sanitizedRawWire.pinchRatio).toBe('[REDACTED]');
    expect(sanitizedRawWire.grabRatio).toBe('[REDACTED]');
    expect(sanitizedRawWire.numHands).toBe(2);
    expect(sanitizedRawWire.transport).toBe('NATIVE_WS');
    expect(sanitizedRawWire.wsConnected).toBe(true);
    expect(sanitizedRawWire.wsRttMs).toBe(1.2);
  });

  it('redacts API keys, auth headers, bearer tokens, and secret query strings at any depth', () => {
    const dirty = {
      apiKey: 'AIzaSyD1234567890abcdefghijk',
      'x-goog-api-key': 'secret-header-val',
      authorization: 'Bearer ya29.a0AfH6SMBxSecretTokenValue12345',
      nested: {
        authToken: 'tok_987654321',
        password: 'hunter2',
        cookie: 'sid=xyz',
        clientSecret: 's3cr3t',
        errorText:
          'POST https://generativelanguage.googleapis.com/v1beta/models?alt=sse&key=AIzaSySecretKey1234567890 failed with Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig and sk-proj1234567890abcdef1234'
      },
      metrics: {
        promptTokens: 512,
        thoughtsTokens: 386,
        outputTokens: 318,
        totalTokens: 1216,
        tokPerSec: 68.4
      }
    };

    const clean = sanitizeSnapshotData(dirty);
    expect(clean.apiKey).toBe('[REDACTED]');
    expect(clean['x-goog-api-key']).toBe('[REDACTED]');
    expect(clean.authorization).toBe('[REDACTED]');
    expect(clean.nested.authToken).toBe('[REDACTED]');
    expect(clean.nested.password).toBe('[REDACTED]');
    expect(clean.nested.cookie).toBe('[REDACTED]');
    expect(clean.nested.clientSecret).toBe('[REDACTED]');
    expect(clean.nested.errorText).not.toContain('AIzaSy');
    expect(clean.nested.errorText).not.toContain('eyJhbGci');
    expect(clean.nested.errorText).not.toContain('sk-proj');
    expect(clean.nested.errorText).toContain('key=[REDACTED]');
    expect(clean.nested.errorText).toContain('Bearer [REDACTED]');

    // Numeric telemetry token counters must remain untouched
    expect(clean.metrics).toEqual({
      promptTokens: 512,
      thoughtsTokens: 386,
      outputTokens: 318,
      totalTokens: 1216,
      tokPerSec: 68.4
    });
    expect(isSensitiveFieldKey('promptTokens')).toBe(false);
    expect(isSensitiveFieldKey('thoughtsTokens')).toBe(false);
    expect(isSensitiveFieldKey('apiKey')).toBe(true);
    expect(isSensitiveFieldKey('Authorization')).toBe(true);
  });

  it('sanitizes standalone diagnostic strings containing inline credentials', () => {
    const raw =
      'ERR x-goog-api-key: AIzaSy0987654321abcdefghij | Basic dXNlcjpwYXNzMTIzNA== | ya29.abc123.def456 | http://alice:supersecret@localhost:11434/v1';
    const out = sanitizeDiagnosticString(raw);
    expect(out).not.toContain('AIzaSy');
    expect(out).not.toContain('dXNlcjpwYXNz');
    expect(out).not.toContain('ya29.abc123');
    expect(out).not.toContain('supersecret');
    expect(out).toContain('http://[REDACTED]@localhost:11434/v1');
    expect(out).toContain('Basic [REDACTED]');
    expect(out).toContain('[REDACTED_TOKEN]');
    expect(isSensitiveFieldKey('localApiKey')).toBe(true);
    expect(isSensitiveFieldKey('customKey')).toBe(true);
  });

  it('enforces bounded ring buffer size and redacts secrets in logged events', () => {
    const buf: RuntimeEventEntry[] = [];
    for (let i = 1; i <= MAX_RUNTIME_EVENTS + 10; i++) {
      pushBoundedRuntimeEvent(buf, {
        seq: i,
        tsIso: `2026-12-07T08:00:${String(i).padStart(2, '0')}.000Z`,
        elapsedMs: i * 100,
        kind: 'ERROR',
        summary: `req ${i} failed on ?key=AIzaSyLeakedKey1234567890`
      });
    }

    expect(buf.length).toBe(MAX_RUNTIME_EVENTS);
    expect(buf[0].seq).toBe(11);
    expect(buf[buf.length - 1].seq).toBe(MAX_RUNTIME_EVENTS + 10);
    expect(buf[buf.length - 1].summary).toContain('?key=[REDACTED]');
    expect(buf[buf.length - 1].summary).not.toContain('AIzaSy');
  });
});

describe('Alt+Shift+D shortcut guard', () => {
  const validEv = {
    altKey: true,
    shiftKey: true,
    ctrlKey: false,
    metaKey: false,
    repeat: false,
    isComposing: false,
    code: 'KeyD',
    key: 'D'
  };

  it('triggers on Alt+Shift+D when not typing in inputs or vault modal', () => {
    expect(shouldTriggerSnapshotShortcut(validEv, { activeTagName: 'BODY' })).toBe(true);
    // Allow when CMD:// textarea is focused but empty (e.g. immediately after submitting /demo)
    expect(
      shouldTriggerSnapshotShortcut(validEv, {
        activeTagName: 'TEXTAREA',
        activeInputValueLength: 0
      })
    ).toBe(true);
    // macOS Option+Shift+D produces non-ASCII key while code remains KeyD
    expect(shouldTriggerSnapshotShortcut({ ...validEv, key: 'Î', code: 'KeyD' })).toBe(true);
  });

  it('blocks AltGr/Ctrl/Meta, key repeat, IME composing, vault modal, and active typing in CMD:// or Pod inputs', () => {
    expect(shouldTriggerSnapshotShortcut({ ...validEv, altKey: false })).toBe(false);
    expect(shouldTriggerSnapshotShortcut({ ...validEv, shiftKey: false })).toBe(false);
    expect(shouldTriggerSnapshotShortcut({ ...validEv, ctrlKey: true })).toBe(false);
    expect(shouldTriggerSnapshotShortcut({ ...validEv, metaKey: true })).toBe(false);
    expect(shouldTriggerSnapshotShortcut({ ...validEv, repeat: true })).toBe(false);
    expect(shouldTriggerSnapshotShortcut({ ...validEv, isComposing: true })).toBe(false);
    expect(shouldTriggerSnapshotShortcut({ ...validEv, code: 'KeyS', key: 'S' })).toBe(false);

    expect(shouldTriggerSnapshotShortcut(validEv, { vaultModalOpen: true })).toBe(false);
    expect(
      shouldTriggerSnapshotShortcut(validEv, { activeTagName: 'INPUT', activeInputType: 'password' })
    ).toBe(false);
    expect(
      shouldTriggerSnapshotShortcut(validEv, { activeTagName: 'INPUT', activeInputType: 'search' })
    ).toBe(false);
    expect(shouldTriggerSnapshotShortcut(validEv, { activeTagName: 'SELECT' })).toBe(false);
    expect(
      shouldTriggerSnapshotShortcut(validEv, {
        activeTagName: 'TEXTAREA',
        activeInputValueLength: 14
      })
    ).toBe(false);
    expect(shouldTriggerSnapshotShortcut(validEv, { isContentEditable: true })).toBe(false);
  });
});
