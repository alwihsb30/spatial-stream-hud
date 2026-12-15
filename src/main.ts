import './styles/themes.css';
import './styles/layout.css';
import './styles/hud-components.css';

import { type CoreProjectionSnapshot, NeuralCoreScene, type ProjectedCallout } from './gl/NeuralCoreScene';
import { CORE_KINETIC_CONSTANTS, CoreKineticController } from './gl/core-kinetics';
import {
  generateHologramPointCloud,
  HOLOGRAM_PRESET_IDS,
  HOLOGRAM_PRESET_REGISTRY,
  ParametricHologramWorkerClient,
  parseMorphSlashArg,
  ValidatedMorphCommand,
  validateMorphHologramArgs
} from './gl/hologram-generators';
import { audioEngine } from './services/audio-engine';
import {
  buildDemoChunks,
  DEMO_ARTIFACT_MANIFEST_JSON,
  DEMO_ARTIFACT_PATCH_TS,
  DEMO_COGNITION_TEXT,
  DEMO_DIRECTIVE,
  DEMO_MEMORY_RECAP_SUMMARY,
  DEMO_SPEECH,
  DEMO_THOUGHT_SIGNATURE,
  DEMO_TOOL_STEPS,
  DEMO_UPLINK_RX_PAYLOAD,
  DEMO_UPLINK_TX_PAYLOAD,
  StreamChunkStep
} from './services/demo-script';
import { OpticalLinkController, serializeStagedMedia } from './services/optical-link';
import { HandControlController } from './services/hand-control';
import {
  buildGeminiContents,
  clearSessionTurns,
  createSession,
  deleteTurn,
  getSessionTurns,
  listSessions,
  saveTurn,
  searchVaultMemory
} from './services/vault-db';
import {
  AgentStepTrace,
  AgentToolName,
  CoreMood,
  GfxMode,
  HandControlDiagnosticsSnapshot,
  HandControlStatus,
  HandPerfTelemetrySummary,
  OrbitalArtifact,
  OrbitalNodeId,
  PERSONA_PRESETS,
  PodZone,
  ProviderMode,
  resolveUnifiedPalette,
  SessionRecord,
  StagedMedia,
  SystemState,
  ThemeId,
  ThinkingLevel,
  TurnRecord,
  UnifiedPalette,
  WiretapPacket,
  WorkerInMessage,
  WorkerOutMessage
} from './types/protocol';
import { CinematicDirector, PacingGear } from './ui/camera-director';
import { CorePulseWordController } from './ui/core-pulse-word';
import { kineticText } from './ui/kinetic-text';
import { LiveTurnHandle, type PodSpatialSnapshot, ReadoutView } from './ui/readout-view';
import { flushSmartScrollFrame } from './ui/smart-scroll';
import { TactileHudController } from './ui/tactile-hud';
import { VisorFxController } from './ui/visor-fx';
import { KernelValues, RadialAction, WingsController } from './ui/wings-controller';
import {
  canTriggerHandToggleClick,
  computeRigidPalmAnchor,
  type CursorFreezeState,
  cycleHologramPreset,
  cycleOrbitalNode,
  HAND_CAPTURE_RESOLUTION,
  HAND_CURSOR_ACTIVE_BOUNDS,
  HAND_DEFAULT_FPS_CAP,
  HAND_FINGERTIP_INDICES,
  HAND_ORBITAL_NODE_ORDER,
  HAND_PINCH_INTERACTION_THRESHOLDS,
  HAND_SKELETON_CONNECTIONS,
  HandCursorStabilizer,
  type HandGestureFrame,
  type HandTrackingTelemetry,
  type OrbitalMagnetCandidate,
  PinchInteractionClassifier,
  type PinchInteractionPhase,
  resolveFistAction,
  resolveHandGlobeFeedFrame,
  selectOrbitalMagneticTarget,
  SensorDisplayFollower2D,
  shouldTriggerFistTtsInterrupt,
  shouldTriggerHandShortcut
} from './utils/hand-gestures';
import {
  SpatialFlightController,
  type SpatialFlightManeuver,
  shouldTriggerMouseTakeover
} from './utils/spatial-flight';
import { isLoopbackWsUrl, type SpatialHandFrameMessage } from './utils/spatial-protocol';
import {
  buildInteractiveSandboxReply,
  DEFAULT_LOCAL_BASE_URL,
  DEFAULT_LOCAL_MODEL,
  isValidHttpEndpointUrl,
  normalizeLocalOpenAIBaseUrl
} from './utils/local-ai-protocol';
import {
  AegisRuntimeSnapshot,
  buildSanitizedRuntimeSnapshot,
  pushBoundedRuntimeEvent,
  RuntimeEventEntry,
  shouldTriggerSnapshotShortcut
} from './utils/runtime-snapshot';
import { renderArtifactSafe } from './utils/safe-markdown';
import {
  appendSpatialVoiceContextToSystemInstruction,
  buildSpatialVoiceContext,
  type SpatialVoiceContextResult,
  type SpatialVoiceSource
} from './utils/spatial-voice-context';
import {
  getThemeShortCode,
  isValidThemeId,
  parseThemeAlias,
  resolveCommandChromeCopy,
  resolveMoodLabel,
  resolveNodeLabels,
  resolveSystemStateLabel,
  shouldTriggerFocusShortcut,
  THEME_ORDER
} from './utils/theme-workspace';

declare global {
  interface Window {
    __AEGIS_DIAG__?: () => Record<string, unknown>;
    __AEGIS_HAND_PERF__?: () => HandPerfTelemetrySummary;
  }
}

const API_KEY_STORAGE = 'aegis_mk85_api_key';
const LOCAL_API_KEY_STORAGE = 'aegis_mk85_local_api_key';
const PROVIDER_CFG_STORAGE = 'aegis_mk85_provider_cfg_v1';
const FOCUS_MODE_STORAGE = 'aegis_mk85_focus_mode';
const THEME_STORAGE = 'aegis_mk85_theme';
const GFX_STORAGE = 'aegis_mk85_gfx';
const KERNEL_STORAGE = 'aegis_mk85_cfg_v3';

function resolveThoughtTokenCount(
  reportedCount: number | undefined,
  thoughtText: string,
  _hasNativeThought = true
): number {
  if ((reportedCount ?? 0) > 0) return reportedCount!;
  if (thoughtText.trim().length > 0) {
    return Math.max(1, Math.ceil(thoughtText.length / 4));
  }
  return Math.max(0, reportedCount ?? 0);
}

interface SlashCommandDef {
  cmd: string;
  usage: string;
  desc: string;
}

const SLASH_COMMANDS: SlashCommandDef[] = [
  { cmd: '/help', usage: '/help', desc: 'Display AEGIS MK-85 tactical command matrix' },
  { cmd: '/clear', usage: '/clear', desc: 'Purge all turns in active session' },
  { cmd: '/new', usage: '/new [title]', desc: 'Create new persistent IndexedDB session' },
  { cmd: '/core', usage: '/core', desc: 'Return to unobstructed 3D Reactor Core view' },
  {
    cmd: '/morph',
    usage: '/morph <dna|mobius|latveria_crest|atom|torus_knot|reset>',
    desc: 'Morph 3D GPU particle orb into holographic projection or reset Core'
  },
  {
    cmd: '/hands',
    usage: '/hands [on|off|native|browser|1hand|2hand|lock|unlock|reset]',
    desc: 'Toggle keyboardless hand tracking (native WS daemon default or /hands browser fallback)'
  },
  { cmd: '/ping', usage: '/ping', desc: 'Emit 360° Radar Sonar Ping' },
  { cmd: '/boot', usage: '/boot', desc: 'Replay Cold-Boot Visor Ignition Sequence' },
  { cmd: '/gfx', usage: '/gfx [overdrive|eco]', desc: 'Switch WebGL2 particle & bloom tier' },
  {
    cmd: '/theme',
    usage: '/theme [obsidian|stark|blackops|doomsday|classroom]',
    desc: 'Switch HUD & GLSL palette preset'
  },
  { cmd: '/focus', usage: '/focus [on|off]', desc: 'Toggle Focus / Workspace reading mode (Alt+Shift+F)' },
  { cmd: '/provider', usage: '/provider [gemini|ollama|sandbox]', desc: 'Switch Cloud, Local AI, or Sandbox' },
  { cmd: '/sandbox', usage: '/sandbox', desc: 'Switch immediately to isolated Zero-Key Sandbox' },
  { cmd: '/temp', usage: '/temp <0.0-2.0>', desc: 'Set generation temperature' },
  { cmd: '/think', usage: '/think <minimal|low|medium|high|0-8192>', desc: 'Set thinking engine' },
  { cmd: '/persona', usage: '/persona <architect|researcher|coder|raw>', desc: 'Switch system persona' },
  { cmd: '/key', usage: '/key', desc: 'Open Security Vault & Local AI Settings' },
  { cmd: '/export', usage: '/export [md|json]', desc: 'Download active session dossier' },
  {
    cmd: '/demo',
    usage: '/demo',
    desc: 'Run autonomous 3D Camera Director & Core kinetic pulse word demo'
  }
];

const THINK_ORDER: ThinkingLevel[] = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'];

interface HandResolvedHitTarget {
  key: string;
  kind: 'NODE' | 'BUTTON';
  label: string;
  nodeId?: OrbitalNodeId;
  el?: HTMLElement;
  isHandToggle?: boolean;
}

interface CachedHudHitTarget {
  key: string;
  label: string;
  el: HTMLElement;
  left: number;
  top: number;
  right: number;
  bottom: number;
  padPx: number;
  isHandToggle: boolean;
  requiresDirectorBar: boolean;
}

interface CachedPodRelHitTarget {
  key: string;
  label: string;
  el: HTMLElement;
  relLeft: number;
  relTop: number;
  width: number;
  height: number;
}

class AegisApp {
  private state: SystemState = 'BOOT_CHECK';
  private theme: ThemeId = 'OBSIDIAN_ARC';
  private gfxMode: GfxMode = 'OVERDRIVE';
  private providerMode: ProviderMode = 'SANDBOX';
  private modalProviderTab: ProviderMode = 'GEMINI';
  private localBaseUrl = DEFAULT_LOCAL_BASE_URL;
  private localModel = DEFAULT_LOCAL_MODEL;
  private focusMode = false;

  private core3D: NeuralCoreScene;
  private tactileHud: TactileHudController;
  private visorFx: VisorFxController;
  private opticalLink: OpticalLinkController;
  private director: CinematicDirector;
  private corePulse: CorePulseWordController;
  private readout: ReadoutView;
  private wings: WingsController;
  private worker: Worker;

  private sessions: SessionRecord[] = [];
  private activeSessionId = '';
  private activeTurns: TurnRecord[] = [];
  private stagedMedia: StagedMedia[] = [];

  private activeRequestId: string | null = null;
  private activeLiveTurn: LiveTurnHandle | null = null;
  private activeUserText = '';
  private activeMediaBlobs: { mimeType: string; blob: Blob; name: string }[] = [];
  private activeThoughtAccum = '';
  private activeAnswerAccum = '';
  private activeMood: CoreMood = 'CALM';
  private activeFocusTopic = 'STANDBY';
  private phaseLockPlayed = false;
  private openedCognitionForTurn = false;
  private cognitionStreamPreviewSet = false;
  private speechGateOpen = false;
  private gatedTtsBuffer = '';
  private gatedSpeechFlush = false;
  private presentationActive = false;
  private demoActive = false;
  private sandboxInteractiveActive = false;
  private pendingFallbackPrompt: string | null = null;
  private turnGenId = 0;
  private demoRunId = 0;
  private sandboxRunId = 0;
  private demoTimers: number[] = [];
  private sandboxTimers: number[] = [];
  private uplinkInitActive = false;
  private uplinkStartPerf = 0;
  private lastUplinkCounterTenths = -1;
  private requestDispatchedToWorker = false;

  private directorStatusBar = document.getElementById('director-status-bar')!;
  private cognitionGearPill = document.getElementById('cognition-gear-pill')!;
  private directorTargetLabel = document.getElementById('director-target-label')!;
  private skipTraceBtn = document.getElementById('btn-skip-trace') as HTMLButtonElement;

  // Authentic API Telemetry state for Orbital Satellites
  private liveHttpStatus = 0;
  private liveModelVersion = 'gemini-3.1-flash-lite';
  private livePromptTokens = 0;
  private liveThoughtsTokens = 0;
  private liveOutputTokens = 0;
  private liveSigBytes = 0;
  private liveSigPreview = '';
  private liveTtfbMs = 0;
  private liveLastDeltaMs = 0;
  private currentTokPerSec = 0;
  private lastTelemetrySyncKey = '';
  private lastDiagAttrKey = '';
  private lastDiagDiscreteKey = '';
  private lastVisorDiagFlushMs = -Infinity;
  private visorHudEl = document.getElementById('visor-hud')!;

  private commandInput = document.getElementById('command-input') as HTMLTextAreaElement;
  private cmdPromptPrefixEl = document.getElementById('command-prompt-prefix')!;
  private btnFocusMode = document.getElementById('btn-focus-mode') as HTMLButtonElement | null;
  private btnHandControl = document.getElementById('btn-hand-control') as HTMLButtonElement | null;
  private btnThemeCycle = document.getElementById('btn-theme-cycle') as HTMLButtonElement | null;
  private handHudIndicator = document.getElementById('hand-hud-indicator') as HTMLElement | null;
  private handHudStatus = document.getElementById('hand-hud-status') as HTMLElement | null;
  private handHudGesture = document.getElementById('hand-hud-gesture') as HTMLElement | null;
  private handHudSub = document.getElementById('hand-hud-sub') as HTMLElement | null;
  private handHudDwellArc = document.getElementById('hand-hud-dwell-arc') as SVGCircleElement | null;
  private handHudRadar = document.getElementById('hand-hud-radar') as HTMLElement | null;
  private handRadarCanvas = document.getElementById('hand-radar-canvas') as HTMLCanvasElement | null;
  private handRadarCtx: CanvasRenderingContext2D | null = null;
  private handRadarLabel = document.getElementById('hand-radar-label') as HTMLElement | null;
  private handRadarFrame = document.getElementById('hand-radar-frame') as HTMLElement | null;
  private handHudActions: HTMLElement | null = null;
  private btnHandTwoHand: HTMLButtonElement | null = null;
  private btnHandRecenter: HTMLButtonElement | null = null;
  private handAirCursor = document.getElementById('hand-air-cursor') as HTMLElement | null;
  private handAirCursorPinchRing = document.getElementById(
    'hand-air-cursor-pinch-ring'
  ) as SVGCircleElement | null;
  private handAirCursorDwellArc = document.getElementById(
    'hand-air-cursor-dwell-arc'
  ) as SVGCircleElement | null;
  private handAirCursorTag = document.getElementById('hand-air-cursor-tag') as HTMLElement | null;
  private handAirCursorSecondary = document.getElementById(
    'hand-air-cursor-secondary'
  ) as HTMLElement | null;
  private handAirSpanSvg = document.getElementById('hand-air-span-svg') as SVGSVGElement | null;
  private handAirSpanLine = document.getElementById('hand-air-span-line') as SVGLineElement | null;
  private handAirSpanLineCore = document.getElementById(
    'hand-air-span-line-core'
  ) as SVGLineElement | null;
  private handAirTetherAnchor: SVGCircleElement | null = null;
  private handAirSpanBadge = document.getElementById('hand-air-span-badge') as HTMLElement | null;
  private lastHandHudKey = '';
  private lastHandRadarLabel = '';
  private lastHandBtnStatus: HandControlStatus | null = null;
  private handFallbackDismissed = false;
  private lastLoggedHandStatus: HandControlStatus = 'OFF';
  private lastMajorHandStatus: HandControlStatus = 'OFF';
  private handFallbackHideTimer: number | null = null;
  private currentPalette: UnifiedPalette = resolveUnifiedPalette('OBSIDIAN_ARC', 'CALM');
  private handControl: HandControlController;
  private spatialFlight = new SpatialFlightController();
  private nativeSpatialManeuver: SpatialFlightManeuver = 'IDLE';
  private nativeSpatialDwellProgress = 0;
  private nativeSpatialHandsCount: 0 | 1 | 2 = 0;
  private nativeSpatialInside = false;

  // Ephemeral RAM-only hand cursor & radar state (never logged, never exported in Alt+Shift+D)
  private handLatestTelemetry: HandTrackingTelemetry = {
    handsDetected: 0,
    primaryCursor: null,
    secondaryCursor: null,
    pinchRatio: 0,
    rawPinchRatio: 1.2,
    prePinchActive: false,
    skeletons: []
  };
  private handLatestFrame: HandGestureFrame | null = null;
  private handPendingGlobeFrame: HandGestureFrame | null = null;
  private handPendingActionFrame: HandGestureFrame | null = null;
  private handSensorPacketSeq = 0;
  private handLastSensorTsMs = 0;
  private handRadarDirty = false;
  private lastHandRadarRenderMs = -Infinity;
  private handCursorStabilizer = new HandCursorStabilizer();
  private handSecondaryFollower = new SensorDisplayFollower2D();
  private handCursorFreezeState: CursorFreezeState = 'FREE';
  private handPrePinchRingActive = false;
  private handCursorFrozen = false;
  private handRenderShouldShow = false;
  private handRenderActiveGesture: HandGestureFrame['activeGesture'] = 'NONE';
  private handRenderHasSecondary = false;
  private lastCoreProjection: CoreProjectionSnapshot | null = null;
  private lastPodSnap: PodSpatialSnapshot | null = null;
  private lastHandCursorTransform = '';
  private lastHandPinchRingOpacity = '';
  private lastHandPinchRingTransform = '';
  private lastHandDwellOffset = '';
  private lastHandSecondaryTransform = '';
  private lastHandSpanMode: 'NONE' | 'SPREAD' | 'TETHER' = 'NONE';
  private lastHandSpanCoordsKey = '';
  private lastHandTetherAnchorVisible = false;
  private lastHandTetherAnchorKey = '';
  private lastHandSpanBadgeTransform = '';
  private handPinchClassifier = new PinchInteractionClassifier();
  private handPinchPhase: PinchInteractionPhase = 'IDLE';
  private handFistTtsLatched = false;
  private handDisplayX = window.innerWidth * 0.5;
  private handDisplayY = window.innerHeight * 0.5;
  private hand2DisplayX = window.innerWidth * 0.5;
  private hand2DisplayY = window.innerHeight * 0.5;
  private handCursorVisible = false;
  private handSecondaryVisible = false;
  private handMouseTakeoverUntilMs = 0;
  private lastRealMouseX = -1;
  private lastRealMouseY = -1;
  private handEnabledAtMs = 0;
  private lastHandHoverAudioMs = 0;
  private handClickFlashTimer: number | null = null;
  private handHitRefreshTimer: number | null = null;
  private lastAirCursorAttrKey = '';
  private lastAirSpanKey = '';
  private handHoveredTarget: HandResolvedHitTarget | null = null;
  private handHoveredEl: HTMLElement | null = null;
  private orbitalNodeButtons = new Map<OrbitalNodeId, HTMLButtonElement>();
  private cachedHudButtons: CachedHudHitTarget[] = [];
  private cachedPodButtonOffsets: CachedPodRelHitTarget[] = [];
  private opticalModalEl = document.getElementById('optical-modal');
  private turnInputFromVoice = false;
  private sendAbortBtn = document.getElementById('btn-send-abort') as HTMLButtonElement;
  private slashPopover = document.getElementById('slash-popover')!;
  private stagingStrip = document.getElementById('staging-strip')!;
  private statePill = document.getElementById('state-pill')!;
  private stateLabel = document.getElementById('state-label')!;
  private moodPill = document.getElementById('mood-pill')!;
  private cmdStatusLeft = document.getElementById('cmd-status-left')!;
  private cmdStatusRight = document.getElementById('cmd-status-right')!;
  private voiceToast = document.getElementById('voice-toast')!;
  private voiceBasePrefix = '';
  private voiceToastTimer: number | null = null;
  private runtimeEvents: RuntimeEventEntry[] = [];
  private runtimeEventSeq = 0;
  private snapshotStatusTimer: number | null = null;
  private snapshotStatusRestoreText: string | null = null;
  private snapshotStatusActiveText: string | null = null;

  private vaultModal = document.getElementById('vault-modal')!;
  private vaultInput = document.getElementById('vault-key-input') as HTMLInputElement;
  private vaultLocalUrlInput = document.getElementById('vault-local-url') as HTMLInputElement;
  private vaultLocalModelInput = document.getElementById('vault-local-model') as HTMLInputElement;
  private vaultLocalKeyInput = document.getElementById('vault-local-key') as HTMLInputElement;
  private vaultStatusText = document.getElementById('vault-status-text')!;

  private fftBins = new Uint8Array(64);
  private lastRafTime = performance.now();
  private pausedByVisibility = false;
  private viewportW = Math.max(1, window.innerWidth);
  private viewportH = Math.max(1, window.innerHeight);
  private slashIndex = 0;
  private suppressLineBreak = false;

  // Direct 3D Core Kinetic Gestures (Inertia Spin, Sonar Sweep, Iris Overcharge, Magnetic Brake, Resonance Tap)
  private coreKinetics = new CoreKineticController();
  private parametricWorker = new ParametricHologramWorkerClient();
  private hologramOpSeq = 0;
  private hologramQuickCycleIdx = 0;
  private coreHoldTimer: number | null = null;
  private coreCameraOrbiting = false;
  private lastCorePanX = 0;

  constructor() {
    localStorage.removeItem('aegis_mk85_kernel');
    localStorage.removeItem('aegis_mk85_kernel_v2');

    const canvas = document.getElementById('webgl-core') as HTMLCanvasElement;
    this.core3D = new NeuralCoreScene(canvas, (lost) => {
      this.cmdStatusLeft.textContent = lost
        ? 'GPU CONTEXT LOST // RECOVERING...'
        : 'GPU CONTEXT RESTORED';
    });

    this.corePulse = new CorePulseWordController();
    kineticText.setCharAdvanceHook((profile) => {
      const target = this.director.getCurrentTarget();
      const nodeTarget =
        target !== 'IDLE' && target !== 'CORE_SPEAK'
          ? target
          : this.readout?.getOpenNodeId() ?? 'CORE';
      const panX = this.visorFx ? this.visorFx.getNodePanX(nodeTarget) : 0;
      const isStateB = this.director.getGearState() === 'STATE_B';
      audioEngine.playDataStreamTick(
        panX,
        isStateB,
        profile === 'telemetry' ? 'telemetry' : 'prose'
      );
    });

    this.director = new CinematicDirector({
      onSignalDispatch: (from, to) => {
        const fromNode: OrbitalNodeId | 'CORE' =
          from === 'IDLE' || from === 'CORE_SPEAK' ? 'CORE' : from;
        const toNode: OrbitalNodeId | 'CORE' =
          to === 'IDLE' || to === 'CORE_SPEAK' ? 'CORE' : to;
        if (fromNode === toNode) return;
        const role =
          to === 'COGNITION'
            ? 'cognition'
            : to === 'AGENT_OPS'
              ? 'tool'
              : to === 'ARTIFACT_BAY'
                ? 'compile'
                : 'accent';
        this.core3D.launchSignalPulse(fromNode, toNode, role);
        const panFrom = this.visorFx ? this.visorFx.getNodePanX(fromNode) : 0;
        const panTo = this.visorFx ? this.visorFx.getNodePanX(toNode) : 0;
        audioEngine.playSignalTransit(panFrom, panTo, this.director.getGearState() === 'STATE_B');
      },
      onTargetChange: (target, zone, microText, profile, presentationWindowSec) => {
        this.core3D.setDirectorTarget(target, zone);

        if (target !== 'IDLE' && target !== 'CORE_SPEAK') {
          const activeZone: PodZone = zone ?? 'right-upper';
          this.core3D.triggerEnergyShockwaveRing(0.32, false, 0.48);
          audioEngine.playOrbitalFocusLock(this.visorFx.getNodePanX(target), false);

          this.visorFx.setAutoBloomNode(target);
          this.readout.openPod(target, { source: 'director', zone: activeZone });
          if (microText !== undefined) {
            this.readout.feedDirectorModuleStream(target, microText, profile ?? 'telemetry');
          }
          if (presentationWindowSec !== undefined) {
            this.readout.setPhaseRevealWindow(target, presentationWindowSec);
          }
          this.directorTargetLabel.textContent = `${target} · ${activeZone.toUpperCase()}`;
        } else if (target === 'CORE_SPEAK') {
          this.visorFx.setAutoBloomNode(null);
          this.readout.closePod({ source: 'director' });
          this.core3D.triggerEnergyShockwaveRing(0.32, false, 0.48);
          audioEngine.playOrbitalFocusLock(this.lastCorePanX, true);
          this.directorTargetLabel.textContent = 'CORE_SPEAK';
        } else {
          this.visorFx.setAutoBloomNode(null);
          if (!this.director.isManualOverride()) {
            this.readout.closePod({ source: 'director' });
          }
          this.directorTargetLabel.textContent = 'STANDBY';
        }
        this.syncDirectorStatusBar(
          this.director.getGearState(),
          this.director.getGearState() === 'STATE_B' ? 2.35 : 1.0
        );
      },
      onMicroTextUpdate: (nodeId, microText, profile) => {
        this.readout.feedDirectorModuleStream(nodeId, microText, profile ?? 'prose');
      },
      isTargetTextDone: (nodeId) => this.readout.isPaneStreamDone(nodeId),
      forceCompleteTargetText: (nodeId) => this.readout.forceCompletePaneStream(nodeId),
      onGearChange: (gear, multiplier) => {
        kineticText.setGearMultiplier(multiplier);
        this.core3D.setFastGear(gear === 'STATE_B');
        if (gear === 'STATE_B') {
          audioEngine.playOverdriveEngage();
        }
        this.syncDirectorStatusBar(gear, multiplier);
      },
      onPreSpeakImplosion: (level) => {
        this.core3D.setPreSpeakImplosion(level);
      },
      onManualOverride: () => {
        this.visorFx.setAutoBloomNode(null);
        this.core3D.releaseDirectorControl();
        this.syncDirectorStatusBar('IDLE', 1.0);
        this.syncPodTelemetryUI();
      },
      onManualSatelliteFocus: (nodeId, dockSide, zone) => {
        if (nodeId) {
          this.visorFx.setAutoBloomNode(null);
          this.core3D.setManualPodFocus(nodeId, dockSide, zone);
          audioEngine.playOrbitalFocusLock(this.visorFx.getNodePanX(nodeId), false);
        } else {
          this.core3D.resetCameraToDefault();
          audioEngine.playOrbitalFocusLock(this.lastCorePanX, true);
        }
        this.syncPodTelemetryUI();
      }
    });

    this.tactileHud = new TactileHudController(document.getElementById('hud-reticle')!);
    this.visorFx = new VisorFxController({
      onBootTriggerCore: () => this.core3D.triggerBootIgnition(),
      onKeystrokeSparkImpact: () => this.core3D.triggerKeystrokeImpulse(),
      onInterrogateSelection: (selectedText) => {
        this.commandInput.value = `Analyze and expand on this excerpt:\n"${selectedText}"\n\nFocus: `;
        this.resizeCommandInput();
        this.updateTxStatus();
        this.commandInput.focus();
        const rect = this.commandInput.getBoundingClientRect();
        this.visorFx.spawnKeystrokeSpark('⊕', rect.left + 80, rect.top + 10);
      },
      onOrbitalNodeClick: (nodeId) => {
        this.readout?.togglePod(nodeId);
      },
      onQuickOpenArtifact: () => {
        this.readout?.openPod('ARTIFACT_BAY');
      }
    });

    document.querySelectorAll<HTMLButtonElement>('.orbital-node[data-node-id]').forEach((btn) => {
      const id = btn.dataset.nodeId as OrbitalNodeId | undefined;
      if (id) {
        this.orbitalNodeButtons.set(id, btn);
      }
    });

    if (this.handRadarCanvas) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      this.handRadarCanvas.width = Math.round(148 * dpr);
      this.handRadarCanvas.height = Math.round(110 * dpr);
      const ctx = this.handRadarCanvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        this.handRadarCtx = ctx;
      }
    }

    if (this.handAirSpanSvg) {
      const anchor = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      anchor.setAttribute('class', 'hand-air-tether-anchor');
      anchor.setAttribute('r', '4.2');
      anchor.setAttribute('hidden', '');
      this.handAirSpanSvg.appendChild(anchor);
      this.handAirTetherAnchor = anchor;
    }

    if (this.handHudIndicator) {
      const actionsRow = document.createElement('div');
      actionsRow.className = 'hand-hud-actions';
      actionsRow.hidden = true;

      const twoHandBtn = document.createElement('button');
      twoHandBtn.type = 'button';
      twoHandBtn.id = 'btn-hand-twohand';
      twoHandBtn.className = 'hand-hud-twohand-btn';
      twoHandBtn.textContent = '[2-HAND]';
      twoHandBtn.title = 'Toggle 2-Hand Zoom / Pan / Tilt Exploration (/hands 2hand)';
      twoHandBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        audioEngine.unlock();
        audioEngine.playClickPulse();
        const nextHands = this.handControl.toggleTwoHandMode();
        this.logRuntimeEvent('MODE', `HAND_MODE -> ${nextHands === 2 ? '2-HAND' : '1-HAND'}`);
        this.showSnapshotStatusHint(
          nextHands === 2
            ? 'HANDS // 2-HAND EXPLORE ENABLED (ZOOM / PAN / TILT)'
            : 'HANDS // 1-HAND MODE (FAST CPU DEFAULT)'
        );
      });

      const recenterBtn = document.createElement('button');
      recenterBtn.type = 'button';
      recenterBtn.id = 'btn-hand-recenter';
      recenterBtn.className = 'hand-hud-recenter-btn';
      recenterBtn.textContent = '[RECENTER]';
      recenterBtn.title = 'Recenter 3D Globe & Stage Orientation (/hands reset)';
      recenterBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        this.recenterHandStage(true);
      });

      actionsRow.appendChild(twoHandBtn);
      actionsRow.appendChild(recenterBtn);
      this.handHudIndicator.appendChild(actionsRow);
      this.handHudActions = actionsRow;
      this.btnHandTwoHand = twoHandBtn;
      this.btnHandRecenter = recenterBtn;
    }

    this.opticalLink = new OpticalLinkController((media) => this.stageMedia(media));

    this.readout = new ReadoutView({
      onReExecTurn: (turn) => {
        this.commandInput.value = turn.userText;
        this.resizeCommandInput();
        this.updateTxStatus();
        void this.handleTransmit();
      },
      onPurgeTurn: (turnId) => {
        void this.purgeTurn(turnId);
      },
      onSelectSession: (id) => {
        void this.switchSession(id);
      },
      onNewSession: () => {
        void this.spawnNewSession();
      },
      onExportSession: () => {
        this.exportSession('md');
      },
      onOpenKernelDrawer: () => {
        this.wings.openDrawer('kernel');
      },
      onOpenWiretapDrawer: () => {
        this.wings.openDrawer('wiretap');
      },
      onPodStateChange: (openNodeId, dockSide, zone, source) => {
        this.logRuntimeEvent(
          'POD',
          openNodeId ? `OPEN ${openNodeId} (${zone}) [${source}]` : `CLOSE [${source}]`
        );
        this.visorFx.setActivePodNode(openNodeId);
        if (source === 'manual') {
          if (openNodeId) {
            if (openNodeId === 'TELEMETRY') {
              this.wings.selectLatestWiretapPacket();
            }
            this.director.focusManualSatellite(openNodeId, dockSide, zone);
          } else {
            this.director.releaseManualSatelliteFocus();
          }
        }
        this.core3D.setProjectionActive(Boolean(openNodeId));
        if (!openNodeId && this.handHoveredTarget?.kind === 'BUTTON' && this.handHoveredTarget.key.startsWith('pod:')) {
          this.setHandHoveredTarget(null, performance.now());
        }
        this.scheduleHandHitTargetCacheRefresh(openNodeId ? 380 : 40);
      },
      onPodTetherSync: (event, nodeId, glideOffsetPx) => {
        this.visorFx.syncTetherChoreography(event, nodeId, glideOffsetPx);
      },
      isPodTetherLocked: (nodeId) => this.visorFx.isTetherLockedFor(nodeId),
      onTurnProjected: (turn) => {
        this.syncTelemetryFromTurn(turn);
      },
      onCognitionStageBeat: (stageLabel, stageCount) => {
        this.visorFx.setNodeStatus('COGNITION', {
          status: `BEAT #${stageCount}`,
          detail: `${this.liveThoughtsTokens} TOK · ${stageLabel}`,
          cognitionActive: true,
          instant: true
        });
        this.visorFx.spawnOrbitalPulse('COGNITION', 'CORE', 'cognition');
        this.core3D.launchSignalPulse('COGNITION', 'CORE', 'cognition');
        this.core3D.triggerEnergyShockwaveRing(0.40, false, 0.54);
        if (!this.activeThoughtAccum.trim()) {
          this.director.enqueueSatellite(
            'COGNITION',
            `[STAGE #${stageCount}] ${stageLabel}`,
            undefined,
            undefined,
            'prose'
          );
        }
      },
      onThoughtMicroStream: (snippet) => {
        // Pure append-only thought snippet (no trailing sig suffix so KineticText cursor never resets)
        this.director.enqueueSatellite('COGNITION', snippet, undefined, undefined, 'prose');
      },
      onArtifactStaged: (artifacts) => {
        if (artifacts.length > 0) {
          const latest = artifacts[artifacts.length - 1];
          this.visorFx.setNodeStatus('ARTIFACT_BAY', {
            status: `${artifacts.length} READY`,
            detail: latest.title,
            artifactReady: true
          });
          this.visorFx.setArtifactQuickVisible(true, `[OPEN ARTIFACT · ${artifacts.length}]`);
        } else {
          this.visorFx.setNodeStatus('ARTIFACT_BAY', {
            status: 'EMPTY',
            detail: '0 STAGED',
            artifactReady: false
          });
          this.visorFx.setArtifactQuickVisible(false);
        }
      },
      onInlineArtifactExtracted: (artifact) => {
        const previewLines = artifact.content
          .split('\n')
          .slice(0, 6)
          .map((ln, idx) => `${String(idx + 1).padStart(2, '0')}| ${ln}`)
          .join('\n');
        this.visorFx.spawnOrbitalPulse('CORE', 'ARTIFACT_BAY', 'compile');
        this.core3D.launchSignalPulse('CORE', 'ARTIFACT_BAY', 'compile');
        this.director.enqueueSatellite(
          'ARTIFACT_BAY',
          `INLINE_EXTRACT // ${artifact.title} (${artifact.lines}L · ${artifact.bytes}B)\n${previewLines}`,
          undefined,
          undefined,
          'telemetry'
        );
      },
      onReturnToCoreView: () => {
        if (this.demoActive) {
          this.stopDemo({ returnDirector: false });
        } else {
          this.clearDemoTimers();
          this.presentationActive = false;
          this.corePulse.clear();
        }
        this.director.reengageAutoDirector();
        this.syncPodTelemetryUI();
      },
      onSwitchThinkDepth: (level) => {
        this.wings.setThinkingLevel(level);
      },
      onChallengeThought: (stageTitle, excerpt) => {
        this.commandInput.value = `Challenge & verify reasoning in [${stageTitle}]:\n"${excerpt}"\n\nCritique: `;
        this.resizeCommandInput();
        this.updateTxStatus();
        this.commandInput.focus();
      },
      onOverrideMood: (mood) => {
        this.setMoodState(mood, 'MANUAL_OVERRIDE');
      },
      onExecQuickTool: (toolAction) => {
        void this.runInteractiveQuickTool(toolAction);
      },
      onRefactorArtifact: (artifact) => {
        this.commandInput.value = `Refactor and optimize artifact "${artifact.title}" (${artifact.language}, ${artifact.lines}L):\n`;
        this.resizeCommandInput();
        this.updateTxStatus();
        this.commandInput.focus();
      },
      onQuickPrompt: (promptText) => {
        this.commandInput.value = promptText;
        this.resizeCommandInput();
        this.updateTxStatus();
        this.commandInput.focus();
      },
      onInjectTurnContext: (turn) => {
        this.commandInput.value = `Continuing from SEQ_${String(turn.seq).padStart(2, '0')} ("${(turn.userText || 'OPTICAL').slice(0, 72)}"):\n`;
        this.resizeCommandInput();
        this.updateTxStatus();
        this.commandInput.focus();
      },
      onToggleGfx: () => {
        this.applyGfxMode(this.gfxMode === 'OVERDRIVE' ? 'ECO' : 'OVERDRIVE');
      },
      onToggleVocal: () => {
        const next = !audioEngine.isVocalOutEnabled();
        audioEngine.setVocalOutEnabled(next);
        this.syncVocalAndAudioButtons();
      },
      onToggleSfx: () => {
        const nextMuted = !audioEngine.isMuted();
        audioEngine.setMuted(nextMuted);
        if (!nextMuted) audioEngine.unlock();
        this.syncVocalAndAudioButtons();
      },
      onToggleDirectorMode: () => {
        if (this.director.isManualOverride()) {
          this.director.reengageAutoDirector();
        } else {
          const openId = this.readout.getOpenNodeId();
          if (openId) {
            const zone = this.readout.getOpenZone();
            const dockSide: 'left' | 'right' = zone.startsWith('left') ? 'left' : 'right';
            this.director.focusManualSatellite(openId, dockSide, zone);
          } else {
            this.director.engageManualOverride();
          }
        }
        this.syncPodTelemetryUI();
      },
      onSearchVaultQuery: async (query) => {
        const res = await searchVaultMemory(query, 8);
        return res.matches;
      },
      onJumpToSessionMatch: (sessionId, seq) => {
        void this.jumpToVaultMatch(sessionId, seq);
      }
    });

    window.__AEGIS_DIAG__ = () => ({
      ...this.core3D.getDiagnostics(),
      ...this.visorFx.getSpatialDiagnostics(),
      systemState: this.state,
      providerMode: this.getEffectiveProviderMode(),
      focusMode: this.focusMode,
      openPod: this.readout.getOpenNodeId(),
      openPodZone: this.readout.getOpenNodeId() ? this.readout.getOpenZone() : 'NONE',
      activeTheme: this.theme,
      activeMood: this.activeMood,
      activeFocus: this.activeFocusTopic,
      artifactsCount: this.readout.getActiveTurnArtifacts().length,
      directorTarget: this.director.getCurrentTarget(),
      directorOverride: this.director.isManualOverride(),
      pacingGear: this.director.getGearState(),
      gearMultiplier: Number(kineticText.getGearMultiplier().toFixed(2)),
      queuedSatellites: this.director.getQueuedCount(),
      answerStagedWaiting: this.director.isAnswerStaged(),
      presentationActive: this.presentationActive,
      autoBloomNode: this.visorFx.getAutoBloomNodeId(),
      corePulseActive: this.corePulse.isActive(),
      coreKinetics: this.coreKinetics.getDiagnosticsSnapshot(performance.now()),
      hologram: this.core3D.getHologramDiagnostics(),
      handControl: this.handControl?.getDiagnostics()
    });

    this.handControl = new HandControlController({
      onFrame: (frame, telemetry) => this.handleHandGestureFrame(frame, telemetry),
      onSpatialFrame: (msg) => this.handleNativeSpatialFrame(msg),
      onStatusChange: (diag) => this.handleHandStatusChange(diag)
    });
    window.__AEGIS_HAND_PERF__ = () => this.handControl.getPerfTelemetry();

    const initialKernel = this.loadKernelPrefs();
    this.wings = new WingsController(initialKernel, {
      onKernelChange: (vals) => {
        localStorage.setItem(KERNEL_STORAGE, JSON.stringify(vals));
        this.wings.syncRadialLabels(this.theme);
        this.readout.syncThinkDepthHighlight(vals.thinkingLevel);
      },
      onSelectSession: (id) => {
        void this.switchSession(id);
      },
      onNewSession: () => {
        void this.spawnNewSession();
      },
      onClearSession: () => {
        void this.purgeActiveSession();
      },
      onExportSession: () => {
        this.exportSession('md');
      },
      onPurgeTurn: (id) => {
        void this.purgeTurn(id);
      },
      onRadialAction: (action, x, y) => {
        this.handleRadialAction(action, x, y);
      }
    });

    this.worker = new Worker(new URL('./workers/stream.worker.ts', import.meta.url), {
      type: 'module'
    });
    this.worker.onmessage = (ev: MessageEvent<WorkerOutMessage>) =>
      this.handleWorkerMessage(ev.data);
    this.worker.onerror = (err) => {
      this.logRuntimeEvent('ERROR', `WORKER_CRASH: ${err.message || 'Stream worker terminated'}`);
      this.exitUplinkInit(false);
      this.readout.fadeOutAmbientProtocolRail(true);
      audioEngine.cancelSpeech();
      audioEngine.playFault();
      this.currentTokPerSec = 0;
      this.core3D.setTokenVelocity(0);
      this.activeLiveTurn?.removeIfEmpty();
      this.activeRequestId = null;
      this.activeLiveTurn = null;
      this.liveHttpStatus = 0;
      this.readout.appendFaultBanner('WORKER_CRASH', err.message || 'Stream worker terminated');
      this.setState('FAULT_RECOVERY');
      window.setTimeout(() => {
        if (this.state === 'FAULT_RECOVERY') this.setState('STANDBY');
      }, 2500);
    };

    this.restoreProviderAndFocusPrefs();
    this.restoreThemeAndGfx();
    this.readout.syncThinkDepthHighlight(initialKernel.thinkingLevel);
    this.syncPodTelemetryUI();
    this.bindGlobalUi();
    this.refreshHandHitTargetCache();
    void this.boot();
  }

  private loadKernelPrefs(): KernelValues {
    try {
      const raw = localStorage.getItem(KERNEL_STORAGE);
      if (raw) return JSON.parse(raw) as KernelValues;
    } catch {
      // ignore
    }
    return {
      personaId: 'architect',
      temperature: 0.7,
      thinkingMode: 'LEVEL',
      thinkingLevel: 'HIGH',
      thinkingBudget: 4096
    };
  }

  private applyUnifiedSystemPalette(): void {
    const pal = resolveUnifiedPalette(this.theme, this.activeMood);
    this.currentPalette = pal;
    const rootStyle = document.documentElement.style;
    rootStyle.setProperty('--bg-void', pal.bgHex);
    rootStyle.setProperty('--accent-primary', pal.primaryHex);
    rootStyle.setProperty('--accent-primary-rgb', pal.primaryRgb);
    rootStyle.setProperty('--accent-cognition', pal.cognitionHex);
    rootStyle.setProperty('--accent-cognition-rgb', pal.cognitionRgb);
    rootStyle.setProperty('--accent-ok', pal.okHex);
    rootStyle.setProperty('--accent-ok-rgb', pal.okRgb);
    rootStyle.setProperty('--accent-fault', pal.faultHex);
    rootStyle.setProperty('--accent-fault-rgb', pal.faultRgb);
    rootStyle.setProperty('--pulse-text-theme', pal.pulseTextHex);
    rootStyle.setProperty('--border-strong', pal.borderStrongRgba);
    this.core3D.setUnifiedPalette(pal);
    this.visorFx?.setPaletteColors(pal.primaryHex, pal.cognitionHex, pal.okHex);
    this.readout?.setPaletteColors(pal.primaryHex, pal.cognitionHex, pal.faultHex);
    if (this.handControl?.isEnabled()) {
      this.renderHandRadar(this.handControl.getDiagnostics(), this.handLatestTelemetry);
    }
  }

  private getDefaultStatusHint(): string {
    return resolveCommandChromeCopy(this.theme, this.getEffectiveProviderMode()).statusHint;
  }

  private getEffectiveProviderMode(): ProviderMode {
    if (
      this.demoActive ||
      this.sandboxInteractiveActive ||
      this.readout.isDemoSandboxActive()
    ) {
      return 'SANDBOX';
    }
    return this.providerMode;
  }

  private isProviderConfigured(): boolean {
    if (this.providerMode === 'GEMINI') {
      return Boolean(this.getStoredApiKey());
    }
    if (this.providerMode === 'LOCAL_OPENAI') {
      return isValidHttpEndpointUrl(this.localBaseUrl);
    }
    return true;
  }

  private saveProviderPrefs(): void {
    localStorage.setItem(
      PROVIDER_CFG_STORAGE,
      JSON.stringify({
        providerMode: this.providerMode,
        localBaseUrl: this.localBaseUrl,
        localModel: this.localModel
      })
    );
  }

  private restoreProviderAndFocusPrefs(): void {
    this.applyFocusMode(localStorage.getItem(FOCUS_MODE_STORAGE) === '1', { silent: true });

    let loaded = false;
    try {
      const raw = localStorage.getItem(PROVIDER_CFG_STORAGE);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          providerMode?: ProviderMode;
          localBaseUrl?: string;
          localModel?: string;
        };
        if (
          parsed.providerMode === 'GEMINI' ||
          parsed.providerMode === 'LOCAL_OPENAI' ||
          parsed.providerMode === 'SANDBOX'
        ) {
          this.providerMode = parsed.providerMode;
          this.localBaseUrl = normalizeLocalOpenAIBaseUrl(
            parsed.localBaseUrl || DEFAULT_LOCAL_BASE_URL
          );
          this.localModel = (parsed.localModel || '').trim() || DEFAULT_LOCAL_MODEL;
          loaded = true;
        }
      }
    } catch {
      loaded = false;
    }

    if (!loaded) {
      this.providerMode = this.getStoredApiKey() ? 'GEMINI' : 'SANDBOX';
    }
    this.modalProviderTab = this.providerMode;
    this.liveModelVersion =
      this.providerMode === 'LOCAL_OPENAI' ? this.localModel : 'gemini-3.1-flash-lite';
  }

  private applyFocusMode(active: boolean, opts: { silent?: boolean } = {}): void {
    const changed = this.focusMode !== active;
    this.focusMode = active;
    document.body.classList.toggle('is-focus-mode', active);
    localStorage.setItem(FOCUS_MODE_STORAGE, active ? '1' : '0');
    this.core3D?.setFocusMode(active);
    this.readout?.setFocusMode(active);
    if (this.btnFocusMode) {
      this.btnFocusMode.classList.toggle('is-active', active);
      this.btnFocusMode.textContent = active ? '[FOCUS:ON]' : '[FOCUS]';
    }
    if (changed && !opts.silent) {
      this.logRuntimeEvent('MODE', `FOCUS_MODE -> ${active ? 'ON' : 'OFF'}`);
    }
    this.scheduleHandHitTargetCacheRefresh(60);
  }

  private syncThemeAndLocaleChrome(): void {
    const copy = resolveCommandChromeCopy(this.theme, this.getEffectiveProviderMode());
    if (this.cmdPromptPrefixEl.textContent !== copy.prefix) {
      this.cmdPromptPrefixEl.textContent = copy.prefix;
    }
    this.commandInput.placeholder = copy.placeholder;

    const curHint = (this.cmdStatusLeft.textContent || '').trim();
    const showingTransientNotice =
      Boolean(this.snapshotStatusActiveText) ||
      this.cmdStatusLeft.classList.contains('is-error') ||
      curHint.startsWith('DEMO //') ||
      curHint.startsWith('SANDBOX //') ||
      curHint.startsWith('GPU CONTEXT');
    if (!showingTransientNotice) {
      this.cmdStatusLeft.textContent = copy.statusHint;
    }

    if (this.btnThemeCycle) {
      this.btnThemeCycle.textContent = `[${getThemeShortCode(this.theme)}]`;
      this.btnThemeCycle.classList.toggle(
        'is-active',
        this.theme === 'DOOMSDAY' || this.theme === 'CLASSROOM'
      );
    }

    kineticText.morphLabel(this.stateLabel, resolveSystemStateLabel(this.state, this.theme));
    kineticText.morphLabel(this.moodPill, resolveMoodLabel(this.activeMood, this.theme));
    this.visorFx?.setThemePresentation(this.theme);
    this.readout?.setThemePresentation(this.theme);
    this.wings?.syncRadialLabels(this.theme);
  }

  private restoreThemeAndGfx(): void {
    const savedTheme = localStorage.getItem(THEME_STORAGE) as ThemeId | null;
    if (isValidThemeId(savedTheme)) {
      this.theme = savedTheme;
    }
    document.documentElement.setAttribute('data-theme', this.theme);
    this.core3D.setTheme(this.theme);
    this.applyUnifiedSystemPalette();
    this.syncThemeButtons();
    this.syncThemeAndLocaleChrome();

    const savedGfx = localStorage.getItem(GFX_STORAGE) as GfxMode | null;
    if (savedGfx === 'ECO' || savedGfx === 'OVERDRIVE') {
      this.gfxMode = savedGfx;
    }
    this.applyGfxMode(this.gfxMode);
  }

  private exitUplinkInit(transitionToThinking = false): void {
    const wasUplink = this.uplinkInitActive;
    this.uplinkInitActive = false;
    this.lastUplinkCounterTenths = -1;
    this.core3D.setUplinkHandshake(false);
    if (wasUplink && transitionToThinking) {
      this.setState('COGNITION_STREAM');
      this.visorFx.setNodeStatus('COGNITION', {
        status: 'THINKING',
        detail: `${this.liveThoughtsTokens} TOK · ACQUIRING TRACE`,
        cognitionActive: true,
        instant: true
      });
    }
  }

  private logRuntimeEvent(kind: RuntimeEventEntry['kind'], summary: string): void {
    pushBoundedRuntimeEvent(this.runtimeEvents, {
      seq: ++this.runtimeEventSeq,
      tsIso: new Date().toISOString(),
      elapsedMs: performance.now(),
      kind,
      summary
    });
  }

  private showSnapshotStatusHint(message: string): void {
    if (this.snapshotStatusTimer !== null) {
      window.clearTimeout(this.snapshotStatusTimer);
      this.snapshotStatusTimer = null;
    } else {
      this.snapshotStatusRestoreText = this.cmdStatusLeft.textContent ?? this.getDefaultStatusHint();
    }
    this.snapshotStatusActiveText = message;
    this.cmdStatusLeft.textContent = message;
    this.snapshotStatusTimer = window.setTimeout(() => {
      this.snapshotStatusTimer = null;
      if (
        this.snapshotStatusActiveText &&
        this.cmdStatusLeft.textContent === this.snapshotStatusActiveText
      ) {
        this.cmdStatusLeft.textContent = this.snapshotStatusRestoreText ?? this.getDefaultStatusHint();
      }
      this.snapshotStatusRestoreText = null;
      this.snapshotStatusActiveText = null;
    }, 2400);
  }

  private collectRuntimeSnapshot(): AegisRuntimeSnapshot {
    const diag = this.core3D.getDiagnostics();
    const projection = this.core3D.projectCallouts(this.viewportW, this.viewportH);
    const readoutDiag = this.readout.getRuntimeDiagnostics();
    const kernel = this.wings.getKernelValues();

    return buildSanitizedRuntimeSnapshot({
      capturedAtIso: new Date().toISOString(),
      uptimeMs: performance.now(),
      demoActive: this.demoActive,
      demoSandboxActive: readoutDiag.demoSandboxActive,
      presentationActive: this.presentationActive,
      vaultConfigured: this.isProviderConfigured(),
      providerMode: this.getEffectiveProviderMode(),
      viewport: {
        width: this.viewportW,
        height: this.viewportH,
        devicePixelRatio: window.devicePixelRatio || 1,
        documentHidden: document.hidden
      },
      system: {
        state: this.state,
        theme: this.theme,
        focusMode: this.focusMode,
        gfxMode: this.gfxMode,
        mood: this.activeMood,
        focusTopic: this.activeFocusTopic,
        audio: {
          sfxMuted: audioEngine.isMuted(),
          vocalOutEnabled: audioEngine.isVocalOutEnabled(),
          ttsSpeaking: audioEngine.isTtsSpeaking(),
          micActive: audioEngine.isVoiceActive()
        },
        kernel: {
          personaId: kernel.personaId,
          temperature: kernel.temperature,
          thinkingMode: kernel.thinkingMode,
          thinkingLevel: kernel.thinkingLevel,
          thinkingBudget: kernel.thinkingBudget
        }
      },
      camera: {
        focusedNodeId: projection.focusedNodeId,
        hasActiveSatelliteFocus: this.core3D.hasActiveSatelliteFocus(),
        hasManualFocusDisplacement: this.core3D.hasManualFocusDisplacement(),
        cameraSettled: projection.cameraSettled,
        flightProgress: projection.cameraFlightProgress,
        zoomRatio: this.core3D.getZoomRatio(),
        fov: diag.cameraFov,
        rackFocus: diag.rackFocus,
        orbitalBrake: diag.orbitalBrake,
        orbitYaw: diag.orbitYaw,
        orbitPitch: diag.orbitPitch,
        camPos: diag.camPos,
        camLook: diag.camLook,
        director: {
          target: this.director.getCurrentTarget(),
          zone: this.director.getCurrentZone(),
          gear: this.director.getGearState(),
          gearMultiplier: kineticText.getGearMultiplier(),
          manualOverride: this.director.isManualOverride(),
          queuedSatellites: this.director.getQueuedCount(),
          answerStaged: this.director.isAnswerStaged()
        }
      },
      pod: {
        ...readoutDiag.pod,
        autoBloomNodeId: this.visorFx.getAutoBloomNodeId(),
        lockedBrakeNodeId: this.visorFx.getLockedBrakeNodeId()
      },
      protocolRail: readoutDiag.protocolRail,
      telemetry: {
        httpStatus: this.liveHttpStatus,
        modelVersion: this.liveModelVersion,
        ttfbMs: this.liveTtfbMs,
        lastDeltaMs: this.liveLastDeltaMs,
        tokPerSec: this.currentTokPerSec,
        tokens: {
          prompt: this.livePromptTokens,
          thoughts: this.liveThoughtsTokens,
          output: this.liveOutputTokens
        },
        signatureBytes: this.liveSigBytes,
        exposure: diag.exposure,
        bloomThreshold: diag.bloomThreshold,
        corePulseActive: this.corePulse.isActive(),
        kineticActiveStreams: kineticText.getActiveCount()
      },
      coreKinetics: this.coreKinetics.getDiagnosticsSnapshot(performance.now()),
      hologram: this.core3D.getHologramDiagnostics(),
      handControl: this.handControl.getDiagnostics(),
      recentEvents: this.runtimeEvents
    });
  }

  private async captureAndExportRuntimeSnapshot(): Promise<void> {
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const snapshot = this.collectRuntimeSnapshot();
    const json = JSON.stringify(snapshot, null, 2);

    let copied = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(json);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (copied) {
      this.showSnapshotStatusHint('DIAG // SANITIZED RUNTIME SNAPSHOT COPIED TO CLIPBOARD');
    } else {
      console.info('[AEGIS RUNTIME SNAPSHOT // Alt+Shift+D]', snapshot);
      try {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `aegis-runtime-snapshot-${Date.now()}.json`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        // Console log already captured the snapshot payload.
      }
      this.showSnapshotStatusHint('DIAG // SNAPSHOT LOGGED TO CONSOLE & DOWNLOADED');
    }

    if (prevFocused && document.activeElement !== prevFocused && prevFocused.isConnected) {
      prevFocused.focus({ preventScroll: true });
    }
  }

  private setState(next: SystemState): void {
    const prev = this.state;
    this.state = next;
    if (prev !== next) {
      this.logRuntimeEvent('STATE', `${prev} -> ${next}`);
    }
    this.statePill.setAttribute('data-state', next);
    kineticText.morphLabel(this.stateLabel, resolveSystemStateLabel(next, this.theme));
    document.body.dataset.visorState = next;
    this.core3D.setState(next);

    if (next === 'UPLINK_INIT') {
      this.clearStickyCommandStatusError();
    }

    if (next === 'STANDBY' || next === 'FAULT_RECOVERY' || next === 'VAULT_LOCKED') {
      this.exitUplinkInit(false);
      this.readout.fadeOutAmbientProtocolRail(false);
    }

    const isStreaming =
      next === 'UPLINK_INIT' ||
      next === 'UPLINK_WAIT' ||
      next === 'COGNITION_STREAM' ||
      next === 'SYNTHESIS_STREAM';
    this.sendAbortBtn.textContent = isStreaming ? 'ABORT' : 'EXEC';
    this.sendAbortBtn.classList.toggle('hud-btn--danger', isStreaming);
    this.sendAbortBtn.classList.toggle('hud-btn--primary', !isStreaming);
  }

  private async boot(): Promise<void> {
    this.visorFx.runColdBoot();

    this.sessions = await listSessions();
    if (this.sessions.length === 0) {
      const fresh = await createSession(
        'INIT // TACTICAL SESSION',
        this.wings.getKernelValues().personaId
      );
      this.sessions = [fresh];
    }
    await this.switchSession(this.sessions[0].id, false);

    const ready = this.isProviderConfigured() || this.providerMode === 'SANDBOX';
    this.syncVaultStatus();
    this.syncThemeAndLocaleChrome();
    this.refreshHandHitTargetCache();
    this.scheduleHandHitTargetCacheRefresh(180);
    if (ready) {
      this.setState('STANDBY');
    } else {
      this.setState('VAULT_LOCKED');
      this.openVaultModal();
    }

    requestAnimationFrame((ts) => this.rafLoop(ts));
  }

  private rafLoop(ts: number): void {
    if (!this.pausedByVisibility) {
      const dt = Math.max(0.001, (ts - this.lastRafTime) / 1000);
      this.lastRafTime = ts;
      this.handControl.recordRafDtMs(dt * 1000);

      // 1. COMPUTE + GL PHASE
      kineticText.tick(dt);
      this.director.tick(dt);

      // Dual-Lock Prosodic Stress, Breath Pause & Center Core Kinetic Pulse -> 3D Core
      const vocal = audioEngine.updateVocalEnvelope(dt);
      const pulseSnap = this.corePulse.tick(dt, audioEngine.getSpokenCursorInfo(), vocal.pulse);

      if (pulseSnap.finishedAll) {
        this.presentationActive = false;
        this.readout.setTurnPresentationActive(false);
        if (this.demoActive || this.sandboxInteractiveActive) {
          this.demoActive = false;
          this.sandboxInteractiveActive = false;
          this.readout.exitDemoSandbox({ keepArtifacts: true });
          if (
            this.cmdStatusLeft.textContent?.startsWith('DEMO //') ||
            this.cmdStatusLeft.textContent?.startsWith('SANDBOX //')
          ) {
            this.cmdStatusLeft.textContent = this.getDefaultStatusHint();
          }
        } else if (!this.activeRequestId) {
          this.readout.setSessionTurns(this.activeTurns, false);
        }
        if (!this.activeRequestId && (this.state === 'SYNTHESIS_STREAM' || this.state === 'COGNITION_STREAM')) {
          this.setState('STANDBY');
        }
        if (!this.activeRequestId && !this.director.isManualOverride()) {
          this.director.returnToIdle();
        }
      } else if (
        this.presentationActive &&
        this.speechGateOpen &&
        !this.activeRequestId &&
        !this.corePulse.isActive() &&
        !audioEngine.hasPendingOrActiveSpeech()
      ) {
        this.presentationActive = false;
        this.readout.setTurnPresentationActive(false);
        if (this.demoActive || this.sandboxInteractiveActive) {
          this.demoActive = false;
          this.sandboxInteractiveActive = false;
          this.readout.exitDemoSandbox({ keepArtifacts: true });
          if (
            this.cmdStatusLeft.textContent?.startsWith('DEMO //') ||
            this.cmdStatusLeft.textContent?.startsWith('SANDBOX //')
          ) {
            this.cmdStatusLeft.textContent = this.getDefaultStatusHint();
          }
        } else {
          this.readout.setSessionTurns(this.activeTurns, false);
        }
        if (this.state === 'SYNTHESIS_STREAM' || this.state === 'COGNITION_STREAM') {
          this.setState('STANDBY');
        }
        if (!this.director.isManualOverride()) {
          this.director.returnToIdle();
        }
      }

      const combinedVocalPulse = Math.max(vocal.pulse, pulseSnap.syntheticPulse);
      const combinedBreath =
        Math.abs(pulseSnap.syntheticBreath) > Math.abs(vocal.breath)
          ? pulseSnap.syntheticBreath
          : vocal.breath;
      this.core3D.feedVocalDynamics(combinedVocalPulse, vocal.formant, combinedBreath);
      this.core3D.setCoreReadoutActive(pulseSnap.active);

      const cogHumActive =
        this.state === 'UPLINK_INIT' ||
        this.state === 'UPLINK_WAIT' ||
        this.state === 'COGNITION_STREAM' ||
        this.director.hasActiveSatelliteDrain();
      const curTarget = this.director.getCurrentTarget();
      const humPanX =
        curTarget !== 'IDLE' && curTarget !== 'CORE_SPEAK'
          ? this.visorFx.getNodePanX(curTarget)
          : 0;
      const sigEntropyNorm = this.liveSigBytes > 0 ? Math.min(1, this.liveSigBytes / 256) : 0.45;
      audioEngine.updateCognitionSoundscape({
        active: cogHumActive,
        tokPerSec: this.currentTokPerSec,
        entropyNorm: sigEntropyNorm,
        stateB: this.director.getGearState() === 'STATE_B',
        standby: this.state === 'STANDBY',
        speaking: audioEngine.isTtsSpeaking(),
        panX: humPanX
      });

      const audioLevel = audioEngine.sampleSpectrum(this.fftBins, ts / 1000);
      this.core3D.feedFftBins(this.fftBins, audioLevel);

      this.core3D.setHandMouseBusy(
        this.coreKinetics.isPointerActive() || ts < this.handMouseTakeoverUntilMs
      );
      this.handControl.pumpCaptureFrame(ts);
      this.updateHandInteractionPreRender(dt, ts);

      const kineticFrame = this.coreKinetics.tick(dt, ts);
      if (kineticFrame.emitVernierTick) {
        audioEngine.playCoreVernierRatchet(kineticFrame.vernierSpeedNorm, this.lastCorePanX);
      }
      this.core3D.setCoreKineticFrame(kineticFrame);
      this.core3D.updateAndRender(dt);

      const ocLevel = Math.max(this.core3D.getOverchargeLevel(), kineticFrame.overchargeLevel);
      if (this.coreKinetics.isOverchargeArmed() || ocLevel > 0.02) {
        audioEngine.setOverchargeLevel(ocLevel);
      }

      const projection = this.core3D.projectCallouts(this.viewportW, this.viewportH);
      this.lastCoreProjection = projection;
      this.lastCorePanX = Math.max(
        -0.85,
        Math.min(0.85, (projection.coreX / Math.max(1, this.viewportW)) * 2 - 1)
      );
      this.tactileHud.updateCoreBounds(
        projection.coreX,
        projection.coreY,
        projection.coreRadiusPx
      );
      this.corePulse.setCenterCoords(
        projection.coreX,
        projection.coreY,
        projection.coreDepthScale
      );

      if (this.uplinkInitActive && this.state === 'UPLINK_INIT') {
        const tenths = Math.max(0, Math.floor((performance.now() - this.uplinkStartPerf) / 100));
        if (tenths !== this.lastUplinkCounterTenths) {
          this.lastUplinkCounterTenths = tenths;
          this.visorFx.setNodeStatus('COGNITION', {
            status: 'UPLINK',
            detail: `UPLINKING · ${(tenths / 10).toFixed(1)}s`,
            cognitionActive: true,
            instant: true
          });
        }
      }

      // 2. WRITE PHASE (batched transforms, SVG, canvases & max 1 scrollTop flush per frame)
      const podSnap = this.readout.updateSpatialPodFrame(dt, projection, this.state);
      this.lastPodSnap = podSnap;
      if (
        podSnap.open &&
        podSnap.nodeId &&
        projection.cameraSettled &&
        projection.focusedNodeId === podSnap.nodeId &&
        this.core3D.hasManualFocusDisplacement()
      ) {
        const focusedCallout = projection.callouts.find((c) => c.id === podSnap.nodeId);
        const maxCorridorCamDist = this.viewportW <= 820 ? 1.85 : 1.02;
        if (
          focusedCallout &&
          (focusedCallout.behind ||
            focusedCallout.behindCore ||
            focusedCallout.camDist > maxCorridorCamDist ||
            Math.abs(focusedCallout.ndcX) > 0.92 ||
            Math.abs(focusedCallout.ndcY) > 0.86)
        ) {
          this.dismissFocusedPodByCameraDeparture(0);
        }
      }
      const magneticBrake = this.visorFx.updateFrame(
        dt,
        projection,
        {
          state: this.state,
          httpStatus: this.liveHttpStatus,
          modelVersion: this.liveModelVersion,
          promptTokens: this.livePromptTokens,
          thoughtsTokens: this.liveThoughtsTokens,
          outputTokens: this.liveOutputTokens,
          sigBytes: this.liveSigBytes,
          sigPreview: this.liveSigPreview,
          ttfbMs: this.liveTtfbMs,
          lastDeltaMs: this.liveLastDeltaMs,
          tokPerSec: this.currentTokPerSec,
          overchargeLevel: ocLevel,
          zoomRatio: this.core3D.getZoomRatio()
        },
        podSnap
      );
      this.core3D.setOrbitalBrake(magneticBrake);
      this.core3D.setPodMotionState(podSnap.hovered, podSnap.interactionPaused);

      // Throttle continuous #visor-hud diagnostic dataset.* writes to ~8 Hz while flushing discrete state immediately
      const openPodId = this.readout.getOpenNodeId() ?? 'NONE';
      const lockedBrakeNode = this.visorFx.getLockedBrakeNodeId() ?? 'NONE';
      const directorTarget = this.director.getCurrentTarget();
      const directorOverride = this.director.isManualOverride() ? '1' : '0';
      const autoBloomNode = this.visorFx.getAutoBloomNodeId() ?? 'NONE';
      const beatStr = `${pulseSnap.beatIndex}/${pulseSnap.totalBeats}`;
      const discreteDiagKey = `${openPodId}|${lockedBrakeNode}|${directorTarget}|${directorOverride}|${autoBloomNode}|${pulseSnap.phase}|${beatStr}|${pulseSnap.wordText}`;
      const diagDue =
        discreteDiagKey !== this.lastDiagDiscreteKey || ts - this.lastVisorDiagFlushMs >= 125;
      const diag = this.core3D.getDiagnostics();
      if (diagDue) {
        const kineticActive = String(kineticText.getActiveCount());
        const activeDepthId =
          this.visorFx.getAutoBloomNodeId() ??
          this.readout.getOpenNodeId() ??
          'COGNITION';
        const focusedNodeScale = this.visorFx.getNodeDepthScale(activeDepthId).toFixed(3);
        const coreDepthScaleStr = projection.coreDepthScale.toFixed(3);
        const rackFocusStr = diag.rackFocus.toFixed(2);
        const camPosStr = diag.camPos.map((v) => v.toFixed(2)).join(',');
        const camLookStr = diag.camLook.map((v) => v.toFixed(2)).join(',');
        const diagKey = `${diag.exposure.toFixed(2)}|${diag.bloomThreshold.toFixed(2)}|${diag.orbitalBrake.toFixed(2)}|${diag.coreOffsetX.toFixed(2)}|${rackFocusStr}|${discreteDiagKey}|${kineticActive}|${camPosStr}|${camLookStr}|${coreDepthScaleStr}|${focusedNodeScale}`;
        this.lastDiagDiscreteKey = discreteDiagKey;
        this.lastVisorDiagFlushMs = ts;
        if (diagKey !== this.lastDiagAttrKey) {
          this.lastDiagAttrKey = diagKey;
          this.visorHudEl.dataset.glExposure = diag.exposure.toFixed(2);
          this.visorHudEl.dataset.glBloomThresh = diag.bloomThreshold.toFixed(2);
          this.visorHudEl.dataset.orbitalBrake = diag.orbitalBrake.toFixed(2);
          this.visorHudEl.dataset.coreOffsetX = diag.coreOffsetX.toFixed(2);
          this.visorHudEl.dataset.glRackFocus = rackFocusStr;
          this.visorHudEl.dataset.openPod = openPodId;
          this.visorHudEl.dataset.openPodZone = this.readout.getOpenNodeId()
            ? this.readout.getOpenZone()
            : 'NONE';
          this.visorHudEl.dataset.lockedBrakeNode = lockedBrakeNode;
          this.visorHudEl.dataset.kineticActive = kineticActive;
          this.visorHudEl.dataset.directorTarget = directorTarget;
          this.visorHudEl.dataset.directorOverride = directorOverride;
          this.visorHudEl.dataset.autoBloomNode = autoBloomNode;
          this.visorHudEl.dataset.camPos = camPosStr;
          this.visorHudEl.dataset.camLook = camLookStr;
          this.visorHudEl.dataset.coreWord = pulseSnap.wordText;
          this.visorHudEl.dataset.corePulsePhase = pulseSnap.phase;
          this.visorHudEl.dataset.coreBeat = beatStr;
          this.visorHudEl.dataset.coreDepthScale = coreDepthScaleStr;
          this.visorHudEl.dataset.focusedNodeScale = focusedNodeScale;
        }
      }

      const telKey = `${this.liveHttpStatus}|${this.liveTtfbMs}|${this.currentTokPerSec.toFixed(1)}|${this.livePromptTokens}|${this.liveThoughtsTokens}|${this.liveOutputTokens}`;
      if (telKey !== this.lastTelemetrySyncKey) {
        this.lastTelemetrySyncKey = telKey;
        this.readout.updatePodTelemetry({
          httpStatus: this.liveHttpStatus,
          ttfbMs: this.liveTtfbMs,
          tokPerSec: this.currentTokPerSec,
          promptTokens: this.livePromptTokens,
          thoughtsTokens: this.liveThoughtsTokens,
          outputTokens: this.liveOutputTokens,
          exposure: diag.exposure,
          bloomThreshold: diag.bloomThreshold
        });
      }

      this.readout.updateScope(dt, this.state);
      this.readout.flushRawStreams();
      this.flushHandVisualsPostRender(ts, projection);
      this.syncHandHudIndicator(this.handControl.getDiagnostics());
      this.tactileHud.updateFrame(
        dt,
        this.visorFx.getNodeVisualRect(this.tactileHud.getActiveTargetId())
      );
      flushSmartScrollFrame();
    } else {
      this.lastRafTime = ts;
    }
    requestAnimationFrame((nextTs) => this.rafLoop(nextTs));
  }

  private isCoreBackgroundTarget(target: HTMLElement | null): boolean {
    if (!target) return false;
    return target.id === 'webgl-core' || target.id === 'visor-hud';
  }

  private triggerTacticalSonar(bypassCooldown = false): boolean {
    const launched = this.coreKinetics.triggerSonarSweep(performance.now(), bypassCooldown);
    if (!launched) return false;
    this.core3D.triggerKineticImpact('sonar', 1.0);
    this.visorFx.triggerSonarPing();
    this.logRuntimeEvent('MODE', 'CORE_SONAR_SWEEP');
    return true;
  }

  private bindGlobalUi(): void {
    document.addEventListener('visibilitychange', () => {
      this.pausedByVisibility = document.hidden;
      if (document.hidden) {
        this.handControl.handleVisibilityChange(true);
        this.resetHandUiState();
        this.core3D.resetHandControls();
        this.cancelHoldTimer();
        if (this.coreKinetics.isPointerActive()) {
          this.coreKinetics.onPointerUp({
            x: 0,
            y: 0,
            nowMs: performance.now(),
            hasOpenPod: false,
            cancelled: true
          });
        }
        if (this.coreCameraOrbiting) {
          this.coreCameraOrbiting = false;
          this.core3D.endOrbitDrag();
        }
        document.body.classList.remove('is-orbiting');
        this.core3D.setOverchargeTarget(0);
        audioEngine.setOverchargeLevel(0);
      } else {
        this.lastRafTime = performance.now();
        this.handControl.handleVisibilityChange(false);
      }
    });

    window.addEventListener('resize', () => {
      this.viewportW = Math.max(1, window.innerWidth);
      this.viewportH = Math.max(1, window.innerHeight);
      this.core3D.resize(this.viewportW, this.viewportH);
      this.refreshHandHitTargetCache();
    });

    const unlockOnce = () => {
      audioEngine.unlock();
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    window.addEventListener('pointerdown', unlockOnce);
    window.addEventListener('keydown', unlockOnce);

    window.addEventListener(
      'pointermove',
      (e) => {
        if (this.handControl.isEnabled()) {
          if (this.lastRealMouseX >= 0) {
            const moveDist = Math.hypot(
              e.clientX - this.lastRealMouseX,
              e.clientY - this.lastRealMouseY
            );
            if (
              shouldTriggerMouseTakeover(
                moveDist,
                this.handControl.getTransport() === 'NATIVE_WS'
              )
            ) {
              const nowMs = performance.now();
              this.handMouseTakeoverUntilMs =
                nowMs + HAND_PINCH_INTERACTION_THRESHOLDS.mouseTakeoverSuppressMs;
              this.spatialFlight.reset();
              this.core3D.clearSpatialHandVisual();
              this.handPendingGlobeFrame = null;
              this.handPendingActionFrame = null;
              this.handCursorStabilizer.reset();
              this.handSecondaryFollower.reset();
              this.handCursorFreezeState = 'FREE';
              this.handPinchClassifier.cancel(nowMs);
              this.handFistTtsLatched = false;
              this.core3D.setHandOrbitTimeScale(1.0);
              this.handPinchPhase = 'IDLE';
              this.setHandHoveredTarget(null, nowMs);
            }
          }
          this.lastRealMouseX = e.clientX;
          this.lastRealMouseY = e.clientY;
        }
        this.core3D.setPointerScreen(e.clientX, e.clientY);

        if (!this.coreKinetics.isPointerActive()) return;
        const hasOpenPod = Boolean(this.readout.getOpenNodeId());
        const hit = this.core3D.hitTestCore(e.clientX, e.clientY, hasOpenPod);
        const moveOutcome = this.coreKinetics.onPointerMove({
          x: e.clientX,
          y: e.clientY,
          nowMs: performance.now(),
          hitCoreNow: hit.hit,
          hasOpenPod,
          coreX: hit.coreX,
          coreY: hit.coreY,
          coreRadiusPx: hit.coreRadiusPx
        });
        if (!moveOutcome.active) return;

        if (moveOutcome.justEnteredDrag) {
          this.cancelHoldTimer();
          this.core3D.setOverchargeTarget(0);
          audioEngine.setOverchargeLevel(0);
          document.body.classList.add('is-orbiting');
          if (moveOutcome.mode === 'CAMERA_ORBIT') {
            if (!this.core3D.hasActiveSatelliteFocus()) {
              this.director.engageManualOverride();
            }
            this.core3D.beginOrbitDrag();
            this.coreCameraOrbiting = true;
          }
        }

        if (moveOutcome.mode === 'CORE_SPIN') {
          if (moveOutcome.emitVernierTick) {
            const panX = (hit.coreX / Math.max(1, this.viewportW)) * 2 - 1;
            audioEngine.playCoreVernierRatchet(moveOutcome.vernierSpeedNorm, panX);
          }
        } else if (moveOutcome.mode === 'CAMERA_ORBIT') {
          if (this.core3D.hasActiveSatelliteFocus() && this.readout.getOpenNodeId()) {
            const { shouldDismiss } = this.core3D.addFocusedOrbitDelta(
              moveOutcome.dx,
              moveOutcome.dy
            );
            if (shouldDismiss) {
              this.dismissFocusedPodByCameraDeparture(0);
            }
          } else {
            this.core3D.addOrbitDelta(moveOutcome.dx, moveOutcome.dy);
          }
        }
      },
      { passive: true }
    );

    window.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (
        this.handControl.isEnabled() &&
        !target?.closest('#btn-hand-control') &&
        !target?.closest('#btn-hand-twohand') &&
        !target?.closest('#btn-hand-recenter')
      ) {
        const nowMs = performance.now();
        this.handMouseTakeoverUntilMs =
          nowMs + HAND_PINCH_INTERACTION_THRESHOLDS.mouseTakeoverSuppressMs;
        this.spatialFlight.reset();
        this.core3D.clearSpatialHandVisual();
        this.handPendingGlobeFrame = null;
        this.handPendingActionFrame = null;
        this.handCursorStabilizer.reset();
        this.handSecondaryFollower.reset();
        this.handCursorFreezeState = 'FREE';
        this.handPinchClassifier.cancel(nowMs);
        this.handFistTtsLatched = false;
        this.core3D.setHandOrbitTimeScale(1.0);
        this.handPinchPhase = 'IDLE';
        this.setHandHoveredTarget(null, nowMs);
      }
      const blockedOverlay =
        this.visorFx.isColdBootRunning() ||
        this.wings.isRadialOpen() ||
        this.wings.isAnyDrawerOpen() ||
        this.vaultModal.classList.contains('is-open') ||
        Boolean(document.getElementById('optical-modal')?.classList.contains('is-open')) ||
        this.readout.isPointerOverPod();

      if (!blockedOverlay && this.isCoreBackgroundTarget(target)) {
        audioEngine.unlock();
        const hasOpenPod = Boolean(this.readout.getOpenNodeId());
        const hit = this.core3D.hitTestCore(e.clientX, e.clientY, hasOpenPod);
        const downOutcome = this.coreKinetics.onPointerDown({
          x: e.clientX,
          y: e.clientY,
          nowMs: performance.now(),
          hitCore: hit.hit,
          hasOpenPod,
          coreX: hit.coreX,
          coreY: hit.coreY,
          coreRadiusPx: hit.coreRadiusPx
        });

        if (downOutcome.gesture === 'MAGNETIC_BRAKE') {
          const panX = (hit.coreX / Math.max(1, this.viewportW)) * 2 - 1;
          audioEngine.playCoreMagneticBrake(downOutcome.arrestSpeedNorm, panX);
          this.core3D.triggerKineticImpact('brake', downOutcome.arrestSpeedNorm);
          this.tactileHud.triggerShockwave(e.clientX, e.clientY);
          this.logRuntimeEvent('MODE', 'CORE_MAGNETIC_BRAKE');
        }

        this.cancelHoldTimer();
        if (downOutcome.shouldArmHoldTimer) {
          this.coreHoldTimer = window.setTimeout(() => {
            const hasOpenPodNow = Boolean(this.readout.getOpenNodeId());
            const holdOutcome = this.coreKinetics.onHoldThresholdReached({
              nowMs: performance.now(),
              hasOpenPod: hasOpenPodNow
            });
            if (!holdOutcome.armed) return;
            if (holdOutcome.shouldDismissPodFirst) {
              this.dismissFocusedPodByCameraDeparture(0);
            } else if (!this.core3D.hasActiveSatelliteFocus()) {
              this.director.engageManualOverride();
            }
            this.core3D.setOverchargeTarget(1);
          }, CORE_KINETIC_CONSTANTS.holdOverchargeMs);
        }
      } else if (
        target?.closest('[data-tactile]') &&
        !target.closest('.orbital-node, .orbital-quick-btn, [data-pod-switch], #btn-close-orbital-pod')
      ) {
        this.core3D.triggerShockwave(e.clientX, e.clientY);
        this.tactileHud.triggerShockwave(e.clientX, e.clientY);
      }
    });

    const releaseCoreGesture = (clientX: number, clientY: number, cancelled: boolean) => {
      if (!this.coreKinetics.isPointerActive()) return;
      this.cancelHoldTimer();

      const hasOpenPod = Boolean(this.readout.getOpenNodeId());
      const upOutcome = this.coreKinetics.onPointerUp({
        x: clientX,
        y: clientY,
        nowMs: performance.now(),
        hasOpenPod,
        cancelled
      });

      document.body.classList.remove('is-orbiting');
      if (this.coreCameraOrbiting) {
        this.coreCameraOrbiting = false;
        this.core3D.endOrbitDrag();
      }

      if (upOutcome.wasOrbitDrag) {
        if (
          this.core3D.hasActiveSatelliteFocus() &&
          this.readout.getOpenNodeId() &&
          this.core3D.shouldReleaseOnOrbitEnd()
        ) {
          this.dismissFocusedPodByCameraDeparture(0);
        }
        return;
      }

      switch (upOutcome.gesture) {
        case 'INERTIA_SPIN':
          this.logRuntimeEvent('MODE', 'CORE_INERTIA_SPIN');
          break;
        case 'IRIS_OVERCHARGE': {
          const level = Math.max(0.35, upOutcome.overchargeReleaseIntensity);
          this.core3D.triggerOverchargeBurst(clientX, clientY);
          this.core3D.triggerKineticImpact('overcharge_release', level);
          this.tactileHud.triggerShockwave(clientX, clientY);
          audioEngine.playOverchargeRelease(level);
          this.logRuntimeEvent('MODE', `CORE_OVERCHARGE_RELEASE (${Math.round(level * 100)}%)`);
          break;
        }
        case 'SONAR_SWEEP':
          this.core3D.triggerKineticImpact('sonar', 1.0);
          this.visorFx.triggerSonarPing();
          this.tactileHud.triggerShockwave(clientX, clientY);
          this.logRuntimeEvent('MODE', 'CORE_SONAR_SWEEP');
          break;
        case 'RESONANCE_TAP':
          audioEngine.playCoreResonanceTap(this.lastCorePanX);
          this.core3D.triggerKineticImpact('tap', 1.0);
          this.core3D.triggerShockwave(clientX, clientY);
          this.tactileHud.triggerShockwave(clientX, clientY);
          this.logRuntimeEvent('MODE', 'CORE_RESONANCE_TAP');
          break;
        case 'NONE':
          if (cancelled) {
            this.core3D.setOverchargeTarget(0);
            audioEngine.setOverchargeLevel(0);
            return;
          }
          if (upOutcome.shouldCloseOpenPod && this.readout.getOpenNodeId()) {
            this.readout.closePod();
          }
          if (upOutcome.shouldEmitShockwave) {
            this.core3D.triggerShockwave(clientX, clientY);
            this.tactileHud.triggerShockwave(clientX, clientY);
          }
          break;
      }
    };

    window.addEventListener('pointerup', (e) => releaseCoreGesture(e.clientX, e.clientY, false));
    window.addEventListener('pointercancel', (e) => releaseCoreGesture(e.clientX, e.clientY, true));

    window.addEventListener(
      'wheel',
      (e) => {
        if (this.readout.isPointerOverPod()) {
          return;
        }
        const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
        if (
          path.some(
            (node) =>
              node instanceof HTMLElement &&
              (node.id === 'orbital-inspector-pod' ||
                node.id === 'command-crosshair' ||
                node.id === 'deep-scan-pill')
          )
        ) {
          return;
        }
        const targetEl =
          e.target instanceof Element
            ? e.target
            : ((e.target as Node | null)?.parentElement ?? null);
        if (
          targetEl?.closest(
            '#orbital-inspector-pod, #deep-scan-pill, .director-status-bar, .visor-perimeter, .hud-drawer, #command-crosshair, #command-bar, .timeline-nodes, #timeline-rail, .proj-scroll, .cognition-stream, .artifact-viewer, .agent-steps-list, .pod-memory-turns, .pod-memory-live-log, .pod-system-card, .pod-wiretap-preview, .pod-inline-json, #command-input, .hud-drawer__body, .wiretap-list, .wiretap-inspector, .stack-list, .hud-modal, #slash-popover'
          )
        ) {
          return;
        }
        if (this.core3D.hasActiveSatelliteFocus() && this.readout.getOpenNodeId()) {
          const { shouldDismiss } = this.core3D.adjustFocusedZoom(e.deltaY);
          if (shouldDismiss) {
            this.dismissFocusedPodByCameraDeparture(0.48);
          }
        } else {
          this.director.engageManualOverride();
          this.core3D.adjustZoom(e.deltaY);
        }
      },
      { passive: true }
    );

    window.addEventListener('contextmenu', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest('input, textarea, select, pre, code, .dossier-response, .hud-drawer, .hud-modal')
      ) {
        return;
      }
      e.preventDefault();
      audioEngine.unlock();
      this.wings.openRadialAt(e.clientX, e.clientY);
    });

    document.getElementById('btn-sonar-ping')?.addEventListener('click', () => {
      this.triggerTacticalSonar(true);
    });

    document.getElementById('btn-new-session-quick')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      void this.spawnNewSession();
    });

    document.getElementById('gfx-toggle')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.applyGfxMode(this.gfxMode === 'OVERDRIVE' ? 'ECO' : 'OVERDRIVE');
    });

    this.btnFocusMode?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.applyFocusMode(!this.focusMode);
    });

    this.btnHandControl?.addEventListener('click', () => {
      audioEngine.unlock();
      audioEngine.playClickPulse();
      void this.handControl.toggle();
    });

    document.getElementById('btn-standby-view')?.addEventListener('click', () => {
      this.core3D.recenterHandStage();
    });

    this.btnThemeCycle?.addEventListener('click', (e) => {
      audioEngine.playClickPulse();
      const next = THEME_ORDER[(THEME_ORDER.indexOf(this.theme) + 1) % THEME_ORDER.length];
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      this.switchTheme(next, rect.left + rect.width / 2, rect.top + rect.height / 2);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.themePick as ThemeId;
        if (picked) {
          audioEngine.playClickPulse();
          const rect = btn.getBoundingClientRect();
          this.switchTheme(picked, rect.left + rect.width / 2, rect.top + rect.height / 2);
        }
      });
    });

    this.skipTraceBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      audioEngine.unlock();
      audioEngine.playClickPulse();
      if (this.demoActive) {
        this.skipDemoToCoreSpeak();
      } else {
        this.director.skipToCoreSpeak();
      }
    });

    const audioBtn = document.getElementById('btn-audio-mute')!;
    audioBtn.textContent = audioEngine.isMuted() ? 'SFX: MUTED' : 'SFX: ON';
    audioBtn.addEventListener('click', () => {
      const nextMuted = !audioEngine.isMuted();
      audioEngine.setMuted(nextMuted);
      if (!nextMuted) {
        audioEngine.unlock();
        audioEngine.playClickPulse();
      }
      this.syncVocalAndAudioButtons();
    });

    const vocalBtn = document.getElementById('btn-vocal-out')!;
    this.syncVocalAndAudioButtons();
    vocalBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      audioEngine.setVocalOutEnabled(!audioEngine.isVocalOutEnabled());
      this.syncVocalAndAudioButtons();
    });

    window.addEventListener(
      'keydown',
      (e) => {
        const activeEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const activeInputValueLength =
          activeEl instanceof HTMLTextAreaElement || activeEl instanceof HTMLInputElement
            ? activeEl.value.length
            : 0;
        const shortcutCtx = {
          vaultModalOpen: this.vaultModal.classList.contains('is-open'),
          activeTagName: activeEl?.tagName ?? null,
          activeInputType: activeEl instanceof HTMLInputElement ? activeEl.type : null,
          activeInputValueLength,
          isContentEditable: Boolean(activeEl?.isContentEditable)
        };
        if (shouldTriggerSnapshotShortcut(e, shortcutCtx)) {
          e.preventDefault();
          e.stopPropagation();
          void this.captureAndExportRuntimeSnapshot();
          return;
        }
        if (shouldTriggerFocusShortcut(e, shortcutCtx)) {
          e.preventDefault();
          e.stopPropagation();
          audioEngine.playClickPulse();
          this.applyFocusMode(!this.focusMode);
          return;
        }
        if (shouldTriggerHandShortcut(e, shortcutCtx)) {
          e.preventDefault();
          e.stopPropagation();
          audioEngine.unlock();
          audioEngine.playClickPulse();
          void this.handControl.toggle();
        }
      },
      { capture: true }
    );

    window.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.code === 'Space') {
        const activeTag = document.activeElement?.tagName;
        if (
          activeTag !== 'INPUT' &&
          activeTag !== 'TEXTAREA' &&
          activeTag !== 'SELECT' &&
          activeTag !== 'BUTTON' &&
          !this.visorFx.isColdBootRunning()
        ) {
          e.preventDefault();
          this.triggerTacticalSonar(true);
          return;
        }
      }

      if (e.key !== 'Escape') return;
      if (this.visorFx.isColdBootRunning()) {
        this.visorFx.skipColdBoot();
      } else if (
        this.activeRequestId ||
        this.demoActive ||
        this.sandboxInteractiveActive ||
        this.presentationActive
      ) {
        this.abortActiveStream();
      } else if (this.wings.isRadialOpen()) {
        this.wings.closeRadial();
      } else if (this.wings.isAnyDrawerOpen()) {
        audioEngine.playClickPulse();
        this.wings.closeAllDrawers();
      } else if (this.readout.getOpenNodeId()) {
        audioEngine.playClickPulse();
        this.readout.closePod();
      } else if (this.vaultModal.classList.contains('is-open')) {
        this.closeVaultModal();
      } else if (document.getElementById('optical-modal')?.classList.contains('is-open')) {
        this.opticalLink.close();
      } else {
        this.closeSlashPopover();
      }
    });

    // Vault & Provider Modal
    document.getElementById('btn-key-vault')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.openVaultModal();
    });
    document.getElementById('btn-vault-close')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.closeVaultModal();
    });
    document.querySelectorAll<HTMLButtonElement>('[data-provider-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.providerPick as ProviderMode | undefined;
        if (!picked) return;
        audioEngine.playClickPulse();
        this.setVaultProviderTab(picked);
      });
    });
    document.getElementById('btn-vault-reveal')?.addEventListener('click', (e) => {
      audioEngine.playClickPulse();
      const btn = e.currentTarget as HTMLButtonElement;
      const reveal = this.vaultInput.type === 'password';
      this.vaultInput.type = reveal ? 'text' : 'password';
      btn.textContent = reveal ? 'HIDE' : 'SHOW';
    });
    document.getElementById('btn-vault-local-reveal')?.addEventListener('click', (e) => {
      audioEngine.playClickPulse();
      const btn = e.currentTarget as HTMLButtonElement;
      const reveal = this.vaultLocalKeyInput.type === 'password';
      this.vaultLocalKeyInput.type = reveal ? 'text' : 'password';
      btn.textContent = reveal ? 'HIDE' : 'SHOW';
    });
    document.getElementById('btn-vault-quick-sandbox')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.activateSandboxMode(true);
    });
    document.getElementById('btn-vault-sandbox-now')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.activateSandboxMode(true);
    });
    document.getElementById('btn-vault-run-demo')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.activateSandboxMode(false);
      this.closeVaultModal();
      this.startDynamicDemo();
    });
    document.getElementById('btn-vault-save')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      if (this.modalProviderTab === 'GEMINI') {
        const val = this.vaultInput.value.trim();
        if (!val) {
          audioEngine.playFault();
          this.vaultStatusText.textContent =
            'ERR // GEMINI KEY CANNOT BE EMPTY (OR CLICK [USE SANDBOX])';
          return;
        }
        localStorage.setItem(API_KEY_STORAGE, val);
        this.providerMode = 'GEMINI';
        this.liveModelVersion = 'gemini-3.1-flash-lite';
        this.saveProviderPrefs();
        this.logRuntimeEvent('MODE', 'PROVIDER -> GEMINI');
      } else if (this.modalProviderTab === 'LOCAL_OPENAI') {
        const rawUrl = this.vaultLocalUrlInput.value.trim() || DEFAULT_LOCAL_BASE_URL;
        if (!isValidHttpEndpointUrl(rawUrl)) {
          audioEngine.playFault();
          this.vaultStatusText.textContent =
            'ERR // INVALID ENDPOINT URL (USE http://localhost:11434/v1 OR https://...)';
          return;
        }
        this.localBaseUrl = normalizeLocalOpenAIBaseUrl(rawUrl);
        this.localModel = this.vaultLocalModelInput.value.trim() || DEFAULT_LOCAL_MODEL;
        const localKey = this.vaultLocalKeyInput.value.trim();
        if (localKey) {
          localStorage.setItem(LOCAL_API_KEY_STORAGE, localKey);
        } else {
          localStorage.removeItem(LOCAL_API_KEY_STORAGE);
        }
        this.providerMode = 'LOCAL_OPENAI';
        this.liveModelVersion = this.localModel;
        this.saveProviderPrefs();
        this.logRuntimeEvent('MODE', `PROVIDER -> LOCAL_OPENAI (${this.localModel})`);
      } else {
        this.activateSandboxMode(true);
        return;
      }

      this.syncVaultStatus();
      this.syncThemeAndLocaleChrome();
      this.setState('STANDBY');
      this.closeVaultModal();
      const pending = this.pendingFallbackPrompt;
      this.pendingFallbackPrompt = null;
      if (pending) {
        this.commandInput.value = pending;
        this.resizeCommandInput();
        this.updateTxStatus();
        void this.handleTransmit();
      }
    });
    document.getElementById('btn-vault-purge')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      localStorage.removeItem(API_KEY_STORAGE);
      localStorage.removeItem(LOCAL_API_KEY_STORAGE);
      this.vaultInput.value = '';
      this.vaultLocalKeyInput.value = '';
      this.syncVaultStatus();
      if (this.providerMode === 'GEMINI') {
        this.setState('VAULT_LOCKED');
      }
    });
    this.vaultModal.addEventListener('click', (e) => {
      if (e.target === this.vaultModal) this.closeVaultModal();
    });

    // Optical & Voice Controls
    document.getElementById('btn-optical-link')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.opticalLink.open();
    });

    const micBtn = document.getElementById('btn-voice-in')!;
    micBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      if (!audioEngine.isVoiceActive()) {
        this.voiceBasePrefix = this.commandInput.value.trim();
        this.hideVoiceToast();
      }
      void audioEngine.startVoiceInput({
        onTranscript: ({ committed, interim }) => {
          const combined = [this.voiceBasePrefix, committed, interim].filter(Boolean).join(' ');
          if (committed.trim() || interim.trim()) {
            this.turnInputFromVoice = true;
          }
          this.commandInput.value = combined;
          this.resizeCommandInput();
          this.updateTxStatus();
          if (this.state === 'STANDBY' || this.state === 'ARMED_INPUT') {
            this.setState(combined.trim() ? 'ARMED_INPUT' : 'STANDBY');
          }
        },
        onStatus: (status, active, isError) => {
          this.cmdStatusLeft.textContent = status;
          this.cmdStatusLeft.classList.toggle('is-error', Boolean(isError));
          micBtn.classList.toggle('is-cognition-active', active);
          micBtn.classList.toggle('is-voice-error', Boolean(isError));
          micBtn.textContent = active ? 'MIC:LIVE' : 'MIC';
          if (isError) {
            this.logRuntimeEvent('ERROR', `VOICE_ERR: ${status}`);
            this.showVoiceToast(status, true);
          } else if (active) {
            this.hideVoiceToast();
          }
        },
        onComplete: (finalText, hadError) => {
          if (finalText) {
            const combined = [this.voiceBasePrefix, finalText].filter(Boolean).join(' ');
            this.turnInputFromVoice = true;
            this.commandInput.value = combined;
            this.resizeCommandInput();
            this.updateTxStatus();
            if (this.state === 'STANDBY' || this.state === 'ARMED_INPUT') {
              this.setState('ARMED_INPUT');
            }
            this.commandInput.focus();
            const len = this.commandInput.value.length;
            this.commandInput.setSelectionRange(len, len);
          } else if (!hadError) {
            this.commandInput.value = this.voiceBasePrefix;
            this.resizeCommandInput();
            this.updateTxStatus();
            if (this.state === 'STANDBY' || this.state === 'ARMED_INPUT') {
              this.setState(this.commandInput.value.trim() ? 'ARMED_INPUT' : 'STANDBY');
            }
          }
        }
      });
    });

    // Command Crosshair Input + Keystroke-to-Core Data Injection
    this.commandInput.addEventListener('beforeinput', (e) => {
      if (this.suppressLineBreak && e.inputType === 'insertLineBreak') {
        e.preventDefault();
        this.suppressLineBreak = false;
      }
    });

    this.commandInput.addEventListener('focus', () => {
      if (!audioEngine.isVoiceActive()) {
        this.clearStickyCommandStatusError();
      }
    });

    this.commandInput.addEventListener('input', (e) => {
      this.clearStickyCommandStatusError();
      if (!this.commandInput.value.trim()) {
        this.turnInputFromVoice = false;
      }
      if (this.suppressLineBreak) {
        this.suppressLineBreak = false;
        if (this.commandInput.value === '\n') {
          this.commandInput.value = '';
        }
      }
      audioEngine.playKeystroke();
      this.core3D.triggerKeystrokeImpulse();

      const inputEv = e as InputEvent;
      const char = inputEv.data?.slice(-1) || this.commandInput.value.slice(-1);
      if (char && char !== '\n') {
        const rect = this.commandInput.getBoundingClientRect();
        const approxX = Math.min(
          rect.right - 12,
          rect.left + 12 + (this.commandInput.selectionStart % 48) * 7.5
        );
        this.visorFx.spawnKeystrokeSpark(char, approxX, rect.top + 8);
      }

      this.resizeCommandInput();
      this.updateTxStatus();
      this.updateSlashPopover();

      if (this.state === 'STANDBY' || this.state === 'ARMED_INPUT') {
        this.setState(this.commandInput.value.trim() ? 'ARMED_INPUT' : 'STANDBY');
      }
    });

    this.commandInput.addEventListener('keydown', (e) => {
      if (this.slashPopover.classList.contains('is-open')) {
        const items = Array.from(
          this.slashPopover.querySelectorAll<HTMLButtonElement>('.slash-option')
        );
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          this.slashIndex = (this.slashIndex + 1) % Math.max(1, items.length);
          this.highlightSlashItem(items);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          this.slashIndex = (this.slashIndex - 1 + items.length) % Math.max(1, items.length);
          this.highlightSlashItem(items);
          return;
        }
        if (e.key === 'Tab' && items.length > 0) {
          const chosen = items[this.slashIndex];
          if (chosen) {
            e.preventDefault();
            this.commandInput.value = `${chosen.dataset.cmd} `;
            this.closeSlashPopover();
            this.updateTxStatus();
            return;
          }
        }
        if (e.key === 'Enter' && !e.shiftKey && items.length > 0) {
          const chosen = items[this.slashIndex];
          const trimmed = this.commandInput.value.trim().toLowerCase();
          if (chosen && trimmed !== chosen.dataset.cmd && !trimmed.includes(' ')) {
            e.preventDefault();
            this.commandInput.value = `${chosen.dataset.cmd} `;
            this.closeSlashPopover();
            this.updateTxStatus();
            return;
          }
        }
      }

      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        this.suppressLineBreak = true;
        window.setTimeout(() => {
          this.suppressLineBreak = false;
        }, 50);
        this.closeSlashPopover();
        void this.handleTransmit();
      }
    });

    this.commandInput.addEventListener('paste', (e) => {
      const files = Array.from(e.clipboardData?.files || []).filter((f) =>
        f.type.startsWith('image/')
      );
      if (files.length > 0) {
        e.preventDefault();
        void this.opticalLink.ingestFiles(files);
      }
    });

    this.sendAbortBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      if (
        this.activeRequestId ||
        this.demoActive ||
        this.sandboxInteractiveActive ||
        this.presentationActive
      ) {
        this.abortActiveStream();
      } else {
        void this.handleTransmit();
      }
    });

    const dropOverlay = document.getElementById('dropzone-overlay')!;
    let dragCounter = 0;
    window.addEventListener('dragenter', (e) => {
      if (e.dataTransfer?.types.includes('Files')) {
        dragCounter++;
        dropOverlay.classList.add('is-active');
      }
    });
    window.addEventListener('dragleave', () => {
      dragCounter = Math.max(0, dragCounter - 1);
      if (dragCounter === 0) dropOverlay.classList.remove('is-active');
    });
    window.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    window.addEventListener('drop', (e) => {
      e.preventDefault();
      dragCounter = 0;
      dropOverlay.classList.remove('is-active');
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length > 0) {
        void this.opticalLink.ingestFiles(files);
      }
    });
  }

  private cancelHoldTimer(): void {
    if (this.coreHoldTimer !== null) {
      window.clearTimeout(this.coreHoldTimer);
      this.coreHoldTimer = null;
    }
  }

  private buildOrbitalMagnetCandidates(
    callouts: readonly ProjectedCallout[]
  ): OrbitalMagnetCandidate[] {
    const candidates: OrbitalMagnetCandidate[] = [];
    for (let i = 0; i < callouts.length; i++) {
      const c = callouts[i];
      candidates.push({
        id: c.id,
        x: c.x,
        y: c.y,
        depthNorm: c.depthNorm,
        frontHemisphere: c.frontHemisphere,
        frontBiasWeight: c.frontBiasWeight,
        behind: c.behind,
        behindCore: c.behindCore,
        occlusion: c.occlusion,
        depthScale: c.depthScale,
        cardRect: this.visorFx.getNodeVisualRect(c.id)
      });
    }
    return candidates;
  }

  private scrollActivePodByHandDelta(dragDeltaY: number): void {
    if (!Number.isFinite(dragDeltaY) || Math.abs(dragDeltaY) < 0.25) return;
    const nodeId = this.readout.getOpenNodeId();
    if (!nodeId) return;
    const containerId =
      nodeId === 'COGNITION'
        ? 'cognition-stream'
        : nodeId === 'AGENT_OPS'
          ? 'agent-steps-list'
          : nodeId === 'ARTIFACT_BAY'
            ? 'artifact-viewer'
            : nodeId === 'MEMORY'
              ? 'pod-scroll'
              : null;
    const el = containerId
      ? document.getElementById(containerId)
      : document.querySelector<HTMLElement>('#orbital-inspector-pod .pod-tel-content');
    if (!el) return;
    const delta = -dragDeltaY * 1.45;
    if (typeof el.scrollBy === 'function') {
      el.scrollBy(0, delta);
    } else {
      el.scrollTop += delta;
    }
  }

  private recenterHandStage(announce = true): void {
    this.handControl.setViewLocked(false);
    this.handControl.resetGestureState();
    this.spatialFlight.reset();
    this.nativeSpatialManeuver = 'IDLE';
    this.nativeSpatialDwellProgress = 0;
    this.core3D.recenterHandStage();
    this.handPendingGlobeFrame = null;
    this.handPendingActionFrame = null;
    this.handCursorStabilizer.reset();
    this.handSecondaryFollower.reset();
    this.handCursorFreezeState = 'FREE';
    this.handPrePinchRingActive = false;
    this.handCursorFrozen = false;
    this.handFistTtsLatched = false;
    if (announce) {
      audioEngine.unlock();
      audioEngine.playCoreResonanceTap(0);
      this.showSnapshotStatusHint('HANDS // STAGE RECENTERED');
      this.logRuntimeEvent('MODE', 'HAND_STAGE_RECENTER');
    }
  }

  private mergePendingHandFrame(
    existing: HandGestureFrame | null,
    incoming: HandGestureFrame
  ): HandGestureFrame {
    if (!existing) {
      return { ...incoming };
    }
    const sameGesture = existing.activeGesture === incoming.activeGesture;
    return {
      ...incoming,
      pinchDeltaX: sameGesture ? existing.pinchDeltaX + incoming.pinchDeltaX : incoming.pinchDeltaX,
      pinchDeltaY: sameGesture ? existing.pinchDeltaY + incoming.pinchDeltaY : incoming.pinchDeltaY,
      spreadDelta: sameGesture ? existing.spreadDelta + incoming.spreadDelta : incoming.spreadDelta,
      fistDragDeltaX: sameGesture
        ? (existing.fistDragDeltaX ?? 0) + (incoming.fistDragDeltaX ?? 0)
        : (incoming.fistDragDeltaX ?? 0),
      fistDragDeltaY: sameGesture
        ? (existing.fistDragDeltaY ?? 0) + (incoming.fistDragDeltaY ?? 0)
        : (incoming.fistDragDeltaY ?? 0),
      twoHandPanDeltaX: sameGesture
        ? (existing.twoHandPanDeltaX ?? 0) + (incoming.twoHandPanDeltaX ?? 0)
        : (incoming.twoHandPanDeltaX ?? 0),
      twoHandPanDeltaY: sameGesture
        ? (existing.twoHandPanDeltaY ?? 0) + (incoming.twoHandPanDeltaY ?? 0)
        : (incoming.twoHandPanDeltaY ?? 0),
      twoHandTiltDelta: sameGesture
        ? (existing.twoHandTiltDelta ?? 0) + (incoming.twoHandTiltDelta ?? 0)
        : (incoming.twoHandTiltDelta ?? 0),
      swipeEvent: incoming.swipeEvent ?? existing.swipeEvent,
      fistTriggered: existing.fistTriggered || incoming.fistTriggered,
      fistReleased: existing.fistReleased || incoming.fistReleased
    };
  }

  /**
   * Direct ephemeral RAM-only feed for `aegis-spatial-bus/v1` 30 Hz frames in `NATIVE_WS` mode.
   * Never logged and never exported in `Alt+Shift+D` snapshots.
   */
  private handleNativeSpatialFrame(msg: SpatialHandFrameMessage): void {
    this.nativeSpatialHandsCount = Math.min(2, msg.hands.length) as 0 | 1 | 2;
    const nowMs = performance.now();
    const mouseActive =
      this.coreKinetics.isPointerActive() || nowMs < this.handMouseTakeoverUntilMs;
    const modalBlocking =
      this.visorFx.isColdBootRunning() ||
      this.wings.isRadialOpen() ||
      this.wings.isAnyDrawerOpen() ||
      this.vaultModal.classList.contains('is-open') ||
      Boolean(this.opticalModalEl?.classList.contains('is-open'));
    this.spatialFlight.pushSpatialFrame(msg, {
      viewLocked: this.handControl.isViewLocked(),
      mouseActive,
      modalBlocking
    });
  }

  /**
   * Non-blocking async worker callback: writes strictly to ephemeral RAM latest-frame buffers
   * and increments `handSensorPacketSeq` so `OneEuroFilter2D` runs strictly ONCE per fresh packet.
   */
  private handleHandGestureFrame(
    frame: HandGestureFrame,
    telemetry: HandTrackingTelemetry
  ): void {
    this.handLatestTelemetry = telemetry;
    this.handLatestFrame = frame;
    if (this.handControl.getTransport() === 'NATIVE_WS') {
      return;
    }
    this.handSensorPacketSeq++;
    this.handLastSensorTsMs = frame.timestampMs;
    this.handPendingGlobeFrame = this.mergePendingHandFrame(this.handPendingGlobeFrame, frame);
    this.handPendingActionFrame = this.mergePendingHandFrame(this.handPendingActionFrame, frame);
    this.handRadarDirty = true;
  }

  /**
   * Consumes freshly buffered worker 3D globe deltas right before `core3D.updateAndRender(dt)`,
   * releasing macro satellite focus on Fist-Drag / 2-Hand Explore so the 3D globe spins freely
   * even while an Inspector Pod remains open.
   */
  private feedPendingHandGlobeMotion(nowMs: number): void {
    const frame = this.handPendingGlobeFrame;
    if (!frame) return;
    this.handPendingGlobeFrame = null;

    if (!this.handControl.isEnabled()) return;

    const mouseActive =
      this.coreKinetics.isPointerActive() || nowMs < this.handMouseTakeoverUntilMs;
    const modalBlocking =
      this.visorFx.isColdBootRunning() ||
      this.wings.isRadialOpen() ||
      this.wings.isAnyDrawerOpen() ||
      this.vaultModal.classList.contains('is-open') ||
      Boolean(this.opticalModalEl?.classList.contains('is-open'));

    const resolved = resolveHandGlobeFeedFrame({
      frame,
      handsDetected: this.handLatestTelemetry.handsDetected,
      mouseActive,
      modalBlocking
    });

    if (resolved.releaseSatelliteFocus && this.core3D.hasActiveSatelliteFocus()) {
      this.director.engageManualOverride();
      this.core3D.releaseFocusToFreeCamera(0.6);
    }

    this.core3D.applyHandGestureFrame(resolved.frame);
  }

  private handleHandStatusChange(diag: HandControlDiagnosticsSnapshot): void {
    if (this.btnHandControl && diag.status !== this.lastHandBtnStatus) {
      this.lastHandBtnStatus = diag.status;
      this.btnHandControl.classList.toggle(
        'is-active',
        diag.status === 'NO_HAND' || diag.status === 'TRACKING' || diag.status === 'LOCKED'
      );
      this.btnHandControl.classList.toggle('is-cognition-active', diag.status === 'INIT');
      this.btnHandControl.classList.toggle('is-voice-error', diag.status === 'FALLBACK');
      this.btnHandControl.textContent =
        diag.status === 'INIT'
          ? '[HANDS:INIT]'
          : diag.status === 'NO_HAND'
            ? '[HANDS:WAIT]'
            : diag.status === 'TRACKING'
              ? '[HANDS:ON]'
              : diag.status === 'LOCKED'
                ? '[HANDS:LOCK]'
                : diag.status === 'FALLBACK'
                  ? diag.fallbackReason === 'DAEMON_OFFLINE'
                    ? '[HANDS:OFFLINE]'
                    : '[HANDS:MOUSE]'
                  : '[HANDS]';
    }

    if (diag.status === 'OFF' || diag.status === 'FALLBACK') {
      this.resetHandUiState();
      this.core3D.resetHandControls();
    } else {
      this.core3D.setHandViewLocked(diag.viewLocked);
    }

    if (diag.status === 'NO_HAND' && this.handLatestTelemetry.handsDetected !== 0) {
      this.handLatestTelemetry = {
        handsDetected: 0,
        primaryCursor: null,
        secondaryCursor: null,
        pinchRatio: 0,
        rawPinchRatio: 1.2,
        prePinchActive: false,
        skeletons: []
      };
      this.handLatestFrame = null;
      this.spatialFlight.reset();
      this.core3D.clearSpatialHandVisual();
      this.nativeSpatialManeuver = 'IDLE';
      this.nativeSpatialDwellProgress = 0;
      this.nativeSpatialHandsCount = 0;
      this.handPendingGlobeFrame = null;
      this.handPendingActionFrame = null;
      this.handCursorStabilizer.reset();
      this.handSecondaryFollower.reset();
      this.handCursorFreezeState = 'FREE';
      this.handPrePinchRingActive = false;
      this.handCursorFrozen = false;
      this.handPinchClassifier.cancel(performance.now());
      this.handPinchPhase = 'IDLE';
      this.handRadarDirty = true;
    }

    if (diag.status !== 'FALLBACK' || diag.status !== this.lastLoggedHandStatus) {
      this.handFallbackDismissed = false;
    }

    if (this.handFallbackHideTimer !== null) {
      window.clearTimeout(this.handFallbackHideTimer);
      this.handFallbackHideTimer = null;
    }
    if (diag.status === 'FALLBACK') {
      this.handFallbackHideTimer = window.setTimeout(() => {
        this.handFallbackHideTimer = null;
        if (this.handHudIndicator && this.handControl.getDiagnostics().status === 'FALLBACK') {
          this.handFallbackDismissed = true;
          this.handHudIndicator.hidden = true;
          this.lastHandHudKey = '';
        }
      }, 4800);
    }

    this.lastLoggedHandStatus = diag.status;
    const majorStatus: HandControlStatus = diag.status === 'NO_HAND' ? 'TRACKING' : diag.status;
    if (majorStatus !== this.lastMajorHandStatus) {
      this.lastMajorHandStatus = majorStatus;
      const reasonSuffix = diag.fallbackReason ? ` (${diag.fallbackReason})` : '';
      this.logRuntimeEvent('MODE', `HAND_CONTROL -> ${diag.status}${reasonSuffix}`);
      if (diag.status === 'INIT') {
        this.showSnapshotStatusHint(
          diag.transport === 'NATIVE_WS'
            ? 'HANDS // CONNECTING TO NATIVE SPATIAL DAEMON (ws://127.0.0.1:8765/v1/stream)'
            : `HANDS // INITIALIZING MEDIAPIPE WORKER (${HAND_CAPTURE_RESOLUTION} @ ${HAND_DEFAULT_FPS_CAP} FPS)`
        );
      } else if (majorStatus === 'TRACKING') {
        this.handEnabledAtMs = performance.now();
        this.handMouseTakeoverUntilMs = 0;
        this.refreshHandHitTargetCache();
        const delegateTag =
          diag.transport === 'NATIVE_WS' ? 'NATIVE' : this.handControl.getActiveDelegate();
        const modeTag = this.handControl.getNumHands() === 2 ? '2-HAND' : '1-HAND';
        this.showSnapshotStatusHint(
          diag.transport === 'NATIVE_WS'
            ? 'HANDS // NATIVE 2H ACTIVE • 1H PINCH ORBIT • 2H PINCH FLY-IN/PAN • FIST LOCK'
            : `HANDS // ACTIVE (${modeTag}${delegateTag ? ` · ${delegateTag}` : ''}) • PINCH TAP/DRAG • FIST ORBIT`
        );
      } else if (diag.status === 'FALLBACK') {
        this.showSnapshotStatusHint(
          diag.fallbackReason === 'DAEMON_OFFLINE'
            ? 'HANDS // DAEMON OFFLINE — RUN: npm run daemon (OR /hands browser)'
            : `HANDS // PASSIVE MOUSE FALLBACK (${diag.fallbackReason ?? 'UNAVAILABLE'})`
        );
      } else if (diag.status === 'OFF') {
        this.showSnapshotStatusHint('HANDS // DISABLED (CAMERA RELEASED)');
      }
      this.scheduleHandHitTargetCacheRefresh(30);
    }

    if (
      diag.transport !== 'NATIVE_WS' &&
      (diag.status === 'NO_HAND' || diag.status === 'TRACKING' || diag.status === 'LOCKED')
    ) {
      this.handRadarDirty = true;
      this.lastHandRadarRenderMs = -Infinity;
      this.renderHandRadar(diag, this.handLatestTelemetry);
      this.lastHandRadarRenderMs = performance.now();
      this.handRadarDirty = false;
    }

    this.syncHandHudIndicator(diag);
  }

  private syncHandHudIndicator(diag: HandControlDiagnosticsSnapshot): void {
    if (!this.handHudIndicator) return;
    const isNative = diag.transport === 'NATIVE_WS';
    const dwellValue = isNative ? this.nativeSpatialDwellProgress : diag.dwellProgress;
    const dwellPct = Math.round(Math.max(0, Math.min(1, dwellValue)) * 100);
    const handsCount = isNative ? this.nativeSpatialHandsCount : this.handLatestTelemetry.handsDetected;
    const hoverLabel = isNative ? '' : (this.handHoveredTarget?.label ?? '');
    const delegateTag = isNative ? 'NATIVE' : (this.handControl.getActiveDelegate() ?? '');
    const numHandsMode = isNative ? 2 : this.handControl.getNumHands();
    const transportTag = diag.transport ?? 'NATIVE_WS';
    const wsTag = diag.wsConnected ? '1' : '0';
    const rttRounded =
      isNative && typeof diag.wsRttMs === 'number' && Number.isFinite(diag.wsRttMs)
        ? Math.round(diag.wsRttMs)
        : -1;
    const nativeManeuver = isNative ? this.nativeSpatialManeuver : 'IDLE';
    const nativeInsideTag = isNative && this.nativeSpatialInside ? '1' : '0';
    const key = `${diag.status}|${diag.activeGesture}|${diag.viewLocked ? '1' : '0'}|${dwellPct}|${handsCount}|${numHandsMode}|${this.handPinchPhase}|${this.handCursorFreezeState}|${hoverLabel}|${diag.resolution}|${delegateTag}|${transportTag}|${wsTag}|${rttRounded}|${nativeManeuver}|${nativeInsideTag}|${diag.fallbackReason ?? ''}|${this.theme}|${this.handFallbackDismissed ? '1' : '0'}`;
    if (key === this.lastHandHudKey) return;
    this.lastHandHudKey = key;

    if (diag.status === 'OFF' || (diag.status === 'FALLBACK' && this.handFallbackDismissed)) {
      this.handHudIndicator.hidden = true;
      if (this.handHudRadar) this.handHudRadar.hidden = true;
      if (this.handHudActions) this.handHudActions.hidden = true;
      return;
    }

    this.handHudIndicator.hidden = false;
    this.handHudIndicator.dataset.handStatus = diag.status;
    this.handHudIndicator.dataset.handGesture = isNative ? nativeManeuver : diag.activeGesture;

    const showActiveControls =
      diag.status === 'NO_HAND' || diag.status === 'TRACKING' || diag.status === 'LOCKED';
    if (this.handHudRadar) {
      this.handHudRadar.hidden = isNative || !showActiveControls;
    }
    if (this.handHudActions) {
      const wasHidden = this.handHudActions.hidden;
      this.handHudActions.hidden = !showActiveControls;
      if (this.btnHandTwoHand) {
        this.btnHandTwoHand.hidden = isNative;
        if (!isNative) {
          this.btnHandTwoHand.classList.toggle('is-active', numHandsMode === 2);
          this.btnHandTwoHand.textContent =
            this.theme === 'CLASSROOM'
              ? numHandsMode === 2
                ? '[2 TANGAN:ON]'
                : '[2 TANGAN]'
              : numHandsMode === 2
                ? '[2-HAND:ON]'
                : '[2-HAND]';
        }
      }
      if (this.btnHandRecenter) {
        this.btnHandRecenter.textContent =
          this.theme === 'CLASSROOM' ? '[TENGAHKAN]' : '[RECENTER]';
      }
      if (!isNative && wasHidden !== this.handHudActions.hidden) {
        this.scheduleHandHitTargetCacheRefresh(30);
      }
    }
    if (!isNative && this.handRadarFrame) {
      const modeTag = numHandsMode === 2 ? '2H' : '1H';
      this.handRadarFrame.textContent = delegateTag
        ? `${diag.resolution} · ${modeTag} · ${delegateTag}`
        : `${diag.resolution} · ${modeTag}`;
    }

    const isClassroom = this.theme === 'CLASSROOM';
    if (this.handHudStatus) {
      if (isNative) {
        this.handHudStatus.textContent =
          diag.status === 'INIT'
            ? 'NATIVE // CONNECTING'
            : diag.status === 'FALLBACK'
              ? 'NATIVE // OFFLINE'
              : diag.viewLocked
                ? 'NATIVE // LOCKED'
                : 'NATIVE // 2H';
      } else {
        this.handHudStatus.textContent = isClassroom
          ? diag.status === 'INIT'
            ? 'Kamera // Memuat'
            : diag.status === 'NO_HAND'
              ? 'Kamera // Siap'
              : diag.status === 'TRACKING'
                ? 'Gestur // Aktif'
                : diag.status === 'LOCKED'
                  ? 'Gestur // Terkunci'
                  : 'Gestur // Mode Mouse'
          : `HANDS // ${diag.status}`;
      }
    }
    if (this.handHudGesture) {
      if (isNative) {
        this.handHudGesture.textContent =
          diag.status === 'FALLBACK'
            ? 'MOUSE'
            : diag.status === 'INIT'
              ? 'WS'
              : diag.status === 'NO_HAND'
                ? 'WAIT'
                : diag.viewLocked
                  ? 'LOCKED'
                  : nativeManeuver === 'FLY_IN'
                    ? 'FLY-IN'
                    : nativeManeuver === 'FLY_OUT'
                      ? 'FLY-OUT'
                      : nativeManeuver === 'FIST_HOLD'
                        ? 'LOCK...'
                        : nativeManeuver === 'ORBIT' || nativeManeuver === 'PAN'
                          ? nativeManeuver
                          : this.nativeSpatialInside
                            ? 'INSIDE'
                            : 'NEUTRAL';
      } else {
        this.handHudGesture.textContent =
          diag.status === 'FALLBACK'
            ? 'MOUSE'
            : diag.status === 'INIT'
              ? 'WASM'
              : diag.status === 'NO_HAND'
                ? 'NO HAND'
                : diag.viewLocked
                  ? 'LOCKED'
                  : diag.activeGesture === 'PINCH' && this.handPinchPhase === 'PINCH_DRAG'
                    ? 'DRAG'
                    : this.handCursorFreezeState === 'PRE_PINCH_FROZEN'
                      ? 'AIM LOCK'
                      : diag.activeGesture !== 'NONE'
                        ? diag.activeGesture
                        : hoverLabel
                          ? hoverLabel.slice(0, 10)
                          : handsCount === 2
                            ? '2 HANDS'
                            : '1 HAND';
      }
    }
    if (this.handHudSub) {
      if (isNative) {
        const rttPart = rttRounded >= 0 ? `RTT ${rttRounded}ms · ` : '';
        this.handHudSub.textContent =
          diag.status === 'FALLBACK'
            ? `${diag.fallbackReason ?? 'DAEMON_OFFLINE'} · RUN npm run daemon`
            : diag.status === 'INIT'
              ? 'WS LOOPBACK · 127.0.0.1:8765'
              : diag.status === 'NO_HAND'
                ? `${rttPart}2H READY · SHOW HANDS`
                : `${rttPart}${handsCount}H · 1H ORBIT · 2H FLY`;
      } else {
        const delegateSuffix = delegateTag ? ` · ${delegateTag}` : '';
        this.handHudSub.textContent =
          diag.status === 'FALLBACK'
            ? `${diag.fallbackReason ?? 'FALLBACK'} · MOUSE`
            : diag.status === 'NO_HAND'
              ? `SHOW HAND IN FRAME · ${numHandsMode}H`
              : hoverLabel
                ? `TARGET // ${hoverLabel}`
                : `${diag.resolution} · ${numHandsMode}H${delegateSuffix}`;
      }
    }
    if (this.handHudDwellArc) {
      const circumference = 65.97;
      const fill = diag.status === 'LOCKED' ? 1 : Math.max(0, Math.min(1, dwellValue));
      this.handHudDwellArc.style.strokeDashoffset = (circumference * (1 - fill)).toFixed(2);
    }
  }

  private scheduleHandHitTargetCacheRefresh(delayMs = 40): void {
    if (this.handHitRefreshTimer !== null) {
      window.clearTimeout(this.handHitRefreshTimer);
    }
    this.handHitRefreshTimer = window.setTimeout(() => {
      this.handHitRefreshTimer = null;
      this.refreshHandHitTargetCache();
    }, delayMs);
  }

  private refreshHandHitTargetCache(): void {
    if (this.handControl.getTransport() === 'NATIVE_WS') {
      this.cachedHudButtons = [];
      return;
    }
    const hudSpecs: Array<{
      id: string;
      label: string;
      padPx?: number;
      isHandToggle?: boolean;
      requiresDirectorBar?: boolean;
    }> = [
      { id: 'btn-think-pill', label: 'THINK' },
      { id: 'btn-standby-view', label: 'CORE_VIEW' },
      { id: 'btn-new-session-quick', label: '+NEW' },
      { id: 'btn-hand-control', label: 'HANDS', padPx: 0, isHandToggle: true },
      { id: 'btn-hand-twohand', label: '2-HAND', padPx: 6 },
      { id: 'btn-hand-recenter', label: 'RECENTER', padPx: 6 },
      { id: 'btn-focus-mode', label: 'FOCUS' },
      { id: 'btn-theme-cycle', label: 'THEME' },
      { id: 'btn-sonar-ping', label: 'PING' },
      { id: 'btn-kernel-pod', label: 'KERNEL' },
      { id: 'btn-wiretap-pod', label: 'WIRETAP' },
      { id: 'btn-key-vault', label: 'VAULT' },
      { id: 'btn-skip-trace', label: 'SKIP', requiresDirectorBar: true },
      { id: 'btn-voice-in', label: 'MIC' },
      { id: 'btn-optical-link', label: 'OPTICAL' }
    ];

    const nextHud: CachedHudHitTarget[] = [];
    for (const spec of hudSpecs) {
      const el = document.getElementById(spec.id);
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      nextHud.push({
        key: `btn:${spec.id}`,
        label: spec.label,
        el,
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        padPx: spec.padPx ?? 6,
        isHandToggle: Boolean(spec.isHandToggle),
        requiresDirectorBar: Boolean(spec.requiresDirectorBar)
      });
    }
    this.cachedHudButtons = nextHud;

    const podEl = document.getElementById('orbital-inspector-pod');
    const nextPodButtons: CachedPodRelHitTarget[] = [];
    if (podEl) {
      const measureRelToPod = (btnEl: HTMLElement) => {
        let x = 0;
        let y = 0;
        let cur: HTMLElement | null = btnEl;
        while (cur && cur !== podEl) {
          x += cur.offsetLeft;
          y += cur.offsetTop;
          cur = cur.offsetParent as HTMLElement | null;
        }
        return cur === podEl
          ? { relLeft: x, relTop: y, width: btnEl.offsetWidth, height: btnEl.offsetHeight }
          : null;
      };

      const closeBtn = document.getElementById('btn-close-orbital-pod');
      if (closeBtn) {
        const m = measureRelToPod(closeBtn);
        if (m && m.width > 0 && m.height > 0) {
          nextPodButtons.push({
            key: 'pod:close',
            label: 'CLOSE_POD',
            el: closeBtn,
            ...m
          });
        }
      }
      podEl.querySelectorAll<HTMLElement>('[data-pod-switch]').forEach((btn) => {
        const nodeId = btn.dataset.podSwitch;
        if (!nodeId) return;
        const m = measureRelToPod(btn);
        if (m && m.width > 0 && m.height > 0) {
          nextPodButtons.push({
            key: `pod:${nodeId}`,
            label: nodeId,
            el: btn,
            ...m
          });
        }
      });
    }
    this.cachedPodButtonOffsets = nextPodButtons;
  }

  private resolveHandHitTarget(
    cx: number,
    cy: number,
    callouts: readonly ProjectedCallout[],
    podSnap: PodSpatialSnapshot | null
  ): HandResolvedHitTarget | null {
    if (
      this.visorFx.isColdBootRunning() ||
      this.wings.isRadialOpen() ||
      this.wings.isAnyDrawerOpen() ||
      this.vaultModal.classList.contains('is-open') ||
      Boolean(this.opticalModalEl?.classList.contains('is-open'))
    ) {
      return null;
    }

    if (podSnap?.open && podSnap.visible) {
      const podLeft = podSnap.rect.left;
      const podTop = podSnap.rect.top;
      for (const btn of this.cachedPodButtonOffsets) {
        if (
          cx >= podLeft + btn.relLeft - 5 &&
          cx <= podLeft + btn.relLeft + btn.width + 5 &&
          cy >= podTop + btn.relTop - 5 &&
          cy <= podTop + btn.relTop + btn.height + 5
        ) {
          return {
            key: btn.key,
            kind: 'BUTTON',
            label: btn.label,
            el: btn.el
          };
        }
      }
    }

    const directorActive = !this.directorStatusBar.hidden;
    for (const btn of this.cachedHudButtons) {
      if (btn.requiresDirectorBar && !directorActive) continue;
      const pad = btn.padPx;
      if (
        cx >= btn.left - pad &&
        cx <= btn.right + pad &&
        cy >= btn.top - pad &&
        cy <= btn.bottom + pad
      ) {
        return {
          key: btn.key,
          kind: 'BUTTON',
          label: btn.label,
          el: btn.el,
          isHandToggle: btn.isHandToggle
        };
      }
    }

    if (
      podSnap?.open &&
      podSnap.visible &&
      cx >= podSnap.rect.left &&
      cx <= podSnap.rect.right &&
      cy >= podSnap.rect.top &&
      cy <= podSnap.rect.bottom
    ) {
      return null;
    }

    const hitCandidates: OrbitalMagnetCandidate[] = [];
    for (const id of HAND_ORBITAL_NODE_ORDER) {
      const btnEl = this.orbitalNodeButtons.get(id);
      if (btnEl?.closest('.orbital-node-anchor')?.classList.contains('is-quieted')) continue;
      const cardRect = this.visorFx.getNodeVisualRect(id);
      if (!cardRect) continue;
      const callout = callouts.find((c) => c.id === id);
      const cardHit =
        cx >= cardRect.left - 10 &&
        cx <= cardRect.left + cardRect.width + 10 &&
        cy >= cardRect.top - 10 &&
        cy <= cardRect.top + cardRect.height + 10;

      let beaconHit = false;
      if (callout && !callout.behind && !callout.behindCore) {
        const beaconRadius = Math.max(26, 30 * callout.depthScale);
        beaconHit = Math.hypot(cx - callout.x, cy - callout.y) <= beaconRadius;
      }

      if (cardHit || beaconHit) {
        hitCandidates.push({
          id,
          x: callout ? callout.x : cardRect.left + cardRect.width * 0.5,
          y: callout ? callout.y : cardRect.top + cardRect.height * 0.5,
          depthNorm: callout ? callout.depthNorm : 0.4,
          frontHemisphere: callout ? callout.frontHemisphere : true,
          frontBiasWeight: callout ? callout.frontBiasWeight : 0.7,
          behind: callout ? callout.behind : false,
          behindCore: callout ? callout.behindCore : false,
          occlusion: callout ? callout.occlusion : 0,
          depthScale: callout ? callout.depthScale : 1,
          cardRect
        });
      }
    }

    const bestNode = selectOrbitalMagneticTarget({
      cursorX: cx,
      cursorY: cy,
      candidates: hitCandidates,
      active: hitCandidates.length > 0
    }).targetNodeId;

    if (bestNode) {
      return {
        key: `node:${bestNode}`,
        kind: 'NODE',
        label: bestNode,
        nodeId: bestNode
      };
    }

    return null;
  }

  private resolveHandTargetByKey(key: string): HandResolvedHitTarget | null {
    if (key.startsWith('node:')) {
      const nodeId = key.slice(5) as OrbitalNodeId;
      if ((HAND_ORBITAL_NODE_ORDER as readonly string[]).includes(nodeId)) {
        return { key, kind: 'NODE', label: nodeId, nodeId };
      }
      return null;
    }
    const podMatch = this.cachedPodButtonOffsets.find((b) => b.key === key);
    if (podMatch) {
      return { key: podMatch.key, kind: 'BUTTON', label: podMatch.label, el: podMatch.el };
    }
    const hudMatch = this.cachedHudButtons.find((b) => b.key === key);
    if (hudMatch) {
      return {
        key: hudMatch.key,
        kind: 'BUTTON',
        label: hudMatch.label,
        el: hudMatch.el,
        isHandToggle: hudMatch.isHandToggle
      };
    }
    return null;
  }

  private setHandHoveredTarget(next: HandResolvedHitTarget | null, nowMs: number): void {
    const prevKey = this.handHoveredTarget?.key ?? null;
    const nextKey = next?.key ?? null;
    const nextEl: HTMLElement | null =
      next?.kind === 'NODE' && next.nodeId
        ? this.orbitalNodeButtons.get(next.nodeId) ?? null
        : next?.el ?? null;

    if (this.handHoveredEl && this.handHoveredEl !== nextEl) {
      this.handHoveredEl.classList.remove('is-hand-hover');
      this.handHoveredEl = null;
    }
    if (nextEl && this.handHoveredEl !== nextEl) {
      nextEl.classList.add('is-hand-hover');
      this.handHoveredEl = nextEl;
    }

    if (nextKey !== prevKey) {
      this.handHoveredTarget = next;
      if (next && nowMs - this.lastHandHoverAudioMs >= 120) {
        this.lastHandHoverAudioMs = nowMs;
        audioEngine.playHoverLock();
      }
    } else if (next) {
      this.handHoveredTarget = next;
    }
  }

  private triggerHandCursorClickFlash(): void {
    if (!this.handAirCursor) return;
    if (this.handClickFlashTimer !== null) {
      window.clearTimeout(this.handClickFlashTimer);
      this.handClickFlashTimer = null;
    }
    this.handAirCursor.classList.remove('is-click-flash');
    requestAnimationFrame(() => {
      this.handAirCursor?.classList.add('is-click-flash');
    });
    this.handClickFlashTimer = window.setTimeout(() => {
      this.handClickFlashTimer = null;
      this.handAirCursor?.classList.remove('is-click-flash');
    }, 240);
  }

  private executeHandPinchClick(
    target: HandResolvedHitTarget,
    clientX: number,
    clientY: number,
    nowMs: number
  ): void {
    if (target.kind === 'NODE' && target.nodeId) {
      audioEngine.unlock();
      audioEngine.playClickPulse();
      this.core3D.triggerShockwave(clientX, clientY);
      this.tactileHud.triggerShockwave(clientX, clientY);
      this.readout.togglePod(target.nodeId);
      this.triggerHandCursorClickFlash();
      this.scheduleHandHitTargetCacheRefresh(380);
      return;
    }

    if (target.kind === 'BUTTON' && target.el) {
      if (
        target.isHandToggle &&
        !canTriggerHandToggleClick({
          nowMs,
          handEnabledAtMs: this.handEnabledAtMs
        })
      ) {
        return;
      }
      audioEngine.unlock();
      this.core3D.triggerShockwave(clientX, clientY);
      this.tactileHud.triggerShockwave(clientX, clientY);
      target.el.click();
      this.triggerHandCursorClickFlash();
      this.scheduleHandHitTargetCacheRefresh(380);
    }
  }

  private clearHandAirSpanDom(): void {
    if (this.lastHandSpanMode !== 'NONE') {
      this.lastHandSpanMode = 'NONE';
      this.lastHandSpanCoordsKey = '';
      this.handAirSpanSvg?.removeAttribute('data-span-mode');
      this.handAirSpanSvg?.toggleAttribute('hidden', true);
    }
    if (this.lastHandTetherAnchorVisible) {
      this.lastHandTetherAnchorVisible = false;
      this.lastHandTetherAnchorKey = '';
      this.handAirTetherAnchor?.setAttribute('hidden', '');
    }
  }

  private resetHandUiState(): void {
    this.handLatestTelemetry = {
      handsDetected: 0,
      primaryCursor: null,
      secondaryCursor: null,
      pinchRatio: 0,
      rawPinchRatio: 1.2,
      prePinchActive: false,
      skeletons: []
    };
    this.handLatestFrame = null;
    this.spatialFlight.reset();
    this.core3D.clearSpatialHandVisual();
    this.nativeSpatialManeuver = 'IDLE';
    this.nativeSpatialDwellProgress = 0;
    this.nativeSpatialHandsCount = 0;
    this.handPendingGlobeFrame = null;
    this.handPendingActionFrame = null;
    this.handRadarDirty = false;
    this.lastHandRadarRenderMs = -Infinity;
    this.handCursorStabilizer.reset();
    this.handSecondaryFollower.reset();
    this.handCursorFreezeState = 'FREE';
    this.handPrePinchRingActive = false;
    this.handCursorFrozen = false;
    this.handRenderShouldShow = false;
    this.handRenderActiveGesture = 'NONE';
    this.handRenderHasSecondary = false;
    this.handPinchClassifier.reset();
    this.handFistTtsLatched = false;
    this.core3D.setHandOrbitTimeScale(1.0);
    this.handPinchPhase = 'IDLE';
    this.handCursorVisible = false;
    this.handSecondaryVisible = false;
    this.lastAirCursorAttrKey = '';
    this.lastAirSpanKey = '';
    this.lastHandCursorTransform = '';
    this.lastHandPinchRingOpacity = '';
    this.lastHandPinchRingTransform = '';
    this.lastHandDwellOffset = '';
    this.lastHandSecondaryTransform = '';
    this.lastHandSpanBadgeTransform = '';
    this.handAirCursor?.classList.remove('is-visible', 'is-click-flash');
    if (this.handAirCursorSecondary) this.handAirCursorSecondary.hidden = true;
    this.clearHandAirSpanDom();
    if (this.handAirSpanBadge) this.handAirSpanBadge.hidden = true;
    this.setHandHoveredTarget(null, performance.now());
  }

  private updateNativeSpatialFlightPreRender(
    dt: number,
    nowMs: number,
    diag: HandControlDiagnosticsSnapshot
  ): void {
    this.handRenderShouldShow = false;
    this.handRenderHasSecondary = false;
    this.handRenderActiveGesture = 'NONE';
    this.core3D.setHandOrbitTimeScale(1.0);
    if (this.handHoveredTarget !== null) {
      this.setHandHoveredTarget(null, nowMs);
    }

    const insideNow = this.core3D.isCameraInsideStructure();
    this.nativeSpatialInside = insideNow;

    if (
      !this.handControl.isEnabled() ||
      !diag.wsConnected ||
      diag.status === 'OFF' ||
      diag.status === 'INIT' ||
      diag.status === 'FALLBACK'
    ) {
      this.nativeSpatialManeuver = 'IDLE';
      this.nativeSpatialDwellProgress = 0;
      this.core3D.setSpatialHandVisual(null);
      this.syncHandHudIndicator(diag);
      return;
    }

    const clampDt = Math.max(0.001, Math.min(0.05, dt));
    const mouseBusy = this.coreKinetics.isPointerActive() || nowMs < this.handMouseTakeoverUntilMs;
    const modalBlocking =
      this.visorFx.isColdBootRunning() ||
      this.wings.isRadialOpen() ||
      this.wings.isAnyDrawerOpen() ||
      this.vaultModal.classList.contains('is-open') ||
      Boolean(this.opticalModalEl?.classList.contains('is-open'));
    const viewLocked = this.handControl.isViewLocked();
    const ttsSpeaking = audioEngine.hasPendingOrActiveSpeech() || this.corePulse.isActive();
    const panSpeedScale = Math.max(0.42, Math.min(1.45, this.core3D.getCameraCoreDistance() / 3.4));

    const out = this.spatialFlight.tick(clampDt, {
      viewLocked,
      mouseActive: mouseBusy,
      modalBlocking,
      ttsSpeaking,
      panSpeedScale
    });

    this.nativeSpatialManeuver = out.maneuver;
    this.nativeSpatialDwellProgress = out.fistDwellProgress;
    this.core3D.setSpatialHandVisual(out.visual);

    if (out.fistTtsInterruptTriggered) {
      this.handFistTtsLatched = true;
      audioEngine.cancelSpeech();
      this.corePulse.clear();
      this.speechGateOpen = false;
      this.gatedTtsBuffer = '';
      this.gatedSpeechFlush = false;
      if (!this.activeRequestId) {
        this.presentationActive = false;
        this.readout.setTurnPresentationActive(false);
        if (this.demoActive || this.sandboxInteractiveActive) {
          this.stopDemo({ returnDirector: true });
        } else {
          if (this.state === 'SYNTHESIS_STREAM' || this.state === 'COGNITION_STREAM') {
            this.setState('STANDBY');
          }
          if (!this.director.isManualOverride()) {
            this.director.returnToIdle();
          }
        }
      }
      audioEngine.unlock();
      audioEngine.playCoreResonanceTap(this.lastCorePanX);
      this.showSnapshotStatusHint('HANDS // TTS SPEECH INTERRUPTED');
      this.logRuntimeEvent('MODE', 'HAND_FIST_TTS_BARGE_IN');
    }

    if (out.fistLockTriggered && !modalBlocking) {
      const routing = resolveFistAction({
        ttsSpeaking: false,
        viewLocked
      });
      this.handControl.setViewLocked(routing.nextViewLocked);
      this.core3D.setHandViewLocked(routing.nextViewLocked);
      audioEngine.unlock();
      audioEngine.playCoreMagneticBrake(routing.nextViewLocked ? 0.65 : 0.4, this.lastCorePanX);
      this.showSnapshotStatusHint(
        routing.nextViewLocked
          ? 'HANDS // VIEW ORIENTATION LOCKED'
          : 'HANDS // VIEW ORIENTATION UNLOCKED'
      );
      this.logRuntimeEvent(
        'MODE',
        routing.nextViewLocked ? 'HAND_VIEW_LOCKED' : 'HAND_VIEW_UNLOCKED'
      );
    }

    const latestLocked = this.handControl.isViewLocked();
    if (out.releaseSatelliteFocus && this.core3D.hasActiveSatelliteFocus() && !latestLocked) {
      this.director.engageManualOverride();
      this.core3D.releaseFocusToFreeCamera(0);
    }

    if (out.activeFlight && !latestLocked && !mouseBusy && !modalBlocking) {
      this.core3D.applyFreeFlyDelta({
        yawDelta: out.yawDelta,
        pitchDelta: out.pitchDelta,
        logZoomDelta: out.logZoomDelta,
        dollyDelta: out.dollyDelta,
        panRight: out.panRight,
        panUp: out.panUp
      });
    }

    this.syncHandHudIndicator(this.handControl.getDiagnostics());
  }

  /**
   * Phase 1 (Pre-Render) 60 FPS hand cursor & channel arbitration step.
   * Runs strictly BEFORE `core3D.updateAndRender(dt)` while `OneEuroFilter2D` runs once per fresh packet.
   */
  private updateHandInteractionPreRender(dt: number, nowMs: number): void {
    const diag = this.handControl.getDiagnostics();
    if (diag.transport === 'NATIVE_WS') {
      this.updateNativeSpatialFlightPreRender(dt, nowMs, diag);
      return;
    }
    this.core3D.setSpatialHandVisual(null);
    const telemetry = this.handLatestTelemetry;
    const actionFrame = this.handPendingActionFrame;
    this.handPendingActionFrame = null;

    const mouseBusy = this.coreKinetics.isPointerActive() || nowMs < this.handMouseTakeoverUntilMs;
    const modalBlocking =
      this.visorFx.isColdBootRunning() ||
      this.wings.isRadialOpen() ||
      this.wings.isAnyDrawerOpen() ||
      this.vaultModal.classList.contains('is-open') ||
      Boolean(this.opticalModalEl?.classList.contains('is-open'));

    const shouldShow =
      this.handControl.isEnabled() &&
      (diag.status === 'TRACKING' || diag.status === 'LOCKED') &&
      telemetry.handsDetected > 0 &&
      telemetry.primaryCursor !== null &&
      !mouseBusy &&
      !modalBlocking;

    const prevProjection = this.lastCoreProjection;
    const callouts = prevProjection?.callouts ?? [];
    const podSnap = this.lastPodSnap;

    if (!shouldShow || !telemetry.primaryCursor) {
      this.handRenderShouldShow = false;
      this.handRenderHasSecondary = false;
      this.handRenderActiveGesture = 'NONE';
      this.core3D.setHandOrbitTimeScale(1.0);
      this.handCursorStabilizer.reset();
      this.handSecondaryFollower.reset();
      this.handCursorFreezeState = 'FREE';
      this.handPrePinchRingActive = false;
      this.handCursorFrozen = false;
      this.handPinchClassifier.cancel(nowMs);
      this.handPinchPhase = 'IDLE';
      if (!actionFrame || actionFrame.activeGesture !== 'FIST' || actionFrame.fistReleased) {
        this.handFistTtsLatched = false;
      }

      this.setHandHoveredTarget(null, nowMs);
      this.feedPendingHandGlobeMotion(nowMs);
      return;
    }

    const clampDt = Math.max(0.001, Math.min(0.05, dt));
    const activeGesture =
      actionFrame?.activeGesture ?? this.handLatestFrame?.activeGesture ?? diag.activeGesture;
    const magnetCandidates = this.buildOrbitalMagnetCandidates(callouts);
    let timeDilationFactor = 1.0;

    // Target-Only Pre-Pinch Freeze: only allow freeze when hovering an active clickable target
    const overClickableTarget =
      this.handHoveredTarget !== null ||
      (this.handCursorVisible &&
        this.resolveHandHitTarget(this.handDisplayX, this.handDisplayY, callouts, podSnap) !==
          null);

    const stabilized = this.handCursorStabilizer.update({
      dtSec: clampDt,
      nowMs,
      viewportW: this.viewportW,
      viewportH: this.viewportH,
      primaryCursorNorm: telemetry.primaryCursor,
      sensorSampleSeq: this.handSensorPacketSeq,
      sensorTimestampMs: this.handLastSensorTsMs,
      overClickableTarget,
      rawPinchRatio: telemetry.rawPinchRatio,
      activeGesture,
      handsDetected: telemetry.handsDetected,
      mouseActive: mouseBusy,
      magnetize: (x, y) => {
        const magnet = selectOrbitalMagneticTarget({
          cursorX: x,
          cursorY: y,
          candidates: magnetCandidates,
          active:
            activeGesture !== 'FIST' &&
            activeGesture !== 'SPREAD' &&
            telemetry.handsDetected === 1
        });
        timeDilationFactor = magnet.timeDilationFactor;
        return { x: magnet.magnetX, y: magnet.magnetY };
      }
    });

    if (stabilized.frozen) {
      const frozenMagnet = selectOrbitalMagneticTarget({
        cursorX: stabilized.renderX,
        cursorY: stabilized.renderY,
        candidates: magnetCandidates,
        active: true
      });
      timeDilationFactor = frozenMagnet.timeDilationFactor;
    } else if (
      activeGesture === 'FIST' ||
      activeGesture === 'SPREAD' ||
      telemetry.handsDetected >= 2
    ) {
      timeDilationFactor = 1.0;
    }

    this.handCursorFreezeState = stabilized.freezeState;
    this.handPrePinchRingActive = stabilized.prePinchRingActive;
    this.handCursorFrozen = stabilized.frozen;
    this.handRenderShouldShow = true;
    this.handRenderActiveGesture = activeGesture;
    this.core3D.setHandOrbitTimeScale(timeDilationFactor);

    this.handDisplayX = stabilized.renderX;
    this.handDisplayY = stabilized.renderY;
    this.core3D.setPointerScreen(this.handDisplayX, this.handDisplayY);

    if (telemetry.handsDetected === 2 && telemetry.secondaryCursor) {
      const secStep = this.handSecondaryFollower.step({
        dtSec: clampDt,
        viewportW: this.viewportW,
        viewportH: this.viewportH,
        normX: telemetry.secondaryCursor.x,
        normY: telemetry.secondaryCursor.y,
        sampleSeq: this.handSensorPacketSeq,
        sensorTimestampMs: this.handLastSensorTsMs
      });
      this.hand2DisplayX = secStep.displayX;
      this.hand2DisplayY = secStep.displayY;
      this.handRenderHasSecondary = true;
    } else {
      if (this.handRenderHasSecondary) {
        this.handSecondaryFollower.reset();
      }
      this.handRenderHasSecondary = false;
    }

    const hit = this.resolveHandHitTarget(
      this.handDisplayX,
      this.handDisplayY,
      callouts,
      podSnap
    );
    this.setHandHoveredTarget(hit, nowMs);

    const openPodNodeId = this.readout.getOpenNodeId();
    const isOverOpenPod = Boolean(
      podSnap?.open &&
        podSnap.visible &&
        this.handDisplayX >= podSnap.rect.left &&
        this.handDisplayX <= podSnap.rect.right &&
        this.handDisplayY >= podSnap.rect.top &&
        this.handDisplayY <= podSnap.rect.bottom
    );

    if (activeGesture !== 'FIST' || actionFrame?.fistReleased) {
      this.handFistTtsLatched = false;
    }

    // Channel Arbitration: Priority 1 (Two-Hand Explore) > Priority 2 (Fist) > Priority 3 (Pinch) > Priority 4 (Swipe)
    if (activeGesture === 'SPREAD' && telemetry.handsDetected >= 2) {
      this.handPinchClassifier.cancel(nowMs);
      this.handPinchPhase = 'IDLE';
    } else if (activeGesture === 'FIST') {
      this.handPinchClassifier.cancel(nowMs);
      this.handPinchPhase = 'IDLE';

      const latestFistDragging = Boolean(
        actionFrame?.fistDragging ?? this.handLatestFrame?.fistDragging
      );
      const ttsSpeaking = audioEngine.hasPendingOrActiveSpeech() || this.corePulse.isActive();
      const fistStationaryMs =
        actionFrame?.fistStationaryMs ?? this.handLatestFrame?.fistStationaryMs ?? 0;
      if (
        shouldTriggerFistTtsInterrupt({
          ttsSpeaking,
          activeGesture,
          fistDragging: latestFistDragging,
          fistStationaryMs,
          alreadyLatched: this.handFistTtsLatched
        })
      ) {
        this.handFistTtsLatched = true;
        audioEngine.cancelSpeech();
        this.corePulse.clear();
        this.speechGateOpen = false;
        this.gatedTtsBuffer = '';
        this.gatedSpeechFlush = false;
        if (!this.activeRequestId) {
          this.presentationActive = false;
          this.readout.setTurnPresentationActive(false);
          if (this.demoActive || this.sandboxInteractiveActive) {
            this.stopDemo({ returnDirector: true });
          } else {
            if (this.state === 'SYNTHESIS_STREAM' || this.state === 'COGNITION_STREAM') {
              this.setState('STANDBY');
            }
            if (!this.director.isManualOverride()) {
              this.director.returnToIdle();
            }
          }
        }
        audioEngine.unlock();
        audioEngine.playCoreResonanceTap(this.lastCorePanX);
        this.showSnapshotStatusHint('HANDS // TTS SPEECH INTERRUPTED');
        this.logRuntimeEvent('MODE', 'HAND_FIST_TTS_BARGE_IN');
      }

      if (
        actionFrame?.fistTriggered &&
        !latestFistDragging &&
        !ttsSpeaking &&
        !this.handFistTtsLatched &&
        !modalBlocking
      ) {
        const routing = resolveFistAction({
          ttsSpeaking: false,
          viewLocked: this.handControl.isViewLocked()
        });
        this.handControl.setViewLocked(routing.nextViewLocked);
        this.core3D.setHandViewLocked(routing.nextViewLocked);
        audioEngine.unlock();
        audioEngine.playCoreMagneticBrake(routing.nextViewLocked ? 0.65 : 0.4, this.lastCorePanX);
        this.showSnapshotStatusHint(
          routing.nextViewLocked
            ? 'HANDS // VIEW ORIENTATION LOCKED'
            : 'HANDS // VIEW ORIENTATION UNLOCKED'
        );
        this.logRuntimeEvent(
          'MODE',
          routing.nextViewLocked ? 'HAND_VIEW_LOCKED' : 'HAND_VIEW_UNLOCKED'
        );
      }
    } else {
      // Priority 3: Pinch Tap Everywhere / Precision Pod Scroll
      const pinchOut = this.handPinchClassifier.update({
        nowMs,
        activeGesture,
        handsDetected: telemetry.handsDetected,
        cursorX: stabilized.renderX,
        cursorY: stabilized.renderY,
        palmX: stabilized.livePalmX,
        palmY: stabilized.livePalmY,
        hoveredTargetKey: hit?.key ?? null,
        canStartDrag: isOverOpenPod && !modalBlocking,
        canClickEmptyCanvas: Boolean(openPodNodeId && !isOverOpenPod && !modalBlocking),
        mouseActive: mouseBusy,
        viewLocked: this.handControl.isViewLocked()
      });
      this.handPinchPhase = pinchOut.phase;

      if (pinchOut.clickTriggered) {
        if (pinchOut.clickTargetKey) {
          const clickTarget =
            hit?.key === pinchOut.clickTargetKey
              ? hit
              : this.resolveHandTargetByKey(pinchOut.clickTargetKey);
          if (clickTarget) {
            this.executeHandPinchClick(clickTarget, stabilized.renderX, stabilized.renderY, nowMs);
          }
        } else if (!isOverOpenPod && openPodNodeId) {
          audioEngine.unlock();
          audioEngine.playClickPulse();
          this.core3D.triggerShockwave(stabilized.renderX, stabilized.renderY);
          this.tactileHud.triggerShockwave(stabilized.renderX, stabilized.renderY);
          this.readout.closePod({ source: 'manual' });
          this.triggerHandCursorClickFlash();
          this.scheduleHandHitTargetCacheRefresh(60);
        }
      }

      if (activeGesture === 'PINCH' && pinchOut.allowPrecisionDrag) {
        this.scrollActivePodByHandDelta(pinchOut.dragDeltaY);
      }

      // Priority 4: Lowest-priority Swipe
      if (
        actionFrame?.swipeEvent &&
        !this.handControl.isViewLocked() &&
        !pinchOut.suppressSwipe &&
        hit === null &&
        !isOverOpenPod
      ) {
        const holoDiag = this.core3D.getHologramDiagnostics();
        if (holoDiag.active) {
          const nextPreset = cycleHologramPreset(holoDiag.label, actionFrame.swipeEvent);
          audioEngine.unlock();
          audioEngine.playClickPulse();
          void this.applyMorphHologramCommand(
            validateMorphHologramArgs({ mode: 'preset', preset: nextPreset })
          ).then((res) => {
            if (!res.superseded) {
              this.showSnapshotStatusHint(
                `HANDS // HOLOGRAM -> ${String(res.label ?? nextPreset)}`
              );
            }
          });
        } else {
          const nextNode = cycleOrbitalNode(this.readout.getOpenNodeId(), actionFrame.swipeEvent);
          audioEngine.unlock();
          audioEngine.playClickPulse();
          this.readout.openPod(nextNode, { source: 'manual' });
          this.showSnapshotStatusHint(`HANDS // NODE -> ${nextNode}`);
        }
      }
    }

    this.feedPendingHandGlobeMotion(nowMs);
  }

  /**
   * Phase 2 (Post-Render Write Phase) DOM visual flush for the 60 FPS Air Cursor,
   * dirty-guarded SVG span/tether overlays, and 15 FPS throttled radar canvas.
   */
  private flushHandVisualsPostRender(
    nowMs: number,
    projection: CoreProjectionSnapshot
  ): void {
    if (!this.handAirCursor) return;

    const diag = this.handControl.getDiagnostics();
    const telemetry = this.handLatestTelemetry;

    // Throttle #hand-radar-canvas to 15 FPS (66.7ms) while Air Cursor stays locked at 60 FPS
    if (diag.transport === 'NATIVE_WS') {
      this.handRadarDirty = false;
    } else if (this.handRadarDirty && nowMs - this.lastHandRadarRenderMs >= 66.7) {
      this.handRadarDirty = false;
      this.lastHandRadarRenderMs = nowMs;
      this.renderHandRadar(diag, telemetry);
    }

    if (!this.handRenderShouldShow) {
      if (this.handCursorVisible) {
        this.handCursorVisible = false;
        this.handAirCursor.classList.remove('is-visible');
      }
      if (this.handSecondaryVisible) {
        this.handSecondaryVisible = false;
        if (this.handAirCursorSecondary) this.handAirCursorSecondary.hidden = true;
        if (this.handAirSpanBadge) this.handAirSpanBadge.hidden = true;
      }
      this.clearHandAirSpanDom();
      return;
    }

    const activeGesture = this.handRenderActiveGesture;
    const hit = this.handHoveredTarget;

    const nextCursorTransform = `translate3d(${this.handDisplayX.toFixed(1)}px, ${this.handDisplayY.toFixed(1)}px, 0)`;
    if (nextCursorTransform !== this.lastHandCursorTransform) {
      this.lastHandCursorTransform = nextCursorTransform;
      this.handAirCursor.style.transform = nextCursorTransform;
    }
    if (!this.handCursorVisible) {
      this.handCursorVisible = true;
      this.handAirCursor.classList.add('is-visible');
    }

    if (this.handAirCursorPinchRing) {
      const hidePinchRing =
        activeGesture === 'FIST' || activeGesture === 'SPREAD' || telemetry.handsDetected === 2;
      const nextOpacity = hidePinchRing ? '0' : '1';
      if (nextOpacity !== this.lastHandPinchRingOpacity) {
        this.lastHandPinchRingOpacity = nextOpacity;
        this.handAirCursorPinchRing.style.opacity = nextOpacity;
      }
      const pinchScale = 1 - Math.max(0, Math.min(1, telemetry.pinchRatio)) * 0.72;
      const nextPinchTransform = `scale(${pinchScale.toFixed(3)})`;
      if (nextPinchTransform !== this.lastHandPinchRingTransform) {
        this.lastHandPinchRingTransform = nextPinchTransform;
        this.handAirCursorPinchRing.style.transform = nextPinchTransform;
      }
    }

    if (this.handAirCursorDwellArc) {
      const dwellCircumference = 175.93;
      const dwellFill =
        diag.status === 'LOCKED'
          ? 1
          : activeGesture === 'FIST'
            ? Math.max(0, Math.min(1, diag.dwellProgress))
            : 0;
      const nextOffset = (dwellCircumference * (1 - dwellFill)).toFixed(2);
      if (nextOffset !== this.lastHandDwellOffset) {
        this.lastHandDwellOffset = nextOffset;
        this.handAirCursorDwellArc.style.strokeDashoffset = nextOffset;
      }
    }

    const targetLock = hit ? '1' : '0';
    const handLocked = diag.viewLocked ? '1' : '0';
    const fistDragAttr = activeGesture === 'FIST' ? '1' : '0';
    const prePinchAttr = this.handPrePinchRingActive ? '1' : '0';
    const cursorFrozenAttr = this.handCursorFrozen ? '1' : '0';

    const tagText =
      diag.status === 'LOCKED'
        ? 'LOCKED'
        : activeGesture === 'FIST'
          ? 'ORBIT GLOBE'
          : telemetry.handsDetected === 2 || activeGesture === 'SPREAD'
            ? 'EXPLORE 3D'
            : this.handPinchPhase === 'PINCH_DRAG'
              ? 'SCROLL'
              : this.handPinchPhase === 'PINCH_PENDING'
                ? 'PINCH LOCK'
                : this.handCursorFreezeState === 'PRE_PINCH_FROZEN'
                  ? hit
                    ? `LOCK ${hit.label.slice(0, 6)}`
                    : 'AIM LOCK'
                  : hit
                    ? hit.label
                    : 'AIR';

    const attrKey = `${activeGesture}|${this.handPinchPhase}|${fistDragAttr}|${prePinchAttr}|${cursorFrozenAttr}|${targetLock}|${handLocked}|${tagText}`;
    if (attrKey !== this.lastAirCursorAttrKey) {
      this.lastAirCursorAttrKey = attrKey;
      this.handAirCursor.dataset.gesture = activeGesture;
      this.handAirCursor.dataset.pinchPhase = this.handPinchPhase;
      this.handAirCursor.dataset.fistDrag = fistDragAttr;
      this.handAirCursor.dataset.prePinch = prePinchAttr;
      this.handAirCursor.dataset.cursorFrozen = cursorFrozenAttr;
      this.handAirCursor.dataset.targetLock = targetLock;
      this.handAirCursor.dataset.handLocked = handLocked;
      if (this.handAirCursorTag) {
        this.handAirCursorTag.textContent = tagText;
      }
    }

    if (this.handRenderHasSecondary) {
      if (!this.handSecondaryVisible) {
        this.handSecondaryVisible = true;
        if (this.handAirCursorSecondary) this.handAirCursorSecondary.hidden = false;
        if (this.handAirSpanBadge) this.handAirSpanBadge.hidden = false;
      }
      if (this.lastHandSpanMode !== 'SPREAD') {
        this.lastHandSpanMode = 'SPREAD';
        if (this.handAirSpanSvg) {
          this.handAirSpanSvg.dataset.spanMode = 'SPREAD';
          this.handAirSpanSvg.removeAttribute('hidden');
        }
      }
      if (this.lastHandTetherAnchorVisible) {
        this.lastHandTetherAnchorVisible = false;
        this.lastHandTetherAnchorKey = '';
        this.handAirTetherAnchor?.setAttribute('hidden', '');
      }

      if (this.handAirCursorSecondary) {
        const nextSecTransform = `translate3d(${this.hand2DisplayX.toFixed(1)}px, ${this.hand2DisplayY.toFixed(1)}px, 0)`;
        if (nextSecTransform !== this.lastHandSecondaryTransform) {
          this.lastHandSecondaryTransform = nextSecTransform;
          this.handAirCursorSecondary.style.transform = nextSecTransform;
        }
      }

      const x1 = this.handDisplayX.toFixed(1);
      const y1 = this.handDisplayY.toFixed(1);
      const x2 = this.hand2DisplayX.toFixed(1);
      const y2 = this.hand2DisplayY.toFixed(1);
      const coordsKey = `${x1}|${y1}|${x2}|${y2}`;
      if (coordsKey !== this.lastHandSpanCoordsKey) {
        this.lastHandSpanCoordsKey = coordsKey;
        if (this.handAirSpanLine) {
          this.handAirSpanLine.setAttribute('x1', x1);
          this.handAirSpanLine.setAttribute('y1', y1);
          this.handAirSpanLine.setAttribute('x2', x2);
          this.handAirSpanLine.setAttribute('y2', y2);
        }
        if (this.handAirSpanLineCore) {
          this.handAirSpanLineCore.setAttribute('x1', x1);
          this.handAirSpanLineCore.setAttribute('y1', y1);
          this.handAirSpanLineCore.setAttribute('x2', x2);
          this.handAirSpanLineCore.setAttribute('y2', y2);
        }
      }
      if (this.handAirSpanBadge) {
        const midX = ((this.handDisplayX + this.hand2DisplayX) * 0.5).toFixed(1);
        const midY = ((this.handDisplayY + this.hand2DisplayY) * 0.5).toFixed(1);
        const nextBadgeTransform = `translate3d(${midX}px, ${midY}px, 0) translate(-50%, -50%)`;
        if (nextBadgeTransform !== this.lastHandSpanBadgeTransform) {
          this.lastHandSpanBadgeTransform = nextBadgeTransform;
          this.handAirSpanBadge.style.transform = nextBadgeTransform;
        }
        const spanPct = Math.round(
          (Math.hypot(
            this.handDisplayX - this.hand2DisplayX,
            this.handDisplayY - this.hand2DisplayY
          ) /
            Math.max(1, this.viewportW)) *
            100
        );
        const spanKey = `EXPLORE // ${spanPct}%`;
        if (spanKey !== this.lastAirSpanKey) {
          this.lastAirSpanKey = spanKey;
          this.handAirSpanBadge.textContent = spanKey;
        }
      }
    } else {
      if (this.handSecondaryVisible) {
        this.handSecondaryVisible = false;
        if (this.handAirCursorSecondary) this.handAirCursorSecondary.hidden = true;
        if (this.handAirSpanBadge) this.handAirSpanBadge.hidden = true;
      }

      if (activeGesture === 'FIST') {
        const anchorX = projection.coreX;
        const anchorY = projection.coreY;
        const x1 = this.handDisplayX.toFixed(1);
        const y1 = this.handDisplayY.toFixed(1);
        const x2 = anchorX.toFixed(1);
        const y2 = anchorY.toFixed(1);
        if (this.lastHandSpanMode !== 'TETHER') {
          this.lastHandSpanMode = 'TETHER';
          if (this.handAirSpanSvg) {
            this.handAirSpanSvg.dataset.spanMode = 'TETHER';
            this.handAirSpanSvg.removeAttribute('hidden');
          }
        }
        const coordsKey = `${x1}|${y1}|${x2}|${y2}`;
        if (coordsKey !== this.lastHandSpanCoordsKey) {
          this.lastHandSpanCoordsKey = coordsKey;
          if (this.handAirSpanLine) {
            this.handAirSpanLine.setAttribute('x1', x1);
            this.handAirSpanLine.setAttribute('y1', y1);
            this.handAirSpanLine.setAttribute('x2', x2);
            this.handAirSpanLine.setAttribute('y2', y2);
          }
          if (this.handAirSpanLineCore) {
            this.handAirSpanLineCore.setAttribute('x1', x1);
            this.handAirSpanLineCore.setAttribute('y1', y1);
            this.handAirSpanLineCore.setAttribute('x2', x2);
            this.handAirSpanLineCore.setAttribute('y2', y2);
          }
        }
        if (this.handAirTetherAnchor) {
          const anchorKey = `${x2}|${y2}`;
          if (anchorKey !== this.lastHandTetherAnchorKey) {
            this.lastHandTetherAnchorKey = anchorKey;
            this.handAirTetherAnchor.setAttribute('cx', x2);
            this.handAirTetherAnchor.setAttribute('cy', y2);
          }
          if (!this.lastHandTetherAnchorVisible) {
            this.lastHandTetherAnchorVisible = true;
            this.handAirTetherAnchor.removeAttribute('hidden');
          }
        }
      } else {
        this.clearHandAirSpanDom();
      }
    }
  }

  private renderHandRadar(
    diag: HandControlDiagnosticsSnapshot,
    telemetry: HandTrackingTelemetry
  ): void {
    const ctx = this.handRadarCtx;
    if (!ctx) return;
    if (diag.status !== 'NO_HAND' && diag.status !== 'TRACKING' && diag.status !== 'LOCKED') {
      return;
    }

    const w = 148;
    const h = 110;
    const pal = this.currentPalette;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = pal.bgHex;
    ctx.fillRect(0, 0, w, h);

    // Subtle 320x240 radar grid and active pointing safe box
    ctx.strokeStyle = `rgba(${pal.primaryRgb}, 0.14)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 4);
    ctx.lineTo(w * 0.5, h - 4);
    ctx.moveTo(4, h * 0.5);
    ctx.lineTo(w - 4, h * 0.5);
    ctx.stroke();

    const marginX = w * HAND_CURSOR_ACTIVE_BOUNDS.marginX;
    const marginY = h * HAND_CURSOR_ACTIVE_BOUNDS.marginY;
    ctx.strokeStyle = `rgba(${pal.primaryRgb}, 0.22)`;
    ctx.setLineDash([3, 3]);
    ctx.strokeRect(marginX, marginY, w - marginX * 2, h - marginY * 2);
    ctx.setLineDash([]);

    if (telemetry.handsDetected === 0 || telemetry.skeletons.length === 0) {
      const cx = w * 0.5;
      const cy = h * 0.5;
      ctx.strokeStyle = `rgba(${pal.cognitionRgb}, 0.56)`;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      // Center reticle brackets when awaiting hand inside 320x240 frame
      ctx.moveTo(cx - 14, cy - 6);
      ctx.lineTo(cx - 14, cy - 14);
      ctx.lineTo(cx - 6, cy - 14);
      ctx.moveTo(cx + 6, cy - 14);
      ctx.lineTo(cx + 14, cy - 14);
      ctx.lineTo(cx + 14, cy - 6);
      ctx.moveTo(cx - 14, cy + 6);
      ctx.lineTo(cx - 14, cy + 14);
      ctx.lineTo(cx - 6, cy + 14);
      ctx.moveTo(cx + 6, cy + 14);
      ctx.lineTo(cx + 14, cy + 14);
      ctx.lineTo(cx + 14, cy + 6);
      ctx.stroke();

      const noHandLabel =
        this.theme === 'CLASSROOM' ? 'TANGAN BELUM TERLIHAT' : 'NO HAND IN FRAME';
      if (this.handRadarLabel && this.lastHandRadarLabel !== noHandLabel) {
        this.lastHandRadarLabel = noHandLabel;
        this.handRadarLabel.textContent = noHandLabel;
      }
      return;
    }

    for (let handIdx = 0; handIdx < telemetry.skeletons.length; handIdx++) {
      const pts = telemetry.skeletons[handIdx];
      if (!pts || pts.length < 21) continue;

      const strokeColor =
        handIdx === 0
          ? diag.status === 'LOCKED' || diag.activeGesture === 'FIST'
            ? pal.cognitionHex
            : diag.activeGesture === 'PINCH' || diag.activeGesture === 'SPREAD'
              ? pal.okHex
              : pal.primaryHex
          : pal.okHex;

      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = handIdx === 0 ? 1.5 : 1.2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const [a, b] of HAND_SKELETON_CONNECTIONS) {
        const pa = pts[a];
        const pb = pts[b];
        ctx.moveTo(pa.x * w, pa.y * h);
        ctx.lineTo(pb.x * w, pb.y * h);
      }
      ctx.stroke();

      // Rigid Palm Anchor crosshair (0.25*#0 + 0.30*#5 + 0.30*#9 + 0.15*#17)
      const palmAnchor = computeRigidPalmAnchor(pts, { mirrorX: false });
      const pax = palmAnchor.x * w;
      const pay = palmAnchor.y * h;
      ctx.strokeStyle = pal.okHex;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(pax, pay, 3.2, 0, Math.PI * 2);
      ctx.moveTo(pax - 5.5, pay);
      ctx.lineTo(pax + 5.5, pay);
      ctx.moveTo(pax, pay - 5.5);
      ctx.lineTo(pax, pay + 5.5);
      ctx.stroke();

      // Pinch gap line between thumb tip (4) and index tip (8)
      const thumb = pts[4];
      const index = pts[8];
      if (handIdx === 0) {
        ctx.strokeStyle =
          telemetry.prePinchActive || telemetry.pinchRatio > 0.65
            ? pal.okHex
            : `rgba(${pal.cognitionRgb}, 0.72)`;
        ctx.lineWidth = telemetry.prePinchActive || telemetry.pinchRatio > 0.65 ? 1.6 : 1;
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(thumb.x * w, thumb.y * h);
        ctx.lineTo(index.x * w, index.y * h);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 21-point joint nodes batched into 2 beginPath() calls (16 joints + 5 fingertips)
      ctx.fillStyle = pal.pulseTextHex;
      ctx.beginPath();
      for (let i = 0; i < 21; i++) {
        if (i === 4 || i === 8 || i === 12 || i === 16 || i === 20) continue;
        const px = pts[i].x * w;
        const py = pts[i].y * h;
        ctx.moveTo(px + 1.3, py);
        ctx.arc(px, py, 1.3, 0, Math.PI * 2);
      }
      ctx.fill();

      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      for (const tipIdx of HAND_FINGERTIP_INDICES) {
        const r = tipIdx === 8 ? 2.5 : 2.0;
        const px = pts[tipIdx].x * w;
        const py = pts[tipIdx].y * h;
        ctx.moveTo(px + r, py);
        ctx.arc(px, py, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }

    const activeLabel = `${telemetry.handsDetected === 2 ? '2 HANDS' : '1 HAND'} · ${
      diag.activeGesture !== 'NONE' ? diag.activeGesture : 'TRACKING'
    }`;
    if (this.handRadarLabel && this.lastHandRadarLabel !== activeLabel) {
      this.lastHandRadarLabel = activeLabel;
      this.handRadarLabel.textContent = activeLabel;
    }
  }

  private buildCurrentSpatialVoiceContext(
    source: SpatialVoiceSource
  ): SpatialVoiceContextResult {
    const readoutDiag = this.readout.getRuntimeDiagnostics();
    const handDiag = this.handControl.getDiagnostics();
    const holoDiag = this.core3D.getHologramDiagnostics();
    const projection = this.core3D.projectCallouts(this.viewportW, this.viewportH);

    return buildSpatialVoiceContext({
      source,
      theme: this.theme,
      focusedNodeId: projection.focusedNodeId ?? readoutDiag.pod.activeNodeId,
      openPodNodeId: readoutDiag.pod.open ? readoutDiag.pod.activeNodeId : null,
      displayedPaneId: readoutDiag.pod.open ? readoutDiag.pod.displayedPaneId : null,
      hologram: {
        active: holoDiag.active,
        mode: holoDiag.mode,
        label: holoDiag.label
      },
      handControl: {
        enabled: handDiag.enabled,
        status: handDiag.status,
        activeGesture: handDiag.activeGesture,
        viewLocked: handDiag.viewLocked,
        pointingZone: this.handControl.getPointingZone()
      }
    });
  }

  private dismissFocusedPodByCameraDeparture(zoomOutImpulse = 0): void {
    this.visorFx.setAutoBloomNode(null);
    this.director.engageManualOverride();
    this.core3D.releaseFocusToFreeCamera(zoomOutImpulse);
    if (this.readout.getOpenNodeId()) {
      this.readout.closePod({ source: 'manual' });
    }
    this.syncDirectorStatusBar('IDLE', 1.0);
    this.syncPodTelemetryUI();
  }

  private handleRadialAction(action: RadialAction, clientX: number, clientY: number): void {
    switch (action) {
      case 'think': {
        const cur = this.wings.getKernelValues().thinkingLevel;
        const next = THINK_ORDER[(THINK_ORDER.indexOf(cur) + 1) % THINK_ORDER.length];
        this.wings.setThinkingLevel(next);
        break;
      }
      case 'persona': {
        const cur = this.wings.getKernelValues().personaId;
        const idx = PERSONA_PRESETS.findIndex((p) => p.id === cur);
        const next = PERSONA_PRESETS[(idx + 1) % PERSONA_PRESETS.length].id;
        this.wings.setPersona(next);
        break;
      }
      case 'theme': {
        const next = THEME_ORDER[(THEME_ORDER.indexOf(this.theme) + 1) % THEME_ORDER.length];
        this.switchTheme(next, clientX, clientY);
        break;
      }
      case 'kernel':
        this.wings.openDrawer('kernel');
        break;
      case 'optical':
        this.opticalLink.open();
        break;
      case 'clear':
        this.readout.showStandbyCore();
        break;
      case 'boot':
        this.visorFx.runColdBoot();
        break;
    }
  }

  private applyGfxMode(mode: GfxMode): void {
    const prev = this.gfxMode;
    this.gfxMode = mode;
    if (prev !== mode) {
      this.logRuntimeEvent('MODE', `GFX -> ${mode}`);
    }
    localStorage.setItem(GFX_STORAGE, mode);
    this.core3D.setGfxMode(mode);
    const btn = document.getElementById('gfx-toggle');
    if (btn) {
      btn.textContent = `GFX: ${mode}`;
      btn.classList.toggle('is-active', mode === 'OVERDRIVE');
    }
    this.syncPodTelemetryUI();
  }

  private syncVocalAndAudioButtons(): void {
    const vocalActive = audioEngine.isVocalOutEnabled();
    const sfxMuted = audioEngine.isMuted();
    const vocalBtn = document.getElementById('btn-vocal-out');
    if (vocalBtn) {
      vocalBtn.textContent = vocalActive ? 'VOCAL: ON' : 'VOCAL: OFF';
      vocalBtn.classList.toggle('is-active', vocalActive);
    }
    const audioBtn = document.getElementById('btn-audio-mute');
    if (audioBtn) {
      audioBtn.textContent = sfxMuted ? 'SFX: MUTED' : 'SFX: ON';
    }
    this.syncPodTelemetryUI();
  }

  private syncPodTelemetryUI(): void {
    this.readout?.syncPodTelemetryControls({
      gfxMode: this.gfxMode,
      vocalEnabled: audioEngine.isVocalOutEnabled(),
      sfxMuted: audioEngine.isMuted(),
      directorManual: this.director?.isManualOverride() ?? false
    });
  }

  private syncDirectorStatusBar(gear: PacingGear, multiplier: number): void {
    const visible =
      !this.director.isManualOverride() && this.director.hasActiveSatelliteDrain();
    const wasHidden = this.directorStatusBar.hidden;
    this.directorStatusBar.hidden = !visible;
    if (visible && wasHidden) {
      this.scheduleHandHitTargetCacheRefresh(16);
    }
    if (!visible) return;
    this.directorStatusBar.dataset.gear = gear;
    this.cognitionGearPill.textContent =
      gear === 'STATE_B'
        ? `STATE B // ACCEL ${multiplier.toFixed(2)}x`
        : 'STATE A // ANALYZING 1.0x';
  }

  private clearDemoTimers(): void {
    for (const id of this.demoTimers) {
      window.clearTimeout(id);
    }
    this.demoTimers = [];
  }

  private clearSandboxTimers(): void {
    for (const id of this.sandboxTimers) {
      window.clearTimeout(id);
    }
    this.sandboxTimers = [];
  }

  private stopDemo(opts: { returnDirector?: boolean; nextState?: SystemState } = {}): void {
    if (this.demoActive) {
      this.logRuntimeEvent('MODE', 'DEMO_SANDBOX_EXIT');
    } else if (this.sandboxInteractiveActive) {
      this.logRuntimeEvent('MODE', 'ZERO_KEY_SANDBOX_EXIT');
    }
    this.demoRunId += 1;
    this.sandboxRunId += 1;
    this.clearDemoTimers();
    this.clearSandboxTimers();
    this.demoActive = false;
    this.sandboxInteractiveActive = false;
    this.readout.fadeOutAmbientProtocolRail(true);
    this.readout.setTurnPresentationActive(false);
    this.readout.abortIncrementalStreams();
    this.readout.exitDemoSandbox({ keepArtifacts: false });
    kineticText.abortAllStreams();
    audioEngine.cancelSpeech();
    this.speechGateOpen = false;
    this.gatedTtsBuffer = '';
    this.gatedSpeechFlush = false;
    this.corePulse.clear();
    this.core3D.setTokenVelocity(0);
    this.visorFx.setNodeStatus('COGNITION', { cognitionActive: false });
    this.visorFx.setNodeStatus('AGENT_OPS', { toolActive: false });
    if (
      this.cmdStatusLeft.textContent?.startsWith('DEMO //') ||
      this.cmdStatusLeft.textContent?.startsWith('SANDBOX //')
    ) {
      this.cmdStatusLeft.textContent = this.getDefaultStatusHint();
    }
    if (!this.activeRequestId) {
      this.turnGenId += 1;
      this.presentationActive = false;
      if (opts.returnDirector ?? true) {
        this.director.returnToIdle();
      }
      if (opts.nextState) {
        this.setState(opts.nextState);
      } else if (this.state !== 'VAULT_LOCKED') {
        this.setState('STANDBY');
      }
    }
  }

  private syncThoughtTokensAllSurfaces(
    tokens: number,
    badgeState: string,
    cardDetail?: string,
    locked = false
  ): void {
    const safeTok = Math.max(0, Math.round(tokens));
    this.liveThoughtsTokens = safeTok;
    this.readout.updateCognitionTokenHud(safeTok, badgeState);
    this.wings.updateTelemetry({
      status: this.liveHttpStatus,
      ttfbMs: this.liveTtfbMs,
      tokPerSec: this.currentTokPerSec,
      promptTokens: this.livePromptTokens,
      thoughtsTokens: safeTok,
      outputTokens: this.liveOutputTokens,
      finishReason: locked ? 'STOP' : undefined
    });
    const diag = this.core3D.getDiagnostics();
    this.readout.updatePodTelemetry({
      httpStatus: this.liveHttpStatus,
      ttfbMs: this.liveTtfbMs,
      tokPerSec: this.currentTokPerSec,
      promptTokens: this.livePromptTokens,
      thoughtsTokens: safeTok,
      outputTokens: this.liveOutputTokens,
      exposure: diag.exposure,
      bloomThreshold: diag.bloomThreshold
    });
    this.visorFx.setNodeStatus('COGNITION', {
      status: badgeState,
      detail: cardDetail ?? `${safeTok} TOK · ${locked ? 'TRACED' : 'STREAM'}`,
      cognitionActive: !locked,
      instant: true
    });
  }

  private sleepDemo(ms: number, runId: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (!this.demoActive || runId !== this.demoRunId) {
        resolve(false);
        return;
      }
      const id = window.setTimeout(() => {
        this.demoTimers = this.demoTimers.filter((t) => t !== id);
        resolve(this.demoActive && runId === this.demoRunId);
      }, Math.max(0, ms));
      this.demoTimers.push(id);
    });
  }

  private syncDemoMetrics(tokPerSec: number, velocityTokPerSec = tokPerSec): void {
    this.currentTokPerSec = tokPerSec;
    this.core3D.setTokenVelocity(velocityTokPerSec);
    if (this.liveThoughtsTokens > 0) {
      this.readout.updateCognitionTokenHud(this.liveThoughtsTokens);
    }
    this.wings.updateTelemetry({
      status: this.liveHttpStatus,
      ttfbMs: this.liveTtfbMs,
      tokPerSec: this.currentTokPerSec,
      promptTokens: this.livePromptTokens,
      thoughtsTokens: this.liveThoughtsTokens,
      outputTokens: this.liveOutputTokens,
      protocolUsed: 'LVL:HIGH'
    });
    const diag = this.core3D.getDiagnostics();
    this.readout.updatePodTelemetry({
      httpStatus: this.liveHttpStatus,
      ttfbMs: this.liveTtfbMs,
      tokPerSec: this.currentTokPerSec,
      promptTokens: this.livePromptTokens,
      thoughtsTokens: this.liveThoughtsTokens,
      outputTokens: this.liveOutputTokens,
      exposure: diag.exposure,
      bloomThreshold: diag.bloomThreshold
    });
  }

  private switchDemoPod(
    target: OrbitalNodeId,
    zone: PodZone,
    fromNode: OrbitalNodeId | 'CORE' = 'CORE',
    variant: 'cognition' | 'tool' | 'compile' | 'accent' = 'accent'
  ): void {
    this.visorFx.spawnOrbitalPulse(fromNode, target, variant);
    this.core3D.launchSignalPulse(fromNode, target, variant);
    audioEngine.playSignalTransit(
      this.visorFx.getNodePanX(fromNode),
      this.visorFx.getNodePanX(target),
      this.director.getGearState() === 'STATE_B'
    );
    this.director.promoteImmediateSatellite(target, zone);
  }

  private async streamDemoChunks(
    runId: number,
    steps: StreamChunkStep[],
    onChunk: (chunk: string, index: number, total: number) => void
  ): Promise<boolean> {
    for (let i = 0; i < steps.length; i++) {
      if (!this.demoActive || runId !== this.demoRunId) return false;
      const step = steps[i];
      onChunk(step.chunk, i, steps.length);
      if (!(await this.sleepDemo(step.delayMs, runId))) return false;
    }
    return this.demoActive && runId === this.demoRunId;
  }

  private skipDemoToCoreSpeak(): void {
    if (!this.demoActive) return;
    this.demoRunId += 1;
    this.clearDemoTimers();
    this.readout.abortIncrementalStreams();
    kineticText.abortAllStreams();

    this.liveHttpStatus = 200;
    this.liveTtfbMs = 118;
    this.liveLastDeltaMs = 11;
    this.livePromptTokens = 512;
    this.liveThoughtsTokens = 386;
    this.liveOutputTokens = 318;
    this.activeThoughtAccum = DEMO_COGNITION_TEXT;
    this.setLiveSignature(DEMO_THOUGHT_SIGNATURE);
    this.readout.updateSignatureMatrix(DEMO_THOUGHT_SIGNATURE, 386);
    this.readout.finalizeCognition(DEMO_COGNITION_TEXT, false);
    this.syncThoughtTokensAllSurfaces(386, 'LOCKED', '386 TOK · TRACED', true);
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: '4 OPS',
      detail: 'STAGED_READY · 0 DROPS',
      toolActive: false
    });

    if (this.readout.getActiveTurnArtifacts().length === 0) {
      const now = Date.now();
      this.readout.stageArtifact({
        id: `art_demo_patch_${now}`,
        title: 'relay-containment-patch.ts',
        kind: 'CODE',
        language: 'typescript',
        content: DEMO_ARTIFACT_PATCH_TS,
        renderedHtml: renderArtifactSafe('CODE', 'typescript', DEMO_ARTIFACT_PATCH_TS),
        lines: DEMO_ARTIFACT_PATCH_TS.split('\n').length,
        bytes: new TextEncoder().encode(DEMO_ARTIFACT_PATCH_TS).length,
        createdAt: now
      });
      this.readout.stageArtifact(
        {
          id: `art_demo_manifest_${now}`,
          title: 'relay-patch-manifest.json',
          kind: 'CONFIG',
          language: 'json',
          content: DEMO_ARTIFACT_MANIFEST_JSON,
          renderedHtml: renderArtifactSafe('CONFIG', 'json', DEMO_ARTIFACT_MANIFEST_JSON),
          lines: DEMO_ARTIFACT_MANIFEST_JSON.split('\n').length,
          bytes: new TextEncoder().encode(DEMO_ARTIFACT_MANIFEST_JSON).length,
          createdAt: now
        },
        { select: false }
      );
    }

    this.setMoodState('RESOLUTE', 'WIRE_LOCKED');
    this.syncDemoMetrics(68.4, 0);

    this.activeAnswerAccum = DEMO_SPEECH;
    this.corePulse.feedStreamText(DEMO_SPEECH, true);
    this.gatedTtsBuffer = DEMO_SPEECH;
    this.gatedSpeechFlush = true;

    this.director.returnToIdle();
    this.director.enqueueCoreSpeak(() => {
      if (!this.demoActive) return;
      this.syncDemoMetrics(68.4, 0);
      audioEngine.prepareVocalTurn(DEMO_SPEECH, 'en-US');
      this.openSpeechAndCoreGate();
    });
    this.director.skipToCoreSpeak();
  }

  private async jumpToVaultMatch(sessionId: string, seq: number): Promise<void> {
    if (sessionId !== this.activeSessionId) {
      await this.switchSession(sessionId, false);
    }
    const matchTurn = this.activeTurns.find((t) => t.seq === seq);
    if (matchTurn) {
      this.readout.projectTurn(matchTurn.id, true);
    }
  }

  private async runInteractiveQuickTool(toolAction: string): Promise<void> {
    const t0 = performance.now();
    const callId = `ops_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    let toolName: AgentToolName = 'inspect_system_telemetry';
    let args: Record<string, unknown> = {};
    let result: Record<string, unknown> = {};

    if (toolAction === 'query_neural_vault') {
      toolName = 'query_neural_vault';
      args = { query: 'recent', limit: 5 };
    } else if (toolAction === 'trigger_sonar_ping') {
      toolName = 'execute_visor_command';
      args = { action: 'trigger_sonar_ping' };
    } else if (toolAction === 'activate_optical_link') {
      toolName = 'activate_optical_link';
      args = { mode: 'webcam' };
    } else if (toolAction === 'deploy_snapshot') {
      toolName = 'deploy_orbital_artifact';
      args = {
        title: 'AEGIS_Runtime_Snapshot.json',
        kind: 'CONFIG',
        language: 'json'
      };
    } else if (toolAction === 'morph_hologram') {
      const cycleOrder: Array<string> = ['dna', 'atom', 'latveria_crest', 'mobius', 'torus_knot', 'reset'];
      const nextTarget = cycleOrder[this.hologramQuickCycleIdx % cycleOrder.length];
      this.hologramQuickCycleIdx++;
      toolName = 'morph_hologram';
      args =
        nextTarget === 'reset'
          ? { mode: 'reset' }
          : { mode: 'preset', preset: nextTarget };
    } else {
      toolName = 'inspect_system_telemetry';
      args = { detailLevel: 'full' };
    }

    this.readout.startAgentStep({
      id: callId,
      step: this.readout.getActiveTurnAgentSteps().length + 1,
      toolName,
      args,
      status: 'RUNNING',
      durationMs: 0,
      bytes: JSON.stringify(args).length
    });
    this.visorFx.spawnOrbitalPulse('CORE', 'AGENT_OPS', 'tool');
    this.core3D.launchSignalPulse('CORE', 'AGENT_OPS', 'tool');

    if (toolAction === 'query_neural_vault') {
      const res = await searchVaultMemory('recent', 5);
      result = { ...res };
      this.visorFx.spawnOrbitalPulse('AGENT_OPS', 'MEMORY', 'accent');
      this.core3D.launchSignalPulse('AGENT_OPS', 'MEMORY', 'accent');
      const timelineTurnCount = this.readout.getStoredTurnCount();
      this.visorFx.setNodeStatus('MEMORY', {
        status: `${timelineTurnCount}T`,
        detail: `${timelineTurnCount} TURNS · ${res.matches.length} INDEXED`
      });
    } else if (toolAction === 'trigger_sonar_ping') {
      this.triggerTacticalSonar(true);
      result = { executed: true, sweep: '360deg', activeMood: this.activeMood };
    } else if (toolAction === 'activate_optical_link') {
      result = { opened: true, ...(await this.opticalLink.openWithMode('webcam')) };
    } else if (toolAction === 'deploy_snapshot') {
      const diag = this.core3D.getDiagnostics();
      const snapshotPayload = JSON.stringify(
        {
          systemState: this.state,
          theme: this.theme,
          gfxMode: this.gfxMode,
          mood: this.activeMood,
          sessions: this.sessions.length,
          activeSessionTurns: this.activeTurns.length,
          telemetry: {
            httpStatus: this.liveHttpStatus,
            ttfbMs: this.liveTtfbMs,
            tokens: {
              prompt: this.livePromptTokens,
              thoughts: this.liveThoughtsTokens,
              output: this.liveOutputTokens
            }
          },
          webGL: diag,
          spatial: this.visorFx.getSpatialDiagnostics()
        },
        null,
        2
      );
      const art: OrbitalArtifact = {
        id: `art_snap_${Date.now()}`,
        title: 'AEGIS_Runtime_Snapshot.json',
        kind: 'CONFIG',
        language: 'json',
        content: snapshotPayload,
        renderedHtml: renderArtifactSafe('CONFIG', 'json', snapshotPayload),
        lines: snapshotPayload.split('\n').length,
        bytes: new TextEncoder().encode(snapshotPayload).length,
        createdAt: Date.now()
      };
      this.readout.stageArtifact(art);
      this.visorFx.spawnOrbitalPulse('AGENT_OPS', 'ARTIFACT_BAY', 'compile');
      this.core3D.launchSignalPulse('AGENT_OPS', 'ARTIFACT_BAY', 'compile');
      result = { staged: true, artifactId: art.id, bytes: art.bytes };
    } else if (toolAction === 'morph_hologram') {
      try {
        const cmd = validateMorphHologramArgs(args);
        result = await this.applyMorphHologramCommand(cmd);
      } catch (err) {
        result = { error: err instanceof Error ? err.message : 'Hologram morph failed' };
      }
    } else {
      const diag = this.core3D.getDiagnostics();
      result = {
        systemState: this.state,
        theme: this.theme,
        gfxMode: this.gfxMode,
        webGL: diag,
        spatial: this.visorFx.getSpatialDiagnostics()
      };
      this.visorFx.spawnOrbitalPulse('AGENT_OPS', 'TELEMETRY', 'accent');
      this.core3D.launchSignalPulse('AGENT_OPS', 'TELEMETRY', 'accent');
    }

    const dtMs = Math.max(1, Math.round(performance.now() - t0));
    this.readout.finishAgentStep(callId, result, dtMs, false);
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: `${this.readout.getActiveTurnAgentSteps().length} OPS`,
      detail: toolName
    });
  }

  private switchTheme(themeId: ThemeId, originX: number, originY: number): void {
    if (this.theme === themeId) return;
    this.logRuntimeEvent('MODE', `THEME -> ${themeId}`);
    const apply = () => {
      this.theme = themeId;
      localStorage.setItem(THEME_STORAGE, themeId);
      document.documentElement.setAttribute('data-theme', themeId);
      this.core3D.setTheme(themeId);
      this.applyUnifiedSystemPalette();
      this.syncThemeButtons();
      this.wings.syncRadialLabels(themeId);
      this.syncThemeAndLocaleChrome();
      this.scheduleHandHitTargetCacheRefresh(80);
    };

    const docWithVt = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };

    if (!docWithVt.startViewTransition) {
      apply();
      return;
    }

    const maxR = Math.hypot(
      Math.max(originX, window.innerWidth - originX),
      Math.max(originY, window.innerHeight - originY)
    );
    const transition = docWithVt.startViewTransition(apply);
    void transition.ready.then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${originX}px ${originY}px)`,
            `circle(${maxR.toFixed(0)}px at ${originX}px ${originY}px)`
          ]
        },
        {
          duration: 480,
          easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
          pseudoElement: '::view-transition-new(root)'
        }
      );
    });
  }

  private syncThemeButtons(): void {
    document.querySelectorAll<HTMLButtonElement>('[data-theme-pick]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.themePick === this.theme);
    });
  }

  private getStoredApiKey(): string {
    return (localStorage.getItem(API_KEY_STORAGE) || '').trim();
  }

  private getStoredLocalApiKey(): string {
    return (localStorage.getItem(LOCAL_API_KEY_STORAGE) || '').trim();
  }

  private setVaultProviderTab(mode: ProviderMode): void {
    this.modalProviderTab = mode;
    document.querySelectorAll<HTMLButtonElement>('[data-provider-pick]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.providerPick === mode);
    });
    const geminiPane = document.getElementById('vault-pane-gemini');
    const localPane = document.getElementById('vault-pane-local');
    const sandboxPane = document.getElementById('vault-pane-sandbox');
    if (geminiPane) geminiPane.hidden = mode !== 'GEMINI';
    if (localPane) localPane.hidden = mode !== 'LOCAL_OPENAI';
    if (sandboxPane) sandboxPane.hidden = mode !== 'SANDBOX';
    const saveBtn = document.getElementById('btn-vault-save');
    if (saveBtn) {
      saveBtn.textContent =
        mode === 'GEMINI'
          ? 'LOCK_IN_KEY'
          : mode === 'LOCAL_OPENAI'
            ? 'CONNECT_LOCAL_AI'
            : 'USE_SANDBOX';
    }
  }

  private activateSandboxMode(runPendingPrompt = false): void {
    this.providerMode = 'SANDBOX';
    this.liveModelVersion = 'aegis-sandbox-v4.9';
    this.saveProviderPrefs();
    this.syncVaultStatus();
    this.syncThemeAndLocaleChrome();
    this.setState('STANDBY');
    this.closeVaultModal();
    this.logRuntimeEvent('MODE', 'PROVIDER -> SANDBOX');

    if (runPendingPrompt && this.pendingFallbackPrompt) {
      const pending = this.pendingFallbackPrompt;
      this.pendingFallbackPrompt = null;
      this.commandInput.value = pending;
      this.resizeCommandInput();
      this.updateTxStatus();
      void this.handleTransmit();
    }
  }

  private syncVaultStatus(): void {
    const key = this.getStoredApiKey();
    const localKey = this.getStoredLocalApiKey();
    const btn = document.getElementById('btn-key-vault')!;
    if (this.providerMode === 'SANDBOX') {
      this.vaultStatusText.textContent =
        'STATUS: SANDBOX // ZERO-KEY INTERACTIVE (ISOLATED FROM INDEXEDDB)';
      btn.textContent = '[VAULT: SANDBOX]';
      btn.classList.remove('hud-chip--danger');
    } else if (this.providerMode === 'LOCAL_OPENAI') {
      const authNote = localKey ? 'AUTH: BEARER SET' : 'AUTH: NONE';
      this.vaultStatusText.textContent = `STATUS: LOCAL AI // ${this.localModel} (${authNote})`;
      btn.textContent = '[VAULT: LOCAL]';
      btn.classList.remove('hud-chip--danger');
    } else if (key) {
      const masked = `${key.slice(0, 4)}••••${key.slice(-4)}`;
      this.vaultStatusText.textContent = `STATUS: ARMED // GEMINI KEY ${masked}`;
      btn.textContent = '[VAULT: GEMINI]';
      btn.classList.remove('hud-chip--danger');
    } else {
      this.vaultStatusText.textContent =
        'STATUS: LOCKED // ENTER GEMINI KEY OR CLICK [USE SANDBOX (NO KEY)]';
      btn.textContent = '[VAULT: LOCKED]';
      btn.classList.add('hud-chip--danger');
    }
  }

  private openVaultModal(preferredTab?: ProviderMode): void {
    this.vaultInput.value = this.getStoredApiKey();
    this.vaultLocalUrlInput.value = this.localBaseUrl;
    this.vaultLocalModelInput.value = this.localModel;
    this.vaultLocalKeyInput.value = this.getStoredLocalApiKey();
    this.setVaultProviderTab(preferredTab ?? this.providerMode);
    this.syncVaultStatus();
    this.vaultModal.classList.add('is-open');
    window.setTimeout(() => {
      if (this.modalProviderTab === 'LOCAL_OPENAI') {
        this.vaultLocalModelInput.focus();
      } else if (this.modalProviderTab === 'GEMINI') {
        this.vaultInput.focus();
      }
    }, 40);
  }

  private closeVaultModal(): void {
    this.vaultModal.classList.remove('is-open');
    if (this.state === 'VAULT_LOCKED' && (this.isProviderConfigured() || this.providerMode === 'SANDBOX')) {
      this.setState('STANDBY');
    }
  }

  private stageMedia(media: StagedMedia): void {
    this.stagedMedia.push(media);
    this.renderStagingStrip();
    this.updateTxStatus();
  }

  private renderStagingStrip(): void {
    this.stagingStrip.replaceChildren();
    this.stagingStrip.classList.toggle('has-items', this.stagedMedia.length > 0);
    for (const item of this.stagedMedia) {
      const chip = document.createElement('div');
      chip.className = 'staged-chip';
      chip.innerHTML = `
        <img src="${item.previewUrl}" alt="${item.name}" />
        <span>${item.width}x${item.height} (${(item.sizeBytes / 1024).toFixed(0)}KB)</span>
      `;
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'hud-btn hud-btn--icon hud-btn--danger';
      rm.textContent = '✕';
      rm.addEventListener('click', () => {
        audioEngine.playClickPulse();
        URL.revokeObjectURL(item.previewUrl);
        this.stagedMedia = this.stagedMedia.filter((m) => m.id !== item.id);
        this.renderStagingStrip();
        this.updateTxStatus();
      });
      chip.appendChild(rm);
      this.stagingStrip.appendChild(chip);
    }
  }

  private clearStagedMedia(revoke = false): void {
    if (revoke) {
      for (const m of this.stagedMedia) {
        URL.revokeObjectURL(m.previewUrl);
      }
    }
    this.stagedMedia = [];
    this.renderStagingStrip();
    this.updateTxStatus();
  }

  private resizeCommandInput(): void {
    this.commandInput.style.height = 'auto';
    this.commandInput.style.height = `${Math.max(28, Math.min(76, this.commandInput.scrollHeight))}px`;
    this.commandInput.scrollTop = this.commandInput.scrollHeight;
  }

  private updateTxStatus(): void {
    const bytes = new TextEncoder().encode(this.commandInput.value).length;
    this.cmdStatusRight.textContent = `TX_BUF: ${bytes} B // MEDIA: ${this.stagedMedia.length}`;
  }

  private updateSlashPopover(): void {
    const val = this.commandInput.value.trimStart();
    if (!val.startsWith('/') || val.includes('\n')) {
      this.closeSlashPopover();
      return;
    }
    const token = val.split(/\s+/)[0].toLowerCase();
    const matches = SLASH_COMMANDS.filter((c) => c.cmd.startsWith(token));
    if (matches.length === 0 || val.includes(' ')) {
      this.closeSlashPopover();
      return;
    }

    this.slashIndex = 0;
    this.slashPopover.replaceChildren();
    matches.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `slash-option${idx === 0 ? ' is-selected' : ''}`;
      btn.dataset.cmd = item.cmd;
      btn.innerHTML = `<span><strong>${item.usage}</strong></span><span style="color:var(--text-muted)">${item.desc}</span>`;
      btn.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.commandInput.value = `${item.cmd} `;
        this.closeSlashPopover();
        this.commandInput.focus();
      });
      this.slashPopover.appendChild(btn);
    });
    this.slashPopover.classList.add('is-open');
  }

  private highlightSlashItem(items: HTMLButtonElement[]): void {
    items.forEach((el, idx) => el.classList.toggle('is-selected', idx === this.slashIndex));
  }

  private closeSlashPopover(): void {
    this.slashPopover.classList.remove('is-open');
  }

  private syncTelemetryFromTurn(turn: TurnRecord | undefined): void {
    if (!turn) {
      this.liveHttpStatus = 0;
      this.livePromptTokens = 0;
      this.liveThoughtsTokens = 0;
      this.liveOutputTokens = 0;
      this.liveSigBytes = 0;
      this.liveSigPreview = '';
      this.liveTtfbMs = 0;
      this.liveLastDeltaMs = 0;
      this.currentTokPerSec = 0;
      this.core3D.setSignatureSeed(undefined);
      return;
    }
    this.liveHttpStatus = turn.metrics.status;
    this.liveModelVersion = turn.metrics.modelVersion || this.liveModelVersion;
    this.livePromptTokens = turn.metrics.promptTokens;
    this.liveThoughtsTokens = resolveThoughtTokenCount(
      turn.metrics.thoughtsTokens,
      turn.thoughtText,
      !turn.thoughtText.startsWith('[SYNTHETIC_TRACE')
    );
    this.liveOutputTokens = turn.metrics.outputTokens;
    this.liveTtfbMs = turn.metrics.ttfbMs;
    this.liveLastDeltaMs = turn.metrics.lastDeltaMs ?? 0;
    this.currentTokPerSec = turn.metrics.tokPerSec;
    this.setLiveSignature(turn.thoughtSignature);
  }

  private syncMemoryTurnCount(): void {
    this.visorFx.setMemoryTurnCount(this.readout.getStoredTurnCount(), this.sessions.length);
  }

  private setLiveSignature(sig: string | undefined): void {
    if (!sig) {
      this.liveSigBytes = 0;
      this.liveSigPreview = '';
      this.core3D.setSignatureSeed(undefined);
      return;
    }
    this.liveSigBytes = sig.length;
    this.liveSigPreview = sig.length > 10 ? `${sig.slice(0, 4)}..${sig.slice(-4)}` : sig;
    this.core3D.setSignatureSeed(sig);
  }

  private resetTurnAndSatelliteFaults(): void {
    const labels = resolveNodeLabels(this.theme);
    this.visorFx.setNodeStatus('COGNITION', {
      status: labels.COGNITION.defaultStatus,
      detail: labels.COGNITION.defaultDetail,
      cognitionActive: false
    });
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: labels.AGENT_OPS.defaultStatus,
      detail: labels.AGENT_OPS.defaultDetail,
      toolActive: false
    });
    this.visorFx.setNodeStatus('TELEMETRY', {
      status: labels.TELEMETRY.defaultStatus,
      detail: labels.TELEMETRY.defaultDetail
    });
  }

  private setMoodState(mood: CoreMood, focus: string): void {
    this.activeMood = mood;
    this.activeFocusTopic = focus || 'DIRECTIVE';
    kineticText.morphLabel(this.moodPill, resolveMoodLabel(mood, this.theme));
    this.moodPill.setAttribute('data-mood', mood);
    this.core3D.setMood(mood);
    this.applyUnifiedSystemPalette();
    this.corePulse.setMood(mood);
    audioEngine.setMoodProsody(mood);
    this.readout.setAffectiveState(mood, this.activeFocusTopic);
  }

  private async switchSession(sessionId: string, projectLatest = true): Promise<void> {
    this.activeSessionId = sessionId;
    this.activeTurns = await getSessionTurns(sessionId);
    this.sessions = await listSessions();
    this.wings.renderSessions(this.sessions, this.activeSessionId);
    this.wings.renderMemoryStack(this.activeTurns);
    this.readout.renderSessionsInPod(this.sessions, this.activeSessionId);
    this.readout.setSessionTurns(this.activeTurns, false);
    this.syncMemoryTurnCount();
    this.syncTelemetryFromTurn(
      projectLatest && this.activeTurns.length > 0
        ? this.activeTurns[this.activeTurns.length - 1]
        : undefined
    );
  }

  private async spawnNewSession(title?: string): Promise<void> {
    if (this.demoActive || this.sandboxInteractiveActive) {
      this.stopDemo({ returnDirector: true });
    }
    kineticText.abortAllStreams();
    this.resetTurnAndSatelliteFaults();
    this.visorFx.setNodeStatus('ARTIFACT_BAY', {
      status: 'EMPTY',
      detail: '0 STAGED',
      artifactReady: false
    });
    this.visorFx.setArtifactQuickVisible(false);
    const ses = await createSession(title, this.wings.getKernelValues().personaId);
    await this.switchSession(ses.id, false);
    this.readout.showStandbyCore();
  }

  private async purgeActiveSession(): Promise<void> {
    if (this.demoActive || this.sandboxInteractiveActive) {
      this.stopDemo({ returnDirector: true });
    }
    kineticText.abortAllStreams();
    this.resetTurnAndSatelliteFaults();
    this.visorFx.setNodeStatus('ARTIFACT_BAY', {
      status: 'EMPTY',
      detail: '0 STAGED',
      artifactReady: false
    });
    this.visorFx.setArtifactQuickVisible(false);
    await clearSessionTurns(this.activeSessionId);
    await this.switchSession(this.activeSessionId, false);
    this.readout.showStandbyCore();
  }

  private async purgeTurn(turnId: string): Promise<void> {
    await deleteTurn(turnId);
    await this.switchSession(this.activeSessionId, true);
  }

  private showVoiceToast(message: string, isError = true): void {
    this.voiceToast.textContent = message;
    this.voiceToast.classList.toggle('is-error', isError);
    this.voiceToast.hidden = false;
    if (this.voiceToastTimer !== null) {
      window.clearTimeout(this.voiceToastTimer);
    }
    this.voiceToastTimer = window.setTimeout(() => {
      this.voiceToastTimer = null;
      this.voiceToast.hidden = true;
    }, 5500);
  }

  private hideVoiceToast(): void {
    if (this.voiceToastTimer !== null) {
      window.clearTimeout(this.voiceToastTimer);
      this.voiceToastTimer = null;
    }
    this.voiceToast.hidden = true;
  }

  private clearStickyCommandStatusError(): void {
    this.hideVoiceToast();
    const txt = (this.cmdStatusLeft.textContent || '').trim();
    const hadError =
      this.cmdStatusLeft.classList.contains('is-error') || txt.startsWith('VOICE ERR //');
    const isStaleVoiceText = !audioEngine.isVoiceActive() && txt.startsWith('VOICE //');
    this.cmdStatusLeft.classList.remove('is-error');
    document.getElementById('btn-voice-in')?.classList.remove('is-voice-error');
    if (hadError || isStaleVoiceText) {
      this.cmdStatusLeft.textContent = this.demoActive
        ? `DEMO // ${DEMO_DIRECTIVE}`
        : this.sandboxInteractiveActive
          ? 'SANDBOX // ZERO-KEY INTERACTIVE (ISOLATED)'
          : this.getDefaultStatusHint();
    }
  }

  private async handleTransmit(): Promise<void> {
    if (this.activeRequestId) return;
    if (audioEngine.isVoiceActive()) {
      audioEngine.stopVoiceInput({ reason: 'manual' });
    }
    this.clearStickyCommandStatusError();

    const rawText = this.commandInput.value.trim();
    const hasPayload = Boolean(rawText || this.stagedMedia.length > 0);
    if (
      hasPayload &&
      (this.demoActive || this.sandboxInteractiveActive || this.presentationActive)
    ) {
      this.stopDemo({ returnDirector: true });
    }

    if (rawText.startsWith('/')) {
      this.turnInputFromVoice = false;
      this.commandInput.value = '';
      this.resizeCommandInput();
      this.updateTxStatus();
      await this.executeSlashCommand(rawText);
      return;
    }

    if (!rawText && this.stagedMedia.length === 0) {
      this.turnInputFromVoice = false;
      return;
    }

    const voiceSource: SpatialVoiceSource = this.turnInputFromVoice
      ? 'voice'
      : this.handControl.isEnabled()
        ? 'hands_free'
        : 'keyboard';
    this.turnInputFromVoice = false;
    const spatialCtx = this.buildCurrentSpatialVoiceContext(voiceSource);

    if (this.providerMode === 'SANDBOX') {
      const promptText = rawText || `Analyze ${this.stagedMedia.length} staged optical frame(s).`;
      this.commandInput.value = '';
      this.resizeCommandInput();
      this.clearStagedMedia(true);
      this.runInteractiveSandboxTurn(promptText, spatialCtx);
      return;
    }

    const activeKey =
      this.providerMode === 'GEMINI' ? this.getStoredApiKey() : this.getStoredLocalApiKey();
    if (this.providerMode === 'GEMINI' && !activeKey) {
      this.pendingFallbackPrompt = rawText;
      audioEngine.playFault();
      this.setState('VAULT_LOCKED');
      this.openVaultModal('GEMINI');
      return;
    }

    if (this.providerMode === 'LOCAL_OPENAI' && !isValidHttpEndpointUrl(this.localBaseUrl)) {
      this.pendingFallbackPrompt = rawText;
      audioEngine.playFault();
      this.openVaultModal('LOCAL_OPENAI');
      return;
    }

    // Guardrail 1 & 2: Instant barge-in + lock per-turn vocal language
    audioEngine.unlock();
    audioEngine.prepareVocalTurn(rawText);

    this.activeUserText = rawText;
    const stagedSnapshot = [...this.stagedMedia];
    this.activeMediaBlobs = stagedSnapshot.map((m) => ({
      mimeType: m.mimeType,
      blob: m.blob,
      name: m.name
    }));

    this.commandInput.value = '';
    this.resizeCommandInput();
    this.clearStagedMedia(false);

    const requestId = `req_${Date.now()}`;
    const turnGen = ++this.turnGenId;
    this.clearDemoTimers();
    this.clearSandboxTimers();
    this.readout.exitDemoSandbox({ keepArtifacts: false });
    kineticText.abortAllStreams();
    this.demoActive = false;
    this.sandboxInteractiveActive = false;
    this.presentationActive = true;
    this.speechGateOpen = false;
    this.gatedTtsBuffer = '';
    this.gatedSpeechFlush = false;
    this.resetTurnAndSatelliteFaults();
    this.corePulse.resetForNewTurn();
    this.director.resetForNewTurn();
    this.activeRequestId = requestId;
    this.requestDispatchedToWorker = false;
    this.activeThoughtAccum = '';
    this.activeAnswerAccum = '';
    this.phaseLockPlayed = false;
    this.openedCognitionForTurn = false;
    this.cognitionStreamPreviewSet = false;
    this.currentTokPerSec = 0;

    // Fix UPLINK false-positive ERR: status=-1 represents active PENDING handshake
    this.liveHttpStatus = -1;
    this.liveModelVersion =
      this.providerMode === 'LOCAL_OPENAI' ? this.localModel : 'gemini-3.1-flash-lite';
    this.livePromptTokens = 0;
    this.liveThoughtsTokens = 0;
    this.liveOutputTokens = 0;
    this.liveTtfbMs = 0;
    this.liveLastDeltaMs = 0;
    this.setLiveSignature(undefined);

    const nextSeq = (this.activeTurns[this.activeTurns.length - 1]?.seq ?? 0) + 1;
    this.activeLiveTurn = this.readout.beginLiveTurn(nextSeq, rawText, turnGen);

    const kernel = this.wings.getKernelValues();
    const persona = PERSONA_PRESETS.find((p) => p.id === kernel.personaId);
    const protoLabel =
      this.providerMode === 'LOCAL_OPENAI'
        ? `LOCAL:${this.localModel}`
        : kernel.thinkingMode === 'LEVEL'
          ? `LVL:${kernel.thinkingLevel}`
          : `BDG:${kernel.thinkingBudget}`;
    const promptBytes = new TextEncoder().encode(rawText).length;

    // Instant T=0 UPLINK_INIT handshake: ignite ambient protocol rail, Core stance & 0.0s counter (<16ms)
    this.readout.igniteUplinkProtocolRail({
      turnGenId: turnGen,
      model: this.liveModelVersion,
      protoLabel,
      temperature: kernel.temperature,
      toolCount: this.providerMode === 'LOCAL_OPENAI' ? 0 : 6,
      contextTurns: this.activeTurns.length,
      promptBytes,
      mediaCount: stagedSnapshot.length
    });

    this.uplinkInitActive = true;
    this.uplinkStartPerf = performance.now();
    this.lastUplinkCounterTenths = 0;
    this.setMoodState('ANALYTICAL', 'PERCEIVING');
    this.core3D.setUplinkHandshake(true);
    this.setState('UPLINK_INIT');
    this.visorFx.setNodeStatus('COGNITION', {
      status: 'UPLINK',
      detail: 'UPLINKING · 0.0s',
      cognitionActive: true,
      instant: true
    });
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: this.providerMode === 'LOCAL_OPENAI' ? 'LOCAL' : 'ARMED',
      detail:
        this.providerMode === 'LOCAL_OPENAI'
          ? `${this.localModel} DIRECT`
          : 'EVALUATING INTENT',
      toolActive: false
    });
    this.visorFx.setNodeStatus('ARTIFACT_BAY', {
      status: 'EMPTY',
      detail: '0 STAGED',
      artifactReady: false
    });
    this.visorFx.setArtifactQuickVisible(false);

    // Record vault context pulse on orbital badge without hijacking opening Pod stage ahead of COGNITION
    const storedTurnCount = this.readout.getStoredTurnCount();
    if (storedTurnCount > 0) {
      this.visorFx.setNodeStatus('MEMORY', {
        status: 'CONTEXT',
        detail: `${storedTurnCount} TURNS INJECTED`
      });
      this.visorFx.spawnOrbitalPulse('MEMORY', 'CORE', 'accent');
      this.core3D.launchSignalPulse('MEMORY', 'CORE', 'accent');
    }

    this.wings.clearWiretap();
    this.wings.resetTickerForStream();
    this.wings.updateTelemetry({ status: -1, ttfbMs: 0, tokPerSec: 0 });

    try {
      const serializedMedia = await serializeStagedMedia(stagedSnapshot);
      const contents = await buildGeminiContents(this.activeTurns, rawText, serializedMedia);
      if (turnGen !== this.turnGenId || this.activeRequestId !== requestId) return;

      const enrichedSystemInstruction = appendSpatialVoiceContextToSystemInstruction(
        persona?.systemPrompt ?? '',
        spatialCtx.promptMetadataBlock
      );

      const msg: WorkerInMessage = {
        type: 'START_STREAM',
        payload: {
          requestId,
          apiKey: activeKey,
          contents,
          systemInstruction: enrichedSystemInstruction,
          temperature: kernel.temperature,
          thinkingMode: kernel.thinkingMode,
          thinkingLevel: kernel.thinkingLevel,
          thinkingBudget: kernel.thinkingBudget,
          providerMode: this.providerMode === 'LOCAL_OPENAI' ? 'LOCAL_OPENAI' : 'GEMINI',
          localBaseUrl: this.localBaseUrl,
          localModel: this.localModel
        }
      };
      this.worker.postMessage(msg);
      this.requestDispatchedToWorker = true;
    } catch {
      if (turnGen !== this.turnGenId || this.activeRequestId !== requestId) return;
      this.exitUplinkInit(false);
      this.readout.fadeOutAmbientProtocolRail(true);
      this.activeLiveTurn?.removeIfEmpty();
      this.activeRequestId = null;
      this.activeLiveTurn = null;
      this.presentationActive = false;
      this.liveHttpStatus = 0;
      this.setState('STANDBY');
    }
  }

  private openSpeechAndCoreGate(): void {
    this.speechGateOpen = true;
    this.setState('SYNTHESIS_STREAM');
    this.corePulse.setGateOpen(true);
    if (!this.phaseLockPlayed) {
      this.phaseLockPlayed = true;
      audioEngine.playPhaseLock();
      this.core3D.triggerPhaseLock();
      this.readout.triggerPhaseLockWipe();
      this.visorFx.spawnPhaseLockStream();
    }
    if (this.gatedTtsBuffer) {
      audioEngine.enqueueStreamingText(this.gatedTtsBuffer);
      this.gatedTtsBuffer = '';
    }
    if (this.gatedSpeechFlush) {
      audioEngine.flushStreamingSpeech();
      this.gatedSpeechFlush = false;
    }
    if (
      !this.activeRequestId &&
      !this.demoActive &&
      !this.sandboxInteractiveActive &&
      !this.activeAnswerAccum.trim()
    ) {
      this.presentationActive = false;
      this.setState('STANDBY');
      this.director.returnToIdle();
    }
  }

  private abortActiveStream(): void {
    const hasLiveRequest = Boolean(this.activeRequestId);
    this.exitUplinkInit(false);
    this.readout.fadeOutAmbientProtocolRail(true);
    this.stopDemo({
      returnDirector: true,
      nextState: hasLiveRequest ? undefined : 'STANDBY'
    });
    if (!hasLiveRequest || !this.activeRequestId) {
      this.visorFx.setNodeStatus('COGNITION', { status: 'ABORTED', cognitionActive: false });
      return;
    }
    this.presentationActive = false;
    this.director.returnToIdle();
    if (!this.requestDispatchedToWorker) {
      this.turnGenId += 1;
      this.activeLiveTurn?.removeIfEmpty();
      this.activeRequestId = null;
      this.activeLiveTurn = null;
      this.liveHttpStatus = 0;
      this.visorFx.setNodeStatus('COGNITION', { status: 'ABORTED', cognitionActive: false });
      this.setState('STANDBY');
      return;
    }
    this.worker.postMessage({
      type: 'ABORT_STREAM',
      requestId: this.activeRequestId
    } satisfies WorkerInMessage);
  }

  private handleWiretapPacket(packet: WiretapPacket): void {
    this.liveLastDeltaMs = packet.deltaMs;
    this.wings.pushWiretapPacket(packet);
    this.readout.pushPodWiretapPreview(packet);
    const sigPart = this.liveSigPreview
      ? ` │ SIG:${this.liveSigPreview} │ ${this.liveSigBytes}B`
      : '';
    this.visorFx.pushWireTickerFrame(
      `${packet.dir}#${String(packet.id).padStart(2, '0')} Δ${packet.deltaMs}ms ${packet.bytes}B${sigPart}`
    );
    this.readout.pushScopeImpulse(packet.bytes, packet.kind === 'THOUGHT', packet.deltaMs);
  }

  private handleWorkerMessage(msg: WorkerOutMessage): void {
    if (msg.requestId !== this.activeRequestId) return;
    const expectedTurnGen = this.turnGenId;

    switch (msg.type) {
      case 'STREAM_OPEN': {
        this.liveHttpStatus = msg.status;
        this.wings.updateTelemetry({ status: msg.status, protocolUsed: msg.protocolUsed });
        this.visorFx.setNodeStatus('TELEMETRY', {
          status: String(msg.status),
          detail: `${msg.protocolUsed} · STREAM`,
          instant: true
        });
        this.readout.pushAmbientProtocolJson(
          {
            protocolFrame: 'STREAM_OPEN',
            httpStatus: msg.status,
            contentType: 'text/event-stream',
            thinkingProtocol: msg.protocolUsed
          },
          'RX',
          'META'
        );
        this.visorFx.spawnOrbitalPulse('CORE', 'TELEMETRY', 'accent');
        break;
      }
      case 'PROTOCOL_FALLBACK': {
        this.readout.appendSystemCard(
          'ADAPTIVE PROTOCOL FALLBACK',
          `<div>Switched <code>${msg.fromProtocol}</code> → <code>${msg.toProtocol}</code> (${msg.reason})</div>`
        );
        break;
      }
      case 'AFFECTIVE_LOCK': {
        this.setMoodState(msg.mood, msg.focus);
        this.readout.pushAmbientProtocolJson(
          {
            stateFrame: 'AFFECTIVE_LOCK',
            mood: msg.mood,
            focus: msg.focus
          },
          'SYS',
          'META'
        );
        this.visorFx.setNodeStatus('AGENT_OPS', {
          detail: `${msg.mood} · ${msg.focus}`
        });
        break;
      }
      case 'AGENT_COMPILE_PROGRESS': {
        this.exitUplinkInit(true);
        this.readout.setPhaseSourceStreaming('COGNITION', false);
        const kb = (msg.bufferedBytes / 1024).toFixed(1);
        const isArtifact = msg.toolName === 'deploy_orbital_artifact';
        const targetNode: OrbitalNodeId = isArtifact ? 'ARTIFACT_BAY' : 'AGENT_OPS';
        this.visorFx.setNodeStatus(targetNode, {
          status: 'COMPILING',
          detail: `${msg.toolName} · +${kb}KB`,
          toolActive: !isArtifact,
          artifactReady: isArtifact,
          instant: true
        });
        this.visorFx.spawnOrbitalPulse('CORE', targetNode, 'compile');
        this.core3D.launchSignalPulse('CORE', targetNode, 'compile');
        break;
      }
      case 'AGENT_TOOL_CALL': {
        this.exitUplinkInit(true);
        this.setState('COGNITION_STREAM');
        void this.executeAgentToolCall(
          msg.requestId,
          msg.callId,
          msg.step,
          msg.name,
          msg.args,
          msg.rawBytes,
          expectedTurnGen
        );
        break;
      }
      case 'WIRETAP_PACKET': {
        this.handleWiretapPacket(msg.packet);
        break;
      }
      case 'WIRETAP_BATCH': {
        for (const packet of msg.packets) this.handleWiretapPacket(packet);
        break;
      }
      case 'STREAM_FRAME': {
        this.exitUplinkInit(true);
        if (msg.phase === 'COGNITION') {
          this.setState('COGNITION_STREAM');
        } else {
          this.readout.setPhaseSourceStreaming('COGNITION', false);
          if (this.speechGateOpen) {
            this.setState('SYNTHESIS_STREAM');
          } else {
            // Two-Gear Drain Gate: stay in COGNITION_STREAM until queued thinking/satellites finish draining
            this.setState('COGNITION_STREAM');
          }
          if (msg.answerDelta) {
            this.activeAnswerAccum += msg.answerDelta;
            this.activeLiveTurn?.feedAnswerDelta(msg.answerDelta, false);
            this.corePulse.feedStreamText(this.activeAnswerAccum, false);
            if (this.speechGateOpen) {
              audioEngine.enqueueStreamingText(msg.answerDelta);
            } else {
              this.gatedTtsBuffer += msg.answerDelta;
              this.director.enqueueCoreSpeak(() => this.openSpeechAndCoreGate());
            }
          }
        }

        if (msg.thoughtSignature) {
          this.setLiveSignature(msg.thoughtSignature);
          this.readout.updateSignatureMatrix(msg.thoughtSignature);
        }

        if (msg.thoughtDelta || msg.hasNativeThought) {
          this.readout.setPhaseSourceStreaming('COGNITION', msg.phase === 'COGNITION');
          if (!this.openedCognitionForTurn) {
            this.openedCognitionForTurn = true;
            if (!this.director.isManualOverride()) {
              this.director.enqueueSatellite(
                'COGNITION',
                msg.thoughtDelta || '// Acquiring native cognition stream...',
                undefined,
                undefined,
                'prose'
              );
            } else if (!this.readout.getOpenNodeId()) {
              this.readout.openPod('COGNITION', { source: 'director', zone: 'left-upper' });
            }
          }
          if (msg.thoughtDelta) {
            this.activeThoughtAccum += msg.thoughtDelta;
            this.director.touchActiveSatellite('COGNITION');
            this.readout.updateLiveThought(this.activeThoughtAccum, msg.thoughtDelta);
            if (!this.cognitionStreamPreviewSet && Boolean(msg.thoughtDelta.trim())) {
              this.cognitionStreamPreviewSet = true;
            }
          }
        }
        this.currentTokPerSec = msg.tokPerSec;
        this.liveTtfbMs = msg.ttfbMs;
        if (msg.metrics.modelVersion) this.liveModelVersion = msg.metrics.modelVersion;
        if (msg.metrics.promptTokens !== undefined) this.livePromptTokens = msg.metrics.promptTokens;
        if (msg.metrics.outputTokens !== undefined) this.liveOutputTokens = msg.metrics.outputTokens;

        const liveThoughtTok = resolveThoughtTokenCount(
          msg.metrics.thoughtsTokens,
          this.activeThoughtAccum,
          Boolean(msg.hasNativeThought)
        );
        const thoughtPreview = this.activeThoughtAccum
          ? `${liveThoughtTok} TOK · ${this.activeThoughtAccum.replace(/\s+/g, ' ').trim().slice(0, 32)}`
          : `${liveThoughtTok} TOK`;
        this.syncThoughtTokensAllSurfaces(
          liveThoughtTok,
          msg.phase === 'COGNITION' ? 'THINKING' : 'TRACED',
          thoughtPreview,
          false
        );

        this.core3D.setTokenVelocity(msg.tokPerSec);
        this.wings.updateTelemetry({
          ...msg.metrics,
          thoughtsTokens: this.liveThoughtsTokens,
          tokPerSec: msg.tokPerSec,
          ttfbMs: msg.ttfbMs
        });
        break;
      }
      case 'STREAM_DONE': {
        this.exitUplinkInit(false);
        this.readout.setPhaseSourceStreaming('COGNITION', false);
        this.readout.setPhaseSourceStreaming('AGENT_OPS', false);
        this.readout.setPhaseSourceStreaming('ARTIFACT_BAY', false);

        const finalThoughtsTokens = resolveThoughtTokenCount(
          msg.metrics.thoughtsTokens,
          msg.thoughtText,
          !msg.usedSyntheticThought
        );
        const finalMetrics = { ...msg.metrics, thoughtsTokens: finalThoughtsTokens };
        this.activeLiveTurn?.feedAnswerDelta('', true);
        this.corePulse.feedStreamText(msg.modelText, true);
        if (msg.thoughtSignature) {
          this.setLiveSignature(msg.thoughtSignature);
        }
        this.readout.updateSignatureMatrix(msg.thoughtSignature, finalMetrics.totalTokens);
        this.liveHttpStatus = msg.metrics.status;
        this.liveModelVersion = msg.metrics.modelVersion || this.liveModelVersion;
        this.livePromptTokens = msg.metrics.promptTokens;
        this.liveOutputTokens = msg.metrics.outputTokens;
        this.liveTtfbMs = msg.metrics.ttfbMs;
        this.currentTokPerSec = msg.metrics.tokPerSec;
        this.syncThoughtTokensAllSurfaces(
          finalThoughtsTokens,
          msg.usedSyntheticThought ? 'SYNTHETIC' : 'LOCKED',
          msg.usedSyntheticThought
            ? `${finalThoughtsTokens} TOK · SYNTH`
            : `${finalThoughtsTokens} TOK · TRACED`,
          true
        );
        this.readout.finalizeCognition(msg.thoughtText, msg.usedSyntheticThought);
        this.visorFx.setNodeStatus('AGENT_OPS', {
          status: `${this.readout.getActiveTurnAgentSteps().length} OPS`,
          detail: `${this.activeMood} · ${this.activeFocusTopic}`,
          toolActive: false
        });
        this.wings.updateTelemetry(finalMetrics);
        this.core3D.setTokenVelocity(0);
        this.activeLiveTurn?.finalize(msg.fullRenderedHtml, finalMetrics, false);
        void this.commitCompletedTurn(
          msg.modelText,
          msg.thoughtSignature,
          msg.thoughtText,
          msg.fullRenderedHtml,
          finalMetrics,
          false
        );
        this.activeRequestId = null;
        this.activeLiveTurn = null;
        this.readout.markAmbientRailStreamComplete();

        if (finalMetrics.totalTokens > 0 && !this.speechGateOpen) {
          const kernelCfg = this.wings.getKernelValues();
          const liveTelemetryPayload = {
            status: finalMetrics.status,
            modelVersion: finalMetrics.modelVersion || this.liveModelVersion,
            usageMetadata: {
              promptTokenCount: finalMetrics.promptTokens,
              thoughtsTokenCount: finalMetrics.thoughtsTokens,
              candidatesTokenCount: finalMetrics.outputTokens,
              totalTokenCount: finalMetrics.totalTokens
            },
            streamTiming: {
              ttfbMs: finalMetrics.ttfbMs,
              streamDurationMs: finalMetrics.durationMs,
              lastChunkDeltaMs: this.liveLastDeltaMs,
              measuredThroughputTokSec: Number(finalMetrics.tokPerSec.toFixed(1))
            },
            pipeline: {
              thinkingProtocol:
                kernelCfg.thinkingMode === 'LEVEL'
                  ? `LVL:${kernelCfg.thinkingLevel}`
                  : `BDG:${kernelCfg.thinkingBudget}`,
              agentToolCalls: this.readout.getActiveTurnAgentSteps().length,
              stagedArtifacts: this.readout.getActiveTurnArtifacts().length,
              thoughtSignatureBytes: this.liveSigBytes,
              drainGate:
                this.director.getGearState() === 'STATE_B'
                  ? 'STATE_B_OVERDRIVE_2.35X'
                  : 'STATE_A_1.0X',
              finishReason: finalMetrics.finishReason
            }
          };
          this.director.enqueueSatellite(
            'TELEMETRY',
            `// RX // FINAL SSE usageMetadata & STREAM TIMING LOCK\n${JSON.stringify(liveTelemetryPayload, null, 2)}`,
            () => {
              this.visorFx.spawnOrbitalPulse('CORE', 'TELEMETRY', 'accent');
            },
            undefined,
            'telemetry'
          );
        }

        if (this.speechGateOpen) {
          audioEngine.flushStreamingSpeech();
          if (!this.corePulse.isActive() && !audioEngine.hasPendingOrActiveSpeech()) {
            this.presentationActive = false;
            this.readout.setTurnPresentationActive(false);
            this.setState('STANDBY');
          }
        } else {
          this.gatedSpeechFlush = true;
          this.director.enqueueCoreSpeak(() => this.openSpeechAndCoreGate());
        }
        break;
      }
      case 'STREAM_ABORTED': {
        this.exitUplinkInit(false);
        this.readout.fadeOutAmbientProtocolRail(true);
        this.presentationActive = false;
        this.readout.setTurnPresentationActive(false);
        this.readout.abortIncrementalStreams();
        audioEngine.cancelSpeech();
        this.speechGateOpen = false;
        this.gatedTtsBuffer = '';
        this.gatedSpeechFlush = false;
        this.corePulse.clear();
        this.director.returnToIdle();
        this.currentTokPerSec = 0;
        this.core3D.setTokenVelocity(0);
        this.visorFx.setNodeStatus('COGNITION', { status: 'ABORTED', cognitionActive: false });
        this.visorFx.setNodeStatus('AGENT_OPS', { toolActive: false });
        if (msg.modelText.trim()) {
          this.activeLiveTurn?.feedAnswerDelta('', true);
          this.readout.updateSignatureMatrix(msg.thoughtSignature, msg.metrics.totalTokens);
          this.readout.finalizeCognition(
            msg.thoughtText || '// STREAM ABORTED BY OPERATOR',
            false
          );
          this.activeLiveTurn?.finalize(msg.fullRenderedHtml, msg.metrics, true);
          void this.commitCompletedTurn(
            msg.modelText,
            msg.thoughtSignature,
            msg.thoughtText,
            msg.fullRenderedHtml,
            msg.metrics,
            true
          );
        } else {
          this.activeLiveTurn?.removeIfEmpty();
        }
        this.activeRequestId = null;
        this.activeLiveTurn = null;
        this.setState('STANDBY');
        break;
      }
      case 'STREAM_ERROR': {
        this.logRuntimeEvent('ERROR', `STREAM_ERROR HTTP ${msg.status} (${msg.code}): ${msg.message}`);
        this.exitUplinkInit(false);
        this.readout.fadeOutAmbientProtocolRail(true);
        this.presentationActive = false;
        this.readout.setTurnPresentationActive(false);
        this.readout.abortIncrementalStreams();
        audioEngine.cancelSpeech();
        audioEngine.playFault();
        this.speechGateOpen = false;
        this.gatedTtsBuffer = '';
        this.gatedSpeechFlush = false;
        this.currentTokPerSec = 0;
        this.core3D.setTokenVelocity(0);
        this.liveHttpStatus = msg.status;
        this.visorFx.setNodeStatus('COGNITION', { status: 'FAULT', cognitionActive: false });
        this.visorFx.setNodeStatus('AGENT_OPS', { status: 'ERR', toolActive: false });
        this.activeLiveTurn?.removeIfEmpty();
        this.activeRequestId = null;
        this.activeLiveTurn = null;
        this.wings.updateTelemetry({ status: msg.status });
        this.readout.appendFaultBanner(msg.code, msg.message);
        this.director.resetForNewTurn();
        this.corePulse.showFaultAlert(msg.code, msg.message);
        this.setState('FAULT_RECOVERY');

        if (msg.isAuthError) {
          this.openVaultModal(this.providerMode === 'LOCAL_OPENAI' ? 'LOCAL_OPENAI' : 'GEMINI');
        } else {
          window.setTimeout(() => {
            if (this.state === 'FAULT_RECOVERY') this.setState('STANDBY');
          }, msg.isRateLimit ? 3500 : 2200);
        }
        break;
      }
    }
  }

  private async applyMorphHologramCommand(
    command: ValidatedMorphCommand,
    opts?: { shouldApply?: () => boolean }
  ): Promise<Record<string, unknown>> {
    if (opts?.shouldApply && !opts.shouldApply()) {
      return { superseded: true, mode: command.mode, label: command.label };
    }
    if (command.mode === 'reset') {
      this.hologramOpSeq++;
      const wasActive = this.core3D.resetHologram();
      audioEngine.unlock();
      audioEngine.playCoreResonanceTap(this.lastCorePanX);
      this.logRuntimeEvent('MODE', 'HOLOGRAM_RESET -> SOVEREIGN_CORE');
      this.visorFx.setNodeStatus('AGENT_OPS', {
        status: 'CORE',
        detail: 'SOVEREIGN CORE'
      });
      return {
        reset: true,
        wasActive,
        mode: 'reset',
        label: 'SOVEREIGN CORE',
        particleCount: this.core3D.getHologramPoolCount()
      };
    }

    const opSeq = ++this.hologramOpSeq;
    const poolCount = this.core3D.getHologramPoolCount();
    const cloud = await generateHologramPointCloud(command, poolCount, this.parametricWorker);
    if (opSeq !== this.hologramOpSeq || (opts?.shouldApply && !opts.shouldApply())) {
      return { superseded: true, mode: cloud.mode, label: cloud.label };
    }

    this.core3D.morphHologram({
      positions: cloud.positions,
      layers: cloud.layers,
      mode: cloud.mode,
      label: cloud.label
    });
    audioEngine.unlock();
    audioEngine.playCoreResonanceTap(this.lastCorePanX);
    this.visorFx.spawnOrbitalPulse('AGENT_OPS', 'CORE', 'tool');
    this.core3D.launchSignalPulse('AGENT_OPS', 'CORE', 'tool');
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: 'HOLO',
      detail: cloud.label
    });
    this.logRuntimeEvent('MODE', `HOLOGRAM_MORPH ${cloud.mode.toUpperCase()} (${cloud.label})`);

    return {
      morphed: true,
      mode: cloud.mode,
      label: cloud.label,
      particleCount: cloud.particleCount,
      elapsedMs: cloud.elapsedMs
    };
  }

  private async executeAgentToolCall(
    requestId: string,
    callId: string,
    step: number,
    name: AgentToolName,
    args: Record<string, unknown>,
    rawBytes: number,
    expectedTurnGen: number
  ): Promise<void> {
    if (expectedTurnGen !== this.turnGenId || requestId !== this.activeRequestId) return;
    this.readout.setPhaseSourceStreaming('COGNITION', false);
    this.readout.setPhaseSourceStreaming('AGENT_OPS', true);
    const t0 = performance.now();
    const trace: AgentStepTrace = {
      id: callId,
      step,
      toolName: name,
      args,
      status: 'RUNNING',
      durationMs: 0,
      bytes: rawBytes
    };
    this.readout.startAgentStep(trace);
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: `STEP ${step}`,
      detail: name,
      toolActive: true
    });
    const rawCallJson = JSON.stringify({
      functionCall: { id: callId, step, name, args }
    });
    this.director.enqueueSatellite(
      'AGENT_OPS',
      `TX_CALL > ${rawCallJson.slice(0, 320)}`,
      undefined,
      undefined,
      'telemetry'
    );
    this.visorFx.spawnOrbitalPulse('CORE', 'AGENT_OPS', 'tool');
    this.core3D.launchSignalPulse('CORE', 'AGENT_OPS', 'tool');

    let result: Record<string, unknown>;
    let isErr = false;

    try {
      switch (name) {
        case 'query_neural_vault': {
          this.visorFx.spawnOrbitalPulse('AGENT_OPS', 'MEMORY', 'accent');
          this.core3D.launchSignalPulse('AGENT_OPS', 'MEMORY', 'accent');
          const res = await searchVaultMemory(
            String(args.query || ''),
            Number(args.limit || 5)
          );
          if (expectedTurnGen !== this.turnGenId || requestId !== this.activeRequestId) return;
          const rawMem = JSON.stringify(res.matches[0] ?? { indexed: res.totalTurns, matches: 0 });
          this.director.enqueueSatellite(
            'MEMORY',
            [
              `idb://aegis_mk85_vault/turns | ses=${res.totalSessions} turns=${res.totalTurns} hits=${res.matches.length}`,
              `RAW_MATCH > ${rawMem.slice(0, 300)}`
            ].join('\n'),
            undefined,
            undefined,
            'telemetry'
          );
          result = { ...res };
          break;
        }
        case 'execute_visor_command': {
          const action = String(args.action || '').toLowerCase();
          const val = String(args.value || '').toLowerCase();

          if (action === 'set_theme') {
            this.switchTheme(parseThemeAlias(val), window.innerWidth / 2, window.innerHeight / 2);
          } else if (action === 'set_focus_mode') {
            const enable = !(val === 'off' || val === 'false' || val === '0');
            this.applyFocusMode(enable);
          } else if (action === 'set_gfx') {
            this.applyGfxMode(val === 'eco' ? 'ECO' : 'OVERDRIVE');
          } else if (action === 'set_vocal') {
            const enable = !(val === 'off' || val === 'false' || val === '0' || val === 'mute');
            audioEngine.setVocalOutEnabled(enable);
            const vb = document.getElementById('btn-vocal-out');
            if (vb) {
              vb.textContent = enable ? 'VOCAL: ON' : 'VOCAL: OFF';
              vb.classList.toggle('is-active', enable);
            }
          } else if (action === 'set_sfx_mute') {
            const mute = val === 'on' || val.includes('true') || val === '1' || val === 'mute';
            audioEngine.setMuted(mute);
            const ab = document.getElementById('btn-audio-mute');
            if (ab) ab.textContent = mute ? 'SFX: MUTED' : 'SFX: ON';
          } else if (action === 'trigger_sonar_ping') {
            this.triggerTacticalSonar(true);
          } else if (action === 'new_session') {
            await this.spawnNewSession(args.value ? String(args.value) : undefined);
          } else if (action === 'open_pod') {
            const normalizedPod = val.toUpperCase();
            if (
              normalizedPod === 'COGNITION' ||
              normalizedPod === 'AGENT_OPS' ||
              normalizedPod === 'ARTIFACT_BAY' ||
              normalizedPod === 'MEMORY' ||
              normalizedPod === 'TELEMETRY'
            ) {
              this.readout.openPod(normalizedPod as OrbitalNodeId, { source: 'manual' });
            } else if (
              normalizedPod === 'CLOSE' ||
              normalizedPod === 'CORE' ||
              normalizedPod === 'NONE'
            ) {
              this.readout.closePod({ source: 'manual' });
            }
          }

          result = {
            executed: true,
            action,
            value: args.value ?? null,
            activeTheme: this.theme,
            focusMode: this.focusMode,
            providerMode: this.getEffectiveProviderMode(),
            gfxMode: this.gfxMode,
            vocalEnabled: audioEngine.isVocalOutEnabled(),
            sfxMuted: audioEngine.isMuted()
          };
          break;
        }
        case 'deploy_orbital_artifact': {
          const rawKind = String(args.kind || 'CODE').toUpperCase();
          const kind: OrbitalArtifact['kind'] =
            rawKind === 'TABLE' || rawKind === 'DOCUMENT' || rawKind === 'CONFIG'
              ? rawKind
              : 'CODE';
          const title = String(args.title || 'Tactical Artifact').slice(0, 64);
          const language = String(args.language || 'text').slice(0, 24);
          const content = String(args.content || '');
          const lines = content.split('\n').length;
          const bytes = new TextEncoder().encode(content).length;
          const artifact: OrbitalArtifact = {
            id: `art_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            title,
            kind,
            language,
            content,
            renderedHtml: renderArtifactSafe(kind, language, content),
            lines,
            bytes,
            createdAt: Date.now()
          };
          this.readout.stageArtifact(artifact);
          this.visorFx.spawnOrbitalPulse('CORE', 'ARTIFACT_BAY', 'compile');
          this.core3D.launchSignalPulse('CORE', 'ARTIFACT_BAY', 'compile');
          const previewCode = content
            .split('\n')
            .slice(0, 5)
            .map((ln, idx) => `${String(idx + 1).padStart(2, '0')}| ${ln}`)
            .join('\n');
          this.director.enqueueSatellite(
            'ARTIFACT_BAY',
            `STAGED // ${title} (${lines}L · ${bytes}B)\n${previewCode}`,
            undefined,
            undefined,
            'telemetry'
          );
          result = {
            staged: true,
            artifactId: artifact.id,
            title,
            kind,
            lines,
            bytes
          };
          break;
        }
        case 'inspect_system_telemetry': {
          this.visorFx.spawnOrbitalPulse('AGENT_OPS', 'TELEMETRY', 'accent');
          this.core3D.launchSignalPulse('AGENT_OPS', 'TELEMETRY', 'accent');
          const diag = this.core3D.getDiagnostics();
          const sysRaw = JSON.stringify(
            {
              http: this.liveHttpStatus,
              ttfbMs: this.liveTtfbMs,
              tok: {
                in: this.livePromptTokens,
                cog: this.liveThoughtsTokens,
                out: this.liveOutputTokens
              },
              gl: { exp: diag.exposure, thr: diag.bloomThreshold }
            },
            null,
            2
          );
          this.director.enqueueSatellite(
            'TELEMETRY',
            `WIRE_DIAG // ${this.liveModelVersion}\n${sysRaw}`,
            undefined,
            undefined,
            'telemetry'
          );
          result = {
            systemState: this.state,
            theme: this.theme,
            gfxMode: this.gfxMode,
            vocalEnabled: audioEngine.isVocalOutEnabled(),
            sfxMuted: audioEngine.isMuted(),
            sessionsCount: this.sessions.length,
            activeSessionTurns: this.activeTurns.length,
            ttfbMs: this.liveTtfbMs,
            tokenUsage: {
              prompt: this.livePromptTokens,
              thoughts: this.liveThoughtsTokens,
              output: this.liveOutputTokens
            },
            webGL: diag
          };
          break;
        }
        case 'activate_optical_link': {
          const mode = args.mode === 'screen' ? 'screen' : 'webcam';
          const optRes = await this.opticalLink.openWithMode(mode);
          result = {
            opened: true,
            ...optRes
          };
          break;
        }
        case 'morph_hologram': {
          const cmd = validateMorphHologramArgs(args);
          result = await this.applyMorphHologramCommand(cmd);
          break;
        }
        default:
          isErr = true;
          result = { error: `Unknown tool: ${String(name)}` };
      }
    } catch (err) {
      isErr = true;
      result = { error: err instanceof Error ? err.message : 'Tool execution error' };
    }

    if (expectedTurnGen !== this.turnGenId) return;
    const durationMs = Math.max(1, Math.round(performance.now() - t0));
    this.readout.finishAgentStep(callId, result, durationMs, isErr);

    if (requestId === this.activeRequestId) {
      this.worker.postMessage({
        type: 'TOOL_RESULT',
        requestId,
        callId,
        name,
        result
      } satisfies WorkerInMessage);
    }
  }

  private async commitCompletedTurn(
    modelText: string,
    thoughtSignature: string | undefined,
    thoughtText: string,
    renderedHtml: string,
    metrics: TurnRecord['metrics'],
    aborted: boolean
  ): Promise<void> {
    if (!modelText.trim()) return;
    const seq = (this.activeTurns[this.activeTurns.length - 1]?.seq ?? 0) + 1;
    const turn: TurnRecord = {
      id: `trn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sessionId: this.activeSessionId,
      seq,
      createdAt: Date.now(),
      userText: this.activeUserText,
      mediaBlobs: this.activeMediaBlobs,
      modelText,
      thoughtSignature,
      thoughtText,
      renderedHtml,
      aborted,
      metrics,
      mood: this.activeMood,
      focusTopic: this.activeFocusTopic,
      artifacts: this.readout.getActiveTurnArtifacts(),
      agentSteps: this.readout.getActiveTurnAgentSteps()
    };

    await saveTurn(turn);
    this.activeTurns = await getSessionTurns(this.activeSessionId);
    this.sessions = await listSessions();
    this.wings.renderSessions(this.sessions, this.activeSessionId);
    this.wings.renderMemoryStack(this.activeTurns);
    this.readout.renderSessionsInPod(this.sessions, this.activeSessionId);
    // Keep default orbital stage unobstructed after turn completion
    this.readout.setSessionTurns(this.activeTurns, false);
    this.syncMemoryTurnCount();
  }

  private exportSession(format: 'md' | 'json'): void {
    const content =
      format === 'json'
        ? JSON.stringify(this.activeTurns, null, 2)
        : this.activeTurns
            .map(
              (t) =>
                `## SEQ ${t.seq}\n\n**DIRECTIVE:**\n${t.userText}\n\n**OUTPUT:**\n${t.modelText}\n`
            )
            .join('\n---\n\n');
    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json' : 'text/markdown'
    });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `aegis-dossier-${Date.now()}.${format}`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  private async executeSlashCommand(line: string): Promise<void> {
    const parts = line.trim().split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = parts.slice(1).join(' ').trim();

    switch (cmd) {
      case '/help': {
        const rows = SLASH_COMMANDS.map(
          (c) => `<div><code>${c.usage}</code> — ${c.desc}</div>`
        ).join('');
        this.readout.appendSystemCard('AEGIS MK-85 // COMMAND MATRIX', rows);
        break;
      }
      case '/clear':
        await this.purgeActiveSession();
        break;
      case '/new':
        await this.spawnNewSession(arg || undefined);
        break;
      case '/core':
        this.readout.showStandbyCore();
        this.hologramOpSeq++;
        if (this.core3D.resetHologram()) {
          this.logRuntimeEvent('MODE', 'HOLOGRAM_RESET -> SOVEREIGN_CORE');
          this.visorFx.setNodeStatus('AGENT_OPS', {
            status: 'CORE',
            detail: 'SOVEREIGN CORE'
          });
          this.showSnapshotStatusHint('HOLOGRAM // DISSOLVED BACK TO SOVEREIGN CORE');
        }
        break;
      case '/morph': {
        if (!arg) {
          const presetList = HOLOGRAM_PRESET_IDS.map((id) => {
            const p = HOLOGRAM_PRESET_REGISTRY[id];
            return `<div><code>/morph ${id}</code> — ${p.description}</div>`;
          }).join('');
          this.readout.appendSystemCard(
            'GPU PARTICLE HOLOGRAM // PRESETS',
            `${presetList}<div><code>/morph reset</code> — Dissolve hologram cleanly back to Sovereign Core</div>`
          );
          break;
        }
        try {
          const cmd = parseMorphSlashArg(arg);
          const morphRes = await this.applyMorphHologramCommand(cmd);
          if (cmd.mode === 'reset') {
            this.showSnapshotStatusHint('HOLOGRAM // DISSOLVED BACK TO SOVEREIGN CORE');
          } else if (!morphRes.superseded) {
            this.showSnapshotStatusHint(
              `HOLOGRAM // ${cmd.label} (${String(morphRes.particleCount ?? this.core3D.getHologramPoolCount())} PTS · ${String(morphRes.elapsedMs ?? 0)}ms)`
            );
          }
        } catch (err) {
          audioEngine.playFault();
          this.readout.appendFaultBanner(
            'HOLOGRAM_ERR',
            err instanceof Error ? err.message : 'Unable to evaluate hologram target.'
          );
        }
        break;
      }
      case '/hands': {
        const sub = arg.trim().toLowerCase();
        if (sub === 'on' || sub === 'start' || sub === 'enable') {
          void this.handControl.enable();
        } else if (sub === 'off' || sub === 'stop' || sub === 'disable') {
          this.handControl.disable();
        } else if (sub === 'browser' || sub === 'wasm') {
          void this.handControl.setTransport('BROWSER_WASM').then(() => {
            if (!this.handControl.isEnabled() && this.handControl.getDiagnostics().status !== 'FALLBACK') {
              void this.handControl.enable();
            }
          });
          this.logRuntimeEvent('MODE', 'HAND_TRANSPORT -> BROWSER_WASM');
          this.showSnapshotStatusHint('HANDS // SWITCHED TO BROWSER WASM FALLBACK');
        } else if (sub === 'native' || sub === 'ws' || sub === 'daemon') {
          void this.handControl.setTransport('NATIVE_WS').then(() => {
            if (!this.handControl.isEnabled()) {
              void this.handControl.enable();
            }
          });
          this.logRuntimeEvent('MODE', 'HAND_TRANSPORT -> NATIVE_WS');
          this.showSnapshotStatusHint('HANDS // SWITCHED TO NATIVE WS DAEMON');
        } else if (sub.startsWith('ws://') || sub.startsWith('wss://')) {
          const rawUrl = arg.trim();
          if (isLoopbackWsUrl(rawUrl)) {
            void this.handControl.setTransport('NATIVE_WS', rawUrl).then(() => {
              if (!this.handControl.isEnabled()) {
                void this.handControl.enable();
              }
            });
            this.logRuntimeEvent('MODE', 'HAND_TRANSPORT -> NATIVE_WS_CUSTOM_LOOPBACK');
            this.showSnapshotStatusHint(`HANDS // CONNECTING TO ${rawUrl}`);
          } else {
            this.showSnapshotStatusHint('HANDS // LOOPBACK WS URL REQUIRED (127.0.0.1 / localhost)');
          }
        } else if (sub === '2hand' || sub === '2hands' || sub === 'two' || sub === 'twohand') {
          this.handControl.setNumHands(2);
          this.logRuntimeEvent('MODE', 'HAND_MODE -> 2-HAND');
          this.showSnapshotStatusHint(
            this.handControl.isEnabled()
              ? 'HANDS // 2-HAND EXPLORE ENABLED (ZOOM / PAN / TILT)'
              : 'HANDS // 2-HAND MODE ARMED (ENABLE [HANDS] OR /hands ON)'
          );
        } else if (
          sub === '1hand' ||
          sub === '1hands' ||
          sub === 'one' ||
          sub === 'single' ||
          sub === '2hand off'
        ) {
          this.handControl.setNumHands(1);
          this.logRuntimeEvent('MODE', 'HAND_MODE -> 1-HAND');
          this.showSnapshotStatusHint('HANDS // 1-HAND MODE ACTIVE');
        } else if (sub === 'lock') {
          if (this.handControl.isEnabled()) {
            this.handControl.setViewLocked(true);
            this.core3D.setHandViewLocked(true);
            this.showSnapshotStatusHint('HANDS // VIEW ORIENTATION LOCKED');
          } else {
            this.showSnapshotStatusHint('HANDS // ENABLE /hands ON FIRST');
          }
        } else if (sub === 'unlock') {
          this.handControl.setViewLocked(false);
          this.core3D.setHandViewLocked(false);
          this.showSnapshotStatusHint('HANDS // VIEW ORIENTATION UNLOCKED');
        } else if (sub === 'reset') {
          this.recenterHandStage(false);
          this.showSnapshotStatusHint('HANDS // ORIENTATION & STAGE RECENTERED');
        } else {
          void this.handControl.toggle();
        }
        break;
      }
      case '/focus': {
        const key = arg.toLowerCase();
        const nextFocus =
          key === 'on' || key === '1' || key === 'true'
            ? true
            : key === 'off' || key === '0' || key === 'false'
              ? false
              : !this.focusMode;
        this.applyFocusMode(nextFocus);
        break;
      }
      case '/sandbox':
        this.activateSandboxMode(false);
        this.readout.appendSystemCard(
          'ZERO-KEY SANDBOX ACTIVE',
          '<div>Interactive Sandbox enabled (strictly isolated from live IndexedDB Vault). Send any prompt or run <code>/demo</code>.</div>'
        );
        break;
      case '/provider': {
        const key = arg.toLowerCase();
        if (key.includes('ollama') || key.includes('local') || key.includes('openai')) {
          this.providerMode = 'LOCAL_OPENAI';
          this.liveModelVersion = this.localModel;
          this.saveProviderPrefs();
          this.syncVaultStatus();
          this.syncThemeAndLocaleChrome();
          this.setState('STANDBY');
          this.logRuntimeEvent('MODE', `PROVIDER -> LOCAL_OPENAI (${this.localModel})`);
          this.readout.appendSystemCard(
            'LOCAL AI PROVIDER ACTIVE',
            `<div>Model: <code>${this.localModel}</code>. Open <code>/key</code> to change endpoint URL or model tag.</div>`
          );
        } else if (key.includes('sand') || key.includes('demo') || key.includes('free')) {
          this.activateSandboxMode(false);
          this.readout.appendSystemCard(
            'ZERO-KEY SANDBOX ACTIVE',
            '<div>Switched to isolated Zero-Key Sandbox mode.</div>'
          );
        } else if (key.includes('gem') || key.includes('cloud')) {
          this.providerMode = 'GEMINI';
          this.liveModelVersion = 'gemini-3.1-flash-lite';
          this.saveProviderPrefs();
          this.syncVaultStatus();
          this.syncThemeAndLocaleChrome();
          if (!this.getStoredApiKey()) {
            this.setState('VAULT_LOCKED');
            this.openVaultModal('GEMINI');
          } else {
            this.setState('STANDBY');
          }
        } else {
          this.openVaultModal();
        }
        break;
      }
      case '/ping':
        this.triggerTacticalSonar(true);
        break;
      case '/boot':
        this.visorFx.runColdBoot();
        break;
      case '/gfx': {
        const next: GfxMode = arg.toLowerCase() === 'eco' ? 'ECO' : 'OVERDRIVE';
        this.applyGfxMode(next);
        this.readout.appendSystemCard('GPU TIER UPDATED', `Active mode: <code>${next}</code>`);
        break;
      }
      case '/theme': {
        const target = parseThemeAlias(arg);
        this.switchTheme(target, window.innerWidth / 2, 24);
        break;
      }
      case '/temp': {
        const val = parseFloat(arg);
        if (!Number.isNaN(val)) {
          this.wings.setTemperature(val);
        }
        break;
      }
      case '/think': {
        const upper = arg.toUpperCase();
        if (upper === 'MINIMAL' || upper === 'LOW' || upper === 'MEDIUM' || upper === 'HIGH') {
          this.wings.setThinkingLevel(upper as ThinkingLevel);
        } else {
          const num = parseInt(arg, 10);
          if (!Number.isNaN(num)) this.wings.setThinkingBudget(num);
        }
        break;
      }
      case '/persona':
        if (arg) this.wings.setPersona(arg.toLowerCase());
        break;
      case '/key':
        this.openVaultModal();
        break;
      case '/export':
        this.exportSession(arg.toLowerCase() === 'json' ? 'json' : 'md');
        break;
      case '/demo': {
        this.startDynamicDemo();
        break;
      }
      default:
        this.readout.appendFaultBanner('CMD_UNKNOWN', `Unknown command "${cmd}". Type /help.`);
        break;
    }
  }

  private sleepSandbox(ms: number, runId: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (!this.sandboxInteractiveActive || runId !== this.sandboxRunId) {
        resolve(false);
        return;
      }
      const id = window.setTimeout(() => {
        this.sandboxTimers = this.sandboxTimers.filter((t) => t !== id);
        resolve(this.sandboxInteractiveActive && runId === this.sandboxRunId);
      }, Math.max(0, ms));
      this.sandboxTimers.push(id);
    });
  }

  private runInteractiveSandboxTurn(
    rawText: string,
    spatialContext?: SpatialVoiceContextResult | null
  ): void {
    this.stopDemo({ returnDirector: false });
    this.readout.closePod();
    this.wings.clearWiretap();
    this.clearStickyCommandStatusError();
    this.resetTurnAndSatelliteFaults();
    this.readout.enterDemoSandbox('SANDBOX // ZERO-KEY INTERACTIVE (TRANSIENT)');

    const runId = ++this.sandboxRunId;
    const turnGen = ++this.turnGenId;
    this.sandboxInteractiveActive = true;
    this.presentationActive = true;
    this.phaseLockPlayed = false;
    this.openedCognitionForTurn = false;
    this.cognitionStreamPreviewSet = false;
    this.speechGateOpen = false;
    this.gatedTtsBuffer = '';
    this.gatedSpeechFlush = false;
    this.activeThoughtAccum = '';
    this.activeAnswerAccum = '';
    this.liveSigBytes = 0;
    this.liveSigPreview = '';
    this.liveHttpStatus = 200;
    this.liveModelVersion = 'aegis-sandbox-v4.9';
    this.liveTtfbMs = 24;
    this.liveLastDeltaMs = 12;
    this.livePromptTokens = Math.max(8, Math.ceil(rawText.length / 4));
    this.liveThoughtsTokens = 0;
    this.liveOutputTokens = 0;
    this.currentTokPerSec = 0;

    this.logRuntimeEvent('MODE', 'ZERO_KEY_SANDBOX_TURN');
    audioEngine.unlock();
    audioEngine.prepareVocalTurn(rawText);

    this.corePulse.resetForNewTurn();
    this.director.resetForNewTurn();
    this.wings.resetTickerForStream();
    const sandboxLiveTurn = this.readout.beginLiveTurn(1, rawText, turnGen, true);
    this.readout.igniteUplinkProtocolRail({
      turnGenId: turnGen,
      model: 'aegis-sandbox-v4.9',
      protoLabel: 'SANDBOX:ZERO_KEY',
      temperature: 0.7,
      toolCount: 0,
      contextTurns: 0,
      promptBytes: new TextEncoder().encode(rawText).length,
      mediaCount: 0
    });
    this.cmdStatusLeft.textContent = `SANDBOX // ${rawText.slice(0, 72)}`;

    const reply = buildInteractiveSandboxReply(rawText, this.theme, spatialContext);
    this.setMoodState(reply.mood, reply.focusTopic);
    this.setState('COGNITION_STREAM');
    this.visorFx.setNodeStatus('MEMORY', {
      status: this.theme === 'CLASSROOM' ? 'Latihan' : 'SANDBOX',
      detail: this.theme === 'CLASSROOM' ? 'Terisolasi (aman)' : 'ISOLATED (NO DB)'
    });

    const txFrame = {
      provider: 'SANDBOX',
      isolatedFromVault: true,
      theme: this.theme,
      promptChars: rawText.length
    };
    const txPkt: WiretapPacket = {
      id: 1,
      dir: 'TX',
      kind: 'REQ',
      summary: 'SANDBOX_TURN (ZERO_KEY)',
      rawLine: JSON.stringify(txFrame),
      rawJson: JSON.stringify(txFrame, null, 2),
      bytes: JSON.stringify(txFrame).length,
      deltaMs: 0,
      ts: Date.now()
    };
    this.wings.pushWiretapPacket(txPkt);
    this.readout.pushPodWiretapPreview(txPkt);

    void (async () => {
      const isAlive = () =>
        this.sandboxInteractiveActive && runId === this.sandboxRunId && turnGen === this.turnGenId;

      this.director.enqueueSatellite(
        'COGNITION',
        reply.thoughtText.slice(0, 48),
        undefined,
        undefined,
        'prose'
      );
      const cogSteps = buildDemoChunks(reply.thoughtText, { targetTotalMs: 780 });
      for (let i = 0; i < cogSteps.length; i++) {
        if (!isAlive()) return;
        const chunk = cogSteps[i].chunk;
        this.activeThoughtAccum += chunk;
        this.readout.updateLiveThought(this.activeThoughtAccum, chunk);
        this.director.touchActiveSatellite('COGNITION');
        const tokNow = Math.max(1, Math.ceil(this.activeThoughtAccum.length / 4));
        this.syncThoughtTokensAllSurfaces(tokNow, 'SANDBOX', `${tokNow} TOK · SANDBOX`, false);
        if (!(await this.sleepSandbox(cogSteps[i].delayMs, runId))) return;
      }

      const finalThoughtTok = Math.max(1, Math.ceil(this.activeThoughtAccum.length / 4));
      this.readout.finalizeCognition(this.activeThoughtAccum, false);
      this.syncThoughtTokensAllSurfaces(finalThoughtTok, 'LOCKED', `${finalThoughtTok} TOK · ISOLATED`, true);

      if (reply.hologramRequest && isAlive()) {
        const holoCallId = `sbx_holo_${Date.now()}`;
        const holoT0 = performance.now();
        this.readout.startAgentStep({
          id: holoCallId,
          step: 1,
          toolName: 'morph_hologram',
          args: reply.hologramRequest as unknown as Record<string, unknown>,
          status: 'RUNNING',
          durationMs: 0,
          bytes: JSON.stringify(reply.hologramRequest).length
        });
        this.visorFx.spawnOrbitalPulse('CORE', 'AGENT_OPS', 'tool');
        this.core3D.launchSignalPulse('CORE', 'AGENT_OPS', 'tool');
        try {
          const validated = validateMorphHologramArgs(
            reply.hologramRequest as unknown as Record<string, unknown>
          );
          const holoResult = await this.applyMorphHologramCommand(validated, {
            shouldApply: isAlive
          });
          if (!isAlive()) return;
          this.readout.finishAgentStep(
            holoCallId,
            holoResult,
            Math.max(1, Math.round(performance.now() - holoT0)),
            false
          );
          this.visorFx.setNodeStatus('AGENT_OPS', {
            status: validated.mode === 'reset' ? 'CORE' : 'HOLO',
            detail: validated.label,
            toolActive: false
          });
        } catch (err) {
          if (!isAlive()) return;
          this.readout.finishAgentStep(
            holoCallId,
            { error: err instanceof Error ? err.message : 'Hologram error' },
            Math.max(1, Math.round(performance.now() - holoT0)),
            true
          );
        }
      }

      if (reply.artifact) {
        const artifact: OrbitalArtifact = {
          ...reply.artifact,
          renderedHtml: renderArtifactSafe(
            reply.artifact.kind,
            reply.artifact.language,
            reply.artifact.content
          ),
          createdAt: Date.now()
        };
        this.readout.stageArtifact(artifact, { select: true });
        this.visorFx.spawnOrbitalPulse('CORE', 'ARTIFACT_BAY', 'compile');
        this.core3D.launchSignalPulse('CORE', 'ARTIFACT_BAY', 'compile');
        this.director.enqueueSatellite(
          'ARTIFACT_BAY',
          `SANDBOX_ARTIFACT // ${artifact.title} (${artifact.lines}L)`,
          undefined,
          undefined,
          'telemetry'
        );
      }

      this.liveOutputTokens = Math.max(1, Math.ceil(reply.answerText.length / 4));
      const rxFrame = {
        provider: 'SANDBOX',
        isolatedFromVault: true,
        mood: reply.mood,
        focus: reply.focusTopic,
        usage: {
          prompt_tokens: this.livePromptTokens,
          thoughts_tokens: finalThoughtTok,
          completion_tokens: this.liveOutputTokens
        }
      };
      const rxPkt: WiretapPacket = {
        id: 2,
        dir: 'RX',
        kind: 'SYNTH',
        summary: 'SANDBOX_SYNTHESIS_LOCKED',
        rawLine: JSON.stringify(rxFrame),
        rawJson: JSON.stringify(rxFrame, null, 2),
        bytes: JSON.stringify(rxFrame).length,
        deltaMs: 12,
        ts: Date.now()
      };
      this.wings.pushWiretapPacket(rxPkt);
      this.readout.pushPodWiretapPreview(rxPkt);
      this.readout.markAmbientRailStreamComplete();

      const renderedAnswerHtml = renderArtifactSafe('DOCUMENT', 'markdown', reply.answerText);
      sandboxLiveTurn.feedAnswerDelta(reply.answerText, true);
      sandboxLiveTurn.finalize(renderedAnswerHtml, {
        status: 200,
        ttfbMs: 24,
        durationMs: 820,
        tokPerSec: 64.0,
        promptTokens: this.livePromptTokens,
        thoughtsTokens: finalThoughtTok,
        outputTokens: this.liveOutputTokens,
        totalTokens: this.livePromptTokens + finalThoughtTok + this.liveOutputTokens,
        finishReason: 'STOP',
        protocolUsed: 'SANDBOX:ZERO_KEY',
        modelVersion: 'aegis-sandbox-v4.9'
      });

      this.activeAnswerAccum = reply.answerText;
      this.corePulse.feedStreamText(reply.answerText, true);
      this.gatedTtsBuffer = reply.answerText;
      this.gatedSpeechFlush = true;
      this.director.enqueueCoreSpeak(() => {
        if (!isAlive()) return;
        this.openSpeechAndCoreGate();
        if (reply.podAction) {
          if (reply.podAction === 'CLOSE') {
            this.readout.closePod({ source: 'manual' });
          } else {
            this.readout.openPod(reply.podAction, { source: 'manual' });
          }
        }
      });
    })();
  }

  private startDynamicDemo(): void {
    this.stopDemo({ returnDirector: false });
    this.readout.closePod();
    this.wings.clearWiretap();
    this.clearStickyCommandStatusError();
    this.resetTurnAndSatelliteFaults();
    this.readout.enterDemoSandbox();
    if (this.state === 'FAULT_RECOVERY') {
      this.setState('STANDBY');
    }

    const runId = ++this.demoRunId;
    const turnGen = ++this.turnGenId;
    this.demoActive = true;
    this.logRuntimeEvent('MODE', 'DEMO_SANDBOX_START');
    this.presentationActive = true;
    this.phaseLockPlayed = false;
    this.openedCognitionForTurn = false;
    this.cognitionStreamPreviewSet = false;
    this.speechGateOpen = false;
    this.gatedTtsBuffer = '';
    this.gatedSpeechFlush = false;
    this.activeThoughtAccum = '';
    this.activeAnswerAccum = '';
    this.liveSigBytes = 0;
    this.liveSigPreview = '';
    this.liveHttpStatus = -1;
    this.liveTtfbMs = 0;
    this.liveLastDeltaMs = 0;
    this.livePromptTokens = 512;
    this.liveThoughtsTokens = 0;
    this.liveOutputTokens = 0;
    this.currentTokPerSec = 0;

    this.corePulse.resetForNewTurn();
    this.director.resetForNewTurn();
    this.wings.resetTickerForStream();
    this.readout.setCognitionRawMode(true);
    this.readout.setArtifactRawMode(true);

    this.readout.beginLiveTurn(1, DEMO_DIRECTIVE, turnGen, true);
    this.cmdStatusLeft.textContent = `DEMO // ${DEMO_DIRECTIVE}`;

    this.visorFx.setNodeStatus('COGNITION', {
      status: 'ARMED',
      detail: '0 TOK · AWAITING STREAM',
      cognitionActive: false,
      instant: true
    });
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: 'ARMED',
      detail: '4 TOOLS QUEUED',
      toolActive: false
    });
    this.visorFx.setNodeStatus('ARTIFACT_BAY', {
      status: 'EMPTY',
      detail: '0 STAGED',
      artifactReady: false
    });
    this.visorFx.setNodeStatus('MEMORY', {
      status: 'SANDBOX',
      detail: 'TRANSIENT DEMO AUDIT'
    });
    this.visorFx.setNodeStatus('TELEMETRY', {
      status: 'UPLINK',
      detail: 'SECTOR_04 HANDSHAKE'
    });
    this.visorFx.setArtifactQuickVisible(false);

    this.setMoodState('ANALYTICAL', 'SECTOR_04_AUDIT');
    this.setState('UPLINK_WAIT');
    this.syncDemoMetrics(0);

    void this.runDemoSequence(runId, turnGen);
  }

  private async waitDemoPaneDrain(
    runId: number,
    turnGen: number,
    nodeId: OrbitalNodeId,
    maxWaitMs = 4500
  ): Promise<boolean> {
    const startPerf = performance.now();
    while (!this.readout.isPaneStreamDone(nodeId)) {
      if (!this.demoActive || runId !== this.demoRunId || turnGen !== this.turnGenId) return false;
      if (performance.now() - startPerf >= maxWaitMs) break;
      if (!(await this.sleepDemo(40, runId))) return false;
    }
    return this.demoActive && runId === this.demoRunId && turnGen === this.turnGenId;
  }

  private async runDemoSequence(runId: number, turnGen: number): Promise<void> {
    let pktSeq = 0;
    let lastDemoPacketPerf = performance.now();
    const isCurrentDemo = (): boolean =>
      this.demoActive && runId === this.demoRunId && turnGen === this.turnGenId;
    const makePacket = (
      dir: WiretapPacket['dir'],
      kind: WiretapPacket['kind'],
      summary: string,
      rawLine: string,
      payload: unknown,
      deltaMs: number
    ): WiretapPacket => {
      const rawJson = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
      return {
        id: ++pktSeq,
        dir,
        kind,
        summary,
        rawLine,
        rawJson,
        bytes: new TextEncoder().encode(rawJson).length,
        deltaMs,
        ts: Date.now()
      };
    };

    const pushPacket = (pkt: WiretapPacket) => {
      if (!isCurrentDemo()) return;
      this.wings.pushWiretapPacket(pkt);
      this.readout.pushPodWiretapPreview(pkt, { skipJsonReplace: true });
      const sigPart = this.liveSigPreview
        ? ` │ SIG:${this.liveSigPreview} │ ${this.liveSigBytes}B`
        : '';
      this.visorFx.pushWireTickerFrame(
        `${pkt.dir}#${String(pkt.id).padStart(2, '0')} Δ${pkt.deltaMs}ms ${pkt.bytes}B${sigPart}`
      );
      this.readout.pushScopeImpulse(pkt.bytes, pkt.kind === 'THOUGHT', pkt.deltaMs);
    };

    const pushDemoTrace = (
      dir: WiretapPacket['dir'],
      kind: WiretapPacket['kind'],
      summary: string,
      rawLine: string,
      payload: unknown
    ) => {
      const now = performance.now();
      const deltaMs = Math.max(1, Math.round(now - lastDemoPacketPerf));
      lastDemoPacketPerf = now;
      this.liveLastDeltaMs = deltaMs;
      pushPacket(makePacket(dir, kind, summary, rawLine, payload, deltaMs));
    };

    // ACT 1 — 05 // TELEMETRY Uplink (~2.7s)
    this.switchDemoPod('TELEMETRY', 'right-upper', 'CORE', 'accent');

    const txUplinkPkt = makePacket(
      'TX',
      'REQ',
      'POST /streamGenerateContent (relay-sector-04)',
      'POST /v1beta/models/gemini-3.1-flash-lite:streamGenerateContent?alt=sse',
      DEMO_UPLINK_TX_PAYLOAD,
      0
    );
    pushPacket(txUplinkPkt);

    this.readout.beginTelemetryJsonStream(
      `// DIRECTIVE: ${DEMO_DIRECTIVE}\n// TX#01 POST /v1beta/models/gemini-3.1-flash-lite:streamGenerateContent\n`
    );

    const txSteps = buildDemoChunks(txUplinkPkt.rawJson, { targetTotalMs: 1100 });
    const txOk = await this.streamDemoChunks(runId, txSteps, (chunk, idx, total) => {
      this.readout.appendTelemetryJsonChunk(chunk);
      const frac = (idx + 1) / Math.max(1, total);
      const tps = Number((22.0 + frac * 29.4).toFixed(1));
      this.syncDemoMetrics(tps);
    });
    if (!txOk || !isCurrentDemo()) return;

    this.liveHttpStatus = 200;
    this.liveTtfbMs = 118;
    this.liveLastDeltaMs = 14;
    const rxUplinkPkt = makePacket(
      'RX',
      'REQ',
      'HTTP/2 200 SSE ESTABLISHED (TTFB 118ms)',
      'HTTP/2 200 content-type: text/event-stream; x-goog-model: gemini-3.1-flash-lite',
      DEMO_UPLINK_RX_PAYLOAD,
      118
    );
    pushPacket(rxUplinkPkt);

    this.readout.appendTelemetryJsonChunk(
      '\n\n// RX#02 HTTP/2 200 SSE ESTABLISHED (TTFB 118ms)\n'
    );
    const rxSteps = buildDemoChunks(rxUplinkPkt.rawJson, { targetTotalMs: 1300 });
    const rxOk = await this.streamDemoChunks(runId, rxSteps, (chunk, idx, total) => {
      this.readout.appendTelemetryJsonChunk(chunk);
      const frac = (idx + 1) / Math.max(1, total);
      const tps = Number((51.4 + frac * 8.4 + Math.sin(idx * 0.6) * 1.6).toFixed(1));
      this.syncDemoMetrics(tps);
    });
    if (!rxOk || !isCurrentDemo()) return;

    this.readout.finishTelemetryJsonStream();
    if (!(await this.waitDemoPaneDrain(runId, turnGen, 'TELEMETRY', 2200))) return;
    if (!(await this.sleepDemo(280, runId))) return;

    // ACT 2 — 01 // COGNITION
    this.switchDemoPod('COGNITION', 'left-upper', 'TELEMETRY', 'cognition');
    this.setState('COGNITION_STREAM');
    this.setMoodState('ANALYTICAL', 'PHASE_DRIFT_AUDIT');
    this.setLiveSignature(DEMO_THOUGHT_SIGNATURE);
    this.readout.updateSignatureMatrix(DEMO_THOUGHT_SIGNATURE, 386);
    this.readout.setCognitionRawMode(true);
    this.readout.setDemoThoughtStreaming(true);

    const cogSteps = buildDemoChunks(DEMO_COGNITION_TEXT, { targetTotalMs: 4200 });
    const cogOk = await this.streamDemoChunks(runId, cogSteps, (chunk, idx, total) => {
      this.activeThoughtAccum += chunk;
      this.readout.updateLiveThought(this.activeThoughtAccum, chunk);
      this.director.touchActiveSatellite('COGNITION');
      const frac = (idx + 1) / Math.max(1, total);
      const tokNow = Math.min(386, Math.max(14, Math.round(frac * 386)));
      const tps = Number(
        (63.4 + Math.sin(idx * 0.45) * 8.2 + Math.cos(idx * 0.21) * 2.4).toFixed(1)
      );
      this.currentTokPerSec = tps;
      this.core3D.setTokenVelocity(tps);
      const detailText =
        frac >= 0.7
          ? `${tokNow} TOK · STAGING 4-TOOL CHAIN`
          : frac >= 0.36
            ? `${tokNow} TOK · REJECT HARD RESET`
            : `${tokNow} TOK · PHASE SKEW +14.8ms`;
      this.syncThoughtTokensAllSurfaces(tokNow, 'STREAMING', detailText, false);
      if (idx % 3 === 0) {
        const thoughtFrame = {
          modelVersion: this.liveModelVersion,
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: chunk,
                    thought: true,
                    ...(idx === 0 ? { thoughtSignature: DEMO_THOUGHT_SIGNATURE } : {})
                  }
                ]
              }
            }
          ],
          usageMetadata: {
            promptTokenCount: this.livePromptTokens,
            thoughtsTokenCount: this.liveThoughtsTokens,
            totalTokenCount: this.livePromptTokens + this.liveThoughtsTokens
          }
        };
        pushDemoTrace(
          'RX',
          'THOUGHT',
          `candidates[0].content.parts[0].thought Δ${chunk.length}ch`,
          `data: ${JSON.stringify(thoughtFrame)}`,
          thoughtFrame
        );
      }
    });
    if (!cogOk || !isCurrentDemo()) return;

    this.readout.setDemoThoughtStreaming(false);
    this.currentTokPerSec = 67.8;
    this.syncThoughtTokensAllSurfaces(386, 'LOCKED', '386 TOK · TRACED', true);
    if (!(await this.waitDemoPaneDrain(runId, turnGen, 'COGNITION', 3200))) return;
    if (!(await this.sleepDemo(360, runId))) return;

    // ACT 3 — 02 // AGENT_OPS + Wiretap [TAP]
    this.switchDemoPod('AGENT_OPS', 'right-upper', 'COGNITION', 'tool');
    this.setMoodState('TACTICAL_ALERT', 'BUFFER_ISOLATION');
    this.triggerTacticalSonar(true);

    for (const tool of DEMO_TOOL_STEPS) {
      if (!isCurrentDemo()) return;

      const callId = `call_demo_${runId}_${tool.step}_${tool.idSuffix}`;
      this.visorFx.setNodeStatus('AGENT_OPS', {
        status: `STEP ${tool.step}/${DEMO_TOOL_STEPS.length}`,
        detail: `${tool.toolName}()`,
        toolActive: true
      });
      this.visorFx.spawnOrbitalPulse('CORE', 'AGENT_OPS', 'tool');
      this.core3D.launchSignalPulse('CORE', 'AGENT_OPS', 'tool');

      const txCallPayload = {
        functionCall: {
          id: callId,
          step: tool.step,
          name: tool.toolName,
          args: tool.args
        }
      };
      const txToolPkt = makePacket(
        'TX',
        'REQ',
        tool.txSummary,
        `TX_CALL > ${tool.toolName} ${JSON.stringify(tool.args)}`,
        txCallPayload,
        12
      );
      pushPacket(txToolPkt);

      this.readout.beginIncrementalAgentStep({
        id: callId,
        step: tool.step,
        toolName: tool.toolName,
        args: tool.args,
        status: 'RUNNING',
        durationMs: 0,
        bytes: txToolPkt.bytes
      });

      const txJsonStr = `TX_CALL > ${JSON.stringify(txCallPayload, null, 2)}\n`;
      const txToolSteps = buildDemoChunks(txJsonStr, { targetTotalMs: 560 });
      const txStepOk = await this.streamDemoChunks(runId, txToolSteps, (chunk, idx) => {
        this.readout.appendIncrementalAgentStepText(callId, chunk);
        const tps = Number((58.0 + ((idx + tool.step * 3) % 15) * 1.1).toFixed(1));
        this.syncDemoMetrics(tps);
        if (idx % 3 === 0) {
          const toolFrame = {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionCall: {
                        id: callId,
                        name: tool.toolName,
                        args: tool.args
                      }
                    }
                  ]
                }
              }
            ],
            usageMetadata: {
              promptTokenCount: this.livePromptTokens,
              thoughtsTokenCount: this.liveThoughtsTokens,
              candidatesTokenCount: Math.max(1, Math.round(idx * 4)),
              totalTokenCount: this.livePromptTokens + this.liveThoughtsTokens + Math.max(1, Math.round(idx * 4))
            }
          };
          pushDemoTrace(
            'TX',
            'META',
            `${tool.toolName}() functionCall args`,
            `data: ${JSON.stringify(toolFrame)}`,
            toolFrame
          );
        }
      });
      if (!txStepOk || !isCurrentDemo()) return;

      this.readout.markIncrementalAgentStepExecPause(callId, 'EXEC...');
      if (tool.pulseTarget) {
        this.visorFx.spawnOrbitalPulse('AGENT_OPS', tool.pulseTarget, 'accent');
        this.core3D.launchSignalPulse('AGENT_OPS', tool.pulseTarget, 'accent');
      }
      for (let elapsedMs = 0; elapsedMs < tool.execPauseMs; elapsedMs += 220) {
        const waitMs = Math.min(220, tool.execPauseMs - elapsedMs);
        if (!(await this.sleepDemo(waitMs, runId))) return;
        const progressMs = Math.min(tool.execPauseMs, elapsedMs + waitMs);
        const execFrame = {
          toolExecution: {
            id: callId,
            name: tool.toolName,
            status: 'RUNNING',
            elapsedMs: progressMs,
            args: tool.args
          },
          usageMetadata: {
            promptTokenCount: this.livePromptTokens,
            thoughtsTokenCount: this.liveThoughtsTokens,
            candidatesTokenCount: Math.max(1, Math.round(progressMs / 7)),
            totalTokenCount:
              this.livePromptTokens + this.liveThoughtsTokens + Math.max(1, Math.round(progressMs / 7))
          }
        };
        pushDemoTrace(
          'SYS',
          'META',
          `TOOL_EXEC // ${tool.toolName} · ${progressMs}ms`,
          `data: ${JSON.stringify(execFrame)}`,
          execFrame
        );
      }

      const rxRespPayload = {
        functionResponse: {
          id: callId,
          name: tool.toolName,
          status: 'DONE',
          dtMs: tool.execPauseMs,
          response: tool.result
        }
      };
      this.liveLastDeltaMs = tool.execPauseMs;
      const rxToolPkt = makePacket(
        'RX',
        'META',
        tool.rxSummary,
        `RX_RESP < ${tool.toolName} (${tool.execPauseMs}ms) ${JSON.stringify(tool.result)}`,
        rxRespPayload,
        tool.execPauseMs
      );
      pushPacket(rxToolPkt);

      const rxJsonStr = `RX_RESP < ${JSON.stringify(rxRespPayload, null, 2)}`;
      const rxToolSteps = buildDemoChunks(rxJsonStr, { targetTotalMs: 620 });
      const rxStepOk = await this.streamDemoChunks(runId, rxToolSteps, (chunk, idx) => {
        this.readout.appendIncrementalAgentStepText(callId, chunk);
        const tps = Number((63.5 + Math.sin((idx + tool.step) * 0.65) * 9.5).toFixed(1));
        this.syncDemoMetrics(tps);
        if (idx % 3 === 0) {
          const responseFrame = {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      functionResponse: {
                        id: callId,
                        name: tool.toolName,
                        response: tool.result
                      }
                    }
                  ]
                }
              }
            ],
            usageMetadata: {
              promptTokenCount: this.livePromptTokens,
              thoughtsTokenCount: this.liveThoughtsTokens,
              candidatesTokenCount: Math.max(1, Math.round((idx + 1) * 4)),
              totalTokenCount: this.livePromptTokens + this.liveThoughtsTokens + Math.max(1, Math.round((idx + 1) * 4))
            }
          };
          pushDemoTrace(
            'RX',
            'META',
            `${tool.toolName}() functionResponse`,
            `data: ${JSON.stringify(responseFrame)}`,
            responseFrame
          );
        }
      });
      if (!rxStepOk || !isCurrentDemo()) return;

      this.readout.completeIncrementalAgentStep(callId, tool.result, tool.execPauseMs, false);
      if (!(await this.sleepDemo(140, runId))) return;
    }

    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: '4 OPS',
      detail: 'STAGED_READY · 0 DROPS',
      toolActive: false
    });
    if (!(await this.waitDemoPaneDrain(runId, turnGen, 'AGENT_OPS', 3600))) return;
    if (!(await this.sleepDemo(300, runId))) return;

    // ACT 4 — 03 // ARTIFACT_BAY ([1] patch.ts + paced [2] manifest.json)
    this.setMoodState('RESOLUTE', 'CONTAINMENT_PATCH');
    this.readout.setArtifactRawMode(true);
    this.switchDemoPod('ARTIFACT_BAY', 'left-lower', 'AGENT_OPS', 'compile');

    this.readout.beginIncrementalArtifact({
      id: `art_demo_patch_${runId}`,
      title: 'relay-containment-patch.ts',
      kind: 'CODE',
      language: 'typescript'
    });
    this.visorFx.setNodeStatus('ARTIFACT_BAY', {
      status: 'CODING 1',
      detail: 'relay-containment-patch.ts',
      artifactReady: true
    });

    const artSteps = buildDemoChunks(DEMO_ARTIFACT_PATCH_TS, { targetTotalMs: 4200 });
    const artOk = await this.streamDemoChunks(runId, artSteps, (chunk, idx, total) => {
      this.readout.appendArtifactChunk(chunk);
      const frac = (idx + 1) / Math.max(1, total);
      this.liveOutputTokens = Math.min(286, Math.max(8, Math.round(frac * 286)));
      const tps = Number(
        (74.2 + Math.sin(idx * 0.42) * 9.8 + Math.cos(idx * 0.17) * 2.1).toFixed(1)
      );
      this.syncDemoMetrics(tps);
      if (idx % 3 === 0) {
        const artifactFrame = {
          modelVersion: this.liveModelVersion,
          candidates: [
            {
              content: {
                parts: [{ text: chunk }]
              }
            }
          ],
          usageMetadata: {
            promptTokenCount: this.livePromptTokens,
            thoughtsTokenCount: this.liveThoughtsTokens,
            candidatesTokenCount: this.liveOutputTokens,
            totalTokenCount: this.livePromptTokens + this.liveThoughtsTokens + this.liveOutputTokens
          }
        };
        pushDemoTrace(
          'RX',
          'SYNTH',
          `ARTIFACT_BAY content delta ${chunk.length}ch`,
          `data: ${JSON.stringify(artifactFrame)}`,
          artifactFrame
        );
      }
    });
    if (!artOk || !isCurrentDemo()) return;

    this.readout.finishIncrementalArtifact();
    if (!(await this.waitDemoPaneDrain(runId, turnGen, 'ARTIFACT_BAY', 3600))) return;

    this.readout.stageArtifact(
      {
        id: `art_demo_manifest_${runId}`,
        title: 'relay-patch-manifest.json',
        kind: 'CONFIG',
        language: 'json',
        content: DEMO_ARTIFACT_MANIFEST_JSON,
        renderedHtml: renderArtifactSafe('CONFIG', 'json', DEMO_ARTIFACT_MANIFEST_JSON),
        lines: DEMO_ARTIFACT_MANIFEST_JSON.split('\n').length,
        bytes: new TextEncoder().encode(DEMO_ARTIFACT_MANIFEST_JSON).length,
        createdAt: Date.now()
      },
      { select: true }
    );
    if (!(await this.waitDemoPaneDrain(runId, turnGen, 'ARTIFACT_BAY', 4200))) return;
    if (!(await this.sleepDemo(1080, runId))) return;

    // ACT 5A — 04 // MEMORY_VAULT (isolated sandbox recap + reading pause)
    this.switchDemoPod('MEMORY', 'right-lower', 'ARTIFACT_BAY', 'accent');
    const memoryStageStartedAt = performance.now();

    this.visorFx.setNodeStatus('MEMORY', {
      status: 'SANDBOX',
      detail: 'TRANSIENT RECAP LOGGED'
    });
    this.readout.setDemoMemoryDossierRecap(
      'SANDBOX // COMMIT',
      `HTTP 200 • TTFB 118ms • ${this.currentTokPerSec.toFixed(1)}t/s • 1216T`,
      DEMO_DIRECTIVE,
      DEMO_MEMORY_RECAP_SUMMARY
    );

    const memRecapLines = [
      'SANDBOX_VAULT // transient://relay-sector-04/audit (ISOLATED)',
      'AUDIT_TRACE   // PHASE +14.8ms ISOLATED · SLOTS 0x4F2A & 0x4F2B QUARANTINED',
      'QUORUM_LOCK   // uplink-b1, uplink-b2, uplink-b3 READY (0 UPLINK DROPS)',
      'STAGED_OUT    // relay-containment-patch.ts (39L) + relay-patch-manifest.json'
    ].join('\n');

    this.readout.beginMemoryLiveStream('// COMMITTING SANDBOX RECAP...\n');
    const memSteps = buildDemoChunks(memRecapLines, { targetTotalMs: 1180 });
    const memOk = await this.streamDemoChunks(runId, memSteps, (chunk, idx) => {
      this.readout.appendMemoryLiveChunk(chunk);
      const tps = Number((66.4 + Math.sin(idx * 0.5) * 4.2).toFixed(1));
      this.syncDemoMetrics(tps);
      if (idx % 3 === 0) {
        const memoryFrame = {
          metadata: {
            key: 'relay-sector-04/containment-audit',
            operation: 'SANDBOX_RECAP_COMMIT',
            chunk
          },
          usageMetadata: {
            promptTokenCount: this.livePromptTokens,
            thoughtsTokenCount: this.liveThoughtsTokens,
            candidatesTokenCount: this.liveOutputTokens,
            totalTokenCount: this.livePromptTokens + this.liveThoughtsTokens + this.liveOutputTokens
          }
        };
        pushDemoTrace(
          'RX',
          'META',
          'MEMORY_VAULT sandbox recap delta',
          `data: ${JSON.stringify(memoryFrame)}`,
          memoryFrame
        );
      }
    });
    if (!memOk || !isCurrentDemo()) return;

    this.readout.finishMemoryLiveStream();
    while (!this.readout.isDemoMemoryRecapRevealDone() || !this.readout.isPaneStreamDone('MEMORY')) {
      if (!(await this.sleepDemo(50, runId))) return;
    }
    const memoryDwellRemainingMs = Math.max(0, 3100 - (performance.now() - memoryStageStartedAt));
    if (memoryDwellRemainingMs > 0 && !(await this.sleepDemo(memoryDwellRemainingMs, runId))) return;

    // ACT 5B — 05 // TELEMETRY Final Usage Lock
    this.switchDemoPod('TELEMETRY', 'left-upper', 'MEMORY', 'accent');
    this.setMoodState('RESOLUTE', 'WIRE_LOCKED');
    this.readout.finalizeCognition(this.activeThoughtAccum, false);

    const finalTokPerSec = 68.4;
    this.liveHttpStatus = 200;
    this.liveTtfbMs = 118;
    this.liveLastDeltaMs = 11;
    this.livePromptTokens = 512;
    this.liveOutputTokens = 318;
    this.currentTokPerSec = finalTokPerSec;
    this.syncThoughtTokensAllSurfaces(386, 'LOCKED', '386 TOK · TRACED', true);
    this.syncDemoMetrics(finalTokPerSec);

    const finalUsagePayload = {
      status: 200,
      modelVersion: 'gemini-3.1-flash-lite',
      usageMetadata: {
        promptTokenCount: 512,
        thoughtsTokenCount: 386,
        candidatesTokenCount: 318,
        totalTokenCount: 1216
      },
      measuredThroughputTokSec: finalTokPerSec,
      drainGate: 'STATE_B_OVERDRIVE_2.35X',
      finishReason: 'STOP'
    };
    const finalPkt = makePacket(
      'RX',
      'META',
      'usageMetadata 1216T LOCKED',
      `data: ${JSON.stringify(finalUsagePayload)}`,
      finalUsagePayload,
      11
    );
    pushPacket(finalPkt);
    this.readout.markAmbientRailStreamComplete();

    this.readout.beginTelemetryJsonStream(
      `// RX#${String(finalPkt.id).padStart(2, '0')} FINAL SSE usageMetadata LOCK\n`
    );
    const finalSteps = buildDemoChunks(finalPkt.rawJson, { targetTotalMs: 1260 });
    const finalOk = await this.streamDemoChunks(runId, finalSteps, (chunk) => {
      this.readout.appendTelemetryJsonChunk(chunk);
      this.syncDemoMetrics(finalTokPerSec);
    });
    if (!finalOk || !isCurrentDemo()) return;

    this.readout.finishTelemetryJsonStream();
    if (!(await this.waitDemoPaneDrain(runId, turnGen, 'TELEMETRY', 3000))) return;
    const railDrainStart = performance.now();
    while (!this.readout.isAmbientRailDrained() && performance.now() - railDrainStart < 650) {
      if (!(await this.sleepDemo(40, runId))) return;
    }
    if (!(await this.sleepDemo(280, runId))) return;

    // ACT 6 — CORE_SPEAK (English TTS + Core Pulse Word Sync)
    this.activeAnswerAccum = DEMO_SPEECH;
    this.corePulse.feedStreamText(DEMO_SPEECH, true);
    this.gatedTtsBuffer = DEMO_SPEECH;
    this.gatedSpeechFlush = true;
    this.director.enqueueCoreSpeak(() => {
      if (!isCurrentDemo()) return;
      this.syncDemoMetrics(finalTokPerSec, 0);
      this.readout.pushAmbientProtocolJson(
        {
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: DEMO_SPEECH }]
              },
              finishReason: 'STOP'
            }
          ],
          usageMetadata: finalUsagePayload.usageMetadata
        },
        'RX',
        'SYNTH'
      );
      this.readout.markAmbientRailStreamComplete();
      audioEngine.prepareVocalTurn(DEMO_SPEECH, 'en-US');
      this.openSpeechAndCoreGate();
    });
  }
}

new AegisApp();
