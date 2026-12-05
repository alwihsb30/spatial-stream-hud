import { CoreMood } from '../types/protocol';

export interface SmartBeat {
  text: string;
  emphasis: number;
  rawStartWord: number;
  rawEndWord: number;
  startChar: number;
  endChar: number;
  bareEndChar: number;
  hasCommaPause: boolean;
  hasSentencePause: boolean;
}

export interface SpokenTimingSnapshot {
  vocalEnabled: boolean;
  speakingOrQueued: boolean;
  ttsActuallyStarted: boolean;
  currentWordGlobalIndex: number;
  utteranceId: number;
  utteranceText: string;
  utteranceStarted: boolean;
  utteranceEnded: boolean;
  activeCharIndex: number;
}

export type PulsePhase = 'IDLE' | 'IMPLODE' | 'EXPAND' | 'HOLD' | 'OUTRO';

export interface PulseTickResult {
  active: boolean;
  phase: PulsePhase;
  wordText: string;
  beatIndex: number;
  totalBeats: number;
  syntheticPulse: number;
  syntheticBreath: number;
  finishedAll: boolean;
}

const SHORT_CONNECTORS = new Set([
  'di',
  'ke',
  'dari',
  'yang',
  'dan',
  'ini',
  'itu',
  'ada',
  'tak',
  'non',
  'pun',
  'per',
  'via',
  'atau',
  'pada',
  'bagi',
  'oleh',
  'saat',
  'agar',
  'bila',
  'jika',
  'the',
  'a',
  'an',
  'to',
  'of',
  'in',
  'is',
  'are',
  'was',
  'were',
  'on',
  'for',
  'at',
  'by',
  'or',
  'as',
  'it',
  'be',
  'we',
  'no',
  'so',
  'up',
  'if',
  'my',
  'our',
  'with',
  'from',
  'into'
]);

const IMPLODE_SEC = 0.064;
const EXPAND_SEC = 0.165;
const OUTRO_SEC = 0.105;

function cleanProseForCore(raw: string): string {
  return raw
    .replace(/\[MOOD:[^\]\n]*\]/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/```[\s\S]*$/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripPunct(token: string): string {
  return token.replace(/^[("'«[]+|[.,!?;:—)"'»\]]+$/g, '');
}

function isShortConnector(token: string): boolean {
  if (/[.,!?;:—]$/.test(token)) return false;
  const bare = stripPunct(token);
  if (!bare || bare.length > 4) return false;
  return SHORT_CONNECTORS.has(bare.toLowerCase());
}

function computeEmphasis(text: string, isMergedConnector = false): number {
  const bare = stripPunct(text);
  const parts = bare.split(/\s+/).filter(Boolean);
  const mainWord = parts[parts.length - 1] ?? bare;
  if (!isMergedConnector && SHORT_CONNECTORS.has(mainWord.toLowerCase())) {
    return 0.05;
  }
  // Loosened emphasis curve so content words & keywords drive dynamic 0.80 -> 1.08 -> 1.00 beats
  let emp =
    mainWord.length <= 3
      ? 0.16
      : mainWord.length <= 5
        ? 0.42
        : mainWord.length <= 7
          ? 0.64
          : 0.82;
  if (isMergedConnector && mainWord.length <= 4) {
    emp = Math.min(emp, 0.24);
  }
  if (/[!?]$/.test(text)) emp += 0.32;
  else if (/[,;:—]$/.test(text)) emp += 0.14;
  else if (/[.]$/.test(text)) emp += 0.10;

  if (/\d/.test(bare) || (mainWord.length >= 2 && mainWord === mainWord.toUpperCase())) {
    emp += 0.28;
  } else if (mainWord.length >= 5 && /^[A-ZÀ-Ý]/.test(mainWord)) {
    emp += 0.16;
  }
  return Math.max(0.04, Math.min(1.0, emp));
}

/**
 * Smart Beat Tokenizer: defaults to 1 word per beat, merging short connectors/prepositions
 * (<= 4 chars like di/ke/dari/yang/dan/the/to/of/in) with the adjacent word cleanly.
 * Tracks exact UTF-16 character spans in the cleaned string for strict SpeechSynthesis onboundary sync.
 */
export function tokenizeSmartBeats(rawText: string, isFinal: boolean): SmartBeat[] {
  const cleaned = cleanProseForCore(rawText);
  if (!cleaned) return [];

  interface WordSpan {
    text: string;
    startChar: number;
    endChar: number;
    bareEndChar: number;
  }

  let words: WordSpan[] = [];
  const wordRe = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = wordRe.exec(cleaned)) !== null) {
    const token = match[0];
    const startChar = match.index;
    const endChar = startChar + token.length;
    const trailMatch = token.match(/[.,!?;:—)"'»\]]+$/);
    const trailLen = trailMatch ? trailMatch[0].length : 0;
    const bareEndChar = Math.max(startChar + 1, endChar - trailLen);
    words.push({ text: token, startChar, endChar, bareEndChar });
  }
  if (words.length === 0) return [];

  // Hold incomplete trailing token during live SSE streaming
  if (!isFinal && !/[\s.,!?;:—]$/.test(rawText)) {
    words = words.slice(0, -1);
  }
  if (words.length === 0) return [];

  // Hold un-paired trailing connector so it merges with its companion instead of flashing solo
  if (!isFinal && isShortConnector(words[words.length - 1].text)) {
    words = words.slice(0, -1);
  }
  if (words.length === 0) return [];

  const beats: SmartBeat[] = [];
  let i = 0;

  while (i < words.length) {
    const first = words[i];
    const next = i + 1 < words.length ? words[i + 1] : null;
    if (next && isShortConnector(first.text) && first.text.length + 1 + next.text.length <= 18) {
      const merged = `${first.text} ${next.text}`;
      const tailChar = next.text.slice(-1);
      beats.push({
        text: merged,
        emphasis: computeEmphasis(merged, true),
        rawStartWord: i,
        rawEndWord: i + 1,
        startChar: first.startChar,
        endChar: next.endChar,
        bareEndChar: next.bareEndChar,
        hasCommaPause: /[,;:—]/.test(tailChar),
        hasSentencePause: /[.!?]/.test(tailChar)
      });
      i += 2;
    } else {
      const tailChar = first.text.slice(-1);
      beats.push({
        text: first.text,
        emphasis: computeEmphasis(first.text),
        rawStartWord: i,
        rawEndWord: i,
        startChar: first.startChar,
        endChar: first.endChar,
        bareEndChar: first.bareEndChar,
        hasCommaPause: /[,;:—]/.test(tailChar),
        hasSentencePause: /[.!?]/.test(tailChar)
      });
      i += 1;
    }
  }

  return beats;
}

export class CorePulseWordController {
  private stageEl = document.getElementById('core-pulse-stage')!;
  private frameEl = document.getElementById('core-pulse-frame')!;
  private wordEl = document.getElementById('core-pulse-word')!;
  private tagEl = document.getElementById('core-pulse-tag')!;
  private idxEl = document.getElementById('core-pulse-idx')!;

  private silentBeats: SmartBeat[] = [];
  private beats: SmartBeat[] = [];
  private streamFinalized = false;
  private gateOpen = false;
  private activeIdx = -1;
  private pendingNextIdx = -1;
  private activeUtteranceId = 0;
  private vocalModeUsed = false;
  private phase: PulsePhase = 'IDLE';
  private phaseSec = 0;
  private holdSec = 0;
  private finishedEmitted = false;
  private faultMode = false;
  private prevBeatHadPause = false;

  public resetForNewTurn(): void {
    this.silentBeats = [];
    this.beats = [];
    this.streamFinalized = false;
    this.gateOpen = false;
    this.activeIdx = -1;
    this.pendingNextIdx = -1;
    this.activeUtteranceId = 0;
    this.vocalModeUsed = false;
    this.phase = 'IDLE';
    this.phaseSec = 0;
    this.holdSec = 0;
    this.finishedEmitted = false;
    this.faultMode = false;
    this.prevBeatHadPause = false;
    this.tagEl.hidden = false;
    this.tagEl.textContent = 'TX // SYNC';
    this.idxEl.textContent = '00/00';
    this.wordEl.textContent = '';
    this.wordEl.classList.remove('is-emphatic');
    this.frameEl.style.transform = 'scale3d(1, 1, 1)';
    this.stageEl.hidden = true;
    this.stageEl.classList.remove('is-active', 'is-fault');
  }

  public clear(): void {
    this.resetForNewTurn();
  }

  public setMood(mood: CoreMood): void {
    if (this.faultMode) return;
    this.stageEl.dataset.pulseMood = mood;
  }

  public setGateOpen(open: boolean): void {
    this.gateOpen = open;
  }

  public isGateOpen(): boolean {
    return this.gateOpen;
  }

  public setCenterCoords(x: number, y: number, depthScale = 1): void {
    this.stageEl.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale3d(${depthScale.toFixed(3)}, ${depthScale.toFixed(3)}, 1)`;
  }

  public feedStreamText(rawText: string, isFinal: boolean): void {
    this.faultMode = false;
    this.tagEl.hidden = false;
    this.tagEl.textContent = 'TX // SYNC';
    this.stageEl.classList.remove('is-fault');
    this.silentBeats = tokenizeSmartBeats(rawText, isFinal);
    if (!this.vocalModeUsed) {
      this.beats = this.silentBeats;
      if (this.activeIdx >= this.beats.length) {
        this.activeIdx = Math.max(-1, this.beats.length - 1);
      }
    }
    if (isFinal) {
      this.streamFinalized = true;
    }
  }

  public showFaultAlert(code: string, message: string): void {
    this.resetForNewTurn();
    this.faultMode = true;
    this.stageEl.dataset.pulseMood = 'FAULT';
    this.stageEl.classList.add('is-fault');
    this.tagEl.textContent = `FAULT // ${code}`;
    this.tagEl.hidden = false;
    this.silentBeats = tokenizeSmartBeats(message, true);
    this.beats = this.silentBeats;
    this.streamFinalized = true;
    this.gateOpen = true;
  }

  public isActive(): boolean {
    return this.phase !== 'IDLE' && !this.stageEl.hidden;
  }

  private findBeatIndexForChar(beats: SmartBeat[], charIndex: number): number {
    if (beats.length === 0) return -1;
    if (charIndex <= 0) return 0;
    for (let i = 0; i < beats.length; i++) {
      if (charIndex < beats[i].bareEndChar) {
        return i;
      }
    }
    for (let i = 0; i < beats.length; i++) {
      if (charIndex < beats[i].endChar) {
        return i;
      }
    }
    return beats.length - 1;
  }

  private displayBeat(idx: number): void {
    const beat = this.beats[idx];
    if (!beat) return;
    this.wordEl.textContent = beat.text;
    this.wordEl.classList.toggle('is-emphatic', beat.emphasis >= 0.42);
    this.idxEl.textContent = `${String(idx + 1).padStart(2, '0')}/${String(this.beats.length).padStart(2, '0')}`;
    this.stageEl.hidden = false;
    this.stageEl.classList.add('is-active');
  }

  public tick(
    dt: number,
    spoken: SpokenTimingSnapshot,
    liveVocalPulse: number
  ): PulseTickResult {
    const clampedDt = Math.min(dt, 0.05);

    const idleResult: PulseTickResult = {
      active: false,
      phase: 'IDLE',
      wordText: '',
      beatIndex: -1,
      totalBeats: this.beats.length,
      syntheticPulse: 0,
      syntheticBreath: 0,
      finishedAll: false
    };

    if (!this.gateOpen) {
      return idleResult;
    }

    const useStrictVocalMode = !this.faultMode && spoken.vocalEnabled;
    let vocalAllowAdvance = false;
    let vocalTargetBeatIdx = -1;
    let vocalShouldClose = false;

    if (useStrictVocalMode) {
      this.vocalModeUsed = true;

      if (!spoken.utteranceStarted || spoken.utteranceId <= 0 || !spoken.utteranceText) {
        if (!spoken.speakingOrQueued) {
          if (this.activeIdx >= 0 && this.phase !== 'OUTRO') {
            this.phase = 'OUTRO';
            this.phaseSec = 0;
            vocalShouldClose = true;
          } else if (this.activeIdx === -1) {
            return idleResult;
          }
        } else if (this.activeIdx === -1) {
          // Strict utterance.onstart gating: stay hidden until onstart fires
          return idleResult;
        }
        // If activeIdx >= 0 while awaiting next utterance's onstart, hold still without advancing
      } else {
        if (this.activeUtteranceId !== spoken.utteranceId) {
          const nextBeats = tokenizeSmartBeats(spoken.utteranceText, true);
          if (nextBeats.length === 0) {
            return idleResult;
          }
          this.beats = nextBeats;
          this.streamFinalized = true;
          this.activeUtteranceId = spoken.utteranceId;
          const startIdx = this.findBeatIndexForChar(this.beats, Math.max(0, spoken.activeCharIndex));
          this.activeIdx = startIdx;
          this.pendingNextIdx = -1;
          this.phase = 'EXPAND';
          this.phaseSec = 0;
          this.holdSec = 0;
          this.displayBeat(this.activeIdx);
        }

        vocalAllowAdvance = !spoken.utteranceEnded;
        vocalTargetBeatIdx = Math.max(
          this.activeIdx,
          this.findBeatIndexForChar(this.beats, Math.max(0, spoken.activeCharIndex))
        );
      }
    } else if (!this.faultMode) {
      if (this.vocalModeUsed) {
        if (this.activeIdx >= 0 && this.phase !== 'OUTRO') {
          this.phase = 'OUTRO';
          this.phaseSec = 0;
        } else if (this.activeIdx === -1) {
          return idleResult;
        }
      } else {
        this.beats = this.silentBeats;
      }
    }

    if (this.beats.length === 0) {
      return idleResult;
    }

    if (this.activeIdx === -1) {
      if (useStrictVocalMode) {
        return idleResult;
      }
      this.activeIdx = 0;
      this.phase = 'EXPAND';
      this.phaseSec = 0;
      this.holdSec = 0;
      this.displayBeat(0);
    }

    let syntheticPulse = 0;
    let syntheticBreath = 0;
    let scale = 1;
    let letterSpacingEm = 0.14;
    let finishedAll = false;

    this.phaseSec += clampedDt;

    if (this.phase === 'IMPLODE') {
      const nextIdxPeek =
        this.pendingNextIdx >= 0 && this.pendingNextIdx < this.beats.length
          ? this.pendingNextIdx
          : Math.min(this.beats.length - 1, this.activeIdx + 1);
      const nextEmp = this.beats[nextIdxPeek]?.emphasis ?? 0.25;
      // Dynamic contract-without-fade: light words ~0.92, emphatic keywords/exclamations down to 0.80
      const targetContract = 0.926 - nextEmp * 0.126;
      const u = Math.min(1, this.phaseSec / IMPLODE_SEC);
      const ease = 0.5 - 0.5 * Math.cos(u * Math.PI);
      scale = 1 - (1 - targetContract) * ease;
      letterSpacingEm = 0.14 - (1 - scale) * 0.18;
      syntheticBreath = this.prevBeatHadPause ? -0.16 * Math.sin(u * Math.PI) : 0;

      if (this.phaseSec >= IMPLODE_SEC) {
        this.activeIdx = nextIdxPeek;
        this.pendingNextIdx = -1;
        this.displayBeat(this.activeIdx);
        this.phase = 'EXPAND';
        this.phaseSec = 0;
        this.holdSec = 0;
        scale = targetContract;
        letterSpacingEm = 0.14 - (1 - scale) * 0.18;
      }
    } else if (this.phase === 'EXPAND') {
      const beat = this.beats[this.activeIdx];
      const emp = beat ? beat.emphasis : 0.3;
      const startScale = 0.926 - emp * 0.126;
      // Light word -> ~0.92 -> 1.00; Strong keyword/exclamation -> 0.80 -> 1.08 -> 1.00
      const peak = 1.0 + Math.max(0, emp - 0.12) * (0.082 / 0.88);
      const riseDur = 0.076;

      if (this.phaseSec < riseDur) {
        const u = Math.max(0, this.phaseSec / riseDur);
        const easeOut = 1 - Math.pow(1 - u, 3);
        scale = startScale + (peak - startScale) * easeOut;
      } else {
        const settleDur = Math.max(0.02, EXPAND_SEC - riseDur);
        const u = Math.min(1, (this.phaseSec - riseDur) / settleDur);
        const easeSettle = 0.5 - 0.5 * Math.cos(u * Math.PI);
        scale = peak + (1.0 - peak) * easeSettle;
      }
      letterSpacingEm = Math.max(0.11, Math.min(0.165, 0.14 + (scale - 1.0) * 0.22));

      const bell = 0.5 - 0.5 * Math.cos(Math.min(1, this.phaseSec / EXPAND_SEC) * Math.PI * 2);
      syntheticPulse = (0.12 + Math.pow(emp, 1.08) * 0.66) * bell;

      if (useStrictVocalMode && vocalAllowAdvance && vocalTargetBeatIdx > this.activeIdx + 1) {
        const curBeat = this.beats[this.activeIdx];
        this.prevBeatHadPause = Boolean(curBeat?.hasCommaPause || curBeat?.hasSentencePause);
        this.pendingNextIdx = vocalTargetBeatIdx;
        this.phase = 'IMPLODE';
        this.phaseSec = 0;
      } else if (this.phaseSec >= EXPAND_SEC) {
        this.phase = 'HOLD';
        this.phaseSec = 0;
      }
    } else if (this.phase === 'HOLD') {
      this.holdSec += clampedDt;
      scale = 1.0 + liveVocalPulse * 0.022;
      letterSpacingEm = 0.14;

      const curBeat = this.beats[this.activeIdx];
      if (useStrictVocalMode) {
        if (vocalShouldClose || (!spoken.speakingOrQueued && !vocalAllowAdvance)) {
          this.phase = 'OUTRO';
          this.phaseSec = 0;
        } else if (
          vocalAllowAdvance &&
          vocalTargetBeatIdx > this.activeIdx &&
          this.activeIdx + 1 < this.beats.length
        ) {
          this.prevBeatHadPause = Boolean(curBeat?.hasCommaPause || curBeat?.hasSentencePause);
          this.pendingNextIdx = Math.min(this.beats.length - 1, vocalTargetBeatIdx);
          this.phase = 'IMPLODE';
          this.phaseSec = 0;
        }
      } else {
        const isTwoWordOrLong = curBeat
          ? curBeat.rawEndWord > curBeat.rawStartWord || curBeat.text.length >= 9
          : false;
        const organicHold =
          (isTwoWordOrLong ? 0.33 : 0.28) +
          (curBeat?.hasCommaPause ? 0.08 : 0) +
          (curBeat?.hasSentencePause ? 0.14 : 0);

        if (this.activeIdx + 1 < this.beats.length) {
          if (this.holdSec >= organicHold) {
            this.prevBeatHadPause = Boolean(curBeat?.hasCommaPause || curBeat?.hasSentencePause);
            this.pendingNextIdx = this.activeIdx + 1;
            this.phase = 'IMPLODE';
            this.phaseSec = 0;
          }
        } else if (this.streamFinalized && this.holdSec >= 0.95) {
          this.phase = 'OUTRO';
          this.phaseSec = 0;
        }
      }
    } else if (this.phase === 'OUTRO') {
      const u = Math.min(1, this.phaseSec / OUTRO_SEC);
      const easeOut = 0.5 - 0.5 * Math.cos(u * Math.PI);
      scale = 1.0 - 0.22 * easeOut;
      letterSpacingEm = 0.14 - 0.025 * easeOut;
      syntheticBreath = -0.22 * Math.sin(u * Math.PI);

      if (this.phaseSec >= OUTRO_SEC) {
        this.clear();
        if (!this.finishedEmitted) {
          this.finishedEmitted = true;
          finishedAll = true;
        }
        return {
          active: false,
          phase: 'IDLE',
          wordText: '',
          beatIndex: -1,
          totalBeats: 0,
          syntheticPulse,
          syntheticBreath,
          finishedAll
        };
      }
    }

    this.frameEl.style.transform = `scale3d(${scale.toFixed(3)}, ${scale.toFixed(3)}, 1)`;
    this.wordEl.style.letterSpacing = `${letterSpacingEm.toFixed(3)}em`;
    this.stageEl.dataset.pulsePhase = this.phase;

    return {
      active: this.isActive(),
      phase: this.phase,
      wordText: this.beats[this.activeIdx]?.text ?? '',
      beatIndex: this.activeIdx,
      totalBeats: this.beats.length,
      syntheticPulse,
      syntheticBreath,
      finishedAll
    };
  }
}
