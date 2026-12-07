import { audioEngine } from '../services/audio-engine';
import { OrbitalNodeId } from '../types/protocol';

export interface EncoderStep {
  value: number | string;
  label: string;
}

export interface EncoderConfig {
  host: HTMLElement;
  title: string;
  min?: number;
  max?: number;
  step?: number;
  steps?: EncoderStep[];
  initialIndexOrValue: number | string;
  formatValue?: (val: number | string) => string;
  onChange: (val: number | string) => void;
}

export interface EncoderHandle {
  setSteps: (steps: EncoderStep[], value: number | string, title?: string) => void;
  setRange: (
    min: number,
    max: number,
    step: number,
    value: number,
    title?: string,
    formatValue?: (val: number | string) => string
  ) => void;
  setValue: (value: number | string) => void;
}

/**
 * Custom Detented Linear Encoder Slider with Pointer Capture & Notch Audio
 */
export function createEncoderSlider(cfg: EncoderConfig): EncoderHandle {
  const root = document.createElement('div');
  root.className = 'encoder-box';

  const head = document.createElement('div');
  head.className = 'encoder-box__head';
  const titleEl = document.createElement('span');
  titleEl.textContent = cfg.title;
  const valEl = document.createElement('span');
  valEl.className = 'encoder-box__val';
  head.append(titleEl, valEl);

  const track = document.createElement('div');
  track.className = 'encoder-track';
  track.tabIndex = 0;
  track.setAttribute('role', 'slider');
  track.setAttribute('data-tactile', 'true');

  const fill = document.createElement('div');
  fill.className = 'encoder-track__fill';
  const ticks = document.createElement('div');
  ticks.className = 'encoder-track__ticks';
  track.append(fill, ticks);
  root.append(head, track);
  cfg.host.replaceChildren(root);

  let mode: 'discrete' | 'range' = cfg.steps ? 'discrete' : 'range';
  let steps = cfg.steps ?? [];
  let min = cfg.min ?? 0;
  let max = cfg.max ?? 1;
  let step = cfg.step ?? 0.1;
  let formatValue = cfg.formatValue ?? ((v) => String(v));
  let currentValue: number | string = cfg.initialIndexOrValue;
  let lastDetentKey = '';

  const rebuildTicks = () => {
    const count = mode === 'discrete' ? Math.max(2, steps.length) : 21;
    ticks.replaceChildren();
    for (let i = 0; i < count; i++) {
      const tick = document.createElement('span');
      const isMajor = mode === 'discrete' || i % 5 === 0;
      tick.className = `encoder-tick${isMajor ? ' is-major' : ''}`;
      ticks.appendChild(tick);
    }
  };

  const applyVisual = (val: number | string, emitAudio: boolean) => {
    currentValue = val;
    let norm = 0;
    let display = '';

    if (mode === 'discrete') {
      const idx = Math.max(
        0,
        steps.findIndex((s) => s.value === val)
      );
      const safe = steps[idx] ?? steps[0];
      currentValue = safe.value;
      norm = steps.length > 1 ? idx / (steps.length - 1) : 1;
      display = safe.label;
    } else {
      const num = Number(val);
      const snapped = Math.round((num - min) / step) * step + min;
      const clamped = Number(Math.max(min, Math.min(max, snapped)).toFixed(4));
      currentValue = clamped;
      norm = max > min ? (clamped - min) / (max - min) : 0;
      display = formatValue(clamped);
    }

    const pct = Math.max(0, Math.min(100, norm * 100));
    fill.style.width = `${pct}%`;
    valEl.textContent = display;

    const key = String(currentValue);
    if (emitAudio && key !== lastDetentKey) {
      lastDetentKey = key;
      audioEngine.playDetent(norm);
    } else {
      lastDetentKey = key;
    }
  };

  const updateFromClientX = (clientX: number, emitChange: boolean) => {
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));

    let next: number | string;
    if (mode === 'discrete') {
      const idx = Math.round(ratio * Math.max(0, steps.length - 1));
      next = steps[idx]?.value ?? currentValue;
    } else {
      const raw = min + ratio * (max - min);
      next = Number((Math.round((raw - min) / step) * step + min).toFixed(4));
    }

    const changed = next !== currentValue;
    applyVisual(next, changed);
    if (emitChange && changed) {
      cfg.onChange(currentValue);
    }
  };

  track.addEventListener('pointerdown', (e) => {
    audioEngine.unlock();
    track.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX, true);
  });

  track.addEventListener('pointermove', (e) => {
    if (track.hasPointerCapture(e.pointerId)) {
      updateFromClientX(e.clientX, true);
    }
  });

  track.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const dir = e.key === 'ArrowRight' ? 1 : -1;
    if (mode === 'discrete') {
      const idx = Math.max(
        0,
        steps.findIndex((s) => s.value === currentValue)
      );
      const nextIdx = Math.max(0, Math.min(steps.length - 1, idx + dir));
      const next = steps[nextIdx].value;
      applyVisual(next, next !== currentValue);
      cfg.onChange(next);
    } else {
      const next = Number(
        Math.max(min, Math.min(max, Number(currentValue) + dir * step)).toFixed(4)
      );
      applyVisual(next, next !== currentValue);
      cfg.onChange(next);
    }
  });

  rebuildTicks();
  applyVisual(currentValue, false);

  return {
    setSteps(nextSteps, value, title) {
      mode = 'discrete';
      steps = nextSteps;
      if (title) titleEl.textContent = title;
      rebuildTicks();
      applyVisual(value, false);
    },
    setRange(nextMin, nextMax, nextStep, value, title, nextFormat) {
      mode = 'range';
      min = nextMin;
      max = nextMax;
      step = nextStep;
      if (title) titleEl.textContent = title;
      if (nextFormat) formatValue = nextFormat;
      rebuildTicks();
      applyVisual(value, false);
    },
    setValue(value) {
      applyVisual(value, false);
    }
  };
}

/**
 * Orbital Satellite Reticle (Strict Root ID Lock, 120ms Cooldown, Zero Regular Button Spam)
 */
const LOCK_COOLDOWN_MS = 120;

export class TactileHudController {
  private reticle: HTMLElement;
  private cursorReticleHost: HTMLElement | null;
  private cursorReticleSvg: SVGSVGElement | null;
  private ptrX = window.innerWidth * 0.5;
  private ptrY = window.innerHeight * 0.5;
  private smoothCursorX = this.ptrX;
  private smoothCursorY = this.ptrY;
  private cursorRotDeg = 0;
  private cursorScale = 1.0;
  private cursorClickKick = 0;
  private overPodSurface = false;
  private overOtherTextSurface = false;
  private podEl: HTMLElement | null;
  private coreScreenX = window.innerWidth * 0.5;
  private coreScreenY = window.innerHeight * 0.5;
  private coreScreenRadius = 110;
  private curX = this.ptrX - 12;
  private curY = this.ptrY - 12;
  private curW = 24;
  private curH = 24;

  private activeTargetId: string | null = null;
  private lockedEl: HTMLElement | null = null;
  private cachedRect: DOMRect | null = null;
  private lastLockPerf = 0;
  private shockTimer: number | null = null;

  constructor(reticleEl: HTMLElement) {
    this.reticle = reticleEl;
    this.cursorReticleHost = document.getElementById('cursor-reticle');
    this.cursorReticleSvg = this.cursorReticleHost?.querySelector('svg') ?? null;
    this.podEl = document.getElementById('orbital-inspector-pod');
    this.bindEvents();
  }

  public updateCoreBounds(x: number, y: number, radiusPx: number): void {
    this.coreScreenX = x;
    this.coreScreenY = y;
    this.coreScreenRadius = radiusPx;
  }

  private bindEvents(): void {
    window.addEventListener(
      'pointermove',
      (e) => {
        this.ptrX = e.clientX;
        this.ptrY = e.clientY;
        const target = e.target as HTMLElement | null;
        this.overPodSurface = Boolean(target?.closest('#orbital-inspector-pod'));
        this.overOtherTextSurface = Boolean(
          target?.closest(
            '#command-crosshair, #command-input, .hud-drawer, .hud-modal, input, textarea, select'
          )
        );
      },
      { passive: true }
    );

    window.addEventListener(
      'pointerdown',
      () => {
        this.cursorClickKick = 1.0;
      },
      { passive: true }
    );

    // Restrict reticle lock-on strictly to the 5 Orbital Satellites (.orbital-node[data-node-id])
    document.addEventListener('pointerover', (e) => {
      const target = (e.target as HTMLElement | null)?.closest<HTMLElement>(
        '.orbital-node[data-node-id]'
      );
      const nodeId = target?.dataset.nodeId ?? null;
      if (!target || !nodeId) return;
      if (nodeId === this.activeTargetId) return;

      const now = performance.now();
      this.activeTargetId = nodeId;
      this.lockedEl = target;
      this.cachedRect = target.getBoundingClientRect();
      this.reticle.classList.add('is-visible', 'is-locked');

      if (now - this.lastLockPerf >= LOCK_COOLDOWN_MS) {
        this.lastLockPerf = now;
        audioEngine.playHoverLock();
      }
    });

    document.addEventListener('pointerout', (e) => {
      if (!this.lockedEl || !this.activeTargetId) return;
      const related = (e.relatedTarget as HTMLElement | null)?.closest<HTMLElement>(
        '.orbital-node[data-node-id]'
      );
      if (related?.dataset.nodeId === this.activeTargetId) {
        return;
      }
      this.releaseLocked();
    });

    window.addEventListener(
      'scroll',
      () => {
        if (this.lockedEl) {
          this.cachedRect = this.lockedEl.getBoundingClientRect();
        }
      },
      { capture: true, passive: true }
    );

    window.addEventListener(
      'resize',
      () => {
        if (this.lockedEl) {
          this.cachedRect = this.lockedEl.getBoundingClientRect();
        }
      },
      { passive: true }
    );
  }

  private releaseLocked(): void {
    this.activeTargetId = null;
    this.lockedEl = null;
    this.cachedRect = null;
    this.reticle.classList.remove('is-visible', 'is-locked');
  }

  public triggerShockwave(clientX: number, clientY: number): void {
    document.documentElement.style.setProperty('--shock-x', `${clientX}px`);
    document.documentElement.style.setProperty('--shock-y', `${clientY}px`);
    document.body.classList.add('shock-pulse');
    if (this.shockTimer !== null) {
      window.clearTimeout(this.shockTimer);
    }
    this.shockTimer = window.setTimeout(() => {
      document.body.classList.remove('shock-pulse');
    }, 360);
  }

  public getActiveTargetId(): OrbitalNodeId | null {
    return this.activeTargetId as OrbitalNodeId | null;
  }

  public updateFrame(
    dt: number,
    lockedRect?: { left: number; top: number; width: number; height: number } | null
  ): void {
    const clampedDt = Math.min(dt, 0.05);

    // 1. Tactical Precision Cursor Reticle: smooth lerp inertia across entire viewport + Core/Satellite lock
    if (this.cursorReticleHost) {
      const inertiaRate = 1 - Math.exp(-18 * clampedDt);
      const vx = this.ptrX - this.smoothCursorX;
      const vy = this.ptrY - this.smoothCursorY;
      this.smoothCursorX += vx * inertiaRate;
      this.smoothCursorY += vy * inertiaRate;
      this.cursorClickKick *= Math.exp(-16 * clampedDt);

      const distToCore = Math.hypot(
        this.smoothCursorX - this.coreScreenX,
        this.smoothCursorY - this.coreScreenY
      );
      const isPodReadable =
        this.overPodSurface && (this.podEl?.classList.contains('is-open') ?? false);
      const overCore =
        !isPodReadable &&
        !this.overOtherTextSurface &&
        distToCore <= Math.max(58, Math.min(this.coreScreenRadius * 0.45, window.innerHeight * 0.34));
      const isLockedTarget = Boolean(this.activeTargetId) || overCore;
      const isTextDim = !isLockedTarget && (isPodReadable || this.overOtherTextSurface);

      this.cursorReticleHost.classList.toggle('is-target-lock', isLockedTarget);
      this.cursorReticleHost.classList.toggle('is-text-dim', isTextDim);
      this.cursorReticleHost.style.transform = `translate3d(${this.smoothCursorX.toFixed(1)}px, ${this.smoothCursorY.toFixed(1)}px, 0)`;

      if (this.cursorReticleSvg) {
        const velSpin = (vx - vy) * 0.16;
        const targetDeg = (isLockedTarget ? 45 : 0) + velSpin + this.cursorClickKick * 28;
        this.cursorRotDeg += (targetDeg - this.cursorRotDeg) * (1 - Math.exp(-14 * clampedDt));
        const targetScale = isLockedTarget ? 0.82 : isTextDim ? 0.54 : 1.0;
        this.cursorScale += (targetScale - this.cursorScale) * (1 - Math.exp(-14 * clampedDt));
        const finalScale = Math.max(0.45, this.cursorScale - this.cursorClickKick * 0.18);
        this.cursorReticleSvg.style.transform = `scale3d(${finalScale.toFixed(3)}, ${finalScale.toFixed(3)}, 1) rotate(${this.cursorRotDeg.toFixed(1)}deg)`;
      }
    }

    // 2. 4-Corner Magnetic Bracket on Hovered Orbital Satellite
    if (!this.lockedEl || !this.lockedEl.isConnected) {
      if (this.activeTargetId !== null) {
        this.releaseLocked();
      }
      return;
    }

    if (lockedRect === null && this.activeTargetId !== null) {
      this.releaseLocked();
      return;
    }
    if (lockedRect) {
      this.cachedRect = lockedRect as DOMRect;
    }
    const rect = this.cachedRect;
    if (!rect) return;
    const pad = 4;
    const targetX = rect.left - pad;
    const targetY = rect.top - pad;
    const targetW = rect.width + pad * 2;
    const targetH = rect.height + pad * 2;

    const rate = 1 - Math.exp(-22 * clampedDt);
    this.curX += (targetX - this.curX) * rate;
    this.curY += (targetY - this.curY) * rate;
    this.curW += (targetW - this.curW) * rate;
    this.curH += (targetH - this.curH) * rate;

    this.reticle.style.transform = `translate3d(${this.curX.toFixed(1)}px, ${this.curY.toFixed(1)}px, 0)`;
    this.reticle.style.width = `${this.curW.toFixed(1)}px`;
    this.reticle.style.height = `${this.curH.toFixed(1)}px`;
  }
}
