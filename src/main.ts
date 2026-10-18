import './styles/themes.css';
import './styles/layout.css';
import './styles/hud-components.css';

import { NeuralCoreScene } from './gl/NeuralCoreScene';
import { audioEngine } from './services/audio-engine';
import { OpticalLinkController, serializeStagedMedia } from './services/optical-link';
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
  OrbitalArtifact,
  OrbitalNodeId,
  PERSONA_PRESETS,
  PodZone,
  resolveUnifiedPalette,
  SessionRecord,
  StagedMedia,
  SystemState,
  ThemeId,
  ThinkingLevel,
  TurnRecord,
  WorkerInMessage,
  WorkerOutMessage
} from './types/protocol';
import { CinematicDirector, PacingGear } from './ui/camera-director';
import { CorePulseWordController } from './ui/core-pulse-word';
import { kineticText } from './ui/kinetic-text';
import { LiveTurnHandle, ReadoutView } from './ui/readout-view';
import { flushSmartScrollFrame } from './ui/smart-scroll';
import { TactileHudController } from './ui/tactile-hud';
import { VisorFxController } from './ui/visor-fx';
import { KernelValues, RadialAction, WingsController } from './ui/wings-controller';
import { renderArtifactSafe } from './utils/safe-markdown';

declare global {
  interface Window {
    __AEGIS_DIAG__?: () => Record<string, unknown>;
  }
}

const API_KEY_STORAGE = 'aegis_mk85_api_key';
const THEME_STORAGE = 'aegis_mk85_theme';
const GFX_STORAGE = 'aegis_mk85_gfx';
const KERNEL_STORAGE = 'aegis_mk85_cfg_v3';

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
  { cmd: '/ping', usage: '/ping', desc: 'Emit 360° Radar Sonar Ping' },
  { cmd: '/boot', usage: '/boot', desc: 'Replay Cold-Boot Visor Ignition Sequence' },
  { cmd: '/gfx', usage: '/gfx [overdrive|eco]', desc: 'Switch WebGL2 particle & bloom tier' },
  { cmd: '/theme', usage: '/theme [obsidian|stark|blackops]', desc: 'Switch HUD & GLSL palette' },
  { cmd: '/temp', usage: '/temp <0.0-2.0>', desc: 'Set generation temperature' },
  { cmd: '/think', usage: '/think <minimal|low|medium|high|0-8192>', desc: 'Set thinking engine' },
  { cmd: '/persona', usage: '/persona <architect|researcher|coder|raw>', desc: 'Switch system persona' },
  { cmd: '/key', usage: '/key', desc: 'Open Security API Key Vault' },
  { cmd: '/export', usage: '/export [md|json]', desc: 'Download active session dossier' },
  {
    cmd: '/demo',
    usage: '/demo',
    desc: 'Run autonomous 3D Camera Director & Core kinetic pulse word demo'
  }
];

const THEME_ORDER: ThemeId[] = ['OBSIDIAN_ARC', 'STARK_TITANIUM', 'PHOSPHOR_BLACKOPS'];
const THINK_ORDER: ThinkingLevel[] = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'];

class AegisApp {
  private state: SystemState = 'BOOT_CHECK';
  private theme: ThemeId = 'OBSIDIAN_ARC';
  private gfxMode: GfxMode = 'OVERDRIVE';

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
  private speechGateOpen = false;
  private gatedTtsBuffer = '';
  private gatedSpeechFlush = false;
  private presentationActive = false;
  private demoActive = false;
  private demoTimers: number[] = [];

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
  private visorHudEl = document.getElementById('visor-hud')!;

  private commandInput = document.getElementById('command-input') as HTMLTextAreaElement;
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

  private vaultModal = document.getElementById('vault-modal')!;
  private vaultInput = document.getElementById('vault-key-input') as HTMLInputElement;
  private vaultStatusText = document.getElementById('vault-status-text')!;

  private fftBins = new Uint8Array(64);
  private lastRafTime = performance.now();
  private pausedByVisibility = false;
  private viewportW = Math.max(1, window.innerWidth);
  private viewportH = Math.max(1, window.innerHeight);
  private slashIndex = 0;
  private suppressLineBreak = false;

  // Direct 3D Core Drag-to-Orbit & Hold-to-Overcharge state
  private coreGestureActive = false;
  private coreGestureDragging = false;
  private coreGestureStartX = 0;
  private coreGestureStartY = 0;
  private coreLastX = 0;
  private coreLastY = 0;
  private coreHoldTimer: number | null = null;
  private coreOverchargeArmed = false;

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
      onTargetChange: (target, zone, microText, profile) => {
        this.core3D.setDirectorTarget(target, zone);
        const ndc = this.core3D.getNodeWorldNdc(target);
        const panX =
          target === 'IDLE'
            ? 0
            : this.visorFx.getNodePanX(target === 'CORE_SPEAK' ? 'CORE' : target);

        if (target !== 'IDLE' && target !== 'CORE_SPEAK') {
          const activeZone: PodZone = zone ?? 'right-upper';
          this.core3D.triggerEnergyShockwaveRing(1.0, false);
          this.core3D.triggerCameraSnapFx(ndc.x, ndc.y, 0.72, 11.0, 185);
          audioEngine.playCameraSnap(panX, 1.05, false);

          this.visorFx.setAutoBloomNode(target);
          this.readout.openPod(target, { source: 'director', zone: activeZone });
          if (microText !== undefined) {
            this.readout.feedDirectorModuleStream(target, microText, profile ?? 'telemetry');
          }
          this.directorTargetLabel.textContent = `${target} · ${activeZone.toUpperCase()}`;
        } else if (target === 'CORE_SPEAK') {
          this.visorFx.setAutoBloomNode(null);
          this.readout.closePod({ source: 'director' });
          this.core3D.triggerCameraSnapFx(0, 0, 0.88, 11.0, 210);
          audioEngine.playCameraSnap(0, 1.15, true);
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
        const openId = this.readout?.getOpenNodeId();
        this.core3D.releaseDirectorControl(Boolean(openId));
        this.syncDirectorStatusBar('IDLE', 1.0);
        this.syncPodTelemetryUI();
      },
      onManualSatelliteFocus: (nodeId, dockSide, zone) => {
        if (nodeId) {
          this.visorFx.setAutoBloomNode(null);
          this.core3D.setManualPodFocus(nodeId, dockSide, zone);
          const ndc = this.core3D.getNodeWorldNdc(nodeId);
          this.core3D.triggerEnergyShockwaveRing(0.85, false);
          this.core3D.triggerCameraSnapFx(ndc.x, ndc.y, 0.62, 10.5, 175);
          audioEngine.playCameraSnap(this.visorFx.getNodePanX(nodeId), 0.95, false);
        } else {
          this.core3D.resetCameraToDefault();
          audioEngine.playCameraSnap(0, 0.8, true);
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
        this.visorFx.setActivePodNode(openNodeId);
        if (source === 'manual') {
          if (openNodeId) {
            this.director.focusManualSatellite(openNodeId, dockSide, zone);
          } else {
            this.director.releaseManualSatelliteFocus();
          }
        }
        if (openNodeId) {
          const sidestepX = this.core3D.computeOppositeEdgeOffsetX(dockSide, 0.24);
          const sidestepY = zone.endsWith('upper') ? 0.04 : 0.16;
          this.core3D.setTargetCoreOffset(sidestepX, sidestepY);
        } else {
          this.core3D.setTargetCoreOffset(0, 0.14);
        }
        this.core3D.setProjectionActive(Boolean(openNodeId));
      },
      onTurnProjected: (turn) => {
        this.syncTelemetryFromTurn(turn);
      },
      onCognitionStageBeat: (stageLabel, stageCount) => {
        this.visorFx.setNodeStatus('COGNITION', {
          status: `BEAT #${stageCount}`,
          detail: stageLabel,
          cognitionActive: true
        });
        this.visorFx.spawnOrbitalPulse('COGNITION', 'CORE', 'cognition');
        this.core3D.launchSignalPulse('COGNITION', 'CORE', 'cognition');
        this.core3D.triggerEnergyShockwaveRing(0.82, false);
        audioEngine.playDataStreamTick(
          this.visorFx.getNodePanX('COGNITION'),
          this.director.getGearState() === 'STATE_B',
          'stage'
        );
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
        this.clearDemoTimers();
        this.demoActive = false;
        this.presentationActive = false;
        this.corePulse.clear();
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
          this.director.engageManualOverride();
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
      corePulseActive: this.corePulse.isActive()
    });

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

    this.restoreThemeAndGfx();
    this.readout.syncThinkDepthHighlight(initialKernel.thinkingLevel);
    this.syncPodTelemetryUI();
    this.bindGlobalUi();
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
  }

  private restoreThemeAndGfx(): void {
    const savedTheme = localStorage.getItem(THEME_STORAGE) as ThemeId | null;
    if (
      savedTheme === 'OBSIDIAN_ARC' ||
      savedTheme === 'STARK_TITANIUM' ||
      savedTheme === 'PHOSPHOR_BLACKOPS'
    ) {
      this.theme = savedTheme;
    }
    document.documentElement.setAttribute('data-theme', this.theme);
    this.core3D.setTheme(this.theme);
    this.applyUnifiedSystemPalette();
    this.syncThemeButtons();
    this.wings.syncRadialLabels(this.theme);

    const savedGfx = localStorage.getItem(GFX_STORAGE) as GfxMode | null;
    if (savedGfx === 'ECO' || savedGfx === 'OVERDRIVE') {
      this.gfxMode = savedGfx;
    }
    this.applyGfxMode(this.gfxMode);
  }

  private setState(next: SystemState): void {
    this.state = next;
    this.statePill.setAttribute('data-state', next);
    kineticText.morphLabel(this.stateLabel, next);
    document.body.dataset.visorState = next;
    this.core3D.setState(next);

    const isStreaming =
      next === 'UPLINK_WAIT' || next === 'COGNITION_STREAM' || next === 'SYNTHESIS_STREAM';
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

    const hasKey = Boolean(this.getStoredApiKey());
    this.syncVaultStatus();
    if (hasKey) {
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

      // 1. READ PHASE (before any DOM writes to eliminate forced synchronous layout)
      this.visorFx.beginFrameRead();

      // 2. COMPUTE + GL PHASE
      kineticText.tick(dt);
      this.director.tick(dt);

      // Dual-Lock Prosodic Stress, Breath Pause & Center Core Kinetic Pulse -> 3D Core
      const vocal = audioEngine.updateVocalEnvelope(dt);
      const pulseSnap = this.corePulse.tick(dt, audioEngine.getSpokenCursorInfo(), vocal.pulse);

      if (pulseSnap.finishedAll) {
        this.presentationActive = false;
        if (this.demoActive) {
          this.demoActive = false;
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
        this.demoActive = false;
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
        panX: humPanX
      });

      const audioLevel = audioEngine.sampleSpectrum(this.fftBins, ts / 1000);
      this.core3D.feedFftBins(this.fftBins, audioLevel);
      this.core3D.updateAndRender(dt);

      const ocLevel = this.core3D.getOverchargeLevel();
      if (this.coreOverchargeArmed || ocLevel > 0.02) {
        audioEngine.setOverchargeLevel(ocLevel);
      }

      const projection = this.core3D.projectCallouts(this.viewportW, this.viewportH);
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

      // 3. WRITE PHASE (batched transforms, SVG, canvases & max 1 scrollTop flush per frame)
      const magneticBrake = this.visorFx.updateFrame(dt, projection, {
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
      });
      this.core3D.setOrbitalBrake(magneticBrake);

      const lockedBrakeNode = this.visorFx.getLockedBrakeNodeId() ?? 'NONE';
      const kineticActive = String(kineticText.getActiveCount());
      const directorTarget = this.director.getCurrentTarget();
      const directorOverride = this.director.isManualOverride() ? '1' : '0';
      const autoBloomNode = this.visorFx.getAutoBloomNodeId() ?? 'NONE';
      const activeDepthId =
        this.visorFx.getAutoBloomNodeId() ??
        this.readout.getOpenNodeId() ??
        'COGNITION';
      const focusedNodeScale = this.visorFx.getNodeDepthScale(activeDepthId).toFixed(3);
      const coreDepthScaleStr = projection.coreDepthScale.toFixed(3);
      const diag = this.core3D.getDiagnostics();
      const rackFocusStr = diag.rackFocus.toFixed(2);
      const camPosStr = diag.camPos.map((v) => v.toFixed(2)).join(',');
      const camLookStr = diag.camLook.map((v) => v.toFixed(2)).join(',');
      const beatStr = `${pulseSnap.beatIndex}/${pulseSnap.totalBeats}`;
      const diagKey = `${diag.exposure.toFixed(2)}|${diag.bloomThreshold.toFixed(2)}|${diag.orbitalBrake.toFixed(2)}|${diag.coreOffsetX.toFixed(2)}|${rackFocusStr}|${this.readout.getOpenNodeId() ?? 'NONE'}|${lockedBrakeNode}|${kineticActive}|${directorTarget}|${directorOverride}|${autoBloomNode}|${camPosStr}|${camLookStr}|${pulseSnap.phase}|${beatStr}|${pulseSnap.wordText}|${coreDepthScaleStr}|${focusedNodeScale}`;
      if (diagKey !== this.lastDiagAttrKey) {
        this.lastDiagAttrKey = diagKey;
        this.visorHudEl.dataset.glExposure = diag.exposure.toFixed(2);
        this.visorHudEl.dataset.glBloomThresh = diag.bloomThreshold.toFixed(2);
        this.visorHudEl.dataset.orbitalBrake = diag.orbitalBrake.toFixed(2);
        this.visorHudEl.dataset.coreOffsetX = diag.coreOffsetX.toFixed(2);
        this.visorHudEl.dataset.glRackFocus = rackFocusStr;
        this.visorHudEl.dataset.openPod = this.readout.getOpenNodeId() ?? 'NONE';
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

  private bindGlobalUi(): void {
    document.addEventListener('visibilitychange', () => {
      this.pausedByVisibility = document.hidden;
      if (!document.hidden) {
        this.lastRafTime = performance.now();
      }
    });

    window.addEventListener('resize', () => {
      this.viewportW = Math.max(1, window.innerWidth);
      this.viewportH = Math.max(1, window.innerHeight);
      this.core3D.resize(this.viewportW, this.viewportH);
      const openNode = this.readout.getOpenNodeId();
      if (openNode) {
        const zone = this.readout.getOpenZone();
        const dockSide: 'left' | 'right' = zone.startsWith('left') ? 'left' : 'right';
        this.core3D.setTargetCoreOffset(
          this.core3D.computeOppositeEdgeOffsetX(dockSide, 0.24),
          zone.endsWith('upper') ? 0.04 : 0.16
        );
      }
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
        this.core3D.setPointerScreen(e.clientX, e.clientY);

        if (this.coreGestureActive) {
          const dx = e.clientX - this.coreLastX;
          const dy = e.clientY - this.coreLastY;
          this.coreLastX = e.clientX;
          this.coreLastY = e.clientY;

          const totalMoved = Math.hypot(
            e.clientX - this.coreGestureStartX,
            e.clientY - this.coreGestureStartY
          );
          if (!this.coreGestureDragging && totalMoved >= 8) {
            this.coreGestureDragging = true;
            this.director.engageManualOverride();
            this.cancelHoldTimer();
            this.coreOverchargeArmed = false;
            this.core3D.setOverchargeTarget(0);
            audioEngine.setOverchargeLevel(0);
            this.core3D.beginOrbitDrag();
            document.body.classList.add('is-orbiting');
          }
          if (this.coreGestureDragging) {
            this.core3D.addOrbitDelta(dx, dy);
          }
        }
      },
      { passive: true }
    );

    window.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (this.isCoreBackgroundTarget(target)) {
        this.coreGestureActive = true;
        this.coreGestureDragging = false;
        this.coreGestureStartX = e.clientX;
        this.coreGestureStartY = e.clientY;
        this.coreLastX = e.clientX;
        this.coreLastY = e.clientY;

        this.cancelHoldTimer();
        this.coreHoldTimer = window.setTimeout(() => {
          if (this.coreGestureActive && !this.coreGestureDragging) {
            this.director.engageManualOverride();
            this.coreOverchargeArmed = true;
            this.core3D.setOverchargeTarget(1);
          }
        }, 250);
      } else if (target?.closest('[data-tactile]')) {
        this.core3D.triggerShockwave(e.clientX, e.clientY);
        this.tactileHud.triggerShockwave(e.clientX, e.clientY);
      }
    });

    const releaseCoreGesture = (clientX: number, clientY: number) => {
      if (!this.coreGestureActive) return;
      this.cancelHoldTimer();
      this.coreGestureActive = false;

      if (this.coreGestureDragging) {
        this.coreGestureDragging = false;
        this.core3D.endOrbitDrag();
        document.body.classList.remove('is-orbiting');
      } else if (this.coreOverchargeArmed) {
        const level = Math.max(0.35, this.core3D.getOverchargeLevel());
        this.coreOverchargeArmed = false;
        this.core3D.triggerOverchargeBurst(clientX, clientY);
        this.tactileHud.triggerShockwave(clientX, clientY);
        audioEngine.playOverchargeRelease(level);
      } else {
        if (this.readout.getOpenNodeId()) {
          this.readout.closePod();
        }
        this.core3D.triggerShockwave(clientX, clientY);
        this.tactileHud.triggerShockwave(clientX, clientY);
      }
    };

    window.addEventListener('pointerup', (e) => releaseCoreGesture(e.clientX, e.clientY));
    window.addEventListener('pointercancel', (e) => releaseCoreGesture(e.clientX, e.clientY));

    window.addEventListener(
      'wheel',
      (e) => {
        const targetEl =
          e.target instanceof Element
            ? e.target
            : ((e.target as Node | null)?.parentElement ?? null);
        if (
          targetEl?.closest(
            '#orbital-inspector-pod, .hud-drawer, #command-crosshair, #command-bar, .timeline-nodes, #timeline-rail, .proj-scroll, .cognition-stream, .artifact-viewer, .agent-steps-list, .pod-memory-turns, .pod-memory-live-log, .pod-system-card, .pod-wiretap-preview, .pod-inline-json, #command-input, .hud-drawer__body, .wiretap-list, .wiretap-inspector, .stack-list, .hud-modal, #slash-popover'
          )
        ) {
          return;
        }
        this.director.engageManualOverride();
        this.core3D.adjustZoom(e.deltaY);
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
      this.visorFx.triggerSonarPing();
    });

    document.getElementById('btn-new-session-quick')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      void this.spawnNewSession();
    });

    document.getElementById('gfx-toggle')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.applyGfxMode(this.gfxMode === 'OVERDRIVE' ? 'ECO' : 'OVERDRIVE');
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
      this.director.skipToCoreSpeak();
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
          this.visorFx.triggerSonarPing();
          return;
        }
      }

      if (e.key !== 'Escape') return;
      if (this.visorFx.isColdBootRunning()) {
        this.visorFx.skipColdBoot();
      } else if (this.activeRequestId) {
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

    // Vault Modal
    document.getElementById('btn-key-vault')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.openVaultModal();
    });
    document.getElementById('btn-vault-close')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.closeVaultModal();
    });
    document.getElementById('btn-vault-reveal')?.addEventListener('click', (e) => {
      audioEngine.playClickPulse();
      const btn = e.currentTarget as HTMLButtonElement;
      const reveal = this.vaultInput.type === 'password';
      this.vaultInput.type = reveal ? 'text' : 'password';
      btn.textContent = reveal ? 'HIDE' : 'SHOW';
    });
    document.getElementById('btn-vault-save')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      const val = this.vaultInput.value.trim();
      if (!val) {
        audioEngine.playFault();
        this.vaultStatusText.textContent = 'ERR // KEY CANNOT BE EMPTY';
        return;
      }
      localStorage.setItem(API_KEY_STORAGE, val);
      this.syncVaultStatus();
      this.setState('STANDBY');
      this.closeVaultModal();
    });
    document.getElementById('btn-vault-purge')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      localStorage.removeItem(API_KEY_STORAGE);
      this.vaultInput.value = '';
      this.syncVaultStatus();
      this.setState('VAULT_LOCKED');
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
            this.showVoiceToast(status, true);
          } else if (active) {
            this.hideVoiceToast();
          }
        },
        onComplete: (finalText, hadError) => {
          if (finalText) {
            const combined = [this.voiceBasePrefix, finalText].filter(Boolean).join(' ');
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

    this.commandInput.addEventListener('input', (e) => {
      this.hideVoiceToast();
      this.cmdStatusLeft.classList.remove('is-error');
      micBtn.classList.remove('is-voice-error');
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
      if (this.activeRequestId || this.demoActive || this.presentationActive) {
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
    this.gfxMode = mode;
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
    this.directorStatusBar.hidden = !visible;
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
      this.visorFx.setNodeStatus('MEMORY', {
        status: `${res.totalTurns}T`,
        detail: `${res.matches.length} INDEXED`
      });
    } else if (toolAction === 'trigger_sonar_ping') {
      this.visorFx.triggerSonarPing();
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
    const apply = () => {
      this.theme = themeId;
      localStorage.setItem(THEME_STORAGE, themeId);
      document.documentElement.setAttribute('data-theme', themeId);
      this.core3D.setTheme(themeId);
      this.applyUnifiedSystemPalette();
      this.syncThemeButtons();
      this.wings.syncRadialLabels(themeId);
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

  private syncVaultStatus(): void {
    const key = this.getStoredApiKey();
    const btn = document.getElementById('btn-key-vault')!;
    if (key) {
      const masked = `${key.slice(0, 4)}••••${key.slice(-4)}`;
      this.vaultStatusText.textContent = `STATUS: ARMED // KEY ${masked}`;
      btn.textContent = '[VAULT: OK]';
      btn.classList.remove('hud-chip--danger');
    } else {
      this.vaultStatusText.textContent = 'STATUS: LOCKED // NO KEY CONFIGURED';
      btn.textContent = '[VAULT: LOCKED]';
      btn.classList.add('hud-chip--danger');
    }
  }

  private openVaultModal(): void {
    this.vaultInput.value = this.getStoredApiKey();
    this.syncVaultStatus();
    this.vaultModal.classList.add('is-open');
    window.setTimeout(() => this.vaultInput.focus(), 40);
  }

  private closeVaultModal(): void {
    this.vaultModal.classList.remove('is-open');
    if (this.state === 'VAULT_LOCKED' && this.getStoredApiKey()) {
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
    this.liveThoughtsTokens = turn.metrics.thoughtsTokens;
    this.liveOutputTokens = turn.metrics.outputTokens;
    this.liveTtfbMs = turn.metrics.ttfbMs;
    this.liveLastDeltaMs = turn.metrics.lastDeltaMs ?? 0;
    this.currentTokPerSec = turn.metrics.tokPerSec;
    this.setLiveSignature(turn.thoughtSignature);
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
    this.visorFx.setNodeStatus('COGNITION', {
      status: 'IDLE',
      detail: 'AWAITING STREAM',
      cognitionActive: false
    });
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: 'ARMED',
      detail: '5 TOOLS READY',
      toolActive: false
    });
    this.visorFx.setNodeStatus('TELEMETRY', {
      status: 'IDLE',
      detail: 'PIPE // STANDBY'
    });
  }

  private setMoodState(mood: CoreMood, focus: string): void {
    this.activeMood = mood;
    this.activeFocusTopic = focus || 'DIRECTIVE';
    kineticText.morphLabel(this.moodPill, mood);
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
    this.visorFx.setNodeStatus('MEMORY', {
      status: `${this.activeTurns.length}T`,
      detail: `${this.activeTurns.length} TURNS · ${this.sessions.length} SES`
    });
    this.syncTelemetryFromTurn(
      projectLatest && this.activeTurns.length > 0
        ? this.activeTurns[this.activeTurns.length - 1]
        : undefined
    );
  }

  private async spawnNewSession(title?: string): Promise<void> {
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

  private async handleTransmit(): Promise<void> {
    if (this.activeRequestId) return;
    if (audioEngine.isVoiceActive()) {
      audioEngine.stopVoiceInput({ reason: 'manual' });
    }
    this.hideVoiceToast();
    this.cmdStatusLeft.classList.remove('is-error');
    document.getElementById('btn-voice-in')?.classList.remove('is-voice-error');

    const rawText = this.commandInput.value.trim();

    if (rawText.startsWith('/')) {
      this.commandInput.value = '';
      this.resizeCommandInput();
      this.updateTxStatus();
      await this.executeSlashCommand(rawText);
      return;
    }

    if (!rawText && this.stagedMedia.length === 0) return;

    const apiKey = this.getStoredApiKey();
    if (!apiKey) {
      audioEngine.playFault();
      this.setState('VAULT_LOCKED');
      this.openVaultModal();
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

    const serializedMedia = await serializeStagedMedia(stagedSnapshot);
    const contents = await buildGeminiContents(this.activeTurns, rawText, serializedMedia);

    this.commandInput.value = '';
    this.resizeCommandInput();
    this.clearStagedMedia(false);

    const requestId = `req_${Date.now()}`;
    this.clearDemoTimers();
    kineticText.abortAllStreams();
    this.demoActive = false;
    this.presentationActive = true;
    this.speechGateOpen = false;
    this.gatedTtsBuffer = '';
    this.gatedSpeechFlush = false;
    this.resetTurnAndSatelliteFaults();
    this.corePulse.resetForNewTurn();
    this.director.resetForNewTurn();
    this.activeRequestId = requestId;
    this.activeThoughtAccum = '';
    this.activeAnswerAccum = '';
    this.phaseLockPlayed = false;
    this.openedCognitionForTurn = false;
    this.currentTokPerSec = 0;
    this.setMoodState('ANALYTICAL', 'PERCEIVING');
    this.visorFx.setNodeStatus('COGNITION', {
      status: 'UPLINK',
      detail: 'ACQUIRING STREAM',
      cognitionActive: true
    });
    this.visorFx.setNodeStatus('AGENT_OPS', {
      status: 'ARMED',
      detail: 'EVALUATING INTENT',
      toolActive: false
    });
    this.visorFx.setNodeStatus('ARTIFACT_BAY', {
      status: 'EMPTY',
      detail: '0 STAGED',
      artifactReady: false
    });
    this.visorFx.setArtifactQuickVisible(false);

    // Pure Event-Driven Turn Start: only focus MEMORY if active session actually has vault history
    if (this.activeTurns.length > 0) {
      const latestTurn = this.activeTurns[this.activeTurns.length - 1];
      this.visorFx.setNodeStatus('MEMORY', {
        status: 'CONTEXT',
        detail: `${this.activeTurns.length} TURNS INJECTED`
      });
      this.director.enqueueSatellite(
        'MEMORY',
        [
          `CTX_INJECT // idb://aegis_mk85_vault/turns (${this.activeTurns.length} turns)`,
          `LATEST SEQ_${String(latestTurn.seq).padStart(2, '0')} > ${(latestTurn.userText || '[OPTICAL]').slice(0, 120)}`
        ].join('\n'),
        () => {
          this.visorFx.spawnOrbitalPulse('MEMORY', 'CORE', 'accent');
        },
        0.42,
        'telemetry'
      );
    }

    // Fix UPLINK false-positive ERR: status=-1 represents active PENDING handshake
    this.liveHttpStatus = -1;
    this.livePromptTokens = 0;
    this.liveThoughtsTokens = 0;
    this.liveOutputTokens = 0;
    this.liveTtfbMs = 0;
    this.liveLastDeltaMs = 0;
    this.setLiveSignature(undefined);

    const nextSeq = (this.activeTurns[this.activeTurns.length - 1]?.seq ?? 0) + 1;
    this.activeLiveTurn = this.readout.beginLiveTurn(nextSeq, rawText);

    this.wings.resetTickerForStream();
    this.wings.updateTelemetry({ status: -1, ttfbMs: 0, tokPerSec: 0 });
    this.setState('UPLINK_WAIT');

    const kernel = this.wings.getKernelValues();
    const persona = PERSONA_PRESETS.find((p) => p.id === kernel.personaId);

    const msg: WorkerInMessage = {
      type: 'START_STREAM',
      payload: {
        requestId,
        apiKey,
        contents,
        systemInstruction: persona?.systemPrompt ?? '',
        temperature: kernel.temperature,
        thinkingMode: kernel.thinkingMode,
        thinkingLevel: kernel.thinkingLevel,
        thinkingBudget: kernel.thinkingBudget
      }
    };
    this.worker.postMessage(msg);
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
    if (!this.activeRequestId && !this.demoActive && !this.activeAnswerAccum.trim()) {
      this.presentationActive = false;
      this.setState('STANDBY');
      this.director.returnToIdle();
    }
  }

  private abortActiveStream(): void {
    this.clearDemoTimers();
    this.demoActive = false;
    this.presentationActive = false;
    if (!this.activeRequestId) {
      audioEngine.cancelSpeech();
      this.corePulse.clear();
      this.director.returnToIdle();
      this.setState('STANDBY');
      return;
    }
    audioEngine.cancelSpeech();
    kineticText.abortAllStreams();
    this.speechGateOpen = false;
    this.gatedTtsBuffer = '';
    this.gatedSpeechFlush = false;
    this.corePulse.clear();
    this.director.returnToIdle();
    this.worker.postMessage({
      type: 'ABORT_STREAM',
      requestId: this.activeRequestId
    } satisfies WorkerInMessage);
  }

  private handleWorkerMessage(msg: WorkerOutMessage): void {
    if (msg.requestId !== this.activeRequestId) return;

    switch (msg.type) {
      case 'STREAM_OPEN': {
        this.liveHttpStatus = msg.status;
        this.wings.updateTelemetry({ status: msg.status, protocolUsed: msg.protocolUsed });
        if (!this.activeThoughtAccum.trim()) {
          this.director.enqueueSatellite(
            'TELEMETRY',
            [
              `HTTP/${msg.status} OPEN // ${msg.protocolUsed}`,
              `UPLINK > generativelanguage.googleapis.com SSE stream active`
            ].join('\n'),
            () => {
              this.visorFx.spawnOrbitalPulse('CORE', 'TELEMETRY', 'accent');
            },
            0.38,
            'telemetry'
          );
        }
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
        this.visorFx.setNodeStatus('AGENT_OPS', {
          detail: `${msg.mood} · ${msg.focus}`
        });
        break;
      }
      case 'AGENT_COMPILE_PROGRESS': {
        const kb = (msg.bufferedBytes / 1024).toFixed(1);
        const hexOff = msg.bufferedBytes.toString(16).toUpperCase().padStart(4, '0');
        const isArtifact = msg.toolName === 'deploy_orbital_artifact';
        const targetNode: OrbitalNodeId = isArtifact ? 'ARTIFACT_BAY' : 'AGENT_OPS';
        const microMsg = [
          `PIPE // ${msg.toolName} [BUF 0x0000..0x${hexOff}]`,
          isArtifact
            ? `> compiling artifact buffer (+${kb}KB) | ${msg.bufferedBytes}B streamed`
            : `> assembling JSON call args (+${kb}KB) | ${msg.bufferedBytes}B`
        ].join('\n');
        this.visorFx.setNodeStatus(targetNode, {
          status: 'COMPILING',
          detail: `${msg.toolName} · +${kb}KB`,
          toolActive: !isArtifact,
          artifactReady: isArtifact
        });
        this.director.enqueueSatellite(targetNode, microMsg, undefined, undefined, 'telemetry');
        this.visorFx.spawnOrbitalPulse('CORE', targetNode, 'compile');
        this.core3D.launchSignalPulse('CORE', targetNode, 'compile');
        break;
      }
      case 'AGENT_TOOL_CALL': {
        this.setState('COGNITION_STREAM');
        void this.executeAgentToolCall(
          msg.requestId,
          msg.callId,
          msg.step,
          msg.name,
          msg.args,
          msg.rawBytes
        );
        break;
      }
      case 'WIRETAP_PACKET': {
        this.liveLastDeltaMs = msg.packet.deltaMs;
        this.wings.pushWiretapPacket(msg.packet);
        this.readout.pushPodWiretapPreview(msg.packet);
        const sigPart = this.liveSigPreview
          ? ` │ SIG:${this.liveSigPreview} │ ${this.liveSigBytes}B`
          : '';
        this.visorFx.pushWireTickerFrame(
          `${msg.packet.dir}#${String(msg.packet.id).padStart(2, '0')} Δ${msg.packet.deltaMs}ms ${msg.packet.bytes}B${sigPart}`
        );
        if (this.director.getCurrentTarget() === 'TELEMETRY') {
          this.director.updateSatelliteMicro(
            'TELEMETRY',
            [
              `HTTP ${this.liveHttpStatus || 200} │ #${msg.packet.id} Δ${msg.packet.deltaMs}ms │ ${msg.packet.bytes}B │ ${this.currentTokPerSec.toFixed(1)}t/s`,
              (msg.packet.rawLine || msg.packet.summary).slice(0, 260)
            ].join('\n')
          );
        }
        this.readout.pushScopeImpulse(msg.packet.bytes, msg.packet.kind === 'THOUGHT');
        break;
      }
      case 'STREAM_FRAME': {
        if (msg.phase === 'COGNITION') {
          this.setState('COGNITION_STREAM');
        } else {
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
          if (!this.openedCognitionForTurn) {
            this.openedCognitionForTurn = true;
            if (!this.director.isManualOverride()) {
              this.director.promoteImmediateSatellite('COGNITION', 'left-upper');
            } else if (!this.readout.getOpenNodeId()) {
              this.readout.openPod('COGNITION', { source: 'director', zone: 'left-upper' });
            }
          }
          if (msg.thoughtDelta) {
            this.activeThoughtAccum += msg.thoughtDelta;
            this.director.touchActiveSatellite('COGNITION');
            this.readout.updateLiveThought(this.activeThoughtAccum, msg.thoughtDelta);
          }
        }
        this.currentTokPerSec = msg.tokPerSec;
        this.liveTtfbMs = msg.ttfbMs;
        if (msg.metrics.modelVersion) this.liveModelVersion = msg.metrics.modelVersion;
        if (msg.metrics.promptTokens !== undefined) this.livePromptTokens = msg.metrics.promptTokens;
        if (msg.metrics.thoughtsTokens !== undefined)
          this.liveThoughtsTokens = msg.metrics.thoughtsTokens;
        if (msg.metrics.outputTokens !== undefined) this.liveOutputTokens = msg.metrics.outputTokens;

        this.core3D.setTokenVelocity(msg.tokPerSec);
        this.wings.updateTelemetry({
          ...msg.metrics,
          tokPerSec: msg.tokPerSec,
          ttfbMs: msg.ttfbMs
        });
        break;
      }
      case 'STREAM_DONE': {
        this.activeLiveTurn?.feedAnswerDelta('', true);
        this.corePulse.feedStreamText(msg.modelText, true);
        if (msg.thoughtSignature) {
          this.setLiveSignature(msg.thoughtSignature);
        }
        this.readout.updateSignatureMatrix(msg.thoughtSignature, msg.metrics.totalTokens);
        this.readout.finalizeCognition(msg.thoughtText, msg.usedSyntheticThought);
        this.visorFx.setNodeStatus('COGNITION', {
          status: msg.usedSyntheticThought ? 'SYNTHETIC' : 'LOCKED',
          cognitionActive: false
        });
        this.visorFx.setNodeStatus('AGENT_OPS', {
          status: `${this.readout.getActiveTurnAgentSteps().length} OPS`,
          detail: `${this.activeMood} · ${this.activeFocusTopic}`,
          toolActive: false
        });
        this.liveHttpStatus = msg.metrics.status;
        this.liveModelVersion = msg.metrics.modelVersion || this.liveModelVersion;
        this.livePromptTokens = msg.metrics.promptTokens;
        this.liveThoughtsTokens = msg.metrics.thoughtsTokens;
        this.liveOutputTokens = msg.metrics.outputTokens;
        this.liveTtfbMs = msg.metrics.ttfbMs;
        this.currentTokPerSec = msg.metrics.tokPerSec;
        this.wings.updateTelemetry(msg.metrics);
        this.core3D.setTokenVelocity(0);
        this.activeLiveTurn?.finalize(msg.fullRenderedHtml, msg.metrics, false);
        void this.commitCompletedTurn(
          msg.modelText,
          msg.thoughtSignature,
          msg.thoughtText,
          msg.fullRenderedHtml,
          msg.metrics,
          false
        );
        this.activeRequestId = null;
        this.activeLiveTurn = null;

        if (msg.metrics.totalTokens > 0 && !this.speechGateOpen) {
          this.director.enqueueSatellite(
            'TELEMETRY',
            [
              `HTTP ${msg.metrics.status} // USAGE_LOCK (${msg.metrics.modelVersion || this.liveModelVersion})`,
              `TOKENS: IN=${msg.metrics.promptTokens} | COG=${msg.metrics.thoughtsTokens} | OUT=${msg.metrics.outputTokens} | TOT=${msg.metrics.totalTokens}`,
              `TTFB=${msg.metrics.ttfbMs}ms · DUR=${msg.metrics.durationMs}ms · FIN=${msg.metrics.finishReason}`
            ].join('\n'),
            () => {
              this.visorFx.spawnOrbitalPulse('CORE', 'TELEMETRY', 'accent');
            },
            0.35,
            'telemetry'
          );
        }

        if (this.speechGateOpen) {
          audioEngine.flushStreamingSpeech();
          if (!this.corePulse.isActive() && !audioEngine.hasPendingOrActiveSpeech()) {
            this.presentationActive = false;
            this.setState('STANDBY');
          }
        } else {
          this.gatedSpeechFlush = true;
          this.director.enqueueCoreSpeak(() => this.openSpeechAndCoreGate());
        }
        break;
      }
      case 'STREAM_ABORTED': {
        this.presentationActive = false;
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
        this.presentationActive = false;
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
          this.openVaultModal();
        } else {
          window.setTimeout(() => {
            if (this.state === 'FAULT_RECOVERY') this.setState('STANDBY');
          }, msg.isRateLimit ? 3500 : 2200);
        }
        break;
      }
    }
  }

  private async executeAgentToolCall(
    requestId: string,
    callId: string,
    step: number,
    name: AgentToolName,
    args: Record<string, unknown>,
    rawBytes: number
  ): Promise<void> {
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
            const target: ThemeId =
              val.includes('stark') || val.includes('titan')
                ? 'STARK_TITANIUM'
                : val.includes('black') || val.includes('phos') || val.includes('green')
                  ? 'PHOSPHOR_BLACKOPS'
                  : 'OBSIDIAN_ARC';
            this.switchTheme(target, window.innerWidth / 2, window.innerHeight / 2);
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
            const mute = val === 'on' || val === 'true' || val === '1' || val === 'mute';
            audioEngine.setMuted(mute);
            const ab = document.getElementById('btn-audio-mute');
            if (ab) ab.textContent = mute ? 'SFX: MUTED' : 'SFX: ON';
          } else if (action === 'trigger_sonar_ping') {
            this.visorFx.triggerSonarPing();
          } else if (action === 'new_session') {
            await this.spawnNewSession(args.value ? String(args.value) : undefined);
          }

          result = {
            executed: true,
            action,
            value: args.value ?? null,
            activeTheme: this.theme,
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
          // Stage into NODE 03 with badge glow + [OPEN ARTIFACT] button WITHOUT auto-opening pod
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
          const sysRaw = JSON.stringify({
            http: this.liveHttpStatus,
            ttfbMs: this.liveTtfbMs,
            tok: { in: this.livePromptTokens, cog: this.liveThoughtsTokens, out: this.liveOutputTokens },
            gl: { exp: diag.exposure, thr: diag.bloomThreshold }
          });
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
        default:
          isErr = true;
          result = { error: `Unknown tool: ${String(name)}` };
      }
    } catch (err) {
      isErr = true;
      result = { error: err instanceof Error ? err.message : 'Tool execution error' };
    }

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
    this.visorFx.setNodeStatus('MEMORY', {
      status: `${this.activeTurns.length}T`,
      detail: `${this.activeTurns.length} TURNS · ${this.sessions.length} SES`
    });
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
      case '/focus':
        this.readout.showStandbyCore();
        break;
      case '/ping':
        this.visorFx.triggerSonarPing();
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
        const key = arg.toLowerCase();
        const target: ThemeId =
          key.includes('stark') || key.includes('tit')
            ? 'STARK_TITANIUM'
            : key.includes('black') || key.includes('phos')
              ? 'PHOSPHOR_BLACKOPS'
              : 'OBSIDIAN_ARC';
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

  private startDynamicDemo(): void {
    this.clearDemoTimers();
    kineticText.abortAllStreams();
    audioEngine.unlock();
    audioEngine.cancelSpeech();
    this.readout.closePod();
    this.resetTurnAndSatelliteFaults();
    this.readout.resetTurnAgentAndArtifacts();
    if (this.state === 'FAULT_RECOVERY') {
      this.setState('STANDBY');
    }

    this.demoActive = true;
    this.presentationActive = true;
    this.phaseLockPlayed = false;
    this.openedCognitionForTurn = false;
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
    this.setMoodState('ANALYTICAL', 'EVENT_SIM_INIT');
    this.setState('UPLINK_WAIT');

    // Gently revolve 3D Core so satellites sweep across front & occluded back hemispheres
    this.core3D.nudgeOrbit(0.68, 0.14);

    const scheduleDemo = (ms: number, fn: () => void) => {
      const id = window.setTimeout(() => {
        if (!this.demoActive) return;
        fn();
      }, ms);
      this.demoTimers.push(id);
    };

    const demoSig =
      'CiQBEv8DAg0r9vH7qM2pLmZ4wX8nBc2R7tY5kQpW1vZ3xH8jN6mF4sD2cL9gT1qV7rW0pY3kM5nB8xZ2fC4vQ6jH1lP9sD3tY7wR5eK2nM8bV4xC0zQ7uW5eR9tY1iO3pA6sD8fG0hJ2kL4qW6eR8tY0uI2oP4=';

    const thoughtChunks = [
      '**INTENT_DECOMPOSITION**\nEvaluating live spatial camera target in Core world-space coordinates across inclined Keplerian ring anchors (radius 2.08..2.34). ',
      'Verifying Z-depth sorting and Core spherical occlusion mask so back-hemisphere nodes attenuate naturally.\n\n',
      '**CONTEXT_&_CONSTRAINTS**\nScanning IndexedDB vault turn vectors and preserving append-only kinetic buffer so cursor never resets mid-stream. ',
      'Audio soundscape locked to Tactical Clean Precision sub-drone + stereo-panned telemetry pips.\n\n',
      '**SYSTEM_VERIFICATION**\nTool pipeline armed: dispatching 360deg sonar sweep & staging TypeScript Fresnel projection module into ARTIFACT_BAY before voice synthesis.\n\n',
      '**SYNTHESIS_PLAN**\nOnce final response lands in Synthesis Buffer, transition seamlessly from State A exploratory pace to State B 2.05x verification drain, then fire Phase-Lock.'
    ];

    const sampleCode = [
      'export function computeDepthOcclusion(camDist: number, coreDist: number, radiusPx: number): number {',
      '  if (camDist <= coreDist + 0.12) return 0;',
      '  const radial = Math.max(0, Math.min(1, 1 - radiusPx / 120));',
      '  return Math.min(1, Math.max(radial, (camDist - coreDist) / 2.2));',
      '}',
      'export function computeFresnelRim(normalDotView: number, vocalPulse: number): number {',
      '  const fresnel = Math.pow(1 - Math.min(1, Math.max(0, normalDotView)), 2.8);',
      '  return Math.min(1, fresnel * (0.65 + vocalPulse * 0.55));',
      '}'
    ].join('\n');

    const demoSpeech =
      'Misi selesai! Orbit 3D sejati, gerbang percepatan dua gigi, dan konsol kendali taktis kini aktif sepenuhnya.';

    const demoCallId = `call_demo_${Date.now()}`;

    // Event 1 (t=50ms): STREAM_OPEN -> Full TELEMETRY Pod snap-zoom in Safe Zone 1
    scheduleDemo(50, () => {
      this.liveHttpStatus = 200;
      this.liveTtfbMs = 114;
      this.wings.updateTelemetry({ status: 200, ttfbMs: 114, protocolUsed: 'LVL:HIGH' });
      const initPkt: import('./types/protocol').WiretapPacket = {
        id: 1,
        dir: 'RX',
        kind: 'REQ',
        summary: 'HTTP/2 200 SSE UPLINK ESTABLISHED',
        rawLine: 'HTTP/2 200 content-type: text/event-stream; x-goog-model: gemini-3.1-flash-lite',
        rawJson: JSON.stringify(
          {
            uplink: 'generativelanguage.googleapis.com/v1beta/models:streamGenerateContent',
            status: 200,
            ttfbMs: 114,
            thinkingLevel: 'HIGH',
            reactorMode: 'SOLID_OBSIDIAN_PLASMA_V4.7',
            particles: 11500
          },
          null,
          2
        ),
        bytes: 248,
        deltaMs: 114,
        ts: Date.now()
      };
      this.wings.pushWiretapPacket(initPkt);
      this.readout.pushPodWiretapPreview(initPkt);
      this.director.enqueueSatellite(
        'TELEMETRY',
        initPkt.rawJson,
        () => {
          this.visorFx.spawnOrbitalPulse('CORE', 'TELEMETRY', 'accent');
        },
        0.75,
        'telemetry'
      );
    });

    // Event 2 (t=620ms): Real IndexedDB vault scan -> Full MEMORY Pod in opposite Safe Zone 2
    scheduleDemo(620, () => {
      void searchVaultMemory('', 3).then((res) => {
        if (!this.demoActive) return;
        const latestMatch = res.matches[0];
        const rawMatchJson = JSON.stringify(
          latestMatch
            ? {
                vaultUri: 'idb://aegis_mk85_vault/turns',
                sessionsIndexed: res.totalSessions,
                turnsIndexed: res.totalTurns,
                topMatch: {
                  ses: latestMatch.sessionId,
                  seq: latestMatch.seq,
                  score: latestMatch.score,
                  excerpt: latestMatch.modelExcerpt.slice(0, 120)
                }
              }
            : {
                vaultUri: 'idb://aegis_mk85_vault/turns',
                activeSession: this.activeSessionId || 'init_vault',
                sessionsIndexed: res.totalSessions,
                turnsIndexed: res.totalTurns,
                status: 'ZERO_DRIFT_CONTEXT_LOCKED'
              },
          null,
          2
        );
        this.visorFx.setNodeStatus('MEMORY', {
          status: `${res.totalTurns}T/${res.totalSessions}S`,
          detail: `${res.matches.length} CONTEXT HITS`
        });
        this.director.enqueueSatellite(
          'MEMORY',
          `// LIVE INDEXEDDB VAULT SCAN COMPLETE\n${rawMatchJson}`,
          () => {
            this.visorFx.spawnOrbitalPulse('CORE', 'MEMORY', 'accent');
          },
          0.75,
          'telemetry'
        );
      });
    });

    // Event 3 (t=1250ms): Live multi-stage streaming Full COGNITION Pod in opposite Safe Zone 3
    scheduleDemo(1250, () => {
      this.setState('COGNITION_STREAM');
      this.setLiveSignature(demoSig);
      this.readout.updateSignatureMatrix(demoSig, 412);
      this.currentTokPerSec = 172.0;
      this.core3D.setTokenVelocity(172.0);
    });

    thoughtChunks.forEach((chunk, idx) => {
      scheduleDemo(1280 + idx * 240, () => {
        this.activeThoughtAccum += chunk;
        this.liveThoughtsTokens = Math.round(this.activeThoughtAccum.length / 4);
        this.readout.updateLiveThought(this.activeThoughtAccum);
      });
    });

    // Event 4 (t=2950ms): Autonomous Tool Call -> Full AGENT_OPS Pod in opposite Safe Zone 4
    scheduleDemo(2950, () => {
      this.setMoodState('TACTICAL_ALERT', 'SONAR_LOCK');
      this.visorFx.triggerSonarPing();
      this.readout.startAgentStep({
        id: demoCallId,
        step: 1,
        toolName: 'execute_visor_command',
        args: {
          action: 'trigger_sonar_ping',
          mood: 'TACTICAL_ALERT',
          verifyDepthOcclusion: true
        },
        status: 'RUNNING',
        durationMs: 0,
        bytes: 184
      });
      this.readout.finishAgentStep(
        demoCallId,
        {
          executed: true,
          sonarSweep: '360deg',
          moodHarmonicsUnified: true,
          solidCoreDepthWrite: true
        },
        14,
        false
      );
      this.visorFx.setNodeStatus('AGENT_OPS', {
        status: 'STEP 1',
        detail: 'execute_visor_command()',
        toolActive: true
      });
      this.director.enqueueSatellite(
        'AGENT_OPS',
        `STEP 1 // execute_visor_command -> 14ms DONE`,
        () => {
          this.visorFx.spawnOrbitalPulse('CORE', 'AGENT_OPS', 'tool');
        },
        0.8,
        'telemetry'
      );
    });

    // Event 5 (t=3750ms): Stage Artifact -> Full ARTIFACT_BAY Pod in opposite Safe Zone 5
    scheduleDemo(3750, () => {
      this.visorFx.setNodeStatus('AGENT_OPS', {
        status: '1 OPS',
        detail: 'TACTICAL_ALERT · SONAR_LOCK',
        toolActive: false
      });
      this.readout.stageArtifact({
        id: `art_demo_${Date.now()}`,
        title: 'OrbitalDepthProjector.ts',
        kind: 'CODE',
        language: 'typescript',
        content: sampleCode,
        renderedHtml: renderArtifactSafe('CODE', 'typescript', sampleCode),
        lines: sampleCode.split('\n').length,
        bytes: new TextEncoder().encode(sampleCode).length,
        createdAt: Date.now()
      });
      this.director.enqueueSatellite(
        'ARTIFACT_BAY',
        `STAGED // OrbitalDepthProjector.ts`,
        () => {
          this.visorFx.spawnOrbitalPulse('CORE', 'ARTIFACT_BAY', 'compile');
        },
        0.85,
        'telemetry'
      );
    });

    // Event 6 (t=4250ms): Final SSE Usage Lock + Answer Staged -> STATE_B OVERDRIVE (2.35x) + Pre-Speak Implosion -> CORE_SPEAK!
    scheduleDemo(4250, () => {
      this.setMoodState('RESOLUTE', 'WIRE_LOCKED');
      this.liveHttpStatus = 200;
      this.liveLastDeltaMs = 9;
      this.liveOutputTokens = 68;
      this.currentTokPerSec = 412.8;
      this.core3D.setTokenVelocity(412.8);

      const ssePayloadObj = {
        usageMetadata: {
          promptTokenCount: 512,
          thoughtsTokenCount: 412,
          candidatesTokenCount: 68,
          totalTokenCount: 992
        },
        modelVersion: 'gemini-3.1-flash-lite',
        drainGate: 'STATE_B_OVERDRIVE_2.35X',
        finishReason: 'STOP'
      };
      const sseRaw = `data: ${JSON.stringify(ssePayloadObj)}`;
      const pkt: import('./types/protocol').WiretapPacket = {
        id: 15,
        dir: 'RX',
        kind: 'META',
        summary: 'usageMetadata 992T LOCKED',
        rawLine: sseRaw,
        rawJson: JSON.stringify(ssePayloadObj, null, 2),
        bytes: sseRaw.length,
        deltaMs: 9,
        ts: Date.now()
      };
      this.wings.pushWiretapPacket(pkt);
      this.readout.pushPodWiretapPreview(pkt);
      this.visorFx.pushWireTickerFrame(
        `RX#15 Δ9ms ${sseRaw.length}B │ SIG:${this.liveSigPreview} │ 412.8t/s`
      );
      this.readout.finalizeCognition(this.activeThoughtAccum, false);
      this.visorFx.setNodeStatus('COGNITION', { status: 'LOCKED', cognitionActive: false });

      this.director.enqueueSatellite(
        'TELEMETRY',
        pkt.rawJson,
        () => {
          this.visorFx.spawnOrbitalPulse('CORE', 'TELEMETRY', 'accent');
        },
        0.48,
        'telemetry'
      );

      // Stage final answer -> Director flips into STATE_B Overdrive (2.35x), drains 100% of Full Pods, implodes, then fires CORE_SPEAK!
      this.activeAnswerAccum = demoSpeech;
      this.corePulse.feedStreamText(demoSpeech, true);
      this.gatedTtsBuffer = demoSpeech;
      this.gatedSpeechFlush = true;
      this.director.enqueueCoreSpeak(() => {
        this.core3D.setTokenVelocity(0);
        audioEngine.prepareVocalTurn(demoSpeech);
        this.openSpeechAndCoreGate();
      });
    });
  }
}

new AegisApp();
