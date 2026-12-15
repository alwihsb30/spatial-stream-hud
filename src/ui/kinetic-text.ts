export type KineticProfile = 'prose' | 'telemetry' | 'label';

export interface StreamTextOptions {
  showCaret?: boolean;
  profile?: KineticProfile;
  phaseKey?: string;
  sequentialInPhase?: boolean;
  transformDisplay?: (sliced: string, fullTarget: string, isDone: boolean) => string;
  onProgress?: (cursor: number, total: number, done: boolean) => void;
}

export interface RevealRichHtmlOptions {
  showCaret?: boolean;
  phaseKey?: string;
  sequentialInPhase?: boolean;
  onProgress?: (cursor: number, total: number, done: boolean) => void;
  onDone?: () => void;
}

export interface MorphLabelOptions {
  showCaret?: boolean;
}

interface PhasePacingState {
  windowSec: number;
  elapsedSec: number;
  sourceComplete: boolean;
  effectiveCps: number;
  timeWarpBlend: number;
}

interface TextEntry {
  kind: 'text';
  el: HTMLElement;
  rawTarget: string;
  cursor: number;
  accumSec: number;
  holdSec: number;
  showCaret: boolean;
  isMorph: boolean;
  profile: KineticProfile;
  phaseKey?: string;
  sequentialInPhase: boolean;
  lastMorphPerf: number;
  textNode: Text;
  caretEl: HTMLSpanElement;
  lastRendered: string;
  lastDoneEmitted: boolean;
  presentationWindowSec: number;
  presentationElapsedSec: number;
  adaptiveRateMult: number;
  transformDisplay?: (sliced: string, fullTarget: string, isDone: boolean) => string;
  onProgress?: (cursor: number, total: number, done: boolean) => void;
}

interface RichSegment {
  node: Text;
  full: string;
  startOffset: number;
  endOffset: number;
}

interface RichHtmlEntry {
  kind: 'rich';
  el: HTMLElement;
  rawHtml: string;
  segments: RichSegment[];
  totalChars: number;
  cursor: number;
  accumSec: number;
  holdSec: number;
  showCaret: boolean;
  phaseKey?: string;
  sequentialInPhase: boolean;
  presentationWindowSec: number;
  presentationElapsedSec: number;
  adaptiveRateMult: number;
  caretEl: HTMLSpanElement;
  lastSegIdx: number;
  onProgress?: (cursor: number, total: number, done: boolean) => void;
  onDone?: () => void;
}

type KineticEntry = TextEntry | RichHtmlEntry;

function getPunctuationHoldSec(ch: string, nextCh: string | undefined): number {
  const atTokenBoundary = nextCh === undefined || /\s/.test(nextCh);
  if (atTokenBoundary) {
    if (ch === '.' || ch === '!' || ch === '?') return 0.095;
    if (ch === ',' || ch === ';' || ch === ':' || ch === '—') return 0.045;
  }
  if (ch === '\n') return 0.03;
  return 0;
}

/**
 * Balanced anti-orphan wrapper that pre-computes stable word-wrap breaks against fullTarget
 * so words never jump lines mid-typing, and limits output to the rolling trailing `maxLines`.
 */
export function wrapBalancedCommsLines(
  sliced: string,
  fullTarget: string,
  maxChars = 62,
  maxLines = 3
): string {
  if (!sliced) return '';

  const normalizedFull = fullTarget.replace(/\s+/g, ' ').trim();
  const normalizedSliced = sliced.replace(/\s+/g, ' ').trimStart();
  const targetLen = normalizedSliced.length;

  if (!normalizedFull) return normalizedSliced;

  const words = normalizedFull.split(' ');
  const wrappedLines: string[][] = [];
  let curLine: string[] = [];
  let curLen = 0;

  for (const w of words) {
    const needed = curLine.length === 0 ? w.length : curLen + 1 + w.length;
    if (curLine.length > 0 && needed > maxChars) {
      wrappedLines.push(curLine);
      curLine = [w];
      curLen = w.length;
    } else {
      curLine.push(w);
      curLen = needed;
    }
  }
  if (curLine.length > 0) {
    wrappedLines.push(curLine);
  }

  // Anti-orphan balancing pass: pull 1 word down if a line ends up with a lonely 1-word orphan
  for (let i = 1; i < wrappedLines.length; i++) {
    const prev = wrappedLines[i - 1];
    const curr = wrappedLines[i];
    if (curr.length === 1 && prev.length >= 3) {
      const moved = prev.pop()!;
      curr.unshift(moved);
    }
  }

  // Also prevent top line of a 3-line rolling slice from holding a lonely 1-word sentence opener
  if (wrappedLines.length > maxLines) {
    const sliceStart = wrappedLines.length - maxLines;
    if (wrappedLines[sliceStart].length === 1 && wrappedLines[sliceStart + 1]?.length >= 3) {
      const pulled = wrappedLines[sliceStart + 1].shift()!;
      wrappedLines[sliceStart].push(pulled);
    }
  }

  const activeLines: string[] = [];
  let consumed = 0;

  for (let i = 0; i < wrappedLines.length; i++) {
    const lineStr = wrappedLines[i].join(' ');
    if (consumed >= targetLen) break;

    const avail = targetLen - consumed;
    const partial = avail >= lineStr.length ? lineStr : lineStr.slice(0, Math.max(0, avail));
    if (partial.length > 0) {
      activeLines.push(partial);
    }
    consumed += lineStr.length + 1; // +1 for the space joining lines
  }

  return activeLines.slice(-maxLines).join('\n');
}

/**
 * Append-safe rolling line window for verbose satellite micro-streams.
 * Wraps raw lines cleanly at word/JSON boundaries and returns trailing `maxLines`
 * WITHOUT altering the underlying append-only `rawTarget` string.
 */
export function formatRollingMicroWindow(
  sliced: string,
  maxLines = 6,
  maxCols = 52
): string {
  if (!sliced) return '';
  const sourceLines = sliced.split('\n');
  const wrapped: string[] = [];

  for (const rawLine of sourceLines) {
    if (rawLine.length <= maxCols) {
      wrapped.push(rawLine);
      continue;
    }
    let remaining = rawLine;
    while (remaining.length > maxCols) {
      let cut = remaining.lastIndexOf(' ', maxCols);
      if (cut < Math.floor(maxCols * 0.45)) {
        cut = maxCols;
      }
      wrapped.push(remaining.slice(0, cut).trimEnd());
      remaining = remaining.slice(cut).trimStart();
    }
    if (remaining.length > 0) {
      wrapped.push(remaining);
    }
  }

  return wrapped.slice(-maxLines).join('\n');
}

export class KineticTextEngine {
  private entries = new Map<HTMLElement, KineticEntry>();
  private phaseStates = new Map<string, PhasePacingState>();
  private activePhaseKey: string | null = null;
  private targetGearMult = 1.0;
  private currentGearMult = 1.0;
  private onCharAdvance?: (profile: KineticProfile, count: number) => void;

  private ensurePhaseState(phaseKey: string): PhasePacingState {
    let st = this.phaseStates.get(phaseKey);
    if (!st) {
      st = {
        windowSec: 3.6,
        elapsedSec: 0,
        sourceComplete: false,
        effectiveCps: 0,
        timeWarpBlend: 0
      };
      this.phaseStates.set(phaseKey, st);
    }
    return st;
  }

  public setActivePhase(phaseKey: string | null): void {
    this.activePhaseKey = phaseKey;
    if (phaseKey) {
      this.ensurePhaseState(phaseKey);
    }
  }

  public getActivePhase(): string | null {
    return this.activePhaseKey;
  }

  public setPhaseSourceComplete(phaseKey: string, complete: boolean): void {
    const st = this.ensurePhaseState(phaseKey);
    st.sourceComplete = complete;
  }

  public isPhaseDone(phaseKey: string): boolean {
    for (const [el, entry] of this.entries) {
      if (!el.isConnected) continue;
      if (entry.phaseKey !== phaseKey) continue;
      const total = entry.kind === 'text' ? entry.rawTarget.length : entry.totalChars;
      if (entry.cursor < total) return false;
    }
    return true;
  }

  public forceCompletePhase(phaseKey: string): void {
    for (const [el, entry] of this.entries) {
      if (entry.phaseKey === phaseKey) {
        this.forceCompleteElement(el);
      }
    }
  }

  public completeAllPhaseEntries(): void {
    for (const [el, entry] of this.entries) {
      if (entry.phaseKey) {
        this.forceCompleteElement(el);
      }
    }
  }

  public resetAllPhases(): void {
    this.phaseStates.clear();
    this.activePhaseKey = null;
  }

  public getActiveCaretForContainer(container: HTMLElement): HTMLElement | null {
    for (const [el, entry] of this.entries) {
      if (!el.isConnected) continue;
      if (el !== container && !container.contains(el)) continue;
      const total = entry.kind === 'text' ? entry.rawTarget.length : entry.totalChars;
      if (entry.cursor < total && entry.caretEl.isConnected && !entry.caretEl.hidden) {
        return entry.caretEl;
      }
    }
    return null;
  }

  public setGearMultiplier(mult: number): void {
    this.targetGearMult = Math.max(0.18, Math.min(3.0, mult));
  }

  public setAdaptiveRevealWindow(target: HTMLElement | string, durationSec: number): void {
    if (typeof target === 'string') {
      const prev = this.phaseStates.get(target);
      this.phaseStates.set(target, {
        windowSec: Math.max(0.5, durationSec),
        elapsedSec: 0,
        sourceComplete: prev?.sourceComplete ?? false,
        effectiveCps: 0,
        timeWarpBlend: 0
      });
      return;
    }
    const entry = this.entries.get(target);
    if (!entry) return;
    if (entry.phaseKey) {
      this.setAdaptiveRevealWindow(entry.phaseKey, durationSec);
    }
    entry.presentationWindowSec = Math.max(0.5, durationSec);
    entry.presentationElapsedSec = 0;
    entry.adaptiveRateMult = 1;
  }

  public getGearMultiplier(): number {
    return this.currentGearMult;
  }

  public setCharAdvanceHook(cb: (profile: KineticProfile, count: number) => void): void {
    this.onCharAdvance = cb;
  }

  private createCaretEl(): HTMLSpanElement {
    const span = document.createElement('span');
    span.className = 'kinetic-caret';
    span.textContent = '▍';
    span.setAttribute('aria-hidden', 'true');
    return span;
  }

  private ensureTextEntry(el: HTMLElement): TextEntry {
    const existing = this.entries.get(el);
    if (existing && existing.kind === 'text' && existing.textNode.parentNode === el) {
      return existing;
    }

    const textNode = document.createTextNode('');
    const caretEl = this.createCaretEl();
    caretEl.hidden = true;
    el.replaceChildren(textNode);

    const entry: TextEntry = {
      kind: 'text',
      el,
      rawTarget: '',
      cursor: 0,
      accumSec: 0,
      holdSec: 0,
      showCaret: true,
      isMorph: false,
      profile: 'prose',
      phaseKey: undefined,
      sequentialInPhase: false,
      lastMorphPerf: 0,
      textNode,
      caretEl,
      lastRendered: '',
      lastDoneEmitted: false,
      presentationWindowSec: 0,
      presentationElapsedSec: 0,
      adaptiveRateMult: 1
    };
    this.entries.set(el, entry);
    return entry;
  }

  private hasEarlierUnfinishedSequential(targetEntry: KineticEntry): boolean {
    if (!targetEntry.sequentialInPhase || !targetEntry.phaseKey) return false;
    for (const [el, entry] of this.entries) {
      if (!el.isConnected) continue;
      if (entry === targetEntry) return false;
      if (entry.phaseKey === targetEntry.phaseKey && entry.sequentialInPhase) {
        const total = entry.kind === 'text' ? entry.rawTarget.length : entry.totalChars;
        if (entry.cursor < total) return true;
      }
    }
    return false;
  }

  private isEntryPhaseGated(entry: KineticEntry): boolean {
    if (entry.phaseKey && this.activePhaseKey !== null && entry.phaseKey !== this.activePhaseKey) {
      return true;
    }
    if (entry.sequentialInPhase && this.hasEarlierUnfinishedSequential(entry)) {
      return true;
    }
    return false;
  }

  private syncTextEntryDom(entry: TextEntry): void {
    const total = entry.rawTarget.length;
    const done = entry.cursor >= total;
    const sliced = done ? entry.rawTarget : entry.rawTarget.slice(0, entry.cursor);
    const display = entry.transformDisplay
      ? entry.transformDisplay(sliced, entry.rawTarget, done)
      : sliced;

    if (display !== entry.lastRendered) {
      entry.textNode.data = display;
      entry.lastRendered = display;
    }
    const showNow = entry.showCaret && !done && total > 0 && !this.isEntryPhaseGated(entry);
    if (entry.caretEl.hidden !== !showNow) {
      entry.caretEl.hidden = !showNow;
    }
    if (showNow) {
      if (entry.caretEl.parentNode !== entry.el) {
        entry.el.appendChild(entry.caretEl);
      }
    } else if (entry.caretEl.parentNode) {
      entry.caretEl.remove();
    }

    if (entry.onProgress && (!done || !entry.lastDoneEmitted)) {
      entry.lastDoneEmitted = done;
      entry.onProgress(entry.cursor, total, done);
    }
  }

  /**
   * Append-aware 60 CPS text streamer. NEVER jumps to final length on STREAM_DONE.
   */
  public streamText(el: HTMLElement, targetText: string, opts: StreamTextOptions = {}): void {
    const entry = this.ensureTextEntry(el);
    const prevSlice = entry.rawTarget.slice(0, entry.cursor);
    const isExtension = targetText.startsWith(prevSlice);

    entry.transformDisplay = opts.transformDisplay;
    entry.onProgress = opts.onProgress;
    entry.showCaret = opts.showCaret ?? true;
    entry.isMorph = false;
    entry.profile = opts.profile ?? 'prose';
    entry.phaseKey = opts.phaseKey;
    entry.sequentialInPhase = opts.sequentialInPhase ?? false;
    if (opts.phaseKey) {
      this.ensurePhaseState(opts.phaseKey);
    }

    if (!isExtension) {
      entry.cursor = 0;
      entry.accumSec = 0;
      entry.holdSec = 0;
      entry.lastRendered = '';
    }
    entry.rawTarget = targetText;
    entry.lastDoneEmitted = false;
    this.syncTextEntryDom(entry);
  }

  /**
   * Idempotent 60 CPS label morpher for satellite statuses, telemetry, pills, headers.
   * Updates directly during rapid streaming ticks to prevent mid-word clipping/stuttering.
   */
  public morphLabel(el: HTMLElement, nextText: string, opts: MorphLabelOptions = {}): void {
    const now = performance.now();
    const existing = this.entries.get(el);
    if (existing && existing.kind === 'text' && existing.textNode.parentNode === el) {
      if (existing.rawTarget === nextText) {
        return;
      }
      if (existing.cursor < existing.rawTarget.length || now - existing.lastMorphPerf < 260) {
        existing.rawTarget = nextText;
        existing.cursor = nextText.length;
        existing.accumSec = 0;
        existing.holdSec = 0;
        existing.showCaret = opts.showCaret ?? false;
        existing.isMorph = true;
        existing.profile = 'label';
        existing.phaseKey = undefined;
        existing.sequentialInPhase = false;
        existing.lastMorphPerf = now;
        this.syncTextEntryDom(existing);
        return;
      }
    }

    const entry = this.ensureTextEntry(el);
    entry.rawTarget = nextText;
    entry.cursor = 0;
    entry.accumSec = 0;
    entry.holdSec = 0;
    entry.showCaret = opts.showCaret ?? false;
    entry.isMorph = true;
    entry.profile = 'label';
    entry.phaseKey = undefined;
    entry.sequentialInPhase = false;
    entry.lastMorphPerf = now;
    entry.transformDisplay = undefined;
    entry.onProgress = undefined;
    entry.lastRendered = '';
    entry.lastDoneEmitted = false;
    this.syncTextEntryDom(entry);
  }

  /**
   * Syntax/structure-preserving 60 CPS HTML reveal using DOM TextNode cursor walk (zero innerHTML thrash).
   */
  public revealRichHtml(
    container: HTMLElement,
    html: string,
    opts: RevealRichHtmlOptions = {}
  ): void {
    const prev = this.entries.get(container);
    if (prev && prev.kind === 'rich' && prev.rawHtml === html && container.isConnected) {
      prev.phaseKey = opts.phaseKey;
      prev.sequentialInPhase = opts.sequentialInPhase ?? false;
      prev.onProgress = opts.onProgress;
      return;
    }

    container.innerHTML = html;
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    const segments: RichSegment[] = [];
    let totalChars = 0;

    let current = walker.nextNode() as Text | null;
    while (current) {
      const parentEl = current.parentElement;
      const insideButton = Boolean(parentEl?.closest('button'));
      if (!insideButton && current.data.trim().length > 0) {
        const full = current.data;
        segments.push({
          node: current,
          full,
          startOffset: totalChars,
          endOffset: totalChars + full.length
        });
        current.data = '';
        totalChars += full.length;
      }
      current = walker.nextNode() as Text | null;
    }

    const caretEl = this.createCaretEl();
    caretEl.hidden = true;

    const entry: RichHtmlEntry = {
      kind: 'rich',
      el: container,
      rawHtml: html,
      segments,
      totalChars,
      cursor: 0,
      accumSec: 0,
      holdSec: 0,
      showCaret: opts.showCaret ?? true,
      phaseKey: opts.phaseKey,
      sequentialInPhase: opts.sequentialInPhase ?? false,
      presentationWindowSec: 0,
      presentationElapsedSec: 0,
      adaptiveRateMult: 1,
      caretEl,
      lastSegIdx: -1,
      onProgress: opts.onProgress,
      onDone: opts.onDone
    };
    if (opts.phaseKey) {
      this.ensurePhaseState(opts.phaseKey);
    }

    if (segments.length > 0 && entry.showCaret && !this.isEntryPhaseGated(entry)) {
      const firstNode = segments[0].node;
      firstNode.parentNode?.insertBefore(caretEl, firstNode.nextSibling);
      caretEl.hidden = totalChars === 0;
      entry.lastSegIdx = 0;
    }

    this.entries.set(container, entry);
  }

  private advanceRichDom(entry: RichHtmlEntry, prevCursor: number): void {
    const newCursor = entry.cursor;
    let activeSegIdx = -1;

    for (let i = 0; i < entry.segments.length; i++) {
      const seg = entry.segments[i];
      if (seg.endOffset <= prevCursor && seg.endOffset <= newCursor) {
        continue;
      }
      if (seg.startOffset >= newCursor) {
        break;
      }
      const nextCount = Math.min(seg.full.length, Math.max(0, newCursor - seg.startOffset));
      seg.node.data = nextCount >= seg.full.length ? seg.full : seg.full.slice(0, nextCount);
      activeSegIdx = i;
    }

    if (newCursor >= entry.totalChars) {
      entry.caretEl.remove();
      entry.lastSegIdx = -1;
      entry.onProgress?.(entry.cursor, entry.totalChars, true);
      entry.onDone?.();
      entry.onDone = undefined;
    } else {
      if (entry.showCaret && activeSegIdx >= 0 && activeSegIdx !== entry.lastSegIdx) {
        const activeNode = entry.segments[activeSegIdx].node;
        activeNode.parentNode?.insertBefore(entry.caretEl, activeNode.nextSibling);
        entry.caretEl.hidden = false;
        entry.lastSegIdx = activeSegIdx;
      }
      entry.onProgress?.(entry.cursor, entry.totalChars, false);
    }
  }

  public clearElement(el: HTMLElement): void {
    const existing = this.entries.get(el);
    if (existing?.kind === 'rich') {
      existing.caretEl.remove();
    }
    this.entries.delete(el);
    el.replaceChildren();
  }

  public abortElement(el: HTMLElement): void {
    const existing = this.entries.get(el);
    if (!existing) return;
    if (existing.kind === 'text') {
      existing.rawTarget = existing.rawTarget.slice(0, existing.cursor);
      existing.caretEl.hidden = true;
      existing.caretEl.remove();
      existing.onProgress?.(existing.cursor, existing.rawTarget.length, true);
    } else {
      existing.totalChars = existing.cursor;
      existing.caretEl.remove();
    }
  }

  /**
   * Stops active typing cursors at their current position (called ONLY on ABORT or new turn).
   */
  public abortAllStreams(elements?: HTMLElement[]): void {
    if (elements) {
      for (const el of elements) {
        this.abortElement(el);
      }
      return;
    }
    for (const [el, entry] of this.entries) {
      if (entry.kind === 'text' && entry.isMorph) continue;
      this.abortElement(el);
    }
  }

  public getActiveCount(): number {
    let active = 0;
    for (const entry of this.entries.values()) {
      if (entry.kind === 'text') {
        if (entry.cursor < entry.rawTarget.length) active++;
      } else if (entry.cursor < entry.totalChars) {
        active++;
      }
    }
    return active;
  }

  public forceCompleteElement(el: HTMLElement): void {
    const entry = this.entries.get(el);
    if (!entry) return;
    if (entry.kind === 'text') {
      entry.cursor = entry.rawTarget.length;
      entry.holdSec = 0;
      entry.accumSec = 0;
      this.syncTextEntryDom(entry);
    } else {
      const prev = entry.cursor;
      entry.cursor = entry.totalChars;
      entry.holdSec = 0;
      entry.accumSec = 0;
      this.advanceRichDom(entry, prev);
    }
  }

  public isDone(el: HTMLElement): boolean {
    const entry = this.entries.get(el);
    if (!entry) return true;
    return entry.kind === 'text'
      ? entry.cursor >= entry.rawTarget.length
      : entry.cursor >= entry.totalChars;
  }

  /**
   * Unified Bidirectional RAF Loop Driver:
   * - Dynamically decelerates short/early-finished streams to fill 3.0-4.2s organic windows cleanly
   * - Smoothly accelerates (time-warps) completed high-backlog buffers without truncation
   * - Enforces active-phase gating and sequential-in-phase reveal ordering
   */
  public tick(dt: number): void {
    const clampedDt = Math.min(dt, 0.05);
    this.currentGearMult +=
      (this.targetGearMult - this.currentGearMult) * (1 - Math.exp(-9 * clampedDt));

    const holdScale = 1 / Math.pow(this.currentGearMult, 0.85);
    let tickNonMorphAdvanced = 0;
    let dominantProfile: KineticProfile = 'prose';

    // Prune disconnected entries first
    for (const el of this.entries.keys()) {
      if (!el.isConnected) {
        this.entries.delete(el);
      }
    }

    // Compute dynamic phase-level pacing for activePhaseKey
    let activePhaseState: PhasePacingState | null = null;
    if (this.activePhaseKey !== null) {
      const st = this.ensurePhaseState(this.activePhaseKey);
      st.elapsedSec += clampedDt;
      let phaseBacklog = 0;
      let phaseProfile: KineticProfile = 'prose';

      for (const entry of this.entries.values()) {
        if (entry.phaseKey !== this.activePhaseKey) continue;
        const total = entry.kind === 'text' ? entry.rawTarget.length : entry.totalChars;
        const rem = Math.max(0, total - entry.cursor);
        if (rem > 0) {
          phaseBacklog += rem;
          if (entry.kind === 'text' && entry.profile === 'telemetry') {
            phaseProfile = 'telemetry';
          }
        }
      }

      const stateB = this.targetGearMult > 1.2;
      const fillTargetSec = Math.max(0.6, st.windowSec * 0.88);
      const remFillSec = Math.max(0.22, fillTargetSec - st.elapsedSec);
      const minCps = phaseProfile === 'telemetry' ? 30 : 24;
      const liveCapCps =
        (phaseProfile === 'telemetry' ? 165 : 105) * this.currentGearMult +
        Math.min(90, phaseBacklog * 0.06);

      let desiredCps = minCps;
      if (phaseBacklog > 0) {
        const windowCps = phaseBacklog / remFillSec;
        desiredCps = Math.max(minCps, Math.min(liveCapCps, windowCps));
        if (stateB) {
          desiredCps = Math.max(desiredCps, liveCapCps * 0.85);
        }
        if ((st.sourceComplete || stateB) && phaseBacklog > 180) {
          st.timeWarpBlend += (1 - st.timeWarpBlend) * (1 - Math.exp(-3.4 * clampedDt));
          const warpDrainSec = stateB
            ? Math.max(0.65, Math.min(1.4, remFillSec))
            : Math.max(0.95, remFillSec);
          const warpCps = Math.min(4200, phaseBacklog / warpDrainSec);
          desiredCps = desiredCps + (warpCps - desiredCps) * st.timeWarpBlend;
        } else {
          st.timeWarpBlend *= Math.exp(-4.0 * clampedDt);
        }
      }
      st.effectiveCps =
        st.effectiveCps <= 0
          ? desiredCps
          : st.effectiveCps + (desiredCps - st.effectiveCps) * (1 - Math.exp(-6.5 * clampedDt));
      activePhaseState = st;
    }

    const activeSequentialKeys = new Set<string>();

    for (const entry of this.entries.values()) {
      const gatedOut =
        Boolean(entry.phaseKey) &&
        this.activePhaseKey !== null &&
        entry.phaseKey !== this.activePhaseKey;

      if (entry.kind === 'text') {
        const total = entry.rawTarget.length;
        if (entry.cursor >= total) {
          if (!entry.caretEl.hidden || !entry.lastDoneEmitted) {
            this.syncTextEntryDom(entry);
          }
          continue;
        }
        if (gatedOut) {
          if (!entry.caretEl.hidden) {
            this.syncTextEntryDom(entry);
          }
          continue;
        }
        if (entry.sequentialInPhase && entry.phaseKey && activeSequentialKeys.has(entry.phaseKey)) {
          if (!entry.caretEl.hidden) {
            this.syncTextEntryDom(entry);
          }
          continue;
        }

        const backlog = total - entry.cursor;
        let effCps: number;
        let phaseTimeWarp = 0;

        if (entry.isMorph) {
          effCps = 95 * 1.15;
        } else if (entry.phaseKey && entry.phaseKey === this.activePhaseKey && activePhaseState) {
          effCps = activePhaseState.effectiveCps;
          phaseTimeWarp = activePhaseState.timeWarpBlend;
        } else {
          const baseCps =
            entry.profile === 'telemetry'
              ? 145 + Math.min(95, backlog * 0.16)
              : entry.profile === 'label'
                ? 95
                : 86 + Math.min(75, backlog * 0.11);
          let stageRateMult = this.currentGearMult;
          if (entry.presentationWindowSec > 0) {
            entry.presentationElapsedSec += clampedDt;
            const remainingSec = Math.max(
              0.24,
              entry.presentationWindowSec - entry.presentationElapsedSec
            );
            const desiredRate = backlog / Math.max(1, baseCps * remainingSec);
            const maxStageRate = Math.max(3.0, this.currentGearMult);
            const targetRate = Math.max(
              this.currentGearMult,
              Math.min(maxStageRate, desiredRate)
            );
            entry.adaptiveRateMult +=
              (targetRate - entry.adaptiveRateMult) * (1 - Math.exp(-3.6 * clampedDt));
            stageRateMult = Math.max(this.currentGearMult, entry.adaptiveRateMult);
          }
          effCps = baseCps * stageRateMult;
        }

        const charSec = 1 / Math.max(12, effCps);
        const maxCatchup = Math.max(8, Math.ceil(effCps * clampedDt * 1.45));

        if (entry.holdSec > 0) {
          entry.holdSec -= clampedDt;
          if (entry.holdSec > 0) {
            if (entry.sequentialInPhase && entry.phaseKey) {
              activeSequentialKeys.add(entry.phaseKey);
            }
            continue;
          }
          entry.accumSec += -entry.holdSec;
          entry.holdSec = 0;
        } else {
          entry.accumSec += clampedDt;
        }

        const suppressHold =
          entry.profile === 'telemetry' ||
          entry.profile === 'label' ||
          backlog > 160 ||
          phaseTimeWarp > 0.25;

        let advanced = 0;
        while (
          entry.accumSec >= charSec &&
          entry.cursor < total &&
          advanced < maxCatchup
        ) {
          entry.accumSec -= charSec;
          const ch = entry.rawTarget[entry.cursor];
          const nextCh = entry.rawTarget[entry.cursor + 1];
          entry.cursor += 1;
          advanced += 1;

          if (!suppressHold) {
            const pause = getPunctuationHoldSec(ch, nextCh) * holdScale;
            if (pause > 0.008) {
              entry.holdSec = pause;
              entry.accumSec = Math.min(entry.accumSec, charSec);
              break;
            }
          }
        }

        if (advanced > 0) {
          this.syncTextEntryDom(entry);
          if (!entry.isMorph) {
            tickNonMorphAdvanced += advanced;
            if (entry.profile === 'telemetry') {
              dominantProfile = 'telemetry';
            }
          }
        }

        if (entry.cursor < total && entry.sequentialInPhase && entry.phaseKey) {
          activeSequentialKeys.add(entry.phaseKey);
        }
      } else {
        const total = entry.totalChars;
        if (entry.cursor >= total) {
          if (entry.onDone) {
            entry.onDone();
            entry.onDone = undefined;
          }
          continue;
        }
        if (gatedOut) {
          continue;
        }
        if (entry.sequentialInPhase && entry.phaseKey && activeSequentialKeys.has(entry.phaseKey)) {
          continue;
        }

        const backlog = total - entry.cursor;
        let effCps: number;
        let phaseTimeWarp = 0;
        if (entry.phaseKey && entry.phaseKey === this.activePhaseKey && activePhaseState) {
          effCps = activePhaseState.effectiveCps;
          phaseTimeWarp = activePhaseState.timeWarpBlend;
        } else {
          const baseCps = 96 + Math.min(95, backlog * 0.12);
          effCps = Math.max(32, baseCps * this.currentGearMult);
        }

        const charSec = 1 / Math.max(18, effCps);
        const maxCatchup = Math.max(8, Math.ceil(effCps * clampedDt * 1.45));

        if (entry.holdSec > 0) {
          entry.holdSec -= clampedDt;
          if (entry.holdSec > 0) {
            if (entry.sequentialInPhase && entry.phaseKey) {
              activeSequentialKeys.add(entry.phaseKey);
            }
            continue;
          }
          entry.accumSec += -entry.holdSec;
          entry.holdSec = 0;
        } else {
          entry.accumSec += clampedDt;
        }

        const suppressHold = backlog > 160 || phaseTimeWarp > 0.25;
        const prevCursor = entry.cursor;
        let advanced = 0;
        while (
          entry.accumSec >= charSec &&
          entry.cursor < total &&
          advanced < maxCatchup
        ) {
          entry.accumSec -= charSec;
          const ch = this.charAtRichOffset(entry, entry.cursor);
          const nextCh =
            entry.cursor + 1 < total ? this.charAtRichOffset(entry, entry.cursor + 1) : undefined;
          entry.cursor += 1;
          advanced += 1;

          if (!suppressHold) {
            const pause = getPunctuationHoldSec(ch, nextCh) * holdScale;
            if (pause > 0.008) {
              entry.holdSec = pause;
              entry.accumSec = Math.min(entry.accumSec, charSec);
              break;
            }
          }
        }

        if (advanced > 0) {
          this.advanceRichDom(entry, prevCursor);
          tickNonMorphAdvanced += advanced;
        }

        if (entry.cursor < total && entry.sequentialInPhase && entry.phaseKey) {
          activeSequentialKeys.add(entry.phaseKey);
        }
      }
    }

    if (tickNonMorphAdvanced > 0) {
      this.onCharAdvance?.(dominantProfile, tickNonMorphAdvanced);
    }
  }

  private charAtRichOffset(entry: RichHtmlEntry, offset: number): string {
    for (const seg of entry.segments) {
      if (offset < seg.endOffset) {
        return seg.full[offset - seg.startOffset] ?? '';
      }
    }
    return '';
  }
}

export const kineticText = new KineticTextEngine();
