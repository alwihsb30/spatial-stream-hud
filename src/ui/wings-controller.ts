import { audioEngine } from '../services/audio-engine';
import { kineticText } from './kinetic-text';
import { SmartAutoFollow } from './smart-scroll';
import {
  PERSONA_PRESETS,
  SessionRecord,
  ThemeId,
  ThinkingLevel,
  ThinkingMode,
  TurnMetrics,
  TurnRecord,
  WiretapPacket
} from '../types/protocol';
import { getThemeShortCode } from '../utils/theme-workspace';
import { createEncoderSlider, EncoderHandle } from './tactile-hud';

export interface KernelValues {
  personaId: string;
  temperature: number;
  thinkingMode: ThinkingMode;
  thinkingLevel: ThinkingLevel;
  thinkingBudget: number;
}

export type RadialAction = 'think' | 'persona' | 'theme' | 'kernel' | 'optical' | 'clear' | 'boot';

export interface WingsCallbacks {
  onKernelChange: (vals: KernelValues) => void;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onClearSession: () => void;
  onExportSession: () => void;
  onPurgeTurn: (turnId: string) => void;
  onRadialAction: (action: RadialAction, clientX: number, clientY: number) => void;
}

const THINKING_LEVEL_STEPS: { value: ThinkingLevel; label: string }[] = [
  { value: 'MINIMAL', label: 'MINIMAL' },
  { value: 'LOW', label: 'LOW' },
  { value: 'MEDIUM', label: 'MEDIUM' },
  { value: 'HIGH', label: 'HIGH' }
];

const MAX_WIRETAP_PACKETS = 100;

export class WingsController {
  private kernelDrawer = document.getElementById('kernel-drawer')!;
  private wiretapDrawer = document.getElementById('wiretap-drawer')!;
  private btnKernelPod = document.getElementById('btn-kernel-pod')!;
  private btnWiretapPod = document.getElementById('btn-wiretap-pod')!;
  private btnThinkPill = document.getElementById('btn-think-pill')!;

  private wiretapLed = document.getElementById('wiretap-led')!;
  private wiretapChipCount = document.getElementById('wiretap-chip-count')!;
  private liveTickerEl = document.getElementById('live-ticker')!;

  private radialMenu = document.getElementById('radial-menu')!;
  private radThinkVal = document.getElementById('rad-think-val')!;
  private radPersonaVal = document.getElementById('rad-persona-val')!;
  private radThemeVal = document.getElementById('rad-theme-val')!;

  private metricHttpEl = document.getElementById('metric-http')!;
  private metricTtfbEl = document.getElementById('metric-ttfb')!;
  private metricTpsEl = document.getElementById('metric-tps')!;
  private metricProtoEl = document.getElementById('metric-proto')!;

  private gaugePromptText = document.getElementById('gauge-prompt-text')!;
  private gaugePromptBar = document.getElementById('gauge-prompt-bar')!;
  private gaugeCogText = document.getElementById('gauge-cog-text')!;
  private gaugeCogBar = document.getElementById('gauge-cog-bar')!;
  private gaugeOutText = document.getElementById('gauge-out-text')!;
  private gaugeOutBar = document.getElementById('gauge-out-bar')!;

  private personaGridEl = document.getElementById('persona-grid')!;
  private modeLevelBtn = document.getElementById('thinking-mode-level')!;
  private modeBudgetBtn = document.getElementById('thinking-mode-budget')!;

  private tempEncoder!: EncoderHandle;
  private thinkingEncoder!: EncoderHandle;

  private sessionSelectEl = document.getElementById('session-select') as HTMLSelectElement;
  private memoryListEl = document.getElementById('memory-stack-list')!;

  private wiretapCountEl = document.getElementById('wiretap-count')!;
  private wiretapListEl = document.getElementById('wiretap-list')!;
  private wiretapInspectorEl = document.getElementById('wiretap-inspector')!;

  private wiretapPackets: WiretapPacket[] = [];
  private selectedWiretapRowEl: HTMLElement | null = null;
  private wiretapAutoScroll!: SmartAutoFollow;
  private ledFlashTimer: number | null = null;
  private lastTickerMorphPerf = 0;
  private pendingTickerTimer: number | null = null;
  private pendingTickerText: string | null = null;

  private chunkCounter = 0;
  private lastBytes = 0;
  private lastTps = 0;
  private lastThoughtTokens = 0;
  private lastTtfb = 0;

  private kernel: KernelValues;
  private callbacks: WingsCallbacks;

  constructor(initialKernel: KernelValues, callbacks: WingsCallbacks) {
    this.kernel = { ...initialKernel };
    this.callbacks = callbacks;

    this.wiretapAutoScroll = new SmartAutoFollow(this.wiretapListEl, 28);
    this.initEncoders();
    this.renderPersonaGrid();
    this.bindEvents();
    this.syncRadialLabels('OBSIDIAN_ARC');
  }

  private initEncoders(): void {
    const tempHost = document.getElementById('temp-encoder-host')!;
    this.tempEncoder = createEncoderSlider({
      host: tempHost,
      title: 'TEMPERATURE',
      min: 0,
      max: 2,
      step: 0.05,
      initialIndexOrValue: this.kernel.temperature,
      formatValue: (v) => Number(v).toFixed(2),
      onChange: (v) => {
        this.kernel.temperature = Number(v);
        this.callbacks.onKernelChange({ ...this.kernel });
      }
    });

    const thinkHost = document.getElementById('thinking-encoder-host')!;
    if (this.kernel.thinkingMode === 'LEVEL') {
      this.thinkingEncoder = createEncoderSlider({
        host: thinkHost,
        title: 'THINKING LEVEL',
        steps: THINKING_LEVEL_STEPS,
        initialIndexOrValue: this.kernel.thinkingLevel,
        onChange: (v) => {
          this.kernel.thinkingLevel = v as ThinkingLevel;
          this.syncThinkingProtoBadge();
          this.callbacks.onKernelChange({ ...this.kernel });
        }
      });
    } else {
      this.thinkingEncoder = createEncoderSlider({
        host: thinkHost,
        title: 'THINKING BUDGET',
        min: 0,
        max: 8192,
        step: 256,
        initialIndexOrValue: this.kernel.thinkingBudget,
        formatValue: (v) => `${v} TOK`,
        onChange: (v) => {
          this.kernel.thinkingBudget = Number(v);
          this.syncThinkingProtoBadge();
          this.callbacks.onKernelChange({ ...this.kernel });
        }
      });
    }

    this.syncThinkingModeButtons();
    this.syncThinkingProtoBadge();
  }

  private bindEvents(): void {
    this.btnKernelPod.addEventListener('click', () => {
      audioEngine.playClickPulse();
      const willOpen = !this.kernelDrawer.classList.contains('is-open');
      this.openDrawer(willOpen ? 'kernel' : null);
    });

    this.btnThinkPill.addEventListener('click', () => {
      audioEngine.playClickPulse();
      const willOpen = !this.kernelDrawer.classList.contains('is-open');
      this.openDrawer(willOpen ? 'kernel' : null);
    });

    this.btnWiretapPod.addEventListener('click', () => {
      audioEngine.playClickPulse();
      const willOpen = !this.wiretapDrawer.classList.contains('is-open');
      this.openDrawer(willOpen ? 'wiretap' : null);
    });

    document.getElementById('btn-close-kernel')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.openDrawer(null);
    });

    document.getElementById('btn-close-wiretap')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.openDrawer(null);
    });

    this.modeLevelBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.setThinkingMode('LEVEL');
    });

    this.modeBudgetBtn.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.setThinkingMode('BUDGET');
    });

    this.sessionSelectEl.addEventListener('change', () => {
      audioEngine.playClickPulse();
      this.callbacks.onSelectSession(this.sessionSelectEl.value);
    });

    document.getElementById('btn-new-session')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onNewSession();
    });

    document.getElementById('btn-clear-session')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onClearSession();
    });

    document.getElementById('btn-export-session')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.callbacks.onExportSession();
    });

    document.getElementById('btn-clear-wiretap')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.clearWiretap();
    });

    this.wiretapListEl.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-packet-id]');
      if (!row?.dataset.packetId) return;
      const pid = Number(row.dataset.packetId);
      const pkt = this.wiretapPackets.find((p) => p.id === pid);
      if (!pkt) return;
      audioEngine.playClickPulse();
      this.wiretapInspectorEl.textContent = pkt.rawJson;
      if (this.selectedWiretapRowEl && this.selectedWiretapRowEl !== row) {
        this.selectedWiretapRowEl.classList.remove('is-selected');
      }
      row.classList.add('is-selected');
      this.selectedWiretapRowEl = row;
    });

    this.memoryListEl.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>('[data-stack-del]');
      if (!btn?.dataset.stackDel) return;
      audioEngine.playClickPulse();
      this.callbacks.onPurgeTurn(btn.dataset.stackDel);
    });

    // Radial menu item clicks
    this.radialMenu.querySelectorAll<HTMLButtonElement>('[data-radial]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const action = btn.dataset.radial as RadialAction;
        audioEngine.playClickPulse();
        this.closeRadial();
        this.callbacks.onRadialAction(action, e.clientX, e.clientY);
      });
    });

    // Click outside radial menu or open drawer closes it cleanly
    document.addEventListener('pointerdown', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      if (this.isRadialOpen() && !target.closest('#radial-menu')) {
        this.closeRadial();
      }

      if (
        this.isAnyDrawerOpen() &&
        !target.closest('.hud-drawer') &&
        !target.closest('#btn-kernel-pod') &&
        !target.closest('#btn-think-pill') &&
        !target.closest('#btn-wiretap-pod') &&
        !target.closest('#radial-menu')
      ) {
        this.openDrawer(null);
      }
    });
  }

  public openDrawer(which: 'kernel' | 'wiretap' | null): void {
    const kOpen = which === 'kernel';
    const wOpen = which === 'wiretap';
    this.kernelDrawer.classList.toggle('is-open', kOpen);
    this.wiretapDrawer.classList.toggle('is-open', wOpen);
    this.btnKernelPod.classList.toggle('is-active', kOpen);
    this.btnWiretapPod.classList.toggle('is-active', wOpen);
    document.body.classList.toggle('has-drawer-open', kOpen || wOpen);
  }

  public isAnyDrawerOpen(): boolean {
    return (
      this.kernelDrawer.classList.contains('is-open') ||
      this.wiretapDrawer.classList.contains('is-open')
    );
  }

  public closeAllDrawers(): void {
    this.openDrawer(null);
  }

  public openRadialAt(clientX: number, clientY: number): void {
    const pad = 132;
    const x = Math.max(pad, Math.min(window.innerWidth - pad, clientX));
    const y = Math.max(pad, Math.min(window.innerHeight - pad, clientY));
    this.radialMenu.style.left = `${x}px`;
    this.radialMenu.style.top = `${y}px`;
    this.radialMenu.classList.add('is-open');
    audioEngine.playHoverLock();
  }

  public closeRadial(): void {
    this.radialMenu.classList.remove('is-open');
  }

  public isRadialOpen(): boolean {
    return this.radialMenu.classList.contains('is-open');
  }

  public syncRadialLabels(theme: ThemeId): void {
    this.radThinkVal.textContent =
      this.kernel.thinkingMode === 'LEVEL'
        ? this.kernel.thinkingLevel
        : `${this.kernel.thinkingBudget}`;
    const p = PERSONA_PRESETS.find((x) => x.id === this.kernel.personaId);
    this.radPersonaVal.textContent = p ? p.id.toUpperCase().slice(0, 5) : 'ARCH';
    this.radThemeVal.textContent = getThemeShortCode(theme);
  }

  private renderPersonaGrid(): void {
    this.personaGridEl.replaceChildren();
    for (const preset of PERSONA_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `persona-btn${preset.id === this.kernel.personaId ? ' is-active' : ''}`;
      btn.setAttribute('data-tactile', 'true');
      btn.innerHTML = `
        <span class="persona-btn__code">${preset.code}</span>
        <span class="persona-btn__name">${preset.label}</span>
      `;
      btn.addEventListener('click', () => {
        audioEngine.playClickPulse();
        this.kernel.personaId = preset.id;
        this.renderPersonaGrid();
        this.callbacks.onKernelChange({ ...this.kernel });
      });
      this.personaGridEl.appendChild(btn);
    }
  }

  public setPersona(personaId: string): void {
    if (!PERSONA_PRESETS.some((p) => p.id === personaId)) return;
    this.kernel.personaId = personaId;
    this.renderPersonaGrid();
    this.callbacks.onKernelChange({ ...this.kernel });
  }

  public setTemperature(temp: number): void {
    this.kernel.temperature = Math.max(0, Math.min(2, temp));
    this.tempEncoder.setValue(this.kernel.temperature);
    this.callbacks.onKernelChange({ ...this.kernel });
  }

  public setThinkingMode(mode: ThinkingMode): void {
    if (this.kernel.thinkingMode === mode) return;
    this.kernel.thinkingMode = mode;
    if (mode === 'LEVEL') {
      this.thinkingEncoder.setSteps(
        THINKING_LEVEL_STEPS,
        this.kernel.thinkingLevel,
        'THINKING LEVEL'
      );
    } else {
      this.thinkingEncoder.setRange(
        0,
        8192,
        256,
        this.kernel.thinkingBudget,
        'THINKING BUDGET',
        (v) => `${v} TOK`
      );
    }
    this.syncThinkingModeButtons();
    this.syncThinkingProtoBadge();
    this.callbacks.onKernelChange({ ...this.kernel });
  }

  public setThinkingLevel(level: ThinkingLevel): void {
    this.kernel.thinkingLevel = level;
    if (this.kernel.thinkingMode !== 'LEVEL') {
      this.setThinkingMode('LEVEL');
    } else {
      this.thinkingEncoder.setValue(level);
      this.syncThinkingProtoBadge();
      this.callbacks.onKernelChange({ ...this.kernel });
    }
  }

  public setThinkingBudget(budget: number): void {
    this.kernel.thinkingBudget = Math.max(0, Math.min(8192, budget));
    if (this.kernel.thinkingMode !== 'BUDGET') {
      this.setThinkingMode('BUDGET');
    } else {
      this.thinkingEncoder.setValue(this.kernel.thinkingBudget);
      this.syncThinkingProtoBadge();
      this.callbacks.onKernelChange({ ...this.kernel });
    }
  }

  private syncThinkingModeButtons(): void {
    this.modeLevelBtn.classList.toggle('is-active', this.kernel.thinkingMode === 'LEVEL');
    this.modeBudgetBtn.classList.toggle('is-active', this.kernel.thinkingMode === 'BUDGET');
  }

  private syncThinkingProtoBadge(): void {
    const label =
      this.kernel.thinkingMode === 'LEVEL'
        ? `LVL:${this.kernel.thinkingLevel}`
        : `BDG:${this.kernel.thinkingBudget}`;
    this.metricProtoEl.textContent = label;
    this.btnThinkPill.textContent = label;
  }

  public getKernelValues(): KernelValues {
    return { ...this.kernel };
  }

  public resetTickerForStream(): void {
    this.chunkCounter = 0;
    this.lastBytes = 0;
    this.lastTps = 0;
    this.lastThoughtTokens = 0;
    this.lastTtfb = 0;
    this.wiretapAutoScroll.resume(false);
    this.renderLiveTicker();
  }

  private renderLiveTicker(urgent = false): void {
    const ch = String(this.chunkCounter).padStart(3, '0');
    const ttfbStr = this.lastTtfb > 0 ? `${this.lastTtfb}ms` : '--ms';
    const text = `CHUNK #${ch} | +${this.lastBytes} B | ${this.lastTps.toFixed(1)} tok/s | THOUGHT: ${this.lastThoughtTokens} TOK | TTFB: ${ttfbStr}`;

    const now = performance.now();
    const elapsed = now - this.lastTickerMorphPerf;
    if (urgent || elapsed >= 120) {
      this.lastTickerMorphPerf = now;
      this.pendingTickerText = null;
      if (this.pendingTickerTimer !== null) {
        window.clearTimeout(this.pendingTickerTimer);
        this.pendingTickerTimer = null;
      }
      kineticText.clearElement(this.liveTickerEl);
      if (this.liveTickerEl.textContent !== text) {
        this.liveTickerEl.textContent = text;
      }
    } else {
      this.pendingTickerText = text;
      if (this.pendingTickerTimer === null) {
        this.pendingTickerTimer = window.setTimeout(() => {
          this.pendingTickerTimer = null;
          if (this.pendingTickerText) {
            const next = this.pendingTickerText;
            this.pendingTickerText = null;
            this.lastTickerMorphPerf = performance.now();
            kineticText.clearElement(this.liveTickerEl);
            if (this.liveTickerEl.textContent !== next) {
              this.liveTickerEl.textContent = next;
            }
          }
        }, Math.max(30, 120 - elapsed));
      }
    }
  }

  public updateTelemetry(m: Partial<TurnMetrics>): void {
    if (m.status !== undefined) {
      const httpStr =
        m.status === -1 ? 'PENDING' : m.status === 0 ? 'NET_ERR' : `HTTP ${m.status}`;
      kineticText.clearElement(this.metricHttpEl);
      if (this.metricHttpEl.textContent !== httpStr) {
        this.metricHttpEl.textContent = httpStr;
      }
    }
    if (m.ttfbMs !== undefined) {
      this.lastTtfb = m.ttfbMs;
      const ttfbText = m.ttfbMs > 0 ? `${m.ttfbMs} ms` : '-- ms';
      kineticText.clearElement(this.metricTtfbEl);
      if (this.metricTtfbEl.textContent !== ttfbText) {
        this.metricTtfbEl.textContent = ttfbText;
      }
    }
    if (m.tokPerSec !== undefined) {
      this.lastTps = m.tokPerSec;
      const tpsText = `${m.tokPerSec.toFixed(1)} tok/s`;
      kineticText.clearElement(this.metricTpsEl);
      if (this.metricTpsEl.textContent !== tpsText) {
        this.metricTpsEl.textContent = tpsText;
      }
    }
    if (m.protocolUsed) {
      kineticText.morphLabel(this.metricProtoEl, m.protocolUsed);
      kineticText.morphLabel(this.btnThinkPill, m.protocolUsed);
    }

    const prompt = m.promptTokens ?? 0;
    const cog = m.thoughtsTokens ?? 0;
    const out = m.outputTokens ?? 0;
    const scaleMax = Math.max(256, prompt + cog + out);

    if (m.promptTokens !== undefined) {
      this.gaugePromptText.textContent = String(prompt);
      this.gaugePromptBar.style.width = `${Math.min(100, (prompt / scaleMax) * 100)}%`;
    }
    if (m.thoughtsTokens !== undefined) {
      this.lastThoughtTokens = cog;
      this.gaugeCogText.textContent = String(cog);
      this.gaugeCogBar.style.width = `${Math.min(100, (cog / scaleMax) * 100)}%`;
    }
    if (m.outputTokens !== undefined) {
      this.gaugeOutText.textContent = String(out);
      this.gaugeOutBar.style.width = `${Math.min(100, (out / scaleMax) * 100)}%`;
    }

    this.renderLiveTicker(m.status === -1 || m.finishReason !== undefined);
  }

  public renderSessions(sessions: SessionRecord[], activeId: string): void {
    this.sessionSelectEl.replaceChildren();
    for (const ses of sessions) {
      const opt = document.createElement('option');
      opt.value = ses.id;
      opt.textContent = `${ses.title} (${ses.turnCount})`;
      opt.selected = ses.id === activeId;
      this.sessionSelectEl.appendChild(opt);
    }
  }

  public renderMemoryStack(turns: TurnRecord[]): void {
    this.memoryListEl.replaceChildren();
    if (turns.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'cognition-empty';
      empty.textContent = '// Context stack empty.';
      this.memoryListEl.appendChild(empty);
      return;
    }

    for (const turn of turns) {
      const item = document.createElement('div');
      item.className = 'stack-item';
      const preview = (turn.userText || '[OPTICAL]').replace(/\s+/g, ' ').slice(0, 42);
      const textWrap = document.createElement('div');
      textWrap.className = 'stack-item__text';
      textWrap.innerHTML = `
        <div class="stack-item__seq">SEQ // ${String(turn.seq).padStart(3, '0')} (${turn.metrics.totalTokens}T)</div>
        <div class="stack-item__preview"></div>
      `;
      textWrap.querySelector('.stack-item__preview')!.textContent = preview;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'hud-btn hud-btn--icon hud-btn--danger';
      delBtn.dataset.stackDel = turn.id;
      delBtn.setAttribute('data-tactile', 'true');
      delBtn.textContent = '✕';

      item.append(textWrap, delBtn);
      this.memoryListEl.appendChild(item);
    }
  }

  public pushWiretapPacket(pkt: WiretapPacket): void {
    this.wiretapPackets.push(pkt);
    if (this.wiretapPackets.length > MAX_WIRETAP_PACKETS) {
      this.wiretapPackets.shift();
    }

    this.chunkCounter += 1;
    this.lastBytes = pkt.bytes;
    this.wiretapChipCount.textContent = String(this.wiretapPackets.length);
    this.wiretapCountEl.textContent = `PACKETS: ${this.wiretapPackets.length} / ${MAX_WIRETAP_PACKETS}`;
    this.renderLiveTicker();

    // Blink Wiretap LED without forced reflow
    this.wiretapLed.classList.add('is-flashing');
    if (this.ledFlashTimer !== null) window.clearTimeout(this.ledFlashTimer);
    this.ledFlashTimer = window.setTimeout(() => {
      this.wiretapLed.classList.remove('is-flashing');
    }, 240);

    const row = document.createElement('div');
    row.className = 'wiretap-row';
    row.dataset.packetId = String(pkt.id);
    row.innerHTML = `
      <span><strong class="wiretap-row__dir--${pkt.dir}">${pkt.dir}</strong> #${pkt.id} ${pkt.summary}</span>
      <span>${pkt.bytes}B</span>
    `;
    this.wiretapListEl.appendChild(row);
    while (this.wiretapListEl.childElementCount > MAX_WIRETAP_PACKETS) {
      const removed = this.wiretapListEl.firstElementChild;
      if (removed === this.selectedWiretapRowEl) {
        this.selectedWiretapRowEl = null;
      }
      removed?.remove();
    }

    // Batched RAF auto-follow on JSON Wiretap list (pauses when user scrolls up)
    this.wiretapAutoScroll.scheduleScroll();

    if (pkt.dir === 'TX' || pkt.kind === 'ERR') {
      this.wiretapInspectorEl.textContent = pkt.rawJson;
      if (this.selectedWiretapRowEl && this.selectedWiretapRowEl !== row) {
        this.selectedWiretapRowEl.classList.remove('is-selected');
      }
      row.classList.add('is-selected');
      this.selectedWiretapRowEl = row;
    }
  }

  public clearWiretap(): void {
    this.wiretapPackets = [];
    this.selectedWiretapRowEl = null;
    this.wiretapListEl.replaceChildren();
    this.wiretapAutoScroll.resume(false);
    this.wiretapChipCount.textContent = '0';
    this.wiretapCountEl.textContent = `PACKETS: 0 / ${MAX_WIRETAP_PACKETS}`;
    this.wiretapInspectorEl.textContent =
      '// Buffer cleared. Select a TX/RX packet to inspect masked JSON payload.';
  }

  public selectLatestWiretapPacket(): void {
    if (this.selectedWiretapRowEl?.isConnected) return;

    const latest = this.wiretapPackets[this.wiretapPackets.length - 1];
    if (!latest) {
      this.wiretapInspectorEl.textContent = '// No Wiretap packets captured for this turn yet.';
      return;
    }

    const row = Array.from(
      this.wiretapListEl.querySelectorAll<HTMLElement>('[data-packet-id]')
    ).find((candidate) => Number(candidate.dataset.packetId) === latest.id);
    if (!row) return;

    this.selectedWiretapRowEl?.classList.remove('is-selected');
    row.classList.add('is-selected');
    this.selectedWiretapRowEl = row;
    this.wiretapInspectorEl.textContent = latest.rawJson;
  }
}
