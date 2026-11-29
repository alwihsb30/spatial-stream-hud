import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  generateHologramPointCloud,
  HOLOGRAM_PRESET_IDS,
  HOLOGRAM_PRESET_REGISTRY,
  MAX_SVG_BYTES,
  parseMorphSlashArg,
  samplePrimitivesPointCloud,
  sampleSvgPointCloud,
  UnsafeSvgError,
  validateMorphHologramArgs,
  validateSafeSvgPayload
} from '../gl/hologram-generators';
import { HOLOGRAM_STAGE_MAX_RADIUS } from '../gl/hologram-math';
import {
  HOLOGRAM_POOL_ECO,
  HOLOGRAM_POOL_OVERDRIVE,
  HologramParticleSystem
} from '../gl/HologramParticleSystem';
import { HOLOGRAM_PARTICLE_FRAG, HOLOGRAM_PARTICLE_VERT } from '../gl/hologram-shaders';
import {
  buildInteractiveSandboxReply,
  HologramDirectiveStreamExtractor,
  parseOpenAISSEDataLine
} from '../utils/local-ai-protocol';
import {
  AegisRuntimeSnapshotInput,
  buildSanitizedRuntimeSnapshot
} from '../utils/runtime-snapshot';

describe('Mode 1 (primitives) area-weighted 3D surface sampler', () => {
  it('samples all 8 primitive types onto exact particleCount * 3 finite bounded coordinates', () => {
    const count = 2400;
    const { positions, layers } = samplePrimitivesPointCloud(
      [
        { kind: 'sphere', position: [-1.2, 0, 0], radius: 0.4 },
        { kind: 'box', position: [1.2, 0, 0], radius: 0.35 },
        { kind: 'torus', position: [0, 0.8, 0], radius: 0.45, tube: 0.1 },
        { kind: 'cylinder', position: [0, -0.8, 0], radius: 0.25, height: 0.6 },
        { kind: 'cone', position: [0, 0, 0.9], radius: 0.3, height: 0.6 },
        { kind: 'octahedron', position: [0, 0, -0.9], radius: 0.32 },
        { kind: 'icosahedron', position: [0.6, 0.6, 0.3], radius: 0.28 },
        { kind: 'ring', position: [-0.6, -0.6, -0.3], radius: 0.42 }
      ],
      count
    );

    expect(positions.length).toBe(count * 3);
    expect(layers.length).toBe(count);

    let maxR = 0;
    for (let i = 0; i < count; i++) {
      const x = positions[i * 3];
      const y = positions[i * 3 + 1];
      const z = positions[i * 3 + 2];
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(Number.isFinite(z)).toBe(true);
      const r = Math.hypot(x, y, z);
      if (r > maxR) maxR = r;
    }

    expect(maxR).toBeGreaterThan(0.8);
    expect(maxR).toBeLessThanOrEqual(HOLOGRAM_STAGE_MAX_RADIUS + 1e-4);
  });

  it('respects relative primitive weights across composite multi-part blueprints', () => {
    const count = 4000;
    const { positions } = samplePrimitivesPointCloud(
      [
        { kind: 'sphere', position: [-2.0, 0, 0], radius: 0.4, weight: 9.0 },
        { kind: 'sphere', position: [2.0, 0, 0], radius: 0.4, weight: 1.0 }
      ],
      count
    );

    let leftCount = 0;
    let rightCount = 0;
    for (let i = 0; i < count; i++) {
      if (positions[i * 3] < 0) leftCount++;
      else rightCount++;
    }

    expect(leftCount).toBeGreaterThan(rightCount * 5);
    expect(rightCount).toBeGreaterThan(200);
  });

  it('rejects empty or invalid primitive blueprints', () => {
    expect(() => samplePrimitivesPointCloud([], 1000)).toThrow();
  });
});

describe('Mode 2 (svg) sanitizer & 2.5D depth extruder', () => {
  it('strictly rejects scripts, event handlers, foreignObject, external URLs, and oversized payloads', () => {
    const unsafePayloads = [
      '<svg><script>alert(1)</script><circle cx="10" cy="10" r="5"/></svg>',
      '<svg onload="alert(1)"><rect x="0" y="0" width="10" height="10"/></svg>',
      '<svg><path d="M0 0 L10 10" onclick="fetch(1)"/></svg>',
      '<svg><foreignObject><div>xss</div></foreignObject><circle cx="5" cy="5" r="4"/></svg>',
      '<svg><a href="javascript:alert(1)"><circle cx="5" cy="5" r="4"/></a></svg>',
      '<svg><image xlink:href="https://evil.example/x.png"/></svg>',
      '<svg><path d="M0 0 L10 10" fill="url(https://evil.example/a)"/></svg>',
      '<svg><style>body{display:none}</style><rect width="10" height="10"/></svg>',
      '<svg></svg>',
      `<svg><path d="${'L 10 10 '.repeat(Math.ceil(MAX_SVG_BYTES / 6))}"/></svg>`
    ];

    for (const bad of unsafePayloads) {
      expect(() => sampleSvgPointCloud({ svg: bad }, 500)).toThrow(UnsafeSvgError);
    }

    expect(() => validateSafeSvgPayload('')).toThrow(UnsafeSvgError);
  });

  it('extrudes safe SVG emblems across bounded Z-depth layers with exact point count', () => {
    const count = 3000;
    const crestSpec = HOLOGRAM_PRESET_REGISTRY.latveria_crest.request;
    const res = sampleSvgPointCloud(
      { svg: crestSpec.svg!, depth: crestSpec.depth, layers: crestSpec.layers },
      count
    );

    expect(res.positions.length).toBe(count * 3);
    expect(res.layers.length).toBe(count);
    expect(res.zSpan).toBeGreaterThan(0.12);
    expect(res.zSpan).toBeLessThanOrEqual(0.75);

    let maxR = 0;
    for (let i = 0; i < count; i++) {
      const x = res.positions[i * 3];
      const y = res.positions[i * 3 + 1];
      const z = res.positions[i * 3 + 2];
      expect(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)).toBe(true);
      maxR = Math.max(maxR, Math.hypot(x, y, z));
    }
    expect(maxR).toBeLessThanOrEqual(HOLOGRAM_STAGE_MAX_RADIUS + 1e-4);

    // Also verify Bezier/arc path commands & bare path d support
    const curveRes = sampleSvgPointCloud(
      {
        svg: '<svg viewBox="0 0 100 100"><path d="M 10 50 C 20 10, 80 10, 90 50 Q 50 95, 10 50 A 25 25 0 0 1 90 50 Z"/><ellipse cx="50" cy="50" rx="18" ry="10"/></svg>',
        depth: 0.24,
        layers: 4
      },
      1200
    );
    expect(curveRes.positions.length).toBe(1200 * 3);
    expect(curveRes.zSpan).toBeGreaterThan(0.08);
  });
});

describe('morph_hologram tool validation, local AI fallback, GPU pool lifecycle & snapshot diagnostics', () => {
  it('validates all morph_hologram modes, curated presets, and /morph slash arguments', async () => {
    for (const presetId of HOLOGRAM_PRESET_IDS) {
      const cmd = parseMorphSlashArg(presetId);
      expect(cmd.mode).not.toBe('reset');
      const cloud = await generateHologramPointCloud(cmd, 1024);
      expect(cloud.positions.length).toBe(1024 * 3);
      expect(cloud.layers.length).toBe(1024);
    }

    expect(parseMorphSlashArg('reset')).toEqual({ mode: 'reset', label: 'SOVEREIGN CORE' });
    expect(validateMorphHologramArgs({ mode: 'reset' })).toEqual({
      mode: 'reset',
      label: 'SOVEREIGN CORE'
    });

    const jsonCmd = parseMorphSlashArg(
      '{"mode":"parametric","label":"Wave","x":"cos(u)","y":"sin(v)","z":"sin(u)"}'
    );
    expect(jsonCmd.mode).toBe('parametric');
    expect(jsonCmd.label).toBe('WAVE');

    expect(() => validateMorphHologramArgs({ mode: 'unknown_mode' })).toThrow();
    expect(() =>
      validateMorphHologramArgs({
        mode: 'parametric',
        x: 'eval("1")',
        y: 'u',
        z: 'v'
      })
    ).toThrow();
    expect(() =>
      validateMorphHologramArgs({
        mode: 'svg',
        svg: '<svg><script>x()</script></svg>'
      })
    ).toThrow(UnsafeSvgError);
  });

  it('extracts split [HOLOGRAM:{...}] local AI directives cleanly without polluting spoken prose', () => {
    const extractor = new HologramDirectiveStreamExtractor();
    const chunks = [
      'Projecting the model now. [HOLO',
      'GRAM:{"mode":"preset","preset":"atom","label":"ATOM {1}"}] ',
      'You can rotate the core freely.'
    ];

    let spoken = '';
    const directives: Array<Record<string, unknown>> = [];
    for (const c of chunks) {
      const res = extractor.push(c);
      spoken += res.cleanDelta;
      directives.push(...res.directives);
    }
    const tail = extractor.flush();
    spoken += tail.cleanDelta;

    expect(spoken).toBe('Projecting the model now. You can rotate the core freely.');
    expect(directives).toEqual([{ mode: 'preset', preset: 'atom', label: 'ATOM {1}' }]);

    // Verify OpenAI SSE tool_calls delta parsing remains intact & structured
    const tcLine = parseOpenAISSEDataLine(
      `data: ${JSON.stringify({
        choices: [
          {
            delta: {
              tool_calls: [
                {
                  index: 0,
                  id: 'call_holo_1',
                  function: { name: 'morph_hologram', arguments: '{"mode":"preset","preset":"dna"}' }
                }
              ]
            }
          }
        ]
      })}`
    );
    expect(tcLine.kind).toBe('CHUNK');
    if (tcLine.kind === 'CHUNK') {
      expect(tcLine.hasToolCalls).toBe(true);
      expect(tcLine.toolCallDeltas?.[0]).toEqual({
        index: 0,
        id: 'call_holo_1',
        name: 'morph_hologram',
        argumentsDelta: '{"mode":"preset","preset":"dna"}'
      });
    }

    // Verify interactive Zero-Key Sandbox triggers hologram showcase & reset
    const dnaReply = buildInteractiveSandboxReply('Show me a 3D DNA hologram', 'DOOMSDAY');
    expect(dnaReply.hologramRequest).toEqual({ mode: 'preset', preset: 'dna' });

    const resetReply = buildInteractiveSandboxReply('Reset hologram back to core', 'CLASSROOM');
    expect(resetReply.hologramRequest).toEqual({ mode: 'reset' });
  });

  it('pre-allocates permanent GPU particle pool across OVERDRIVE/ECO and exposes Alt+Shift+D hologram diagnostics', () => {
    const sys = new HologramParticleSystem(1.25);
    expect(sys.getActivePoolCount()).toBe(HOLOGRAM_POOL_OVERDRIVE);
    expect(sys.getActivePoolCount()).toBeGreaterThanOrEqual(24000);
    expect(sys.getActivePoolCount()).toBeLessThanOrEqual(30000);
    expect(sys.points.visible).toBe(false);

    sys.setGfxMode('ECO', 1.0);
    expect(sys.getActivePoolCount()).toBe(HOLOGRAM_POOL_ECO);

    const { positions, layers } = samplePrimitivesPointCloud(
      [{ kind: 'icosahedron', radius: 0.8 }],
      HOLOGRAM_POOL_ECO
    );
    sys.morphToPointCloud({
      positions,
      layers,
      mode: 'primitives',
      label: 'TEST POLYHEDRON',
      durationSec: 1.0
    });

    const baseUpdate = {
      dt: 0.05,
      elapsedTime: 0.5,
      bootScale: 1,
      audioLevel: 0.1,
      vocalPulse: 0,
      stateBOverdrive: 0,
      rackFocus: 0,
      coreReadoutActive: 0,
      pointer3D: new THREE.Vector3(),
      primaryColor: new THREE.Color('#00FF88'),
      cognitionColor: new THREE.Color('#10B981'),
      accentColor: new THREE.Color('#34D399'),
      theme: 'DOOMSDAY' as const,
      kineticSpinVel: 0.2,
      kineticTiltVelX: 0,
      kineticTiltVelY: 0
    };

    for (let i = 0; i < 12; i++) {
      sys.update({ ...baseUpdate, elapsedTime: i * 0.05 });
    }

    const midDiag = sys.getDiagnostics();
    expect(midDiag.active).toBe(true);
    expect(midDiag.mode).toBe('primitives');
    expect(midDiag.label).toBe('TEST POLYHEDRON');
    expect(midDiag.particleCount).toBe(HOLOGRAM_POOL_ECO);
    expect(midDiag.morphProgress).toBeGreaterThan(0.4);
    expect(sys.getCoreHandoffPresence()).toBeGreaterThan(0.75);
    expect(sys.points.visible).toBe(true);

    // Snapshot integration & redaction verification
    const snapInput: AegisRuntimeSnapshotInput = {
      capturedAtIso: '2026-12-13T08:30:00.000Z',
      uptimeMs: 4200,
      demoActive: false,
      demoSandboxActive: false,
      presentationActive: false,
      vaultConfigured: true,
      providerMode: 'SANDBOX',
      viewport: { width: 1440, height: 900, devicePixelRatio: 1, documentHidden: false },
      system: {
        state: 'STANDBY',
        theme: 'DOOMSDAY',
        focusMode: false,
        gfxMode: 'ECO',
        mood: 'CALM',
        focusTopic: 'HOLO_TEST',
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
        camPos: [0, 0.5, 5.1],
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
        turnGenId: 1
      },
      telemetry: {
        httpStatus: 200,
        modelVersion: 'aegis-sandbox-v4.9',
        ttfbMs: 24,
        lastDeltaMs: 12,
        tokPerSec: 64,
        tokens: { prompt: 10, thoughts: 20, output: 30 },
        signatureBytes: 0,
        exposure: 0.98,
        bloomThreshold: 0.68,
        corePulseActive: false,
        kineticActiveStreams: 0
      },
      hologram: {
        ...midDiag,
        label: 'CREST ?key=AIzaSySecretKey1234567890'
      },
      recentEvents: []
    };

    const sanitized = buildSanitizedRuntimeSnapshot(snapInput);
    expect(sanitized.hologram).toEqual({
      active: true,
      mode: 'primitives',
      label: 'CREST ?key=[REDACTED]',
      particleCount: HOLOGRAM_POOL_ECO,
      morphProgress: midDiag.morphProgress
    });

    // Reset smoothly dissolves hologram back to Sovereign Core
    expect(sys.resetToSovereignCore()).toBe(true);
    for (let i = 0; i < 40; i++) {
      sys.update({ ...baseUpdate, elapsedTime: 2 + i * 0.05 });
    }
    expect(sys.isActive()).toBe(false);
    expect(sys.points.visible).toBe(false);
    expect(sys.getCoreHandoffPresence()).toBeLessThan(0.05);
    expect(sys.getDiagnostics()).toEqual({
      active: false,
      mode: 'idle',
      label: 'SOVEREIGN CORE',
      particleCount: HOLOGRAM_POOL_ECO,
      morphProgress: 0
    });

    sys.dispose();
  });
});

describe('hologram GLSL shader NaN & portability guards', () => {
  it('guards morphBell against float32 sin(pi) < 0 and pow(0, y) NaN in vertex shader', () => {
    expect(HOLOGRAM_PARTICLE_VERT).toContain('max(0.0, sin(easeT * 3.14159265))');
    expect(HOLOGRAM_PARTICLE_VERT).toMatch(/morphBell\s*>\s*1e-5\s*\?\s*pow\(morphBell,\s*1\.15\)\s*:\s*0\.0/);
    expect(HOLOGRAM_PARTICLE_VERT).not.toMatch(/pow\(\s*sin\s*\(/);
    expect(HOLOGRAM_PARTICLE_VERT).not.toMatch(/float\s+bellSharp\s*=\s*pow\(\s*morphBell\s*,/);

    // Verify float32 sin(pi) behavior that caused settled vertex NaN unguarded
    const pi32 = Math.fround(3.14159265);
    expect(Math.sin(pi32)).toBeLessThan(0);
    expect(Number.isNaN(Math.pow(Math.sin(pi32), 1.15))).toBe(true);

    const evalGuardedBell = (easeT: number): number => {
      const arg = Math.fround(Math.fround(easeT) * pi32);
      const morphBell = Math.max(0, Math.fround(Math.sin(arg)));
      return morphBell > 1e-5 ? Math.pow(morphBell, 1.15) : 0;
    };

    expect(evalGuardedBell(0)).toBe(0);
    expect(evalGuardedBell(1)).toBe(0);
    expect(evalGuardedBell(0.5)).toBeCloseTo(1, 5);
  });

  it('uses monotonic smoothstep bounds, guarded pow, and legible gl_PointSize clamps in shaders', () => {
    expect(HOLOGRAM_PARTICLE_FRAG).toContain('smoothstep(0.0, 0.5, dist)');
    expect(HOLOGRAM_PARTICLE_FRAG).toContain('smoothstep(0.0, 0.22, dist)');
    expect(HOLOGRAM_PARTICLE_FRAG).not.toMatch(/smoothstep\(\s*0\.5\s*,\s*0\.0\s*,/);
    expect(HOLOGRAM_PARTICLE_FRAG).not.toMatch(/smoothstep\(\s*0\.22\s*,\s*0\.0\s*,/);
    expect(HOLOGRAM_PARTICLE_FRAG).toMatch(/edgeMask\s*>\s*1e-5\s*\?\s*pow\(edgeMask,\s*2\.05\)\s*:\s*0\.0/);

    const clampMatch = HOLOGRAM_PARTICLE_VERT.match(
      /gl_PointSize\s*=\s*clamp\([^;\n]+,\s*([0-9.]+)\s*,\s*([0-9.]+)\s*\);/
    );
    expect(clampMatch).not.toBeNull();
    const minPx = Number(clampMatch![1]);
    const maxPx = Number(clampMatch![2]);
    expect(minPx).toBeGreaterThanOrEqual(1.5);
    expect(maxPx).toBeLessThanOrEqual(8.0);
  });
});
