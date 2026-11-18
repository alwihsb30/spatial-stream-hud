import {
  AgentToolName,
  GeminiContent,
  GeminiPart,
  StreamRequestConfig,
  ThinkingLevel,
  WiretapPacket,
  WorkerInMessage,
  WorkerOutMessage
} from '../types/protocol';
import {
  buildLocalChatCompletionsUrl,
  buildOpenAIChatRequestBody,
  classifyLocalAIError,
  DEFAULT_LOCAL_BASE_URL,
  DEFAULT_LOCAL_MODEL,
  HologramDirectiveStreamExtractor,
  parseOpenAISSEDataLine,
  shouldRetryWithoutStreamOptions,
  ThinkTagStreamParser
} from '../utils/local-ai-protocol';
import {
  budgetToLevel,
  buildCompactRawLine,
  maskUrlKey,
  normalizeMood,
  sanitizePayloadForWiretap
} from '../utils/protocol-helpers';
import { sanitizeDiagnosticString } from '../utils/runtime-snapshot';
import { renderMarkdownSafe } from '../utils/safe-markdown';

const ctx = self as unknown as {
  postMessage: (msg: WorkerOutMessage) => void;
  onmessage: ((ev: MessageEvent<WorkerInMessage>) => void) | null;
};

const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent?alt=sse';

const CONNECT_TIMEOUT_MS = 20000;
const CHUNK_TIMEOUT_MS = 25000;
const TOOL_EXEC_TIMEOUT_MS = 20000;
const MAX_AGENT_STEPS = 3;

const AGENT_FUNCTION_DECLARATIONS = [
  {
    name: 'query_neural_vault',
    description:
      'Search across the user IndexedDB session vault to recall prior conversations, facts, decisions, or directives.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Search keywords or topic phrase, or "recent" to retrieve latest turns.'
        },
        limit: {
          type: 'INTEGER',
          description: 'Maximum matching turns to return (1-10, default 5).'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'execute_visor_command',
    description:
      'Autonomously control AEGIS HUD settings or actions (theme palette, GPU tier, voice output, SFX mute, sonar ping, or new session).',
    parameters: {
      type: 'OBJECT',
      properties: {
        action: {
          type: 'STRING',
          enum: [
            'set_theme',
            'set_focus_mode',
            'set_gfx',
            'set_vocal',
            'set_sfx_mute',
            'trigger_sonar_ping',
            'new_session',
            'open_pod'
          ],
          description: 'System visor action to execute.'
        },
        value: {
          type: 'STRING',
          description:
            'Optional argument: theme id (OBSIDIAN_ARC|STARK_TITANIUM|PHOSPHOR_BLACKOPS|DOOMSDAY|CLASSROOM), gfx (OVERDRIVE|ECO), on/off for focus/vocal/sfx, pod id (COGNITION|AGENT_OPS|ARTIFACT_BAY|MEMORY|TELEMETRY|CLOSE), or session title.'
        }
      },
      required: ['action']
    }
  },
  {
    name: 'deploy_orbital_artifact',
    description:
      'Stage full code files, configs, Markdown tables, or technical documents into the orbital ARTIFACT_BAY without cluttering spoken subtitles.',
    parameters: {
      type: 'OBJECT',
      properties: {
        title: {
          type: 'STRING',
          description: 'Short tactical artifact title.'
        },
        kind: {
          type: 'STRING',
          enum: ['CODE', 'TABLE', 'DOCUMENT', 'CONFIG'],
          description: 'Artifact category.'
        },
        language: {
          type: 'STRING',
          description: 'Programming/format language identifier (e.g. typescript, python, markdown, json).'
        },
        content: {
          type: 'STRING',
          description: 'Full raw code, Markdown table, config, or structured document content.'
        }
      },
      required: ['title', 'kind', 'language', 'content']
    }
  },
  {
    name: 'inspect_system_telemetry',
    description:
      'Inspect live AEGIS OS telemetry: active session turn counts, token usage, WebGL diagnostics, active theme, and audio/vocal states.',
    parameters: {
      type: 'OBJECT',
      properties: {
        detailLevel: {
          type: 'STRING',
          enum: ['summary', 'full'],
          description: 'Telemetry detail depth.'
        }
      }
    }
  },
  {
    name: 'activate_optical_link',
    description:
      'Open the AEGIS Optical Vision viewfinder in live webcam or screen-capture mode when the user asks you to look at their camera or screen.',
    parameters: {
      type: 'OBJECT',
      properties: {
        mode: {
          type: 'STRING',
          enum: ['webcam', 'screen'],
          description: 'Optical acquisition source.'
        }
      },
      required: ['mode']
    }
  },
  {
    name: 'morph_hologram',
    description:
      'Morph the central AEGIS GPU particle orb into a 3D holographic model using 3D primitive blueprints, safe 2.5D SVG paths, parametric math equations x(u,v)/y(u,v)/z(u,v), built-in presets, or reset back to the Sovereign Core.',
    parameters: {
      type: 'OBJECT',
      properties: {
        mode: {
          type: 'STRING',
          enum: ['primitives', 'svg', 'parametric', 'preset', 'reset'],
          description: 'Hologram generation mode or reset.'
        },
        label: {
          type: 'STRING',
          description: 'Short uppercase HUD label describing the projected 3D shape.'
        },
        preset: {
          type: 'STRING',
          enum: ['dna', 'mobius', 'latveria_crest', 'shield', 'atom', 'torus_knot'],
          description: 'Built-in curated preset when mode is "preset".'
        },
        primitives: {
          type: 'ARRAY',
          description: 'Composite 3D primitive blueprint array when mode is "primitives".',
          items: {
            type: 'OBJECT',
            properties: {
              kind: {
                type: 'STRING',
                enum: [
                  'sphere',
                  'box',
                  'torus',
                  'cylinder',
                  'cone',
                  'octahedron',
                  'icosahedron',
                  'ring'
                ]
              },
              position: { type: 'ARRAY', items: { type: 'NUMBER' } },
              rotation: { type: 'ARRAY', items: { type: 'NUMBER' } },
              scale: { type: 'ARRAY', items: { type: 'NUMBER' } },
              radius: { type: 'NUMBER' },
              tube: { type: 'NUMBER' },
              height: { type: 'NUMBER' },
              weight: { type: 'NUMBER' }
            },
            required: ['kind']
          }
        },
        svg: {
          type: 'STRING',
          description: 'Safe SVG markup or bare path data (no scripts/URLs) when mode is "svg".'
        },
        depth: {
          type: 'NUMBER',
          description: '2.5D Z-extrusion depth (0.04 to 0.72) for mode "svg".'
        },
        layers: {
          type: 'INTEGER',
          description: 'Number of discrete Z-extrusion layers (1 to 12) for mode "svg".'
        },
        x: {
          type: 'STRING',
          description: 'Safe math expression for x(u,v,t) when mode is "parametric".'
        },
        y: {
          type: 'STRING',
          description: 'Safe math expression for y(u,v,t) when mode is "parametric".'
        },
        z: {
          type: 'STRING',
          description: 'Safe math expression for z(u,v,t) when mode is "parametric".'
        },
        uRange: {
          type: 'ARRAY',
          items: { type: 'NUMBER' },
          description: '[uMin, uMax] parameter range (default [0, 6.283185]).'
        },
        vRange: {
          type: 'ARRAY',
          items: { type: 'NUMBER' },
          description: '[vMin, vMax] parameter range (default [0, 6.283185]).'
        },
        scale: {
          type: 'NUMBER',
          description: 'Optional stage scale multiplier (0.25 to 1.0).'
        }
      },
      required: ['mode']
    }
  }
];

const AGENT_DIRECTIVE = [
  'AEGIS V4.9 AUTONOMOUS ORBITAL AGENT PROTOCOL:',
  '- Internal Reasoning Discipline: Make your internal thinking process (`thought`) thorough, technical, and super-verbose before answering. Organize internal reasoning into explicit bold stage headings such as **INTENT_DECOMPOSITION**, **CONTEXT_&_CONSTRAINTS**, **SYSTEM_VERIFICATION**, and **SYNTHESIS_PLAN**, detailing trade-offs, memory signals, and verification checks.',
  '- Final Output Header: Always start your final spoken/user-facing text turn with this exact compact header: [MOOD:<CALM|ANALYTICAL|EMPATHETIC|TACTICAL_ALERT|CREATIVE|RESOLUTE>|FOCUS:<1-3_WORD_TOPIC>] followed by a single space and your natural spoken answer.',
  '- Never speak about, reference, or explain the [MOOD:...|FOCUS:...] tag in your text.',
  '- Keep spoken responses concise (1-3 crisp sentences, natural cadence when read aloud). Do NOT dump long code blocks or Markdown tables (>4 lines) in your spoken reply; instead invoke `deploy_orbital_artifact` first and summarize concisely in voice.',
  '- Proactively invoke `morph_hologram` to morph the center 3D particle orb when visualizing 3D geometry, molecules, math surfaces, or emblems (and `mode: "reset"` to restore the Core), alongside `query_neural_vault`, `execute_visor_command`, `inspect_system_telemetry`, and `activate_optical_link` whenever helpful.',
  '- When an `[AEGIS_SPATIAL_CONTEXT]` block is provided in system instructions, resolve deictic references like "this", "ini", "yang ini", or "buka catatan" against the active focused node, pod pane, or active hologram without reading raw metadata aloud.'
].join('\n');

let activeController: AbortController | null = null;
let activeRequestId: string | null = null;
let packetSeq = 0;
let lastPacketPerfNow = performance.now();
let pendingWirePackets: WiretapPacket[] = [];
let pendingWireRequestId: string | null = null;
let pendingWireFlushTimer: ReturnType<typeof setTimeout> | null = null;

interface PendingToolEntry {
  resolve: (result: Record<string, unknown>) => void;
  reject: (reason: Error) => void;
}
const pendingToolResolvers = new Map<string, PendingToolEntry>();

function clearPendingToolsForRequest(reason: string): void {
  for (const [callId, entry] of pendingToolResolvers.entries()) {
    entry.reject(new Error(reason));
    pendingToolResolvers.delete(callId);
  }
}

function flushWiretapPackets(): void {
  if (pendingWireFlushTimer !== null) {
    clearTimeout(pendingWireFlushTimer);
    pendingWireFlushTimer = null;
  }
  if (pendingWirePackets.length === 0 || pendingWireRequestId === null) return;
  const packets = pendingWirePackets;
  const requestId = pendingWireRequestId;
  pendingWirePackets = [];
  pendingWireRequestId = null;
  ctx.postMessage({ type: 'WIRETAP_BATCH', requestId, packets });
}

function emitWiretap(
  requestId: string,
  dir: WiretapPacket['dir'],
  kind: WiretapPacket['kind'],
  summary: string,
  rawObjOrStr: unknown
): number {
  const now = performance.now();
  const deltaMs = Math.max(0, Math.round(now - lastPacketPerfNow));
  lastPacketPerfNow = now;

  const rawJson =
    typeof rawObjOrStr === 'string' ? rawObjOrStr : sanitizePayloadForWiretap(rawObjOrStr);
  const rawLine = buildCompactRawLine(rawObjOrStr);
  const bytes = new TextEncoder().encode(rawJson).length;
  if (pendingWireRequestId !== null && pendingWireRequestId !== requestId) {
    flushWiretapPackets();
  }
  pendingWireRequestId = requestId;
  pendingWirePackets.push({
    id: ++packetSeq,
    dir,
    ts: Date.now(),
    bytes,
    deltaMs,
    summary,
    rawLine,
    kind,
    rawJson
  });
  if (dir === 'TX' || kind === 'ERR') {
    flushWiretapPackets();
  } else if (pendingWireFlushTimer === null) {
    pendingWireFlushTimer = setTimeout(flushWiretapPackets, 18);
  }
  return deltaMs;
}

function buildRequestBody(
  cfg: StreamRequestConfig,
  contents: GeminiContent[],
  overrideProtocol?: { mode: 'LEVEL' | 'BUDGET'; level?: ThinkingLevel }
): { body: Record<string, unknown>; protocolLabel: string } {
  const mode = overrideProtocol?.mode ?? cfg.thinkingMode;
  const level = overrideProtocol?.level ?? cfg.thinkingLevel;

  const thinkingConfig =
    mode === 'LEVEL'
      ? {
          includeThoughts: true,
          thinkingLevel: level.toUpperCase()
        }
      : {
          includeThoughts: true,
          thinkingBudget: cfg.thinkingBudget
        };

  const combinedInstruction = [cfg.systemInstruction.trim(), AGENT_DIRECTIVE]
    .filter(Boolean)
    .join('\n\n');

  const body: Record<string, unknown> = {
    contents,
    tools: [{ functionDeclarations: AGENT_FUNCTION_DECLARATIONS }],
    generationConfig: {
      temperature: cfg.temperature,
      thinkingConfig
    },
    systemInstruction: {
      parts: [{ text: combinedInstruction }]
    }
  };

  const protocolLabel = mode === 'LEVEL' ? `LVL:${level}` : `BDG:${cfg.thinkingBudget}`;
  return { body, protocolLabel };
}

interface ParsedGeminiCandidatePart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
    id?: string;
  };
}

interface ParsedGeminiChunk {
  modelVersion?: string;
  candidates?: Array<{
    content?: { parts?: ParsedGeminiCandidatePart[] };
    finishReason?: string;
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    thoughtsTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  };
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

function appendReplayPart(parts: GeminiPart[], nextPart: GeminiPart): void {
  const prev = parts[parts.length - 1];
  if (
    prev &&
    typeof prev.text === 'string' &&
    typeof nextPart.text === 'string' &&
    !prev.functionCall &&
    !nextPart.functionCall &&
    !prev.thoughtSignature &&
    !nextPart.thoughtSignature
  ) {
    prev.text += nextPart.text;
    return;
  }
  parts.push(nextPart);
}

function createStreamHeadStripper(requestId: string): {
  consume: (txt: string) => string;
  flushRemainder: () => string;
} {
  let headResolved = false;
  let headBuffer = '';

  const resolveHeadTag = (rawLead: string): string => {
    const tagMatch = rawLead.match(
      /^\s*\[\s*MOOD\s*:\s*([A-Z_]+)(?:\s*\|\s*(?:FOCUS|INTENT)\s*:\s*([^\]\n]*?))?\s*\]\s*/i
    );
    if (tagMatch) {
      const mood = normalizeMood(tagMatch[1]);
      const focus = (tagMatch[2] || 'DIRECTIVE').trim().replace(/\s+/g, ' ').slice(0, 32);
      ctx.postMessage({
        type: 'AFFECTIVE_LOCK',
        requestId,
        mood,
        focus
      });
      return rawLead.slice(tagMatch[0].length);
    }
    return rawLead;
  };

  return {
    consume: (txt: string): string => {
      if (!txt) return '';
      if (headResolved) return txt;

      headBuffer += txt;
      const trimmedStart = headBuffer.trimStart();
      if (trimmedStart.length === 0) {
        if (headBuffer.length >= 16) {
          headResolved = true;
          const out = headBuffer;
          headBuffer = '';
          return out;
        }
        return '';
      }

      if (trimmedStart[0] !== '[') {
        headResolved = true;
        const out = headBuffer;
        headBuffer = '';
        return out;
      }

      // Potential [MOOD:...|FOCUS:...] header -> hold strictly until ']', '\n', or 52 chars
      if (
        !trimmedStart.includes(']') &&
        !trimmedStart.includes('\n') &&
        trimmedStart.length < 52
      ) {
        return '';
      }

      headResolved = true;
      const stripped = resolveHeadTag(headBuffer);
      headBuffer = '';
      return stripped;
    },
    flushRemainder: (): string => {
      if (headResolved || !headBuffer) return '';
      headResolved = true;
      const partialMatch = headBuffer.match(
        /^\s*\[\s*MOOD\s*:\s*([A-Z_]+)(?:\s*\|\s*(?:FOCUS|INTENT)\s*:\s*([^\]\n]*?))?\s*(?:\]|$)\s*/i
      );
      let remainder = headBuffer;
      if (partialMatch) {
        const mood = normalizeMood(partialMatch[1]);
        const focus = (partialMatch[2] || 'DIRECTIVE').trim().replace(/\s+/g, ' ').slice(0, 32);
        ctx.postMessage({
          type: 'AFFECTIVE_LOCK',
          requestId,
          mood,
          focus
        });
        remainder = headBuffer.slice(partialMatch[0].length);
      }
      headBuffer = '';
      return remainder;
    }
  };
}

async function runLocalOpenAIStream(cfg: StreamRequestConfig): Promise<void> {
  flushWiretapPackets();
  if (activeController) {
    activeController.abort();
    clearPendingToolsForRequest('Superseded by new stream.');
  }

  const controller = new AbortController();
  activeController = controller;
  activeRequestId = cfg.requestId;
  lastPacketPerfNow = performance.now();

  let watchdogId: ReturnType<typeof setTimeout> | null = null;
  let watchdogReason: string | null = null;

  const clearWatchdog = () => {
    if (watchdogId !== null) {
      clearTimeout(watchdogId);
      watchdogId = null;
    }
  };

  const armWatchdog = (ms: number, reason: string) => {
    clearWatchdog();
    watchdogId = setTimeout(() => {
      watchdogReason = reason;
      controller.abort();
    }, ms);
  };

  const endpointUrl = buildLocalChatCompletionsUrl(cfg.localBaseUrl || DEFAULT_LOCAL_BASE_URL);
  const configuredModel = (cfg.localModel || '').trim() || DEFAULT_LOCAL_MODEL;
  const startTime = performance.now();

  let protocolLabel = 'LOCAL:OPENAI';
  let modelVersion = configuredModel;
  let thoughtText = '';
  let sawNativeThoughtTokens = false;
  let syntheticLiveInjected = false;
  let answerText = '';
  let firstGenTime: number | null = null;
  let firstAnswerTime: number | null = null;
  let prevRatePerf = startTime;
  let prevStreamedTokens = 0;
  let smoothedTps = 0;
  let ttfbMs = 0;
  let promptTokens = 0;
  let thoughtsTokens = 0;
  let hasReportedThoughtsTokens = false;
  let nativeThoughtTextLength = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let finishReason = 'STOP';
  let httpStatus = 0;
  let lastDeltaMs = 0;

  const updateThoughtTokenEstimate = (): void => {
    if (!hasReportedThoughtsTokens && (nativeThoughtTextLength > 0 || thoughtText.length > 0)) {
      const len = Math.max(nativeThoughtTextLength, thoughtText.length);
      thoughtsTokens = Math.max(1, Math.ceil(len / 4));
    }
  };

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const trimmedKey = cfg.apiKey.trim();
    if (trimmedKey) {
      headers.Authorization = `Bearer ${trimmedKey}`;
    }

    let body = buildOpenAIChatRequestBody({
      model: configuredModel,
      contents: cfg.contents,
      systemInstruction: cfg.systemInstruction,
      temperature: cfg.temperature,
      includeUsage: true
    });

    emitWiretap(
      cfg.requestId,
      'TX',
      'REQ',
      `POST LOCAL ${sanitizeDiagnosticString(maskUrlKey(endpointUrl))} [${configuredModel}]`,
      body
    );

    armWatchdog(
      CONNECT_TIMEOUT_MS,
      `Local AI handshake timed out after ${CONNECT_TIMEOUT_MS / 1000}s.`
    );
    let response = await fetch(endpointUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
    clearWatchdog();

    if (response.status === 400) {
      const errRaw = await response.text();
      if (shouldRetryWithoutStreamOptions(response.status, errRaw)) {
        const fromProtocol = protocolLabel;
        protocolLabel = 'LOCAL:SSE';
        body = buildOpenAIChatRequestBody({
          model: configuredModel,
          contents: cfg.contents,
          systemInstruction: cfg.systemInstruction,
          temperature: cfg.temperature,
          includeUsage: false
        });

        ctx.postMessage({
          type: 'PROTOCOL_FALLBACK',
          requestId: cfg.requestId,
          fromProtocol,
          toProtocol: protocolLabel,
          reason: 'Endpoint rejected stream_options; switched to baseline OpenAI SSE.'
        });
        emitWiretap(
          cfg.requestId,
          'SYS',
          'REQ',
          `AUTO-FALLBACK ${fromProtocol} -> ${protocolLabel}`,
          body
        );

        armWatchdog(
          CONNECT_TIMEOUT_MS,
          `Local AI fallback handshake timed out after ${CONNECT_TIMEOUT_MS / 1000}s.`
        );
        response = await fetch(endpointUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal
        });
        clearWatchdog();
      } else {
        const classified = classifyLocalAIError({
          status: response.status,
          rawMessage: errRaw,
          endpointUrl,
          model: configuredModel
        });
        emitWiretap(
          cfg.requestId,
          'RX',
          'ERR',
          `ERR ${classified.status} // ${classified.code}`,
          sanitizeDiagnosticString(errRaw)
        );
        flushWiretapPackets();
        ctx.postMessage({
          type: 'STREAM_ERROR',
          requestId: cfg.requestId,
          status: classified.status,
          code: classified.code,
          message: classified.message,
          isAuthError: classified.isAuthError,
          isRateLimit: false
        });
        return;
      }
    }

    httpStatus = response.status;
    if (!response.ok || !response.body) {
      const errRaw = await response.text();
      const classified = classifyLocalAIError({
        status: response.status,
        rawMessage: errRaw,
        endpointUrl,
        model: configuredModel
      });
      emitWiretap(
        cfg.requestId,
        'RX',
        'ERR',
        `ERR ${classified.status} // ${classified.code}`,
        sanitizeDiagnosticString(errRaw || classified.message)
      );
      flushWiretapPackets();
      ctx.postMessage({
        type: 'STREAM_ERROR',
        requestId: cfg.requestId,
        status: classified.status,
        code: classified.code,
        message: classified.message,
        isAuthError: classified.isAuthError,
        isRateLimit: response.status === 429
      });
      return;
    }

    ctx.postMessage({
      type: 'STREAM_OPEN',
      requestId: cfg.requestId,
      status: response.status,
      protocolUsed: protocolLabel
    });

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    const thinkParser = new ThinkTagStreamParser();
    const headStripper = createStreamHeadStripper(cfg.requestId);
    const hologramExtractor = new HologramDirectiveStreamExtractor();
    const localToolBuffers = new Map<number, { id: string; name: string; argsBuf: string }>();
    let localToolSeq = 0;

    const dispatchLocalHologramCall = (args: Record<string, unknown>, rawBytes: number): void => {
      const callId = `local_holo_${++localToolSeq}_${Date.now().toString(36)}`;
      ctx.postMessage({
        type: 'AGENT_TOOL_CALL',
        requestId: cfg.requestId,
        callId,
        step: localToolSeq,
        name: 'morph_hologram',
        args,
        rawBytes
      });
    };

    let lineBuffer = '';
    let pendingThoughtDelta = '';
    let pendingAnswerDelta = '';
    let lastEmitTs = 0;
    let lastPhase: 'COGNITION' | 'SYNTHESIS' = 'COGNITION';

    const ensureLiveTraceBeforeSynthesis = () => {
      if (sawNativeThoughtTokens || thoughtsTokens > 0 || thoughtText.trim() || syntheticLiveInjected) {
        return;
      }
      syntheticLiveInjected = true;
      const liveTrace = [
        '**LOCAL_UPLINK_HANDSHAKE**',
        `Connected via ${protocolLabel} to model "${modelVersion}" (HTTP ${httpStatus || 200}); processing ${cfg.contents.length} context frame(s).`,
        '**SMALL_MODEL_FALLBACK**',
        `Direct synthesis stream active (no native thought blocks emitted yet at temp=${cfg.temperature.toFixed(2)}).`
      ].join('\n\n');
      thoughtText = liveTrace;
      pendingThoughtDelta += liveTrace;
    };

    const appendThoughtChunk = (txt: string): { added: boolean; firstNative: boolean } => {
      if (!txt) return { added: false, firstNative: false };
      const firstNative = !sawNativeThoughtTokens;
      lastPhase = 'COGNITION';
      if (firstGenTime === null) {
        firstGenTime = performance.now();
      }
      sawNativeThoughtTokens = true;
      nativeThoughtTextLength += txt.length;
      thoughtText += txt;
      pendingThoughtDelta += txt;
      return { added: true, firstNative };
    };

    const appendAnswerChunk = (cleanTxt: string): void => {
      if (!cleanTxt) return;
      ensureLiveTraceBeforeSynthesis();
      if (firstGenTime === null) {
        firstGenTime = performance.now();
      }
      if (firstAnswerTime === null) {
        firstAnswerTime = performance.now();
        ttfbMs = Math.round(firstAnswerTime - startTime);
      }
      lastPhase = 'SYNTHESIS';
      answerText += cleanTxt;
      pendingAnswerDelta += cleanTxt;
    };

    const flushFrame = (force = false) => {
      const now = performance.now();
      if (!force && now - lastEmitTs < 33) return;
      if (!pendingThoughtDelta && !pendingAnswerDelta && !force) return;

      updateThoughtTokenEstimate();
      const estCharsTokens = Math.ceil((thoughtText.length + answerText.length) / 4);
      const estOut = outputTokens > 0 ? outputTokens : Math.ceil(answerText.length / 4);
      const curStreamedTokens = Math.max(thoughtsTokens + estOut, estCharsTokens);
      if (curStreamedTokens > prevStreamedTokens) {
        const dtSec = Math.max(0.033, (now - prevRatePerf) / 1000);
        const deltaTok = curStreamedTokens - prevStreamedTokens;
        const instTps = deltaTok / dtSec;
        smoothedTps = smoothedTps > 0 ? smoothedTps * 0.65 + instTps * 0.35 : instTps;
        prevStreamedTokens = curStreamedTokens;
        prevRatePerf = now;
      }
      const activeElapsed = firstGenTime
        ? Math.max(0.08, (now - firstGenTime) / 1000)
        : Math.max(0.08, (now - startTime) / 1000);
      const fallbackAvg = curStreamedTokens / activeElapsed;
      const tokPerSec = Number(
        Math.min(999.9, smoothedTps > 0 ? smoothedTps : fallbackAvg).toFixed(1)
      );

      ctx.postMessage({
        type: 'STREAM_FRAME',
        requestId: cfg.requestId,
        phase: lastPhase,
        thoughtDelta: pendingThoughtDelta,
        answerDelta: pendingAnswerDelta,
        hasNativeThought: sawNativeThoughtTokens,
        tokPerSec,
        ttfbMs,
        metrics: {
          status: httpStatus,
          promptTokens,
          thoughtsTokens,
          outputTokens: estOut,
          totalTokens: totalTokens || promptTokens + thoughtsTokens + estOut,
          protocolUsed: protocolLabel,
          modelVersion,
          lastDeltaMs,
          sigBytes: 0
        }
      });

      pendingThoughtDelta = '';
      pendingAnswerDelta = '';
      lastEmitTs = now;
    };

    const processLine = (rawLine: string): boolean => {
      const parsedLine = parseOpenAISSEDataLine(rawLine);
      if (parsedLine.kind === 'IGNORE' || parsedLine.kind === 'DONE') {
        return true;
      }
      if (parsedLine.kind === 'ERROR') {
        const classified = classifyLocalAIError({
          status: parsedLine.status,
          rawMessage: parsedLine.message,
          endpointUrl,
          model: configuredModel
        });
        emitWiretap(
          cfg.requestId,
          'RX',
          'ERR',
          `ERR ${classified.status} // ${classified.code}`,
          parsedLine.parsed
        );
        flushWiretapPackets();
        ctx.postMessage({
          type: 'STREAM_ERROR',
          requestId: cfg.requestId,
          status: classified.status,
          code: classified.code,
          message: classified.message,
          isAuthError: classified.isAuthError,
          isRateLimit: parsedLine.status === 429
        });
        return false;
      }

      if (parsedLine.model) {
        modelVersion = parsedLine.model;
      }
      if (parsedLine.finishReason) {
        finishReason = parsedLine.finishReason.toUpperCase();
      }
      if (parsedLine.usage) {
        promptTokens = parsedLine.usage.promptTokens ?? promptTokens;
        if (
          typeof parsedLine.usage.thoughtsTokens === 'number' &&
          parsedLine.usage.thoughtsTokens > 0
        ) {
          thoughtsTokens = parsedLine.usage.thoughtsTokens;
          hasReportedThoughtsTokens = true;
        }
        outputTokens = parsedLine.usage.outputTokens ?? outputTokens;
        totalTokens = parsedLine.usage.totalTokens ?? totalTokens;
      }

      let sawThoughtInChunk = false;
      let forceFlushThought = false;

      if (parsedLine.reasoningDelta) {
        const res = appendThoughtChunk(parsedLine.reasoningDelta);
        sawThoughtInChunk = sawThoughtInChunk || res.added;
        forceFlushThought = forceFlushThought || res.firstNative;
      }

      if (parsedLine.toolCallDeltas) {
        for (const tcDelta of parsedLine.toolCallDeltas) {
          const existing = localToolBuffers.get(tcDelta.index) ?? {
            id: tcDelta.id || `local_tc_${tcDelta.index}`,
            name: '',
            argsBuf: ''
          };
          if (tcDelta.id) existing.id = tcDelta.id;
          if (tcDelta.name) existing.name = tcDelta.name;
          if (tcDelta.argumentsDelta) existing.argsBuf += tcDelta.argumentsDelta;
          localToolBuffers.set(tcDelta.index, existing);
        }
      }

      if (parsedLine.contentDelta) {
        const tagRes = thinkParser.push(parsedLine.contentDelta);
        if (tagRes.thoughtDelta) {
          const res = appendThoughtChunk(tagRes.thoughtDelta);
          sawThoughtInChunk = sawThoughtInChunk || res.added;
          forceFlushThought = forceFlushThought || res.firstNative;
        }
        if (tagRes.answerDelta) {
          const strippedHead = headStripper.consume(tagRes.answerDelta);
          if (strippedHead) {
            const holoRes = hologramExtractor.push(strippedHead);
            for (const dirArgs of holoRes.directives) {
              dispatchLocalHologramCall(dirArgs, JSON.stringify(dirArgs).length);
            }
            if (holoRes.cleanDelta) {
              appendAnswerChunk(holoRes.cleanDelta);
            }
          }
        }
      }

      const summaryKind: WiretapPacket['kind'] = parsedLine.hasToolCalls
        ? 'META'
        : sawThoughtInChunk
          ? 'THOUGHT'
          : 'SYNTH';
      const totalNow = totalTokens || promptTokens + thoughtsTokens + outputTokens;
      lastDeltaMs = emitWiretap(
        cfg.requestId,
        'RX',
        summaryKind,
        `LOCAL // ${summaryKind} // TOT:${totalNow}`,
        parsedLine.parsed
      );

      flushFrame(forceFlushThought);
      return true;
    };

    while (true) {
      armWatchdog(
        CHUNK_TIMEOUT_MS,
        `Local AI stream stalled for ${CHUNK_TIMEOUT_MS / 1000}s without data.`
      );
      const { value, done } = await reader.read();
      clearWatchdog();
      if (done) break;

      lineBuffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let nlIdx: number;
      while ((nlIdx = lineBuffer.indexOf('\n')) !== -1) {
        const rawLine = lineBuffer.slice(0, nlIdx);
        lineBuffer = lineBuffer.slice(nlIdx + 1);
        if (!processLine(rawLine)) return;
      }
    }

    lineBuffer += decoder.decode();
    if (lineBuffer.trim().length > 0) {
      if (!processLine(lineBuffer)) return;
    }

    const flushedTags = thinkParser.flush();
    if (flushedTags.thoughtDelta) {
      appendThoughtChunk(flushedTags.thoughtDelta);
    }
    if (flushedTags.answerDelta) {
      const stripped = headStripper.consume(flushedTags.answerDelta);
      if (stripped) {
        const holoRes = hologramExtractor.push(stripped);
        for (const dirArgs of holoRes.directives) {
          dispatchLocalHologramCall(dirArgs, JSON.stringify(dirArgs).length);
        }
        if (holoRes.cleanDelta) {
          appendAnswerChunk(holoRes.cleanDelta);
        }
      }
    }
    const trailingAnswer = headStripper.flushRemainder();
    if (trailingAnswer) {
      const holoRes = hologramExtractor.push(trailingAnswer);
      for (const dirArgs of holoRes.directives) {
        dispatchLocalHologramCall(dirArgs, JSON.stringify(dirArgs).length);
      }
      if (holoRes.cleanDelta) {
        appendAnswerChunk(holoRes.cleanDelta);
      }
    }
    const flushedHolo = hologramExtractor.flush();
    if (flushedHolo.cleanDelta) {
      appendAnswerChunk(flushedHolo.cleanDelta);
    }

    // Dispatch any native OpenAI tool_calls targeting morph_hologram
    for (const tc of localToolBuffers.values()) {
      if (tc.name === 'morph_hologram' && tc.argsBuf.trim()) {
        try {
          const parsedArgs = JSON.parse(tc.argsBuf);
          if (parsedArgs && typeof parsedArgs === 'object' && !Array.isArray(parsedArgs)) {
            dispatchLocalHologramCall(
              parsedArgs as Record<string, unknown>,
              tc.argsBuf.length
            );
          }
        } catch {
          // Ignore malformed local model tool JSON safely
        }
      }
    }

    flushFrame(true);

    const durationMs = Math.round(performance.now() - startTime);
    updateThoughtTokenEstimate();
    if (!outputTokens && answerText.length > 0) {
      outputTokens = Math.max(1, Math.ceil(answerText.length / 4));
    }
    if (!totalTokens) {
      totalTokens = promptTokens + thoughtsTokens + outputTokens;
    }

    const genSec = firstGenTime
      ? Math.max(0.08, (performance.now() - firstGenTime) / 1000)
      : Math.max(0.08, durationMs / 1000);
    const finalTokens =
      thoughtsTokens + outputTokens > 0
        ? thoughtsTokens + outputTokens
        : Math.ceil((thoughtText.length + answerText.length) / 4);
    const tokPerSec = Number(Math.min(999.9, finalTokens / genSec).toFixed(1));

    const usedSyntheticThought = !sawNativeThoughtTokens && !hasReportedThoughtsTokens;
    if (usedSyntheticThought && !thoughtText.trim()) {
      thoughtText = [
        `[LOCAL_SYNTHESIS_TRACE // DIRECT MODEL OUTPUT]`,
        `> UPLINK PROTOCOL : ${protocolLabel}`,
        `> MODEL VERSION   : ${modelVersion}`,
        `> TTFB LATENCY    : ${ttfbMs} ms`,
        `> THROUGHPUT      : ${tokPerSec} tok/s`,
        `> TOKEN TELEMETRY : IN=${promptTokens} | COG=${thoughtsTokens} | OUT=${outputTokens}`,
        `> FINISH REASON   : ${finishReason}`
      ].join('\n');
    }

    const fullRenderedHtml = renderMarkdownSafe(answerText);
    flushWiretapPackets();
    ctx.postMessage({
      type: 'STREAM_DONE',
      requestId: cfg.requestId,
      modelText: answerText,
      thoughtText,
      fullRenderedHtml,
      usedSyntheticThought,
      metrics: {
        status: httpStatus,
        ttfbMs,
        durationMs,
        tokPerSec,
        promptTokens,
        thoughtsTokens,
        outputTokens,
        totalTokens,
        finishReason,
        protocolUsed: protocolLabel,
        modelVersion,
        lastDeltaMs,
        sigBytes: 0
      }
    });
  } catch (err) {
    clearWatchdog();
    clearPendingToolsForRequest('Stream interrupted.');

    if (watchdogReason) {
      const classified = classifyLocalAIError({
        status: 408,
        rawMessage: watchdogReason,
        endpointUrl,
        model: configuredModel
      });
      emitWiretap(cfg.requestId, 'SYS', 'ERR', `TIMEOUT // ${classified.code}`, classified.message);
      flushWiretapPackets();
      ctx.postMessage({
        type: 'STREAM_ERROR',
        requestId: cfg.requestId,
        status: 408,
        code: classified.code,
        message: classified.message,
        isAuthError: false,
        isRateLimit: false
      });
      return;
    }

    if (controller.signal.aborted) {
      const durationMs = Math.round(performance.now() - startTime);
      const fullHtml = renderMarkdownSafe(answerText);
      flushWiretapPackets();
      ctx.postMessage({
        type: 'STREAM_ABORTED',
        requestId: cfg.requestId,
        modelText: answerText,
        thoughtText,
        fullRenderedHtml: fullHtml,
        metrics: {
          status: httpStatus,
          ttfbMs,
          durationMs,
          tokPerSec: 0,
          promptTokens,
          thoughtsTokens,
          outputTokens,
          totalTokens,
          finishReason: 'ABORTED',
          protocolUsed: protocolLabel,
          modelVersion,
          sigBytes: 0
        }
      });
      return;
    }

    const rawMsg = err instanceof Error ? err.message : 'Network connection failed';
    const classified = classifyLocalAIError({
      status: httpStatus || 0,
      rawMessage: rawMsg,
      endpointUrl,
      model: configuredModel,
      isNetworkError: !httpStatus
    });
    emitWiretap(cfg.requestId, 'SYS', 'ERR', `ERR // ${classified.code}`, classified.message);
    flushWiretapPackets();
    ctx.postMessage({
      type: 'STREAM_ERROR',
      requestId: cfg.requestId,
      status: classified.status,
      code: classified.code,
      message: classified.message,
      isAuthError: classified.isAuthError,
      isRateLimit: false
    });
  } finally {
    clearWatchdog();
    if (activeController === controller) {
      activeController = null;
      activeRequestId = null;
    }
  }
}

async function runStream(cfg: StreamRequestConfig): Promise<void> {
  if (cfg.providerMode === 'LOCAL_OPENAI') {
    await runLocalOpenAIStream(cfg);
    return;
  }
  flushWiretapPackets();
  if (activeController) {
    activeController.abort();
    clearPendingToolsForRequest('Superseded by new stream.');
  }

  const controller = new AbortController();
  activeController = controller;
  activeRequestId = cfg.requestId;
  lastPacketPerfNow = performance.now();

  let watchdogId: ReturnType<typeof setTimeout> | null = null;
  let watchdogReason: string | null = null;

  const clearWatchdog = () => {
    if (watchdogId !== null) {
      clearTimeout(watchdogId);
      watchdogId = null;
    }
  };

  const armWatchdog = (ms: number, reason: string) => {
    clearWatchdog();
    watchdogId = setTimeout(() => {
      watchdogReason = reason;
      controller.abort();
    }, ms);
  };

  const url = `${GEMINI_ENDPOINT}&key=${encodeURIComponent(cfg.apiKey)}`;
  const startTime = performance.now();

  const workingContents: GeminiContent[] = cfg.contents.map((c) => ({
    role: c.role,
    parts: [...c.parts]
  }));

  let protocolOverride: { mode: 'LEVEL' | 'BUDGET'; level?: ThinkingLevel } | undefined;
  let protocolLabel =
    cfg.thinkingMode === 'LEVEL' ? `LVL:${cfg.thinkingLevel}` : `BDG:${cfg.thinkingBudget}`;
  let thoughtText = '';
  let sawNativeThoughtTokens = false;
  let syntheticLiveInjected = false;
  let answerText = '';
  let thoughtSignature: string | undefined;
  let modelVersion = 'gemini-3.1-flash-lite';
  let firstGenTime: number | null = null;
  let firstAnswerTime: number | null = null;
  let prevRatePerf = startTime;
  let prevStreamedTokens = 0;
  let smoothedTps = 0;
  let ttfbMs = 0;
  let promptTokens = 0;
  let thoughtsTokens = 0;
  let hasReportedThoughtsTokens = false;
  let nativeThoughtTextLength = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let finishReason = 'STOP';
  let httpStatus = 0;
  let lastDeltaMs = 0;

  const updateThoughtTokenEstimate = (): void => {
    if (!hasReportedThoughtsTokens && (nativeThoughtTextLength > 0 || thoughtText.length > 0)) {
      const len = Math.max(nativeThoughtTextLength, thoughtText.length);
      thoughtsTokens = Math.max(1, Math.ceil(len / 4));
    }
  };

  try {
    for (let step = 1; step <= MAX_AGENT_STEPS; step++) {
      let built = buildRequestBody(cfg, workingContents, protocolOverride);
      let body = built.body;
      protocolLabel = built.protocolLabel;

      emitWiretap(
        cfg.requestId,
        'TX',
        'REQ',
        `POST STEP_${step} ${maskUrlKey(url)} [${protocolLabel}]`,
        body
      );

      armWatchdog(
        CONNECT_TIMEOUT_MS,
        `Uplink handshake timed out after ${CONNECT_TIMEOUT_MS / 1000}s.`
      );
      let response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      clearWatchdog();

      if (response.status === 400) {
        const errRaw = await response.text();
        const mentionsThinking = /thinking|budget|level|minimal/i.test(errRaw);
        if (mentionsThinking && !protocolOverride) {
          const fromProtocol = protocolLabel;
          protocolOverride =
            cfg.thinkingMode === 'BUDGET'
              ? { mode: 'LEVEL', level: budgetToLevel(cfg.thinkingBudget) }
              : { mode: 'LEVEL', level: 'LOW' };

          built = buildRequestBody(cfg, workingContents, protocolOverride);
          body = built.body;
          protocolLabel = built.protocolLabel;

          ctx.postMessage({
            type: 'PROTOCOL_FALLBACK',
            requestId: cfg.requestId,
            fromProtocol,
            toProtocol: protocolLabel,
            reason: 'Endpoint rejected initial thinking parameter; switched automatically.'
          });
          emitWiretap(
            cfg.requestId,
            'SYS',
            'REQ',
            `AUTO-FALLBACK ${fromProtocol} -> ${protocolLabel}`,
            body
          );

          armWatchdog(
            CONNECT_TIMEOUT_MS,
            `Fallback handshake timed out after ${CONNECT_TIMEOUT_MS / 1000}s.`
          );
          response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller.signal
          });
          clearWatchdog();
        } else {
          handleHttpError(cfg.requestId, response.status, errRaw);
          return;
        }
      }

      httpStatus = response.status;
      if (!response.ok || !response.body) {
        const errRaw = await response.text();
        handleHttpError(cfg.requestId, response.status, errRaw);
        return;
      }

      if (step === 1) {
        ctx.postMessage({
          type: 'STREAM_OPEN',
          requestId: cfg.requestId,
          status: response.status,
          protocolUsed: protocolLabel
        });
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder('utf-8');

      let sseBuffer = '';
      let pendingThoughtDelta = '';
      let pendingAnswerDelta = '';
      let lastEmitTs = 0;
      let lastCompileEmitTs = 0;
      let lastPhase: 'COGNITION' | 'SYNTHESIS' = 'COGNITION';

      // Guardrail 1: Strict Head-Buffer Stripper per step
      let headResolved = false;
      let headBuffer = '';
      let emittedCompileInStep = false;

      // Preserve exact parts & thoughtSignature for functionCall replay (Guardrail 2)
      const stepReplayParts: GeminiPart[] = [];
      const stepFunctionCalls: Array<{
        callId: string;
        apiCallId?: string;
        name: AgentToolName;
        args: Record<string, unknown>;
        rawBytes: number;
      }> = [];
      let stepLatestSig: string | undefined;

      const resolveHeadTag = (rawLead: string): string => {
        const tagMatch = rawLead.match(
          /^\s*\[\s*MOOD\s*:\s*([A-Z_]+)(?:\s*\|\s*(?:FOCUS|INTENT)\s*:\s*([^\]\n]*?))?\s*\]\s*/i
        );
        if (tagMatch) {
          const mood = normalizeMood(tagMatch[1]);
          const focus = (tagMatch[2] || 'DIRECTIVE').trim().replace(/\s+/g, ' ').slice(0, 32);
          ctx.postMessage({
            type: 'AFFECTIVE_LOCK',
            requestId: cfg.requestId,
            mood,
            focus
          });
          return rawLead.slice(tagMatch[0].length);
        }
        return rawLead;
      };

      const consumeAnswerText = (txt: string): string => {
        if (!txt) return '';
        if (headResolved) return txt;

        headBuffer += txt;
        const trimmedStart = headBuffer.trimStart();
        if (trimmedStart.length === 0) {
          if (headBuffer.length >= 16) {
            headResolved = true;
            const out = headBuffer;
            headBuffer = '';
            return out;
          }
          return '';
        }

        if (trimmedStart[0] !== '[') {
          headResolved = true;
          const out = headBuffer;
          headBuffer = '';
          return out;
        }

        // Potential [MOOD:...|FOCUS:...] header -> hold strictly until ']', '\n', or 52 chars
        if (
          !trimmedStart.includes(']') &&
          !trimmedStart.includes('\n') &&
          trimmedStart.length < 52
        ) {
          return '';
        }

        headResolved = true;
        const stripped = resolveHeadTag(headBuffer);
        headBuffer = '';
        return stripped;
      };

      const ensureLiveTraceBeforeSynthesis = () => {
        if (sawNativeThoughtTokens || thoughtsTokens > 0 || thoughtText.trim() || syntheticLiveInjected) return;
        syntheticLiveInjected = true;
        const promptParts = workingContents.reduce((acc, c) => acc + c.parts.length, 0);
        const liveTrace = [
          '**UPLINK_HANDSHAKE**',
          `Protocol ${protocolLabel} active on ${modelVersion}; HTTP ${httpStatus || 200} SSE pipeline verified across ${workingContents.length} turn frames (${promptParts} parts).`,
          '**CONTEXT_MATRIX**',
          `Evaluating semantic intent & affective vector [temp=${cfg.temperature.toFixed(2)}]; routing execution across 5 orbital subsystems before vocal synthesis.`,
          '**SEMANTIC_SYNTHESIS**',
          'Locking response structure and streaming final natural cadence.'
        ].join('\n\n');
        thoughtText = liveTrace;
        pendingThoughtDelta += liveTrace;
      };

      const flushHeadAtEof = () => {
        if (headResolved || !headBuffer) return;
        headResolved = true;
        const partialMatch = headBuffer.match(
          /^\s*\[\s*MOOD\s*:\s*([A-Z_]+)(?:\s*\|\s*(?:FOCUS|INTENT)\s*:\s*([^\]\n]*?))?\s*(?:\]|$)\s*/i
        );
        let remainder = headBuffer;
        if (partialMatch) {
          const mood = normalizeMood(partialMatch[1]);
          const focus = (partialMatch[2] || 'DIRECTIVE').trim().replace(/\s+/g, ' ').slice(0, 32);
          ctx.postMessage({
            type: 'AFFECTIVE_LOCK',
            requestId: cfg.requestId,
            mood,
            focus
          });
          remainder = headBuffer.slice(partialMatch[0].length);
        }
        headBuffer = '';
        if (remainder) {
          ensureLiveTraceBeforeSynthesis();
          if (firstAnswerTime === null) {
            firstAnswerTime = performance.now();
            ttfbMs = Math.round(firstAnswerTime - startTime);
          }
          lastPhase = 'SYNTHESIS';
          answerText += remainder;
          pendingAnswerDelta += remainder;
        }
      };

      const flushFrame = (force = false) => {
        const now = performance.now();
        if (!force && now - lastEmitTs < 33) return;
        if (!pendingThoughtDelta && !pendingAnswerDelta && !thoughtSignature && !force) return;

        updateThoughtTokenEstimate();
        const estCharsTokens = Math.ceil((thoughtText.length + answerText.length) / 4);
        const curStreamedTokens = Math.max(thoughtsTokens + outputTokens, estCharsTokens);
        if (curStreamedTokens > prevStreamedTokens) {
          const dtSec = Math.max(0.033, (now - prevRatePerf) / 1000);
          const deltaTok = curStreamedTokens - prevStreamedTokens;
          const instTps = deltaTok / dtSec;
          smoothedTps = smoothedTps > 0 ? smoothedTps * 0.65 + instTps * 0.35 : instTps;
          prevStreamedTokens = curStreamedTokens;
          prevRatePerf = now;
        }
        const activeElapsed = firstGenTime
          ? Math.max(0.08, (now - firstGenTime) / 1000)
          : Math.max(0.08, (now - startTime) / 1000);
        const fallbackAvg = curStreamedTokens / activeElapsed;
        const tokPerSec = Number(
          Math.min(999.9, smoothedTps > 0 ? smoothedTps : fallbackAvg).toFixed(1)
        );

        ctx.postMessage({
          type: 'STREAM_FRAME',
          requestId: cfg.requestId,
          phase: lastPhase,
          thoughtDelta: pendingThoughtDelta,
          answerDelta: pendingAnswerDelta,
          hasNativeThought: sawNativeThoughtTokens,
          thoughtSignature,
          tokPerSec,
          ttfbMs,
          metrics: {
            status: httpStatus,
            promptTokens,
            thoughtsTokens,
            outputTokens,
            totalTokens,
            protocolUsed: protocolLabel,
            modelVersion,
            lastDeltaMs,
            sigBytes: thoughtSignature ? thoughtSignature.length : 0
          }
        });

        pendingThoughtDelta = '';
        pendingAnswerDelta = '';
        lastEmitTs = now;
      };

      const processRawEvent = (rawEvent: string): boolean => {
        const dataLines = rawEvent
          .split('\n')
          .filter((l) => l.startsWith('data:'))
          .map((l) => l.slice(5).trimStart());

        if (dataLines.length === 0) return true;
        const jsonPayload = dataLines.join('\n').trim();
        if (!jsonPayload || jsonPayload === '[DONE]') return true;

        let parsed: ParsedGeminiChunk;
        try {
          parsed = JSON.parse(jsonPayload) as ParsedGeminiChunk;
        } catch {
          return true;
        }

        if (parsed.error) {
          handleHttpError(cfg.requestId, parsed.error.code || 500, JSON.stringify(parsed));
          return false;
        }

        if (parsed.modelVersion) {
          modelVersion = parsed.modelVersion;
        }

        if (parsed.usageMetadata) {
          promptTokens = parsed.usageMetadata.promptTokenCount ?? promptTokens;
          const reportedThoughtsTokens = parsed.usageMetadata.thoughtsTokenCount;
          if (
            typeof reportedThoughtsTokens === 'number' &&
            Number.isFinite(reportedThoughtsTokens) &&
            reportedThoughtsTokens > 0
          ) {
            thoughtsTokens = Math.max(1, Math.floor(reportedThoughtsTokens));
            hasReportedThoughtsTokens = true;
          }
          outputTokens = parsed.usageMetadata.candidatesTokenCount ?? outputTokens;
          totalTokens = parsed.usageMetadata.totalTokenCount ?? totalTokens;
        }

        const cand = parsed.candidates?.[0];
        if (cand?.finishReason) {
          finishReason = cand.finishReason;
        }

        const parts = cand?.content?.parts ?? [];
        let sawThoughtInChunk = false;
        let sawToolInChunk = false;
        let forceFlushThought = false;

        for (const part of parts) {
          if (part.thoughtSignature) {
            thoughtSignature = part.thoughtSignature;
            stepLatestSig = part.thoughtSignature;
          }

          if (part.thought === true) {
            sawThoughtInChunk = true;
            lastPhase = 'COGNITION';
            if (firstGenTime === null) {
              firstGenTime = performance.now();
            }
            const txt = part.text ?? '';
            if (txt) {
              if (!sawNativeThoughtTokens) {
                forceFlushThought = true;
              }
              sawNativeThoughtTokens = true;
              nativeThoughtTextLength += txt.length;
              thoughtText += txt;
              pendingThoughtDelta += txt;
            }
            continue;
          }

          // Preserve non-thought replay structure verbatim for function calling
          if (part.functionCall) {
            sawToolInChunk = true;
            const serializedBytes = JSON.stringify(part.functionCall).length;
            if (!emittedCompileInStep) {
              emittedCompileInStep = true;
              ctx.postMessage({
                type: 'AGENT_COMPILE_PROGRESS',
                requestId: cfg.requestId,
                toolName: part.functionCall.name,
                bufferedBytes: serializedBytes
              });
            }

            appendReplayPart(stepReplayParts, {
              functionCall: part.functionCall,
              ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
            });

            const callId =
              part.functionCall.id ||
              `call_${step}_${stepFunctionCalls.length}_${Date.now().toString(36)}`;
            stepFunctionCalls.push({
              callId,
              apiCallId: part.functionCall.id,
              name: part.functionCall.name as AgentToolName,
              args: part.functionCall.args ?? {},
              rawBytes: serializedBytes
            });
          } else {
            const rawTxt = part.text ?? '';
            if (rawTxt || part.thoughtSignature) {
              const replayPart: GeminiPart = {};
              if (rawTxt) replayPart.text = rawTxt;
              if (part.thoughtSignature) replayPart.thoughtSignature = part.thoughtSignature;
              appendReplayPart(stepReplayParts, replayPart);
            }

            if (rawTxt) {
              const cleanTxt = consumeAnswerText(rawTxt);
              if (cleanTxt) {
                ensureLiveTraceBeforeSynthesis();
                if (firstGenTime === null) {
                  firstGenTime = performance.now();
                }
                if (firstAnswerTime === null) {
                  firstAnswerTime = performance.now();
                  ttfbMs = Math.round(firstAnswerTime - startTime);
                }
                lastPhase = 'SYNTHESIS';
                answerText += cleanTxt;
                pendingAnswerDelta += cleanTxt;
              }
            }
          }
        }

        const summaryKind: WiretapPacket['kind'] = sawToolInChunk
          ? 'META'
          : sawThoughtInChunk
            ? 'THOUGHT'
            : 'SYNTH';
        lastDeltaMs = emitWiretap(
          cfg.requestId,
          'RX',
          summaryKind,
          `STEP_${step} // ${sawToolInChunk ? 'FUNCTION_CALL' : summaryKind} // TOT:${totalTokens}`,
          parsed
        );

        flushFrame(forceFlushThought);
        return true;
      };

      while (true) {
        armWatchdog(
          CHUNK_TIMEOUT_MS,
          `Stream stalled for ${CHUNK_TIMEOUT_MS / 1000}s without data.`
        );
        const { value, done } = await reader.read();
        clearWatchdog();
        if (done) break;

        sseBuffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

        let sepIndex: number;
        while ((sepIndex = sseBuffer.indexOf('\n\n')) !== -1) {
          const rawEvent = sseBuffer.slice(0, sepIndex);
          sseBuffer = sseBuffer.slice(sepIndex + 2);
          if (!processRawEvent(rawEvent)) return;
        }

        // Guardrail 2: Live Compilation Progress while streaming long tool JSON (e.g., deploy_orbital_artifact)
        if (sseBuffer.length > 0 && /"functionCall"|"deploy_orbital_artifact"/i.test(sseBuffer)) {
          const now = performance.now();
          if (now - lastCompileEmitTs >= 55) {
            lastCompileEmitTs = now;
            emittedCompileInStep = true;
            const nameMatch = sseBuffer.match(/"name"\s*:\s*"([a-z0-9_]+)"/i);
            const toolName = nameMatch
              ? nameMatch[1]
              : /deploy_orbital_artifact/i.test(sseBuffer)
                ? 'deploy_orbital_artifact'
                : 'functionCall';
            ctx.postMessage({
              type: 'AGENT_COMPILE_PROGRESS',
              requestId: cfg.requestId,
              toolName,
              bufferedBytes: sseBuffer.length
            });
          }
        }
      }

      sseBuffer += decoder.decode();
      if (sseBuffer.trim().length > 0) {
        if (!processRawEvent(sseBuffer)) return;
      }

      flushHeadAtEof();
      flushFrame(true);

      // Multi-Turn Agent Continuation when Gemini requests tools
      if (stepFunctionCalls.length > 0 && step < MAX_AGENT_STEPS) {
        // Ensure first functionCall part preserves stepLatestSig if emitted on an earlier thought part
        const firstFcIdx = stepReplayParts.findIndex((p) => Boolean(p.functionCall));
        if (firstFcIdx >= 0 && !stepReplayParts[firstFcIdx].thoughtSignature && stepLatestSig) {
          stepReplayParts[firstFcIdx] = {
            ...stepReplayParts[firstFcIdx],
            thoughtSignature: stepLatestSig
          };
        }

        workingContents.push({
          role: 'model',
          parts: stepReplayParts
        });

        const responseParts: GeminiPart[] = [];
        for (const fc of stepFunctionCalls) {
          if (controller.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }

          const toolStartedAt = performance.now();
          const toolHeartbeatId = setInterval(() => {
            const elapsedMs = Math.round(performance.now() - toolStartedAt);
            emitWiretap(
              cfg.requestId,
              'SYS',
              'META',
              `TOOL_EXEC // ${fc.name} · ${elapsedMs}ms`,
              {
                toolExecution: {
                  id: fc.callId,
                  name: fc.name,
                  status: 'RUNNING',
                  elapsedMs,
                  args: fc.args
                },
                usageMetadata: {
                  promptTokenCount: promptTokens,
                  thoughtsTokenCount: thoughtsTokens,
                  candidatesTokenCount: outputTokens,
                  totalTokenCount: totalTokens
                }
              }
            );
          }, 150);
          let toolResult: Record<string, unknown>;
          try {
            toolResult = await new Promise<Record<string, unknown>>((resolve, reject) => {
              const timeoutId = setTimeout(() => {
                pendingToolResolvers.delete(fc.callId);
                resolve({
                  status: 'TIMEOUT',
                  note: `Tool ${fc.name} exceeded ${TOOL_EXEC_TIMEOUT_MS / 1000}s execution limit.`
                });
              }, TOOL_EXEC_TIMEOUT_MS);

              pendingToolResolvers.set(fc.callId, {
                resolve: (res) => {
                  clearTimeout(timeoutId);
                  resolve(res);
                },
                reject: (err) => {
                  clearTimeout(timeoutId);
                  reject(err);
                }
              });

              ctx.postMessage({
                type: 'AGENT_TOOL_CALL',
                requestId: cfg.requestId,
                callId: fc.callId,
                step,
                name: fc.name,
                args: fc.args,
                rawBytes: fc.rawBytes
              });
            });
          } finally {
            clearInterval(toolHeartbeatId);
          }

          emitWiretap(
            cfg.requestId,
            'SYS',
            'META',
            `TOOL_DONE // ${fc.name} (${fc.callId})`,
            toolResult
          );

          responseParts.push({
            functionResponse: {
              name: fc.name,
              ...(fc.apiCallId ? { id: fc.apiCallId } : {}),
              response: toolResult
            }
          });
        }

        workingContents.push({
          role: 'function',
          parts: responseParts
        });

        continue;
      }

      break;
    }

    const durationMs = Math.round(performance.now() - startTime);
    updateThoughtTokenEstimate();
    const genSec = firstGenTime
      ? Math.max(0.08, (performance.now() - firstGenTime) / 1000)
      : Math.max(0.08, durationMs / 1000);
    const finalTokens =
      thoughtsTokens + outputTokens > 0
        ? thoughtsTokens + outputTokens
        : Math.ceil((thoughtText.length + answerText.length) / 4);
    const tokPerSec = Number(Math.min(999.9, finalTokens / genSec).toFixed(1));

    const usedSyntheticThought = !sawNativeThoughtTokens && !hasReportedThoughtsTokens;
    if (usedSyntheticThought && !thoughtText.trim()) {
      thoughtText = [
        `[SYNTHETIC_TRACE // NO EXPLICIT THOUGHT TOKENS EMITTED]`,
        `> UPLINK PROTOCOL : ${protocolLabel}`,
        `> MODEL VERSION   : ${modelVersion}`,
        `> TTFB LATENCY    : ${ttfbMs} ms`,
        `> THROUGHPUT      : ${tokPerSec} tok/s`,
        `> TOKEN TELEMETRY : IN=${promptTokens} | COG=${thoughtsTokens} | OUT=${outputTokens}`,
        `> FINISH REASON   : ${finishReason}`
      ].join('\n');
    } else if (!thoughtText.trim() && thoughtsTokens > 0) {
      thoughtText = `[NATIVE_THOUGHT_ENCRYPTED // ${thoughtsTokens} THOUGHT TOKENS CONSUMED]`;
    }

    const fullRenderedHtml = renderMarkdownSafe(answerText);
    flushWiretapPackets();
    ctx.postMessage({
      type: 'STREAM_DONE',
      requestId: cfg.requestId,
      modelText: answerText,
      thoughtSignature,
      thoughtText,
      fullRenderedHtml,
      usedSyntheticThought,
      metrics: {
        status: httpStatus,
        ttfbMs,
        durationMs,
        tokPerSec,
        promptTokens,
        thoughtsTokens,
        outputTokens,
        totalTokens,
        finishReason,
        protocolUsed: protocolLabel,
        modelVersion,
        lastDeltaMs,
        sigBytes: thoughtSignature ? thoughtSignature.length : 0
      }
    });
  } catch (err) {
    clearWatchdog();
    clearPendingToolsForRequest('Stream interrupted.');

    if (watchdogReason) {
      emitWiretap(cfg.requestId, 'SYS', 'ERR', `TIMEOUT // ${watchdogReason}`, watchdogReason);
      flushWiretapPackets();
      ctx.postMessage({
        type: 'STREAM_ERROR',
        requestId: cfg.requestId,
        status: 408,
        code: 'UPLINK_TIMEOUT',
        message: watchdogReason,
        isAuthError: false,
        isRateLimit: false
      });
      return;
    }

    if (controller.signal.aborted) {
      const durationMs = Math.round(performance.now() - startTime);
      const fullHtml = renderMarkdownSafe(answerText);
      flushWiretapPackets();
      ctx.postMessage({
        type: 'STREAM_ABORTED',
        requestId: cfg.requestId,
        modelText: answerText,
        thoughtSignature,
        thoughtText,
        fullRenderedHtml: fullHtml,
        metrics: {
          status: httpStatus,
          ttfbMs,
          durationMs,
          tokPerSec: 0,
          promptTokens,
          thoughtsTokens,
          outputTokens,
          totalTokens,
          finishReason: 'ABORTED',
          protocolUsed: protocolLabel,
          modelVersion,
          sigBytes: thoughtSignature ? thoughtSignature.length : 0
        }
      });
      return;
    }

    const message = err instanceof Error ? err.message : 'Network connection failed';
    emitWiretap(cfg.requestId, 'SYS', 'ERR', `ERR // ${message}`, message);
    flushWiretapPackets();
    ctx.postMessage({
      type: 'STREAM_ERROR',
      requestId: cfg.requestId,
      status: httpStatus || 0,
      code: 'UPLINK_FAILURE',
      message,
      isAuthError: false,
      isRateLimit: false
    });
  } finally {
    clearWatchdog();
    if (activeController === controller) {
      activeController = null;
      activeRequestId = null;
    }
  }
}

function handleHttpError(requestId: string, status: number, rawBody: string): void {
  let cleanMessage = rawBody;
  let code = `HTTP_${status}`;

  const normalized = rawBody.replace(/^data:\s*/gm, '').trim();
  try {
    const parsed = JSON.parse(normalized) as {
      error?: { message?: string; status?: string };
    };
    if (parsed.error?.message) {
      cleanMessage = parsed.error.message;
      code = parsed.error.status || code;
    }
  } catch {
    cleanMessage = rawBody.slice(0, 400) || `Request failed with status ${status}`;
  }

  emitWiretap(requestId, 'RX', 'ERR', `ERR ${status} // ${code}`, rawBody);
  flushWiretapPackets();

  ctx.postMessage({
    type: 'STREAM_ERROR',
    requestId,
    status,
    code,
    message: cleanMessage,
    isAuthError:
      status === 401 ||
      status === 403 ||
      /API_KEY_INVALID|API key not valid/i.test(cleanMessage),
    isRateLimit: status === 429
  });
}

ctx.onmessage = (ev: MessageEvent<WorkerInMessage>) => {
  const msg = ev.data;
  if (msg.type === 'START_STREAM') {
    void runStream(msg.payload).catch((err) => {
      flushWiretapPackets();
      ctx.postMessage({
        type: 'STREAM_ERROR',
        requestId: msg.payload.requestId,
        status: 0,
        code: 'WORKER_FATAL',
        message: err instanceof Error ? err.message : 'Unexpected worker error',
        isAuthError: false,
        isRateLimit: false
      });
    });
  } else if (msg.type === 'TOOL_RESULT') {
    if (msg.requestId === activeRequestId) {
      const pending = pendingToolResolvers.get(msg.callId);
      if (pending) {
        pendingToolResolvers.delete(msg.callId);
        pending.resolve(msg.result);
      }
    }
  } else if (msg.type === 'ABORT_STREAM') {
    if (activeController && activeRequestId === msg.requestId) {
      activeController.abort();
      clearPendingToolsForRequest('Stream aborted by operator.');
    }
  }
};
