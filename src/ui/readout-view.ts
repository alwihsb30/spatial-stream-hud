import { CoreProjectionSnapshot } from '../gl/NeuralCoreScene';
import { audioEngine } from '../services/audio-engine';
import { VaultSearchMatch } from '../services/vault-db';
import {
  AgentStepTrace,
  CoreMood,
  GfxMode,
  OrbitalArtifact,
  OrbitalNodeId,
  PodZone,
  SessionRecord,
  SystemState,
  ThemeId,
  ThinkingLevel,
  TurnMetrics,
  TurnRecord,
  WiretapPacket
} from '../types/protocol';
import {
  AmbientRailQueuedLine,
  AmbientRailTone,
  buildUplinkHandshakeRailLines,
  formatAmbientRailJsonLines,
  formatAmbientRailPacketLines,
  MAX_AMBIENT_RAIL_DOM_LINES,
  MAX_AMBIENT_RAIL_QUEUE_LINES,
  normalizeRailSegments,
  pushBoundedAmbientRailLines,
  smoothDamp1D,
  softClamp
} from '../utils/protocol-helpers';
import { escapeHtml, renderArtifactSafe } from '../utils/safe-markdown';
import {
  resolveNodeLabels,
  resolvePodMaxHeightForLayout,
  resolvePodWidthForLayout
} from '../utils/theme-workspace';
import { KineticProfile, kineticText } from './kinetic-text';
import { SmartAutoFollow } from './smart-scroll';

export interface ReadoutCallbacks {
  onReExecTurn: (turn: TurnRecord) => void;
  onPurgeTurn: (turnId: string) => void;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onExportSession: () => void;
  onOpenKernelDrawer: () => void;
  onOpenWiretapDrawer: () => void;
  onPodStateChange: (
    openNodeId: OrbitalNodeId | null,
    dockSide: 'left' | 'right',
    zone: PodZone,
    source: 'manual' | 'director'
  ) => void;
  onPodTetherSync?: (
    event: 'retract-and-lock' | 'retract-only' | 'lock-now',
    nodeId: OrbitalNodeId | null,
    glideOffsetPx?: number
  ) => void;
  isPodTetherLocked?: (nodeId: OrbitalNodeId | null) => boolean;
  onPodGlideOffset?: (offsetPx: number) => void;
  onTurnProjected?: (turn: TurnRecord) => void;
  onCognitionStageBeat?: (stageLabel: string, stageCount: number) => void;
  onThoughtMicroStream?: (snippet: string) => void;
  onArtifactStaged?: (artifacts: OrbitalArtifact[]) => void;
  onInlineArtifactExtracted?: (artifact: OrbitalArtifact) => void;
  onReturnToCoreView?: () => void;
  onSwitchThinkDepth?: (level: ThinkingLevel) => void;
  onChallengeThought?: (stageTitle: string, excerpt: string) => void;
  onOverrideMood?: (mood: CoreMood) => void;
  onExecQuickTool?: (toolAction: string) => void;
  onRefactorArtifact?: (artifact: OrbitalArtifact) => void;
  onQuickPrompt?: (promptText: string) => void;
  onInjectTurnContext?: (turn: TurnRecord) => void;
  onToggleGfx?: () => void;
  onToggleVocal?: () => void;
  onToggleSfx?: () => void;
  onToggleDirectorMode?: () => void;
  onSearchVaultQuery?: (query: string) => Promise<VaultSearchMatch[]>;
  onJumpToSessionMatch?: (sessionId: string, seq: number) => void;
}

export interface PodSpatialSnapshot {
  open: boolean;
  visible: boolean;
  tetherActive: boolean;
  nodeId: OrbitalNodeId | null;
  mergedNodeId: OrbitalNodeId | null;
  dockSide: 'left' | 'right';
  rect: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };
  corridorRect: {
    left: number;
    right: number;
    top: number;
    bottom: number;
    width: number;
    height: number;
  };
  tetherEdgeX: number;
  tetherEdgeY: number;
  hovered: boolean;
  hoverBlend: number;
  interactionPaused: boolean;
  readingLocked: boolean;
  readingLockBlend: number;
  paneStreaming: boolean;
}

export interface LiveTurnHandle {
  feedAnswerDelta: (delta: string, isFinal: boolean) => void;
  finalize: (fullHtml: string, metrics: TurnMetrics, aborted?: boolean) => void;
  removeIfEmpty: () => void;
}

interface SynapseNode {
  x: number;
  y: number;
  energy: number;
}

interface SynapsePulse {
  from: number;
  to: number;
  t: number;
  speed: number;
}

interface LiveThoughtBlockDom {
  idx: number;
  lastStageLabel: string;
  bodyEl: HTMLElement;
}

interface LiveAgentStepDom {
  cardEl: HTMLElement;
  statusEl: HTMLElement;
  ioEl: HTMLElement;
  fullText: string;
}

const POD_HEADERS: Record<OrbitalNodeId, string> = {
  COGNITION: 'NODE 01 // COGNITION',
  AGENT_OPS: 'NODE 02 // AGENT_OPS',
  ARTIFACT_BAY: 'NODE 03 // ARTIFACT_BAY',
  MEMORY: 'NODE 04 // MEMORY_VAULT',
  TELEMETRY: 'NODE 05 // TELEMETRY'
};

function countWrappedLines(text: string, cols = 64): number {
  if (!text) return 1;
  let lines = 0;
  for (const raw of text.split('\n')) {
    lines += Math.max(1, Math.ceil(raw.length / cols));
  }
  return lines;
}

function formatSecBadge(ms: number): string {
  return `+${(Math.max(0, ms) / 1000).toFixed(2)}s`;
}

function computeShannonEntropy(str: string): number {
  if (!str.length) return 0;
  const counts = new Map<number, number>();
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  let entropy = 0;
  const len = str.length;
  for (const c of counts.values()) {
    const p = c / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export class ReadoutView {
  private podEl: HTMLElement;
  private podBodyEl: HTMLElement;
  private podNodeTagEl: HTMLElement;
  private podNodeBadgeEl: HTMLElement;
  private podPanes: Map<OrbitalNodeId, HTMLElement> = new Map();

  // Cognition Pane
  private cognitionBadgeEl: HTMLElement;
  private stopwatchEl: HTMLElement;
  private cognitionEl: HTMLElement;
  private sigMetaEl: HTMLElement;
  private sigDumpEl: HTMLElement;
  private laserWipeEl: HTMLElement;
  private scopeCanvas: HTMLCanvasElement;
  private scopeCtx: CanvasRenderingContext2D | null;
  private synapseCanvas: HTMLCanvasElement;
  private synapseCtx: CanvasRenderingContext2D | null;
  private scopeElapsed = 0;
  private scopeImpulse = 0;
  private latencySamples: number[] = [];
  private synNodes: SynapseNode[] = [];
  private synEdges: Array<[number, number]> = [];
  private synPulses: SynapsePulse[] = [];

  // Agent Ops Pane
  private agentMoodLabelEl: HTMLElement;
  private agentFocusLabelEl: HTMLElement;
  private agentStepsListEl: HTMLElement;
  private currentAgentSteps: AgentStepTrace[] = [];

  // Artifact Bay Pane
  private artifactTabsEl: HTMLElement;
  private artifactMetaEl: HTMLElement;
  private artifactViewerEl: HTMLElement;
  private artifactEmptyDeckEl: HTMLElement;
  private artifactModeBtn: HTMLButtonElement;
  private artifactRawMode = true;
  private currentArtifacts: OrbitalArtifact[] = [];
  private selectedArtifactId: string | null = null;

  // Memory Pane
  private podSessionSelectEl: HTMLSelectElement;
  private podMemorySearchEl: HTMLInputElement;
  private podMemoryLiveLogEl: HTMLElement;
  private podMemoryTurnsEl: HTMLElement;
  private seqTitleEl: HTMLElement;
  private seqMetaEl: HTMLElement;
  private podScrollEl: HTMLElement;
  private directiveEl: HTMLElement;
  private mediaStripEl: HTMLElement;
  private responseEl: HTMLElement;
  private memorySearchTimer: number | null = null;

  // Telemetry Pane
  private podTelHttpEl: HTMLElement;
  private podTelTtfbEl: HTMLElement;
  private podTelTokensEl: HTMLElement;
  private podTelGlEl: HTMLElement;
  private podSystemCardEl: HTMLElement;
  private podWiretapPreviewEl: HTMLElement;
  private podInlineWiretapJsonEl: HTMLElement;
  private ambientRailEl: HTMLElement;
  private ambientRailLinesEl: HTMLElement;
  private ambientCaretEl: HTMLSpanElement;
  private visorPerimeterEl: HTMLElement | null;
  private commandCrosshairEl: HTMLElement | null;
  private podResizeObserver: ResizeObserver | null = null;
  private cachedPodLayoutW = 480;
  private cachedPodLayoutH = 280;
  private targetPodHeightPx = 280;
  private cachedTopBarBottom = 64;
  private cachedCrosshairH = 68;
  private podWiretapPackets: WiretapPacket[] = [];
  private railQueue: AmbientRailQueuedLine[] = [];
  private railActiveLine: { textNode: Text; target: string; cursor: number } | null = null;
  private railCharAccum = 0;
  private railHoldSec = 0;
  private railCurrentCps = 64;
  private railTurnElapsedSec = 0;
  private railPacketCounter = 0;
  private railFadedOut = true;
  private railHandshakeSeeded = false;
  private railHandshakePhase = false;
  private railStreamCompleted = false;
  private railTurnGenId = 0;
  private podSelectedWireId: number | null = null;
  private podGfxBtn: HTMLButtonElement;
  private podVocalBtn: HTMLButtonElement;
  private podSfxBtn: HTMLButtonElement;
  private podDirectorModeBtn: HTMLButtonElement;

  // Cognition Controls
  private cogViewModeBtn: HTMLButtonElement;
  private cogRawViewMode = true;
  private lastThoughtSnapshot = '';
  private lastThoughtTokenCount = 0;
  private lastThoughtBadgeState = 'IDLE';

  // Timeline Rail
  private timelineNodesEl: HTMLElement;
  private standbyBtn: HTMLButtonElement;

  private turns: TurnRecord[] = [];
  private cachedSessions: SessionRecord[] = [];
  private cachedActiveSessionId = '';
  private activeTurnId: string | null = null;
  private activeTurnGenId = 0;
  private turnPresentationActive = false;
  private phaseSourceStreaming = new Set<OrbitalNodeId>();
  private revealedArtifactIds = new Set<string>();
  private activeStreamingArtifactId: string | null = null;
  private demoSandboxActive = false;
  private currentTheme: ThemeId = 'OBSIDIAN_ARC';
  private focusModeActive = false;
  private demoSavedCogRawMode: boolean | null = null;
  private demoSavedArtifactRawMode: boolean | null = null;
  private openNodeId: OrbitalNodeId | null = null;
  private activePodZone: PodZone = 'right-upper';
  private cognitionAutoScroll!: SmartAutoFollow;
  private agentAutoScroll!: SmartAutoFollow;
  private artifactAutoScroll!: SmartAutoFollow;
  private memoryLogAutoScroll!: SmartAutoFollow;
  private memoryScrollAutoScroll!: SmartAutoFollow;
  private wirePreviewAutoScroll!: SmartAutoFollow;
  private wireJsonAutoScroll!: SmartAutoFollow;
  private podHeightFloorForStage = 0;
  private podHeightTransitionSec = 0;
  private displayedPaneId: OrbitalNodeId | null = null;
  private lastClosingNodeId: OrbitalNodeId | null = null;
  private shellAnimState:
    | 'CLOSED'
    | 'OPEN_STEADY'
    | 'ENTERING'
    | 'CROSS_OUT'
    | 'SWEEP_WAIT'
    | 'TETHER_SHOOT'
    | 'CLOSING' = 'CLOSED';
  private shellAnimElapsedSec = 0;
  private sweepWaitElapsedSec = 0;
  private sweepMode: 'CROSS_SIDE' | 'FROM_STANDBY' = 'CROSS_SIDE';
  private shellCurrentAlpha = 0;
  private podScaleX = 0.12;
  private podScaleY = 0.80;
  private exitStartScaleX = 1;
  private exitStartScaleY = 1;
  private exitStartAlpha = 1;
  private podCurrentTiltDeg = 0;
  private podSpringX = 0;
  private podSpringY = 84;
  private podVelX = { value: 0 };
  private podVelY = { value: 0 };
  private podSpringInitialized = false;
  private sameSideGlideTimerSec = 0;
  private podPointerInside = false;
  private podPointerDragging = false;
  private podInteractionHoldSec = 0;
  private podHoverBlend = 0;
  private interactionPauseBlend = 0;
  private bodyAnimState: 'IDLE' | 'FADE_OUT' | 'FADE_IN' = 'IDLE';
  private bodyAnimElapsedSec = 0;
  private bodyCurrentAlpha = 1;
  private bracketPulseTimer = 0;
  private pendingBracketPulse = false;
  private pendingStageMount: {
    nodeId: OrbitalNodeId;
    zone: PodZone;
    dockSide: 'left' | 'right';
    source: 'manual' | 'director';
  } | null = null;
  private selectedPodWireRowEl: HTMLElement | null = null;
  private objectUrls: string[] = [];

  // Cached palette colors & stopwatch text (zero getComputedStyle / redundant DOM writes in RAF)
  private palettePrimaryHex = '#00f0ff';
  private paletteCognitionHex = '#38bdf8';
  private paletteFaultHex = '#ef4444';
  private lastStopwatchText = '';
  private scopeSampleAccum = 0;
  private lastScopePushPerf = 0;

  // Unified Paced Stream States
  private cogStartTime: number | null = null;
  private cogLiveActive = false;
  private demoThoughtStreamActive = false;
  private blockTimestamps = new Map<number, string>();
  private liveThoughtBlocks: LiveThoughtBlockDom[] = [];
  private stageBeatEmitted = new Set<number>();
  private lastSystemCardHtml = '';
  private liveThoughtRawEl: HTMLPreElement | null = null;

  // Incremental Append-Only Live Code Fence State for 03 // ARTIFACT_BAY & #pod-response
  private answerCarry = '';
  private inAnswerFence = false;
  private answerFenceTickLen = 3;
  private answerFenceLangPending = false;
  private answerFenceLangBuf = '';
  private liveFenceArtifact: OrbitalArtifact | null = null;
  private liveFenceCodeEl: HTMLElement | null = null;
  private liveFenceHeaderLangEl: HTMLElement | null = null;
  private liveAnswerRawEl: HTMLPreElement | null = null;
  private liveAnswerRawText = '';

  // Incremental Agent Ops, Wiretap JSON, and Memory Log Stream Buffers
  private liveAgentStepDoms = new Map<string, LiveAgentStepDom>();
  private telemetryJsonStreamActive = false;
  private telemetryJsonStreamText = '';
  private activeDirectorTelemetryText = '';
  private memoryLogStreamActive = false;
  private memoryLiveStreamText = '';
  private directTelemetryEls = new WeakSet<HTMLElement>();

  private callbacks: ReadoutCallbacks;

  constructor(callbacks: ReadoutCallbacks) {
    this.callbacks = callbacks;

    this.podEl = document.getElementById('orbital-inspector-pod')!;
    this.podBodyEl = this.podEl.querySelector('.orbital-pod__body') as HTMLElement;
    this.podNodeTagEl = document.getElementById('pod-node-tag')!;
    this.podNodeBadgeEl = document.getElementById('pod-node-badge')!;

    document.querySelectorAll<HTMLElement>('[data-pod-pane]').forEach((pane) => {
      const id = pane.dataset.podPane as OrbitalNodeId;
      if (id) this.podPanes.set(id, pane);
    });

    this.cognitionBadgeEl = document.getElementById('cognition-badge')!;
    this.stopwatchEl = document.getElementById('cognition-stopwatch')!;
    this.cognitionEl = document.getElementById('cognition-stream')!;
    this.sigMetaEl = document.getElementById('sig-matrix-meta')!;
    this.sigDumpEl = document.getElementById('sig-matrix-dump')!;
    this.laserWipeEl = document.getElementById('synth-laser-wipe')!;

    this.scopeCanvas = document.getElementById('cognition-scope') as HTMLCanvasElement;
    this.scopeCtx = this.scopeCanvas.getContext('2d');
    this.synapseCanvas = document.getElementById('synapse-graph') as HTMLCanvasElement;
    this.synapseCtx = this.synapseCanvas.getContext('2d');

    this.agentMoodLabelEl = document.getElementById('agent-mood-label')!;
    this.agentFocusLabelEl = document.getElementById('agent-focus-label')!;
    this.agentStepsListEl = document.getElementById('agent-steps-list')!;

    this.artifactTabsEl = document.getElementById('artifact-tabs')!;
    this.artifactMetaEl = document.getElementById('artifact-meta')!;
    this.artifactViewerEl = document.getElementById('artifact-viewer')!;
    this.artifactEmptyDeckEl = document.getElementById('artifact-empty-deck')!;
    this.artifactModeBtn = document.getElementById('btn-artifact-mode') as HTMLButtonElement;

    this.podSessionSelectEl = document.getElementById('pod-session-select') as HTMLSelectElement;
    this.podMemorySearchEl = document.getElementById('pod-memory-search') as HTMLInputElement;
    this.podMemoryLiveLogEl = document.getElementById('pod-memory-live-log')!;
    this.podMemoryTurnsEl = document.getElementById('pod-memory-turns')!;
    this.seqTitleEl = document.getElementById('pod-seq-title')!;
    this.seqMetaEl = document.getElementById('pod-seq-meta')!;
    this.podScrollEl = document.getElementById('pod-scroll')!;
    this.directiveEl = document.getElementById('pod-directive')!;
    this.mediaStripEl = document.getElementById('pod-media-strip')!;
    this.responseEl = document.getElementById('pod-response')!;

    this.podTelHttpEl = document.getElementById('pod-tel-http')!;
    this.podTelTtfbEl = document.getElementById('pod-tel-ttfb')!;
    this.podTelTokensEl = document.getElementById('pod-tel-tokens')!;
    this.podTelGlEl = document.getElementById('pod-tel-gl')!;
    this.podSystemCardEl = document.getElementById('pod-system-card')!;
    this.podWiretapPreviewEl = document.getElementById('pod-wiretap-preview')!;
    this.podInlineWiretapJsonEl = document.getElementById('pod-inline-wiretap-json')!;
    this.ambientRailEl = document.getElementById('ambient-protocol-rail')!;
    this.ambientRailLinesEl = document.getElementById('ambient-protocol-lines')!;
    this.ambientCaretEl = document.createElement('span');
    this.ambientCaretEl.className = 'ambient-protocol-rail__caret';
    this.ambientCaretEl.textContent = '▌';
    this.ambientCaretEl.setAttribute('aria-hidden', 'true');
    this.ambientCaretEl.hidden = true;
    this.visorPerimeterEl = document.querySelector('.visor-perimeter');
    this.commandCrosshairEl = document.getElementById('command-crosshair');
    this.podGfxBtn = document.getElementById('btn-pod-gfx') as HTMLButtonElement;
    this.podVocalBtn = document.getElementById('btn-pod-vocal') as HTMLButtonElement;
    this.podSfxBtn = document.getElementById('btn-pod-sfx') as HTMLButtonElement;
    this.podDirectorModeBtn = document.getElementById('btn-pod-director-mode') as HTMLButtonElement;
    this.cogViewModeBtn = document.getElementById('btn-cog-view-mode') as HTMLButtonElement;

    this.timelineNodesEl = document.getElementById('timeline-nodes')!;
    this.standbyBtn = document.getElementById('btn-standby-view') as HTMLButtonElement;

    this.cognitionAutoScroll = new SmartAutoFollow(this.cognitionEl, 28);
    this.agentAutoScroll = new SmartAutoFollow(this.agentStepsListEl, 28);
    this.artifactAutoScroll = new SmartAutoFollow(this.artifactViewerEl, 28);
    this.memoryLogAutoScroll = new SmartAutoFollow(this.podMemoryLiveLogEl, 28);
    this.memoryScrollAutoScroll = new SmartAutoFollow(this.podScrollEl, 28);
    this.wirePreviewAutoScroll = new SmartAutoFollow(this.podWiretapPreviewEl, 28);
    this.wireJsonAutoScroll = new SmartAutoFollow(this.podInlineWiretapJsonEl, 28);

    this.initSynapseNetwork();
    this.bindEvents();
    this.initPodSizingObserver();
  }

  private resolvePodWidthPx(viewportW: number): number {
    return resolvePodWidthForLayout(viewportW, this.focusModeActive);
  }

  private computePodMaxHeightPx(): number {
    return resolvePodMaxHeightForLayout(window.innerWidth, window.innerHeight, this.focusModeActive);
  }

  public setThemePresentation(theme: ThemeId): void {
    this.currentTheme = theme;
    const labels = resolveNodeLabels(theme);
    document.querySelectorAll<HTMLButtonElement>('[data-pod-switch]').forEach((btn) => {
      const nodeId = btn.dataset.podSwitch as OrbitalNodeId | undefined;
      if (nodeId && labels[nodeId]) {
        btn.textContent = labels[nodeId].switchTab;
      }
    });
    if (this.openNodeId && labels[this.openNodeId]) {
      this.setTelemetryValueDirect(this.podNodeTagEl, labels[this.openNodeId].podHeader);
    }
  }

  public setFocusMode(active: boolean): void {
    this.focusModeActive = active;
    this.cachedPodLayoutW = this.resolvePodWidthPx(window.innerWidth);
    this.updatePodHeightDeterministically({ allowShrink: true });
  }

  private initPodSizingObserver(): void {
    this.cachedPodLayoutW = this.resolvePodWidthPx(window.innerWidth);
    window.addEventListener(
      'resize',
      () => {
        this.cachedPodLayoutW = this.resolvePodWidthPx(window.innerWidth);
        this.updatePodHeightDeterministically({ allowShrink: true });
      },
      { passive: true }
    );

    if (this.visorPerimeterEl) {
      const rect = this.visorPerimeterEl.getBoundingClientRect();
      if (rect.height > 20) {
        this.cachedTopBarBottom = Math.round(12 + rect.height);
      }
    }

    if (this.commandCrosshairEl) {
      const initialH = Math.round(this.commandCrosshairEl.getBoundingClientRect().height);
      if (initialH > 0) {
        this.cachedCrosshairH = initialH;
        document.documentElement.style.setProperty('--cmd-crosshair-h', `${initialH}px`);
      }
    }

    if (typeof ResizeObserver !== 'undefined') {
      this.podResizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const target = entry.target as HTMLElement;
          const boxW = Math.round(
            entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width
          );
          const boxH = Math.round(
            entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height + 18
          );
          if (target === this.podEl) {
            if (boxW > 40) this.cachedPodLayoutW = boxW;
            if (boxH > 120) this.cachedPodLayoutH = boxH;
          } else if (target === this.visorPerimeterEl) {
            const perimH = Math.round(
              entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
            );
            if (perimH > 20) this.cachedTopBarBottom = 12 + perimH;
          } else if (target === this.commandCrosshairEl) {
            if (boxH > 0) {
              this.cachedCrosshairH = boxH;
              document.documentElement.style.setProperty('--cmd-crosshair-h', `${boxH}px`);
            }
          }
        }
      });
      this.podResizeObserver.observe(this.podEl);
      if (this.visorPerimeterEl) this.podResizeObserver.observe(this.visorPerimeterEl);
      if (this.commandCrosshairEl) this.podResizeObserver.observe(this.commandCrosshairEl);
    }
  }

  private estimatePrimaryContentPx(nodeId: OrbitalNodeId): number {
    switch (nodeId) {
      case 'COGNITION': {
        const snap = this.lastThoughtSnapshot.trim();
        if (!snap) return 124;
        const lines =
          countWrappedLines(snap, 64) +
          (this.cogRawViewMode ? 0 : Math.max(1, this.liveThoughtBlocks.length) * 2);
        return Math.min(480, Math.max(132, lines * 20 + 20));
      }
      case 'AGENT_OPS': {
        if (this.currentAgentSteps.length === 0) return 124;
        let totalPx = 8;
        for (const step of this.currentAgentSteps) {
          const dom = this.liveAgentStepDoms.get(step.id);
          const textLen = dom?.fullText
            ? dom.fullText
            : JSON.stringify({ args: step.args, res: step.result ?? null }, null, 2);
          totalPx += 44 + countWrappedLines(textLen, 62) * 18;
        }
        return Math.min(500, Math.max(160, totalPx));
      }
      case 'ARTIFACT_BAY': {
        const art = this.getSelectedArtifact();
        if (!art) return 124;
        const lines = Math.max(art.lines || 1, countWrappedLines(art.content, 64));
        return Math.min(500, Math.max(160, lines * 19 + 48));
      }
      case 'MEMORY': {
        if (!this.demoSandboxActive && !this.activeTurnId && !this.memoryLogStreamActive && this.turns.length === 0) {
          return 156;
        }
        const respText = this.responseEl.textContent || this.liveAnswerRawText || '';
        const dirText = this.directiveEl.textContent || '';
        const logBonus = this.podMemoryLiveLogEl.hidden ? 0 : 76;
        const lines = countWrappedLines(dirText, 58) + countWrappedLines(respText, 62) + 4;
        return Math.min(490, Math.max(196, lines * 20 + logBonus + 64));
      }
      case 'TELEMETRY': {
        const visibleRows = Math.min(4, Math.max(1, this.podWiretapPackets.length));
        const rowsPx = Math.min(132, visibleRows * 28 + 6);
        const sysPx = this.podSystemCardEl.childElementCount > 0 ? 78 : 0;
        const jsonSrc =
          this.telemetryJsonStreamText ||
          this.activeDirectorTelemetryText ||
          this.podInlineWiretapJsonEl.textContent ||
          '';
        const jsonLines = countWrappedLines(jsonSrc, 64);
        const jsonPx = Math.min(280, Math.max(72, jsonLines * 18.5 + 18));
        return Math.min(465, sysPx + 34 + rowsPx + jsonPx);
      }
    }
  }

  private updatePodHeightDeterministically(
    opts: { allowShrink?: boolean; forceWhileTransit?: boolean } = {}
  ): void {
    if (!this.podEl.classList.contains('is-open') || !this.openNodeId) return;
    if (this.shellAnimState === 'CROSS_OUT' && !opts.forceWhileTransit) return;

    const chromeHeight = 64;
    const headerHeights: Record<OrbitalNodeId, number> = {
      COGNITION: 78,
      AGENT_OPS: 80,
      ARTIFACT_BAY: 78,
      MEMORY: 96,
      TELEMETRY: 108
    };
    const headerHeight = headerHeights[this.openNodeId];
    const maxHeight = this.computePodMaxHeightPx();
    const fixedHeight = chromeHeight + headerHeight + 28;
    const minPrimaryPx = 96;
    const availablePrimary = Math.max(minPrimaryPx, maxHeight - fixedHeight);
    const estimatedPrimary = this.estimatePrimaryContentPx(this.openNodeId);
    const contentHeight = Math.max(minPrimaryPx, Math.min(estimatedPrimary, availablePrimary));
    const minHeight = window.innerWidth <= 820 ? 220 : 236;
    let targetHeight = Math.round(
      Math.max(minHeight, Math.min(maxHeight, fixedHeight + contentHeight))
    );

    if (this.turnPresentationActive && !opts.allowShrink) {
      targetHeight = Math.max(this.podHeightFloorForStage, targetHeight);
    }
    this.podHeightFloorForStage = targetHeight;
    this.targetPodHeightPx = targetHeight;
    if (opts.forceWhileTransit || this.podEl.classList.contains('is-height-snap')) {
      this.cachedPodLayoutH = targetHeight;
    }

    const nextStyle = `${targetHeight}px`;
    if (this.podEl.style.height !== nextStyle) {
      this.podEl.style.height = nextStyle;
      this.podHeightTransitionSec = 0.32;
    }
  }

  public triggerBracketLockPulse(): void {
    if (this.podEl.classList.contains('is-bracket-pulse')) {
      this.podEl.classList.remove('is-bracket-pulse');
      this.pendingBracketPulse = true;
      return;
    }
    this.bracketPulseTimer = 0.24;
    this.podEl.classList.add('is-bracket-pulse');
  }

  private settleShellToSteady(): void {
    this.shellAnimState = 'OPEN_STEADY';
    this.shellCurrentAlpha = 1;
    this.podScaleX = 1;
    this.podScaleY = 1;
    this.podEl.classList.remove('is-height-snap', 'is-shell-exiting', 'is-sweeping');
    this.callbacks.onPodGlideOffset?.(0);
  }

  private resetBodyAnimationImmediate(): void {
    this.bodyAnimState = 'IDLE';
    this.bodyAnimElapsedSec = 0;
    this.bodyCurrentAlpha = 1;
    this.podBodyEl.style.opacity = '';
    this.podBodyEl.style.transform = '';
  }

  public setPaletteColors(primaryHex: string, cognitionHex: string, faultHex: string): void {
    this.palettePrimaryHex = primaryHex;
    this.paletteCognitionHex = cognitionHex;
    this.paletteFaultHex = faultHex;
  }

  private initSynapseNetwork(): void {
    const w = this.synapseCanvas.width;
    const h = this.synapseCanvas.height;
    const cols = 4;
    const rows = 3;
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        this.synNodes.push({
          x: 12 + (c / (cols - 1)) * (w - 24) + (Math.random() - 0.5) * 10,
          y: 9 + (r / (rows - 1)) * (h - 18) + (Math.random() - 0.5) * 6,
          energy: 0.25
        });
      }
    }
    this.synNodes.push({ x: w * 0.34, y: h * 0.5, energy: 0.35 });
    this.synNodes.push({ x: w * 0.66, y: h * 0.5, energy: 0.35 });

    for (let i = 0; i < this.synNodes.length; i++) {
      for (let j = i + 1; j < this.synNodes.length; j++) {
        const d = Math.hypot(
          this.synNodes[i].x - this.synNodes[j].x,
          this.synNodes[i].y - this.synNodes[j].y
        );
        if (d < 46) {
          this.synEdges.push([i, j]);
        }
      }
    }
  }

  private triggerPodInteractionHold(durationSec = 1.5): void {
    if (!this.openNodeId && this.shellAnimState === 'CLOSED') return;
    this.podInteractionHoldSec = Math.max(this.podInteractionHoldSec, durationSec);
  }

  private bindEvents(): void {
    this.podEl.addEventListener(
      'pointerenter',
      () => {
        this.podPointerInside = true;
      },
      { passive: true }
    );
    this.podEl.addEventListener(
      'pointerleave',
      () => {
        this.podPointerInside = false;
      },
      { passive: true }
    );
    this.podEl.addEventListener(
      'wheel',
      () => {
        this.triggerPodInteractionHold(1.5);
      },
      { passive: true }
    );
    this.podEl.addEventListener(
      'pointerdown',
      (e) => {
        this.podPointerInside = true;
        const target = e.target as HTMLElement | null;
        if (!target?.closest('[data-pod-switch], #btn-close-orbital-pod')) {
          this.podPointerDragging = true;
          this.triggerPodInteractionHold(1.5);
        }
      },
      { passive: true }
    );
    window.addEventListener(
      'pointermove',
      () => {
        if (this.podPointerDragging) {
          this.triggerPodInteractionHold(1.5);
        }
      },
      { passive: true }
    );
    window.addEventListener(
      'pointerup',
      () => {
        if (this.podPointerDragging) {
          this.podPointerDragging = false;
          this.triggerPodInteractionHold(1.5);
        }
      },
      { passive: true }
    );
    this.podEl.addEventListener(
      'click',
      (e) => {
        const target = e.target as HTMLElement | null;
        if (
          target?.closest('button, select, input, a, .wiretap-row, .pod-turn-item, .artifact-tab') &&
          !target.closest('[data-pod-switch], #btn-close-orbital-pod')
        ) {
          this.triggerPodInteractionHold(1.5);
        }
      },
      { passive: true }
    );
    this.podEl.addEventListener(
      'keydown',
      () => {
        this.triggerPodInteractionHold(1.5);
      },
      { passive: true }
    );
    this.podEl.addEventListener(
      'input',
      () => {
        this.triggerPodInteractionHold(1.5);
      },
      { passive: true }
    );
    document.addEventListener('selectionchange', () => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.anchorNode && this.podEl.contains(sel.anchorNode)) {
        this.triggerPodInteractionHold(1.5);
      }
    });

    document.getElementById('btn-close-orbital-pod')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.closePod();
    });

    this.standbyBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.showStandbyCore();
    });

    this.timelineNodesEl.addEventListener(
      'wheel',
      (e) => {
        if (this.timelineNodesEl.scrollWidth <= this.timelineNodesEl.clientWidth) return;
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
          e.preventDefault();
          this.timelineNodesEl.scrollLeft += e.deltaY;
        }
      },
      { passive: false }
    );

    this.podSessionSelectEl.addEventListener('change', () => {
      audioEngine.playClickPulse();
      this.callbacks.onSelectSession(this.podSessionSelectEl.value);
    });

    document.getElementById('btn-pod-new-session')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onNewSession();
    });

    document.getElementById('btn-pod-export')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onExportSession();
    });

    document.getElementById('btn-pod-reexec')?.addEventListener('click', () => {
      const turn = this.turns.find((t) => t.id === this.activeTurnId);
      if (turn) {
        audioEngine.playClickPulse();
        this.closePod();
        this.callbacks.onReExecTurn(turn);
      }
    });

    document.getElementById('btn-pod-purge')?.addEventListener('click', () => {
      if (this.activeTurnId) {
        audioEngine.playClickPulse();
        this.callbacks.onPurgeTurn(this.activeTurnId);
      }
    });

    document.getElementById('btn-pod-open-kernel')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onOpenKernelDrawer();
    });

    document.getElementById('btn-pod-open-wiretap')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onOpenWiretapDrawer();
    });

    document.getElementById('btn-artifact-copy')?.addEventListener('click', (e) => {
      const art = this.getSelectedArtifact();
      if (!art) return;
      void navigator.clipboard.writeText(art.content);
      audioEngine.playClickPulse();
      const btn = e.currentTarget as HTMLButtonElement;
      kineticText.morphLabel(btn, 'COPIED');
      window.setTimeout(() => {
        kineticText.morphLabel(btn, 'COPY');
      }, 1100);
    });

    document.getElementById('btn-artifact-download')?.addEventListener('click', () => {
      const art = this.getSelectedArtifact();
      if (!art) return;
      audioEngine.playClickPulse();
      const extMap: Record<string, string> = {
        typescript: 'ts',
        javascript: 'js',
        python: 'py',
        json: 'json',
        html: 'html',
        css: 'css',
        markdown: 'md'
      };
      const ext = extMap[art.language.toLowerCase()] || (art.kind === 'CODE' ? 'txt' : 'md');
      const blob = new Blob([art.content], { type: 'text/plain;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${art.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'artifact'}.${ext}`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    this.podEl.addEventListener('click', (e) => {
      const copyBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        '[data-copy-code="true"]'
      );
      if (!copyBtn) return;
      const codeEl = copyBtn.closest('.hud-codeblock')?.querySelector('pre code');
      if (!codeEl) return;
      void navigator.clipboard.writeText(codeEl.textContent || '');
      audioEngine.playClickPulse();
      kineticText.morphLabel(copyBtn, 'COPIED // OK');
      window.setTimeout(() => {
        kineticText.morphLabel(copyBtn, 'COPY // BUF');
      }, 1200);
    });

    // Inspector Pod 2.0: 5-Tab Switcher
    document.querySelectorAll<HTMLButtonElement>('[data-pod-switch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.podSwitch as OrbitalNodeId;
        if (!id) return;
        audioEngine.playClickPulse();
        this.openPod(id);
      });
    });

    // Cognition Interactive Controls
    document.querySelectorAll<HTMLButtonElement>('[data-pod-think]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lvl = btn.dataset.podThink as ThinkingLevel;
        if (!lvl) return;
        audioEngine.playClickPulse();
        this.syncThinkDepthHighlight(lvl);
        this.callbacks.onSwitchThinkDepth?.(lvl);
      });
    });

    this.cogViewModeBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.cogRawViewMode = !this.cogRawViewMode;
      this.cogViewModeBtn.textContent = this.cogRawViewMode ? 'RAW' : 'STAGES';
      this.cogViewModeBtn.classList.toggle('is-active', this.cogRawViewMode);
      const snapshot = this.lastThoughtSnapshot;
      if (snapshot.trim()) {
        if (!this.turnPresentationActive) {
          this.liveThoughtRawEl = null;
          if (this.cogRawViewMode) {
            this.renderRawThoughtDirect(snapshot, false);
          } else {
            this.renderHistoricalThoughtBlocks(snapshot, true);
          }
          this.cognitionAutoScroll.resetToTop();
        } else if (this.cogRawViewMode) {
          this.liveThoughtBlocks = [];
          this.mountRawThoughtElement(snapshot, true);
        } else {
          this.liveThoughtRawEl = null;
          this.liveThoughtBlocks = [];
          kineticText.clearElement(this.cognitionEl);
          this.streamThoughtBlocksIncremental(snapshot, false);
        }
      }
      this.updatePodHeightDeterministically({ allowShrink: true });
    });

    document.getElementById('btn-cog-copy')?.addEventListener('click', (e) => {
      if (!this.lastThoughtSnapshot.trim()) return;
      void navigator.clipboard.writeText(this.lastThoughtSnapshot);
      audioEngine.playClickPulse();
      const btn = e.currentTarget as HTMLButtonElement;
      kineticText.morphLabel(btn, 'COPIED');
      window.setTimeout(() => kineticText.morphLabel(btn, 'COPY'), 1100);
    });

    this.cognitionEl.addEventListener('click', (e) => {
      const chBtn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        '[data-challenge-stage]'
      );
      if (!chBtn) return;
      const entryEl = chBtn.closest('.thought-entry');
      const stageTitle = chBtn.dataset.challengeStage || 'REASONING_STAGE';
      const excerpt = entryEl?.querySelector('.thought-body')?.textContent?.trim() || '';
      audioEngine.playClickPulse();
      this.callbacks.onChallengeThought?.(stageTitle, excerpt.slice(0, 260));
    });

    // Agent Ops Interactive Deck & Mood Override
    document.querySelectorAll<HTMLButtonElement>('[data-pod-mood]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mood = btn.dataset.podMood as CoreMood;
        if (!mood) return;
        audioEngine.playClickPulse();
        this.callbacks.onOverrideMood?.(mood);
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-ops-exec]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.opsExec;
        if (!action) return;
        audioEngine.playClickPulse();
        this.callbacks.onExecQuickTool?.(action);
      });
    });

    // Artifact Bay Interactive Controls
    this.artifactModeBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.artifactRawMode = !this.artifactRawMode;
      this.artifactModeBtn.textContent = this.artifactRawMode ? 'SOURCE' : 'RENDER';
      this.artifactModeBtn.classList.toggle('is-active', this.artifactRawMode);
      const active = this.getSelectedArtifact();
      if (active) {
        this.revealedArtifactIds.delete(active.id);
      }
      this.renderArtifactBay(this.turnPresentationActive, true);
      this.updatePodHeightDeterministically({ allowShrink: true });
    });

    document.getElementById('btn-artifact-iterate')?.addEventListener('click', () => {
      const art = this.getSelectedArtifact();
      if (!art) return;
      audioEngine.playClickPulse();
      this.callbacks.onRefactorArtifact?.(art);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-art-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.dataset.artQuick;
        audioEngine.playClickPulse();
        if (kind === 'snapshot') {
          this.callbacks.onExecQuickTool?.('deploy_snapshot');
        } else if (kind === 'code') {
          this.callbacks.onQuickPrompt?.(
            'Write clean TypeScript utility code and deploy it to ARTIFACT_BAY via deploy_orbital_artifact for: '
          );
        } else if (kind === 'table') {
          this.callbacks.onQuickPrompt?.(
            'Create a technical comparison Markdown table and deploy it via deploy_orbital_artifact comparing: '
          );
        }
      });
    });

    // Memory Live Search & Context Inject
    this.podMemorySearchEl.addEventListener('input', () => {
      if (this.memorySearchTimer !== null) {
        window.clearTimeout(this.memorySearchTimer);
      }
      const q = this.podMemorySearchEl.value.trim();
      this.memorySearchTimer = window.setTimeout(() => {
        if (!q) {
          this.renderPodMemoryTurns();
          return;
        }
        if (this.callbacks.onSearchVaultQuery) {
          void this.callbacks.onSearchVaultQuery(q).then((matches) => {
            this.renderPodVaultSearchResults(matches, q);
          });
        }
      }, 150);
    });

    document.getElementById('btn-pod-inject')?.addEventListener('click', () => {
      const turn = this.turns.find((t) => t.id === this.activeTurnId);
      if (!turn) return;
      audioEngine.playClickPulse();
      this.callbacks.onInjectTurnContext?.(turn);
    });

    // Telemetry Quick Controls & Inline JSON Inspector
    this.podGfxBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onToggleGfx?.();
    });
    this.podVocalBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onToggleVocal?.();
    });
    this.podSfxBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onToggleSfx?.();
    });
    this.podDirectorModeBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onToggleDirectorMode?.();
    });
    document.getElementById('btn-pod-clear-wire')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.podWiretapPackets = [];
      this.podSelectedWireId = null;
      this.selectedPodWireRowEl = null;
      this.activeDirectorTelemetryText = '';
      this.podWiretapPreviewEl.innerHTML =
        '<div class="cognition-empty">// Wire preview buffer cleared.</div>';
      this.podInlineWiretapJsonEl.textContent =
        '// Click any packet row above to inspect full raw JSON payload.';
      this.wirePreviewAutoScroll.resume(false);
      if (this.openNodeId === 'TELEMETRY') {
        this.updatePodHeightDeterministically({ allowShrink: true });
      }
    });

    this.podWiretapPreviewEl.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-pod-pkt-id]');
      if (!row?.dataset.podPktId) return;
      const pid = Number(row.dataset.podPktId);
      const pkt = this.podWiretapPackets.find((p) => p.id === pid);
      if (!pkt) return;
      this.podSelectedWireId = pid;
      this.activeDirectorTelemetryText = '';
      audioEngine.playClickPulse();
      this.podInlineWiretapJsonEl.textContent = pkt.rawJson;
      if (this.selectedPodWireRowEl && this.selectedPodWireRowEl !== row) {
        this.selectedPodWireRowEl.classList.remove('is-selected');
      }
      row.classList.add('is-selected');
      this.selectedPodWireRowEl = row;
      if (this.openNodeId === 'TELEMETRY') {
        this.updatePodHeightDeterministically({ allowShrink: true });
      }
    });
  }

  private setTelemetryValueDirect(el: HTMLElement, val: string): void {
    if (!this.directTelemetryEls.has(el)) {
      kineticText.clearElement(el);
      this.directTelemetryEls.add(el);
    }
    if (el.textContent !== val) {
      el.textContent = val;
    }
  }

  public setCognitionRawMode(raw: boolean): void {
    this.cogRawViewMode = raw;
    this.cogViewModeBtn.textContent = raw ? 'RAW' : 'STAGES';
    this.cogViewModeBtn.classList.toggle('is-active', raw);
  }

  public setArtifactRawMode(raw: boolean): void {
    this.artifactRawMode = raw;
    this.artifactModeBtn.textContent = raw ? 'SOURCE' : 'RENDER';
    this.artifactModeBtn.classList.toggle('is-active', raw);
  }

  public setDemoThoughtStreaming(active: boolean): void {
    this.demoThoughtStreamActive = active;
    this.setPhaseSourceStreaming('COGNITION', active);
  }

  public setTurnPresentationActive(active: boolean): void {
    this.turnPresentationActive = active;
    if (!active) {
      this.phaseSourceStreaming.clear();
      kineticText.setActivePhase(null);
      kineticText.completeAllPhaseEntries();
    }
  }

  public setPhaseSourceStreaming(nodeId: OrbitalNodeId, active: boolean): void {
    if (active) {
      this.phaseSourceStreaming.add(nodeId);
    } else {
      this.phaseSourceStreaming.delete(nodeId);
    }
    kineticText.setPhaseSourceComplete(nodeId, !active);
  }

  public updateCognitionTokenHud(tokens: number, badgeState?: string): void {
    const safeTok = Math.max(0, Math.round(tokens));
    this.lastThoughtTokenCount = safeTok;
    if (badgeState) {
      this.lastThoughtBadgeState = badgeState;
    }
    this.setTelemetryValueDirect(
      this.cognitionBadgeEl,
      `${this.lastThoughtBadgeState} · ${safeTok} TOK`
    );
    if (this.openNodeId === 'COGNITION') {
      this.setTelemetryValueDirect(this.podNodeBadgeEl, `${safeTok} TOK`);
    }
  }

  public isDemoSandboxActive(): boolean {
    return this.demoSandboxActive;
  }

  public enterDemoSandbox(sandboxLabel = 'SANDBOX // RELAY_SECTOR_04 (TRANSIENT)'): void {
    if (!this.demoSandboxActive) {
      this.demoSavedCogRawMode = this.cogRawViewMode;
      this.demoSavedArtifactRawMode = this.artifactRawMode;
    }
    this.demoSandboxActive = true;
    this.turnPresentationActive = true;
    this.activeTurnId = null;
    this.clearWiretapHistory();
    this.clearTransientFault();
    this.resetTurnAgentAndArtifacts();
    this.currentArtifacts = [];
    this.selectedArtifactId = null;
    this.revealedArtifactIds.clear();
    this.activeStreamingArtifactId = null;
    this.renderArtifactBay(false, true);

    this.podSessionSelectEl.replaceChildren();
    const opt = document.createElement('option');
    opt.value = '__demo_sandbox__';
    opt.textContent = sandboxLabel;
    opt.selected = true;
    this.podSessionSelectEl.appendChild(opt);
    this.podSessionSelectEl.disabled = true;
    this.podMemorySearchEl.value = '';
    this.podMemorySearchEl.disabled = true;

    this.podMemoryTurnsEl.replaceChildren();
    const note = document.createElement('div');
    note.className = 'cognition-empty';
    note.textContent = '// Isolated /demo sandbox active. Local Vault records are preserved untouched.';
    this.podMemoryTurnsEl.appendChild(note);
  }

  public exitDemoSandbox(opts: { keepArtifacts?: boolean } = {}): void {
    if (!this.demoSandboxActive) return;
    this.demoSandboxActive = false;

    if (this.demoSavedCogRawMode !== null) {
      this.setCognitionRawMode(this.demoSavedCogRawMode);
      this.demoSavedCogRawMode = null;
    }
    if (this.demoSavedArtifactRawMode !== null) {
      this.setArtifactRawMode(this.demoSavedArtifactRawMode);
      this.demoSavedArtifactRawMode = null;
    }

    this.podSessionSelectEl.disabled = false;
    this.podMemorySearchEl.disabled = false;
    this.podMemoryLiveLogEl.hidden = true;
    kineticText.clearElement(this.podMemoryLiveLogEl);

    if (!opts.keepArtifacts) {
      this.currentArtifacts = [];
      this.selectedArtifactId = null;
      this.revealedArtifactIds.clear();
      this.activeStreamingArtifactId = null;
      this.currentAgentSteps = [];
      this.liveAgentStepDoms.clear();
      this.renderAgentSteps(false);
      this.renderArtifactBay(false, true);
      kineticText.clearElement(this.directiveEl);
      kineticText.clearElement(this.responseEl);
    }

    if (this.cachedSessions.length > 0) {
      this.renderSessionsInPod(this.cachedSessions, this.cachedActiveSessionId);
    }
    this.renderPodMemoryTurns();
    this.renderTimelineNodes();
  }

  public syncThinkDepthHighlight(level: ThinkingLevel): void {
    document.querySelectorAll<HTMLButtonElement>('[data-pod-think]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.podThink === level);
    });
  }

  public syncPodTelemetryControls(params: {
    gfxMode: GfxMode;
    vocalEnabled: boolean;
    sfxMuted: boolean;
    directorManual: boolean;
  }): void {
    this.podGfxBtn.textContent = `GFX: ${params.gfxMode}`;
    this.podGfxBtn.classList.toggle('is-active', params.gfxMode === 'OVERDRIVE');
    this.podVocalBtn.textContent = params.vocalEnabled ? 'VOCAL: ON' : 'VOCAL: OFF';
    this.podVocalBtn.classList.toggle('is-active', params.vocalEnabled);
    this.podSfxBtn.textContent = params.sfxMuted ? 'SFX: MUTED' : 'SFX: ON';
    this.podSfxBtn.classList.toggle('is-active', !params.sfxMuted);
    this.podDirectorModeBtn.textContent = params.directorManual ? 'CAM: MANUAL' : 'CAM: AUTO';
    this.podDirectorModeBtn.classList.toggle('is-active', !params.directorManual);
  }

  private renderPodVaultSearchResults(matches: VaultSearchMatch[], query: string): void {
    this.podMemoryTurnsEl.replaceChildren();
    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cognition-empty';
      empty.textContent = `// 0 vault matches for "${query}"`;
      this.podMemoryTurnsEl.appendChild(empty);
      return;
    }
    for (const m of matches) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pod-turn-item';
      const sLeft = document.createElement('span');
      sLeft.textContent = `${m.sessionTitle.slice(0, 14)} · SEQ_${String(m.seq).padStart(2, '0')} · ${m.userText.slice(0, 22)}`;
      const sRight = document.createElement('span');
      sRight.textContent = `SCORE ${m.score.toFixed(0)}`;
      btn.append(sLeft, sRight);
      btn.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.callbacks.onJumpToSessionMatch?.(m.sessionId, m.seq);
      });
      this.podMemoryTurnsEl.appendChild(btn);
    }
  }

  public getOpenNodeId(): OrbitalNodeId | null {
    return this.openNodeId;
  }

  public isPointerOverPod(): boolean {
    return (
      this.podEl.classList.contains('is-open') &&
      this.shellAnimState !== 'CLOSED' &&
      this.shellAnimState !== 'CLOSING' &&
      (this.podPointerInside || this.podPointerDragging)
    );
  }

  public getOpenZone(): PodZone {
    return this.activePodZone;
  }

  public getStoredTurnCount(): number {
    return this.turns.length;
  }

  public getRuntimeDiagnostics(): {
    demoSandboxActive: boolean;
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
      anchor: 'bottom-left';
      responsiveHidden: boolean;
      commandBarClearancePx: number | null;
      visibleLines: string[];
    };
  } {
    const open = Boolean(this.openNodeId) && this.shellAnimState !== 'CLOSING';
    const dockSide: 'left' | 'right' | 'NONE' = this.openNodeId
      ? this.activePodZone.startsWith('left')
        ? 'left'
        : 'right'
      : 'NONE';
    const activeRem = this.railActiveLine
      ? Math.max(0, this.railActiveLine.target.length - this.railActiveLine.cursor)
      : 0;
    let queuedChars = activeRem;
    for (const item of this.railQueue) {
      queuedChars += item.text.length;
    }
    const visibleLines = Array.from(this.ambientRailLinesEl.children)
      .slice(-MAX_AMBIENT_RAIL_DOM_LINES)
      .map((row) => row.firstChild?.nodeValue ?? '');
    const responsiveHidden = window.innerWidth <= 1080 || window.innerHeight <= 520;
    let commandBarClearancePx: number | null = null;
    if (!responsiveHidden && this.commandCrosshairEl) {
      const railRect = this.ambientRailEl.getBoundingClientRect();
      const cmdRect = this.commandCrosshairEl.getBoundingClientRect();
      if (railRect.width > 0 && cmdRect.width > 0) {
        commandBarClearancePx = Math.round(cmdRect.left - railRect.right);
      }
    }
    return {
      demoSandboxActive: this.demoSandboxActive,
      pod: {
        open,
        activeNodeId: this.openNodeId,
        displayedPaneId: this.displayedPaneId,
        zone: this.openNodeId ? this.activePodZone : 'NONE',
        dockSide,
        shellAnimState: this.shellAnimState,
        pointerInside: this.podPointerInside,
        interactionPaused:
          (this.shellAnimState === 'OPEN_STEADY' || this.shellAnimState === 'ENTERING') &&
          this.podInteractionHoldSec > 0,
        paneStreaming: this.isActivePaneStreaming(this.openNodeId),
        stagedArtifactsCount: this.currentArtifacts.length,
        agentStepsCount: this.currentAgentSteps.length,
        storedTurnsCount: this.turns.length
      },
      protocolRail: {
        active: !this.railFadedOut,
        fadedOut: this.railFadedOut,
        drained: this.isAmbientRailDrained(),
        handshakeSeeded: this.railHandshakeSeeded,
        handshakePhase: this.railHandshakePhase,
        streamCompleted: this.railStreamCompleted,
        queuedLines: this.railQueue.length,
        queuedChars,
        renderedDomLines: this.ambientRailLinesEl.childElementCount,
        currentCps: Number(this.railCurrentCps.toFixed(1)),
        packetCount: this.railPacketCounter,
        turnGenId: this.railTurnGenId,
        anchor: 'bottom-left',
        responsiveHidden,
        commandBarClearancePx,
        visibleLines
      }
    };
  }

  public togglePod(nodeId: OrbitalNodeId): void {
    if (this.openNodeId === nodeId) {
      this.closePod({ source: 'manual' });
    } else {
      this.openPod(nodeId, { source: 'manual' });
    }
  }

  private getDefaultZoneForNode(nodeId: OrbitalNodeId): PodZone {
    switch (nodeId) {
      case 'COGNITION':
        return 'left-upper';
      case 'MEMORY':
        return 'left-lower';
      case 'AGENT_OPS':
        return 'right-upper';
      case 'ARTIFACT_BAY':
        return 'right-lower';
      case 'TELEMETRY':
        return 'right-upper';
    }
  }

  public openPod(
    nodeId: OrbitalNodeId,
    opts: { source?: 'manual' | 'director'; zone?: PodZone } = {}
  ): void {
    const source = opts.source ?? 'manual';
    const zone: PodZone = opts.zone ?? this.getDefaultZoneForNode(nodeId);
    const dockSide: 'left' | 'right' = zone.startsWith('left') ? 'left' : 'right';
    const curDock = (this.podEl.dataset.dock as 'left' | 'right' | undefined) ?? dockSide;
    const isDesktop = window.innerWidth > 820;

    this.podInteractionHoldSec = 0;

    if (
      this.shellAnimState === 'TETHER_SHOOT' &&
      this.openNodeId === nodeId &&
      curDock === dockSide &&
      this.pendingStageMount === null
    ) {
      this.activePodZone = zone;
      this.podEl.dataset.zone = zone;
      this.mountStageContentForOpen(nodeId, false);
      this.callbacks.onPodStateChange(nodeId, dockSide, zone, source);
      this.updatePodHeightDeterministically({ allowShrink: false });
      return;
    }

    if (
      this.shellAnimState === 'CROSS_OUT' ||
      this.shellAnimState === 'SWEEP_WAIT' ||
      this.shellAnimState === 'TETHER_SHOOT'
    ) {
      const samePendingTarget =
        (this.pendingStageMount?.nodeId ?? this.openNodeId) === nodeId &&
        (this.pendingStageMount?.dockSide ?? curDock) === dockSide;
      this.openNodeId = nodeId;
      this.activePodZone = zone;
      this.pendingStageMount = { nodeId, zone, dockSide, source };
      document.querySelectorAll<HTMLButtonElement>('[data-pod-switch]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.podSwitch === nodeId);
      });
      this.renderTimelineNodes();

      if (this.shellAnimState === 'SWEEP_WAIT' || this.shellAnimState === 'TETHER_SHOOT') {
        this.podEl.classList.add('is-height-snap', 'is-sweeping');
        this.mountPodStageDomAndContent(nodeId, zone, dockSide, source);
        this.updatePodHeightDeterministically({ allowShrink: true, forceWhileTransit: true });
        if (!samePendingTarget || this.shellAnimState === 'TETHER_SHOOT') {
          this.sweepMode = curDock !== dockSide ? 'CROSS_SIDE' : 'FROM_STANDBY';
          this.shellAnimState = 'SWEEP_WAIT';
          this.sweepWaitElapsedSec = 0;
          this.shellCurrentAlpha = 0;
          this.podScaleX = 0.12;
          this.podScaleY = 0.80;
          this.podEl.style.opacity = '0';
          this.callbacks.onPodTetherSync?.('retract-only', nodeId);
        }
        this.callbacks.onPodStateChange(nodeId, dockSide, zone, source);
      } else {
        this.callbacks.onPodStateChange(nodeId, dockSide, zone, source);
        this.callbacks.onPodTetherSync?.('retract-only', nodeId);
      }
      return;
    }

    const shellIsVisible =
      this.podEl.classList.contains('is-open') &&
      this.shellAnimState !== 'CLOSED' &&
      this.shellAnimState !== 'CLOSING';
    const sameNodeVisible =
      shellIsVisible &&
      this.openNodeId === nodeId &&
      this.displayedPaneId === nodeId &&
      this.pendingStageMount === null;

    // Case A: Same-node in-place update or mobile body cross-fade
    if (shellIsVisible && ((sameNodeVisible && curDock === dockSide) || !isDesktop)) {
      const needsBodySwap =
        this.displayedPaneId !== nodeId ||
        this.pendingStageMount !== null ||
        this.bodyAnimState === 'FADE_OUT';

      this.openNodeId = nodeId;
      this.activePodZone = zone;
      this.podEl.dataset.dock = dockSide;
      this.podEl.dataset.zone = zone;
      document.querySelectorAll<HTMLButtonElement>('[data-pod-switch]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.podSwitch === nodeId);
      });
      this.renderTimelineNodes();

      if (!needsBodySwap) {
        this.mountStageContentForOpen(nodeId, false);
        this.callbacks.onPodStateChange(nodeId, dockSide, zone, source);
        this.updatePodHeightDeterministically({ allowShrink: false });
        return;
      }

      if (this.shellAnimState !== 'ENTERING') {
        this.settleShellToSteady();
      }
      this.podEl.style.opacity = '1';
      this.sameSideGlideTimerSec = 0.48;
      this.podHeightFloorForStage = 0;
      this.pendingStageMount = { nodeId, zone, dockSide, source };
      kineticText.setActivePhase('__POD_TRANSIT__');
      this.callbacks.onPodStateChange(nodeId, dockSide, zone, source);
      this.callbacks.onPodTetherSync?.('retract-and-lock', nodeId, 0);
      this.updatePodHeightDeterministically({ allowShrink: true, forceWhileTransit: true });

      if (this.bodyAnimState !== 'FADE_OUT') {
        this.bodyAnimState = 'FADE_OUT';
        this.bodyAnimElapsedSec = 0;
        this.bodyCurrentAlpha = 1;
      }
      return;
    }

    // Case B: Desktop Node/Side Switch (Beat 1: 160ms fold + retract -> Beat 2: flight wait -> Beat 3: arrival unfold)
    if (shellIsVisible && isDesktop) {
      this.resetBodyAnimationImmediate();
      this.sameSideGlideTimerSec = 0;
      this.lastClosingNodeId = this.displayedPaneId ?? this.openNodeId;
      this.openNodeId = nodeId;
      this.activePodZone = zone;
      this.pendingStageMount = { nodeId, zone, dockSide, source };
      this.sweepMode = 'CROSS_SIDE';
      kineticText.setActivePhase('__POD_TRANSIT__');
      document.querySelectorAll<HTMLButtonElement>('[data-pod-switch]').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.podSwitch === nodeId);
      });
      this.renderTimelineNodes();
      this.callbacks.onPodStateChange(nodeId, dockSide, zone, source);
      this.callbacks.onPodTetherSync?.('retract-only', nodeId);

      this.podEl.classList.add('is-shell-exiting');
      this.podEl.classList.remove('is-height-snap', 'is-sweeping');
      this.exitStartScaleX = this.podScaleX;
      this.exitStartScaleY = this.podScaleY;
      this.exitStartAlpha = Math.max(0.05, this.shellCurrentAlpha);
      this.shellAnimState = 'CROSS_OUT';
      this.shellAnimElapsedSec = 0;
      this.sweepWaitElapsedSec = 0;
      return;
    }

    // Case C: Opening from CLOSED or CLOSING (flight wait -> tether shoot + arrival unfold)
    this.resetBodyAnimationImmediate();
    this.pendingStageMount = null;
    this.lastClosingNodeId = null;
    this.podHeightFloorForStage = 0;
    this.podSpringInitialized = false;
    this.sameSideGlideTimerSec = 0;
    this.podEl.classList.remove('is-shell-exiting');
    this.podEl.classList.add('is-height-snap', 'is-open', 'is-sweeping');
    document.body.classList.add('has-projection');
    this.standbyBtn.classList.remove('is-active');

    this.mountPodStageDomAndContent(nodeId, zone, dockSide, source);
    this.updatePodHeightDeterministically({ allowShrink: true, forceWhileTransit: true });
    kineticText.setActivePhase('__POD_TRANSIT__');

    this.sweepMode = 'FROM_STANDBY';
    this.shellAnimState = 'SWEEP_WAIT';
    this.sweepWaitElapsedSec = 0;
    this.shellAnimElapsedSec = 0;
    this.shellCurrentAlpha = 0;
    this.podScaleX = 0.12;
    this.podScaleY = 0.80;
    this.podEl.style.opacity = '0';

    this.callbacks.onPodStateChange(nodeId, dockSide, zone, source);
    this.callbacks.onPodTetherSync?.('retract-only', nodeId);
  }

  private mountPodStageDomAndContent(
    nodeId: OrbitalNodeId,
    zone: PodZone,
    dockSide: 'left' | 'right',
    _source: 'manual' | 'director'
  ): void {
    const switchingPane = this.displayedPaneId !== nodeId;
    if (switchingPane) {
      this.podHeightFloorForStage = 0;
    }

    this.openNodeId = nodeId;
    this.displayedPaneId = nodeId;
    this.activePodZone = zone;
    this.podEl.dataset.dock = dockSide;
    this.podEl.dataset.zone = zone;
    this.podPanes.forEach((pane, id) => {
      pane.classList.toggle('is-active', id === nodeId);
    });
    document.querySelectorAll<HTMLButtonElement>('[data-pod-switch]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.podSwitch === nodeId);
    });

    const shellInTransit =
      this.shellAnimState === 'CROSS_OUT' ||
      this.shellAnimState === 'SWEEP_WAIT' ||
      this.shellAnimState === 'TETHER_SHOOT';
    kineticText.setActivePhase(
      shellInTransit ? '__POD_TRANSIT__' : this.turnPresentationActive ? nodeId : null
    );
    this.setTelemetryValueDirect(
      this.podNodeTagEl,
      resolveNodeLabels(this.currentTheme)[nodeId]?.podHeader ?? POD_HEADERS[nodeId]
    );
    const badgeStr =
      nodeId === 'COGNITION' && this.turnPresentationActive
        ? `${this.lastThoughtTokenCount} TOK`
        : nodeId === 'ARTIFACT_BAY'
          ? `${this.currentArtifacts.length} READY`
          : nodeId === 'MEMORY'
            ? this.demoSandboxActive
              ? 'SANDBOX'
              : `${this.turns.length} TURNS`
            : nodeId === 'AGENT_OPS'
              ? `${this.currentAgentSteps.length} OPS`
              : `${zone.toUpperCase()}`;
    this.setTelemetryValueDirect(this.podNodeBadgeEl, badgeStr);

    this.podEl.classList.add('is-open');
    document.body.classList.add('has-projection');
    this.standbyBtn.classList.remove('is-active');
    this.renderTimelineNodes();
    this.mountStageContentForOpen(nodeId, switchingPane);
  }

  private mountStageContentForOpen(nodeId: OrbitalNodeId, _switchingPane: boolean): void {
    if (nodeId === 'TELEMETRY') {
      this.selectLatestPodWiretapPacket();
    }

    if (!this.turnPresentationActive) {
      if (nodeId === 'ARTIFACT_BAY') {
        this.renderArtifactBay(false, true);
      } else if (nodeId === 'AGENT_OPS') {
        this.renderAgentSteps(false);
      } else if (nodeId === 'MEMORY') {
        const turn = this.turns.find((t) => t.id === this.activeTurnId);
        if (turn) {
          this.directiveEl.textContent = turn.userText || '[OPTICAL DIRECTIVE]';
          kineticText.clearElement(this.responseEl);
          this.responseEl.innerHTML = turn.renderedHtml;
          this.memoryScrollAutoScroll.resetToTop();
        }
      } else if (nodeId === 'TELEMETRY' && this.lastSystemCardHtml) {
        kineticText.clearElement(this.podSystemCardEl);
        this.podSystemCardEl.innerHTML = this.lastSystemCardHtml;
      } else if (nodeId === 'COGNITION' && this.lastThoughtSnapshot.trim()) {
        this.renderHistoricalThoughtBlocks(this.lastThoughtSnapshot, true);
        this.cognitionAutoScroll.resetToTop();
      }
      return;
    }

    if (nodeId === 'ARTIFACT_BAY') {
      const active = this.getSelectedArtifact();
      const codeIdle = !this.liveFenceCodeEl?.isConnected || kineticText.isDone(this.liveFenceCodeEl);
      if (
        active &&
        !this.revealedArtifactIds.has(active.id) &&
        this.activeStreamingArtifactId !== active.id &&
        codeIdle &&
        kineticText.isDone(this.artifactViewerEl)
      ) {
        this.renderArtifactBay(true, true);
      }
    } else if (
      nodeId === 'AGENT_OPS' &&
      this.currentAgentSteps.length > 0 &&
      this.liveAgentStepDoms.size === 0 &&
      kineticText.isDone(this.agentStepsListEl)
    ) {
      this.renderAgentSteps(true);
    }
  }

  public closePod(opts: { source?: 'manual' | 'director'; immediate?: boolean } = {}): void {
    const source = opts.source ?? 'manual';
    this.pendingStageMount = null;
    this.resetBodyAnimationImmediate();
    kineticText.setActivePhase(null);
    const wasOpen = this.openNodeId !== null || this.podEl.classList.contains('is-open');
    if (!wasOpen) {
      this.shellAnimState = 'CLOSED';
      this.podSpringInitialized = false;
      this.sameSideGlideTimerSec = 0;
      this.podPointerInside = false;
      this.podPointerDragging = false;
      this.podInteractionHoldSec = 0;
      return;
    }

    this.lastClosingNodeId = this.displayedPaneId ?? this.openNodeId;
    this.openNodeId = null;
    this.podHeightFloorForStage = 0;
    this.sameSideGlideTimerSec = 0;
    this.podPointerInside = false;
    this.podPointerDragging = false;
    this.podInteractionHoldSec = 0;
    this.standbyBtn.classList.add('is-active');
    this.renderTimelineNodes();
    this.callbacks.onPodStateChange(null, 'right', this.activePodZone, source);
    this.callbacks.onPodTetherSync?.('retract-only', null);

    if (
      opts.immediate ||
      this.shellAnimState === 'CLOSED' ||
      this.shellAnimState === 'SWEEP_WAIT' ||
      this.shellAnimState === 'TETHER_SHOOT'
    ) {
      this.displayedPaneId = null;
      this.lastClosingNodeId = null;
      this.shellAnimState = 'CLOSED';
      this.shellCurrentAlpha = 0;
      this.podScaleX = 0.12;
      this.podScaleY = 0.80;
      this.podSpringInitialized = false;
      this.podVelX.value = 0;
      this.podVelY.value = 0;
      this.podEl.style.opacity = '';
      this.podEl.style.transform = '';
      this.podEl.classList.remove('is-open', 'is-height-snap', 'is-shell-exiting', 'is-sweeping');
      document.body.classList.remove('has-projection');
      this.callbacks.onPodGlideOffset?.(0);
      return;
    }

    this.podEl.classList.add('is-shell-exiting');
    this.podEl.classList.remove('is-height-snap', 'is-sweeping');
    this.exitStartScaleX = this.podScaleX;
    this.exitStartScaleY = this.podScaleY;
    this.exitStartAlpha = Math.max(0.05, this.shellCurrentAlpha);
    this.shellAnimState = 'CLOSING';
    this.shellAnimElapsedSec = 0;
  }

  /**
   * Streams raw verbose module data directly into the active Full Inspector Pod pane
   */
  public feedDirectorModuleStream(
    nodeId: OrbitalNodeId,
    verboseText: string,
    profile: KineticProfile = 'telemetry'
  ): void {
    const normalized = verboseText.replace(/\n{3,}/g, '\n\n').trim();
    if (!normalized) return;

    switch (nodeId) {
      case 'MEMORY': {
        if (this.memoryLogStreamActive) break;
        this.podMemoryLiveLogEl.hidden = false;
        this.memoryLogAutoScroll.resume(false);
        kineticText.streamText(this.podMemoryLiveLogEl, normalized, {
          showCaret: true,
          profile,
          phaseKey: 'MEMORY',
          onProgress: () => {
            this.memoryLogAutoScroll.scheduleScroll();
          }
        });
        break;
      }
      case 'TELEMETRY': {
        if (this.telemetryJsonStreamActive) break;
        this.activeDirectorTelemetryText = normalized;
        this.podHeightFloorForStage = 0;
        this.wireJsonAutoScroll.resume(false);
        kineticText.streamText(this.podInlineWiretapJsonEl, normalized, {
          showCaret: true,
          profile: 'telemetry',
          phaseKey: 'TELEMETRY',
          onProgress: () => {
            this.wireJsonAutoScroll.scheduleScroll();
          }
        });
        break;
      }
      case 'AGENT_OPS': {
        if (this.currentAgentSteps.length === 0 && this.liveAgentStepDoms.size === 0) {
          this.agentAutoScroll.resume(false);
          kineticText.streamText(this.agentStepsListEl, normalized, {
            showCaret: true,
            profile: 'telemetry',
            phaseKey: 'AGENT_OPS',
            onProgress: () => {
              this.agentAutoScroll.scheduleScroll();
            }
          });
        }
        break;
      }
      case 'ARTIFACT_BAY': {
        if (
          this.currentArtifacts.length === 0 &&
          !this.inAnswerFence &&
          !this.liveFenceArtifact &&
          !this.activeStreamingArtifactId
        ) {
          this.artifactEmptyDeckEl.hidden = true;
          this.artifactAutoScroll.resume(false);
          kineticText.streamText(this.artifactViewerEl, normalized, {
            showCaret: true,
            profile: 'telemetry',
            phaseKey: 'ARTIFACT_BAY',
            onProgress: () => {
              this.artifactAutoScroll.scheduleScroll();
            }
          });
        }
        break;
      }
      case 'COGNITION': {
        if (
          this.liveThoughtBlocks.length === 0 &&
          !this.liveThoughtRawEl &&
          !this.lastThoughtSnapshot.trim()
        ) {
          this.cognitionAutoScroll.resume(false);
          kineticText.streamText(this.cognitionEl, normalized, {
            showCaret: true,
            profile: 'prose',
            phaseKey: 'COGNITION',
            onProgress: () => {
              this.cognitionAutoScroll.scheduleScroll();
            }
          });
        }
        break;
      }
    }
    if (this.openNodeId === nodeId) {
      this.updatePodHeightDeterministically({ allowShrink: nodeId === 'TELEMETRY' });
    }
  }

  /**
   * Two-Gear Drain Gate completion check on the actual Full Inspector Pod pane
   */
  public isPaneStreamDone(nodeId: OrbitalNodeId): boolean {
    if (
      this.pendingStageMount !== null ||
      this.shellAnimState === 'CROSS_OUT' ||
      this.shellAnimState === 'SWEEP_WAIT' ||
      this.shellAnimState === 'TETHER_SHOOT'
    ) {
      return false;
    }
    if (this.phaseSourceStreaming.has(nodeId)) return false;
    if (!kineticText.isPhaseDone(nodeId)) return false;

    switch (nodeId) {
      case 'COGNITION': {
        if (this.demoThoughtStreamActive) return false;
        if (!kineticText.isDone(this.cognitionEl)) return false;
        if (this.liveThoughtRawEl && !kineticText.isDone(this.liveThoughtRawEl)) return false;
        for (const blk of this.liveThoughtBlocks) {
          if (!kineticText.isDone(blk.bodyEl)) return false;
        }
        return true;
      }
      case 'MEMORY':
        if (this.memoryLogStreamActive) return false;
        return (
          (this.podMemoryLiveLogEl.hidden || kineticText.isDone(this.podMemoryLiveLogEl)) &&
          kineticText.isDone(this.responseEl)
        );
      case 'AGENT_OPS':
        if (this.turnPresentationActive && this.currentAgentSteps.some((s) => s.status === 'RUNNING')) {
          return false;
        }
        for (const dom of this.liveAgentStepDoms.values()) {
          if (!kineticText.isDone(dom.ioEl)) return false;
        }
        return kineticText.isDone(this.agentStepsListEl);
      case 'ARTIFACT_BAY':
        if (
          this.inAnswerFence ||
          this.liveFenceArtifact !== null ||
          this.activeStreamingArtifactId !== null
        ) {
          return false;
        }
        if (this.liveFenceCodeEl?.isConnected && !kineticText.isDone(this.liveFenceCodeEl)) {
          return false;
        }
        return kineticText.isDone(this.artifactViewerEl);
      case 'TELEMETRY':
        return !this.telemetryJsonStreamActive && kineticText.isDone(this.podInlineWiretapJsonEl);
    }
  }

  public forceCompletePaneStream(nodeId: OrbitalNodeId): void {
    this.setPhaseSourceStreaming(nodeId, false);
    kineticText.forceCompletePhase(nodeId);
    switch (nodeId) {
      case 'COGNITION':
        kineticText.forceCompleteElement(this.cognitionEl);
        if (this.liveThoughtRawEl) kineticText.forceCompleteElement(this.liveThoughtRawEl);
        for (const blk of this.liveThoughtBlocks) {
          kineticText.forceCompleteElement(blk.bodyEl);
        }
        break;
      case 'MEMORY':
        kineticText.forceCompleteElement(this.podMemoryLiveLogEl);
        kineticText.forceCompleteElement(this.responseEl);
        break;
      case 'AGENT_OPS':
        kineticText.forceCompleteElement(this.agentStepsListEl);
        for (const dom of this.liveAgentStepDoms.values()) {
          kineticText.forceCompleteElement(dom.ioEl);
        }
        break;
      case 'ARTIFACT_BAY':
        kineticText.forceCompleteElement(this.artifactViewerEl);
        if (this.liveFenceCodeEl) kineticText.forceCompleteElement(this.liveFenceCodeEl);
        break;
      case 'TELEMETRY':
        kineticText.forceCompleteElement(this.podInlineWiretapJsonEl);
        break;
    }
  }

  public showStandbyCore(): void {
    this.closePod();
    this.callbacks.onReturnToCoreView?.();
  }

  public updateSignatureMatrix(sig: string | undefined, fallbackBytes?: number): void {
    if (!sig || !sig.trim()) {
      kineticText.morphLabel(
        this.sigMetaEl,
        fallbackBytes ? `NO_SIG_PART · ${fallbackBytes}T` : 'AWAITING_SIG'
      );
      kineticText.streamText(
        this.sigDumpEl,
        '// No cryptographic thoughtSignature attached on this response turn.',
        { showCaret: false }
      );
      return;
    }

    const entropy = computeShannonEntropy(sig);
    const tailHex = Array.from(sig.slice(-16))
      .map((ch) => ch.charCodeAt(0).toString(16).padStart(2, '0'))
      .join('');
    kineticText.morphLabel(
      this.sigMetaEl,
      `${sig.length}B · H=${entropy.toFixed(2)} b/B · 0x${tailHex.slice(0, 12)}`
    );
    const preview =
      sig.length > 380 ? `${sig.slice(0, 220)}\n...\n${sig.slice(-140)}` : sig;
    kineticText.streamText(this.sigDumpEl, preview, { showCaret: true });
  }

  public setAffectiveState(mood: CoreMood, focus: string): void {
    kineticText.morphLabel(this.agentMoodLabelEl, mood);
    kineticText.morphLabel(this.agentFocusLabelEl, focus || 'DIRECTIVE');
    document.querySelectorAll<HTMLButtonElement>('[data-pod-mood]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.podMood === mood);
    });
  }

  public resetTurnAgentAndArtifacts(): void {
    this.abortIncrementalStreams();
    this.currentAgentSteps = [];
    this.liveAgentStepDoms.clear();
    this.renderAgentSteps(false);
    this.answerCarry = '';
    this.inAnswerFence = false;
    this.answerFenceLangPending = false;
    this.answerFenceLangBuf = '';
    this.liveFenceArtifact = null;
    this.activeStreamingArtifactId = null;
    this.liveFenceCodeEl = null;
    this.liveFenceHeaderLangEl = null;
    this.revealedArtifactIds.clear();
    this.liveAnswerRawEl = null;
    this.liveAnswerRawText = '';
    this.podMemoryLiveLogEl.hidden = true;
    kineticText.clearElement(this.podMemoryLiveLogEl);
  }

  public abortIncrementalStreams(): void {
    this.demoThoughtStreamActive = false;
    this.cogLiveActive = false;
    this.phaseSourceStreaming.clear();
    this.podEl.classList.remove('is-thinking-live');
    if (this.liveThoughtRawEl) {
      kineticText.abortElement(this.liveThoughtRawEl);
    }
    for (const blk of this.liveThoughtBlocks) {
      kineticText.abortElement(blk.bodyEl);
    }

    if (this.liveFenceCodeEl) {
      kineticText.abortElement(this.liveFenceCodeEl);
    }
    if (this.liveFenceArtifact) {
      const art = this.liveFenceArtifact;
      art.lines = art.content ? art.content.split('\n').length : 0;
      art.bytes = new TextEncoder().encode(art.content).length;
      if (this.liveFenceHeaderLangEl) {
        this.liveFenceHeaderLangEl.textContent = `RAW SOURCE // ${art.language.toUpperCase()} // ${art.lines}L`;
      }
      this.liveFenceArtifact = null;
      this.liveFenceCodeEl = null;
      this.liveFenceHeaderLangEl = null;
    }
    this.activeStreamingArtifactId = null;

    for (const dom of this.liveAgentStepDoms.values()) {
      kineticText.abortElement(dom.ioEl);
      dom.cardEl.classList.remove('is-running');
      if (dom.statusEl.textContent === 'RUNNING' || dom.statusEl.textContent === 'EXEC...') {
        dom.statusEl.textContent = 'ABORTED';
      }
    }

    this.telemetryJsonStreamActive = false;
    this.telemetryJsonStreamText = '';
    this.activeDirectorTelemetryText = '';
    kineticText.abortElement(this.podInlineWiretapJsonEl);

    this.memoryLogStreamActive = false;
    this.memoryLiveStreamText = '';
    kineticText.abortElement(this.podMemoryLiveLogEl);
  }

  public getActiveTurnArtifacts(): OrbitalArtifact[] {
    return [...this.currentArtifacts];
  }

  public getActiveTurnAgentSteps(): AgentStepTrace[] {
    return [...this.currentAgentSteps];
  }

  private formatAgentCallText(trace: AgentStepTrace): string {
    const txJson = JSON.stringify(
      { functionCall: { id: trace.id, name: trace.toolName, args: trace.args } },
      null,
      2
    );
    return `TX_CALL > ${txJson}\n`;
  }

  private formatAgentRespText(
    callId: string,
    toolName: string,
    result: Record<string, unknown>,
    durationMs: number,
    isErr: boolean
  ): string {
    const rxJson = JSON.stringify(
      {
        functionResponse: {
          id: callId,
          name: toolName,
          status: isErr ? 'ERR' : 'DONE',
          dtMs: durationMs,
          response: result
        }
      },
      null,
      2
    );
    return `RX_RESP < ${rxJson}`;
  }

  public startAgentStep(trace: AgentStepTrace): void {
    if (!this.turnPresentationActive) {
      this.currentAgentSteps.push(trace);
      this.renderAgentSteps(false);
      if (this.openNodeId === 'AGENT_OPS') {
        this.setTelemetryValueDirect(this.podNodeBadgeEl, `${this.currentAgentSteps.length} OPS`);
      }
      return;
    }

    const dom = this.mountLiveAgentStepCard(trace);
    dom.fullText = this.formatAgentCallText(trace);
    this.setPhaseSourceStreaming('AGENT_OPS', true);
    kineticText.streamText(dom.ioEl, dom.fullText, {
      showCaret: true,
      profile: 'telemetry',
      phaseKey: 'AGENT_OPS',
      sequentialInPhase: true,
      onProgress: () => {
        this.agentAutoScroll.scheduleScroll();
      }
    });
    if (this.openNodeId === 'AGENT_OPS') {
      this.updatePodHeightDeterministically();
    }
  }

  public finishAgentStep(
    callId: string,
    result: Record<string, unknown>,
    durationMs: number,
    isErr = false
  ): void {
    const found = this.currentAgentSteps.find((s) => s.id === callId);
    if (found) {
      found.result = result;
      found.durationMs = durationMs;
      found.status = isErr ? 'ERR' : 'DONE';
    }

    const dom = this.liveAgentStepDoms.get(callId);
    if (this.turnPresentationActive && dom) {
      dom.cardEl.classList.remove('is-running');
      dom.statusEl.textContent = `${durationMs}ms · ${isErr ? 'ERR' : 'DONE'}`;
      const rxText = this.formatAgentRespText(
        callId,
        found?.toolName ?? 'tool',
        result,
        durationMs,
        isErr
      );
      dom.fullText = dom.fullText ? `${dom.fullText}${rxText}` : rxText;
      kineticText.streamText(dom.ioEl, dom.fullText, {
        showCaret: true,
        profile: 'telemetry',
        phaseKey: 'AGENT_OPS',
        sequentialInPhase: true,
        onProgress: () => {
          this.agentAutoScroll.scheduleScroll();
        }
      });
      if (!this.currentAgentSteps.some((s) => s.status === 'RUNNING')) {
        this.setPhaseSourceStreaming('AGENT_OPS', false);
      }
      if (this.openNodeId === 'AGENT_OPS') {
        this.updatePodHeightDeterministically();
      }
      return;
    }

    if (found) {
      this.renderAgentSteps(false);
    }
  }

  private mountLiveAgentStepCard(trace: AgentStepTrace): LiveAgentStepDom {
    if (this.currentAgentSteps.length === 0) {
      kineticText.clearElement(this.agentStepsListEl);
    }
    this.currentAgentSteps.push(trace);

    const card = document.createElement('div');
    card.className = 'agent-step-card is-running';

    const head = document.createElement('div');
    head.className = 'agent-step-card__head';
    const titleSpan = document.createElement('span');
    titleSpan.textContent = `STEP ${trace.step} // ${trace.toolName}`;
    const statusSpan = document.createElement('span');
    statusSpan.textContent = 'RUNNING';
    head.append(titleSpan, statusSpan);

    const io = document.createElement('div');
    io.className = 'agent-step-card__io';

    card.append(head, io);
    this.agentStepsListEl.appendChild(card);

    const dom: LiveAgentStepDom = {
      cardEl: card,
      statusEl: statusSpan,
      ioEl: io,
      fullText: ''
    };
    this.liveAgentStepDoms.set(trace.id, dom);

    if (this.openNodeId === 'AGENT_OPS') {
      this.setTelemetryValueDirect(this.podNodeBadgeEl, `${this.currentAgentSteps.length} OPS`);
    }
    return dom;
  }

  private renderAgentSteps(_forceReplay = false): void {
    this.liveAgentStepDoms.clear();
    kineticText.clearElement(this.agentStepsListEl);
    if (this.currentAgentSteps.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cognition-empty';
      empty.textContent = '// Autonomous tools armed. Zero calls dispatched in active turn.';
      this.agentStepsListEl.appendChild(empty);
      if (this.openNodeId === 'AGENT_OPS') this.updatePodHeightDeterministically({ allowShrink: true });
      return;
    }

    const frag = document.createDocumentFragment();
    for (const step of this.currentAgentSteps) {
      const card = document.createElement('div');
      card.className = `agent-step-card${step.status === 'RUNNING' ? ' is-running' : ''}`;

      const head = document.createElement('div');
      head.className = 'agent-step-card__head';
      const titleSpan = document.createElement('span');
      titleSpan.textContent = `STEP ${step.step} // ${step.toolName}`;
      const statusSpan = document.createElement('span');
      statusSpan.textContent =
        step.status === 'RUNNING' ? 'EXEC...' : `${step.durationMs}ms · ${step.status}`;
      head.append(titleSpan, statusSpan);

      const io = document.createElement('div');
      io.className = 'agent-step-card__io';
      const txJson = JSON.stringify(
        { functionCall: { id: step.id, name: step.toolName, args: step.args } },
        null,
        2
      );
      const rxJson = step.result
        ? JSON.stringify(
            {
              functionResponse: {
                status: step.status,
                dtMs: step.durationMs,
                response: step.result
              }
            },
            null,
            2
          )
        : '{"status":"PENDING_EXEC"}';
      io.textContent = `TX_CALL > ${txJson}\nRX_RESP < ${rxJson}`;

      card.append(head, io);
      frag.appendChild(card);
    }

    this.agentStepsListEl.appendChild(frag);
    this.agentAutoScroll.resetToTop();
    if (this.openNodeId === 'AGENT_OPS') {
      this.updatePodHeightDeterministically({ allowShrink: true });
    }
  }

  public beginIncrementalAgentStep(trace: AgentStepTrace): void {
    this.mountLiveAgentStepCard(trace);
    this.setPhaseSourceStreaming('AGENT_OPS', true);
    this.agentAutoScroll.resume(false);
    if (this.openNodeId === 'AGENT_OPS') {
      this.updatePodHeightDeterministically();
    }
  }

  public appendIncrementalAgentStepText(callId: string, chunk: string): void {
    if (!chunk) return;
    const dom = this.liveAgentStepDoms.get(callId);
    if (!dom) return;
    dom.fullText += chunk;
    kineticText.streamText(dom.ioEl, dom.fullText, {
      showCaret: true,
      profile: 'telemetry',
      phaseKey: 'AGENT_OPS',
      sequentialInPhase: true,
      onProgress: () => {
        this.agentAutoScroll.scheduleScroll();
      }
    });
    if (this.openNodeId === 'AGENT_OPS') {
      this.updatePodHeightDeterministically();
    }
  }

  public markIncrementalAgentStepExecPause(callId: string, statusLabel = 'EXEC...'): void {
    const dom = this.liveAgentStepDoms.get(callId);
    if (!dom) return;
    dom.statusEl.textContent = statusLabel;
  }

  public completeIncrementalAgentStep(
    callId: string,
    result: Record<string, unknown>,
    durationMs: number,
    isErr = false
  ): void {
    const dom = this.liveAgentStepDoms.get(callId);
    if (dom) {
      dom.cardEl.classList.remove('is-running');
      dom.statusEl.textContent = `${durationMs}ms · ${isErr ? 'ERR' : 'DONE'}`;
    }

    const found = this.currentAgentSteps.find((s) => s.id === callId);
    if (found) {
      found.result = result;
      found.durationMs = durationMs;
      found.status = isErr ? 'ERR' : 'DONE';
    }
    if (!this.currentAgentSteps.some((s) => s.status === 'RUNNING')) {
      this.setPhaseSourceStreaming('AGENT_OPS', false);
    }
    this.agentAutoScroll.scheduleScroll();
  }

  public stageArtifact(
    artifact: OrbitalArtifact,
    opts: { select?: boolean; preserveScroll?: boolean } = {}
  ): void {
    const shouldSelect = opts.select ?? true;
    this.currentArtifacts.push(artifact);
    if (shouldSelect) {
      this.selectedArtifactId = artifact.id;
      this.liveFenceCodeEl = null;
      this.liveFenceHeaderLangEl = null;
      this.revealedArtifactIds.delete(artifact.id);
      this.renderArtifactBay(this.turnPresentationActive, !opts.preserveScroll);
    } else {
      const idx = this.currentArtifacts.length - 1;
      this.artifactEmptyDeckEl.hidden = true;
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'artifact-tab';
      tab.textContent = `[${idx + 1}] ${artifact.title}`;
      tab.title = artifact.title;
      tab.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.selectedArtifactId = artifact.id;
        this.renderArtifactBay(
          this.turnPresentationActive && !this.revealedArtifactIds.has(artifact.id),
          true
        );
      });
      this.artifactTabsEl.appendChild(tab);
    }
    if (this.openNodeId === 'ARTIFACT_BAY') {
      this.setTelemetryValueDirect(this.podNodeBadgeEl, `${this.currentArtifacts.length} READY`);
      this.updatePodHeightDeterministically();
    }
    this.callbacks.onArtifactStaged?.([...this.currentArtifacts]);
  }

  public beginIncrementalArtifact(meta: {
    id?: string;
    title: string;
    kind: OrbitalArtifact['kind'];
    language: string;
  }): OrbitalArtifact {
    const cleanLang = (meta.language || 'code').replace(/[^a-zA-Z0-9_+-]/g, '') || 'code';
    const art: OrbitalArtifact = {
      id: meta.id ?? `art_live_${Date.now()}_${this.currentArtifacts.length}`,
      title: meta.title,
      kind: meta.kind,
      language: cleanLang,
      content: '',
      renderedHtml: '',
      lines: 0,
      bytes: 0,
      createdAt: Date.now()
    };
    this.liveFenceArtifact = art;
    this.activeStreamingArtifactId = art.id;
    this.setPhaseSourceStreaming('ARTIFACT_BAY', true);
    this.currentArtifacts.push(art);
    this.selectedArtifactId = art.id;
    this.artifactTabsEl.replaceChildren();
    this.artifactEmptyDeckEl.hidden = true;

    this.currentArtifacts.forEach((a, idx) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `artifact-tab${a.id === art.id ? ' is-active' : ''}`;
      tab.textContent = `[${idx + 1}] ${a.title}`;
      tab.title = a.title;
      tab.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.selectedArtifactId = a.id;
        this.renderArtifactBay(
          this.turnPresentationActive && !this.revealedArtifactIds.has(a.id),
          true
        );
      });
      this.artifactTabsEl.appendChild(tab);
    });

    this.artifactViewerEl.scrollTop = 0;
    this.artifactAutoScroll.resume(false);
    if (this.artifactRawMode) {
      this.liveFenceCodeEl = this.mountRawCodeArtifactDom(cleanLang, '', false);
    } else {
      this.liveFenceCodeEl = null;
      this.liveFenceHeaderLangEl = null;
    }
    this.setTelemetryValueDirect(
      this.artifactMetaEl,
      `${art.kind} // ${cleanLang.toUpperCase()} · STREAMING`
    );
    if (this.openNodeId === 'ARTIFACT_BAY') {
      this.setTelemetryValueDirect(this.podNodeBadgeEl, `${this.currentArtifacts.length} LIVE`);
      this.updatePodHeightDeterministically();
    }
    this.callbacks.onArtifactStaged?.([...this.currentArtifacts]);
    return art;
  }

  public appendArtifactChunk(chunk: string): void {
    if (!chunk || !this.liveFenceArtifact) return;
    const art = this.liveFenceArtifact;
    art.content += chunk;
    if (this.artifactRawMode && this.liveFenceCodeEl && this.selectedArtifactId === art.id) {
      kineticText.streamText(this.liveFenceCodeEl, art.content, {
        showCaret: true,
        profile: 'telemetry',
        phaseKey: 'ARTIFACT_BAY',
        onProgress: (cursor) => {
          const lineCount = Math.max(1, art.content.slice(0, cursor).split('\n').length);
          if (this.liveFenceHeaderLangEl) {
            this.liveFenceHeaderLangEl.textContent = `RAW SOURCE // ${art.language.toUpperCase()} // ${lineCount}L`;
          }
          this.artifactAutoScroll.scheduleScroll();
        }
      });
    }
    if (this.openNodeId === 'ARTIFACT_BAY') {
      this.updatePodHeightDeterministically();
    }
  }

  public finishIncrementalArtifact(): void {
    this.finishLiveFenceArtifact();
    if (this.openNodeId === 'ARTIFACT_BAY') {
      this.setTelemetryValueDirect(this.podNodeBadgeEl, `${this.currentArtifacts.length} READY`);
      this.updatePodHeightDeterministically();
    }
    this.callbacks.onArtifactStaged?.([...this.currentArtifacts]);
  }

  private getSelectedArtifact(): OrbitalArtifact | undefined {
    return (
      this.currentArtifacts.find((a) => a.id === this.selectedArtifactId) ??
      this.currentArtifacts[this.currentArtifacts.length - 1]
    );
  }

  private mountRawCodeArtifactDom(
    language: string,
    initialContent: string,
    _showCaret = false
  ): HTMLElement {
    kineticText.clearElement(this.artifactViewerEl);

    const block = document.createElement('div');
    block.className = 'hud-codeblock';

    const bar = document.createElement('div');
    bar.className = 'hud-codeblock__bar';

    const langSpan = document.createElement('span');
    langSpan.className = 'hud-codeblock__lang';
    const lineCount = initialContent ? initialContent.split('\n').length : 1;
    langSpan.textContent = `RAW SOURCE // ${(language || 'CODE').toUpperCase()} // ${lineCount}L`;

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'hud-codeblock__copy';
    copyBtn.dataset.copyCode = 'true';
    copyBtn.setAttribute('data-tactile', 'true');
    copyBtn.textContent = 'COPY // BUF';

    bar.append(langSpan, copyBtn);

    const pre = document.createElement('pre');
    const code = document.createElement('code');
    if (initialContent) {
      code.textContent = initialContent;
    }
    pre.appendChild(code);

    block.append(bar, pre);
    this.artifactViewerEl.appendChild(block);

    if (this.liveFenceArtifact && this.selectedArtifactId === this.liveFenceArtifact.id) {
      this.liveFenceHeaderLangEl = langSpan;
    } else {
      this.liveFenceHeaderLangEl = langSpan;
    }
    return code;
  }

  private renderArtifactBay(animateIfActive = false, resetScrollTop = true): void {
    this.artifactTabsEl.replaceChildren();
    this.artifactEmptyDeckEl.hidden = this.currentArtifacts.length > 0;
    if (this.currentArtifacts.length === 0) {
      this.liveFenceCodeEl = null;
      this.liveFenceHeaderLangEl = null;
      kineticText.morphLabel(this.artifactMetaEl, 'ARTIFACT_BAY // EMPTY');
      kineticText.clearElement(this.artifactViewerEl);
      const empty = document.createElement('div');
      empty.className = 'cognition-empty';
      empty.textContent =
        '// Code, Markdown tables, configs, and technical briefs deployed by AEGIS dock here cleanly.';
      this.artifactViewerEl.appendChild(empty);
      return;
    }

    const active = this.getSelectedArtifact()!;
    this.selectedArtifactId = active.id;

    this.currentArtifacts.forEach((art, idx) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `artifact-tab${art.id === active.id ? ' is-active' : ''}`;
      tab.textContent = `[${idx + 1}] ${art.title}`;
      tab.title = art.title;
      tab.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.selectedArtifactId = art.id;
        this.renderArtifactBay(
          this.turnPresentationActive && !this.revealedArtifactIds.has(art.id),
          true
        );
      });
      this.artifactTabsEl.appendChild(tab);
    });

    const meta = `${active.kind} // ${active.language.toUpperCase()} · ${active.lines}L · ${(
      active.bytes / 1024
    ).toFixed(1)}KB`;
    this.setTelemetryValueDirect(this.artifactMetaEl, meta);

    const shouldAnimate =
      animateIfActive &&
      this.turnPresentationActive &&
      !this.revealedArtifactIds.has(active.id);

    if (resetScrollTop) {
      this.artifactViewerEl.scrollTop = 0;
    }

    if (shouldAnimate) {
      this.revealedArtifactIds.add(active.id);
      this.artifactAutoScroll.resume(false);
      if (this.openNodeId === 'ARTIFACT_BAY' && this.activeStreamingArtifactId !== active.id) {
        kineticText.setAdaptiveRevealWindow('ARTIFACT_BAY', 3.2);
      }

      if (this.artifactRawMode) {
        const codeEl = this.mountRawCodeArtifactDom(active.language, '', false);
        this.liveFenceCodeEl = codeEl;
        kineticText.streamText(codeEl, active.content, {
          showCaret: true,
          profile: 'telemetry',
          phaseKey: 'ARTIFACT_BAY',
          onProgress: (cursor) => {
            const lineCount = Math.max(1, active.content.slice(0, cursor).split('\n').length);
            if (this.liveFenceHeaderLangEl) {
              this.liveFenceHeaderLangEl.textContent = `RAW SOURCE // ${active.language.toUpperCase()} // ${lineCount}L`;
            }
            this.artifactAutoScroll.scheduleScroll();
          }
        });
      } else {
        this.liveFenceCodeEl = null;
        this.liveFenceHeaderLangEl = null;
        if (!active.renderedHtml) {
          active.renderedHtml = renderArtifactSafe(active.kind, active.language, active.content);
        }
        kineticText.clearElement(this.artifactViewerEl);
        kineticText.revealRichHtml(this.artifactViewerEl, active.renderedHtml, {
          showCaret: true,
          phaseKey: 'ARTIFACT_BAY',
          onProgress: () => {
            this.artifactAutoScroll.scheduleScroll(
              kineticText.getActiveCaretForContainer(this.artifactViewerEl)
            );
          }
        });
      }
      if (this.openNodeId === 'ARTIFACT_BAY') {
        this.updatePodHeightDeterministically();
      }
      return;
    }

    if (this.artifactRawMode) {
      this.liveFenceCodeEl = this.mountRawCodeArtifactDom(active.language, active.content, false);
      if (resetScrollTop) {
        this.artifactAutoScroll.resetToTop();
      }
      if (this.openNodeId === 'ARTIFACT_BAY') {
        this.updatePodHeightDeterministically({ allowShrink: true });
      }
      return;
    }

    this.liveFenceCodeEl = null;
    this.liveFenceHeaderLangEl = null;
    if (!active.renderedHtml) {
      active.renderedHtml = renderArtifactSafe(active.kind, active.language, active.content);
    }
    kineticText.clearElement(this.artifactViewerEl);
    this.artifactViewerEl.innerHTML = active.renderedHtml;
    if (resetScrollTop) {
      this.artifactAutoScroll.resetToTop();
    }
    if (this.openNodeId === 'ARTIFACT_BAY') {
      this.updatePodHeightDeterministically({ allowShrink: true });
    }
  }

  public renderSessionsInPod(sessions: SessionRecord[], activeId: string): void {
    this.cachedSessions = [...sessions];
    this.cachedActiveSessionId = activeId;
    if (this.demoSandboxActive) return;

    this.podSessionSelectEl.replaceChildren();
    for (const ses of sessions) {
      const opt = document.createElement('option');
      opt.value = ses.id;
      opt.textContent = `${ses.title} (${ses.turnCount})`;
      opt.selected = ses.id === activeId;
      this.podSessionSelectEl.appendChild(opt);
    }
  }

  public setSessionTurns(turns: TurnRecord[], openMemoryOnLatest = false): void {
    this.turns = turns;
    if (this.demoSandboxActive) return;

    this.renderPodMemoryTurns();
    this.renderTimelineNodes();

    if (this.turnPresentationActive && !openMemoryOnLatest) {
      return;
    }

    if (turns.length > 0) {
      const target = turns.find((t) => t.id === this.activeTurnId) ?? turns[turns.length - 1];
      this.populateMemoryDossier(target);
      if (openMemoryOnLatest) {
        this.openPod('MEMORY');
      }
    } else {
      this.activeTurnId = null;
      kineticText.morphLabel(this.seqTitleEl, 'SEQ // 000');
      kineticText.morphLabel(this.seqMetaEl, 'VAULT EMPTY');
      kineticText.clearElement(this.directiveEl);
      this.mediaStripEl.replaceChildren();
      kineticText.clearElement(this.responseEl);
      this.responseEl.innerHTML = '<div class="cognition-empty">// Context vault empty for this session.</div>';
    }
  }

  private renderPodMemoryTurns(): void {
    this.podMemoryTurnsEl.replaceChildren();
    if (this.turns.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cognition-empty';
      empty.textContent = '// 0 turns stored in active session.';
      this.podMemoryTurnsEl.appendChild(empty);
      return;
    }

    for (const turn of this.turns) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `pod-turn-item${turn.id === this.activeTurnId ? ' is-active' : ''}`;
      const preview = (turn.userText || '[OPTICAL]').replace(/\s+/g, ' ').slice(0, 38);
      const sLeft = document.createElement('span');
      sLeft.textContent = `SEQ_${String(turn.seq).padStart(2, '0')} · ${preview}`;
      const sRight = document.createElement('span');
      sRight.textContent = `${turn.metrics.totalTokens}T`;
      btn.append(sLeft, sRight);
      btn.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.projectTurn(turn.id, false);
      });
      this.podMemoryTurnsEl.appendChild(btn);
    }
  }

  public renderTimelineNodes(): void {
    this.timelineNodesEl.replaceChildren();
    for (const turn of this.turns) {
      const pill = document.createElement('button');
      pill.type = 'button';
      const isSelected = this.openNodeId === 'MEMORY' && turn.id === this.activeTurnId;
      pill.className = `node-pill${isSelected ? ' is-active' : ''}`;
      pill.setAttribute('data-tactile', 'true');
      pill.textContent = `SEQ_${String(turn.seq).padStart(2, '0')}`;
      pill.title = turn.userText || '[OPTICAL DIRECTIVE]';
      pill.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.projectTurn(turn.id, true);
      });
      this.timelineNodesEl.appendChild(pill);
    }
  }

  private revokeUrls(): void {
    for (const url of this.objectUrls) {
      URL.revokeObjectURL(url);
    }
    this.objectUrls = [];
  }

  private populateMemoryDossier(turn: TurnRecord): void {
    this.activeTurnId = turn.id;
    this.revokeUrls();

    this.setTelemetryValueDirect(this.seqTitleEl, `SEQ // ${String(turn.seq).padStart(3, '0')}`);
    const timeLabel = new Date(turn.createdAt).toLocaleTimeString();
    this.setTelemetryValueDirect(
      this.seqMetaEl,
      `${timeLabel} • TTFB ${turn.metrics.ttfbMs}ms • ${turn.metrics.tokPerSec}t/s • ${turn.metrics.totalTokens}T`
    );
    kineticText.clearElement(this.directiveEl);
    this.directiveEl.textContent = turn.userText || '[OPTICAL DIRECTIVE]';

    this.mediaStripEl.replaceChildren();
    for (const m of turn.mediaBlobs) {
      const url = URL.createObjectURL(m.blob);
      this.objectUrls.push(url);
      const img = document.createElement('img');
      img.className = 'dossier-media-thumb';
      img.src = url;
      img.alt = m.name;
      this.mediaStripEl.appendChild(img);
    }

    kineticText.clearElement(this.responseEl);
    this.responseEl.innerHTML = turn.renderedHtml;
    this.memoryScrollAutoScroll.resetToTop();

    this.currentArtifacts = turn.artifacts ? [...turn.artifacts] : [];
    this.selectedArtifactId =
      this.currentArtifacts.length > 0
        ? this.currentArtifacts[this.currentArtifacts.length - 1].id
        : null;
    this.revealedArtifactIds.clear();
    this.renderArtifactBay(false, true);
    this.callbacks.onArtifactStaged?.([...this.currentArtifacts]);

    this.currentAgentSteps = turn.agentSteps ? [...turn.agentSteps] : [];
    this.liveAgentStepDoms.clear();
    this.renderAgentSteps(false);

    if (turn.mood) {
      this.setAffectiveState(turn.mood, turn.focusTopic || 'HISTORICAL');
    }

    this.renderPodMemoryTurns();
  }

  public projectTurn(turnId: string, openMemoryPod = true): void {
    const turn = this.turns.find((t) => t.id === turnId);
    if (!turn) return;

    this.setTurnPresentationActive(false);
    this.populateMemoryDossier(turn);
    this.cogLiveActive = false;
    this.setTelemetryValueDirect(
      this.stopwatchEl,
      `T+${(turn.metrics.durationMs / 1000).toFixed(2)}s`
    );
    this.renderHistoricalThoughtBlocks(turn.thoughtText, true);
    this.cognitionAutoScroll.resetToTop();
    this.updateSignatureMatrix(turn.thoughtSignature, turn.metrics.totalTokens);

    if (openMemoryPod) {
      this.openPod('MEMORY');
    }
    this.renderTimelineNodes();
    this.callbacks.onTurnProjected?.(turn);
  }

  private mountRawThoughtElement(rawText: string, streamPaced: boolean): void {
    kineticText.clearElement(this.cognitionEl);
    this.liveThoughtBlocks = [];
    this.cognitionEl.classList.remove('is-synthetic');
    const pre = document.createElement('pre');
    pre.className = 'thought-raw-stream';
    this.cognitionEl.appendChild(pre);
    this.liveThoughtRawEl = pre;
    if (streamPaced) {
      kineticText.streamText(pre, rawText, {
        showCaret: true,
        profile: 'prose',
        phaseKey: 'COGNITION',
        onProgress: () => {
          this.cognitionAutoScroll.scheduleScroll();
        }
      });
    } else {
      pre.textContent = rawText;
    }
  }

  private renderRawThoughtDirect(rawText: string, appendMode: boolean): void {
    this.mountRawThoughtElement(rawText, appendMode && this.turnPresentationActive);
  }

  private startLiveFenceArtifact(lang: string): void {
    const cleanLang = (lang || 'code').replace(/[^a-zA-Z0-9_+-]/g, '') || 'code';
    const art: OrbitalArtifact = {
      id: `art_live_${Date.now()}_${this.currentArtifacts.length}`,
      title: `Live ${cleanLang.toUpperCase()} Stream`,
      kind: 'CODE',
      language: cleanLang,
      content: '',
      renderedHtml: '',
      lines: 0,
      bytes: 0,
      createdAt: Date.now()
    };
    this.liveFenceArtifact = art;
    this.activeStreamingArtifactId = art.id;
    this.setPhaseSourceStreaming('ARTIFACT_BAY', true);
    this.currentArtifacts.push(art);
    this.selectedArtifactId = art.id;
    this.artifactTabsEl.replaceChildren();
    this.artifactEmptyDeckEl.hidden = true;
    this.currentArtifacts.forEach((a, idx) => {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = `artifact-tab${a.id === art.id ? ' is-active' : ''}`;
      tab.textContent = `[${idx + 1}] ${a.title}`;
      tab.title = a.title;
      tab.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.selectedArtifactId = a.id;
        this.renderArtifactBay(
          this.turnPresentationActive && !this.revealedArtifactIds.has(a.id),
          true
        );
      });
      this.artifactTabsEl.appendChild(tab);
    });

    this.artifactViewerEl.scrollTop = 0;
    this.artifactAutoScroll.resume(false);
    if (this.artifactRawMode) {
      this.liveFenceCodeEl = this.mountRawCodeArtifactDom(cleanLang, '', false);
    } else {
      this.liveFenceCodeEl = null;
      this.liveFenceHeaderLangEl = null;
    }
    this.setTelemetryValueDirect(
      this.artifactMetaEl,
      `${art.kind} // ${cleanLang.toUpperCase()} · STREAMING`
    );
    if (this.openNodeId === 'ARTIFACT_BAY') {
      this.setTelemetryValueDirect(this.podNodeBadgeEl, `${this.currentArtifacts.length} LIVE`);
      this.updatePodHeightDeterministically();
    }
    this.callbacks.onArtifactStaged?.([...this.currentArtifacts]);
    this.callbacks.onInlineArtifactExtracted?.(art);
  }

  private finishLiveFenceArtifact(): void {
    const art = this.liveFenceArtifact;
    if (!art) return;
    art.content = art.content.replace(/\n$/, '');
    art.lines = art.content ? art.content.split('\n').length : 0;
    art.bytes = new TextEncoder().encode(art.content).length;
    this.revealedArtifactIds.add(art.id);
    this.activeStreamingArtifactId = null;
    this.setPhaseSourceStreaming('ARTIFACT_BAY', false);

    if (!this.artifactRawMode) {
      art.renderedHtml = renderArtifactSafe('CODE', art.language, art.content);
      if (this.selectedArtifactId === art.id) {
        this.revealedArtifactIds.delete(art.id);
        this.renderArtifactBay(this.turnPresentationActive, false);
      }
    } else {
      if (this.liveFenceCodeEl && this.selectedArtifactId === art.id) {
        kineticText.streamText(this.liveFenceCodeEl, art.content, {
          showCaret: true,
          profile: 'telemetry',
          phaseKey: 'ARTIFACT_BAY',
          onProgress: (cursor) => {
            const lineCount = Math.max(1, art.content.slice(0, cursor).split('\n').length);
            if (this.liveFenceHeaderLangEl) {
              this.liveFenceHeaderLangEl.textContent = `RAW SOURCE // ${art.language.toUpperCase()} // ${lineCount}L`;
            }
            this.artifactAutoScroll.scheduleScroll();
          }
        });
      } else if (this.liveFenceHeaderLangEl) {
        this.liveFenceHeaderLangEl.textContent = `RAW SOURCE // ${art.language.toUpperCase()} // ${art.lines}L`;
      }
    }
    if (this.selectedArtifactId === art.id) {
      this.setTelemetryValueDirect(
        this.artifactMetaEl,
        `${art.kind} // ${art.language.toUpperCase()} · ${art.lines}L · ${(art.bytes / 1024).toFixed(1)}KB`
      );
    }
    this.liveFenceArtifact = null;
  }

  private appendFenceCodeChunk(codeSlice: string): void {
    const art = this.liveFenceArtifact;
    if (!codeSlice || !art) return;
    art.content += codeSlice;
    if (this.artifactRawMode && this.liveFenceCodeEl && this.selectedArtifactId === art.id) {
      kineticText.streamText(this.liveFenceCodeEl, art.content, {
        showCaret: true,
        profile: 'telemetry',
        phaseKey: 'ARTIFACT_BAY',
        onProgress: (cursor) => {
          const lineCount = Math.max(1, art.content.slice(0, cursor).split('\n').length);
          if (this.liveFenceHeaderLangEl) {
            this.liveFenceHeaderLangEl.textContent = `RAW SOURCE // ${art.language.toUpperCase()} // ${lineCount}L`;
          }
          this.artifactAutoScroll.scheduleScroll();
        }
      });
    }
  }

  private processAnswerDeltaIncremental(delta: string, isFinal: boolean): void {
    if (delta && this.activeTurnId === null && this.turnPresentationActive) {
      this.liveAnswerRawText += delta;
      if (!this.liveAnswerRawEl || !this.liveAnswerRawEl.isConnected) {
        kineticText.clearElement(this.responseEl);
        const pre = document.createElement('pre');
        pre.className = 'live-answer-raw';
        this.responseEl.appendChild(pre);
        this.liveAnswerRawEl = pre;
      }
      kineticText.streamText(this.liveAnswerRawEl, this.liveAnswerRawText, {
        showCaret: true,
        profile: 'prose',
        onProgress: () => this.memoryScrollAutoScroll.scheduleScroll()
      });
    }

    const chunk = this.answerCarry + delta;
    this.answerCarry = '';
    let pos = 0;

    while (pos < chunk.length) {
      if (!this.inAnswerFence) {
        const idx = chunk.indexOf('```', pos);
        if (idx === -1) {
          if (!isFinal) {
            const trailing = chunk.endsWith('``') ? 2 : chunk.endsWith('`') ? 1 : 0;
            if (trailing > 0) {
              this.answerCarry = chunk.slice(chunk.length - trailing);
            }
          }
          break;
        }
        let ticks = 3;
        while (idx + ticks < chunk.length && chunk[idx + ticks] === '`') {
          ticks++;
        }
        this.inAnswerFence = true;
        this.answerFenceTickLen = ticks;
        this.answerFenceLangPending = true;
        this.answerFenceLangBuf = '';
        pos = idx + ticks;
        continue;
      }

      if (this.answerFenceLangPending) {
        const nlIdx = chunk.indexOf('\n', pos);
        if (nlIdx === -1) {
          const rest = chunk.slice(pos);
          this.answerFenceLangBuf += rest;
          if (isFinal || this.answerFenceLangBuf.length > 36) {
            this.answerFenceLangPending = false;
            this.startLiveFenceArtifact('code');
            if (this.liveFenceArtifact && this.answerFenceLangBuf) {
              this.appendFenceCodeChunk(this.answerFenceLangBuf);
            }
            this.answerFenceLangBuf = '';
          }
          break;
        }
        const lang = (this.answerFenceLangBuf + chunk.slice(pos, nlIdx)).trim();
        this.answerFenceLangBuf = '';
        this.answerFenceLangPending = false;
        this.startLiveFenceArtifact(lang);
        pos = nlIdx + 1;
        continue;
      }

      const closeMarker = '`'.repeat(this.answerFenceTickLen);
      let searchFrom = pos;
      let closeIdx = -1;
      while (searchFrom < chunk.length) {
        const found = chunk.indexOf(closeMarker, searchFrom);
        if (found === -1) break;
        const atLineStart =
          found === 0
            ? (this.liveFenceArtifact?.content.length ?? 0) === 0 ||
              this.liveFenceArtifact?.content.endsWith('\n') === true
            : chunk[found - 1] === '\n';
        if (atLineStart) {
          closeIdx = found;
          break;
        }
        searchFrom = found + closeMarker.length;
      }

      if (closeIdx !== -1) {
        const codeSlice = chunk.slice(pos, closeIdx);
        if (codeSlice) {
          this.appendFenceCodeChunk(codeSlice);
        }
        this.finishLiveFenceArtifact();
        this.inAnswerFence = false;
        let skipAfter = closeIdx + this.answerFenceTickLen;
        while (skipAfter < chunk.length && chunk[skipAfter] === '`') skipAfter++;
        pos = skipAfter;
        continue;
      }

      let trailingTicks = 0;
      if (!isFinal) {
        let k = chunk.length - 1;
        while (k >= pos && chunk[k] === '`' && trailingTicks < this.answerFenceTickLen) {
          trailingTicks++;
          k--;
        }
      }
      const safeEnd = chunk.length - trailingTicks;
      if (safeEnd > pos) {
        this.appendFenceCodeChunk(chunk.slice(pos, safeEnd));
      }
      if (trailingTicks > 0) {
        this.answerCarry = chunk.slice(safeEnd);
      }
      break;
    }

    if (isFinal && this.inAnswerFence) {
      if (this.answerCarry) {
        this.appendFenceCodeChunk(this.answerCarry);
        this.answerCarry = '';
      }
      this.finishLiveFenceArtifact();
      this.inAnswerFence = false;
      this.answerFenceLangPending = false;
    }
  }

  public flushRawStreams(): void {
    // Unified text streams advance monotonically in kineticText.tick(); Live Wire advances in updateScope().
  }

  public beginTelemetryJsonStream(initialPrefix = ''): void {
    this.telemetryJsonStreamActive = true;
    this.telemetryJsonStreamText = initialPrefix;
    this.activeDirectorTelemetryText = '';
    this.setPhaseSourceStreaming('TELEMETRY', true);
    kineticText.clearElement(this.podInlineWiretapJsonEl);
    this.wireJsonAutoScroll.resume(false);
    kineticText.streamText(this.podInlineWiretapJsonEl, this.telemetryJsonStreamText, {
      showCaret: true,
      profile: 'telemetry',
      phaseKey: 'TELEMETRY',
      onProgress: () => this.wireJsonAutoScroll.scheduleScroll()
    });
  }

  public appendTelemetryJsonChunk(chunk: string): void {
    if (!chunk || !this.telemetryJsonStreamActive) return;
    this.telemetryJsonStreamText += chunk;
    kineticText.streamText(this.podInlineWiretapJsonEl, this.telemetryJsonStreamText, {
      showCaret: true,
      profile: 'telemetry',
      phaseKey: 'TELEMETRY',
      onProgress: () => this.wireJsonAutoScroll.scheduleScroll()
    });
    if (this.openNodeId === 'TELEMETRY') this.updatePodHeightDeterministically();
  }

  public finishTelemetryJsonStream(): void {
    this.telemetryJsonStreamActive = false;
    this.setPhaseSourceStreaming('TELEMETRY', false);
  }

  public beginMemoryLiveStream(initialPrefix = ''): void {
    this.memoryLogStreamActive = true;
    this.memoryLiveStreamText = initialPrefix;
    this.setPhaseSourceStreaming('MEMORY', true);
    this.podMemoryLiveLogEl.hidden = false;
    kineticText.clearElement(this.podMemoryLiveLogEl);
    this.memoryLogAutoScroll.resume(false);
    kineticText.streamText(this.podMemoryLiveLogEl, this.memoryLiveStreamText, {
      showCaret: true,
      profile: 'telemetry',
      phaseKey: 'MEMORY',
      onProgress: () => this.memoryLogAutoScroll.scheduleScroll()
    });
  }

  public appendMemoryLiveChunk(chunk: string): void {
    if (!chunk || !this.memoryLogStreamActive) return;
    this.memoryLiveStreamText += chunk;
    kineticText.streamText(this.podMemoryLiveLogEl, this.memoryLiveStreamText, {
      showCaret: true,
      profile: 'telemetry',
      phaseKey: 'MEMORY',
      onProgress: () => this.memoryLogAutoScroll.scheduleScroll()
    });
    if (this.openNodeId === 'MEMORY') this.updatePodHeightDeterministically();
  }

  public finishMemoryLiveStream(): void {
    this.memoryLogStreamActive = false;
    this.setPhaseSourceStreaming('MEMORY', false);
  }

  public setDemoMemoryDossierRecap(
    seqLabel: string,
    metaLabel: string,
    directive: string,
    summaryMarkdown: string
  ): void {
    this.setTelemetryValueDirect(this.seqTitleEl, seqLabel);
    this.setTelemetryValueDirect(this.seqMetaEl, metaLabel);
    kineticText.clearElement(this.directiveEl);
    this.directiveEl.textContent = directive;
    this.mediaStripEl.replaceChildren();
    kineticText.clearElement(this.responseEl);
    this.memoryScrollAutoScroll.resume(false);
    kineticText.revealRichHtml(
      this.responseEl,
      renderArtifactSafe('DOCUMENT', 'markdown', summaryMarkdown),
      {
        showCaret: true,
        phaseKey: 'MEMORY',
        onProgress: () =>
          this.memoryScrollAutoScroll.scheduleScroll(
            kineticText.getActiveCaretForContainer(this.responseEl)
          )
      }
    );
    if (this.openNodeId === 'MEMORY') {
      this.updatePodHeightDeterministically();
    }
  }

  public isDemoMemoryRecapRevealDone(): boolean {
    return kineticText.isDone(this.responseEl) && kineticText.isPhaseDone('MEMORY');
  }

  public beginLiveTurn(seq: number, userText: string, turnGenId = 0, isSandbox = false): LiveTurnHandle {
    if (!isSandbox && this.demoSandboxActive) {
      this.exitDemoSandbox({ keepArtifacts: false });
    }
    this.activeTurnGenId = turnGenId;
    this.turnPresentationActive = true;
    this.activeTurnId = null;
    this.podHeightFloorForStage = 0;
    this.revokeUrls();
    kineticText.resetAllPhases();
    this.resetAmbientProtocolRail(turnGenId);
    this.clearWiretapHistory();
    this.clearTransientFault();
    this.resetTurnAgentAndArtifacts();
    this.currentArtifacts = [];
    this.selectedArtifactId = null;
    this.renderArtifactBay(false, true);

    this.cogStartTime = performance.now();
    this.cogLiveActive = true;
    this.setPhaseSourceStreaming('COGNITION', true);
    this.lastStopwatchText = 'T+00.00s';
    this.lastThoughtSnapshot = '';
    this.lastThoughtTokenCount = 0;
    this.lastThoughtBadgeState = 'UPLINK';
    this.liveThoughtRawEl = null;
    this.blockTimestamps.clear();
    this.liveThoughtBlocks = [];
    this.stageBeatEmitted.clear();
    this.latencySamples = [];
    this.cognitionAutoScroll.resume(false);
    this.agentAutoScroll.resume(false);
    this.artifactAutoScroll.resume(false);
    this.memoryLogAutoScroll.resume(false);
    this.memoryScrollAutoScroll.resume(false);
    this.wirePreviewAutoScroll.resume(false);
    this.wireJsonAutoScroll.resume(false);

    this.setTelemetryValueDirect(this.seqTitleEl, `LIVE // ${String(seq).padStart(3, '0')}`);
    this.setTelemetryValueDirect(this.seqMetaEl, 'STREAMING');
    kineticText.clearElement(this.directiveEl);
    this.directiveEl.textContent = userText || '[OPTICAL DIRECTIVE]';
    this.mediaStripEl.replaceChildren();
    kineticText.clearElement(this.responseEl);
    const waitDiv = document.createElement('div');
    waitDiv.className = 'cognition-empty';
    waitDiv.textContent = '// Awaiting neural synthesis...';
    this.responseEl.appendChild(waitDiv);
    this.liveAnswerRawEl = null;
    this.liveAnswerRawText = '';

    this.setTelemetryValueDirect(this.cognitionBadgeEl, 'UPLINK · 0 TOK');
    this.setTelemetryValueDirect(this.stopwatchEl, 'T+00.00s');
    this.cognitionEl.classList.remove('is-synthetic');
    kineticText.clearElement(this.cognitionEl);
    kineticText.streamText(this.cognitionEl, '// Acquiring neural stream...', {
      showCaret: true,
      phaseKey: 'COGNITION'
    });
    this.podEl.classList.add('is-thinking-live');
    this.setTelemetryValueDirect(this.sigMetaEl, 'AWAITING_SIG');
    kineticText.streamText(
      this.sigDumpEl,
      '// Listening for cryptographic thoughtSignature vector...',
      { showCaret: false }
    );

    const boundGenId = turnGenId;
    return {
      feedAnswerDelta: (delta: string, isFinal: boolean) => {
        if (boundGenId !== this.activeTurnGenId) return;
        this.processAnswerDeltaIncremental(delta, isFinal);
      },
      finalize: (_fullHtml: string, _metrics: TurnMetrics, _aborted = false) => {
        if (boundGenId !== this.activeTurnGenId) return;
        this.cogLiveActive = false;
        this.setPhaseSourceStreaming('COGNITION', false);
        this.podEl.classList.remove('is-thinking-live');
      },
      removeIfEmpty: () => {
        if (boundGenId !== this.activeTurnGenId) return;
        this.cogLiveActive = false;
        this.setPhaseSourceStreaming('COGNITION', false);
        this.podEl.classList.remove('is-thinking-live');
      }
    };
  }

  public updateLiveThought(fullThoughtText: string, _delta?: string): void {
    this.lastThoughtSnapshot = fullThoughtText;
    this.lastThoughtBadgeState = 'STREAMING';
    this.updateCognitionTokenHud(this.lastThoughtTokenCount, 'STREAMING');
    if (this.cogRawViewMode) {
      if (!this.liveThoughtRawEl || !this.liveThoughtRawEl.isConnected) {
        this.mountRawThoughtElement(fullThoughtText, true);
      } else {
        kineticText.streamText(this.liveThoughtRawEl, fullThoughtText, {
          showCaret: true,
          profile: 'prose',
          phaseKey: 'COGNITION',
          onProgress: () => {
            this.cognitionAutoScroll.scheduleScroll();
          }
        });
      }
    } else {
      this.streamThoughtBlocksIncremental(fullThoughtText);
    }
    if (this.openNodeId === 'COGNITION') {
      this.updatePodHeightDeterministically();
    }
  }

  public finalizeCognition(fullThoughtText: string, isSynthetic: boolean): void {
    this.lastThoughtSnapshot = fullThoughtText;
    this.demoThoughtStreamActive = false;
    this.cogLiveActive = false;
    this.setPhaseSourceStreaming('COGNITION', false);
    this.podEl.classList.remove('is-thinking-live');
    const badgeState = isSynthetic ? 'SYNTHETIC' : 'LOCKED';
    this.updateCognitionTokenHud(this.lastThoughtTokenCount, badgeState);

    if (this.cogRawViewMode) {
      if (!isSynthetic) {
        this.cognitionEl.classList.remove('is-synthetic');
      } else {
        this.cognitionEl.classList.toggle('is-synthetic', !fullThoughtText.includes('**'));
      }
      if (!this.turnPresentationActive) {
        this.renderRawThoughtDirect(fullThoughtText, false);
        return;
      }
      if (!this.liveThoughtRawEl || !this.liveThoughtRawEl.isConnected) {
        this.mountRawThoughtElement(fullThoughtText, true);
      } else {
        kineticText.streamText(this.liveThoughtRawEl, fullThoughtText, {
          showCaret: true,
          profile: 'prose',
          phaseKey: 'COGNITION',
          onProgress: () => {
            this.cognitionAutoScroll.scheduleScroll();
          }
        });
      }
      return;
    }

    if (isSynthetic && !fullThoughtText.includes('**')) {
      this.cognitionEl.classList.add('is-synthetic');
      kineticText.clearElement(this.cognitionEl);
      kineticText.streamText(this.cognitionEl, fullThoughtText, {
        showCaret: true,
        profile: 'prose',
        phaseKey: 'COGNITION',
        onProgress: () => this.cognitionAutoScroll.scheduleScroll()
      });
      return;
    }

    this.streamThoughtBlocksIncremental(fullThoughtText, false);
  }

  private streamThoughtBlocksIncremental(rawThought: string, emitDirectorStream = true): void {
    const trimmed = rawThought.trim();
    if (!trimmed) return;

    if (this.liveThoughtBlocks.length === 0) {
      kineticText.clearElement(this.cognitionEl);
      this.liveThoughtRawEl = null;
    }

    const blocks = trimmed
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);
    const nowElapsed = this.cogStartTime !== null ? performance.now() - this.cogStartTime : 0;

    blocks.forEach((rawBlock, idx) => {
      const headingMatch = rawBlock.match(/^\*\*([^*]{2,80})\*\*\s*([\s\S]*)$/);
      const stageHeading = headingMatch ? headingMatch[1].trim().toUpperCase() : '';
      const bodyTxt = headingMatch ? headingMatch[2].trim() : rawBlock;

      let domBlock = this.liveThoughtBlocks[idx];
      if (!domBlock) {
        if (!this.blockTimestamps.has(idx)) {
          this.blockTimestamps.set(idx, formatSecBadge(nowElapsed));
        }
        const entry = document.createElement('div');
        entry.className = 'thought-entry';

        const metaRow = document.createElement('div');
        metaRow.className = 'thought-meta-row';

        const tsSpan = document.createElement('span');
        tsSpan.className = 'thought-ts';
        tsSpan.textContent = `[${this.blockTimestamps.get(idx)}]`;
        metaRow.appendChild(tsSpan);

        if (stageHeading) {
          const badge = document.createElement('span');
          badge.className = 'thought-stage-badge';
          badge.textContent = `STAGE // ${stageHeading}`;
          metaRow.appendChild(badge);
        }

        const chBtn = document.createElement('button');
        chBtn.type = 'button';
        chBtn.className = 'thought-challenge-btn';
        chBtn.dataset.challengeStage = stageHeading || `STAGE_${idx + 1}`;
        chBtn.textContent = '⊕ CHALLENGE';
        metaRow.appendChild(chBtn);

        const bodyEl = document.createElement('div');
        bodyEl.className = 'thought-body';

        entry.append(metaRow, bodyEl);
        this.cognitionEl.appendChild(entry);

        domBlock = {
          idx,
          lastStageLabel: stageHeading,
          bodyEl
        };
        this.liveThoughtBlocks.push(domBlock);
      }

      if (stageHeading && !this.stageBeatEmitted.has(idx)) {
        this.stageBeatEmitted.add(idx);
        this.callbacks.onCognitionStageBeat?.(stageHeading.slice(0, 28), idx + 1);
      } else if (!stageHeading && !this.stageBeatEmitted.has(idx) && bodyTxt.length >= 16) {
        this.stageBeatEmitted.add(idx);
        this.callbacks.onCognitionStageBeat?.(
          bodyTxt.replace(/\s+/g, ' ').slice(0, 28),
          idx + 1
        );
      }

      if (bodyTxt) {
        kineticText.streamText(domBlock.bodyEl, bodyTxt, {
          showCaret: true,
          profile: 'prose',
          phaseKey: 'COGNITION',
          sequentialInPhase: true,
          onProgress: () => {
            this.cognitionAutoScroll.scheduleScroll();
          }
        });
      }
    });

    // Append-only full trace so KineticText NEVER resets cursor due to slice prefix shift
    const fullMicro = blocks
      .map((b) =>
        b
          .replace(/^\*\*([^*]{2,80})\*\*\s*/, '[$1]\n')
          .replace(/[ \t]+/g, ' ')
          .trim()
      )
      .filter(Boolean)
      .join('\n---\n');
    if (fullMicro && emitDirectorStream) {
      this.callbacks.onThoughtMicroStream?.(fullMicro);
    }

    this.cognitionAutoScroll.scheduleScroll();
  }

  private renderHistoricalThoughtBlocks(rawThought: string, immediate = false): void {
    this.lastThoughtSnapshot = rawThought;
    kineticText.clearElement(this.cognitionEl);
    this.liveThoughtBlocks = [];
    if (!rawThought.trim()) {
      this.cognitionEl.classList.remove('is-synthetic');
      const emptyMessage = '// No explicit reasoning trace recorded for this turn.';
      if (immediate) {
        this.cognitionEl.textContent = emptyMessage;
      } else {
        kineticText.streamText(this.cognitionEl, emptyMessage, { showCaret: false });
      }
      return;
    }
    if (this.cogRawViewMode || (rawThought.startsWith('[SYNTHETIC_TRACE') && !rawThought.includes('**'))) {
      this.renderRawThoughtDirect(rawThought, false);
      this.cognitionEl.classList.toggle('is-synthetic', rawThought.startsWith('[SYNTHETIC_TRACE'));
      return;
    }
    this.cognitionEl.classList.remove('is-synthetic');
    const html = rawThought
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean)
      .map((b, idx) => {
        const hm = b.match(/^\*\*([^*]{2,80})\*\*\s*([\s\S]*)$/);
        if (hm) {
          const st = hm[1].trim().toUpperCase();
          return (
            `<div class="thought-entry"><div class="thought-meta-row"><span class="thought-ts">[+${(idx * 0.24).toFixed(2)}s]</span>` +
            `<span class="thought-stage-badge">STAGE // ${escapeHtml(st)}</span>` +
            `<button type="button" class="thought-challenge-btn" data-challenge-stage="${escapeHtml(st)}">⊕ CHALLENGE</button></div>` +
            `<div class="thought-body">${escapeHtml(hm[2].trim())}</div></div>`
          );
        }
        return (
          `<div class="thought-entry"><div class="thought-meta-row"><span class="thought-ts">[+${(idx * 0.24).toFixed(2)}s]</span>` +
          `<button type="button" class="thought-challenge-btn" data-challenge-stage="STAGE_${idx + 1}">⊕ CHALLENGE</button></div>` +
          `<div class="thought-body">${escapeHtml(b)}</div></div>`
        );
      })
      .join('');
    if (immediate) {
      this.cognitionEl.innerHTML = html;
    } else {
      kineticText.revealRichHtml(this.cognitionEl, html, { showCaret: true });
    }
  }

  public triggerPhaseLockWipe(): void {
    this.podEl.classList.remove('is-thinking-live');

    if (this.podEl.classList.contains('is-open')) {
      this.laserWipeEl.classList.remove('is-wiping');
      requestAnimationFrame(() => {
        this.laserWipeEl.classList.add('is-wiping');
      });
    }

    document.body.classList.remove('phase-lock-recoil');
    requestAnimationFrame(() => {
      document.body.classList.add('phase-lock-recoil');
    });
    window.setTimeout(() => document.body.classList.remove('phase-lock-recoil'), 240);
  }

  public updatePodTelemetry(params: {
    httpStatus: number;
    ttfbMs: number;
    tokPerSec: number;
    promptTokens: number;
    thoughtsTokens: number;
    outputTokens: number;
    exposure: number;
    bloomThreshold: number;
  }): void {
    this.setTelemetryValueDirect(
      this.podTelHttpEl,
      params.httpStatus === -1
        ? 'PENDING'
        : params.httpStatus > 0
          ? `HTTP ${params.httpStatus}`
          : 'IDLE'
    );
    this.setTelemetryValueDirect(
      this.podTelTtfbEl,
      `${params.ttfbMs > 0 ? `${params.ttfbMs}ms` : '--ms'} · ${params.tokPerSec.toFixed(1)} t/s`
    );
    this.setTelemetryValueDirect(
      this.podTelTokensEl,
      `${params.promptTokens} / ${params.thoughtsTokens} / ${params.outputTokens}`
    );
    this.setTelemetryValueDirect(
      this.podTelGlEl,
      `EXP ${params.exposure.toFixed(2)} · THR ${params.bloomThreshold.toFixed(2)}`
    );
  }

  private enqueueAmbientBatch(entries: readonly AmbientRailQueuedLine[]): void {
    if (entries.length === 0) return;
    pushBoundedAmbientRailLines(this.railQueue, entries, MAX_AMBIENT_RAIL_QUEUE_LINES);
  }

  private enqueueAmbientLine(
    rawText: string,
    tone: AmbientRailTone,
    isPacketStart = false
  ): void {
    const segments = normalizeRailSegments(rawText);
    this.enqueueAmbientBatch(
      segments.map((seg, idx) => ({
        text: seg,
        tone,
        isPacketStart: isPacketStart && idx === 0
      }))
    );
  }

  private mountNextAmbientRailLine(): boolean {
    const next = this.railQueue.shift();
    if (!next) {
      this.railActiveLine = null;
      return false;
    }

    while (this.ambientRailLinesEl.childElementCount >= MAX_AMBIENT_RAIL_DOM_LINES) {
      this.ambientRailLinesEl.firstElementChild?.remove();
    }

    const row = document.createElement('div');
    row.className = `ambient-protocol-rail__line ambient-protocol-rail__line--${next.tone}`;
    const textNode = document.createTextNode('');
    this.ambientCaretEl.hidden = false;
    this.ambientCaretEl.classList.remove('is-waiting');
    row.append(textNode, this.ambientCaretEl);
    this.ambientRailLinesEl.appendChild(row);

    this.railActiveLine = {
      textNode,
      target: next.text,
      cursor: 0
    };

    if (next.isPacketStart) {
      this.railPacketCounter += 1;
      const queuedChars =
        next.text.length +
        this.railQueue.reduce((acc, item) => acc + item.text.length, 0);
      let basePause: number;
      if (this.railStreamCompleted || queuedChars > 480) {
        basePause = 0.014;
      } else if (queuedChars > 200) {
        basePause = 0.024;
      } else {
        basePause = 0.042;
      }
      this.railHoldSec = basePause;
      this.railCharAccum = Math.min(this.railCharAccum, 1);
    }
    return true;
  }

  public resetAmbientProtocolRail(turnGenId: number): void {
    this.railTurnGenId = turnGenId;
    this.railQueue = [];
    this.railActiveLine = null;
    this.railCharAccum = 0;
    this.railHoldSec = 0;
    this.railCurrentCps = 74;
    this.railTurnElapsedSec = 0;
    this.railPacketCounter = 0;
    this.railFadedOut = false;
    this.railHandshakeSeeded = false;
    this.railHandshakePhase = false;
    this.railStreamCompleted = false;
    this.ambientCaretEl.hidden = true;
    this.ambientCaretEl.classList.remove('is-waiting');
    this.ambientRailEl.classList.remove('is-active');
    this.ambientRailLinesEl.replaceChildren();
  }

  public igniteUplinkProtocolRail(params: {
    turnGenId: number;
    model: string;
    protoLabel: string;
    temperature: number;
    toolCount: number;
    contextTurns: number;
    promptBytes: number;
    mediaCount: number;
  }): void {
    if (params.turnGenId !== this.railTurnGenId) {
      this.resetAmbientProtocolRail(params.turnGenId);
    }
    this.railHandshakeSeeded = true;
    this.railHandshakePhase = true;
    this.railStreamCompleted = false;
    this.railCurrentCps = 74;
    this.railFadedOut = false;
    this.ambientRailEl.classList.add('is-active');

    const handshakeLines = buildUplinkHandshakeRailLines(params).map((entry) => ({
      ...entry,
      isPacketStart: false
    }));
    this.enqueueAmbientBatch(handshakeLines);

    if (!this.railActiveLine && this.mountNextAmbientRailLine() && this.railActiveLine) {
      const active = this.railActiveLine as { textNode: Text; target: string; cursor: number };
      if (active.target.length > 0) {
        active.textNode.appendData(active.target.slice(0, 1));
        active.cursor = 1;
      }
    }
  }

  public pushAmbientProtocolJson(
    payload: unknown,
    dir: 'TX' | 'RX' | 'SYS' = 'RX',
    kind: WiretapPacket['kind'] = 'META'
  ): void {
    if (this.railFadedOut) return;
    this.railHandshakePhase = false;
    this.ambientRailEl.classList.add('is-active');
    const jsonLines = formatAmbientRailJsonLines(payload, {
      dir,
      kind,
      queueDepth: this.railQueue.length
    });
    this.enqueueAmbientBatch(jsonLines);
  }

  public pushAmbientProtocolLine(
    text: string,
    tone: AmbientRailTone = 'header-rx',
    isPacketStart = true
  ): void {
    if (this.railFadedOut) return;
    this.railHandshakePhase = false;
    this.ambientRailEl.classList.add('is-active');
    this.enqueueAmbientLine(text, tone, isPacketStart);
  }

  public markAmbientRailStreamComplete(): void {
    this.railHandshakePhase = false;
    this.railStreamCompleted = true;
  }

  public isAmbientRailDrained(): boolean {
    if (this.railFadedOut) return true;
    if (this.railQueue.length > 0) return false;
    if (this.railActiveLine && this.railActiveLine.cursor < this.railActiveLine.target.length) {
      return false;
    }
    return true;
  }

  public fadeOutAmbientProtocolRail(stopTypingImmediately = false): void {
    this.railFadedOut = true;
    this.ambientRailEl.classList.remove('is-active');
    this.ambientCaretEl.hidden = true;
    this.ambientCaretEl.classList.remove('is-waiting');
    if (stopTypingImmediately) {
      this.railQueue = [];
      this.railActiveLine = null;
      this.railCharAccum = 0;
      this.railHoldSec = 0;
    }
  }

  private queueAmbientProtocolPacket(pkt: WiretapPacket): void {
    if (this.railFadedOut) return;
    if (pkt.dir === 'RX' || pkt.id > 1) {
      this.railHandshakePhase = false;
    }
    this.ambientRailEl.classList.add('is-active');

    const jsonLines = formatAmbientRailPacketLines(pkt, this.railQueue.length);
    this.enqueueAmbientBatch(jsonLines);
  }

  private tickAmbientProtocolRail(dt: number): void {
    if (this.railFadedOut) {
      this.ambientCaretEl.classList.remove('is-waiting');
      if (!this.ambientCaretEl.hidden) {
        this.ambientCaretEl.hidden = true;
      }
      return;
    }

    if (this.turnPresentationActive) {
      this.railTurnElapsedSec += dt;
    }

    const activeRem = this.railActiveLine
      ? Math.max(0, this.railActiveLine.target.length - this.railActiveLine.cursor)
      : 0;
    let queuedChars = activeRem;
    for (const item of this.railQueue) {
      queuedChars += item.text.length;
    }

    if (queuedChars === 0) {
      this.railActiveLine = null;
      if (!this.railStreamCompleted) {
        const lastRow = this.ambientRailLinesEl.lastElementChild;
        if (lastRow) {
          if (this.ambientCaretEl.parentNode !== lastRow) {
            lastRow.appendChild(this.ambientCaretEl);
          }
          this.ambientCaretEl.hidden = false;
          this.ambientCaretEl.classList.add('is-waiting');
        }
      } else {
        this.ambientCaretEl.classList.remove('is-waiting');
        if (!this.ambientCaretEl.hidden) {
          this.ambientCaretEl.hidden = true;
        }
      }
      return;
    }

    this.ambientCaretEl.classList.remove('is-waiting');
    if (this.ambientCaretEl.hidden) {
      this.ambientCaretEl.hidden = false;
    }

    const gearMult = kineticText.getGearMultiplier();
    let desiredCps: number;
    if (this.railHandshakePhase) {
      desiredCps = 74;
    } else if (this.railStreamCompleted) {
      desiredCps = Math.min(440, Math.max(220, queuedChars / 0.65));
    } else if (queuedChars <= 220) {
      desiredCps = 68 + (queuedChars / 220) * 24;
    } else {
      const norm = Math.min(1, (queuedChars - 220) / 1150);
      const gearBoost = gearMult > 1.2 ? 1.16 : 1.0;
      desiredCps = Math.min(480, (92 + norm * 340) * gearBoost);
    }

    this.railCurrentCps += (desiredCps - this.railCurrentCps) * (1 - Math.exp(-10 * dt));

    if (this.railHoldSec > 0) {
      this.railHoldSec -= dt;
      if (this.railHoldSec > 0) {
        return;
      }
      this.railCharAccum += -this.railHoldSec * this.railCurrentCps;
      this.railHoldSec = 0;
    } else {
      this.railCharAccum += dt * this.railCurrentCps;
    }

    this.railCharAccum = Math.min(34, this.railCharAccum);

    while (this.railCharAccum >= 1) {
      if (
        !this.railActiveLine ||
        this.railActiveLine.cursor >= this.railActiveLine.target.length
      ) {
        if (!this.mountNextAmbientRailLine()) {
          this.railCharAccum = 0;
          break;
        }
        if (this.railHoldSec > 0) {
          break;
        }
      }

      const active = this.railActiveLine!;
      const remInLine = active.target.length - active.cursor;
      const stepChars = Math.min(Math.floor(this.railCharAccum), remInLine);
      if (stepChars <= 0) break;

      const slice = active.target.slice(active.cursor, active.cursor + stepChars);
      active.textNode.appendData(slice);
      active.cursor += stepChars;
      this.railCharAccum -= stepChars;

      if (
        active.cursor >= active.target.length &&
        this.railQueue.length > 0 &&
        !this.railQueue[0].isPacketStart &&
        !this.railStreamCompleted &&
        queuedChars < 220
      ) {
        this.railHoldSec = 0.014;
        break;
      }
    }
  }

  public clearWiretapHistory(): void {
    this.podWiretapPackets = [];
    this.podSelectedWireId = null;
    this.selectedPodWireRowEl = null;
    this.activeDirectorTelemetryText = '';
    this.podWiretapPreviewEl.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'cognition-empty';
    empty.textContent = '// Awaiting live wire packets.';
    this.podWiretapPreviewEl.appendChild(empty);
    kineticText.clearElement(this.podInlineWiretapJsonEl);
    this.podInlineWiretapJsonEl.textContent =
      '// Click any packet row above to inspect full raw JSON payload.';
    this.wirePreviewAutoScroll.resume(false);
  }

  public clearTransientFault(): void {
    if (!this.lastSystemCardHtml.includes('fault-banner')) return;
    this.lastSystemCardHtml = '';
    kineticText.clearElement(this.podSystemCardEl);
  }

  public setPhaseRevealWindow(nodeId: OrbitalNodeId, durationSec: number): void {
    kineticText.setAdaptiveRevealWindow(nodeId, durationSec);
  }

  public pushPodWiretapPreview(
    pkt: WiretapPacket,
    opts: { skipJsonReplace?: boolean } = {}
  ): void {
    this.queueAmbientProtocolPacket(pkt);
    if (this.podWiretapPreviewEl.querySelector('.cognition-empty')) {
      this.podWiretapPreviewEl.replaceChildren();
    }
    this.podWiretapPackets.push(pkt);
    while (this.podWiretapPackets.length > 25) {
      this.podWiretapPackets.shift();
    }

    const row = document.createElement('div');
    row.className = 'wiretap-row';
    row.dataset.podPktId = String(pkt.id);
    const left = document.createElement('span');
    left.style.whiteSpace = 'pre-wrap';
    left.style.wordBreak = 'break-all';
    const dirStrong = document.createElement('strong');
    dirStrong.className = `wiretap-row__dir--${pkt.dir}`;
    dirStrong.textContent = pkt.dir;
    const sumSpan = document.createElement('span');
    const rawPreview = (pkt.rawLine || pkt.summary).slice(0, 150);
    sumSpan.textContent = ` #${pkt.id} Δ${pkt.deltaMs}ms │ ${rawPreview}`;
    left.append(dirStrong, sumSpan);

    const right = document.createElement('span');
    right.textContent = `${pkt.bytes}B`;
    row.append(left, right);
    this.podWiretapPreviewEl.appendChild(row);
    while (this.podWiretapPreviewEl.childElementCount > 14) {
      const removed = this.podWiretapPreviewEl.firstElementChild;
      if (removed === this.selectedPodWireRowEl) {
        this.selectedPodWireRowEl = null;
      }
      removed?.remove();
    }
    this.wirePreviewAutoScroll.scheduleScroll();
    if (
      !opts.skipJsonReplace &&
      !this.activeDirectorTelemetryText &&
      !this.telemetryJsonStreamActive &&
      !this.phaseSourceStreaming.has('TELEMETRY') &&
      (!this.turnPresentationActive ||
        this.openNodeId !== 'TELEMETRY' ||
        kineticText.isDone(this.podInlineWiretapJsonEl)) &&
      (this.podSelectedWireId === null || pkt.dir === 'TX' || pkt.kind === 'ERR')
    ) {
      this.podSelectedWireId = pkt.id;
      if (this.selectedPodWireRowEl && this.selectedPodWireRowEl !== row) {
        this.selectedPodWireRowEl.classList.remove('is-selected');
      }
      row.classList.add('is-selected');
      this.selectedPodWireRowEl = row;
      let pretty = pkt.rawJson;
      try {
        pretty = JSON.stringify(JSON.parse(pkt.rawJson), null, 2);
      } catch {
        // preserve raw string if non-JSON
      }
      if (this.openNodeId === 'TELEMETRY' && this.turnPresentationActive) {
        kineticText.streamText(this.podInlineWiretapJsonEl, pretty, {
          showCaret: true,
          profile: 'telemetry',
          phaseKey: 'TELEMETRY',
          onProgress: () => this.wireJsonAutoScroll.scheduleScroll()
        });
      } else {
        kineticText.clearElement(this.podInlineWiretapJsonEl);
        this.podInlineWiretapJsonEl.textContent = pretty;
      }
    }
  }

  private selectLatestPodWiretapPacket(): void {
    if (this.selectedPodWireRowEl?.isConnected) return;

    const latest = this.podWiretapPackets[this.podWiretapPackets.length - 1];
    if (!latest) {
      const empty = document.createElement('div');
      empty.className = 'cognition-empty';
      empty.textContent = '// No Wiretap packets captured for this turn yet.';
      this.podWiretapPreviewEl.replaceChildren(empty);
      kineticText.clearElement(this.podInlineWiretapJsonEl);
      this.podInlineWiretapJsonEl.textContent =
        '// No Wiretap packets captured for this turn yet.';
      return;
    }

    const row = Array.from(
      this.podWiretapPreviewEl.querySelectorAll<HTMLElement>('[data-pod-pkt-id]')
    ).find((candidate) => Number(candidate.dataset.podPktId) === latest.id);
    if (!row) return;

    this.selectedPodWireRowEl?.classList.remove('is-selected');
    row.classList.add('is-selected');
    this.selectedPodWireRowEl = row;
    this.podSelectedWireId = latest.id;
    if (
      !this.activeDirectorTelemetryText &&
      !this.telemetryJsonStreamActive &&
      !this.phaseSourceStreaming.has('TELEMETRY') &&
      kineticText.isDone(this.podInlineWiretapJsonEl)
    ) {
      let pretty = latest.rawJson;
      try {
        pretty = JSON.stringify(JSON.parse(latest.rawJson), null, 2);
      } catch {
        // Keep non-JSON packets readable as received.
      }
      kineticText.clearElement(this.podInlineWiretapJsonEl);
      this.podInlineWiretapJsonEl.textContent = pretty;
    }
  }

  public appendSystemCard(title: string, bodyHtml: string): void {
    const wrapped = `<div class="dossier-sys-card"><strong>${escapeHtml(title)}</strong><div style="margin-top:6px;">${bodyHtml}</div></div>`;
    this.lastSystemCardHtml = wrapped;
    kineticText.clearElement(this.podSystemCardEl);
    kineticText.revealRichHtml(this.podSystemCardEl, wrapped, { showCaret: true });
    this.openPod('TELEMETRY');
    kineticText.morphLabel(this.podNodeBadgeEl, 'SYS_MATRIX');
  }

  public appendFaultBanner(code: string, message: string): void {
    const sysErr = `<div class="fault-banner">[FAULT // ${escapeHtml(code)}] ${escapeHtml(message)}</div>`;
    this.lastSystemCardHtml = sysErr;
    kineticText.clearElement(this.podSystemCardEl);
    kineticText.revealRichHtml(this.podSystemCardEl, sysErr, { showCaret: true });
  }

  public pushScopeImpulse(bytes: number, aggressive = false, deltaMs = 0): void {
    this.scopeImpulse = Math.min(1.6, this.scopeImpulse + 0.28 + Math.min(0.6, bytes / 800));
    this.lastScopePushPerf = performance.now();
    const sampleVal =
      deltaMs > 0
        ? Math.max(12, Math.min(450, deltaMs))
        : Math.max(20, Math.min(380, 28 + Math.round(bytes / 14) + (aggressive ? 55 : 0)));
    this.latencySamples.push(sampleVal);
    if (this.latencySamples.length > 56) this.latencySamples.shift();

    const burst = aggressive ? 3 : 1;
    for (let i = 0; i < burst; i++) {
      if (this.synEdges.length > 0 && this.synPulses.length < 28) {
        const edge = this.synEdges[Math.floor(Math.random() * this.synEdges.length)];
        const flip = Math.random() > 0.5;
        this.synPulses.push({
          from: flip ? edge[1] : edge[0],
          to: flip ? edge[0] : edge[1],
          t: 0,
          speed: aggressive ? 3.4 + Math.random() * 2.2 : 1.6
        });
      }
    }
  }

  private scheduleActivePaneFollow(): void {
    switch (this.openNodeId) {
      case 'COGNITION':
        this.cognitionAutoScroll.scheduleScroll();
        break;
      case 'AGENT_OPS':
        this.agentAutoScroll.scheduleScroll();
        break;
      case 'ARTIFACT_BAY':
        this.artifactAutoScroll.scheduleScroll();
        break;
      case 'MEMORY':
        this.memoryScrollAutoScroll.scheduleScroll();
        break;
      case 'TELEMETRY':
        this.wireJsonAutoScroll.scheduleScroll();
        break;
    }
  }

  private isActivePaneStreaming(nodeId: OrbitalNodeId | null): boolean {
    if (!nodeId) return false;
    if (this.phaseSourceStreaming.has(nodeId)) return true;
    if (!kineticText.isPhaseDone(nodeId)) return true;
    if (nodeId === 'TELEMETRY' && this.telemetryJsonStreamActive) return true;
    if (nodeId === 'MEMORY' && this.memoryLogStreamActive) return true;
    if (nodeId === 'COGNITION' && (this.cogLiveActive || this.demoThoughtStreamActive)) return true;
    if (
      nodeId === 'ARTIFACT_BAY' &&
      (this.liveFenceArtifact !== null || this.activeStreamingArtifactId !== null)
    ) {
      return true;
    }
    return false;
  }

  private resolvePodAnchorCoords(
    nodeId: OrbitalNodeId | null,
    projection: CoreProjectionSnapshot,
    dockSide: 'left' | 'right',
    _isExiting = false
  ): { x: number; y: number } {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    if (nodeId) {
      const callout = projection.callouts.find((c) => c.id === nodeId);
      if (callout && !callout.behind) {
        return { x: callout.x, y: callout.y };
      }
    }
    return {
      x: dockSide === 'left' ? w * 0.73 : w * 0.27,
      y: h * 0.5
    };
  }

  private computeTargetPodOrigin(
    _anchorX: number,
    anchorY: number,
    podW: number,
    podH: number,
    dockSide: 'left' | 'right',
    w: number,
    h: number
  ): { x: number; y: number } {
    const marginX = w <= 820 ? 14 : 56;
    const safeTop = Math.max(58, this.cachedTopBarBottom + 12);
    const safeBottom = Math.max(safeTop + podH + 16, h - (26 + this.cachedCrosshairH + 16));
    const minX = marginX;
    const maxX = Math.max(minX, w - marginX - podW);
    const minY = safeTop;
    const maxY = Math.max(minY, safeBottom - podH);

    let rawX: number;
    let rawY: number;
    if (w <= 820) {
      rawX = 14;
      rawY = anchorY + 24;
    } else {
      const outerMargin = this.focusModeActive
        ? Math.max(44, Math.min(112, Math.round(w * 0.052)))
        : Math.max(76, Math.min(176, Math.round(w * 0.082)));
      rawX = dockSide === 'left' ? outerMargin : w - outerMargin - podW;
      const bandBias = this.activePodZone.endsWith('upper') ? -12 : 12;
      rawY = anchorY - podH * 0.50 + bandBias;
    }
    return {
      x: softClamp(rawX, minX, maxX, 24),
      y: softClamp(rawY, minY, maxY, 28)
    };
  }

  public updateSpatialPodFrame(
    dt: number,
    projection: CoreProjectionSnapshot,
    _state: SystemState
  ): PodSpatialSnapshot {
    const clampedDt = Math.min(dt, 0.05);
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);

    if (this.podInteractionHoldSec > 0 && !this.podPointerDragging) {
      this.podInteractionHoldSec = Math.max(0, this.podInteractionHoldSec - clampedDt);
    }
    if (this.sameSideGlideTimerSec > 0) {
      this.sameSideGlideTimerSec = Math.max(0, this.sameSideGlideTimerSec - clampedDt);
    }

    if (this.pendingBracketPulse) {
      this.pendingBracketPulse = false;
      this.bracketPulseTimer = 0.24;
      this.podEl.classList.add('is-bracket-pulse');
    } else if (this.bracketPulseTimer > 0) {
      this.bracketPulseTimer = Math.max(0, this.bracketPulseTimer - clampedDt);
      if (this.bracketPulseTimer === 0) {
        this.podEl.classList.remove('is-bracket-pulse');
      }
    }

    if (this.bodyAnimState === 'FADE_OUT') {
      this.bodyAnimElapsedSec += clampedDt;
      const u = Math.min(1, this.bodyAnimElapsedSec / 0.14);
      this.bodyCurrentAlpha = 1 - u;
      const offsetY = -5 * u;
      this.podBodyEl.style.opacity = this.bodyCurrentAlpha.toFixed(3);
      this.podBodyEl.style.transform = `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;

      if (u >= 1) {
        const next = this.pendingStageMount;
        this.pendingStageMount = null;
        if (next) {
          this.mountPodStageDomAndContent(next.nodeId, next.zone, next.dockSide, next.source);
          this.updatePodHeightDeterministically({ allowShrink: true });
        }
        this.bodyAnimState = 'FADE_IN';
        this.bodyAnimElapsedSec = 0;
        this.bodyCurrentAlpha = 0;
        this.podBodyEl.style.opacity = '0';
        this.podBodyEl.style.transform = 'translate3d(0, 5px, 0)';
        this.triggerBracketLockPulse();
      }
    } else if (this.bodyAnimState === 'FADE_IN') {
      this.bodyAnimElapsedSec += clampedDt;
      const u = Math.min(1, this.bodyAnimElapsedSec / 0.20);
      const easeOut = 1 - Math.pow(1 - u, 3);
      this.bodyCurrentAlpha = easeOut;
      const offsetY = 5 * (1 - easeOut);
      this.podBodyEl.style.opacity = this.bodyCurrentAlpha.toFixed(3);
      this.podBodyEl.style.transform = `translate3d(0, ${offsetY.toFixed(2)}px, 0)`;

      if (u >= 1) {
        this.resetBodyAnimationImmediate();
      }
    }

    if (this.shellAnimState === 'CLOSED') {
      this.podHoverBlend += (0 - this.podHoverBlend) * (1 - Math.exp(-12 * clampedDt));
      this.interactionPauseBlend += (0 - this.interactionPauseBlend) * (1 - Math.exp(-7 * clampedDt));
      return {
        open: false,
        visible: false,
        tetherActive: false,
        nodeId: null,
        mergedNodeId: null,
        dockSide: 'right',
        rect: { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
        corridorRect: { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
        tetherEdgeX: 0,
        tetherEdgeY: 0,
        hovered: false,
        hoverBlend: this.podHoverBlend,
        interactionPaused: false,
        readingLocked: false,
        readingLockBlend: this.interactionPauseBlend,
        paneStreaming: false
      };
    }

    const podW = this.cachedPodLayoutW > 40 ? this.cachedPodLayoutW : this.resolvePodWidthPx(w);
    const maxPodH = this.computePodMaxHeightPx();
    const minPodH = w <= 820 ? 220 : 236;
    const dockSide: 'left' | 'right' =
      (this.podEl.dataset.dock as 'left' | 'right' | undefined) ?? 'right';

    if (this.shellAnimState === 'CROSS_OUT') {
      this.shellAnimElapsedSec += clampedDt;
      const u = Math.min(1, this.shellAnimElapsedSec / 0.15);
      const easeIn = Math.pow(u, 1.85);
      this.shellCurrentAlpha = Math.max(0, this.exitStartAlpha * (1 - Math.pow(u, 1.35)));
      this.podScaleX = this.exitStartScaleX * (1 - 0.84 * easeIn);
      this.podScaleY = this.exitStartScaleY * (1 - 0.18 * easeIn);

      if (u >= 1) {
        const next = this.pendingStageMount;
        if (next) {
          this.podEl.classList.add('is-height-snap', 'is-sweeping');
          this.podEl.classList.remove('is-shell-exiting');
          this.mountPodStageDomAndContent(next.nodeId, next.zone, next.dockSide, next.source);
          this.updatePodHeightDeterministically({ allowShrink: true, forceWhileTransit: true });
          kineticText.setActivePhase('__POD_TRANSIT__');
          this.sweepMode = 'CROSS_SIDE';
          this.shellAnimState = 'SWEEP_WAIT';
          this.sweepWaitElapsedSec = 0;
          this.shellCurrentAlpha = 0;
          this.podScaleX = 0.12;
          this.podScaleY = 0.80;
        } else {
          this.settleShellToSteady();
        }
      }
    }

    const updatedDockSide: 'left' | 'right' =
      (this.podEl.dataset.dock as 'left' | 'right' | undefined) ?? dockSide;

    if (this.shellAnimState === 'SWEEP_WAIT') {
      this.sweepWaitElapsedSec += clampedDt;
      const nextId = this.pendingStageMount?.nodeId ?? this.openNodeId;
      const nextAnchor = nextId ? projection.callouts.find((c) => c.id === nextId) : null;
      const focusMatched = !projection.focusedNodeId || projection.focusedNodeId === nextId;
      const anchorInForeground = Boolean(
        nextAnchor &&
          !nextAnchor.behind &&
          !nextAnchor.behindCore &&
          (!projection.focusedNodeId || nextAnchor.viewZ < projection.coreViewZ - 0.28) &&
          nextAnchor.x >= 20 &&
          nextAnchor.x <= w - 20 &&
          nextAnchor.y >= 44 &&
          nextAnchor.y <= h - 64
      );
      const cameraArrived =
        w <= 820 || (focusMatched && projection.cameraSettled && anchorInForeground);

      const minBeatSec = this.sweepMode === 'CROSS_SIDE' ? 0.10 : 0.04;
      const safeFallbackReady =
        this.sweepWaitElapsedSec >= 2.6 &&
        (projection.callouts.length === 0 ||
          Boolean(nextAnchor && !nextAnchor.behind && !nextAnchor.behindCore));
      const readyToShootTether =
        (cameraArrived && this.sweepWaitElapsedSec >= minBeatSec) || safeFallbackReady;

      const waitPodH = Math.max(
        minPodH,
        Math.min(maxPodH, this.cachedPodLayoutH > 120 ? this.cachedPodLayoutH : this.targetPodHeightPx)
      );
      const waitAnchorPt = this.resolvePodAnchorCoords(
        nextId ?? null,
        projection,
        updatedDockSide,
        false
      );
      const corridorOrigin = this.computeTargetPodOrigin(
        waitAnchorPt.x,
        waitAnchorPt.y,
        podW,
        waitPodH,
        updatedDockSide,
        w,
        h
      );

      if (readyToShootTether) {
        this.pendingStageMount = null;
        this.lastClosingNodeId = null;
        this.podSpringX = corridorOrigin.x;
        this.podSpringY = corridorOrigin.y;
        this.podVelX.value = 0;
        this.podVelY.value = 0;
        this.podSpringInitialized = true;
        this.podCurrentTiltDeg = w <= 820 ? 0 : updatedDockSide === 'left' ? 2.6 : -2.6;
        this.shellAnimState = 'TETHER_SHOOT';
        this.shellAnimElapsedSec = 0;
        this.shellCurrentAlpha = 0;
        this.podScaleX = 0.12;
        this.podScaleY = 0.80;
        this.podEl.style.opacity = '0';
        this.callbacks.onPodTetherSync?.('lock-now', nextId ?? null, 0);
      } else {
        this.podEl.style.opacity = '0';
        this.podHoverBlend += (0 - this.podHoverBlend) * (1 - Math.exp(-12 * clampedDt));
        this.interactionPauseBlend += (0 - this.interactionPauseBlend) * (1 - Math.exp(-7 * clampedDt));
        return {
          open: Boolean(this.openNodeId),
          visible: false,
          tetherActive: false,
          nodeId: this.openNodeId,
          mergedNodeId: this.openNodeId,
          dockSide: updatedDockSide,
          rect: { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
          corridorRect: {
            left: corridorOrigin.x,
            right: corridorOrigin.x + podW,
            top: corridorOrigin.y,
            bottom: corridorOrigin.y + waitPodH,
            width: podW,
            height: waitPodH
          },
          tetherEdgeX: 0,
          tetherEdgeY: 0,
          hovered: false,
          hoverBlend: this.podHoverBlend,
          interactionPaused: false,
          readingLocked: false,
          readingLockBlend: this.interactionPauseBlend,
          paneStreaming: false
        };
      }
    } else if (this.shellAnimState === 'TETHER_SHOOT') {
      this.shellAnimElapsedSec += clampedDt;
      this.shellCurrentAlpha = 0;
      this.podScaleX = 0.12;
      this.podScaleY = 0.80;
      const trackId = this.openNodeId ?? this.displayedPaneId;
      const tetherLocked = this.callbacks.isPodTetherLocked
        ? this.callbacks.isPodTetherLocked(trackId)
        : this.shellAnimElapsedSec >= 0.16;
      const tetherFallback =
        ((w <= 820 || projection.callouts.length === 0) && this.shellAnimElapsedSec >= 0.24) ||
        this.shellAnimElapsedSec >= 0.45;

      if (tetherLocked || tetherFallback) {
        this.podEl.classList.remove('is-sweeping', 'is-height-snap');
        kineticText.setActivePhase(this.turnPresentationActive && trackId ? trackId : null);
        this.shellAnimState = 'ENTERING';
        this.shellAnimElapsedSec = 0;
        this.triggerBracketLockPulse();
      }
    }

    const isExitingState = this.shellAnimState === 'CROSS_OUT' || this.shellAnimState === 'CLOSING';
    const activeTrackId = isExitingState
      ? (this.lastClosingNodeId ?? this.displayedPaneId ?? this.openNodeId)
      : (this.openNodeId ?? this.displayedPaneId);
    const activePodH = Math.max(
      minPodH,
      Math.min(maxPodH, this.cachedPodLayoutH > 120 ? this.cachedPodLayoutH : this.targetPodHeightPx)
    );
    const anchor = this.resolvePodAnchorCoords(activeTrackId, projection, updatedDockSide, isExitingState);
    const targetOrigin = this.computeTargetPodOrigin(
      anchor.x,
      anchor.y,
      podW,
      activePodH,
      updatedDockSide,
      w,
      h
    );

    if (!this.podSpringInitialized) {
      this.podSpringX = targetOrigin.x;
      this.podSpringY = targetOrigin.y;
      this.podVelX.value = 0;
      this.podVelY.value = 0;
      this.podSpringInitialized = true;
      this.podCurrentTiltDeg = w <= 820 ? 0 : updatedDockSide === 'left' ? 2.6 : -2.6;
    } else {
      const springSmoothTime =
        this.sameSideGlideTimerSec > 0
          ? 0.18
          : this.shellAnimState === 'ENTERING' || this.shellAnimState === 'TETHER_SHOOT'
            ? 0.105
            : 0.115;
      this.podSpringX = smoothDamp1D(
        this.podSpringX,
        targetOrigin.x,
        this.podVelX,
        springSmoothTime,
        clampedDt
      );
      this.podSpringY = smoothDamp1D(
        this.podSpringY,
        targetOrigin.y,
        this.podVelY,
        springSmoothTime,
        clampedDt
      );
    }

    if (this.shellAnimState === 'ENTERING') {
      if (this.shellAnimElapsedSec > 0 && this.podEl.classList.contains('is-height-snap')) {
        this.podEl.classList.remove('is-height-snap');
      }
      this.shellAnimElapsedSec += clampedDt;
      const u = Math.min(1, this.shellAnimElapsedSec / 0.20);
      const easeOut = 1 - Math.pow(1 - u, 3.2);
      this.podScaleX = 0.12 + 0.88 * easeOut;
      this.podScaleY = 0.80 + 0.20 * easeOut;
      this.shellCurrentAlpha = Math.min(1, Math.pow(u, 0.62));

      if (u >= 1) {
        this.settleShellToSteady();
      }
    } else if (this.shellAnimState === 'CLOSING') {
      this.shellAnimElapsedSec += clampedDt;
      const u = Math.min(1, this.shellAnimElapsedSec / 0.15);
      const easeIn = Math.pow(u, 1.85);
      this.shellCurrentAlpha = Math.max(0, this.exitStartAlpha * (1 - Math.pow(u, 1.35)));
      this.podScaleX = this.exitStartScaleX * (1 - 0.84 * easeIn);
      this.podScaleY = this.exitStartScaleY * (1 - 0.18 * easeIn);

      if (u >= 1) {
        this.displayedPaneId = null;
        this.lastClosingNodeId = null;
        this.shellAnimState = 'CLOSED';
        this.shellCurrentAlpha = 0;
        this.podScaleX = 0.12;
        this.podScaleY = 0.80;
        this.podSpringInitialized = false;
        this.podVelX.value = 0;
        this.podVelY.value = 0;
        this.podEl.style.opacity = '';
        this.podEl.style.transform = '';
        this.podEl.classList.remove('is-open', 'is-height-snap', 'is-shell-exiting', 'is-sweeping');
        document.body.classList.remove('has-projection');
        this.callbacks.onPodGlideOffset?.(0);
        this.podHoverBlend = 0;
        this.interactionPauseBlend = 0;
        return {
          open: false,
          visible: false,
          tetherActive: false,
          nodeId: null,
          mergedNodeId: null,
          dockSide: updatedDockSide,
          rect: { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
          corridorRect: { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 },
          tetherEdgeX: 0,
          tetherEdgeY: 0,
          hovered: false,
          hoverBlend: 0,
          interactionPaused: false,
          readingLocked: false,
          readingLockBlend: 0,
          paneStreaming: false
        };
      }
    } else if (this.shellAnimState === 'OPEN_STEADY') {
      this.shellCurrentAlpha = 1;
      this.podScaleX = 1;
      this.podScaleY = 1;
    }

    const canInteract = this.shellAnimState === 'OPEN_STEADY' || this.shellAnimState === 'ENTERING';
    const isHovered = canInteract && (this.podPointerInside || this.podInteractionHoldSec > 0);
    const isPaused = canInteract && this.podInteractionHoldSec > 0;
    this.podHoverBlend += ((isHovered ? 1 : 0) - this.podHoverBlend) * (1 - Math.exp(-12 * clampedDt));
    const pauseDamp = isPaused ? 1 - Math.exp(-14 * clampedDt) : 1 - Math.exp(-7 * clampedDt);
    this.interactionPauseBlend += ((isPaused ? 1 : 0) - this.interactionPauseBlend) * pauseDamp;

    const baseTiltDeg = w <= 820 || this.focusModeActive ? 0 : updatedDockSide === 'left' ? 2.6 : -2.6;
    const targetTiltDeg = baseTiltDeg * (1 - this.podHoverBlend);
    this.podCurrentTiltDeg +=
      (targetTiltDeg - this.podCurrentTiltDeg) * (1 - Math.exp(-14 * clampedDt));

    const originX = w <= 820 ? podW * 0.5 : updatedDockSide === 'left' ? podW : 0;
    const originY = Math.max(38, Math.min(activePodH - 38, anchor.y - this.podSpringY));

    const settledPaused =
      this.interactionPauseBlend > 0.96 &&
      Math.abs(this.podVelX.value) < 0.35 &&
      Math.abs(this.podVelY.value) < 0.35;
    const baseRenderX = settledPaused ? Math.round(this.podSpringX) : this.podSpringX;
    const baseRenderY = settledPaused ? Math.round(this.podSpringY) : this.podSpringY;

    const tiltStr =
      Math.abs(this.podCurrentTiltDeg) < 0.02
        ? '0deg'
        : `${this.podCurrentTiltDeg.toFixed(2)}deg`;
    this.podEl.style.transformOrigin = `${originX.toFixed(1)}px ${originY.toFixed(1)}px`;
    this.podEl.style.transform = `translate3d(${baseRenderX.toFixed(2)}px, ${baseRenderY.toFixed(2)}px, 0) perspective(1100px) rotateY(${tiltStr}) scale3d(${this.podScaleX.toFixed(4)}, ${this.podScaleY.toFixed(4)}, 1)`;

    const drawerCap =
      document.body.classList.contains('has-drawer-open') && updatedDockSide === 'right' ? 0.22 : 1;
    this.podEl.style.opacity = Math.min(Math.max(0, this.shellCurrentAlpha), drawerCap).toFixed(3);

    const effW = podW * this.podScaleX;
    const effH = activePodH * this.podScaleY;
    const effLeft = baseRenderX + originX * (1 - this.podScaleX);
    const effTop = baseRenderY + originY * (1 - this.podScaleY);

    const tetherActive =
      this.shellAnimState === 'TETHER_SHOOT' ||
      this.shellAnimState === 'ENTERING' ||
      this.shellAnimState === 'OPEN_STEADY';
    const mergedNodeId: OrbitalNodeId | null =
      this.openNodeId ?? (isExitingState ? this.lastClosingNodeId : null);

    return {
      open: Boolean(this.openNodeId) && this.shellAnimState !== 'CLOSING',
      visible: this.shellCurrentAlpha > 0.01,
      tetherActive,
      nodeId: this.openNodeId,
      mergedNodeId,
      dockSide: updatedDockSide,
      rect: {
        left: effLeft,
        right: effLeft + effW,
        top: effTop,
        bottom: effTop + effH,
        width: effW,
        height: effH
      },
      corridorRect: {
        left: baseRenderX,
        right: baseRenderX + podW,
        top: baseRenderY,
        bottom: baseRenderY + activePodH,
        width: podW,
        height: activePodH
      },
      tetherEdgeX: baseRenderX + originX,
      tetherEdgeY: baseRenderY + originY,
      hovered: isHovered,
      hoverBlend: this.podHoverBlend,
      interactionPaused: isPaused,
      readingLocked: isPaused,
      readingLockBlend: this.interactionPauseBlend,
      paneStreaming: this.isActivePaneStreaming(this.openNodeId)
    };
  }

  public updateScope(dt: number, state: SystemState): void {
    const clampedDt = Math.min(dt, 0.05);
    const now = performance.now();

    this.tickAmbientProtocolRail(clampedDt);

    if (this.podHeightTransitionSec > 0) {
      this.podHeightTransitionSec = Math.max(0, this.podHeightTransitionSec - clampedDt);
      this.scheduleActivePaneFollow();
    }

    this.scopeElapsed += clampedDt;
    this.scopeImpulse *= Math.exp(-5.5 * clampedDt);

    if (this.cogLiveActive && this.cogStartTime !== null) {
      const sec = ((now - this.cogStartTime) / 1000).toFixed(2).padStart(5, '0');
      const nextText = `T+${sec}s`;
      if (nextText !== this.lastStopwatchText) {
        this.lastStopwatchText = nextText;
        this.stopwatchEl.textContent = nextText;
      }
    }

    if (this.openNodeId !== 'COGNITION') return;

    const isCog =
      state === 'COGNITION_STREAM' || state === 'UPLINK_WAIT' || state === 'UPLINK_INIT';
    const isFault = state === 'FAULT_RECOVERY';
    if (
      this.cogLiveActive ||
      isCog ||
      this.demoThoughtStreamActive ||
      !kineticText.isPhaseDone('COGNITION')
    ) {
      this.scopeSampleAccum += clampedDt;
      if (this.scopeSampleAccum >= 0.055) {
        this.scopeSampleAccum = 0;
        if (now - this.lastScopePushPerf >= 55) {
          const val = Math.max(
            20,
            Math.min(
              380,
              Math.round(52 + this.scopeImpulse * 140 + Math.sin(this.scopeElapsed * 7.2) * 22)
            )
          );
          this.latencySamples.push(val);
          if (this.latencySamples.length > 56) this.latencySamples.shift();
        }
      }
    }
    const strokeHex = isFault
      ? this.paletteFaultHex
      : isCog
        ? this.paletteCognitionHex
        : this.palettePrimaryHex;

    if (this.scopeCtx) {
      const w = this.scopeCanvas.width;
      const h = this.scopeCanvas.height;
      const ctx = this.scopeCtx;
      ctx.clearRect(0, 0, w, h);

      const midY = h * 0.5;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, midY);
      ctx.lineTo(w, midY);
      ctx.stroke();

      ctx.strokeStyle = strokeHex;
      ctx.lineWidth = 1.6;
      ctx.beginPath();

      const isStreaming =
        state === 'COGNITION_STREAM' ||
        state === 'SYNTHESIS_STREAM' ||
        state === 'UPLINK_WAIT' ||
        state === 'UPLINK_INIT';

      for (let x = 0; x <= w; x += 3) {
        const nx = x / w;
        let yOffset = 0;
        if (isStreaming) {
          const amp = (7 + this.scopeImpulse * 11) * Math.sin(nx * Math.PI);
          yOffset =
            Math.sin(nx * 24 + this.scopeElapsed * 14) * amp * 0.55 +
            Math.cos(nx * 52 - this.scopeElapsed * 21) * amp * 0.35;
        } else {
          const beatCursor = (this.scopeElapsed * 0.65) % 1;
          const d = ((nx - beatCursor + 1) % 1) - 0.5;
          const qrs =
            Math.exp(-Math.pow(d * 34, 2)) * -13 +
            Math.exp(-Math.pow((d - 0.025) * 45, 2)) * 11 +
            Math.exp(-Math.pow((d + 0.04) * 28, 2)) * 4;
          const microRipple = Math.sin(nx * 18 + this.scopeElapsed * 3.0) * 1.1;
          yOffset = qrs + microRipple;
        }
        const y = Math.max(3, Math.min(h - 3, midY + yOffset));
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    if (this.synapseCtx) {
      const sw = this.synapseCanvas.width;
      const sh = this.synapseCanvas.height;
      const sctx = this.synapseCtx;
      sctx.clearRect(0, 0, sw, sh);

      if (this.synPulses.length === 0 && Math.random() < (isCog ? 0.45 : 0.04)) {
        const edge = this.synEdges[Math.floor(Math.random() * this.synEdges.length)];
        if (edge) {
          this.synPulses.push({ from: edge[0], to: edge[1], t: 0, speed: isCog ? 3.2 : 1.1 });
        }
      }

      sctx.strokeStyle = strokeHex;
      sctx.globalAlpha = 0.22;
      sctx.lineWidth = 1;
      for (const [a, b] of this.synEdges) {
        sctx.beginPath();
        sctx.moveTo(this.synNodes[a].x, this.synNodes[a].y);
        sctx.lineTo(this.synNodes[b].x, this.synNodes[b].y);
        sctx.stroke();
      }

      for (let i = this.synPulses.length - 1; i >= 0; i--) {
        const p = this.synPulses[i];
        p.t += clampedDt * p.speed;
        const nA = this.synNodes[p.from];
        const nB = this.synNodes[p.to];
        const px = nA.x + (nB.x - nA.x) * Math.min(1, p.t);
        const py = nA.y + (nB.y - nA.y) * Math.min(1, p.t);

        sctx.globalAlpha = 0.95;
        sctx.fillStyle = '#ffffff';
        sctx.beginPath();
        sctx.arc(px, py, 2.1, 0, Math.PI * 2);
        sctx.fill();

        if (p.t >= 1) {
          nB.energy = 1.0;
          this.synPulses.splice(i, 1);
        }
      }

      for (const n of this.synNodes) {
        n.energy = Math.max(0.25, n.energy - clampedDt * 2.4);
        sctx.globalAlpha = n.energy;
        sctx.fillStyle = strokeHex;
        sctx.beginPath();
        sctx.arc(n.x, n.y, n.energy > 0.6 ? 2.6 : 1.7, 0, Math.PI * 2);
        sctx.fill();
      }

      if (this.latencySamples.length > 1) {
        sctx.globalAlpha = 0.86;
        sctx.strokeStyle = strokeHex;
        sctx.lineWidth = 1.25;
        sctx.beginPath();
        this.latencySamples.forEach((latency, index) => {
          const x = (index / Math.max(1, this.latencySamples.length - 1)) * (sw - 4) + 2;
          const normalized = Math.min(1, latency / 450);
          const y = sh - 2 - normalized * (sh * 0.58);
          if (index === 0) sctx.moveTo(x, y);
          else sctx.lineTo(x, y);
        });
        sctx.stroke();
      }
      sctx.globalAlpha = 1;
    }
  }
}
