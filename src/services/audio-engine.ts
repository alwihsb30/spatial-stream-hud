import { CoreMood, MOOD_PROFILES } from '../types/protocol';
import { SpeechRecognitionInstance } from '../types/speech';
import { SpokenTimingSnapshot } from '../ui/core-pulse-word';

const MUTE_KEY = 'aegis_mk85_sfx_mute';
const VOCAL_KEY = 'aegis_mk85_vocal_v2';

export interface SpeechSafeGainInput {
  baseGain: number;
  intensity?: number;
  ttsSpeaking: boolean;
  muted: boolean;
  maxGain?: number;
}

/**
 * Pure gain-staging helper ensuring heavy machinery SFX yield cleanly to TTS voice
 * (`0.28x` ducking) and never clip or exceed master headroom (`<= 0.44`).
 */
export function computeSpeechSafeSfxGain(input: SpeechSafeGainInput): number {
  if (input.muted) return 0;
  const safeBase = Number.isFinite(input.baseGain) ? Math.max(0, input.baseGain) : 0;
  const rawIntensity = input.intensity ?? 1;
  const safeIntensity = Number.isFinite(rawIntensity) ? Math.max(0, Math.min(1.5, rawIntensity)) : 1;
  const rawMax = input.maxGain ?? 0.44;
  const maxCeiling = Number.isFinite(rawMax) ? Math.max(0, Math.min(0.44, rawMax)) : 0.44;
  const duckScale = input.ttsSpeaking ? 0.28 : 1.0;
  return Math.min(maxCeiling, safeBase * safeIntensity * duckScale);
}

export interface VoiceTranscriptUpdate {
  committed: string;
  interim: string;
  isFinal: boolean;
}

export interface VoiceCallbacks {
  onTranscript: (update: VoiceTranscriptUpdate) => void;
  onStatus: (statusText: string, active: boolean, isError?: boolean) => void;
  onComplete?: (finalText: string, hadError: boolean) => void;
}

interface SyllableBeat {
  charIndex: number;
  wordEndChar: number;
  wordIndex: number;
  startSec: number;
  durSec: number;
  strength: number;
  formant: number;
  breath: number;
  isPause: boolean;
}

interface QueuedUtterance {
  id: number;
  cleanText: string;
  lang: 'id' | 'en';
  wordCount: number;
  timeline: SyllableBeat[];
}

interface ActiveUtteranceState {
  item: QueuedUtterance;
  genId: number;
  started: boolean;
  ended: boolean;
  startPerf: number;
  hasRealWordBoundaries: boolean;
  fallbackActive: boolean;
  activeCharIndex: number;
  activeWordIndex: number;
}

const STOP_WORDS = new Set([
  'yang',
  'dan',
  'di',
  'ke',
  'dari',
  'ini',
  'itu',
  'untuk',
  'dengan',
  'pada',
  'atau',
  'juga',
  'akan',
  'sudah',
  'telah',
  'oleh',
  'sebagai',
  'the',
  'a',
  'an',
  'and',
  'to',
  'of',
  'in',
  'on',
  'is',
  'are',
  'was',
  'were',
  'for',
  'with',
  'by',
  'that',
  'this',
  'at',
  'as',
  'it'
]);

// Mainframe FSK (Frequency-Shift Keying) harmonic register (Hz) — 100% electronic machine tones
const MAINFRAME_BUS_FREQS = [196.0, 220.0, 261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];

function detectDominantLang(text: string): 'id' | 'en' {
  const idHits = (
    text.match(
      /\b(yang|dan|di|ke|dari|ini|itu|untuk|dengan|bisa|tidak|gak|nggak|apa|bagaimana|kenapa|tolong|buatkan|jelaskan|saya|aku|kamu|kita|adalah|pada|atau|juga|sudah|akan|gimana|coba|sekarang|kalau|buat|baik|siap|sistem|proses|sedang)\b/gi
    ) || []
  ).length;
  const enHits = (
    text.match(
      /\b(the|and|is|are|was|were|to|of|in|for|with|that|this|you|can|how|why|what|please|make|explain|system|ready|running|here|there|will|would)\b/gi
    ) || []
  ).length;
  return idHits > enHits ? 'id' : 'en';
}

function cleanSpeechText(raw: string): string {
  return raw
    .replace(/\[MOOD:[^\]\n]*\]/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/```[\s\S]*$/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_~>#|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compileSyllableTimeline(
  text: string,
  rate: number
): { beats: SyllableBeat[]; wordCount: number } {
  const beats: SyllableBeat[] = [];
  const tokens = text.match(/[A-Za-zÀ-ÿ0-9']+|[.,;!?—]+/g) || [];
  let cursorTime = 0;
  let searchPos = 0;
  let wordCounter = 0;

  for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
    const tok = tokens[tIdx];
    const foundAt = text.indexOf(tok, searchPos);
    const charIndex = foundAt >= 0 ? foundAt : searchPos;
    const wordEndChar = charIndex + tok.length;
    searchPos = wordEndChar;

    if (/^[.,;!?—]+$/.test(tok)) {
      const isMajor = /[.!?]/.test(tok);
      const pauseSec = isMajor ? 0.25 : 0.14;
      const formant = tok.includes('?') ? 0.88 : isMajor ? 0.22 : 0.34;
      beats.push({
        charIndex,
        wordEndChar,
        wordIndex: Math.max(0, wordCounter - 1),
        startSec: cursorTime,
        durSec: pauseSec,
        strength: 0,
        formant,
        breath: isMajor ? -0.32 : -0.18,
        isPause: true
      });
      cursorTime += pauseSec;
      continue;
    }

    const thisWordIdx = wordCounter++;
    const lower = tok.toLowerCase();
    const isStop = STOP_WORDS.has(lower);
    const isNumericOrAcronym = /\d/.test(tok) || (tok.length >= 2 && tok === tok.toUpperCase());
    const nextTok = tokens[tIdx + 1] ?? '';
    const beforePunctEmphasis = nextTok.includes('!') || nextTok.includes('?') ? 0.22 : 0;
    const isRisingQuestion = nextTok.includes('?');
    const isDeclinePeriod = nextTok.includes('.');

    const vowelClusters = tok.match(/[aiueoy]+/gi);
    const sylCount = Math.max(1, vowelClusters ? vowelClusters.length : 1);
    const baseSylDur = (0.084 + Math.min(0.036, tok.length * 0.0035)) / Math.max(0.6, rate);
    const hasPlosive = /[pbtdkgcj]/i.test(tok);

    let wordBase = isStop ? 0.05 : tok.length <= 4 ? 0.18 : 0.28;
    if (!isStop && tok.length >= 7) wordBase += 0.18;
    if (isNumericOrAcronym) wordBase += 0.22;
    wordBase += beforePunctEmphasis;
    if (isDeclinePeriod && !isNumericOrAcronym) wordBase *= 0.86;

    for (let s = 0; s < sylCount; s++) {
      const cluster = (vowelClusters?.[s] || 'a').toLowerCase();
      let formant = /[aoe]/.test(cluster) ? 0.8 : /[i]/.test(cluster) ? 0.42 : 0.56;
      if (isRisingQuestion && s === sylCount - 1) {
        formant = 0.88;
      }
      const sylScale = s === 0 ? 1.12 : 0.72;
      const rawStrength = wordBase * sylScale + (s === 0 && hasPlosive && !isStop ? 0.08 : 0);
      const strength = Math.max(0.04, Math.min(0.88, rawStrength));
      beats.push({
        charIndex,
        wordEndChar,
        wordIndex: thisWordIdx,
        startSec: cursorTime,
        durSec: baseSylDur,
        strength,
        formant,
        breath: 0,
        isPause: false
      });
      cursorTime += baseSylDur;
    }

    cursorTime += (isStop ? 0.022 : 0.036) / Math.max(0.6, rate);
  }

  return { beats, wordCount: wordCounter };
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private preCompressorBus: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private turbineNoiseBuffer: AudioBuffer | null = null;
  private muted: boolean =
    typeof localStorage !== 'undefined' && localStorage.getItem(MUTE_KEY) === '1';

  // Voice Input & Dual-Feed Mic FFT
  private recognition: SpeechRecognitionInstance | null = null;
  private micStream: MediaStream | null = null;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private micAnalyser: AnalyserNode | null = null;
  private voiceActive = false;
  private useSyntheticMicWave = false;
  private voiceGenId = 0;
  private voiceCommittedText = '';
  private voiceLatestInterim = '';
  private voiceHadError = false;
  private skipMicAnalyserForSession = false;
  private micAttachedPerf = 0;
  private activeVoiceCallbacks: VoiceCallbacks | null = null;

  // Natural Spoken AI (VOCAL: ON Default) + Dual-Lock Syllable Envelope
  private vocalOutEnabled: boolean =
    typeof localStorage === 'undefined' || localStorage.getItem(VOCAL_KEY) !== '0';
  private cachedVoices: SpeechSynthesisVoice[] = [];
  private turnLangLock: 'id' | 'en' | null = null;
  private preferredLocaleLock: string | null = null;
  private ttsRawBuffer = '';
  private ttsFenceCarry = '';
  private ttsInCodeFence = false;
  private ttsSpeaking = false;
  private ttsStartedInTurn = false;
  private nextUtteranceId = 0;
  private speechGenId = 0;
  private cancelCooldownUntil = 0;
  private pumpTimer: number | null = null;
  private currentSynthUtterance: SpeechSynthesisUtterance | null = null;
  private utteranceQueue: QueuedUtterance[] = [];
  private activeUtterance: ActiveUtteranceState | null = null;
  private activeBeatIdx = 0;
  private utterStartPerf = 0;
  private vocalPulse = 0;
  private vocalFormant = 0.45;
  private vocalBreath = 0;
  private boundaryPulseBoost = 0;
  private moodRate = 1.02;
  private moodPitch = 0.98;
  private turnCompletedWords = 0;
  private activeUtteranceWordOffset = 0;

  // Continuous Overcharge Turbine Synth
  private overchargeOsc1: OscillatorNode | null = null;
  private overchargeOsc2: OscillatorNode | null = null;
  private overchargeSubOsc: OscillatorNode | null = null;
  private overchargeFilter: BiquadFilterNode | null = null;
  private overchargeGain: GainNode | null = null;

  // Rate limiters for Core Sovereign OS tactile machinery cues
  private lastVernierRatchetPerf = 0;
  private lastBrakePerf = 0;
  private lastResonanceTapPerf = 0;
  private lastFocusLockPerf = 0;
  private lastSonarPerf = 0;

  // Heavy Reactor Compute Turbine (42Hz + 84Hz + 126Hz + Detuned Saw + LFO Modulated Resonant Lowpass)
  private cogOscSub42: OscillatorNode | null = null;
  private cogOscOct84: OscillatorNode | null = null;
  private cogOscDetune: OscillatorNode | null = null;
  private cogOscFifth: OscillatorNode | null = null;
  private cogLfo: OscillatorNode | null = null;
  private cogLfoGain: GainNode | null = null;
  private cogFilter: BiquadFilterNode | null = null;
  private cogPanner: StereoPannerNode | null = null;
  private cogGain: GainNode | null = null;
  private cognitionHumActive = false;
  private cognitionEnergy = 0;
  private cognitionEntropy = 0.5;
  private cognitionStateB = false;
  private cogRevSmooth = 0;
  private dataBusImpulse = 0;
  private lastDataBusPerf = 0;
  private lastStageBusPerf = 0;
  private dataBusStepIdx = 0;
  private nextDataTickJitterMs = 0;

  constructor() {
    this.initVoiceCatalog();
  }

  private initVoiceCatalog(): void {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const load = () => {
      try {
        this.cachedVoices = window.speechSynthesis.getVoices();
      } catch {
        this.cachedVoices = [];
      }
    };
    load();
    try {
      window.speechSynthesis.addEventListener?.('voiceschanged', load);
    } catch {
      // ignore on older engines
    }
  }

  private pickBestVoice(lang: 'id' | 'en'): SpeechSynthesisVoice | null {
    if (this.cachedVoices.length === 0 && 'speechSynthesis' in window) {
      try {
        this.cachedVoices = window.speechSynthesis.getVoices();
      } catch {
        this.cachedVoices = [];
      }
    }
    if (this.cachedVoices.length === 0) return null;

    const matching = this.cachedVoices.filter((v) => v.lang.toLowerCase().startsWith(lang));
    if (matching.length === 0) {
      return null;
    }

    let best: SpeechSynthesisVoice | null = null;
    let bestScore = -1;
    const preferredLocale =
      this.preferredLocaleLock || (lang === 'id' ? 'id-id' : 'en-us');

    for (const v of matching) {
      let score = 0;
      const vLang = v.lang.toLowerCase();
      if (v.localService) {
        // Strongly prioritize local Chrome/OS voices for low startup latency and reliable onboundary events
        score += 1000;
        if (v.default) score += 25;
        if (vLang === preferredLocale) score += 35;
        else if (lang === 'en' && (vLang === 'en-us' || vLang === 'en-gb')) score += 18;
        if (/natural|neural/i.test(v.name)) score += 20;
        if (/andika|david|zira|mark|aria|guy|jenny|ryan|sonia|samantha|daniel/i.test(v.name)) {
          score += 10;
        }
      } else {
        if (vLang === preferredLocale) score += 20;
        if (/online.*natural|neural/i.test(v.name)) score += 120;
        else if (/natural/i.test(v.name)) score += 95;
        if (/google/i.test(v.name)) score += 80;
        if (/gadis|ardi|ryan|aria|andrew|guy|jenny|sonia/i.test(v.name)) score += 20;
        if (v.default) score += 5;
      }

      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public isVoiceActive(): boolean {
    return this.voiceActive;
  }

  public isVocalOutEnabled(): boolean {
    return this.vocalOutEnabled;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(MUTE_KEY, mute ? '1' : '0');
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.46, this.ctx.currentTime, 0.02);
    }
  }

  public setVocalOutEnabled(enabled: boolean): void {
    this.vocalOutEnabled = enabled;
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(VOCAL_KEY, enabled ? '1' : '0');
    }
    if (!enabled) {
      this.cancelSpeech();
    }
  }

  public unlock(): void {
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();

      // Master Limiter / Compressor Chain: deep, authoritative, zero clipping
      const preBus = this.ctx.createGain();
      preBus.gain.value = 1.0;

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -13;
      compressor.knee.value = 6;
      compressor.ratio.value = 14;
      compressor.attack.value = 0.002;
      compressor.release.value = 0.09;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.46;

      preBus.connect(compressor);
      compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.preCompressorBus = preBus;
      this.turbineNoiseBuffer = this.buildTurbineAirBuffer(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  /**
   * Smooth pink-weighted air buffer strictly for hydraulic/optical servo whooshes (never used for clicks)
   */
  private buildTurbineAirBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.32);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.018) * 0.85;
    }
    return buffer;
  }

  private canPlaySfx(): boolean {
    if (this.muted || !this.ctx || !this.preCompressorBus) return false;
    return this.ctx.state === 'running';
  }

  private createStereoTarget(panX: number): AudioNode {
    if (!this.ctx || !this.preCompressorBus) {
      throw new Error('AudioContext not initialized');
    }
    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.85, Math.min(0.85, panX));
      panner.connect(this.preCompressorBus);
      return panner;
    }
    return this.preCompressorBus;
  }

  /**
   * Cinematic Impact & Lock Slam: Heavy Optical Servo Sweep + Sub-Bass Lock Thud
   */
  public playCameraSnap(panX = 0, intensity = 1.0, isCoreReturn = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;
    const pwr = Math.max(0.5, Math.min(1.4, intensity));
    const dest = this.createStereoTarget(panX);

    // 1. Heavy Optical Servo Electronic Turbine Sweep (Sawtooth + Resonant Filter)
    const servoOsc = this.ctx.createOscillator();
    const servoSub = this.ctx.createOscillator();
    const servoFilter = this.ctx.createBiquadFilter();
    const servoGain = this.ctx.createGain();

    servoOsc.type = 'sawtooth';
    servoSub.type = 'triangle';
    servoFilter.type = 'bandpass';
    servoFilter.Q.value = 3.2;

    if (isCoreReturn) {
      servoOsc.frequency.setValueAtTime(520, now);
      servoOsc.frequency.exponentialRampToValueAtTime(110, now + 0.16);
      servoSub.frequency.setValueAtTime(260, now);
      servoSub.frequency.exponentialRampToValueAtTime(55, now + 0.16);
      servoFilter.frequency.setValueAtTime(1450, now);
      servoFilter.frequency.exponentialRampToValueAtTime(260, now + 0.16);
    } else {
      servoOsc.frequency.setValueAtTime(135, now);
      servoOsc.frequency.exponentialRampToValueAtTime(480, now + 0.075);
      servoOsc.frequency.exponentialRampToValueAtTime(185, now + 0.165);
      servoSub.frequency.setValueAtTime(67.5, now);
      servoSub.frequency.exponentialRampToValueAtTime(240, now + 0.075);
      servoSub.frequency.exponentialRampToValueAtTime(92.5, now + 0.165);
      servoFilter.frequency.setValueAtTime(320, now);
      servoFilter.frequency.exponentialRampToValueAtTime(1650, now + 0.075);
      servoFilter.frequency.exponentialRampToValueAtTime(420, now + 0.165);
    }

    servoGain.gain.setValueAtTime(0.0001, now);
    servoGain.gain.linearRampToValueAtTime(0.22 * pwr, now + 0.018);
    servoGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.175);

    servoOsc.connect(servoFilter);
    servoSub.connect(servoFilter);
    servoFilter.connect(servoGain);
    servoGain.connect(dest);
    servoOsc.start(now);
    servoSub.start(now);
    servoOsc.stop(now + 0.185);
    servoSub.stop(now + 0.185);

    // Hydraulic Air Whoosh Layer
    if (this.turbineNoiseBuffer) {
      const air = this.ctx.createBufferSource();
      air.buffer = this.turbineNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.4;
      bp.frequency.setValueAtTime(isCoreReturn ? 980 : 380, now);
      bp.frequency.exponentialRampToValueAtTime(isCoreReturn ? 240 : 1180, now + 0.14);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(0.16 * pwr, now + 0.025);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.155);

      air.connect(bp);
      bp.connect(nGain);
      nGain.connect(dest);
      air.start(now);
      air.stop(now + 0.165);
    }

    // 2. Seismic Sub-Bass Mechanical Lock Thud
    const sub = this.ctx.createOscillator();
    const subPunch = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    const lockOffset = 0.028;
    sub.type = 'sine';
    subPunch.type = 'triangle';
    sub.frequency.setValueAtTime(isCoreReturn ? 128 : 142, now + lockOffset);
    sub.frequency.exponentialRampToValueAtTime(36, now + lockOffset + 0.18);
    subPunch.frequency.setValueAtTime(isCoreReturn ? 64 : 71, now + lockOffset);
    subPunch.frequency.exponentialRampToValueAtTime(32, now + lockOffset + 0.18);

    subGain.gain.setValueAtTime(0.0001, now + lockOffset);
    subGain.gain.linearRampToValueAtTime(0.44 * pwr, now + lockOffset + 0.008);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + lockOffset + 0.20);

    sub.connect(subGain);
    subPunch.connect(subGain);
    subGain.connect(dest);
    sub.start(now + lockOffset);
    subPunch.start(now + lockOffset);
    sub.stop(now + lockOffset + 0.21);
    subPunch.stop(now + lockOffset + 0.21);
  }

  /**
   * Triggered when Two-Gear Drain Gate shifts into STATE_B Overdrive
   */
  public playOverdriveEngage(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;

    // Dramatic Turbine Rev-Up Riser + Sub Slam
    const riser = this.ctx.createOscillator();
    const riser2 = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    riser.type = 'sawtooth';
    riser2.type = 'sawtooth';
    riser.frequency.setValueAtTime(62, now);
    riser.frequency.exponentialRampToValueAtTime(248, now + 0.28);
    riser2.frequency.setValueAtTime(93, now);
    riser2.frequency.exponentialRampToValueAtTime(372, now + 0.28);

    filter.type = 'lowpass';
    filter.Q.value = 4.2;
    filter.frequency.setValueAtTime(220, now);
    filter.frequency.exponentialRampToValueAtTime(2100, now + 0.28);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.28, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    riser.connect(filter);
    riser2.connect(filter);
    filter.connect(gain);
    gain.connect(this.preCompressorBus);

    riser.start(now);
    riser2.start(now);
    riser.stop(now + 0.34);
    riser2.stop(now + 0.34);
  }

  /**
   * 1. Heavy Reactor Compute Turbine:
   * Layered 42Hz + 84Hz + 126Hz + detuned sawtooth drone with LFO-modulated resonant low-pass filter.
   * Revs up in pitch, LFO rate, filter cutoff, and power during STATE_B Overdrive.
   */
  public updateCognitionSoundscape(params: {
    active: boolean;
    tokPerSec: number;
    entropyNorm: number;
    stateB: boolean;
    standby: boolean;
    speaking: boolean;
    panX: number;
  }): void {
    this.cognitionHumActive = params.active;
    this.cognitionEntropy = Math.max(0, Math.min(1, params.entropyNorm));
    this.cognitionStateB = params.stateB;

    const targetRev = params.active && params.stateB ? 1 : 0;
    this.cogRevSmooth += (targetRev - this.cogRevSmooth) * 0.08;

    const targetEnergy = params.active
      ? Math.max(0.32, Math.min(1, 0.38 + params.tokPerSec / 160 + (params.stateB ? 0.32 : 0)))
      : 0;
    this.cognitionEnergy += (targetEnergy - this.cognitionEnergy) * 0.16;

    if (!this.ctx || !this.preCompressorBus || this.muted || this.ctx.state !== 'running') {
      if (this.cogGain && this.ctx) {
        this.cogGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05);
      }
      return;
    }

    const now = this.ctx.currentTime;
    if (params.active) {
      if (
        !this.cogOscSub42 ||
        !this.cogOscOct84 ||
        !this.cogOscDetune ||
        !this.cogOscFifth ||
        !this.cogLfo ||
        !this.cogLfoGain ||
        !this.cogFilter ||
        !this.cogGain
      ) {
        const sub42 = this.ctx.createOscillator();
        const oct84 = this.ctx.createOscillator();
        const detuneSaw = this.ctx.createOscillator();
        const fifth126 = this.ctx.createOscillator();
        const lfo = this.ctx.createOscillator();
        const lfoGain = this.ctx.createGain();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        sub42.type = 'sine';
        oct84.type = 'sawtooth';
        detuneSaw.type = 'sawtooth';
        fifth126.type = 'triangle';
        lfo.type = 'sine';

        filter.type = 'lowpass';
        filter.Q.value = 1.35;
        gain.gain.setValueAtTime(0.0001, now);

        const subMix = this.ctx.createGain();
        subMix.gain.value = 0.48;
        const octMix = this.ctx.createGain();
        octMix.gain.value = 0.09;
        const detMix = this.ctx.createGain();
        detMix.gain.value = 0.05;
        const fifthMix = this.ctx.createGain();
        fifthMix.gain.value = 0.06;

        lfo.frequency.setValueAtTime(3.2, now);
        lfoGain.gain.setValueAtTime(24, now);
        lfo.connect(lfoGain);
        lfoGain.connect(filter.frequency);

        sub42.connect(subMix);
        subMix.connect(filter);
        oct84.connect(octMix);
        octMix.connect(filter);
        detuneSaw.connect(detMix);
        detMix.connect(filter);
        fifth126.connect(fifthMix);
        fifthMix.connect(filter);
        filter.connect(gain);

        if (typeof this.ctx.createStereoPanner === 'function') {
          const panner = this.ctx.createStereoPanner();
          gain.connect(panner);
          panner.connect(this.preCompressorBus);
          this.cogPanner = panner;
        } else {
          gain.connect(this.preCompressorBus);
        }

        sub42.start(now);
        oct84.start(now);
        detuneSaw.start(now);
        fifth126.start(now);
        lfo.start(now);

        this.cogOscSub42 = sub42;
        this.cogOscOct84 = oct84;
        this.cogOscDetune = detuneSaw;
        this.cogOscFifth = fifth126;
        this.cogLfo = lfo;
        this.cogLfoGain = lfoGain;
        this.cogFilter = filter;
        this.cogGain = gain;
      }

      // Dramatic rev-up from deep 42Hz/84Hz reactor rumble up into high-RPM STATE_B overdrive
      const pitchMult = 1.0 + this.cogRevSmooth * 0.42 + Math.min(0.12, params.tokPerSec * 0.0003);
      this.cogOscSub42.frequency.setTargetAtTime(42.0 * pitchMult, now, 0.09);
      this.cogOscOct84.frequency.setTargetAtTime(84.0 * pitchMult, now, 0.09);
      this.cogOscDetune.frequency.setTargetAtTime(84.65 * pitchMult, now, 0.09);
      this.cogOscFifth.frequency.setTargetAtTime(126.0 * pitchMult, now, 0.09);

      const lfoHz = 3.1 + this.cogRevSmooth * 5.2 + this.cognitionEntropy * 1.4;
      const lfoDepth = 24 + this.cogRevSmooth * 58;
      this.cogLfo.frequency.setTargetAtTime(lfoHz, now, 0.08);
      this.cogLfoGain.gain.setTargetAtTime(lfoDepth, now, 0.08);

      const cutoff =
        165 +
        Math.min(150, params.tokPerSec * 0.45) +
        this.cognitionEntropy * 60 +
        this.cogRevSmooth * 210;
      this.cogFilter.frequency.setTargetAtTime(cutoff, now, 0.07);

      const targetVol =
        0.027 +
        Math.min(0.013, params.tokPerSec * 0.00004) +
        this.cogRevSmooth * 0.018;
      const standbyScale = params.standby ? 0.18 : 1;
      const speechDuckScale = params.speaking ? 0.2 : 1;
      this.cogGain.gain.setTargetAtTime(
        targetVol * standbyScale * speechDuckScale,
        now,
        params.speaking ? 0.06 : 0.2
      );

      if (this.cogPanner) {
        this.cogPanner.pan.setTargetAtTime(
          Math.max(-0.45, Math.min(0.45, params.panX * 0.42)),
          now,
          0.08
        );
      }
    } else if (this.cogGain) {
      this.cogGain.gain.setTargetAtTime(0.0001, now, 0.06);
    }
  }

  /**
   * 2. Dramatic Electronic Data-Bus Modulation (100% Pure Mainframe Synth — ZERO Noise Clicks!)
   * Bandpass-filtered sawtooth/triangle telemetry pulses with rapid FSK frequency-shift sweeps.
   */
  public playDataStreamTick(
    panX = 0,
    stateB = false,
    variant: 'prose' | 'telemetry' | 'stage' = 'prose'
  ): void {
    const nowPerf = performance.now();
    if (variant === 'stage') {
      if (nowPerf - this.lastStageBusPerf < 320) return;
      this.lastStageBusPerf = nowPerf;
      this.lastDataBusPerf = nowPerf;
    } else {
      const minIntervalMs = (stateB ? 72 : 96) + this.nextDataTickJitterMs;
      if (nowPerf - this.lastDataBusPerf < minIntervalMs) return;
      this.lastDataBusPerf = nowPerf;
      this.nextDataTickJitterMs = Math.round((Math.random() * 2 - 1) * 8);
    }

    this.dataBusImpulse = Math.min(1, this.dataBusImpulse + (variant === 'stage' ? 0.35 : 0.16));

    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;
    const driftedPan = Math.max(-0.8, Math.min(0.8, panX + (Math.random() - 0.5) * 0.16));
    const pitchJitter = 1 + (Math.random() * 2 - 1) * 0.05;
    const sweepJitter = 1 + (Math.random() * 2 - 1) * 0.015;

    const fireMainframePulse = (
      timeOffset: number,
      fStart: number,
      fEnd: number,
      durSec: number,
      peakGain: number
    ) => {
      if (!this.ctx) return;
      const t0 = now + timeOffset;
      const dest = this.createStereoTarget(driftedPan);

      const oscLead = this.ctx.createOscillator();
      const oscBody = this.ctx.createOscillator();
      const bp = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      oscLead.type = 'sawtooth';
      oscBody.type = 'triangle';

      oscLead.frequency.setValueAtTime(fStart, t0);
      oscLead.frequency.exponentialRampToValueAtTime(fEnd, t0 + durSec);

      oscBody.frequency.setValueAtTime(fStart * 0.5, t0);
      oscBody.frequency.exponentialRampToValueAtTime(fEnd * 0.5, t0 + durSec);

      bp.type = 'bandpass';
      bp.Q.value = variant === 'telemetry' ? 5.2 : 4.2;
      bp.frequency.setValueAtTime(fStart * 1.65, t0);
      bp.frequency.exponentialRampToValueAtTime(fEnd * 2.15, t0 + durSec);

      // Smooth 4ms electronic attack eliminates any percussive click artifact
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.0045);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + durSec);

      const bodyMix = this.ctx.createGain();
      bodyMix.gain.value = 0.65;

      oscLead.connect(bp);
      oscBody.connect(bodyMix);
      bodyMix.connect(bp);
      bp.connect(gain);
      gain.connect(dest);

      oscLead.start(t0);
      oscBody.start(t0);
      oscLead.stop(t0 + durSec + 0.004);
      oscBody.stop(t0 + durSec + 0.004);
    };

    if (variant === 'stage') {
      const gearMult = (stateB ? 1.25 : 1.0) * pitchJitter;
      fireMainframePulse(0.0, 220 * gearMult, 330 * gearMult * sweepJitter, 0.055, 0.048);
      fireMainframePulse(0.036, 330 * gearMult, 493.88 * gearMult * sweepJitter, 0.058, 0.054);
      fireMainframePulse(0.072, 440 * gearMult, 659.25 * gearMult * sweepJitter, 0.075, 0.057);
      return;
    }

    this.dataBusStepIdx =
      (this.dataBusStepIdx + (Math.random() < 0.28 ? 2 : 1)) % MAINFRAME_BUS_FREQS.length;
    const nextIdx =
      (this.dataBusStepIdx + (variant === 'telemetry' ? 3 : 2)) % MAINFRAME_BUS_FREQS.length;
    const gearScale = (stateB ? 1.26 : 1.0) * (variant === 'telemetry' ? 1.12 : 0.94);

    const f0 = MAINFRAME_BUS_FREQS[this.dataBusStepIdx] * gearScale * pitchJitter;
    const f1 = MAINFRAME_BUS_FREQS[nextIdx] * gearScale * pitchJitter * sweepJitter;
    const dur = stateB ? 0.034 : 0.044;
    const basePeak = stateB ? 0.035 : 0.0275;
    const peak = basePeak * (0.94 + Math.random() * 0.12);

    fireMainframePulse(0, f0, f1, dur, peak);
  }

  /**
   * Stereo Electronic Plasma Conduit Sweep when a 3D orbital signal packet launches between satellites
   */
  public playSignalTransit(panFrom = 0, panTo = 0, fast = false): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;
    const dur = fast ? 0.075 : 0.105;

    const osc = this.ctx.createOscillator();
    const bp = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(fast ? 880 : 720, now + dur);

    bp.type = 'bandpass';
    bp.Q.value = 3.8;
    bp.frequency.setValueAtTime(420, now);
    bp.frequency.exponentialRampToValueAtTime(1650, now + dur);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + dur * 0.28);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

    osc.connect(bp);
    bp.connect(gain);

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, panFrom)), now);
      panner.pan.linearRampToValueAtTime(Math.max(-0.85, Math.min(0.85, panTo)), now + dur);
      gain.connect(panner);
      panner.connect(this.preCompressorBus);
    } else {
      gain.connect(this.preCompressorBus);
    }

    osc.start(now);
    osc.stop(now + dur + 0.005);
  }

  public playHoverLock(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const jitter = 0.98 + Math.random() * 0.04;

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(360 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(540 * jitter, now + 0.024);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

    osc.connect(gain);
    gain.connect(this.preCompressorBus);
    osc.start(now);
    osc.stop(now + 0.036);
  }

  public playClickPulse(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    sub.type = 'sine';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(54, now + 0.065);
    sub.frequency.setValueAtTime(95, now);
    sub.frequency.exponentialRampToValueAtTime(38, now + 0.075);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.26, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
    osc.connect(gain);
    sub.connect(gain);
    gain.connect(this.preCompressorBus);
    osc.start(now);
    sub.start(now);
    osc.stop(now + 0.085);
    sub.stop(now + 0.085);
  }

  public playDetent(normValue: number): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 240 + Math.max(0, Math.min(1, normValue)) * 320;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.74, now + 0.022);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.12, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.026);
    osc.connect(gain);
    gain.connect(this.preCompressorBus);
    osc.start(now);
    osc.stop(now + 0.03);
  }

  /**
   * Deep soft synth induction pulse on CMD:// input (never keyboard clack)
   */
  public playKeystroke(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const jitter = 0.96 + Math.random() * 0.08;
    osc.type = 'sine';
    osc.frequency.setValueAtTime(168 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(84 * jitter, now + 0.028);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
    osc.connect(gain);
    gain.connect(this.preCompressorBus);
    osc.start(now);
    osc.stop(now + 0.036);
  }

  public playOpticalShutter(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    this.playCameraSnap(0, 0.85, false);
  }

  /**
   * 3. Cinematic Phase-Lock Bass Drop + Harmonic Ignition Swell synced with 3D Shockwave into CORE_SPEAK
   */
  public playPhaseLock(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;

    // Layer A: Seismic Phase-Lock Sub-Bass Drop (156Hz -> 31Hz)
    const subDrop = this.ctx.createOscillator();
    const subHarm = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();

    subDrop.type = 'sine';
    subHarm.type = 'triangle';
    subDrop.frequency.setValueAtTime(156, now);
    subDrop.frequency.exponentialRampToValueAtTime(31, now + 0.46);
    subHarm.frequency.setValueAtTime(78, now);
    subHarm.frequency.exponentialRampToValueAtTime(31, now + 0.46);

    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(0.56, now + 0.012);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

    subDrop.connect(subGain);
    subHarm.connect(subGain);
    subGain.connect(this.preCompressorBus);
    subDrop.start(now);
    subHarm.start(now);
    subDrop.stop(now + 0.54);
    subHarm.stop(now + 0.54);

    // Layer B: Harmonic Ignition Swell (Warm Reactor Power Fifths through Resonant Sweep)
    const chordFreqs = [110.0, 164.81, 220.0, 329.63];
    const swellFilter = this.ctx.createBiquadFilter();
    const swellGain = this.ctx.createGain();

    swellFilter.type = 'lowpass';
    swellFilter.Q.value = 3.0;
    swellFilter.frequency.setValueAtTime(180, now);
    swellFilter.frequency.exponentialRampToValueAtTime(1650, now + 0.18);
    swellFilter.frequency.exponentialRampToValueAtTime(420, now + 0.62);

    swellGain.gain.setValueAtTime(0.0001, now);
    swellGain.gain.linearRampToValueAtTime(0.24, now + 0.09);
    swellGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

    swellFilter.connect(swellGain);
    swellGain.connect(this.preCompressorBus);

    chordFreqs.forEach((freq, idx) => {
      if (!this.ctx) return;
      const osc = this.ctx.createOscillator();
      const vGain = this.ctx.createGain();
      osc.type = idx % 2 === 0 ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(freq * (idx === 2 ? 1.003 : 1.0), now);
      vGain.gain.value = idx === 0 ? 0.45 : 0.28;
      osc.connect(vGain);
      vGain.connect(swellFilter);
      osc.start(now);
      osc.stop(now + 0.68);
    });
  }

  public playFault(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    sub.type = 'sawtooth';
    osc.frequency.setValueAtTime(150, now);
    osc.frequency.linearRampToValueAtTime(78, now + 0.24);
    sub.frequency.setValueAtTime(75, now);
    sub.frequency.linearRampToValueAtTime(39, now + 0.24);

    filter.type = 'lowpass';
    filter.frequency.value = 640;

    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    osc.connect(filter);
    sub.connect(filter);
    filter.connect(gain);
    gain.connect(this.preCompressorBus);
    osc.start(now);
    sub.start(now);
    osc.stop(now + 0.28);
    sub.stop(now + 0.28);
  }

  /**
   * Resilient Dual-Feed Mic + Instant Barge-In
   */
  public async startVoiceInput(callbacks: VoiceCallbacks): Promise<void> {
    this.unlock();
    this.cancelSpeech();

    if (this.voiceActive) {
      this.stopVoiceInput({ reason: 'manual' });
      return;
    }

    const SpeechCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechCtor) {
      const msg = 'VOICE ERR // SPEECH RECOGNITION UNSUPPORTED IN THIS BROWSER';
      callbacks.onStatus(msg, false, true);
      this.playFault();
      callbacks.onComplete?.('', true);
      return;
    }

    this.voiceCommittedText = '';
    this.voiceLatestInterim = '';
    this.voiceHadError = false;
    this.activeVoiceCallbacks = callbacks;
    this.launchSpeechRecognition(SpeechCtor, callbacks, false);
  }

  private launchSpeechRecognition(
    SpeechCtor: NonNullable<Window['SpeechRecognition']>,
    callbacks: VoiceCallbacks,
    retriedWithoutMic: boolean
  ): void {
    const genId = ++this.voiceGenId;
    this.voiceActive = true;
    this.useSyntheticMicWave = this.skipMicAnalyserForSession;
    callbacks.onStatus('VOICE // ARMING MIC...', true, false);

    const rec = new SpeechCtor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = navigator.language || 'en-US';
    this.recognition = rec;

    rec.onstart = () => {
      if (genId !== this.voiceGenId || !this.voiceActive) return;
      callbacks.onStatus('VOICE // LISTENING — SPEAK NOW', true, false);
      if (!this.skipMicAnalyserForSession) {
        void this.attachMicAnalyser(genId);
      } else {
        this.useSyntheticMicWave = true;
      }
    };

    rec.onresult = (event) => {
      if (genId !== this.voiceGenId || !this.voiceActive) return;
      let interim = '';
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res[0]?.transcript ?? '';
        if (res.isFinal) {
          finalChunk += `${txt} `;
        } else {
          interim += `${txt} `;
        }
      }
      const cleanFinal = finalChunk.replace(/\s+/g, ' ').trim();
      if (cleanFinal) {
        this.voiceCommittedText = [this.voiceCommittedText, cleanFinal].filter(Boolean).join(' ');
      }
      this.voiceLatestInterim = interim.replace(/\s+/g, ' ').trim();
      callbacks.onTranscript({
        committed: this.voiceCommittedText,
        interim: this.voiceLatestInterim,
        isFinal: Boolean(cleanFinal) && !this.voiceLatestInterim
      });
    };

    rec.onerror = (err) => {
      if (genId !== this.voiceGenId) return;
      const code = (err.error || 'unknown').toLowerCase();

      // Recover automatically if Windows WebRTC/AudioSession conflicts with webkitSpeechRecognition
      if (
        (code === 'audio-capture' || code === 'aborted') &&
        this.micStream &&
        !retriedWithoutMic &&
        !this.skipMicAnalyserForSession &&
        performance.now() - this.micAttachedPerf < 2200
      ) {
        this.skipMicAnalyserForSession = true;
        this.useSyntheticMicWave = true;
        this.teardownMicAnalyser();
        this.detachRecognition(rec);
        this.launchSpeechRecognition(SpeechCtor, callbacks, true);
        return;
      }

      const msg = this.formatVoiceError(code);
      this.voiceHadError = true;
      this.playFault();
      this.stopVoiceInput({ reason: 'error', statusText: msg, isError: true });
    };

    rec.onend = () => {
      if (genId !== this.voiceGenId) return;
      if (this.voiceActive) {
        this.stopVoiceInput({ reason: 'ended' });
      }
    };

    try {
      rec.start();
    } catch {
      if (genId !== this.voiceGenId) return;
      this.voiceHadError = true;
      this.playFault();
      this.stopVoiceInput({
        reason: 'error',
        statusText: 'VOICE ERR // FAILED TO START RECOGNITION',
        isError: true
      });
    }
  }

  private async attachMicAnalyser(genId: number): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia || !this.ctx) {
      this.useSyntheticMicWave = true;
      return;
    }
    try {
      let stream: MediaStream;
      try {
        // Non-APM passive mic tap avoids Windows communication-mode conflict with webkitSpeechRecognition
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      if (genId !== this.voiceGenId || !this.voiceActive) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      this.micStream = stream;
      this.micAttachedPerf = performance.now();
      this.micSource = this.ctx.createMediaStreamSource(stream);
      this.micAnalyser = this.ctx.createAnalyser();
      this.micAnalyser.fftSize = 128;
      this.micAnalyser.minDecibels = -85;
      this.micAnalyser.maxDecibels = -22;
      this.micAnalyser.smoothingTimeConstant = 0.72;
      this.micSource.connect(this.micAnalyser);
      this.useSyntheticMicWave = false;
    } catch {
      if (genId === this.voiceGenId && this.voiceActive) {
        this.useSyntheticMicWave = true;
      }
    }
  }

  private formatVoiceError(code: string): string {
    switch (code) {
      case 'not-allowed':
      case 'service-not-allowed':
        return 'VOICE ERR // MIC PERMISSION DENIED OR BLOCKED';
      case 'network':
        return 'VOICE ERR // STT NETWORK UNAVAILABLE IN WEBVIEW';
      case 'no-speech':
        return 'VOICE // NO SPEECH DETECTED — CHECK MIC INPUT';
      case 'audio-capture':
        return 'VOICE ERR // NO MICROPHONE DEVICE DETECTED';
      case 'aborted':
        return 'VOICE // CAPTURE ABORTED';
      default:
        return `VOICE ERR // ${code.toUpperCase()}`;
    }
  }

  private detachRecognition(rec: SpeechRecognitionInstance | null): void {
    if (!rec) return;
    rec.onstart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    try {
      rec.stop();
    } catch {
      // ignore
    }
    if (this.recognition === rec) {
      this.recognition = null;
    }
  }

  private teardownMicAnalyser(): void {
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        // ignore
      }
      this.micSource = null;
    }
    this.micAnalyser = null;

    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => track.stop());
      this.micStream = null;
    }
  }

  public stopVoiceInput(opts?: {
    reason?: 'manual' | 'ended' | 'error';
    statusText?: string;
    isError?: boolean;
  }): void {
    this.voiceGenId++;
    const wasActive = this.voiceActive || this.recognition !== null || this.micStream !== null;
    this.voiceActive = false;
    this.useSyntheticMicWave = false;

    const callbacks = this.activeVoiceCallbacks;
    this.activeVoiceCallbacks = null;

    if (this.recognition) {
      const rec = this.recognition;
      this.recognition = null;
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
    }

    this.teardownMicAnalyser();

    if (!wasActive && !opts?.statusText) return;

    if (!this.voiceHadError && this.voiceLatestInterim) {
      this.voiceCommittedText = [this.voiceCommittedText, this.voiceLatestInterim]
        .filter(Boolean)
        .join(' ');
    }
    const finalText = this.voiceCommittedText.trim();
    this.voiceLatestInterim = '';
    this.voiceCommittedText = '';

    const isError = Boolean(opts?.isError || this.voiceHadError);
    const statusText =
      opts?.statusText ??
      (finalText
        ? 'VOICE // CAPTURED — PRESS ENTER OR EXEC TO SEND'
        : 'VOICE // STANDBY');

    callbacks?.onStatus(statusText, false, isError);
    callbacks?.onComplete?.(finalText, isError);
  }

  public prepareVocalTurn(
    promptHint: string,
    langHint?: 'en-US' | 'en-GB' | 'id-ID' | 'en' | 'id'
  ): void {
    this.cancelSpeech();
    if (langHint) {
      const lower = langHint.toLowerCase();
      this.turnLangLock = lower.startsWith('id') ? 'id' : 'en';
      this.preferredLocaleLock =
        lower === 'id' ? 'id-id' : lower === 'en' ? 'en-us' : lower;
      return;
    }
    const trimmed = promptHint.trim();
    this.turnLangLock = trimmed.length >= 8 ? detectDominantLang(trimmed) : null;
  }

  public enqueueStreamingText(delta: string): void {
    if (!this.vocalOutEnabled || !('speechSynthesis' in window) || !delta) return;

    const incoming = this.ttsFenceCarry + delta;
    this.ttsFenceCarry = '';

    let pos = 0;
    const prevBufLen = this.ttsRawBuffer.length;

    while (pos < incoming.length) {
      const fenceIdx = incoming.indexOf('```', pos);
      if (!this.ttsInCodeFence) {
        if (fenceIdx !== -1) {
          if (fenceIdx > pos) {
            this.ttsRawBuffer += incoming.slice(pos, fenceIdx);
          }
          this.ttsInCodeFence = true;
          pos = fenceIdx + 3;
          continue;
        }
        const trailingTicks = incoming.endsWith('``') ? 2 : incoming.endsWith('`') ? 1 : 0;
        const end = incoming.length - trailingTicks;
        if (end > pos) {
          this.ttsRawBuffer += incoming.slice(pos, end);
        }
        if (trailingTicks > 0) {
          this.ttsFenceCarry = incoming.slice(end);
        }
        break;
      } else {
        if (fenceIdx !== -1) {
          this.ttsRawBuffer += ' ';
          this.ttsInCodeFence = false;
          pos = fenceIdx + 3;
          continue;
        }
        const trailingTicks = incoming.endsWith('``') ? 2 : incoming.endsWith('`') ? 1 : 0;
        if (trailingTicks > 0) {
          this.ttsFenceCarry = incoming.slice(incoming.length - trailingTicks);
        }
        break;
      }
    }

    if (this.ttsRawBuffer.length === prevBufLen || this.ttsRawBuffer.length < 18) return;

    // Scan incrementally from the newly appended boundary for sentence breaks
    const scanStart = Math.max(0, prevBufLen - 1);
    let splitAt = -1;
    for (let i = scanStart; i < this.ttsRawBuffer.length; i++) {
      const ch = this.ttsRawBuffer[i];
      if (ch === '.' || ch === '!' || ch === '?' || ch === ';' || ch === '—' || ch === '\n') {
        const nextCh = this.ttsRawBuffer[i + 1];
        if (nextCh === undefined || /\s/.test(nextCh)) {
          if (i + 1 >= 18) {
            splitAt = i + 1;
          }
        }
      }
    }

    // Prevent Chrome cloud TTS cutoff on ultra-long clauses without sentence punctuation
    if (splitAt <= 0 && this.ttsRawBuffer.length >= 220) {
      for (let i = 210; i >= 90; i--) {
        const ch = this.ttsRawBuffer[i];
        if (ch === ',' || ch === ':' || /\s/.test(ch)) {
          splitAt = i + 1;
          break;
        }
      }
    }

    if (splitAt > 0) {
      const segment = this.ttsRawBuffer.slice(0, splitAt);
      this.ttsRawBuffer = this.ttsRawBuffer.slice(splitAt);
      if (segment.trim()) {
        this.queueSpokenSegment(segment);
      }
    }
  }

  public flushStreamingSpeech(): void {
    if (!this.vocalOutEnabled || !('speechSynthesis' in window)) {
      this.ttsRawBuffer = '';
      this.ttsFenceCarry = '';
      this.ttsInCodeFence = false;
      return;
    }
    if (!this.ttsInCodeFence && this.ttsFenceCarry) {
      this.ttsRawBuffer += this.ttsFenceCarry;
    }
    const cleanTail = this.ttsRawBuffer.trim();
    this.ttsRawBuffer = '';
    this.ttsFenceCarry = '';
    this.ttsInCodeFence = false;
    if (cleanTail) {
      this.queueSpokenSegment(cleanTail);
    }
  }

  public setMoodProsody(mood: CoreMood): void {
    const p = MOOD_PROFILES[mood] ?? MOOD_PROFILES.CALM;
    this.moodRate = p.ttsRate;
    this.moodPitch = p.ttsPitch;
  }

  public hasPendingOrActiveSpeech(): boolean {
    if (!this.vocalOutEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) {
      return false;
    }
    return (
      this.activeUtterance !== null ||
      this.utteranceQueue.length > 0 ||
      this.ttsRawBuffer.trim().length > 0 ||
      this.ttsSpeaking
    );
  }

  public isTtsSpeaking(): boolean {
    return this.ttsSpeaking;
  }

  public getSpokenCursorInfo(): SpokenTimingSnapshot {
    const vocalSupported =
      this.vocalOutEnabled && typeof window !== 'undefined' && 'speechSynthesis' in window;
    const active = this.activeUtterance;
    const hasPending = active !== null || this.utteranceQueue.length > 0;
    if (!vocalSupported || !hasPending) {
      return {
        vocalEnabled: vocalSupported,
        speakingOrQueued: false,
        ttsActuallyStarted: this.ttsStartedInTurn,
        currentWordGlobalIndex: -1,
        utteranceId: 0,
        utteranceText: '',
        utteranceStarted: false,
        utteranceEnded: true,
        activeCharIndex: -1
      };
    }
    const curGlobal = Math.max(0, this.turnCompletedWords + this.activeUtteranceWordOffset);
    return {
      vocalEnabled: true,
      speakingOrQueued: true,
      ttsActuallyStarted: Boolean(active?.started && !active?.ended),
      currentWordGlobalIndex: curGlobal,
      utteranceId: active?.item.id ?? 0,
      utteranceText: active?.item.cleanText ?? '',
      utteranceStarted: Boolean(active?.started && !active?.ended),
      utteranceEnded: Boolean(active?.ended),
      activeCharIndex: active?.activeCharIndex ?? -1
    };
  }

  public cancelSpeech(): void {
    const synthAvailable = typeof window !== 'undefined' && 'speechSynthesis' in window;
    const wasBusy =
      this.ttsSpeaking ||
      this.activeUtterance !== null ||
      this.utteranceQueue.length > 0 ||
      this.pumpTimer !== null ||
      (synthAvailable && (window.speechSynthesis.speaking || window.speechSynthesis.pending));

    this.speechGenId++;
    if (this.pumpTimer !== null) {
      window.clearTimeout(this.pumpTimer);
      this.pumpTimer = null;
    }
    if (this.currentSynthUtterance) {
      this.currentSynthUtterance.onstart = null;
      this.currentSynthUtterance.onboundary = null;
      this.currentSynthUtterance.onend = null;
      this.currentSynthUtterance.onerror = null;
      this.currentSynthUtterance = null;
    }
    if (this.activeUtterance) {
      this.activeUtterance.ended = true;
      this.activeUtterance.started = false;
      this.activeUtterance.fallbackActive = false;
      this.activeUtterance = null;
    }

    this.ttsRawBuffer = '';
    this.ttsFenceCarry = '';
    this.ttsInCodeFence = false;
    this.utteranceQueue = [];
    this.activeBeatIdx = 0;
    this.ttsSpeaking = false;
    this.ttsStartedInTurn = false;
    this.vocalPulse = 0;
    this.vocalFormant = 0.45;
    this.vocalBreath = 0;
    this.boundaryPulseBoost = 0;
    this.turnLangLock = null;
    this.preferredLocaleLock = null;
    this.turnCompletedWords = 0;
    this.activeUtteranceWordOffset = 0;

    if (synthAvailable) {
      if (wasBusy) {
        this.cancelCooldownUntil = performance.now() + 65;
      }
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
  }

  private queueSpokenSegment(rawSegment: string): void {
    const cleanText = cleanSpeechText(rawSegment);
    if (!cleanText) return;

    if (!this.turnLangLock) {
      this.turnLangLock = detectDominantLang(cleanText);
    }

    const rate = this.moodRate;
    const compiled = compileSyllableTimeline(cleanText, rate);
    const item: QueuedUtterance = {
      id: ++this.nextUtteranceId,
      cleanText,
      lang: this.turnLangLock,
      wordCount: compiled.wordCount,
      timeline: compiled.beats
    };
    this.utteranceQueue.push(item);

    if (!this.activeUtterance && this.pumpTimer === null) {
      this.pumpUtteranceQueue();
    }
  }

  private pumpUtteranceQueue(): void {
    if (!this.vocalOutEnabled || !('speechSynthesis' in window)) return;
    if (this.activeUtterance && !this.activeUtterance.ended) return;

    if (this.utteranceQueue.length === 0) {
      this.activeUtterance = null;
      this.ttsSpeaking = false;
      this.activeUtteranceWordOffset = 0;
      return;
    }

    const myGenId = this.speechGenId;
    const waitMs = this.cancelCooldownUntil - performance.now();
    if (waitMs > 0) {
      if (this.pumpTimer !== null) {
        window.clearTimeout(this.pumpTimer);
      }
      this.pumpTimer = window.setTimeout(() => {
        this.pumpTimer = null;
        if (myGenId !== this.speechGenId) return;
        this.pumpUtteranceQueue();
      }, Math.ceil(waitMs));
      return;
    }

    const next = this.utteranceQueue.shift();
    if (!next) {
      this.activeUtterance = null;
      this.ttsSpeaking = false;
      this.activeUtteranceWordOffset = 0;
      return;
    }

    const state: ActiveUtteranceState = {
      item: next,
      genId: myGenId,
      started: false,
      ended: false,
      startPerf: 0,
      hasRealWordBoundaries: false,
      fallbackActive: false,
      activeCharIndex: -1,
      activeWordIndex: -1
    };
    this.activeUtterance = state;
    this.activeBeatIdx = 0;
    this.activeUtteranceWordOffset = 0;

    const utter = new SpeechSynthesisUtterance(next.cleanText);
    this.currentSynthUtterance = utter;
    const voice = this.pickBestVoice(next.lang);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else if (this.preferredLocaleLock === 'en-gb') {
      utter.lang = 'en-GB';
    } else {
      utter.lang = next.lang === 'id' ? 'id-ID' : 'en-US';
    }
    utter.rate = this.moodRate;
    utter.pitch = this.moodPitch;

    const detachHandlers = () => {
      utter.onstart = null;
      utter.onboundary = null;
      utter.onend = null;
      utter.onerror = null;
      if (this.currentSynthUtterance === utter) {
        this.currentSynthUtterance = null;
      }
    };

    utter.onstart = () => {
      if (myGenId !== this.speechGenId || this.activeUtterance !== state || state.ended) return;
      state.started = true;
      state.startPerf = performance.now();
      state.activeCharIndex = 0;
      state.activeWordIndex = 0;
      this.ttsSpeaking = true;
      this.ttsStartedInTurn = true;
      this.utterStartPerf = state.startPerf;
      this.activeBeatIdx = 0;
      this.activeUtteranceWordOffset = 0;
    };

    utter.onboundary = (ev) => {
      if (
        myGenId !== this.speechGenId ||
        this.activeUtterance !== state ||
        state.ended ||
        !state.started ||
        ev.name === 'sentence'
      ) {
        return;
      }
      let idx = next.timeline.findIndex((b) => !b.isPause && ev.charIndex < b.wordEndChar);
      if (idx < 0) {
        idx = next.timeline.findIndex((b) => !b.isPause && b.charIndex >= ev.charIndex);
      }
      if (idx >= 0) {
        const beat = next.timeline[idx];
        if (ev.charIndex > 0 || beat.wordIndex > 0 || next.wordCount <= 1) {
          state.hasRealWordBoundaries = true;
          state.fallbackActive = false;
        }
        state.activeCharIndex = ev.charIndex;
        state.activeWordIndex = beat.wordIndex;
        this.activeBeatIdx = idx;
        this.activeUtteranceWordOffset = beat.wordIndex;
        this.utterStartPerf = performance.now() - beat.startSec * 1000;
        this.boundaryPulseBoost = Math.max(this.boundaryPulseBoost, beat.strength * 0.65);
        this.vocalFormant = beat.formant;
      }
    };

    const finish = (stopQueue: boolean) => {
      detachHandlers();
      if (myGenId !== this.speechGenId || this.activeUtterance !== state || state.ended) return;
      state.ended = true;
      state.started = false;
      state.fallbackActive = false;
      this.turnCompletedWords += next.wordCount;
      this.activeUtteranceWordOffset = 0;
      this.activeUtterance = null;
      this.ttsSpeaking = false;
      if (stopQueue) {
        this.utteranceQueue = [];
        return;
      }
      this.pumpUtteranceQueue();
    };

    utter.onend = () => finish(false);
    utter.onerror = (ev) => {
      const errCode = (ev as unknown as { error?: string }).error ?? '';
      const stopQueue =
        errCode === 'canceled' || errCode === 'interrupted' || errCode === 'not-allowed';
      finish(stopQueue);
    };

    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      window.speechSynthesis.speak(utter);
    } catch {
      finish(true);
    }
  }

  public updateVocalEnvelope(
    dt: number
  ): { pulse: number; formant: number; breath: number; speaking: boolean } {
    const clampedDt = Math.min(dt, 0.05);
    let targetPulse = 0;
    let targetFormant = this.vocalFormant;
    let targetBreath = 0;

    const st = this.activeUtterance;
    if (this.ttsSpeaking && st && st.started && !st.ended) {
      const nowPerf = performance.now();
      const elapsedSec = Math.max(0, (nowPerf - st.startPerf) / 1000);
      const tl = st.item.timeline;

      // Chrome cloud voices often omit onboundary: engage utterance-locked fallback after ~250ms
      if (!st.hasRealWordBoundaries && !st.fallbackActive && nowPerf - st.startPerf >= 250) {
        st.fallbackActive = true;
      }

      if (st.fallbackActive) {
        while (
          this.activeBeatIdx + 1 < tl.length &&
          elapsedSec >= tl[this.activeBeatIdx + 1].startSec
        ) {
          this.activeBeatIdx++;
        }
        const beat = tl[this.activeBeatIdx];
        if (beat) {
          st.activeCharIndex = beat.charIndex;
          st.activeWordIndex = beat.wordIndex;
          this.activeUtteranceWordOffset = beat.wordIndex;
          targetFormant = beat.formant;
          if (beat.isPause) {
            targetBreath = beat.breath;
          } else {
            const localT = elapsedSec - beat.startSec;
            if (localT >= 0 && localT <= beat.durSec) {
              const u = localT / Math.max(0.02, beat.durSec);
              const hann = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
              const floor = beat.strength * 0.28;
              targetPulse = floor + (beat.strength - floor) * hann;
            } else {
              targetPulse = beat.strength * 0.18;
            }
          }
        }
      } else {
        // Real onboundary mode: animate intra-word pulse without advancing words ahead of onboundary
        const wordElapsedSec = Math.max(0, (nowPerf - this.utterStartPerf) / 1000);
        let beatIdx = this.activeBeatIdx;
        while (
          beatIdx + 1 < tl.length &&
          tl[beatIdx + 1].wordIndex === st.activeWordIndex &&
          wordElapsedSec >= tl[beatIdx + 1].startSec
        ) {
          beatIdx++;
        }
        this.activeBeatIdx = beatIdx;
        const beat = tl[beatIdx];
        if (beat) {
          targetFormant = beat.formant;
          const localT = wordElapsedSec - beat.startSec;
          if (localT >= 0 && localT <= beat.durSec) {
            const u = localT / Math.max(0.02, beat.durSec);
            const hann = 0.5 - 0.5 * Math.cos(u * Math.PI * 2);
            const floor = beat.strength * 0.28;
            targetPulse = floor + (beat.strength - floor) * hann;
          } else {
            targetPulse = beat.strength * 0.16;
          }
        }
      }
    }

    if (this.boundaryPulseBoost > 0.01) {
      targetPulse = Math.max(targetPulse, this.boundaryPulseBoost);
      this.boundaryPulseBoost *= Math.exp(-12 * clampedDt);
    }

    const rate =
      targetPulse > this.vocalPulse
        ? 1 - Math.exp(-14 * clampedDt)
        : 1 - Math.exp(-6.5 * clampedDt);
    this.vocalPulse += (targetPulse - this.vocalPulse) * rate;
    this.vocalFormant += (targetFormant - this.vocalFormant) * (1 - Math.exp(-10 * clampedDt));
    this.vocalBreath += (targetBreath - this.vocalBreath) * (1 - Math.exp(-8 * clampedDt));

    return {
      pulse: this.vocalPulse,
      formant: this.vocalFormant,
      breath: this.vocalBreath,
      speaking: this.ttsSpeaking
    };
  }

  public setOverchargeLevel(level: number): void {
    const clamped = Math.max(0, Math.min(1, level));
    if (!this.ctx || !this.preCompressorBus || this.muted || this.ctx.state !== 'running') {
      if (this.overchargeGain && this.ctx) {
        this.overchargeGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.03);
      }
      return;
    }

    const now = this.ctx.currentTime;
    if (clamped > 0.02) {
      if (
        !this.overchargeOsc1 ||
        !this.overchargeOsc2 ||
        !this.overchargeSubOsc ||
        !this.overchargeGain ||
        !this.overchargeFilter
      ) {
        const osc1 = this.ctx.createOscillator();
        const osc2 = this.ctx.createOscillator();
        const subOsc = this.ctx.createOscillator();
        const subMix = this.ctx.createGain();
        const filter = this.ctx.createBiquadFilter();
        const gain = this.ctx.createGain();

        osc1.type = 'sawtooth';
        osc2.type = 'triangle';
        subOsc.type = 'sine';
        subMix.gain.value = 0.45;
        filter.type = 'lowpass';
        filter.Q.value = 3.6;

        gain.gain.setValueAtTime(0.0001, now);
        osc1.connect(filter);
        osc2.connect(filter);
        filter.connect(gain);
        subOsc.connect(subMix);
        subMix.connect(gain);
        gain.connect(this.preCompressorBus);

        osc1.start(now);
        osc2.start(now);
        subOsc.start(now);
        this.overchargeOsc1 = osc1;
        this.overchargeOsc2 = osc2;
        this.overchargeSubOsc = subOsc;
        this.overchargeFilter = filter;
        this.overchargeGain = gain;
      }

      const targetGain = computeSpeechSafeSfxGain({
        baseGain: 0.06 + clamped * 0.24,
        intensity: 1.0,
        ttsSpeaking: this.ttsSpeaking,
        muted: this.muted,
        maxGain: 0.32
      });
      this.overchargeOsc1.frequency.setTargetAtTime(52 + clamped * 240, now, 0.04);
      this.overchargeOsc2.frequency.setTargetAtTime(104 + clamped * 480, now, 0.04);
      this.overchargeSubOsc.frequency.setTargetAtTime(36 + clamped * 22, now, 0.04);
      this.overchargeFilter.frequency.setTargetAtTime(240 + clamped * 2400, now, 0.05);
      this.overchargeGain.gain.setTargetAtTime(Math.max(0.0001, targetGain), now, 0.04);
    } else if (this.overchargeGain) {
      this.overchargeGain.gain.setTargetAtTime(0.0001, now, 0.035);
    }
  }

  public playOverchargeRelease(intensity: number): void {
    this.setOverchargeLevel(0);
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;
    const power = Math.max(0.35, Math.min(1.0, intensity));

    const subPeak = computeSpeechSafeSfxGain({
      baseGain: 0.42,
      intensity: power,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.44
    });
    const ventPeak = computeSpeechSafeSfxGain({
      baseGain: 0.20,
      intensity: power,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.26
    });
    const latchPeak = computeSpeechSafeSfxGain({
      baseGain: 0.14,
      intensity: power,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.18
    });

    if (subPeak > 0.0005) {
      const osc = this.ctx.createOscillator();
      const harm = this.ctx.createOscillator();
      const lpf = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      harm.type = 'sawtooth';
      osc.frequency.setValueAtTime(168, now);
      osc.frequency.exponentialRampToValueAtTime(27, now + 0.42);
      harm.frequency.setValueAtTime(84, now);
      harm.frequency.exponentialRampToValueAtTime(27, now + 0.42);

      lpf.type = 'lowpass';
      lpf.frequency.setValueAtTime(920, now);
      lpf.frequency.exponentialRampToValueAtTime(120, now + 0.40);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(subPeak, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
      osc.connect(lpf);
      harm.connect(lpf);
      lpf.connect(gain);
      gain.connect(this.preCompressorBus);
      osc.start(now);
      harm.start(now);
      osc.stop(now + 0.46);
      harm.stop(now + 0.46);
    }

    if (this.turbineNoiseBuffer && ventPeak > 0.0005) {
      const air = this.ctx.createBufferSource();
      air.buffer = this.turbineNoiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.Q.value = 2.0;
      bp.frequency.setValueAtTime(620, now);
      bp.frequency.exponentialRampToValueAtTime(140, now + 0.26);

      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now);
      nGain.gain.linearRampToValueAtTime(ventPeak, now + 0.015);
      nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
      air.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.preCompressorBus);
      air.start(now);
      air.stop(now + 0.30);
    }

    if (latchPeak > 0.0005) {
      const tLatch = now + 0.03;
      const latchA = this.ctx.createOscillator();
      const latchB = this.ctx.createOscillator();
      const bp = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      latchA.type = 'triangle';
      latchB.type = 'sine';
      latchA.frequency.setValueAtTime(760, tLatch);
      latchA.frequency.exponentialRampToValueAtTime(310, tLatch + 0.065);
      latchB.frequency.setValueAtTime(1240, tLatch);
      latchB.frequency.exponentialRampToValueAtTime(620, tLatch + 0.065);

      bp.type = 'bandpass';
      bp.Q.value = 4.6;
      bp.frequency.setValueAtTime(980, tLatch);

      gain.gain.setValueAtTime(0.0001, tLatch);
      gain.gain.linearRampToValueAtTime(latchPeak, tLatch + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, tLatch + 0.075);

      latchA.connect(bp);
      latchB.connect(bp);
      bp.connect(gain);
      gain.connect(this.preCompressorBus);
      latchA.start(tLatch);
      latchB.start(tLatch);
      latchA.stop(tLatch + 0.08);
      latchB.stop(tLatch + 0.08);
    }
  }

  /**
   * Metallic titanium/brass vernier escapement ratchet ticks synced to Astrolabe flywheel speed.
   */
  public playCoreVernierRatchet(speedNorm: number, panX = 0): void {
    const nowPerf = performance.now();
    if (nowPerf - this.lastVernierRatchetPerf < 36) return;
    this.lastVernierRatchetPerf = nowPerf;
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;

    const norm = Math.max(0, Math.min(1, speedNorm));
    const tickPeak = computeSpeechSafeSfxGain({
      baseGain: 0.065 + norm * 0.045,
      intensity: 1.0,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.11
    });
    if (tickPeak <= 0.0005) return;

    const now = this.ctx.currentTime;
    const dest = this.createStereoTarget(panX);
    const jitter = 0.97 + Math.random() * 0.06;

    const clickOsc = this.ctx.createOscillator();
    const harmOsc = this.ctx.createOscillator();
    const bp = this.ctx.createBiquadFilter();
    const clickGain = this.ctx.createGain();
    clickOsc.type = 'triangle';
    harmOsc.type = 'sine';
    clickOsc.frequency.setValueAtTime(1650 * jitter, now);
    clickOsc.frequency.exponentialRampToValueAtTime(920 * jitter, now + 0.024);
    harmOsc.frequency.setValueAtTime(2480 * jitter, now);
    harmOsc.frequency.exponentialRampToValueAtTime(1820 * jitter, now + 0.024);

    bp.type = 'bandpass';
    bp.Q.value = 6.2;
    bp.frequency.setValueAtTime(1550 * jitter, now);

    clickGain.gain.setValueAtTime(0.0001, now);
    clickGain.gain.linearRampToValueAtTime(tickPeak, now + 0.0025);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.028);

    clickOsc.connect(bp);
    harmOsc.connect(bp);
    bp.connect(clickGain);
    clickGain.connect(dest);
    clickOsc.start(now);
    harmOsc.start(now);
    clickOsc.stop(now + 0.032);
    harmOsc.stop(now + 0.032);

    const detent = this.ctx.createOscillator();
    const detentGain = this.ctx.createGain();
    detent.type = 'triangle';
    detent.frequency.setValueAtTime((195 + 85 * norm) * jitter, now);
    detent.frequency.exponentialRampToValueAtTime(92, now + 0.034);
    detentGain.gain.setValueAtTime(0.0001, now);
    detentGain.gain.linearRampToValueAtTime(tickPeak * 0.65, now + 0.003);
    detentGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);

    detent.connect(detentGain);
    detentGain.connect(dest);
    detent.start(now);
    detent.stop(now + 0.042);
  }

  /**
   * Heavy Magnetic Brake arrest: sub-bass kinetic thud + solenoid clamp + iris lock detent.
   */
  public playCoreMagneticBrake(intensity = 1.0, panX = 0): void {
    const nowPerf = performance.now();
    if (nowPerf - this.lastBrakePerf < 160) return;
    this.lastBrakePerf = nowPerf;
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;

    const pwr = Math.max(0.3, Math.min(1.2, intensity));
    const subPeak = computeSpeechSafeSfxGain({
      baseGain: 0.34,
      intensity: pwr,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.42
    });
    const clampPeak = computeSpeechSafeSfxGain({
      baseGain: 0.22,
      intensity: pwr,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.30
    });
    const latchPeak = computeSpeechSafeSfxGain({
      baseGain: 0.18,
      intensity: pwr,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.24
    });
    if (subPeak <= 0.0005) return;

    const now = this.ctx.currentTime;
    const dest = this.createStereoTarget(panX);

    const sub = this.ctx.createOscillator();
    const subHarm = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    subHarm.type = 'triangle';
    sub.frequency.setValueAtTime(124, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + 0.22);
    subHarm.frequency.setValueAtTime(62, now);
    subHarm.frequency.exponentialRampToValueAtTime(28, now + 0.22);
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.linearRampToValueAtTime(subPeak, now + 0.006);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    sub.connect(subGain);
    subHarm.connect(subGain);
    subGain.connect(dest);
    sub.start(now);
    subHarm.start(now);
    sub.stop(now + 0.25);
    subHarm.stop(now + 0.25);

    const clampOsc = this.ctx.createOscillator();
    const clampBp = this.ctx.createBiquadFilter();
    const clampGain = this.ctx.createGain();
    clampOsc.type = 'sawtooth';
    clampOsc.frequency.setValueAtTime(540, now);
    clampOsc.frequency.exponentialRampToValueAtTime(130, now + 0.14);
    clampBp.type = 'bandpass';
    clampBp.Q.value = 3.6;
    clampBp.frequency.setValueAtTime(680, now);
    clampBp.frequency.exponentialRampToValueAtTime(180, now + 0.14);
    clampGain.gain.setValueAtTime(0.0001, now);
    clampGain.gain.linearRampToValueAtTime(clampPeak, now + 0.005);
    clampGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    clampOsc.connect(clampBp);
    clampBp.connect(clampGain);
    clampGain.connect(dest);
    clampOsc.start(now);
    clampOsc.stop(now + 0.17);

    const tLatch = now + 0.022;
    const latchA = this.ctx.createOscillator();
    const latchB = this.ctx.createOscillator();
    const latchBp = this.ctx.createBiquadFilter();
    const latchGain = this.ctx.createGain();
    latchA.type = 'triangle';
    latchB.type = 'sine';
    latchA.frequency.setValueAtTime(740, tLatch);
    latchA.frequency.exponentialRampToValueAtTime(420, tLatch + 0.05);
    latchB.frequency.setValueAtTime(1190, tLatch);
    latchB.frequency.exponentialRampToValueAtTime(710, tLatch + 0.05);
    latchBp.type = 'bandpass';
    latchBp.Q.value = 5.0;
    latchBp.frequency.setValueAtTime(920, tLatch);
    latchGain.gain.setValueAtTime(0.0001, tLatch);
    latchGain.gain.linearRampToValueAtTime(latchPeak, tLatch + 0.003);
    latchGain.gain.exponentialRampToValueAtTime(0.0001, tLatch + 0.06);
    latchA.connect(latchBp);
    latchB.connect(latchBp);
    latchBp.connect(latchGain);
    latchGain.connect(dest);
    latchA.start(tLatch);
    latchB.start(tLatch);
    latchA.stop(tLatch + 0.065);
    latchB.stop(tLatch + 0.065);
  }

  /**
   * Direct Core Calibration Pulse: deep servo micro-thump + twin iris aperture flutter resonant pings.
   */
  public playCoreResonanceTap(panX = 0): void {
    const nowPerf = performance.now();
    if (nowPerf - this.lastResonanceTapPerf < 120) return;
    this.lastResonanceTapPerf = nowPerf;
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;

    const thumpPeak = computeSpeechSafeSfxGain({
      baseGain: 0.22,
      intensity: 1.0,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.28
    });
    const pingPeak = computeSpeechSafeSfxGain({
      baseGain: 0.11,
      intensity: 1.0,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.15
    });
    if (thumpPeak <= 0.0005) return;

    const now = this.ctx.currentTime;
    const dest = this.createStereoTarget(panX);

    const thump = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(148, now);
    thump.frequency.exponentialRampToValueAtTime(48, now + 0.085);
    thumpGain.gain.setValueAtTime(0.0001, now);
    thumpGain.gain.linearRampToValueAtTime(thumpPeak, now + 0.005);
    thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
    thump.connect(thumpGain);
    thumpGain.connect(dest);
    thump.start(now);
    thump.stop(now + 0.10);

    const fireIrisPing = (offsetSec: number, fStart: number, fEnd: number) => {
      if (!this.ctx) return;
      const t0 = now + offsetSec;
      const osc = this.ctx.createOscillator();
      const bp = this.ctx.createBiquadFilter();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(fStart, t0);
      osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + 0.055);
      bp.type = 'bandpass';
      bp.Q.value = 4.4;
      bp.frequency.setValueAtTime((fStart + fEnd) * 0.55, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(pingPeak, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.068);
      osc.connect(bp);
      bp.connect(g);
      g.connect(dest);
      osc.start(t0);
      osc.stop(t0 + 0.072);
    };

    fireIrisPing(0, 415, 622);
    fireIrisPing(0.042, 588, 392);
  }

  /**
   * Weighted Orbital Focus Lock: low-end iris servo sweep + machined lock detent clack.
   */
  public playOrbitalFocusLock(panX = 0, isCoreReturn = false): void {
    const nowPerf = performance.now();
    if (nowPerf - this.lastFocusLockPerf < 140) return;
    this.lastFocusLockPerf = nowPerf;
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;

    const servoPeak = computeSpeechSafeSfxGain({
      baseGain: 0.24,
      intensity: 1.0,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.32
    });
    const clackPeak = computeSpeechSafeSfxGain({
      baseGain: 0.14,
      intensity: 1.0,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.19
    });
    if (servoPeak <= 0.0005) return;

    const now = this.ctx.currentTime;
    const dest = this.createStereoTarget(panX);

    const servo = this.ctx.createOscillator();
    const sub = this.ctx.createOscillator();
    const lpf = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    servo.type = 'sawtooth';
    sub.type = 'sine';
    servo.frequency.setValueAtTime(isCoreReturn ? 210 : 120, now);
    servo.frequency.exponentialRampToValueAtTime(isCoreReturn ? 82 : 240, now + 0.14);
    sub.frequency.setValueAtTime(isCoreReturn ? 105 : 60, now);
    sub.frequency.exponentialRampToValueAtTime(isCoreReturn ? 41 : 96, now + 0.16);

    lpf.type = 'lowpass';
    lpf.Q.value = 2.8;
    lpf.frequency.setValueAtTime(isCoreReturn ? 680 : 320, now);
    lpf.frequency.exponentialRampToValueAtTime(isCoreReturn ? 220 : 940, now + 0.15);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(servoPeak, now + 0.014);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);

    servo.connect(lpf);
    sub.connect(lpf);
    lpf.connect(gain);
    gain.connect(dest);
    servo.start(now);
    sub.start(now);
    servo.stop(now + 0.19);
    sub.stop(now + 0.19);

    const tClack = now + 0.045;
    const clack = this.ctx.createOscillator();
    const clackBp = this.ctx.createBiquadFilter();
    const clackGain = this.ctx.createGain();
    clack.type = 'triangle';
    clack.frequency.setValueAtTime(isCoreReturn ? 520 : 880, tClack);
    clack.frequency.exponentialRampToValueAtTime(isCoreReturn ? 280 : 490, tClack + 0.048);
    clackBp.type = 'bandpass';
    clackBp.Q.value = 4.8;
    clackBp.frequency.setValueAtTime(isCoreReturn ? 520 : 860, tClack);
    clackGain.gain.setValueAtTime(0.0001, tClack);
    clackGain.gain.linearRampToValueAtTime(clackPeak, tClack + 0.003);
    clackGain.gain.exponentialRampToValueAtTime(0.0001, tClack + 0.056);
    clack.connect(clackBp);
    clackBp.connect(clackGain);
    clackGain.connect(dest);
    clack.start(tClack);
    clack.stop(tClack + 0.06);
  }

  public playSonarPing(panX = 0): void {
    const nowPerf = performance.now();
    if (nowPerf - this.lastSonarPerf < 140) return;
    this.lastSonarPerf = nowPerf;
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;

    const subPeak = computeSpeechSafeSfxGain({
      baseGain: 0.26,
      intensity: 1.0,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.34
    });
    const bellPeak = computeSpeechSafeSfxGain({
      baseGain: 0.16,
      intensity: 1.0,
      ttsSpeaking: this.ttsSpeaking,
      muted: this.muted,
      maxGain: 0.22
    });
    if (subPeak <= 0.0005 && bellPeak <= 0.0005) return;

    const now = this.ctx.currentTime;
    const mainDest = this.createStereoTarget(panX);

    // 1. Deep chamber sub-bass wave (92Hz -> 38Hz)
    if (subPeak > 0.0005) {
      const subWave = this.ctx.createOscillator();
      const subGain = this.ctx.createGain();
      subWave.type = 'sine';
      subWave.frequency.setValueAtTime(92, now);
      subWave.frequency.exponentialRampToValueAtTime(38, now + 0.46);
      subGain.gain.setValueAtTime(0.0001, now);
      subGain.gain.linearRampToValueAtTime(subPeak, now + 0.012);
      subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
      subWave.connect(subGain);
      subGain.connect(mainDest);
      subWave.start(now);
      subWave.stop(now + 0.50);
    }

    // 2. Resonant Sovereign OS metallic sonar bell triad + distance-timed cavernous echoes
    if (bellPeak > 0.0005) {
      const bellFreqs = [528, 1058, 1586];
      const echoes = [
        { offset: 0, gainScale: 1.0, dur: 0.55, cutoff: 1900, pan: panX },
        { offset: 0.36, gainScale: 0.42, dur: 0.44, cutoff: 1150, pan: -panX * 0.4 },
        { offset: 0.70, gainScale: 0.20, dur: 0.38, cutoff: 780, pan: panX * 0.35 }
      ];

      for (const echo of echoes) {
        const t0 = now + echo.offset;
        const dest = this.createStereoTarget(echo.pan);
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 5.5;
        bp.frequency.setValueAtTime(920, t0);
        bp.frequency.exponentialRampToValueAtTime(640, t0 + echo.dur);

        const lpf = this.ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.setValueAtTime(echo.cutoff, t0);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(bellPeak * echo.gainScale, t0 + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + echo.dur);

        bp.connect(lpf);
        lpf.connect(gain);
        gain.connect(dest);

        bellFreqs.forEach((freq, idx) => {
          if (!this.ctx) return;
          const osc = this.ctx.createOscillator();
          const mix = this.ctx.createGain();
          osc.type = idx === 1 ? 'triangle' : 'sine';
          osc.frequency.setValueAtTime(freq, t0);
          mix.gain.value = idx === 0 ? 0.55 : idx === 1 ? 0.32 : 0.16;
          osc.connect(mix);
          mix.connect(bp);
          osc.start(t0);
          osc.stop(t0 + echo.dur + 0.02);
        });
      }
    }
  }

  public playColdBoot(): void {
    if (!this.canPlaySfx() || !this.ctx || !this.preCompressorBus) return;
    const now = this.ctx.currentTime;

    const sub = this.ctx.createOscillator();
    const sweep = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const sweepGain = this.ctx.createGain();

    sub.type = 'sine';
    sweep.type = 'sawtooth';
    sub.frequency.setValueAtTime(38, now);
    sub.frequency.exponentialRampToValueAtTime(84, now + 0.55);
    sweep.frequency.setValueAtTime(76, now);
    sweep.frequency.exponentialRampToValueAtTime(336, now + 0.55);

    filter.type = 'lowpass';
    filter.Q.value = 3.0;
    filter.frequency.setValueAtTime(160, now);
    filter.frequency.exponentialRampToValueAtTime(1250, now + 0.52);

    sweepGain.gain.setValueAtTime(0.001, now);
    sweepGain.gain.linearRampToValueAtTime(0.24, now + 0.16);
    sweepGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.68);

    sub.connect(filter);
    sweep.connect(filter);
    filter.connect(sweepGain);
    sweepGain.connect(this.preCompressorBus);
    sub.start(now);
    sweep.start(now);
    sub.stop(now + 0.7);
    sweep.stop(now + 0.7);
  }

  /**
   * Fills 64 FFT bins: live mic AnalyserNode, TTS formant envelope, or Heavy Reactor Turbine spectrum
   */
  public sampleSpectrum(outBins: Uint8Array<ArrayBuffer>, timeSec: number): number {
    if (this.micAnalyser && this.voiceActive && !this.useSyntheticMicWave) {
      this.micAnalyser.getByteFrequencyData(outBins);
      const lowBin = Math.max(1, Math.floor(outBins.length * 0.02));
      const highBin = Math.min(outBins.length, Math.ceil(outBins.length * 0.45));
      let sum = 0;
      for (let i = lowBin; i < highBin; i++) {
        sum += outBins[i];
      }
      const count = Math.max(1, highBin - lowBin);
      return Math.min(1, sum / (count * 82));
    }

    if (this.voiceActive) {
      let sum = 0;
      for (let i = 0; i < outBins.length; i++) {
        const wave =
          Math.abs(Math.sin(timeSec * 11 + i * 0.42)) *
          (0.45 + 0.55 * Math.sin(timeSec * 4.3 + i * 0.15));
        const val = Math.floor(Math.min(255, wave * 185));
        outBins[i] = val;
        sum += val;
      }
      return Math.min(1, sum / (outBins.length * 140));
    }

    if (this.ttsSpeaking || this.vocalPulse > 0.015) {
      const f1Center = 0.16 + this.vocalFormant * 0.24;
      const f2Center = 0.52 + (1 - this.vocalFormant) * 0.22;
      let sum = 0;
      for (let i = 0; i < outBins.length; i++) {
        const normBin = i / outBins.length;
        const p1 = Math.exp(-Math.pow((normBin - f1Center) * 7.5, 2));
        const p2 = Math.exp(-Math.pow((normBin - f2Center) * 9.0, 2)) * 0.72;
        const texture = 0.78 + 0.22 * Math.sin(i * 1.3 + timeSec * 19);
        const val = Math.floor(Math.min(255, (p1 + p2) * this.vocalPulse * 245 * texture));
        outBins[i] = val;
        sum += val;
      }
      this.dataBusImpulse *= 0.85;
      return Math.min(1, this.vocalPulse * 0.95 + sum / (outBins.length * 320));
    }

    this.dataBusImpulse *= 0.88;
    if (this.cognitionHumActive || this.cognitionEnergy > 0.03 || this.dataBusImpulse > 0.04) {
      const speedMult = this.cognitionStateB ? 2.15 : 1.0;
      const centerA = 0.18 + 0.14 * Math.sin(timeSec * 2.2 * speedMult);
      const centerB = 0.64 + 0.16 * Math.cos(timeSec * 3.1 * speedMult + this.cognitionEntropy * 3);
      let sum = 0;
      for (let i = 0; i < outBins.length; i++) {
        const normBin = i / outBins.length;
        const lobeA = Math.exp(-Math.pow((normBin - centerA) * 6.0, 2));
        const lobeB = Math.exp(-Math.pow((normBin - centerB) * 7.5, 2)) * 0.85;
        const harmonic = 0.52 + 0.48 * Math.sin(i * 0.58 + timeSec * 9.5 * speedMult);
        const energy = this.cognitionEnergy * 0.85 + this.dataBusImpulse * 0.65;
        const val = Math.floor(Math.min(250, (lobeA + lobeB) * harmonic * energy * 240));
        outBins[i] = val;
        sum += val;
      }
      return Math.min(
        0.88,
        0.18 + this.cognitionEnergy * 0.42 + this.dataBusImpulse * 0.32 + sum / (outBins.length * 380)
      );
    }

    for (let i = 0; i < outBins.length; i++) {
      outBins[i] = Math.max(0, Math.floor(outBins[i] * 0.85));
    }
    return 0;
  }
}

export const audioEngine = new AudioEngine();
