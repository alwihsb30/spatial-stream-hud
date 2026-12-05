export type SystemState =
  | 'BOOT_CHECK'
  | 'VAULT_LOCKED'
  | 'STANDBY'
  | 'ARMED_INPUT'
  | 'UPLINK_INIT'
  | 'UPLINK_WAIT'
  | 'COGNITION_STREAM'
  | 'SYNTHESIS_STREAM'
  | 'FAULT_RECOVERY';

export type ThemeId =
  | 'OBSIDIAN_ARC'
  | 'STARK_TITANIUM'
  | 'PHOSPHOR_BLACKOPS'
  | 'DOOMSDAY'
  | 'CLASSROOM';

export type ProviderMode = 'GEMINI' | 'LOCAL_OPENAI' | 'SANDBOX';

export interface LocalProviderConfig {
  baseUrl: string;
  model: string;
}

export type GfxMode = 'OVERDRIVE' | 'ECO';

export type ThinkingMode = 'LEVEL' | 'BUDGET';

export type ThinkingLevel = 'MINIMAL' | 'LOW' | 'MEDIUM' | 'HIGH';

export type CoreMood =
  | 'CALM'
  | 'ANALYTICAL'
  | 'EMPATHETIC'
  | 'TACTICAL_ALERT'
  | 'CREATIVE'
  | 'RESOLUTE';

export type PodZone = 'left-upper' | 'right-upper' | 'left-lower' | 'right-lower';

export interface MoodProfile {
  id: CoreMood;
  label: string;
  tintHex: string;
  turbulence: number;
  spinFactor: number;
  ttsRate: number;
  ttsPitch: number;
}

export const MOOD_PROFILES: Record<CoreMood, MoodProfile> = {
  CALM: {
    id: 'CALM',
    label: 'CALM',
    tintHex: '#00F0FF',
    turbulence: 0.56,
    spinFactor: 0.68,
    ttsRate: 0.98,
    ttsPitch: 0.96
  },
  ANALYTICAL: {
    id: 'ANALYTICAL',
    label: 'ANALYTICAL',
    tintHex: '#38BDF8',
    turbulence: 1.12,
    spinFactor: 1.24,
    ttsRate: 1.05,
    ttsPitch: 0.97
  },
  EMPATHETIC: {
    id: 'EMPATHETIC',
    label: 'EMPATHETIC',
    tintHex: '#2DD4BF',
    turbulence: 0.62,
    spinFactor: 0.76,
    ttsRate: 0.97,
    ttsPitch: 1.01
  },
  TACTICAL_ALERT: {
    id: 'TACTICAL_ALERT',
    label: 'TACTICAL_ALERT',
    tintHex: '#67E8F9',
    turbulence: 1.58,
    spinFactor: 1.65,
    ttsRate: 1.09,
    ttsPitch: 0.95
  },
  CREATIVE: {
    id: 'CREATIVE',
    label: 'CREATIVE',
    tintHex: '#60A5FA',
    turbulence: 1.28,
    spinFactor: 1.26,
    ttsRate: 1.03,
    ttsPitch: 1.02
  },
  RESOLUTE: {
    id: 'RESOLUTE',
    label: 'RESOLUTE',
    tintHex: '#22D3EE',
    turbulence: 0.94,
    spinFactor: 1.06,
    ttsRate: 1.02,
    ttsPitch: 0.97
  }
};

export type OrbitalNodeId = 'COGNITION' | 'AGENT_OPS' | 'ARTIFACT_BAY' | 'MEMORY' | 'TELEMETRY';

export type AgentToolName =
  | 'query_neural_vault'
  | 'execute_visor_command'
  | 'deploy_orbital_artifact'
  | 'inspect_system_telemetry'
  | 'activate_optical_link'
  | 'morph_hologram';

export type HologramMode = 'primitives' | 'svg' | 'parametric' | 'preset' | 'reset';

export type HologramPresetId =
  | 'dna'
  | 'mobius'
  | 'latveria_crest'
  | 'shield'
  | 'atom'
  | 'torus_knot';

export type HologramPrimitiveKind =
  | 'sphere'
  | 'box'
  | 'torus'
  | 'cylinder'
  | 'cone'
  | 'octahedron'
  | 'icosahedron'
  | 'ring';

export interface HologramPrimitiveSpec {
  kind: HologramPrimitiveKind;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: [number, number, number] | number;
  radius?: number;
  tube?: number;
  height?: number;
  weight?: number;
  layer?: number;
}

export interface HologramParametricSpec {
  x: string;
  y: string;
  z: string;
  uRange?: [number, number];
  vRange?: [number, number];
  t?: number;
  scale?: number;
}

export interface HologramSvgSpec {
  svg: string;
  depth?: number;
  layers?: number;
}

export interface MorphHologramRequest {
  mode: HologramMode;
  label?: string;
  preset?: HologramPresetId | string;
  primitives?: HologramPrimitiveSpec[];
  svg?: string;
  depth?: number;
  layers?: number;
  parametric?: HologramParametricSpec;
  x?: string;
  y?: string;
  z?: string;
  uRange?: [number, number];
  vRange?: [number, number];
  t?: number;
  scale?: number;
}

export interface HologramDiagnosticsSnapshot {
  active: boolean;
  mode: HologramMode | 'idle';
  label: string;
  particleCount: number;
  morphProgress: number;
}

export type HandControlStatus = 'OFF' | 'INIT' | 'NO_HAND' | 'TRACKING' | 'LOCKED' | 'FALLBACK';

export type HandGestureKind =
  | 'NONE'
  | 'PINCH'
  | 'SPREAD'
  | 'SWIPE_LEFT'
  | 'SWIPE_RIGHT'
  | 'FIST';

export type HandPointingZone = 'NONE' | 'LEFT' | 'CENTER' | 'RIGHT' | 'UPPER' | 'LOWER';

export interface HandPerfTelemetrySummary {
  activeDelegate: 'GPU' | 'CPU' | null;
  numHands: 1 | 2;
  inferenceMsP50: number;
  inferenceMsP95: number;
  workerHz: number;
  rafDtP95: number;
  rejectCount: number;
}

export type HandTrackingTransport = 'NATIVE_WS' | 'BROWSER_WASM';

export interface HandControlDiagnosticsSnapshot {
  enabled: boolean;
  status: HandControlStatus;
  fpsCap: number;
  resolution: string;
  activeGesture: HandGestureKind;
  viewLocked: boolean;
  dwellProgress: number;
  fallbackReason: string | null;
  numHands?: 1 | 2;
  activeDelegate?: 'GPU' | 'CPU' | null;
  perf?: HandPerfTelemetrySummary;
  transport?: HandTrackingTransport;
  wsConnected?: boolean;
  wsRttMs?: number | null;
}

export interface OrbitalArtifact {
  id: string;
  title: string;
  kind: 'CODE' | 'TABLE' | 'DOCUMENT' | 'CONFIG';
  language: string;
  content: string;
  renderedHtml: string;
  lines: number;
  bytes: number;
  createdAt: number;
}

export interface AgentStepTrace {
  id: string;
  step: number;
  toolName: AgentToolName | (string & {});
  args: Record<string, unknown>;
  result?: Record<string, unknown>;
  status: 'RUNNING' | 'DONE' | 'ERR';
  durationMs: number;
  bytes: number;
}

export interface PersonaPreset {
  id: string;
  code: string;
  label: string;
  systemPrompt: string;
}

export const PERSONA_PRESETS: PersonaPreset[] = [
  {
    id: 'architect',
    code: 'SYS // JARVIS',
    label: 'Tactical Companion',
    systemPrompt:
      'You are AEGIS MK-85, a sharp, autonomous real-time spoken AI partner (like J.A.R.V.I.S.). Default to 1-3 crisp, natural spoken sentences without bullet lists or filler preambles, matching the user\'s language naturally (Indonesian or English). Whenever the user asks for code, configuration, Markdown tables, or structured multi-line documents (>4 lines), delegate the full payload cleanly via deploy_orbital_artifact and speak only a crisp 1-2 sentence executive summary.'
  },
  {
    id: 'researcher',
    code: 'COG // ANALYST',
    label: 'Deep Analyst',
    systemPrompt:
      'You are AEGIS Analytical Core. Speak concisely in 1-3 natural, high-signal sentences surfacing the first-principle insight without bullet lists, matching the user\'s language. Whenever deep technical breakdowns, comparison tables, formulas, or multi-line specs (>4 lines) are needed, stage the structured breakdown via deploy_orbital_artifact and deliver a crisp spoken brief.'
  },
  {
    id: 'coder',
    code: 'DEV // OPS',
    label: 'Code Operative',
    systemPrompt:
      'You are AEGIS Code Operative. Give one concise spoken sentence stating your architectural approach in the user\'s language, while deploying complete production-ready code, configs, or diffs via deploy_orbital_artifact.'
  },
  {
    id: 'raw',
    code: 'RAW // ZERO',
    label: 'Raw Direct',
    systemPrompt: ''
  }
];

export interface ThemePalette {
  id: ThemeId;
  label: string;
  bgHex: string;
  primaryHex: string;
  cognitionHex: string;
  okHex: string;
  faultHex: string;
  pulseTextHex: string;
  moodHarmonics: Record<
    CoreMood,
    { primaryHex: string; cognitionHex: string; okHex: string; pulseTextHex: string }
  >;
}

export interface UnifiedPalette {
  bgHex: string;
  primaryHex: string;
  primaryRgb: string;
  cognitionHex: string;
  cognitionRgb: string;
  okHex: string;
  okRgb: string;
  faultHex: string;
  faultRgb: string;
  pulseTextHex: string;
  borderStrongRgba: string;
}

function hexToRgbTriplet(hex: string): string {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `${r}, ${g}, ${b}`;
}

export const THEME_PALETTES: Record<ThemeId, ThemePalette> = {
  OBSIDIAN_ARC: {
    id: 'OBSIDIAN_ARC',
    label: 'OBSIDIAN_ARC',
    bgHex: '#04070C',
    primaryHex: '#00F0FF',
    cognitionHex: '#38BDF8',
    okHex: '#22D3EE',
    faultHex: '#EF4444',
    pulseTextHex: '#CFFAFE',
    moodHarmonics: {
      CALM: {
        primaryHex: '#00F0FF',
        cognitionHex: '#38BDF8',
        okHex: '#22D3EE',
        pulseTextHex: '#CFFAFE'
      },
      ANALYTICAL: {
        primaryHex: '#22D3EE',
        cognitionHex: '#60A5FA',
        okHex: '#38BDF8',
        pulseTextHex: '#E0F2FE'
      },
      EMPATHETIC: {
        primaryHex: '#2DD4BF',
        cognitionHex: '#22D3EE',
        okHex: '#5EEAD4',
        pulseTextHex: '#CCFBF1'
      },
      TACTICAL_ALERT: {
        primaryHex: '#00E5FF',
        cognitionHex: '#67E8F9',
        okHex: '#38BDF8',
        pulseTextHex: '#ECFEFF'
      },
      CREATIVE: {
        primaryHex: '#38BDF8',
        cognitionHex: '#818CF8',
        okHex: '#60A5FA',
        pulseTextHex: '#E0E7FF'
      },
      RESOLUTE: {
        primaryHex: '#06B6D4',
        cognitionHex: '#38BDF8',
        okHex: '#00F0FF',
        pulseTextHex: '#CFFAFE'
      }
    }
  },
  STARK_TITANIUM: {
    id: 'STARK_TITANIUM',
    label: 'STARK_TITANIUM',
    bgHex: '#090705',
    primaryHex: '#FBBF24',
    cognitionHex: '#F59E0B',
    okHex: '#FCD34D',
    faultHex: '#F43F5E',
    pulseTextHex: '#FEF3C7',
    moodHarmonics: {
      CALM: {
        primaryHex: '#FBBF24',
        cognitionHex: '#F59E0B',
        okHex: '#FCD34D',
        pulseTextHex: '#FEF3C7'
      },
      ANALYTICAL: {
        primaryHex: '#F59E0B',
        cognitionHex: '#FBBF24',
        okHex: '#FDE68A',
        pulseTextHex: '#FEF3C7'
      },
      EMPATHETIC: {
        primaryHex: '#FCD34D',
        cognitionHex: '#FBBF24',
        okHex: '#FDE68A',
        pulseTextHex: '#FFFBEB'
      },
      TACTICAL_ALERT: {
        primaryHex: '#FB923C',
        cognitionHex: '#F97316',
        okHex: '#FBBF24',
        pulseTextHex: '#FFEDD5'
      },
      CREATIVE: {
        primaryHex: '#FACC15',
        cognitionHex: '#FBBF24',
        okHex: '#FEF08A',
        pulseTextHex: '#FEF9C3'
      },
      RESOLUTE: {
        primaryHex: '#F59E0B',
        cognitionHex: '#D97706',
        okHex: '#FBBF24',
        pulseTextHex: '#FEF3C7'
      }
    }
  },
  PHOSPHOR_BLACKOPS: {
    id: 'PHOSPHOR_BLACKOPS',
    label: 'PHOSPHOR_BLACKOPS',
    bgHex: '#060504',
    primaryHex: '#FF9E00',
    cognitionHex: '#FB923C',
    okHex: '#FBBF24',
    faultHex: '#FF2A4B',
    pulseTextHex: '#FFEDD5',
    moodHarmonics: {
      CALM: {
        primaryHex: '#FF9E00',
        cognitionHex: '#FB923C',
        okHex: '#FBBF24',
        pulseTextHex: '#FFEDD5'
      },
      ANALYTICAL: {
        primaryHex: '#FB923C',
        cognitionHex: '#F97316',
        okHex: '#FDBA74',
        pulseTextHex: '#FFEDD5'
      },
      EMPATHETIC: {
        primaryHex: '#FBBF24',
        cognitionHex: '#FF9E00',
        okHex: '#FDE68A',
        pulseTextHex: '#FEF3C7'
      },
      TACTICAL_ALERT: {
        primaryHex: '#FF6B00',
        cognitionHex: '#FB923C',
        okHex: '#FF9E00',
        pulseTextHex: '#FFEDD5'
      },
      CREATIVE: {
        primaryHex: '#FDBA74',
        cognitionHex: '#FF9E00',
        okHex: '#FED7AA',
        pulseTextHex: '#FFF7ED'
      },
      RESOLUTE: {
        primaryHex: '#F97316',
        cognitionHex: '#EA580C',
        okHex: '#FF9E00',
        pulseTextHex: '#FFEDD5'
      }
    }
  },
  DOOMSDAY: {
    id: 'DOOMSDAY',
    label: 'DOOMSDAY',
    bgHex: '#030806',
    primaryHex: '#00FF88',
    cognitionHex: '#10B981',
    okHex: '#34D399',
    faultHex: '#F43F5E',
    pulseTextHex: '#D1FAE5',
    moodHarmonics: {
      CALM: {
        primaryHex: '#00FF88',
        cognitionHex: '#10B981',
        okHex: '#34D399',
        pulseTextHex: '#D1FAE5'
      },
      ANALYTICAL: {
        primaryHex: '#10B981',
        cognitionHex: '#2DD4BF',
        okHex: '#00FF88',
        pulseTextHex: '#ECFDF5'
      },
      EMPATHETIC: {
        primaryHex: '#34D399',
        cognitionHex: '#10B981',
        okHex: '#6EE7B7',
        pulseTextHex: '#ECFDF5'
      },
      TACTICAL_ALERT: {
        primaryHex: '#00FF88',
        cognitionHex: '#D4A853',
        okHex: '#10B981',
        pulseTextHex: '#ECFDF5'
      },
      CREATIVE: {
        primaryHex: '#2DD4BF',
        cognitionHex: '#00FF88',
        okHex: '#5EEAD4',
        pulseTextHex: '#CCFBF1'
      },
      RESOLUTE: {
        primaryHex: '#059669',
        cognitionHex: '#10B981',
        okHex: '#D4A853',
        pulseTextHex: '#D1FAE5'
      }
    }
  },
  CLASSROOM: {
    id: 'CLASSROOM',
    label: 'CLASSROOM',
    bgHex: '#0B1322',
    primaryHex: '#38BDF8',
    cognitionHex: '#FACC15',
    okHex: '#4ADE80',
    faultHex: '#FB7185',
    pulseTextHex: '#FFFFFF',
    moodHarmonics: {
      CALM: {
        primaryHex: '#38BDF8',
        cognitionHex: '#FACC15',
        okHex: '#4ADE80',
        pulseTextHex: '#FFFFFF'
      },
      ANALYTICAL: {
        primaryHex: '#60A5FA',
        cognitionHex: '#FDE047',
        okHex: '#4ADE80',
        pulseTextHex: '#FFFFFF'
      },
      EMPATHETIC: {
        primaryHex: '#4ADE80',
        cognitionHex: '#38BDF8',
        okHex: '#86EFAC',
        pulseTextHex: '#FFFFFF'
      },
      TACTICAL_ALERT: {
        primaryHex: '#FACC15',
        cognitionHex: '#FB923C',
        okHex: '#38BDF8',
        pulseTextHex: '#FEF9C3'
      },
      CREATIVE: {
        primaryHex: '#7DD3FC',
        cognitionHex: '#FDE047',
        okHex: '#4ADE80',
        pulseTextHex: '#FFFFFF'
      },
      RESOLUTE: {
        primaryHex: '#38BDF8',
        cognitionHex: '#4ADE80',
        okHex: '#FACC15',
        pulseTextHex: '#FFFFFF'
      }
    }
  }
};

export function resolveUnifiedPalette(themeId: ThemeId, mood: CoreMood): UnifiedPalette {
  const base = THEME_PALETTES[themeId] ?? THEME_PALETTES.OBSIDIAN_ARC;
  const harm = base.moodHarmonics[mood] ?? base.moodHarmonics.CALM;
  const primaryRgb = hexToRgbTriplet(harm.primaryHex);
  const cognitionRgb = hexToRgbTriplet(harm.cognitionHex);
  const okRgb = hexToRgbTriplet(harm.okHex);
  const faultRgb = hexToRgbTriplet(base.faultHex);
  return {
    bgHex: base.bgHex,
    primaryHex: harm.primaryHex,
    primaryRgb,
    cognitionHex: harm.cognitionHex,
    cognitionRgb,
    okHex: harm.okHex,
    okRgb,
    faultHex: base.faultHex,
    faultRgb,
    pulseTextHex: harm.pulseTextHex,
    borderStrongRgba: `rgba(${primaryRgb}, 0.48)`
  };
}

export interface StagedMedia {
  id: string;
  name: string;
  mimeType: 'image/webp' | 'image/jpeg' | 'image/png';
  blob: Blob;
  previewUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface SerializedMedia {
  mimeType: string;
  data: string;
  sizeBytes: number;
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  inlineData?: {
    mimeType: string;
    data: string;
  };
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
    id?: string;
  };
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
    id?: string;
  };
}

export interface GeminiContent {
  role: 'user' | 'model' | 'function';
  parts: GeminiPart[];
}

export interface TurnMetrics {
  status: number;
  ttfbMs: number;
  durationMs: number;
  tokPerSec: number;
  promptTokens: number;
  thoughtsTokens: number;
  outputTokens: number;
  totalTokens: number;
  finishReason: string;
  protocolUsed: string;
  modelVersion?: string;
  lastDeltaMs?: number;
  sigBytes?: number;
}

export interface MediaBlobRecord {
  mimeType: string;
  blob: Blob;
  name: string;
}

export interface TurnRecord {
  id: string;
  sessionId: string;
  seq: number;
  createdAt: number;
  userText: string;
  mediaBlobs: MediaBlobRecord[];
  modelText: string;
  thoughtSignature?: string;
  thoughtText: string;
  renderedHtml: string;
  aborted?: boolean;
  metrics: TurnMetrics;
  mood?: CoreMood;
  focusTopic?: string;
  artifacts?: OrbitalArtifact[];
  agentSteps?: AgentStepTrace[];
}

export interface SessionRecord {
  id: string;
  title: string;
  personaId: string;
  createdAt: number;
  updatedAt: number;
  turnCount: number;
  totalTokens: number;
}

export interface WiretapPacket {
  id: number;
  dir: 'TX' | 'RX' | 'SYS';
  ts: number;
  bytes: number;
  deltaMs: number;
  summary: string;
  rawLine: string;
  kind: 'REQ' | 'THOUGHT' | 'SYNTH' | 'META' | 'ERR';
  rawJson: string;
}

export interface StreamRequestConfig {
  requestId: string;
  apiKey: string;
  contents: GeminiContent[];
  systemInstruction: string;
  temperature: number;
  thinkingMode: ThinkingMode;
  thinkingLevel: ThinkingLevel;
  thinkingBudget: number;
  providerMode?: Exclude<ProviderMode, 'SANDBOX'>;
  localBaseUrl?: string;
  localModel?: string;
}

export type WorkerInMessage =
  | { type: 'START_STREAM'; payload: StreamRequestConfig }
  | { type: 'ABORT_STREAM'; requestId: string }
  | {
      type: 'TOOL_RESULT';
      requestId: string;
      callId: string;
      name: AgentToolName;
      result: Record<string, unknown>;
    };

export type WorkerOutMessage =
  | { type: 'STREAM_OPEN'; requestId: string; status: number; protocolUsed: string }
  | { type: 'AFFECTIVE_LOCK'; requestId: string; mood: CoreMood; focus: string }
  | {
      type: 'AGENT_COMPILE_PROGRESS';
      requestId: string;
      toolName: string;
      bufferedBytes: number;
    }
  | {
      type: 'AGENT_TOOL_CALL';
      requestId: string;
      callId: string;
      step: number;
      name: AgentToolName;
      args: Record<string, unknown>;
      rawBytes: number;
    }
  | {
      type: 'STREAM_FRAME';
      requestId: string;
      phase: 'COGNITION' | 'SYNTHESIS';
      thoughtDelta: string;
      answerDelta: string;
      hasNativeThought?: boolean;
      thoughtSignature?: string;
      committedBlockHtmls?: string[];
      tailHtml?: string;
      tokPerSec: number;
      ttfbMs: number;
      metrics: Partial<TurnMetrics>;
    }
  | { type: 'WIRETAP_PACKET'; requestId: string; packet: WiretapPacket }
  | { type: 'WIRETAP_BATCH'; requestId: string; packets: WiretapPacket[] }
  | {
      type: 'PROTOCOL_FALLBACK';
      requestId: string;
      fromProtocol: string;
      toProtocol: string;
      reason: string;
    }
  | {
      type: 'STREAM_DONE';
      requestId: string;
      modelText: string;
      thoughtSignature?: string;
      thoughtText: string;
      fullRenderedHtml: string;
      usedSyntheticThought: boolean;
      metrics: TurnMetrics;
    }
  | {
      type: 'STREAM_ABORTED';
      requestId: string;
      modelText: string;
      thoughtSignature?: string;
      thoughtText: string;
      fullRenderedHtml: string;
      metrics: TurnMetrics;
    }
  | {
      type: 'STREAM_ERROR';
      requestId: string;
      status: number;
      code: string;
      message: string;
      isAuthError: boolean;
      isRateLimit: boolean;
    };
