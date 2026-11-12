import { CoreProjectionSnapshot } from '../gl/NeuralCoreScene';
import { audioEngine } from '../services/audio-engine';
import { OrbitalNodeId, SystemState, ThemeId } from '../types/protocol';
import { resolveNodeLabels } from '../utils/theme-workspace';
import { formatRollingMicroWindow, KineticProfile, kineticText } from './kinetic-text';
import { PodSpatialSnapshot } from './readout-view';

interface SparkParticle {
  kind: 'KEYSTROKE' | 'PHASE_STREAM' | 'ORBITAL';
  colorVariant: 'primary' | 'cognition' | 'ok' | 'white';
  label: string;
  sx: number;
  sy: number;
  cx: number;
  cy: number;
  ex: number;
  ey: number;
  t: number;
  duration: number;
  onArrive?: () => void;
}

interface SonarPingWave {
  t: number;
  duration: number;
  cx: number;
  cy: number;
}

export interface VisorFxCallbacks {
  onBootTriggerCore: () => void;
  onKeystrokeSparkImpact: () => void;
  onInterrogateSelection: (selectedText: string) => void;
  onOrbitalNodeClick: (nodeId: OrbitalNodeId) => void;
  onQuickOpenArtifact: () => void;
}

export interface OrbitalNodeStatusPatch {
  status?: string;
  detail?: string;
  cognitionActive?: boolean;
  toolActive?: boolean;
  artifactReady?: boolean;
  instant?: boolean;
}

export interface TelemetrySnapshotForCallouts {
  state: SystemState;
  httpStatus: number;
  modelVersion: string;
  promptTokens: number;
  thoughtsTokens: number;
  outputTokens: number;
  sigBytes: number;
  sigPreview: string;
  ttfbMs: number;
  lastDeltaMs: number;
  tokPerSec: number;
  overchargeLevel: number;
  zoomRatio: number;
}

interface OrbitalNodeDom {
  anchor: HTMLElement;
  btn: HTMLButtonElement;
  titleEl: HTMLElement;
  statusEl: HTMLElement;
  detailEl: HTMLElement;
  microWrapEl: HTMLElement;
  microStreamEl: HTMLElement;
  leader: SVGPolylineElement;
  pinDot: SVGCircleElement;
  cornerDot: SVGCircleElement;
  x: number;
  y: number;
  anchorX: number;
  anchorY: number;
  btnW: number;
  btnH: number;
  finalScale: number;
  depthScale: number;
  camDist: number;
  viewZ: number;
  depthNorm: number;
  occlusion: number;
  behindCore: boolean;
  zIndex: number;
  displayAlpha: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

const ORBITAL_NODE_DEFS: Array<{
  id: OrbitalNodeId;
  code: string;
  title: string;
  defaultStatus: string;
  defaultDetail: string;
}> = [
  {
    id: 'COGNITION',
    code: '01',
    title: '01 // COGNITION',
    defaultStatus: 'IDLE',
    defaultDetail: 'AWAITING STREAM'
  },
  {
    id: 'AGENT_OPS',
    code: '02',
    title: '02 // AGENT_OPS',
    defaultStatus: 'ARMED',
    defaultDetail: '5 TOOLS READY'
  },
  {
    id: 'ARTIFACT_BAY',
    code: '03',
    title: '03 // ARTIFACT_BAY',
    defaultStatus: 'EMPTY',
    defaultDetail: '0 STAGED'
  },
  {
    id: 'MEMORY',
    code: '04',
    title: '04 // MEMORY',
    defaultStatus: 'VAULT',
    defaultDetail: '0 TURNS STORED'
  },
  {
    id: 'TELEMETRY',
    code: '05',
    title: '05 // TELEMETRY',
    defaultStatus: 'IDLE',
    defaultDetail: 'PIPE // STANDBY'
  }
];

function smoothstep01(val: number, edge0: number, edge1: number): number {
  const span = edge1 - edge0;
  if (Math.abs(span) < 1e-6) return val >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (val - edge0) / span));
  return t * t * (3 - 2 * t);
}

function evalSegmentBoxDistSq(
  px: number,
  py: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): number {
  const dx = Math.max(0, Math.abs(px - cx) - rx);
  const dy = Math.max(0, Math.abs(py - cy) - ry);
  return dx * dx + dy * dy;
}

function segmentBoxClearancePx(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let bestSq = Math.min(
    evalSegmentBoxDistSq(x1, y1, cx, cy, rx, ry),
    evalSegmentBoxDistSq(x2, y2, cx, cy, rx, ry)
  );
  if (lenSq < 1e-4) return Math.sqrt(bestSq);

  if (Math.abs(dx) > 1e-4) {
    const tL = (cx - rx - x1) / dx;
    if (tL > 0 && tL < 1) {
      bestSq = Math.min(bestSq, evalSegmentBoxDistSq(x1 + tL * dx, y1 + tL * dy, cx, cy, rx, ry));
    }
    const tR = (cx + rx - x1) / dx;
    if (tR > 0 && tR < 1) {
      bestSq = Math.min(bestSq, evalSegmentBoxDistSq(x1 + tR * dx, y1 + tR * dy, cx, cy, rx, ry));
    }
  }
  if (Math.abs(dy) > 1e-4) {
    const tT = (cy - ry - y1) / dy;
    if (tT > 0 && tT < 1) {
      bestSq = Math.min(bestSq, evalSegmentBoxDistSq(x1 + tT * dx, y1 + tT * dy, cx, cy, rx, ry));
    }
    const tB = (cy + ry - y1) / dy;
    if (tB > 0 && tB < 1) {
      bestSq = Math.min(bestSq, evalSegmentBoxDistSq(x1 + tB * dx, y1 + tB * dy, cx, cy, rx, ry));
    }
  }

  for (let s = 0; s < 4; s++) {
    const bx = s & 1 ? cx + rx : cx - rx;
    const by = s & 2 ? cy + ry : cy - ry;
    const tProj = Math.max(0, Math.min(1, ((bx - x1) * dx + (by - y1) * dy) / lenSq));
    bestSq = Math.min(
      bestSq,
      evalSegmentBoxDistSq(x1 + tProj * dx, y1 + tProj * dy, cx, cy, rx, ry)
    );
  }
  return Math.sqrt(bestSq);
}

export class VisorFxController {
  private callbacks: VisorFxCallbacks;

  // Head-Tracking Peripherals
  private azimuthTrack = document.getElementById('azimuth-track')!;
  private azimuthReadout = document.getElementById('azimuth-readout')!;
  private pitchTrackLeft = document.getElementById('pitch-track-left')!;
  private pitchTrackRight = document.getElementById('pitch-track-right')!;
  private reticleCoordsEl = document.getElementById('reticle-coords')!;
  private zoomReadoutEl = document.getElementById('zoom-readout')!;

  private ptrX = window.innerWidth * 0.5;
  private ptrY = window.innerHeight * 0.5;
  private smoothPtrX = this.ptrX;
  private smoothPtrY = this.ptrY;

  // Interactive Orbital Satellite Nodes & Inspector Pod Tether
  private tetherSvg = document.getElementById('tether-svg') as unknown as SVGSVGElement;
  private orbitalLayer = document.getElementById('orbital-nodes-layer')!;
  private nodeMap = new Map<OrbitalNodeId, OrbitalNodeDom>();
  private quickArtifactBtn!: HTMLButtonElement;
  private tetherPodGlowPath!: SVGPathElement;
  private tetherPodPath!: SVGPathElement;
  private tetherPulseStreak!: SVGPolylineElement;
  private tetherPulseBead!: SVGCircleElement;
  private tetherPodDot!: SVGCircleElement;
  private tetherPodEndDot!: SVGCircleElement;
  private visorFrameArcsEl = document.querySelector('.visor-frame-arcs') as SVGSVGElement | null;
  private visorPerimeterEl = document.querySelector('.visor-perimeter') as HTMLElement | null;
  private parallaxX = 0;
  private parallaxY = 0;
  private tetherActivityLevel = 0;
  private tetherPulseCursor = 0;
  private tetherPacketImpulse = 0;

  private activePodNodeId: OrbitalNodeId | null = null;
  private prevActivePodNodeId: OrbitalNodeId | null = null;
  private mergedPodNodeId: OrbitalNodeId | null = null;
  private lockedTetherNodeId: OrbitalNodeId | null = null;
  private autoBloomNodeId: OrbitalNodeId | null = null;
  private lockedBrakeNodeId: OrbitalNodeId | null = null;
  private currentBrakeFactor = 1.0;
  private floatPhase = 0;

  // Laser SVG Tether Retract & Lock-On Choreography
  private tetherPhase: 'HIDDEN' | 'RETRACTING' | 'SHOOTING' | 'LOCKED' = 'HIDDEN';
  private tetherPhaseElapsed = 0;
  private tetherRetractDurationSec = 0.12;
  private tetherShootDurationSec = 0.155;
  private retractFromNodeId: OrbitalNodeId | null = null;
  private tetherPendingLockNode: OrbitalNodeId | null = null;
  private tetherWaitForAnchor = false;
  private lastTetherDrawFrac = 0;
  private retractStartFrac = 1;
  private lastTetherGeom = {
    srcX: 0,
    srcY: 0,
    elbowX: 0,
    podEdgeX: 0,
    podEdgeY: 0,
    valid: false
  };

  // Unified 2D FX Canvas
  private fxCanvas = document.getElementById('fx-overlay-canvas') as HTMLCanvasElement;
  private fxCtx: CanvasRenderingContext2D | null;
  private lastTelNodeUpdatePerf = 0;
  private lastNodeStatusPerf = new Map<OrbitalNodeId, number>();
  private directNodeTextEls = new WeakSet<HTMLElement>();
  private lastTelStatus = '';
  private lastTelDetail = '';
  private sparks: SparkParticle[] = [];
  private sonars: SonarPingWave[] = [];
  private pingTimer: number | null = null;
  private coreX = window.innerWidth * 0.5;
  private coreY = window.innerHeight * 0.5;
  private viewportW = Math.max(1, window.innerWidth);
  private viewportH = Math.max(1, window.innerHeight);

  // Cached satellite card dimensions & palette colors (zero forced reflow / getComputedStyle in RAF)
  private layoutObserver: ResizeObserver | null = null;
  private currentTheme: ThemeId = 'OBSIDIAN_ARC';
  private lastMemoryTurnCount = 0;
  private lastMemorySessionCount = 0;
  private accentHex = '#00f0ff';
  private cogHex = '#38bdf8';
  private okHex = '#22d3ee';

  // Cold-Boot Overlay
  private bootOverlay = document.getElementById('cold-boot-overlay')!;
  private bootDiags = document.getElementById('boot-diag-list')!;
  private bootTimers: number[] = [];
  private bootRunning = false;

  // Tactile Text Interrogate
  private deepScanPill = document.getElementById('deep-scan-pill') as HTMLButtonElement;
  private selectedTextBuffer = '';

  constructor(callbacks: VisorFxCallbacks) {
    this.callbacks = callbacks;
    this.fxCtx = this.fxCanvas.getContext('2d');

    this.buildCompassAndLadders();
    this.buildOrbitalNodes();
    this.initLayoutObservers();
    this.resizeFxCanvas();
    this.bindEvents();
  }

  private initLayoutObservers(): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.layoutObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const target = entry.target as HTMLElement;
        const nodeId = target.dataset.nodeId as OrbitalNodeId | undefined;
        if (nodeId) {
          const dom = this.nodeMap.get(nodeId);
          if (dom && entry.contentRect.width > 0) {
            dom.btnW = Math.max(206, entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width);
            dom.btnH = Math.max(38, entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height);
          }
        }
      }
    });
    this.nodeMap.forEach((dom) => this.layoutObserver?.observe(dom.btn));
  }

  public setPaletteColors(accentHex: string, cogHex: string, okHex: string): void {
    this.accentHex = accentHex;
    this.cogHex = cogHex;
    this.okHex = okHex;
  }

  public setThemePresentation(theme: ThemeId): void {
    this.currentTheme = theme;
    const labels = resolveNodeLabels(theme);
    this.nodeMap.forEach((dom, id) => {
      const nextTitle = labels[id].cardTitle;
      if (dom.titleEl.textContent !== nextTitle) {
        dom.titleEl.textContent = nextTitle;
      }
      if (
        dom.statusEl.textContent === 'IDLE' ||
        dom.statusEl.textContent === 'ARMED' ||
        dom.statusEl.textContent === 'EMPTY' ||
        dom.statusEl.textContent === 'VAULT' ||
        dom.statusEl.textContent === 'Siap' ||
        dom.statusEl.textContent === 'Kosong' ||
        dom.statusEl.textContent === 'Arsip' ||
        dom.statusEl.textContent === 'Normal'
      ) {
        this.writeNodeTextDirect(dom.statusEl, labels[id].defaultStatus);
        this.writeNodeTextDirect(dom.detailEl, labels[id].defaultDetail);
      }
    });
    this.setMemoryTurnCount(this.lastMemoryTurnCount, this.lastMemorySessionCount);
    if (!this.quickArtifactBtn.hidden) {
      this.setArtifactQuickVisible(
        true,
        theme === 'CLASSROOM' ? '[BUKA HASIL KARYA]' : '[OPEN ARTIFACT]'
      );
    }
  }

  public syncTetherChoreography(
    event: 'retract-and-lock' | 'retract-only' | 'lock-now',
    nodeId: OrbitalNodeId | null,
    _glideOffsetPx = 0
  ): void {
    if (event === 'retract-and-lock') {
      this.retractFromNodeId = this.lockedTetherNodeId ?? this.prevActivePodNodeId ?? this.activePodNodeId;
      this.tetherRetractDurationSec = 0.12;
      this.tetherShootDurationSec = 0.155;
      if (this.lastTetherGeom.valid && this.tetherPhase !== 'HIDDEN') {
        this.retractStartFrac =
          this.tetherPhase === 'LOCKED' ? 1 : Math.max(0.05, this.lastTetherDrawFrac);
        this.tetherPhase = 'RETRACTING';
        this.tetherPhaseElapsed = 0;
        this.tetherPendingLockNode = nodeId;
        this.tetherWaitForAnchor = false;
      } else if (nodeId) {
        this.activePodNodeId = nodeId;
        this.retractFromNodeId = null;
        this.tetherPhase = 'SHOOTING';
        this.tetherPhaseElapsed = 0;
        this.tetherPendingLockNode = null;
        this.tetherWaitForAnchor = false;
      }
      return;
    }

    if (event === 'retract-only') {
      this.retractFromNodeId = this.lockedTetherNodeId ?? this.prevActivePodNodeId ?? this.activePodNodeId;
      this.tetherRetractDurationSec = 0.14;
      this.tetherPendingLockNode = nodeId;
      this.tetherWaitForAnchor = true;
      if (this.lastTetherGeom.valid && this.tetherPhase !== 'HIDDEN') {
        this.retractStartFrac =
          this.tetherPhase === 'LOCKED' ? 1 : Math.max(0.05, this.lastTetherDrawFrac);
        this.tetherPhase = 'RETRACTING';
        this.tetherPhaseElapsed = 0;
      } else {
        this.tetherPhase = 'HIDDEN';
        this.lastTetherDrawFrac = 0;
        this.tetherPhaseElapsed = 0;
      }
      return;
    }

    this.activePodNodeId = nodeId;
    this.retractFromNodeId = null;
    this.tetherShootDurationSec = 0.155;
    this.tetherPendingLockNode = null;
    this.tetherWaitForAnchor = false;
    this.tetherPhase = nodeId ? 'SHOOTING' : 'HIDDEN';
    if (!nodeId) {
      this.lastTetherDrawFrac = 0;
    }
    this.tetherPhaseElapsed = 0;
  }

  public isTetherLockedFor(nodeId: OrbitalNodeId | null): boolean {
    return Boolean(
      nodeId &&
        this.tetherPhase === 'LOCKED' &&
        this.lockedTetherNodeId === nodeId &&
        this.lastTetherGeom.valid
    );
  }

  public getNodeVisualRect(
    id: OrbitalNodeId | null
  ): { left: number; top: number; width: number; height: number } | null {
    if (!id || id === this.mergedPodNodeId) return null;
    const dom = this.nodeMap.get(id);
    if (!dom) return null;
    const width = dom.btnW * dom.finalScale;
    const height = dom.btnH * dom.finalScale;
    const cardCenterY = dom.y - 26 + dom.btnH * 0.5;
    return {
      left: dom.x - width * 0.5,
      top: cardCenterY - height * 0.5,
      width,
      height
    };
  }

  private buildCompassAndLadders(): void {
    const azFrag = document.createDocumentFragment();
    for (let deg = -135; deg <= 495; deg += 15) {
      const norm = ((deg % 360) + 360) % 360;
      const tick = document.createElement('span');
      const card =
        norm === 0 ? 'N' : norm === 90 ? 'E' : norm === 180 ? 'S' : norm === 270 ? 'W' : '';
      tick.className = `azimuth-tick${card ? ' is-cardinal' : ''}`;
      tick.textContent = card || String(norm).padStart(3, '0');
      azFrag.appendChild(tick);
    }
    this.azimuthTrack.replaceChildren(azFrag);

    const buildLadder = (host: HTMLElement) => {
      const frag = document.createDocumentFragment();
      for (let pitch = 45; pitch >= -45; pitch -= 5) {
        const rung = document.createElement('div');
        rung.className = 'pitch-rung';
        rung.textContent = `${pitch >= 0 ? '+' : ''}${pitch}`;
        frag.appendChild(rung);
      }
      host.replaceChildren(frag);
    };
    buildLadder(this.pitchTrackLeft);
    buildLadder(this.pitchTrackRight);
  }

  private buildOrbitalNodes(): void {
    const createSvgEl = <K extends keyof SVGElementTagNameMap>(tag: K): SVGElementTagNameMap[K] =>
      document.createElementNS(SVG_NS, tag);

    ORBITAL_NODE_DEFS.forEach((def) => {
      const anchor = document.createElement('div');
      anchor.className = 'orbital-node-anchor';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'orbital-node';
      btn.dataset.nodeId = def.id;
      btn.setAttribute('data-tactile', 'true');

      const top = document.createElement('div');
      top.className = 'orbital-node__top';

      const titleEl = document.createElement('span');
      titleEl.className = 'orbital-node__title';
      titleEl.textContent = def.title;

      const statusEl = document.createElement('span');
      statusEl.className = 'orbital-node__status';
      statusEl.textContent = def.defaultStatus;

      top.append(titleEl, statusEl);

      const detailEl = document.createElement('div');
      detailEl.className = 'orbital-node__detail';
      detailEl.textContent = def.defaultDetail;

      const microWrapEl = document.createElement('div');
      microWrapEl.className = 'orbital-node__micro';
      const microInnerEl = document.createElement('div');
      microInnerEl.className = 'orbital-node__micro-inner';
      const microBarEl = document.createElement('div');
      microBarEl.className = 'orbital-node__micro-bar';
      const microStreamEl = document.createElement('div');
      microStreamEl.className = 'orbital-node__micro-stream';
      microInnerEl.append(microBarEl, microStreamEl);
      microWrapEl.appendChild(microInnerEl);

      btn.append(top, detailEl, microWrapEl);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        audioEngine.unlock();
        audioEngine.playClickPulse();
        this.callbacks.onOrbitalNodeClick(def.id);
      });

      anchor.appendChild(btn);

      if (def.id === 'ARTIFACT_BAY') {
        this.quickArtifactBtn = document.createElement('button');
        this.quickArtifactBtn.type = 'button';
        this.quickArtifactBtn.id = 'btn-open-artifact-quick';
        this.quickArtifactBtn.className = 'orbital-quick-btn';
        this.quickArtifactBtn.setAttribute('data-tactile', 'true');
        this.quickArtifactBtn.textContent = '[OPEN ARTIFACT]';
        this.quickArtifactBtn.hidden = true;
        this.quickArtifactBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          audioEngine.unlock();
          audioEngine.playClickPulse();
          this.callbacks.onQuickOpenArtifact();
        });
        anchor.appendChild(this.quickArtifactBtn);
      }

      this.orbitalLayer.appendChild(anchor);

      const leader = createSvgEl('polyline');
      leader.setAttribute('class', 'callout-leader');
      const pinDot = createSvgEl('circle');
      pinDot.setAttribute('class', 'callout-pinpoint');
      pinDot.setAttribute('r', '2.2');
      const cornerDot = createSvgEl('circle');
      cornerDot.setAttribute('class', 'callout-corner-dot');
      cornerDot.setAttribute('r', '1.5');
      this.tetherSvg.append(leader, pinDot, cornerDot);

      this.nodeMap.set(def.id, {
        anchor,
        btn,
        titleEl,
        statusEl,
        detailEl,
        microWrapEl,
        microStreamEl,
        leader,
        pinDot,
        cornerDot,
        x: window.innerWidth * 0.5,
        y: window.innerHeight * 0.4,
        anchorX: window.innerWidth * 0.5,
        anchorY: window.innerHeight * 0.4,
        btnW: 206,
        btnH: 40,
        finalScale: 1.0,
        depthScale: 1.0,
        camDist: 5.15,
        viewZ: 5.15,
        depthNorm: 0,
        occlusion: 0,
        behindCore: false,
        zIndex: 16,
        displayAlpha: 1.0
      });
    });

    this.tetherPodGlowPath = createSvgEl('path');
    this.tetherPodGlowPath.setAttribute('class', 'tether-glow');
    this.tetherPodPath = createSvgEl('path');
    this.tetherPodPath.setAttribute('class', 'tether-line');
    this.tetherPulseStreak = createSvgEl('polyline');
    this.tetherPulseStreak.setAttribute('class', 'tether-pulse-streak');
    this.tetherPulseStreak.setAttribute('opacity', '0');
    this.tetherPulseBead = createSvgEl('circle');
    this.tetherPulseBead.setAttribute('class', 'tether-pulse-bead');
    this.tetherPulseBead.setAttribute('r', '2.8');
    this.tetherPulseBead.setAttribute('opacity', '0');
    this.tetherPodDot = createSvgEl('circle');
    this.tetherPodDot.setAttribute('class', 'tether-node');
    this.tetherPodDot.setAttribute('r', '4');
    this.tetherPodEndDot = createSvgEl('circle');
    this.tetherPodEndDot.setAttribute('class', 'tether-node');
    this.tetherPodEndDot.setAttribute('r', '3.5');
    this.tetherSvg.append(
      this.tetherPodGlowPath,
      this.tetherPodPath,
      this.tetherPulseStreak,
      this.tetherPulseBead,
      this.tetherPodDot,
      this.tetherPodEndDot
    );
  }

  private bindEvents(): void {
    window.addEventListener(
      'pointermove',
      (e) => {
        this.ptrX = e.clientX;
        this.ptrY = e.clientY;
      },
      { passive: true }
    );

    window.addEventListener('resize', () => {
      this.resizeFxCanvas();
    });

    // Tactile Text Interrogate ([⊕ DEEP_SCAN]) across Inspector Pod & Rolling Teleprompter
    document.addEventListener('mouseup', (e) => {
      if ((e.target as HTMLElement | null)?.closest('#deep-scan-pill')) return;
      window.setTimeout(() => this.evaluateTextSelection(), 10);
    });
    document.addEventListener('keyup', () => {
      this.evaluateTextSelection();
    });

    this.deepScanPill.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });

    this.deepScanPill.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.selectedTextBuffer) return;
      const text = this.selectedTextBuffer;
      this.hideDeepScanPill();
      window.getSelection()?.removeAllRanges();
      audioEngine.playClickPulse();
      this.callbacks.onInterrogateSelection(text);
    });

    // Cold-Boot click skip
    this.bootOverlay.addEventListener('click', () => {
      this.skipColdBoot();
    });
  }

  public setActivePodNode(nodeId: OrbitalNodeId | null): void {
    if (this.activePodNodeId !== nodeId) {
      this.prevActivePodNodeId = this.activePodNodeId;
    }
    this.activePodNodeId = nodeId;
    this.nodeMap.forEach((dom, id) => {
      dom.btn.classList.toggle('is-open', id === nodeId);
    });
    if (!nodeId) {
      this.hideDeepScanPill();
    }
  }

  public getLockedBrakeNodeId(): OrbitalNodeId | null {
    return this.lockedBrakeNodeId;
  }

  public getAutoBloomNodeId(): OrbitalNodeId | null {
    return this.autoBloomNodeId;
  }

  public getNodeDepthScale(id: OrbitalNodeId): number {
    return this.nodeMap.get(id)?.depthScale ?? 1.0;
  }

  public setAutoBloomNode(
    nodeId: OrbitalNodeId | null,
    _initialMicroText?: string,
    _profile: KineticProfile = 'prose'
  ): void {
    this.autoBloomNodeId = nodeId;
    this.nodeMap.forEach((dom, id) => {
      const active = id === nodeId;
      dom.btn.classList.toggle('is-auto-bloomed', active);
      dom.anchor.classList.toggle('is-auto-bloomed', active);
    });
  }

  public setSatelliteMicroText(
    nodeId: OrbitalNodeId,
    text: string,
    profile: KineticProfile = 'prose'
  ): void {
    const dom = this.nodeMap.get(nodeId);
    if (!dom) return;
    const normalized = text.replace(/\n{3,}/g, '\n\n').trim();
    kineticText.streamText(dom.microStreamEl, normalized, {
      showCaret: true,
      profile,
      transformDisplay: (sliced) => formatRollingMicroWindow(sliced, 6, 52)
    });
  }

  public isSatelliteStreamDone(nodeId: OrbitalNodeId): boolean {
    const dom = this.nodeMap.get(nodeId);
    if (!dom) return true;
    return kineticText.isDone(dom.microStreamEl);
  }

  public forceCompleteSatelliteStream(nodeId: OrbitalNodeId): void {
    const dom = this.nodeMap.get(nodeId);
    if (!dom) return;
    kineticText.forceCompleteElement(dom.microStreamEl);
  }

  public getNodePanX(target: OrbitalNodeId | 'CORE'): number {
    const w = Math.max(1, window.innerWidth);
    const coords = this.getEndpointCoords(target);
    return Math.max(-0.85, Math.min(0.85, (coords.x / w) * 2 - 1));
  }

  public getSpatialDiagnostics(): {
    zOrder: OrbitalNodeId[];
    occludedNodes: OrbitalNodeId[];
    positions: Record<string, { x: number; y: number; camDist: number; occlusion: number; zIndex: number }>;
  } {
    const items = Array.from(this.nodeMap.entries());
    const zOrder = [...items]
      .sort((a, b) => a[1].viewZ - b[1].viewZ)
      .map(([id]) => id);
    const occludedNodes = items
      .filter(([, dom]) => dom.behindCore || dom.occlusion >= 0.25)
      .map(([id]) => id);
    const positions: Record<
      string,
      { x: number; y: number; camDist: number; occlusion: number; zIndex: number }
    > = {};
    for (const [id, dom] of items) {
      positions[id] = {
        x: Math.round(dom.x),
        y: Math.round(dom.y),
        camDist: Number(dom.camDist.toFixed(2)),
        occlusion: Number(dom.occlusion.toFixed(2)),
        zIndex: dom.zIndex
      };
    }
    return { zOrder, occludedNodes, positions };
  }

  private writeNodeTextDirect(el: HTMLElement, text: string): void {
    const first = el.firstChild;
    if (!this.directNodeTextEls.has(el) || el.childNodes.length !== 1 || first?.nodeType !== Node.TEXT_NODE) {
      kineticText.clearElement(el);
      el.appendChild(document.createTextNode(text));
      this.directNodeTextEls.add(el);
      return;
    }
    const textNode = first as Text;
    if (textNode.data !== text) {
      textNode.data = text;
    }
  }

  public setNodeStatus(id: OrbitalNodeId, patch: OrbitalNodeStatusPatch): void {
    const dom = this.nodeMap.get(id);
    if (!dom) return;
    const nowPerf = performance.now();
    const prevPerf = this.lastNodeStatusPerf.get(id) ?? 0;
    const useInstant = Boolean(
      patch.instant ||
        patch.cognitionActive ||
        patch.toolActive ||
        this.autoBloomNodeId !== null ||
        nowPerf - prevPerf < 360
    );

    if (patch.status !== undefined) {
      this.lastNodeStatusPerf.set(id, nowPerf);
      if (useInstant) {
        this.writeNodeTextDirect(dom.statusEl, patch.status);
      } else {
        this.directNodeTextEls.delete(dom.statusEl);
        kineticText.morphLabel(dom.statusEl, patch.status);
      }
    }
    if (patch.detail !== undefined) {
      this.lastNodeStatusPerf.set(id, nowPerf);
      if (useInstant) {
        this.writeNodeTextDirect(dom.detailEl, patch.detail);
      } else {
        this.directNodeTextEls.delete(dom.detailEl);
        kineticText.morphLabel(dom.detailEl, patch.detail);
      }
    }
    if (patch.cognitionActive !== undefined) {
      dom.btn.classList.toggle('is-cognition-active', patch.cognitionActive);
    }
    if (patch.toolActive !== undefined) {
      dom.btn.classList.toggle('is-tool-active', patch.toolActive);
    }
    if (patch.artifactReady !== undefined) {
      dom.btn.classList.toggle('is-artifact-ready', patch.artifactReady);
    }
  }

  public setMemoryTurnCount(turnCount: number, sessionCount: number): void {
    const count = Math.max(0, Math.floor(turnCount));
    const sessions = Math.max(0, Math.floor(sessionCount));
    this.lastMemoryTurnCount = count;
    this.lastMemorySessionCount = sessions;
    if (this.currentTheme === 'CLASSROOM') {
      this.setNodeStatus('MEMORY', {
        status: `${count}`,
        detail: `${count} catatan · ${sessions} sesi`
      });
      return;
    }
    this.setNodeStatus('MEMORY', {
      status: `${count}T`,
      detail: `${count} TURNS · ${sessions} SES`
    });
  }

  public setArtifactQuickVisible(visible: boolean, label = '[OPEN ARTIFACT]'): void {
    this.quickArtifactBtn.hidden = !visible;
    kineticText.morphLabel(this.quickArtifactBtn, label);
  }

  private getEndpointCoords(target: OrbitalNodeId | 'CORE'): { x: number; y: number } {
    if (target === 'CORE') return { x: this.coreX, y: this.coreY };
    const node = this.nodeMap.get(target);
    if (!node) return { x: this.coreX, y: this.coreY };
    if (target === this.mergedPodNodeId) {
      return { x: node.anchorX, y: node.anchorY };
    }
    return { x: node.x, y: node.y };
  }

  public spawnOrbitalPulse(
    from: OrbitalNodeId | 'CORE',
    to: OrbitalNodeId | 'CORE',
    variant: 'cognition' | 'tool' | 'compile' | 'accent' = 'accent'
  ): void {
    if (this.activePodNodeId && (from === this.activePodNodeId || to === this.activePodNodeId)) {
      this.tetherPacketImpulse = Math.min(1.4, this.tetherPacketImpulse + 0.65);
    }
    const src = this.getEndpointCoords(from);
    const dst = this.getEndpointCoords(to);
    const colorVariant: SparkParticle['colorVariant'] =
      variant === 'cognition'
        ? 'cognition'
        : variant === 'compile' || variant === 'tool'
          ? 'ok'
          : 'primary';

    const count = 1;
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 18;
      this.sparks.push({
        kind: 'ORBITAL',
        colorVariant,
        label: '',
        sx: src.x,
        sy: src.y,
        cx: (src.x + dst.x) * 0.5 + spread,
        cy: (src.y + dst.y) * 0.5 - 14 + spread * 0.35,
        ex: dst.x,
        ey: dst.y,
        t: 0,
        duration: 0.24
      });
    }
  }

  private resizeFxCanvas(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.viewportW = w;
    this.viewportH = h;
    this.fxCanvas.width = Math.floor(w * dpr);
    this.fxCanvas.height = Math.floor(h * dpr);
    if (this.fxCtx) {
      this.fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  public spawnKeystrokeSpark(charLabel: string, startX: number, startY: number): void {
    const hex = charLabel.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
    const arcLift = -55 - Math.random() * 55;
    this.sparks.push({
      kind: 'KEYSTROKE',
      colorVariant: 'white',
      label: `${charLabel.trim() || '·'}·${hex}`,
      sx: startX,
      sy: startY,
      cx: (startX + this.coreX) * 0.5 + (Math.random() - 0.5) * 90,
      cy: Math.min(startY, this.coreY) + arcLift,
      ex: this.coreX,
      ey: this.coreY,
      t: 0,
      duration: 0.34,
      onArrive: () => this.callbacks.onKeystrokeSparkImpact()
    });
  }

  public spawnPhaseLockStream(): void {
    const dst = this.getEndpointCoords('COGNITION');
    for (let i = 0; i < 18; i++) {
      const spreadY = (Math.random() - 0.5) * 110;
      this.sparks.push({
        kind: 'PHASE_STREAM',
        colorVariant: 'primary',
        label: '',
        sx: this.coreX + (Math.random() - 0.5) * 28,
        sy: this.coreY + (Math.random() - 0.5) * 28,
        cx: (this.coreX + dst.x) * 0.5,
        cy: this.coreY + spreadY,
        ex: dst.x,
        ey: dst.y,
        t: -i * 0.014,
        duration: 0.38 + Math.random() * 0.12
      });
    }
  }

  public triggerSonarPing(): void {
    audioEngine.unlock();
    audioEngine.playSonarPing();
    this.sonars.push({
      t: 0,
      duration: 1.25,
      cx: this.coreX,
      cy: this.coreY
    });
    this.nodeMap.forEach(({ btn }) => btn.classList.add('is-pinged'));
    if (this.pingTimer !== null) window.clearTimeout(this.pingTimer);
    this.pingTimer = window.setTimeout(() => {
      this.nodeMap.forEach(({ btn }) => btn.classList.remove('is-pinged'));
    }, 1150);
  }

  public isColdBootRunning(): boolean {
    return this.bootRunning;
  }

  public runColdBoot(): void {
    this.clearBootTimers();
    this.bootRunning = true;
    this.bootDiags.replaceChildren();
    this.bootOverlay.classList.add('is-active');
    this.callbacks.onBootTriggerCore();
    audioEngine.playColdBoot();

    const lines = [
      '01 // SYS_KERNEL: MK-85 LIVING ORBITAL AGENT',
      '02 // WEBGL2_REACTOR: DARK-CORE FRESNEL CONTAINMENT',
      '03 // AGENT_LOOP: 5 AUTONOMOUS TOOLS ARMED',
      '04 // VISOR_HUD: CALIBRATION COMPLETE [READY]'
    ];

    lines.forEach((line, idx) => {
      const t = window.setTimeout(() => {
        const div = document.createElement('div');
        div.textContent = line;
        this.bootDiags.appendChild(div);
      }, 180 + idx * 310);
      this.bootTimers.push(t);
    });

    const endT = window.setTimeout(() => {
      this.skipColdBoot();
    }, 1780);
    this.bootTimers.push(endT);
  }

  public skipColdBoot(): void {
    if (!this.bootRunning) return;
    this.clearBootTimers();
    this.bootRunning = false;
    this.bootOverlay.classList.remove('is-active');
  }

  private clearBootTimers(): void {
    this.bootTimers.forEach((id) => window.clearTimeout(id));
    this.bootTimers = [];
  }

  private evaluateTextSelection(): void {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      this.hideDeepScanPill();
      return;
    }
    const text = sel.toString().trim();
    if (text.length < 3) {
      this.hideDeepScanPill();
      return;
    }
    const range = sel.getRangeAt(0);
    const podResp = document.getElementById('pod-response');
    const artifactEl = document.getElementById('artifact-viewer');
    const inTarget =
      Boolean(this.activePodNodeId) &&
      ((podResp && podResp.contains(range.commonAncestorContainer)) ||
        (artifactEl && artifactEl.contains(range.commonAncestorContainer)));
    if (!inTarget) {
      this.hideDeepScanPill();
      return;
    }

    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      this.hideDeepScanPill();
      return;
    }

    this.selectedTextBuffer = text.slice(0, 600);
    const x = Math.max(20, Math.min(window.innerWidth - 140, rect.left + rect.width * 0.5 - 56));
    const y = Math.max(60, rect.top - 34);
    this.deepScanPill.style.left = `${x.toFixed(0)}px`;
    this.deepScanPill.style.top = `${y.toFixed(0)}px`;
    this.deepScanPill.classList.add('is-visible');
  }

  private hideDeepScanPill(): void {
    this.selectedTextBuffer = '';
    this.deepScanPill.classList.remove('is-visible');
  }

  /**
   * Data-coupled tether packet impulse (visual ticker superseded by bottom-left 4-line JSON Protocol Rail)
   */
  public pushWireTickerFrame(_compactText?: string): void {
    this.tetherPacketImpulse = Math.min(1.4, this.tetherPacketImpulse + 0.55);
  }

  /**
   * Unified 60fps RAF Update: Visor Parallax + Safe Orbital Corridor + Z-Depth Sort + Magnetic Brake + Data-Coupled Tether
   * Returns magnetic brake factor (0.15..1.0) for NeuralCoreScene orbital slow-down.
   */
  public updateFrame(
    dt: number,
    projection: CoreProjectionSnapshot,
    telemetry: TelemetrySnapshotForCallouts,
    podSnap: PodSpatialSnapshot
  ): number {
    const clampedDt = Math.min(dt, 0.05);
    const w = this.viewportW;
    const h = this.viewportH;
    this.coreX = projection.coreX;
    this.coreY = projection.coreY;

    // 1. Head-Tracking Azimuth Compass, Pitch Ladders & Layered Visor Mouse Parallax (4-8px, easing to 0 on Pod hover)
    const ptrRate = 1 - Math.exp(-12 * clampedDt);
    this.smoothPtrX += (this.ptrX - this.smoothPtrX) * ptrRate;
    this.smoothPtrY += (this.ptrY - this.smoothPtrY) * ptrRate;

    const nx = (this.smoothPtrX / Math.max(1, w)) * 2 - 1;
    const ny = (this.smoothPtrY / Math.max(1, h)) * 2 - 1;

    const parallaxScale =
      (w > 820 ? 1 : 0) * (1 - 0.55 * podSnap.hoverBlend) * (1 - podSnap.readingLockBlend);
    const targetParallaxX = -nx * 5.8 * parallaxScale;
    const targetParallaxY = -ny * 4.6 * parallaxScale;
    this.parallaxX += (targetParallaxX - this.parallaxX) * ptrRate;
    this.parallaxY += (targetParallaxY - this.parallaxY) * ptrRate;

    if (this.visorFrameArcsEl) {
      this.visorFrameArcsEl.style.transform = `translate3d(${(this.parallaxX * 1.25).toFixed(2)}px, ${(this.parallaxY * 1.25).toFixed(2)}px, 0)`;
    }
    if (this.visorPerimeterEl) {
      this.visorPerimeterEl.style.transform = `translate3d(${(this.parallaxX * 0.72).toFixed(2)}px, ${(this.parallaxY * 0.65).toFixed(2)}px, 0)`;
    }

    const heading =
      ((((projection.camAzimuthRad * 180) / Math.PI + nx * 3.5) % 360) + 360) % 360;
    const dirTag =
      heading < 22.5 || heading >= 337.5
        ? 'N'
        : heading < 67.5
          ? 'NE'
          : heading < 112.5
            ? 'E'
            : heading < 157.5
              ? 'SE'
              : heading < 202.5
                ? 'S'
                : heading < 247.5
                  ? 'SW'
                  : heading < 292.5
                    ? 'W'
                    : 'NW';
    this.azimuthReadout.textContent = `HDG ${String(Math.round(heading)).padStart(3, '0')}° ${dirTag}`;
    const compassOffsetPx = Math.min(220, w * 0.28) - (285 + heading * 2.0);
    this.azimuthTrack.style.transform = `translate3d(${compassOffsetPx.toFixed(1)}px, 0, 0)`;

    const pitchShift = Math.max(
      -72,
      Math.min(72, ((projection.camElevRad * 180) / Math.PI) * 3.2 - ny * 4.5)
    );
    const pitchTx = `translate3d(0, ${pitchShift.toFixed(1)}px, 0)`;
    this.pitchTrackLeft.style.transform = pitchTx;
    this.pitchTrackRight.style.transform = pitchTx;

    this.reticleCoordsEl.textContent = `X:${String(Math.round(this.ptrX)).padStart(4, '0')} Y:${String(Math.round(this.ptrY)).padStart(4, '0')}`;
    this.zoomReadoutEl.textContent = `ZM:${telemetry.zoomRatio.toFixed(2)}x`;

    // Live TELEMETRY satellite status (throttled morph so 60 CPS completes smoothly)
    const nowPerf = performance.now();
    const telStatus =
      telemetry.overchargeLevel > 0.15
        ? `OC ${Math.round(telemetry.overchargeLevel * 100)}%`
        : telemetry.httpStatus === -1
          ? 'UPLINK'
          : telemetry.httpStatus === 0 && telemetry.state === 'FAULT_RECOVERY'
            ? 'ERR'
            : telemetry.httpStatus > 0
              ? `${telemetry.httpStatus}`
              : 'IDLE';
    const telDetail =
      telemetry.ttfbMs > 0
        ? `${telemetry.ttfbMs}ms · ${telemetry.tokPerSec.toFixed(1)}t/s · ${telemetry.modelVersion.replace('gemini-', 'g')}`
        : telemetry.tokPerSec > 0
          ? `--ms · ${telemetry.tokPerSec.toFixed(1)}t/s · ${telemetry.modelVersion.replace('gemini-', 'g')}`
          : telemetry.sigBytes > 0
            ? `SIG ${telemetry.sigBytes}B // ${telemetry.sigPreview}`
            : `${telemetry.modelVersion} · Δ${telemetry.lastDeltaMs}ms`;

    const urgentTelChange =
      telStatus !== this.lastTelStatus &&
      (telStatus === 'UPLINK' || telStatus === '200' || telStatus === 'IDLE' || telStatus === 'ERR');
    const numericTickOnly = telStatus === this.lastTelStatus && this.lastTelStatus !== '';
    if (
      (telStatus !== this.lastTelStatus || telDetail !== this.lastTelDetail) &&
      (urgentTelChange || nowPerf - this.lastTelNodeUpdatePerf >= 240)
    ) {
      this.lastTelNodeUpdatePerf = nowPerf;
      this.lastTelStatus = telStatus;
      this.lastTelDetail = telDetail;
      this.setNodeStatus('TELEMETRY', {
        status: telStatus,
        detail: telDetail,
        instant: numericTickOnly
      });
    }

    // 2. True 3D World-Projected Orbital Layout + Camera-Space Z-Sort + Analytical Pod AABB + Magnetic Brake
    this.floatPhase +=
      clampedDt *
      this.currentBrakeFactor *
      (1 - 0.55 * podSnap.hoverBlend) *
      (1 - podSnap.readingLockBlend);
    const podOpen = podSnap.open;
    const podVisible = podSnap.visible && podSnap.rect.width > 40;
    const podRect = podVisible ? podSnap.rect : null;
    const mergedNodeId = podSnap.mergedNodeId;
    this.mergedPodNodeId = mergedNodeId;

    const projMap = new Map(projection.callouts.map((pc) => [pc.id, pc]));
    const scaleRate = 1 - Math.exp(-14 * clampedDt);

    const ids = ORBITAL_NODE_DEFS.map((d) => d.id);
    const coords = ids.map((id, idx) => {
      const dom = this.nodeMap.get(id)!;
      const anchor3D = projMap.get(id);
      const rawScale = anchor3D?.depthScale ?? 1.0;
      const rawDist = anchor3D?.camDist ?? 5.15;
      const rawViewZ = anchor3D?.viewZ ?? 5.15;
      const rawDepthNorm = anchor3D?.depthNorm ?? 0;
      const rawOcclusion = anchor3D?.occlusion ?? 0;

      dom.depthScale += (rawScale - dom.depthScale) * scaleRate;
      dom.camDist += (rawDist - dom.camDist) * scaleRate;
      dom.viewZ += (rawViewZ - dom.viewZ) * scaleRate;
      dom.depthNorm += (rawDepthNorm - dom.depthNorm) * scaleRate;
      dom.occlusion += (rawOcclusion - dom.occlusion) * scaleRate;
      dom.behindCore = anchor3D?.behindCore ?? false;
      dom.anchorX = anchor3D ? anchor3D.x : projection.coreX;
      dom.anchorY = anchor3D ? anchor3D.y : projection.coreY;

      const depthWeight = (dom.depthNorm + 1) * 0.5;
      const pxFactor = 0.35 + depthWeight * 0.65;
      const baseX = (anchor3D ? anchor3D.x : projection.coreX) + this.parallaxX * pxFactor;
      const baseY = (anchor3D ? anchor3D.y : projection.coreY) + this.parallaxY * pxFactor;
      const dxCore = baseX - projection.coreX;
      const dyCore = baseY - projection.coreY;
      const distCore = Math.hypot(dxCore, dyCore);
      const outY = distCore > 1 ? dyCore / distCore : -1;

      const isFocused = id === this.autoBloomNodeId || id === this.activePodNodeId;
      const hasQuickBtn = id === 'ARTIFACT_BAY' && !this.quickArtifactBtn.hidden;
      const sideSign = dxCore >= -4 ? 1 : -1;
      const rawHalfW = Math.max(103, dom.btnW * 0.5) * dom.depthScale;
      const rawHalfH = Math.max(hasQuickBtn ? 38 : 26, dom.btnH * 0.5) * dom.depthScale;
      const floatY = Math.sin(this.floatPhase * 1.1 + idx * 1.37) * 3.0;

      const targetX = baseX + sideSign * (rawHalfW + 18);
      const targetY = baseY + outY * 10 + floatY;

      const halfW = rawHalfW + 12;
      const halfH = rawHalfH + 10;

      return {
        id,
        dom,
        x: targetX,
        y: targetY,
        camDist: dom.camDist,
        viewZ: dom.viewZ,
        occlusion: dom.occlusion,
        focused: isFocused,
        halfW,
        halfH
      };
    });

    const coreX = projection.coreX;
    const coreY = projection.coreY;
    const coreKeepOutR = podOpen
      ? Math.min(projection.heartRadiusPx + 14, h * 0.25)
      : Math.max(88, projection.heartRadiusPx * 1.38) + 14;

    const getCardBounds = (c: (typeof coords)[number]) => {
      const activeMinX = Math.max(16, c.halfW + 14);
      const activeMaxX = Math.max(activeMinX + 4, w - 16 - c.halfW);
      const lowBoundY = Math.max(92, c.halfH + 56);
      const highBoundY = Math.max(lowBoundY + 24, h - 118 - c.halfH);
      return { activeMinX, activeMaxX, lowBoundY, highBoundY };
    };

    const overlapsCoreKeepOut = (c: (typeof coords)[number]): boolean => {
      const vx = c.x - coreX;
      const vy = c.y - coreY;
      const nearDx = Math.max(0, Math.abs(vx) - c.halfW);
      const nearDy = Math.max(0, Math.abs(vy) - c.halfH);
      const edgeDist = Math.hypot(nearDx, nearDy);
      const centerDist = Math.hypot(vx, vy);
      const minCenterDist = coreKeepOutR + Math.min(c.halfW, c.halfH) * 0.72;
      return (
        edgeDist < coreKeepOutR ||
        (Math.abs(vx) < coreKeepOutR + c.halfW &&
          Math.abs(vy) < coreKeepOutR + c.halfH &&
          centerDist < minCenterDist)
      );
    };

    const overlapsPodRect = (c: (typeof coords)[number]): boolean => {
      if (!podRect) return false;
      const padX = 16;
      const padY = 14;
      return (
        c.x + c.halfW + padX > podRect.left &&
        c.x - c.halfW - padX < podRect.right &&
        c.y + c.halfH + padY > podRect.top &&
        c.y - c.halfH - padY < podRect.bottom
      );
    };

    const deflectOffPodRect = (c: (typeof coords)[number]): void => {
      if (!podRect || !overlapsPodRect(c)) return;
      const padX = 16;
      const padY = 14;
      const { activeMinX, activeMaxX, lowBoundY, highBoundY } = getCardBounds(c);
      const pushLeft = podRect.left - c.halfW - padX;
      const pushRight = podRect.right + c.halfW + padX;
      const pushAbove = podRect.top - c.halfH - padY;
      const pushBelow = podRect.bottom + c.halfH + padY;

      const candidates: Array<{ x: number; y: number; cost: number }> = [];
      if (pushLeft >= activeMinX) {
        candidates.push({ x: pushLeft, y: c.y, cost: Math.abs(pushLeft - c.x) });
      }
      if (pushRight <= activeMaxX) {
        candidates.push({ x: pushRight, y: c.y, cost: Math.abs(pushRight - c.x) });
      }
      if (pushAbove >= lowBoundY) {
        candidates.push({ x: c.x, y: pushAbove, cost: Math.abs(pushAbove - c.y) + 8 });
      }
      if (pushBelow <= highBoundY) {
        candidates.push({ x: c.x, y: pushBelow, cost: Math.abs(pushBelow - c.y) + 8 });
      }
      if (candidates.length === 0) return;

      for (const cand of candidates) {
        const px = c.x;
        const py = c.y;
        c.x = cand.x;
        c.y = cand.y;
        if (overlapsCoreKeepOut(c)) cand.cost += 12000;
        c.x = px;
        c.y = py;
      }
      candidates.sort((a, b) => a.cost - b.cost);
      c.x = candidates[0].x;
      c.y = candidates[0].y;
    };

    const priorityId =
      this.autoBloomNodeId && this.autoBloomNodeId !== mergedNodeId ? this.autoBloomNodeId : null;
    const priorityCard = priorityId ? coords.find((item) => item.id === priorityId) ?? null : null;

    // Pre-compute active tether corridor for non-active card deflection
    let tetherCorridor: {
      srcX: number;
      srcY: number;
      elbowX: number;
      podEdgeX: number;
      podEdgeY: number;
    } | null = null;
    if (podVisible && podSnap.tetherActive && podSnap.nodeId && podRect) {
      const tAnchor = projMap.get(podSnap.nodeId);
      const tCard = coords.find((item) => item.id === podSnap.nodeId);
      const srcX = tAnchor && !tAnchor.behind ? tAnchor.x : (tCard?.x ?? coreX);
      const srcY = tAnchor && !tAnchor.behind ? tAnchor.y : (tCard?.y ?? coreY);
      const podEdgeX = podSnap.tetherEdgeX;
      const podEdgeY = podSnap.tetherEdgeY;
      const elbowX = srcX + (podEdgeX - srcX) * 0.58;
      tetherCorridor = { srcX, srcY, elbowX, podEdgeX, podEdgeY };
    }

    const segmentOverlapsBox = (
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      cx: number,
      cy: number,
      rx: number,
      ry: number
    ): { hit: boolean; segYMin: number; segYMax: number } => {
      const boxMinX = cx - rx;
      const boxMaxX = cx + rx;
      const minSegX = Math.min(x1, x2);
      const maxSegX = Math.max(x1, x2);
      if (boxMaxX < minSegX || boxMinX > maxSegX) {
        return { hit: false, segYMin: 0, segYMax: 0 };
      }
      let segYMin: number;
      let segYMax: number;
      if (Math.abs(x2 - x1) < 0.5) {
        segYMin = Math.min(y1, y2);
        segYMax = Math.max(y1, y2);
      } else {
        const ovX0 = Math.max(minSegX, boxMinX);
        const ovX1 = Math.min(maxSegX, boxMaxX);
        const t0 = (ovX0 - x1) / (x2 - x1);
        const t1 = (ovX1 - x1) / (x2 - x1);
        const ya = y1 + t0 * (y2 - y1);
        const yb = y1 + t1 * (y2 - y1);
        segYMin = Math.min(ya, yb);
        segYMax = Math.max(ya, yb);
      }
      const hit = cy - ry < segYMax && cy + ry > segYMin;
      return { hit, segYMin, segYMax };
    };

    const overlapsTetherCorridor = (c: (typeof coords)[number]): boolean => {
      if (!tetherCorridor || c.id === this.activePodNodeId || c.id === mergedNodeId) return false;
      const rx = c.halfW + 14;
      const ry = c.halfH + 14;
      return (
        segmentOverlapsBox(
          tetherCorridor.srcX,
          tetherCorridor.srcY,
          tetherCorridor.elbowX,
          tetherCorridor.podEdgeY,
          c.x,
          c.y,
          rx,
          ry
        ).hit ||
        segmentOverlapsBox(
          tetherCorridor.elbowX,
          tetherCorridor.podEdgeY,
          tetherCorridor.podEdgeX,
          tetherCorridor.podEdgeY,
          c.x,
          c.y,
          rx,
          ry
        ).hit
      );
    };

    const deflectOffTetherSegment = (
      c: (typeof coords)[number],
      x1: number,
      y1: number,
      x2: number,
      y2: number
    ) => {
      const rx = c.halfW + 14;
      const ry = c.halfH + 14;
      const ov = segmentOverlapsBox(x1, y1, x2, y2, c.x, c.y, rx, ry);
      if (!ov.hit) return;
      const { lowBoundY, highBoundY } = getCardBounds(c);
      const aboveY = ov.segYMin - ry - 4;
      const belowY = ov.segYMax + ry + 4;
      const canAbove = aboveY >= lowBoundY;
      const canBelow = belowY <= highBoundY;
      if (canAbove && canBelow) {
        c.y = Math.abs(aboveY - c.y) <= Math.abs(belowY - c.y) ? aboveY : belowY;
      } else if (canAbove) {
        c.y = aboveY;
      } else if (canBelow) {
        c.y = belowY;
      } else {
        c.y = c.y <= (ov.segYMin + ov.segYMax) * 0.5 ? lowBoundY : highBoundY;
      }
    };

    // 8-Pass Priority Layout Solver: Pinpoint Uncover -> Tether Corridor -> Card-vs-Card AABB -> Core Keep-Out
    for (let pass = 0; pass < 8; pass++) {
      if (pass < 3) {
        for (const c of coords) {
          if (c.id === mergedNodeId) continue;
          const anchor3D = projMap.get(c.id);
          if (!anchor3D || anchor3D.behind) continue;
          const dxPin = c.x - anchor3D.x;
          const dyPin = c.y - anchor3D.y;
          if (Math.abs(dxPin) < c.halfW + 10 && Math.abs(dyPin) < c.halfH + 10) {
            const { activeMinX, activeMaxX, lowBoundY, highBoundY } = getCardBounds(c);
            const rightCandidate = anchor3D.x + c.halfW + 16;
            const leftCandidate = anchor3D.x - (c.halfW + 16);
            if (dxPin >= 0 && rightCandidate <= activeMaxX) {
              c.x = rightCandidate;
            } else if (dxPin < 0 && leftCandidate >= activeMinX) {
              c.x = leftCandidate;
            } else if (rightCandidate <= activeMaxX) {
              c.x = rightCandidate;
            } else if (leftCandidate >= activeMinX) {
              c.x = leftCandidate;
            } else {
              const aboveY = anchor3D.y - (c.halfH + 18);
              const belowY = anchor3D.y + (c.halfH + 18);
              c.y = aboveY >= lowBoundY ? aboveY : Math.min(highBoundY, belowY);
            }
          }
        }
      }

      if (!podOpen && tetherCorridor) {
        for (const c of coords) {
          if (c.id === this.activePodNodeId || c.id === mergedNodeId) continue;
          deflectOffTetherSegment(
            c,
            tetherCorridor.srcX,
            tetherCorridor.srcY,
            tetherCorridor.elbowX,
            tetherCorridor.podEdgeY
          );
          deflectOffTetherSegment(
            c,
            tetherCorridor.elbowX,
            tetherCorridor.podEdgeY,
            tetherCorridor.podEdgeX,
            tetherCorridor.podEdgeY
          );
        }
      }

      for (let i = 0; i < coords.length; i++) {
        for (let j = i + 1; j < coords.length; j++) {
          const a = coords[i];
          const b = coords[j];
          if (a.id === mergedNodeId || b.id === mergedNodeId) continue;
          const aIsPriority = a.id === priorityId;
          const bIsPriority = b.id === priorityId;
          const depthDiff = Math.abs(a.camDist - b.camDist);
          const hasOccluded = a.occlusion > 0.42 || b.occlusion > 0.42;
          if (!podOpen && !aIsPriority && !bIsPriority && depthDiff > 1.25 && hasOccluded) {
            continue;
          }

          const padX = 16;
          const padY = 14;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const reqX = a.halfW + b.halfW + padX;
          const reqY = a.halfH + b.halfH + padY;
          const overlapX = reqX - Math.abs(dx);
          const overlapY = reqY - Math.abs(dy);
          if (overlapX > 0 && overlapY > 0) {
            const weightA = aIsPriority
              ? 0
              : bIsPriority
                ? 1
                : a.focused
                  ? 0.15
                  : b.focused
                    ? 0.85
                    : 0.5;
            const weightB = 1 - weightA;

            const boundsA = getCardBounds(a);
            const boundsB = getCardBounds(b);
            let useVertical = overlapY <= overlapX * 1.35 || podOpen;
            let dirY = dy !== 0 ? (dy > 0 ? 1 : -1) : a.camDist <= b.camDist ? -1 : 1;

            if (aIsPriority) {
              const candDown = a.y + reqY <= boundsB.highBoundY;
              const candUp = a.y - reqY >= boundsB.lowBoundY;
              if (dirY > 0 && !candDown && candUp) dirY = -1;
              else if (dirY < 0 && !candUp && candDown) dirY = 1;
              else if (!candDown && !candUp) useVertical = false;
            } else if (bIsPriority) {
              const candUp = b.y - reqY >= boundsA.lowBoundY;
              const candDown = b.y + reqY <= boundsA.highBoundY;
              if (dirY > 0 && !candUp && candDown) dirY = -1;
              else if (dirY < 0 && !candDown && candUp) dirY = 1;
              else if (!candUp && !candDown) useVertical = false;
            }

            if (useVertical) {
              const push = Math.min(84, overlapY * 0.94) * dirY;
              a.y -= push * weightA;
              b.y += push * weightB;
            } else {
              const dirX = dx !== 0 ? (dx > 0 ? 1 : -1) : -1;
              const push = Math.min(68, overlapX * 0.88) * dirX;
              a.x -= push * weightA;
              b.x += push * weightB;
            }
          }
        }
      }

      for (let idx = 0; idx < coords.length; idx++) {
        const c = coords[idx];
        if (c.id === mergedNodeId) continue;
        if (!podOpen || c.id === priorityId) {
          deflectOffPodRect(c);
          const vx = c.x - coreX;
          const vy = c.y - coreY;
          const nearDx = Math.max(0, Math.abs(vx) - c.halfW);
          const nearDy = Math.max(0, Math.abs(vy) - c.halfH);
          const edgeDist = Math.hypot(nearDx, nearDy);
          const centerDist = Math.hypot(vx, vy);
          const minCenterDist = coreKeepOutR + Math.min(c.halfW, c.halfH) * 0.72;
          if (overlapsCoreKeepOut(c)) {
            const angle = centerDist > 0.5 ? Math.atan2(vy, vx) : (idx * Math.PI * 2) / coords.length;
            const gapNeeded = Math.max(coreKeepOutR - edgeDist, minCenterDist - centerDist);
            const step = Math.min(52, Math.max(4, gapNeeded * 0.68));
            c.x += Math.cos(angle) * step;
            c.y += Math.sin(angle) * step;
          }
          deflectOffPodRect(c);
        }
        const { activeMinX, activeMaxX, lowBoundY, highBoundY } = getCardBounds(c);
        c.x = Math.max(activeMinX, Math.min(activeMaxX, c.x));
        c.y = Math.max(lowBoundY, Math.min(highBoundY, c.y));
      }
    }

    // Final post-clamp Core sphere keep-out slide (avoids priorityCard AABB & active tether corridor)
    const overlapsPriorityCard = (c: (typeof coords)[number]): boolean => {
      if (!priorityCard || c.id === priorityCard.id || c.id === mergedNodeId) return false;
      return (
        Math.abs(c.x - priorityCard.x) < c.halfW + priorityCard.halfW + 16 &&
        Math.abs(c.y - priorityCard.y) < c.halfH + priorityCard.halfH + 14
      );
    };

    for (const c of coords) {
      if (c.id === mergedNodeId || (podOpen && c.id !== priorityId) || !overlapsCoreKeepOut(c)) {
        continue;
      }
      const { activeMinX, activeMaxX, lowBoundY, highBoundY } = getCardBounds(c);
      const vx = c.x - coreX;
      const vy = c.y - coreY;
      const dxBox = Math.max(0, Math.abs(vx) - c.halfW);
      const dyBox = Math.max(0, Math.abs(vy) - c.halfH);
      const reqDxBox = Math.sqrt(Math.max(0, coreKeepOutR * coreKeepOutR - dyBox * dyBox));
      const reqDyBox = Math.sqrt(Math.max(0, coreKeepOutR * coreKeepOutR - dxBox * dxBox));

      const candidates: Array<{ x: number; y: number; cost: number }> = [];
      const candRight = coreX + Math.max(reqDxBox + c.halfW, coreKeepOutR * 0.85) + 4;
      const candLeft = coreX - Math.max(reqDxBox + c.halfW, coreKeepOutR * 0.85) - 4;
      const candBelow = coreY + reqDyBox + c.halfH + 4;
      const candAbove = coreY - (reqDyBox + c.halfH + 4);

      if (candRight <= activeMaxX) {
        candidates.push({ x: candRight, y: c.y, cost: Math.abs(candRight - c.x) });
      }
      if (candLeft >= activeMinX) {
        candidates.push({ x: candLeft, y: c.y, cost: Math.abs(candLeft - c.x) });
      }
      if (candAbove >= lowBoundY) {
        candidates.push({ x: c.x, y: candAbove, cost: Math.abs(candAbove - c.y) });
      }
      if (candBelow <= highBoundY) {
        candidates.push({ x: c.x, y: candBelow, cost: Math.abs(candBelow - c.y) });
      }
      if (priorityCard && c.id !== priorityCard.id) {
        const safeAbovePri = priorityCard.y - (priorityCard.halfH + c.halfH + 16);
        const safeBelowPri = priorityCard.y + (priorityCard.halfH + c.halfH + 16);
        if (safeAbovePri >= lowBoundY) {
          candidates.push({ x: c.x, y: safeAbovePri, cost: Math.abs(safeAbovePri - c.y) + 24 });
        }
        if (safeBelowPri <= highBoundY) {
          candidates.push({ x: c.x, y: safeBelowPri, cost: Math.abs(safeBelowPri - c.y) + 24 });
        }
      }

      for (const cand of candidates) {
        const prevX = c.x;
        const prevY = c.y;
        c.x = cand.x;
        c.y = cand.y;
        const coreClear = !overlapsCoreKeepOut(c);
        const priClear = !overlapsPriorityCard(c);
        const tetherClear = !overlapsTetherCorridor(c);
        const podClear = !overlapsPodRect(c);
        c.x = prevX;
        c.y = prevY;
        if (!coreClear) cand.cost += 20000;
        if (!podClear) cand.cost += 14000;
        if (!priClear) cand.cost += 10000;
        if (!tetherClear) cand.cost += 6000;
      }

      candidates.sort((a, b) => a.cost - b.cost);
      if (candidates.length > 0 && candidates[0].cost < 20000) {
        c.x = candidates[0].x;
        c.y = candidates[0].y;
      } else {
        c.y = vy <= 0 ? lowBoundY : highBoundY;
        c.x = Math.max(activeMinX, Math.min(activeMaxX, c.x));
      }
    }

    // Final non-priority vs priorityCard AABB + Pod AABB + bounds guard after Core slide
    if (priorityCard) {
      for (const c of coords) {
        if (c.id === priorityCard.id || c.id === mergedNodeId) continue;
        if (overlapsPriorityCard(c)) {
          const { activeMinX, activeMaxX, lowBoundY, highBoundY } = getCardBounds(c);
          const reqY = priorityCard.halfH + c.halfH + 14;
          const aboveY = priorityCard.y - reqY;
          const belowY = priorityCard.y + reqY;
          if (aboveY >= lowBoundY && (c.y <= priorityCard.y || belowY > highBoundY)) {
            c.y = aboveY;
          } else if (belowY <= highBoundY) {
            c.y = belowY;
          } else {
            const reqX = priorityCard.halfW + c.halfW + 16;
            const rightX = priorityCard.x + reqX;
            const leftX = priorityCard.x - reqX;
            if (rightX <= activeMaxX) c.x = rightX;
            else if (leftX >= activeMinX) c.x = leftX;
          }
          c.x = Math.max(activeMinX, Math.min(activeMaxX, c.x));
          c.y = Math.max(lowBoundY, Math.min(highBoundY, c.y));
        }
        if (!podOpen) deflectOffPodRect(c);
      }
    } else if (podRect && !podOpen) {
      for (const c of coords) {
        if (c.id === mergedNodeId) continue;
        deflectOffPodRect(c);
      }
    }

    // Smooth Spatial Quieting Field for inactive siblings during active Pod focus
    const spatialKeepById = new Map<OrbitalNodeId, number>();
    const corrRect = podSnap.corridorRect;
    const actAnchor = podSnap.nodeId ? projMap.get(podSnap.nodeId) : undefined;
    for (const c of coords) {
      if (
        !podOpen ||
        c.id === mergedNodeId ||
        c.id === this.activePodNodeId ||
        c.id === this.autoBloomNodeId
      ) {
        spatialKeepById.set(c.id, 1);
        continue;
      }

      const cardBottom = c.dom.y + c.halfH;
      const lowZoneKeep =
        1 - smoothstep01(cardBottom, Math.min(h - 236, h * 0.72), Math.min(h - 150, h * 0.83));

      const dxCore = Math.max(0, Math.abs(c.dom.x - coreX) - c.halfW);
      const dyCore = Math.max(0, Math.abs(c.dom.y - coreY) - c.halfH);
      const effHeartR = Math.min(projection.heartRadiusPx, h * 0.28);
      const effCoreR = Math.min(projection.coreRadiusPx, h * 0.42);
      const coreQuietInner = effHeartR * 1.15 + 14;
      const coreQuietOuter = Math.min(effCoreR * 0.90, effHeartR * 1.65) + 32;
      const coreDiskKeep = smoothstep01(Math.hypot(dxCore, dyCore), coreQuietInner, coreQuietOuter);

      let underCoreKeep = 1;
      if (c.dom.y > coreY) {
        const underHoriz =
          1 -
          smoothstep01(
            Math.abs(c.dom.x - coreX),
            effHeartR * 0.72 + c.halfW * 0.45,
            effCoreR * 0.88 + c.halfW
          );
        const underVert = smoothstep01(
          c.dom.y - coreY,
          effHeartR * 0.20,
          effHeartR * 0.88
        );
        underCoreKeep = 1 - underHoriz * underVert;
      }

      let podKeep = 1;
      if (corrRect.width > 40) {
        const podCx = (corrRect.left + corrRect.right) * 0.5;
        const podCy = (corrRect.top + corrRect.bottom) * 0.5;
        const podHw = corrRect.width * 0.5;
        const podHh = corrRect.height * 0.5;
        const dxPod = Math.max(0, Math.abs(c.dom.x - podCx) - (c.halfW + podHw));
        const dyPod = Math.max(0, Math.abs(c.dom.y - podCy) - (c.halfH + podHh));
        podKeep = smoothstep01(Math.hypot(dxPod, dyPod), 10, 72);
      }

      let probeKeep = 1;
      let tetherKeep = 1;
      if (actAnchor && !actAnchor.behind) {
        const dxProbe = Math.max(0, Math.abs(c.dom.x - actAnchor.x) - c.halfW);
        const dyProbe = Math.max(0, Math.abs(c.dom.y - actAnchor.y) - c.halfH);
        const macroProbeR = Math.max(76, Math.round(h * 0.21));
        probeKeep = smoothstep01(Math.hypot(dxProbe, dyProbe), macroProbeR * 0.65, macroProbeR + 46);

        if (podSnap.tetherActive && corrRect.width > 40) {
          const elbowX = actAnchor.x + (podSnap.tetherEdgeX - actAnchor.x) * 0.58;
          const c1 = segmentBoxClearancePx(
            actAnchor.x,
            actAnchor.y,
            elbowX,
            podSnap.tetherEdgeY,
            c.dom.x,
            c.dom.y,
            c.halfW,
            c.halfH
          );
          const c2 = segmentBoxClearancePx(
            elbowX,
            podSnap.tetherEdgeY,
            podSnap.tetherEdgeX,
            podSnap.tetherEdgeY,
            c.dom.x,
            c.dom.y,
            c.halfW,
            c.halfH
          );
          tetherKeep = smoothstep01(Math.min(c1, c2), 8, 62);
        }
      }

      spatialKeepById.set(
        c.id,
        lowZoneKeep * coreDiskKeep * underCoreKeep * podKeep * probeKeep * tetherKeep
      );
    }

    // Dynamic Z-sorting by camera-space viewZ (far -> near)
    const depthSorted = [...coords].sort((a, b) => b.viewZ - a.viewZ);
    depthSorted.forEach((c, rank) => {
      const z =
        this.autoBloomNodeId === c.id || this.activePodNodeId === c.id
          ? 25
          : this.lockedBrakeNodeId === c.id
            ? 22
            : 10 + rank;
      c.dom.zIndex = z;
      c.dom.anchor.style.zIndex = String(z);
    });

    // Hysteresis Magnetic Orbital Brake (55px enter, 85px exit — zero edge flutter)
    const distById = new Map<OrbitalNodeId, number>();
    let closestId: OrbitalNodeId | null = null;
    let closestDist = Infinity;

    for (const c of coords) {
      if (c.id === mergedNodeId) continue;
      const boxDx = Math.max(0, Math.abs(this.ptrX - c.dom.x) - c.halfW);
      const boxDy = Math.max(0, Math.abs(this.ptrY - c.dom.y) - c.halfH);
      const dist = Math.hypot(boxDx, boxDy);
      distById.set(c.id, dist);
      if (podOpen && (spatialKeepById.get(c.id) ?? 1) < 0.35) continue;
      if (dist < closestDist) {
        closestDist = dist;
        closestId = c.id;
      }
    }

    if (this.lockedBrakeNodeId === mergedNodeId) {
      this.lockedBrakeNodeId = null;
    }
    if (
      this.lockedBrakeNodeId !== null &&
      podOpen &&
      (spatialKeepById.get(this.lockedBrakeNodeId) ?? 1) < 0.25
    ) {
      this.lockedBrakeNodeId = null;
    }
    if (this.lockedBrakeNodeId !== null) {
      const lockedDist = distById.get(this.lockedBrakeNodeId) ?? Infinity;
      if (lockedDist > 85) {
        this.lockedBrakeNodeId = null;
      }
    }
    if (this.lockedBrakeNodeId === null && closestId !== null && closestDist <= 55) {
      this.lockedBrakeNodeId = closestId;
    }

    const activeBrakeDist =
      this.lockedBrakeNodeId !== null ? (distById.get(this.lockedBrakeNodeId) ?? 85) : 999;
    const brake =
      this.lockedBrakeNodeId !== null
        ? Math.max(0.15, Math.min(0.35, 0.15 + Math.max(0, activeBrakeDist - 55) * (0.2 / 30)))
        : 1.0;
    this.currentBrakeFactor = brake;

    const rackFocusId = this.autoBloomNodeId ?? this.activePodNodeId;

    for (const c of coords) {
      const isMerged = c.id === mergedNodeId;
      const isBrakedNode = !isMerged && this.lockedBrakeNodeId === c.id;
      const isFocused = !isMerged && (this.autoBloomNodeId === c.id || this.activePodNodeId === c.id);
      c.dom.anchor.classList.toggle('is-merged', isMerged);
      c.dom.anchor.classList.toggle(
        'is-decluttered',
        podOpen && !isMerged && c.id !== this.activePodNodeId
      );
      const lerpSmooth = isBrakedNode ? 1 - Math.exp(-20 * clampedDt) : 1 - Math.exp(-15 * clampedDt);
      c.dom.x += (c.x - c.dom.x) * lerpSmooth;
      c.dom.y += (c.y - c.dom.y) * lerpSmooth;
      c.dom.btn.classList.toggle('is-magnetic-near', isBrakedNode);

      const emph = isBrakedNode ? (podOpen ? 0.98 : 1.03) : isFocused ? 1.01 : podOpen ? 0.86 : 1.0;
      const finalScale = Math.min(1.08, c.dom.depthScale * emph);
      c.dom.finalScale = finalScale;

      if (isMerged) {
        const fadeOutRate = 1 - Math.exp(-18 * clampedDt);
        c.dom.displayAlpha += (0 - c.dom.displayAlpha) * fadeOutRate;
        if (c.dom.displayAlpha < 0.004) c.dom.displayAlpha = 0;
      } else {
        const depthAlpha =
          c.dom.depthNorm >= 0
            ? 0.84 + c.dom.depthNorm * 0.16
            : Math.max(0.24, 0.44 + (c.dom.depthNorm + 0.15) * 0.12);
        const behindCoreAlpha = c.dom.behindCore ? Math.min(depthAlpha, 0.30) : depthAlpha;
        let targetAlpha: number;
        if (isFocused || isBrakedNode) {
          targetAlpha = 1.0;
        } else if (podOpen) {
          const spatialKeep = spatialKeepById.get(c.id) ?? 1;
          const openSiblingMult = c.dom.depthNorm >= 0 ? 0.34 : 0.22;
          const rawOpenAlpha = Math.max(0.14, behindCoreAlpha * openSiblingMult) * spatialKeep;
          targetAlpha = rawOpenAlpha < 0.025 ? 0 : rawOpenAlpha;
        } else {
          targetAlpha = Math.max(0.28, behindCoreAlpha);
        }
        const alphaRate =
          c.dom.displayAlpha < 0.30
            ? 1 - Math.exp(-16 * clampedDt)
            : 1 - Math.exp(-10 * clampedDt);
        c.dom.displayAlpha += (targetAlpha - c.dom.displayAlpha) * alphaRate;
      }
      const alpha = isMerged ? c.dom.displayAlpha : Math.max(0, c.dom.displayAlpha);
      c.dom.anchor.classList.toggle('is-quieted', podOpen && !isMerged && alpha < 0.10);

      c.dom.anchor.style.transform = `translate3d(${c.dom.x.toFixed(1)}px, ${c.dom.y.toFixed(1)}px, 0)`;
      c.dom.anchor.style.opacity = alpha.toFixed(3);
      c.dom.btn.style.transform = `scale3d(${finalScale.toFixed(3)}, ${finalScale.toFixed(3)}, 1)`;
      c.dom.btn.dataset.depthScale = c.dom.depthScale.toFixed(3);
      c.dom.btn.dataset.behindCore = c.dom.behindCore ? '1' : '0';
      c.dom.btn.dataset.occlusion = c.dom.occlusion.toFixed(2);

      const mergeVis = alpha < 0.015 ? 0 : Math.min(1, alpha / 0.28);
      const anchor3D = projMap.get(c.id);
      if (!anchor3D || anchor3D.behind || mergeVis < 0.01) {
        c.dom.leader.setAttribute('opacity', '0');
        c.dom.pinDot.setAttribute('opacity', '0');
        c.dom.cornerDot.setAttribute('opacity', '0');
        continue;
      }

      const rawBtnW = c.dom.btnW;
      const rawBtnH = c.dom.btnH;
      const cardCenterY = c.dom.y - 26 + rawBtnH * 0.5;
      const cardHalfW = rawBtnW * 0.5 * finalScale;
      const cardHalfH = rawBtnH * 0.5 * finalScale;
      const cornerX = anchor3D.x <= c.dom.x ? c.dom.x - cardHalfW : c.dom.x + cardHalfW;
      const cornerY = anchor3D.y <= cardCenterY ? cardCenterY - cardHalfH : cardCenterY + cardHalfH;

      const dxT = cornerX - anchor3D.x;
      const dyT = cornerY - anchor3D.y;
      const chamfer = Math.min(Math.abs(dxT), Math.abs(dyT)) * 0.65;
      const elbowX = anchor3D.x + Math.sign(dxT) * chamfer;
      const elbowY = anchor3D.y + Math.sign(dyT) * chamfer;

      const baseLeaderOpacity = isFocused
        ? 0.9
        : rackFocusId !== null
          ? isBrakedNode
            ? 0.72
            : 0.09
          : Math.max(0.24, alpha * 0.72);
      const leaderOpacity = baseLeaderOpacity * mergeVis;

      const isCogNode = c.dom.btn.classList.contains('is-cognition-active');
      const isOkNode =
        c.dom.btn.classList.contains('is-tool-active') ||
        c.dom.btn.classList.contains('is-artifact-ready');
      c.dom.leader.classList.toggle('is-cognition', isCogNode);
      c.dom.leader.classList.toggle('is-ok', !isCogNode && isOkNode);
      c.dom.pinDot.classList.toggle('is-cognition', isCogNode);
      c.dom.pinDot.classList.toggle('is-ok', !isCogNode && isOkNode);
      c.dom.cornerDot.classList.toggle('is-cognition', isCogNode);
      c.dom.cornerDot.classList.toggle('is-ok', !isCogNode && isOkNode);

      c.dom.leader.setAttribute('opacity', leaderOpacity.toFixed(2));
      c.dom.leader.setAttribute(
        'points',
        `${anchor3D.x.toFixed(1)},${anchor3D.y.toFixed(1)} ${elbowX.toFixed(1)},${elbowY.toFixed(1)} ${cornerX.toFixed(1)},${cornerY.toFixed(1)}`
      );
      c.dom.pinDot.setAttribute('cx', anchor3D.x.toFixed(1));
      c.dom.pinDot.setAttribute('cy', anchor3D.y.toFixed(1));
      c.dom.pinDot.setAttribute('opacity', (Math.min(1, baseLeaderOpacity + 0.15) * mergeVis).toFixed(2));
      c.dom.cornerDot.setAttribute('cx', cornerX.toFixed(1));
      c.dom.cornerDot.setAttribute('cy', cornerY.toFixed(1));
      c.dom.cornerDot.setAttribute('opacity', leaderOpacity.toFixed(2));
    }

    // 3. Laser SVG Tether Retract (120-140ms), Shoot-Out Lock-On (160-170ms) & Data-Coupled Pulse Bead
    this.tetherPacketImpulse *= Math.exp(-4.5 * clampedDt);
    let targetTetherGeom: {
      srcX: number;
      srcY: number;
      elbowX: number;
      podEdgeX: number;
      podEdgeY: number;
    } | null = null;
    if (podSnap.tetherActive && podSnap.nodeId) {
      const node = this.nodeMap.get(podSnap.nodeId);
      const anchor3D = projMap.get(podSnap.nodeId);
      const anchorReady = Boolean(anchor3D && !anchor3D.behind && !anchor3D.behindCore);
      if (node && anchorReady && anchor3D) {
        const srcX = anchor3D.x;
        const srcY = anchor3D.y;
        const podEdgeX = podSnap.tetherEdgeX;
        const podEdgeY = podSnap.tetherEdgeY;
        const elbowX = srcX + (podEdgeX - srcX) * 0.58;
        targetTetherGeom = { srcX, srcY, elbowX, podEdgeX, podEdgeY };
      }
    }

    const activeDom = podSnap.nodeId ? this.nodeMap.get(podSnap.nodeId) : undefined;
    const isCogTether =
      podSnap.nodeId === 'COGNITION' || Boolean(activeDom?.btn.classList.contains('is-cognition-active'));
    const isOkTether =
      !isCogTether &&
      (podSnap.nodeId === 'ARTIFACT_BAY' ||
        Boolean(activeDom?.btn.classList.contains('is-tool-active')) ||
        Boolean(activeDom?.btn.classList.contains('is-artifact-ready')));
    for (const el of [
      this.tetherPodGlowPath,
      this.tetherPodPath,
      this.tetherPulseStreak,
      this.tetherPulseBead,
      this.tetherPodDot,
      this.tetherPodEndDot
    ]) {
      el.classList.toggle('is-cognition', isCogTether);
      el.classList.toggle('is-ok', isOkTether);
    }

    const clearLaserDashStyles = () => {
      this.tetherPodPath.classList.remove('is-laser-draw');
      this.tetherPodPath.style.strokeDasharray = '';
      this.tetherPodPath.style.strokeDashoffset = '';
      this.tetherPodGlowPath.style.strokeDasharray = '';
      this.tetherPodGlowPath.style.strokeDashoffset = '';
    };

    const hideTetherPulse = () => {
      this.tetherPulseStreak.setAttribute('opacity', '0');
      this.tetherPulseBead.setAttribute('opacity', '0');
      this.tetherPodEndDot.setAttribute('r', '3.5');
    };

    const hideTetherAll = () => {
      clearLaserDashStyles();
      hideTetherPulse();
      this.tetherPodGlowPath.setAttribute('opacity', '0');
      this.tetherPodPath.setAttribute('opacity', '0');
      this.tetherPodDot.setAttribute('opacity', '0');
      this.tetherPodEndDot.setAttribute('opacity', '0');
    };

    if (this.tetherPhase === 'HIDDEN' && !this.tetherWaitForAnchor && targetTetherGeom) {
      this.tetherPhase = 'SHOOTING';
      this.tetherPhaseElapsed = 0;
    }

    if (this.tetherPhase === 'RETRACTING') {
      hideTetherPulse();
      if (!this.lastTetherGeom.valid) {
        this.tetherPhase = !this.tetherWaitForAnchor && targetTetherGeom ? 'SHOOTING' : 'HIDDEN';
        if (this.tetherPhase === 'HIDDEN') {
          this.lastTetherDrawFrac = 0;
        }
        this.tetherPhaseElapsed = 0;
      } else {
        this.tetherPhaseElapsed += clampedDt;
        const u = Math.min(1, this.tetherPhaseElapsed / Math.max(0.05, this.tetherRetractDurationSec));
        const g = this.lastTetherGeom;
        const retractAnchor = this.retractFromNodeId ? projMap.get(this.retractFromNodeId) : null;
        const srcX = retractAnchor && !retractAnchor.behind ? retractAnchor.x : g.srcX;
        const srcY = retractAnchor && !retractAnchor.behind ? retractAnchor.y : g.srcY;
        const podEdgeX = g.podEdgeX;
        const podEdgeY = g.podEdgeY;
        const elbowX = srcX + (podEdgeX - srcX) * 0.58;
        const seg1 = Math.hypot(elbowX - srcX, podEdgeY - srcY);
        const seg2 = Math.abs(podEdgeX - elbowX);
        const totalLen = Math.max(1, seg1 + seg2);
        const easeOut = 1 - Math.pow(1 - u, 2);
        const curFrac = this.retractStartFrac * (1 - easeOut);
        this.lastTetherDrawFrac = curFrac;
        const pathD = `M ${srcX.toFixed(1)} ${srcY.toFixed(1)} L ${elbowX.toFixed(1)} ${podEdgeY.toFixed(1)} L ${podEdgeX.toFixed(1)} ${podEdgeY.toFixed(1)}`;
        const dashArray = `${totalLen.toFixed(1)} ${totalLen.toFixed(1)}`;
        const dashOffset = `${(totalLen * (1 - curFrac)).toFixed(1)}`;

        const tipDist = totalLen * curFrac;
        let tipX = srcX;
        let tipY = srcY;
        if (tipDist <= seg1 && seg1 > 0.5) {
          const t1 = tipDist / seg1;
          tipX = srcX + (elbowX - srcX) * t1;
          tipY = srcY + (podEdgeY - srcY) * t1;
        } else if (seg2 > 0.5) {
          const t2 = Math.min(1, (tipDist - seg1) / seg2);
          tipX = elbowX + (podEdgeX - elbowX) * t2;
          tipY = podEdgeY;
        }

        this.tetherPodPath.classList.add('is-laser-draw');
        this.tetherPodGlowPath.setAttribute('d', pathD);
        this.tetherPodPath.setAttribute('d', pathD);
        this.tetherPodPath.style.strokeDasharray = dashArray;
        this.tetherPodPath.style.strokeDashoffset = dashOffset;
        this.tetherPodGlowPath.style.strokeDasharray = dashArray;
        this.tetherPodGlowPath.style.strokeDashoffset = dashOffset;

        this.tetherPodDot.setAttribute('cx', srcX.toFixed(1));
        this.tetherPodDot.setAttribute('cy', srcY.toFixed(1));
        this.tetherPodEndDot.setAttribute('cx', tipX.toFixed(1));
        this.tetherPodEndDot.setAttribute('cy', tipY.toFixed(1));

        const fade = Math.max(0, 1 - u * 0.85);
        this.tetherPodGlowPath.setAttribute('opacity', (0.85 * fade).toFixed(2));
        this.tetherPodPath.setAttribute('opacity', Math.max(0.18, fade).toFixed(2));
        this.tetherPodDot.setAttribute('opacity', fade.toFixed(2));
        this.tetherPodEndDot.setAttribute('opacity', (fade * 0.85).toFixed(2));

        if (u >= 1) {
          if (
            this.tetherPendingLockNode &&
            !this.tetherWaitForAnchor &&
            this.activePodNodeId === this.tetherPendingLockNode
          ) {
            this.activePodNodeId = this.tetherPendingLockNode;
            this.tetherPendingLockNode = null;
            this.retractFromNodeId = null;
            if (targetTetherGeom) {
              this.tetherPhase = 'SHOOTING';
              this.tetherPhaseElapsed = 0;
            } else {
              this.tetherPhase = 'HIDDEN';
              this.lastTetherDrawFrac = 0;
              hideTetherAll();
            }
          } else {
            this.tetherPhase = 'HIDDEN';
            this.lastTetherDrawFrac = 0;
            this.retractFromNodeId = null;
            hideTetherAll();
          }
        }
      }
    }

    if (this.tetherPhase === 'SHOOTING') {
      hideTetherPulse();
      if (!targetTetherGeom) {
        this.tetherPhase = 'HIDDEN';
        this.lastTetherDrawFrac = 0;
        hideTetherAll();
      } else {
        this.lockedTetherNodeId = podSnap.nodeId;
        this.lastTetherGeom = { ...targetTetherGeom, valid: true };
        this.tetherPhaseElapsed += clampedDt;
        const u = Math.min(1, this.tetherPhaseElapsed / Math.max(0.05, this.tetherShootDurationSec));
        const easeOutCubic = 1 - Math.pow(1 - u, 3);
        this.lastTetherDrawFrac = easeOutCubic;
        const { srcX, srcY, elbowX, podEdgeX, podEdgeY } = targetTetherGeom;
        const seg1 = Math.hypot(elbowX - srcX, podEdgeY - srcY);
        const seg2 = Math.abs(podEdgeX - elbowX);
        const totalLen = Math.max(1, seg1 + seg2);
        const pathD = `M ${srcX.toFixed(1)} ${srcY.toFixed(1)} L ${elbowX.toFixed(1)} ${podEdgeY.toFixed(1)} L ${podEdgeX.toFixed(1)} ${podEdgeY.toFixed(1)}`;
        const dashArray = `${totalLen.toFixed(1)} ${totalLen.toFixed(1)}`;
        const dashOffset = `${(totalLen * (1 - easeOutCubic)).toFixed(1)}`;

        const tipDist = totalLen * easeOutCubic;
        let tipX = podEdgeX;
        let tipY = podEdgeY;
        if (tipDist <= seg1 && seg1 > 0.5) {
          const t1 = tipDist / seg1;
          tipX = srcX + (elbowX - srcX) * t1;
          tipY = srcY + (podEdgeY - srcY) * t1;
        } else if (seg2 > 0.5) {
          const t2 = Math.min(1, (tipDist - seg1) / seg2);
          tipX = elbowX + (podEdgeX - elbowX) * t2;
          tipY = podEdgeY;
        }

        this.tetherPodPath.classList.add('is-laser-draw');
        this.tetherPodGlowPath.setAttribute('d', pathD);
        this.tetherPodPath.setAttribute('d', pathD);
        this.tetherPodPath.style.strokeDasharray = dashArray;
        this.tetherPodPath.style.strokeDashoffset = dashOffset;
        this.tetherPodGlowPath.style.strokeDasharray = dashArray;
        this.tetherPodGlowPath.style.strokeDashoffset = dashOffset;
        this.tetherPodDot.setAttribute('cx', srcX.toFixed(1));
        this.tetherPodDot.setAttribute('cy', srcY.toFixed(1));
        this.tetherPodEndDot.setAttribute('cx', tipX.toFixed(1));
        this.tetherPodEndDot.setAttribute('cy', tipY.toFixed(1));

        this.tetherPodGlowPath.setAttribute('opacity', '0.95');
        this.tetherPodPath.setAttribute('opacity', '1');
        this.tetherPodDot.setAttribute('opacity', '1');
        this.tetherPodEndDot.setAttribute('opacity', '1');

        if (u >= 1) {
          this.tetherPhase = 'LOCKED';
          this.lastTetherDrawFrac = 1;
          clearLaserDashStyles();
        }
      }
    } else if (this.tetherPhase === 'LOCKED') {
      if (!targetTetherGeom) {
        this.tetherPhase = 'HIDDEN';
        this.lastTetherDrawFrac = 0;
        hideTetherAll();
      } else {
        this.lockedTetherNodeId = podSnap.nodeId;
        this.lastTetherGeom = { ...targetTetherGeom, valid: true };
        this.lastTetherDrawFrac = 1;
        clearLaserDashStyles();
        const { srcX, srcY, elbowX, podEdgeX, podEdgeY } = targetTetherGeom;
        const pathD = `M ${srcX.toFixed(1)} ${srcY.toFixed(1)} L ${elbowX.toFixed(1)} ${podEdgeY.toFixed(1)} L ${podEdgeX.toFixed(1)} ${podEdgeY.toFixed(1)}`;
        this.tetherPodGlowPath.setAttribute('d', pathD);
        this.tetherPodPath.setAttribute('d', pathD);
        this.tetherPodDot.setAttribute('cx', srcX.toFixed(1));
        this.tetherPodDot.setAttribute('cy', srcY.toFixed(1));
        this.tetherPodEndDot.setAttribute('cx', podEdgeX.toFixed(1));
        this.tetherPodEndDot.setAttribute('cy', podEdgeY.toFixed(1));

        const stateStreaming =
          telemetry.state === 'UPLINK_INIT' ||
          telemetry.state === 'UPLINK_WAIT' ||
          telemetry.state === 'COGNITION_STREAM' ||
          telemetry.state === 'SYNTHESIS_STREAM';
        const activeStream = stateStreaming || podSnap.paneStreaming || this.tetherPacketImpulse > 0.08;
        this.tetherActivityLevel +=
          ((activeStream ? 1 : 0) - this.tetherActivityLevel) * (1 - Math.exp(-7.5 * clampedDt));

        this.tetherPodGlowPath.setAttribute(
          'opacity',
          (0.62 + this.tetherActivityLevel * 0.34).toFixed(2)
        );
        this.tetherPodPath.setAttribute('opacity', (0.78 + this.tetherActivityLevel * 0.22).toFixed(2));
        this.tetherPodDot.setAttribute('opacity', '1');
        this.tetherPodEndDot.setAttribute('opacity', '1');

        if (this.tetherActivityLevel > 0.02) {
          const seg1 = Math.hypot(elbowX - srcX, podEdgeY - srcY);
          const seg2 = Math.abs(podEdgeX - elbowX);
          const totalLen = Math.max(1, seg1 + seg2);
          const samplePt = (dist: number): { x: number; y: number } => {
            if (dist <= seg1 && seg1 > 0.5) {
              const t1 = Math.max(0, Math.min(1, dist / seg1));
              return { x: srcX + (elbowX - srcX) * t1, y: srcY + (podEdgeY - srcY) * t1 };
            }
            const t2 = seg2 > 0.5 ? Math.max(0, Math.min(1, (dist - seg1) / seg2)) : 1;
            return { x: elbowX + (podEdgeX - elbowX) * t2, y: podEdgeY };
          };
          const speedCps =
            1.25 + Math.min(2.2, telemetry.tokPerSec / 36) + this.tetherPacketImpulse * 0.75;
          this.tetherPulseCursor = (this.tetherPulseCursor + clampedDt * speedCps) % 1;
          const headDist = this.tetherPulseCursor * totalLen;
          const tailLen = Math.min(34, Math.max(12, totalLen * 0.28));
          const tailDist = Math.max(0, headDist - tailLen);
          const headPt = samplePt(headDist);
          const tailPt = samplePt(tailDist);
          const streakPts =
            tailDist < seg1 && headDist > seg1
              ? `${tailPt.x.toFixed(1)},${tailPt.y.toFixed(1)} ${elbowX.toFixed(1)},${podEdgeY.toFixed(1)} ${headPt.x.toFixed(1)},${headPt.y.toFixed(1)}`
              : `${tailPt.x.toFixed(1)},${tailPt.y.toFixed(1)} ${headPt.x.toFixed(1)},${headPt.y.toFixed(1)}`;
          const edgeFade =
            this.tetherPulseCursor < 0.1
              ? this.tetherPulseCursor / 0.1
              : this.tetherPulseCursor > 0.9
                ? (1 - this.tetherPulseCursor) / 0.1
                : 1;
          const pulseAlpha = Math.max(0, Math.min(1, this.tetherActivityLevel * edgeFade));
          this.tetherPulseStreak.setAttribute('points', streakPts);
          this.tetherPulseStreak.setAttribute('opacity', (pulseAlpha * 0.92).toFixed(2));
          this.tetherPulseBead.setAttribute('cx', headPt.x.toFixed(1));
          this.tetherPulseBead.setAttribute('cy', headPt.y.toFixed(1));
          this.tetherPulseBead.setAttribute('opacity', pulseAlpha.toFixed(2));
          const arrivalGlow =
            this.tetherPulseCursor > 0.86 ? (this.tetherPulseCursor - 0.86) / 0.14 : 0;
          this.tetherPodEndDot.setAttribute(
            'r',
            (3.5 + arrivalGlow * 1.25 * this.tetherActivityLevel).toFixed(2)
          );
        } else {
          hideTetherPulse();
        }
      }
    } else if (this.tetherPhase === 'HIDDEN') {
      this.lockedTetherNodeId = null;
      this.tetherActivityLevel = 0;
      this.lastTetherDrawFrac = 0;
      hideTetherAll();
    }

    // 4. Unified 2D FX Overlay Canvas (Sparks & 360° Radar Sonar Pings)
    this.renderFxOverlay(clampedDt, w, h);
    return brake;
  }

  private renderFxOverlay(dt: number, w: number, h: number): void {
    if (!this.fxCtx) return;
    const ctx = this.fxCtx;
    ctx.clearRect(0, 0, w, h);

    if (this.sparks.length === 0 && this.sonars.length === 0) return;

    const accent = this.accentHex;
    const cogHex = this.cogHex;
    const okHex = this.okHex;

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const p = this.sparks[i];
      p.t += dt;
      if (p.t < 0) continue;

      const u = Math.min(1, p.t / p.duration);
      const inv = 1 - u;
      const x = inv * inv * p.sx + 2 * inv * u * p.cx + u * u * p.ex;
      const y = inv * inv * p.sy + 2 * inv * u * p.cy + u * u * p.ey;

      ctx.save();
      ctx.globalAlpha = u < 0.85 ? 0.95 : (1 - u) * 6;
      ctx.fillStyle =
        p.colorVariant === 'white'
          ? '#ffffff'
          : p.colorVariant === 'cognition'
            ? cogHex
            : p.colorVariant === 'ok'
              ? okHex
              : accent;
      ctx.beginPath();
      ctx.arc(x, y, p.kind === 'KEYSTROKE' ? 2.8 : 2.5, 0, Math.PI * 2);
      ctx.fill();

      if (p.kind === 'KEYSTROKE' && p.label) {
        ctx.font = '700 9.5px "JetBrains Mono", monospace';
        ctx.fillStyle = accent;
        ctx.fillText(p.label, x + 6, y - 4);
      }
      ctx.restore();

      if (u >= 1) {
        p.onArrive?.();
        this.sparks.splice(i, 1);
      }
    }

    const maxR = Math.hypot(w, h) * 0.65;
    for (let i = this.sonars.length - 1; i >= 0; i--) {
      const s = this.sonars[i];
      s.t += dt;
      const u = Math.min(1, s.t / s.duration);
      const r = u * maxR;
      const alpha = (1 - u) * 0.78;

      ctx.save();
      ctx.strokeStyle = accent;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(s.cx, s.cy, r, 0, Math.PI * 2);
      ctx.stroke();

      if (r > 35) {
        ctx.globalAlpha = alpha * 0.35;
        ctx.lineWidth = 1.0;
        ctx.beginPath();
        ctx.arc(s.cx, s.cy, r - 28, 0, Math.PI * 2);
        ctx.stroke();
      }

      const sweepAngle = u * Math.PI * 2.5 - Math.PI * 0.5;
      ctx.globalAlpha = alpha * 0.55;
      ctx.beginPath();
      ctx.moveTo(s.cx, s.cy);
      ctx.lineTo(s.cx + Math.cos(sweepAngle) * r, s.cy + Math.sin(sweepAngle) * r);
      ctx.stroke();
      ctx.restore();

      if (u >= 1) {
        this.sonars.splice(i, 1);
      }
    }
  }
}
