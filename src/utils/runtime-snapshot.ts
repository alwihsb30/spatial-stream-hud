import type {
  CoreMood,
  GfxMode,
  HandControlDiagnosticsSnapshot,
  HologramDiagnosticsSnapshot,
  OrbitalNodeId,
  PodZone,
  ProviderMode,
  SystemState,
  ThemeId,
  ThinkingLevel,
  ThinkingMode
} from '../types/protocol';
import type { CoreKineticGesture } from '../gl/core-kinetics';
import type { DirectorTarget, PacingGear } from '../ui/camera-director';

export interface CoreKineticsSnapshot {
  lastGesture: CoreKineticGesture;
  flywheelSpeed: number;
  overchargeLevel: number;
  sonarActive: boolean;
  sonarProgress: number;
  sonarCooldownRemainingMs: number;
  gestureCounts: Record<Exclude<CoreKineticGesture, 'NONE'>, number>;
}

export type RuntimeEventKind = 'STATE' | 'MODE' | 'POD' | 'DIRECTOR' | 'ERROR';

export interface RuntimeEventEntry {
  seq: number;
  tsIso: string;
  elapsedMs: number;
  kind: RuntimeEventKind;
  summary: string;
}

export const MAX_RUNTIME_EVENTS = 24;

export interface AegisRuntimeSnapshotInput {
  capturedAtIso: string;
  uptimeMs: number;
  demoActive: boolean;
  demoSandboxActive: boolean;
  presentationActive: boolean;
  vaultConfigured: boolean;
  providerMode?: ProviderMode;
  viewport: {
    width: number;
    height: number;
    devicePixelRatio: number;
    documentHidden: boolean;
  };
  system: {
    state: SystemState;
    theme: ThemeId;
    focusMode?: boolean;
    gfxMode: GfxMode;
    mood: CoreMood;
    focusTopic: string;
    audio: {
      sfxMuted: boolean;
      vocalOutEnabled: boolean;
      ttsSpeaking: boolean;
      micActive: boolean;
    };
    kernel: {
      personaId: string;
      temperature: number;
      thinkingMode: ThinkingMode;
      thinkingLevel: ThinkingLevel;
      thinkingBudget: number;
    };
  };
  camera: {
    focusedNodeId: OrbitalNodeId | null;
    hasActiveSatelliteFocus: boolean;
    hasManualFocusDisplacement: boolean;
    cameraSettled: boolean;
    flightProgress: number;
    zoomRatio: number;
    fov: number;
    rackFocus: number;
    orbitalBrake: number;
    orbitYaw: number;
    orbitPitch: number;
    camPos: [number, number, number];
    camLook: [number, number, number];
    director: {
      target: DirectorTarget;
      zone: PodZone | null;
      gear: PacingGear;
      gearMultiplier: number;
      manualOverride: boolean;
      queuedSatellites: number;
      answerStaged: boolean;
    };
  };
  pod: {
    open: boolean;
    activeNodeId: OrbitalNodeId | null;
    displayedPaneId: OrbitalNodeId | null;
    zone: PodZone | 'NONE';
    dockSide: 'left' | 'right' | 'NONE';
    shellAnimState: string;
    pointerInside: boolean;
    interactionPaused: boolean;
    paneStreaming: boolean;
    autoBloomNodeId: OrbitalNodeId | null;
    lockedBrakeNodeId: OrbitalNodeId | null;
    stagedArtifactsCount: number;
    agentStepsCount: number;
    storedTurnsCount: number;
  };
  protocolRail: {
    active: boolean;
    fadedOut: boolean;
    drained: boolean;
    handshakeSeeded: boolean;
    handshakePhase: boolean;
    streamCompleted: boolean;
    queuedLines: number;
    queuedChars: number;
    renderedDomLines: number;
    currentCps: number;
    packetCount: number;
    turnGenId: number;
    anchor?: 'bottom-left';
    responsiveHidden?: boolean;
    commandBarClearancePx?: number | null;
    visibleLines?: readonly string[];
  };
  telemetry: {
    httpStatus: number;
    modelVersion: string;
    ttfbMs: number;
    lastDeltaMs: number;
    tokPerSec: number;
    tokens: {
      prompt: number;
      thoughts: number;
      output: number;
    };
    signatureBytes: number;
    exposure: number;
    bloomThreshold: number;
    corePulseActive: boolean;
    kineticActiveStreams: number;
  };
  coreKinetics?: CoreKineticsSnapshot;
  hologram?: HologramDiagnosticsSnapshot;
  handControl?: HandControlDiagnosticsSnapshot;
  recentEvents: readonly RuntimeEventEntry[];
}

export interface AegisRuntimeSnapshot {
  schemaVersion: 'aegis-runtime-snapshot/v1';
  capturedAt: string;
  uptimeMs: number;
  environment: {
    mode: 'DEMO_SANDBOX' | 'LIVE';
    providerMode: ProviderMode;
    demoActive: boolean;
    demoSandboxActive: boolean;
    presentationActive: boolean;
    vaultConfigured: boolean;
    viewport: {
      width: number;
      height: number;
      devicePixelRatio: number;
      documentHidden: boolean;
    };
  };
  system: {
    state: SystemState;
    theme: ThemeId;
    focusMode: boolean;
    gfxMode: GfxMode;
    mood: CoreMood;
    focusTopic: string;
    audio: AegisRuntimeSnapshotInput['system']['audio'];
    kernel: AegisRuntimeSnapshotInput['system']['kernel'];
  };
  camera: AegisRuntimeSnapshotInput['camera'];
  pod: AegisRuntimeSnapshotInput['pod'];
  protocolRail: {
    active: boolean;
    fadedOut: boolean;
    drained: boolean;
    handshakeSeeded: boolean;
    handshakePhase: boolean;
    streamCompleted: boolean;
    queuedLines: number;
    queuedChars: number;
    renderedDomLines: number;
    currentCps: number;
    packetCount: number;
    turnGenId: number;
    anchor: 'bottom-left';
    responsiveHidden: boolean;
    commandBarClearancePx: number | null;
    visibleLines: string[];
  };
  telemetry: AegisRuntimeSnapshotInput['telemetry'];
  coreKinetics?: CoreKineticsSnapshot;
  hologram?: HologramDiagnosticsSnapshot;
  handControl?: HandControlDiagnosticsSnapshot;
  recentEvents: RuntimeEventEntry[];
}

export interface SnapshotKeyEventLike {
  altKey: boolean;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  code?: string;
  key?: string;
}

export interface SnapshotShortcutContext {
  vaultModalOpen?: boolean;
  activeTagName?: string | null;
  activeInputType?: string | null;
  activeInputValueLength?: number;
  isContentEditable?: boolean;
}

const SAFE_TOKEN_METRIC_KEYS = new Set([
  'prompttokens',
  'thoughtstokens',
  'outputtokens',
  'totaltokens',
  'prompttokencount',
  'thoughtstokencount',
  'candidatestokencount',
  'totaltokencount',
  'tokpersec',
  'tokenvelocity'
]);

const SENSITIVE_KEY_PATTERN =
  /(api[-_]?key|x-goog-api-key|(?:local|custom|provider)[-_]?key|auth(?:orization|[-_]?header|[-_]?token)?|bearer|secret|password|credential|cookie|private[-_]?key|(?:^|[-_])token$|(?:access|refresh|id|session|user|api|client)[-_]?tokens?$)/i;

const BIOMETRIC_MEDIA_KEY_PATTERN =
  /(?:hand[-_]?|world[-_]?)?landmarks?|(?:hand[-_]?)?skeletons?|wireframe[-_]?(?:hands?|points?|coords?)|(?:hand|air|primary|secondary)[-_]?cursor|cursor[-_]?(?:pos|coords?|norm|points?)|(?:hand[-_]?|air[-_]?)?tether[-_]?(?:coords?|points?|anchor|pos|line)?|spatial[-_]?hands?|raw[-_]?hands?|hand[-_]?poses?|(?:^|[-_])pose$|palm[-_]?(?:anchor|center|coords?|pos|scale|normal|vec|xyz)|(?:^|[-_])quat(?:ernion)?s?$|(?:^|[-_])joints?$|(?:^|[-_])wrist(?:pos)?$|pinch[-_]?(?:pos|ratio|coords?)|grab[-_]?ratio|handedness|camera[-_]?frame|raw[-_]?frame|video[-_]?stream|image[-_]?bitmap|biometric/i;

export function isSensitiveFieldKey(key: string): boolean {
  const normalized = key.trim().toLowerCase();
  if (!normalized || SAFE_TOKEN_METRIC_KEYS.has(normalized)) return false;
  return SENSITIVE_KEY_PATTERN.test(key) || BIOMETRIC_MEDIA_KEY_PATTERN.test(key);
}

export function sanitizeDiagnosticString(input: string): string {
  return input
    .replace(/([a-z][a-z0-9+.-]*:\/\/)[^@\s/]+@/gi, '$1[REDACTED]@')
    .replace(
      /([?&](?:api[_-]?key|key|access[_-]?token|auth[_-]?token|token|secret|password|signature)=)[^&\s#"']+/gi,
      '$1[REDACTED]'
    )
    .replace(/\bAIza[0-9A-Za-z\-_]{16,}\b/g, '[REDACTED_API_KEY]')
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]{8,}=*/gi, '$1 [REDACTED]')
    .replace(/\b(?:sk-[A-Za-z0-9\-_]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|ya29\.[A-Za-z0-9\-._]+)\b/g, '[REDACTED_TOKEN]')
    .replace(
      /\b(x-goog-api-key|authorization|api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|password|secret)\s*([:=])\s*([^\s,;'"}\]]+)/gi,
      '$1$2 [REDACTED]'
    );
}

export function sanitizeSnapshotData<T>(value: T): T {
  if (typeof value === 'string') {
    return sanitizeDiagnosticString(value) as T;
  }
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : 0) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeSnapshotData(item)) as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (isSensitiveFieldKey(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeSnapshotData(val);
      }
    }
    return out as T;
  }
  return value;
}

export function pushBoundedRuntimeEvent(
  buffer: RuntimeEventEntry[],
  entry: Omit<RuntimeEventEntry, 'summary'> & { summary: string },
  maxEntries = MAX_RUNTIME_EVENTS
): RuntimeEventEntry[] {
  const safeMax = Math.max(1, Math.floor(maxEntries));
  const cleanSummary = sanitizeDiagnosticString(entry.summary)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
  buffer.push({
    seq: entry.seq,
    tsIso: entry.tsIso,
    elapsedMs: Number.isFinite(entry.elapsedMs) ? Math.max(0, Math.round(entry.elapsedMs)) : 0,
    kind: entry.kind,
    summary: cleanSummary
  });
  if (buffer.length > safeMax) {
    buffer.splice(0, buffer.length - safeMax);
  }
  return buffer;
}

function roundTo(val: number, digits: number): number {
  if (!Number.isFinite(val)) return 0;
  return Number(val.toFixed(digits));
}

export function buildSanitizedRuntimeSnapshot(
  input: AegisRuntimeSnapshotInput
): AegisRuntimeSnapshot {
  const isDemo = Boolean(input.demoActive || input.demoSandboxActive);
  const providerMode: ProviderMode = input.providerMode ?? (isDemo ? 'SANDBOX' : 'GEMINI');
  const rawSnapshot: AegisRuntimeSnapshot = {
    schemaVersion: 'aegis-runtime-snapshot/v1',
    capturedAt: input.capturedAtIso,
    uptimeMs: Math.max(0, Math.round(Number.isFinite(input.uptimeMs) ? input.uptimeMs : 0)),
    environment: {
      mode: isDemo ? 'DEMO_SANDBOX' : 'LIVE',
      providerMode,
      demoActive: Boolean(input.demoActive),
      demoSandboxActive: Boolean(input.demoSandboxActive),
      presentationActive: Boolean(input.presentationActive),
      vaultConfigured: Boolean(input.vaultConfigured),
      viewport: {
        width: Math.max(1, Math.round(input.viewport.width)),
        height: Math.max(1, Math.round(input.viewport.height)),
        devicePixelRatio: roundTo(input.viewport.devicePixelRatio, 2),
        documentHidden: Boolean(input.viewport.documentHidden)
      }
    },
    system: {
      state: input.system.state,
      theme: input.system.theme,
      focusMode: Boolean(input.system.focusMode),
      gfxMode: input.system.gfxMode,
      mood: input.system.mood,
      focusTopic: input.system.focusTopic,
      audio: {
        sfxMuted: Boolean(input.system.audio.sfxMuted),
        vocalOutEnabled: Boolean(input.system.audio.vocalOutEnabled),
        ttsSpeaking: Boolean(input.system.audio.ttsSpeaking),
        micActive: Boolean(input.system.audio.micActive)
      },
      kernel: {
        personaId: input.system.kernel.personaId,
        temperature: roundTo(input.system.kernel.temperature, 2),
        thinkingMode: input.system.kernel.thinkingMode,
        thinkingLevel: input.system.kernel.thinkingLevel,
        thinkingBudget: Math.max(0, Math.round(input.system.kernel.thinkingBudget))
      }
    },
    camera: {
      focusedNodeId: input.camera.focusedNodeId,
      hasActiveSatelliteFocus: Boolean(input.camera.hasActiveSatelliteFocus),
      hasManualFocusDisplacement: Boolean(input.camera.hasManualFocusDisplacement),
      cameraSettled: Boolean(input.camera.cameraSettled),
      flightProgress: roundTo(input.camera.flightProgress, 3),
      zoomRatio: roundTo(input.camera.zoomRatio, 3),
      fov: roundTo(input.camera.fov, 2),
      rackFocus: roundTo(input.camera.rackFocus, 2),
      orbitalBrake: roundTo(input.camera.orbitalBrake, 2),
      orbitYaw: roundTo(input.camera.orbitYaw, 3),
      orbitPitch: roundTo(input.camera.orbitPitch, 3),
      camPos: [
        roundTo(input.camera.camPos[0], 2),
        roundTo(input.camera.camPos[1], 2),
        roundTo(input.camera.camPos[2], 2)
      ],
      camLook: [
        roundTo(input.camera.camLook[0], 2),
        roundTo(input.camera.camLook[1], 2),
        roundTo(input.camera.camLook[2], 2)
      ],
      director: {
        target: input.camera.director.target,
        zone: input.camera.director.zone,
        gear: input.camera.director.gear,
        gearMultiplier: roundTo(input.camera.director.gearMultiplier, 2),
        manualOverride: Boolean(input.camera.director.manualOverride),
        queuedSatellites: Math.max(0, Math.round(input.camera.director.queuedSatellites)),
        answerStaged: Boolean(input.camera.director.answerStaged)
      }
    },
    pod: {
      open: Boolean(input.pod.open),
      activeNodeId: input.pod.activeNodeId,
      displayedPaneId: input.pod.displayedPaneId,
      zone: input.pod.zone,
      dockSide: input.pod.dockSide,
      shellAnimState: input.pod.shellAnimState,
      pointerInside: Boolean(input.pod.pointerInside),
      interactionPaused: Boolean(input.pod.interactionPaused),
      paneStreaming: Boolean(input.pod.paneStreaming),
      autoBloomNodeId: input.pod.autoBloomNodeId,
      lockedBrakeNodeId: input.pod.lockedBrakeNodeId,
      stagedArtifactsCount: Math.max(0, Math.round(input.pod.stagedArtifactsCount)),
      agentStepsCount: Math.max(0, Math.round(input.pod.agentStepsCount)),
      storedTurnsCount: Math.max(0, Math.round(input.pod.storedTurnsCount))
    },
    protocolRail: {
      active: Boolean(input.protocolRail.active),
      fadedOut: Boolean(input.protocolRail.fadedOut),
      drained: Boolean(input.protocolRail.drained),
      handshakeSeeded: Boolean(input.protocolRail.handshakeSeeded),
      handshakePhase: Boolean(input.protocolRail.handshakePhase),
      streamCompleted: Boolean(input.protocolRail.streamCompleted),
      queuedLines: Math.max(0, Math.round(input.protocolRail.queuedLines)),
      queuedChars: Math.max(0, Math.round(input.protocolRail.queuedChars)),
      renderedDomLines: Math.max(0, Math.round(input.protocolRail.renderedDomLines)),
      currentCps: roundTo(input.protocolRail.currentCps, 1),
      packetCount: Math.max(0, Math.round(input.protocolRail.packetCount)),
      turnGenId: Math.max(0, Math.round(input.protocolRail.turnGenId)),
      anchor: input.protocolRail.anchor ?? 'bottom-left',
      responsiveHidden: Boolean(input.protocolRail.responsiveHidden),
      commandBarClearancePx:
        typeof input.protocolRail.commandBarClearancePx === 'number' &&
        Number.isFinite(input.protocolRail.commandBarClearancePx)
          ? Math.round(input.protocolRail.commandBarClearancePx)
          : null,
      visibleLines: Array.isArray(input.protocolRail.visibleLines)
        ? input.protocolRail.visibleLines.slice(-4).map((line) => String(line))
        : []
    },
    telemetry: {
      httpStatus: Math.round(input.telemetry.httpStatus),
      modelVersion: input.telemetry.modelVersion,
      ttfbMs: Math.max(0, Math.round(input.telemetry.ttfbMs)),
      lastDeltaMs: Math.max(0, Math.round(input.telemetry.lastDeltaMs)),
      tokPerSec: roundTo(input.telemetry.tokPerSec, 1),
      tokens: {
        prompt: Math.max(0, Math.round(input.telemetry.tokens.prompt)),
        thoughts: Math.max(0, Math.round(input.telemetry.tokens.thoughts)),
        output: Math.max(0, Math.round(input.telemetry.tokens.output))
      },
      signatureBytes: Math.max(0, Math.round(input.telemetry.signatureBytes)),
      exposure: roundTo(input.telemetry.exposure, 2),
      bloomThreshold: roundTo(input.telemetry.bloomThreshold, 2),
      corePulseActive: Boolean(input.telemetry.corePulseActive),
      kineticActiveStreams: Math.max(0, Math.round(input.telemetry.kineticActiveStreams))
    },
    ...(input.coreKinetics
      ? {
          coreKinetics: {
            lastGesture: input.coreKinetics.lastGesture,
            flywheelSpeed: roundTo(input.coreKinetics.flywheelSpeed, 2),
            overchargeLevel: roundTo(input.coreKinetics.overchargeLevel, 2),
            sonarActive: Boolean(input.coreKinetics.sonarActive),
            sonarProgress: roundTo(input.coreKinetics.sonarProgress, 2),
            sonarCooldownRemainingMs: Math.max(
              0,
              Math.round(input.coreKinetics.sonarCooldownRemainingMs)
            ),
            gestureCounts: {
              INERTIA_SPIN: Math.max(0, Math.round(input.coreKinetics.gestureCounts.INERTIA_SPIN)),
              SONAR_SWEEP: Math.max(0, Math.round(input.coreKinetics.gestureCounts.SONAR_SWEEP)),
              IRIS_OVERCHARGE: Math.max(
                0,
                Math.round(input.coreKinetics.gestureCounts.IRIS_OVERCHARGE)
              ),
              MAGNETIC_BRAKE: Math.max(
                0,
                Math.round(input.coreKinetics.gestureCounts.MAGNETIC_BRAKE)
              ),
              RESONANCE_TAP: Math.max(0, Math.round(input.coreKinetics.gestureCounts.RESONANCE_TAP))
            }
          }
        }
      : {}),
    ...(input.hologram
      ? {
          hologram: {
            active: Boolean(input.hologram.active),
            mode: input.hologram.mode,
            label: String(input.hologram.label || 'SOVEREIGN CORE').slice(0, 64),
            particleCount: Math.max(0, Math.round(input.hologram.particleCount)),
            morphProgress: roundTo(
              Math.max(0, Math.min(1, input.hologram.morphProgress)),
              3
            )
          }
        }
      : {}),
    ...(input.handControl
      ? {
          handControl: {
            enabled: Boolean(input.handControl.enabled),
            status: input.handControl.status,
            fpsCap: Math.max(
              15,
              Math.min(
                60,
                Math.round(
                  Number.isFinite(input.handControl.fpsCap) ? input.handControl.fpsCap : 24
                )
              )
            ),
            resolution: String(input.handControl.resolution || '256x192').slice(0, 24),
            activeGesture: input.handControl.activeGesture,
            viewLocked: Boolean(input.handControl.viewLocked),
            dwellProgress: roundTo(
              Math.max(
                0,
                Math.min(
                  1,
                  Number.isFinite(input.handControl.dwellProgress)
                    ? input.handControl.dwellProgress
                    : 0
                )
              ),
              3
            ),
            fallbackReason: input.handControl.fallbackReason
              ? String(input.handControl.fallbackReason).slice(0, 96)
              : null,
            ...(input.handControl.numHands !== undefined
              ? { numHands: input.handControl.numHands === 2 ? (2 as const) : (1 as const) }
              : {}),
            ...(input.handControl.activeDelegate !== undefined
              ? {
                  activeDelegate:
                    input.handControl.activeDelegate === 'GPU' ||
                    input.handControl.activeDelegate === 'CPU'
                      ? input.handControl.activeDelegate
                      : null
                }
              : {}),
            ...(input.handControl.transport !== undefined
              ? {
                  transport:
                    input.handControl.transport === 'BROWSER_WASM'
                      ? ('BROWSER_WASM' as const)
                      : ('NATIVE_WS' as const)
                }
              : {}),
            ...(input.handControl.wsConnected !== undefined
              ? { wsConnected: Boolean(input.handControl.wsConnected) }
              : {}),
            ...(input.handControl.wsRttMs !== undefined
              ? {
                  wsRttMs:
                    input.handControl.wsRttMs !== null &&
                    Number.isFinite(input.handControl.wsRttMs)
                      ? roundTo(Math.max(0, input.handControl.wsRttMs), 1)
                      : null
                }
              : {}),
            ...(input.handControl.perf
              ? {
                  perf: {
                    activeDelegate:
                      input.handControl.perf.activeDelegate === 'GPU' ||
                      input.handControl.perf.activeDelegate === 'CPU'
                        ? input.handControl.perf.activeDelegate
                        : null,
                    numHands:
                      input.handControl.perf.numHands === 2 ? (2 as const) : (1 as const),
                    inferenceMsP50: roundTo(
                      Math.max(0, input.handControl.perf.inferenceMsP50),
                      1
                    ),
                    inferenceMsP95: roundTo(
                      Math.max(0, input.handControl.perf.inferenceMsP95),
                      1
                    ),
                    workerHz: roundTo(Math.max(0, input.handControl.perf.workerHz), 1),
                    rafDtP95: roundTo(Math.max(0, input.handControl.perf.rafDtP95), 1),
                    rejectCount: Math.max(
                      0,
                      Math.round(
                        Number.isFinite(input.handControl.perf.rejectCount)
                          ? input.handControl.perf.rejectCount
                          : 0
                      )
                    )
                  }
                }
              : {})
          }
        }
      : {}),
    recentEvents: input.recentEvents.slice(-MAX_RUNTIME_EVENTS).map((ev) => ({
      seq: ev.seq,
      tsIso: ev.tsIso,
      elapsedMs: ev.elapsedMs,
      kind: ev.kind,
      summary: ev.summary
    }))
  };

  return sanitizeSnapshotData(rawSnapshot);
}

export function shouldTriggerSnapshotShortcut(
  ev: SnapshotKeyEventLike,
  context?: SnapshotShortcutContext
): boolean {
  if (!ev.altKey || !ev.shiftKey || ev.ctrlKey || ev.metaKey) return false;
  if (ev.repeat || ev.isComposing) return false;

  const isKeyD =
    ev.code === 'KeyD' || (typeof ev.key === 'string' && ev.key.toLowerCase() === 'd');
  if (!isKeyD) return false;

  if (context?.vaultModalOpen) return false;
  if (context?.isContentEditable) return false;
  if (context?.activeInputType?.toLowerCase() === 'password') return false;

  const tag = context?.activeTagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'SELECT') return false;
  if (tag === 'TEXTAREA' && (context?.activeInputValueLength ?? 0) > 0) return false;

  return true;
}
