import type {
  CoreMood,
  GeminiContent,
  MorphHologramRequest,
  OrbitalArtifact,
  OrbitalNodeId,
  ThemeId
} from '../types/protocol';
import { maskUrlKey } from './protocol-helpers';
import { sanitizeDiagnosticString } from './runtime-snapshot';
import { resolveDeicticPodCommand, type SpatialVoiceContextResult } from './spatial-voice-context';
import { resolveNodeLabels } from './theme-workspace';

export const DEFAULT_LOCAL_BASE_URL = 'http://localhost:11434/v1';
export const DEFAULT_LOCAL_MODEL = 'llama3.2';

export const LOCAL_SMALL_MODEL_DIRECTIVE = [
  'AEGIS LOCAL AI PROTOCOL:',
  '- Match the user language naturally (Indonesian or English) and answer clearly.',
  '- Default to 1-3 crisp natural sentences for conversational queries, or clean Markdown/code blocks when code, tables, or detailed breakdowns are requested.',
  '- Optional compact header at very start: [MOOD:<CALM|ANALYTICAL|EMPATHETIC|TACTICAL_ALERT|CREATIVE|RESOLUTE>|FOCUS:<1-3_WORD_TOPIC>] followed by a single space (never explain the tag).',
  '- Optional 3D hologram projection directive when visually illustrating shapes/models/emblems: [HOLOGRAM:{"mode":"preset","preset":"dna|mobius|latveria_crest|atom|torus_knot"}] or [HOLOGRAM:{"mode":"reset"}] (never explain the tag).',
  '- If `[AEGIS_SPATIAL_CONTEXT]` is attached, use the active hologram or focused panel to resolve references like "ini", "yang ini", or "this" without repeating the metadata block.'
].join('\n');

export type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface OpenAIChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | OpenAIContentPart[];
}

export interface OpenAIToolCallDelta {
  index: number;
  id?: string;
  name?: string;
  argumentsDelta?: string;
}

export type OpenAISSELineResult =
  | { kind: 'DONE' }
  | { kind: 'IGNORE' }
  | { kind: 'ERROR'; status: number; message: string; parsed: Record<string, unknown> }
  | {
      kind: 'CHUNK';
      parsed: Record<string, unknown>;
      model?: string;
      contentDelta: string;
      reasoningDelta: string;
      finishReason?: string;
      hasToolCalls: boolean;
      toolCallDeltas?: OpenAIToolCallDelta[];
      usage?: {
        promptTokens?: number;
        thoughtsTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      };
    };

export interface ThinkTagParseResult {
  thoughtDelta: string;
  answerDelta: string;
}

export interface LocalAIErrorClassification {
  code:
    | 'LOCAL_UNREACHABLE_OR_CORS'
    | 'LOCAL_CORS_ORIGIN_BLOCKED'
    | 'LOCAL_MODEL_NOT_FOUND'
    | 'LOCAL_AUTH_REQUIRED'
    | 'LOCAL_TIMEOUT'
    | 'LOCAL_BAD_REQUEST'
    | 'LOCAL_SERVER_ERROR';
  status: number;
  message: string;
  isAuthError: boolean;
  isCorsLikely: boolean;
}

export interface InteractiveSandboxReply {
  mood: CoreMood;
  focusTopic: string;
  thoughtText: string;
  answerText: string;
  artifact?: Omit<OrbitalArtifact, 'renderedHtml' | 'createdAt'>;
  hologramRequest?: MorphHologramRequest;
  podAction?: OrbitalNodeId | 'CLOSE';
}

export function normalizeLocalOpenAIBaseUrl(raw: string): string {
  let clean = raw.trim().replace(/\/+$/, '');
  if (!clean) return DEFAULT_LOCAL_BASE_URL;
  clean = clean.replace(/\/chat\/completions$/i, '').replace(/\/+$/, '');
  if (!/\/v1(?:\/|$)/i.test(clean)) {
    clean = `${clean}/v1`;
  }
  return clean;
}

export function isValidHttpEndpointUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildLocalChatCompletionsUrl(baseUrl: string): string {
  return `${normalizeLocalOpenAIBaseUrl(baseUrl)}/chat/completions`;
}

export function buildOpenAIChatMessages(
  contents: GeminiContent[],
  systemInstruction: string
): OpenAIChatMessage[] {
  const messages: OpenAIChatMessage[] = [];
  const combinedSystem = [systemInstruction.trim(), LOCAL_SMALL_MODEL_DIRECTIVE]
    .filter(Boolean)
    .join('\n\n');
  if (combinedSystem) {
    messages.push({ role: 'system', content: combinedSystem });
  }

  for (const turn of contents) {
    if (turn.role === 'function') {
      // Drop Gemini-native function replay turns when switching mid-session to local OpenAI endpoints
      continue;
    }

    if (turn.role === 'model') {
      const assistantText = turn.parts
        .filter((part) => !part.thought && typeof part.text === 'string' && part.text.length > 0)
        .map((part) => part.text as string)
        .join('');
      if (assistantText.trim()) {
        messages.push({ role: 'assistant', content: assistantText });
      }
      continue;
    }

    const textSegments: string[] = [];
    const imageParts: OpenAIContentPart[] = [];
    for (const part of turn.parts) {
      if (typeof part.text === 'string' && part.text.length > 0) {
        textSegments.push(part.text);
      }
      if (part.inlineData?.data && part.inlineData?.mimeType) {
        imageParts.push({
          type: 'image_url',
          image_url: {
            url: `data:${part.inlineData.mimeType};base64,${part.inlineData.data}`
          }
        });
      }
    }

    const joinedText = textSegments.join('\n').trim();
    if (imageParts.length === 0) {
      if (joinedText) {
        messages.push({ role: 'user', content: joinedText });
      }
    } else {
      const contentParts: OpenAIContentPart[] = [];
      if (joinedText) {
        contentParts.push({ type: 'text', text: joinedText });
      }
      contentParts.push(...imageParts);
      messages.push({ role: 'user', content: contentParts });
    }
  }

  return messages;
}

export function buildOpenAIChatRequestBody(params: {
  model: string;
  contents: GeminiContent[];
  systemInstruction: string;
  temperature: number;
  includeUsage?: boolean;
}): Record<string, unknown> {
  const model = params.model.trim() || DEFAULT_LOCAL_MODEL;
  const body: Record<string, unknown> = {
    model,
    messages: buildOpenAIChatMessages(params.contents, params.systemInstruction),
    temperature: Number(Math.max(0, Math.min(2, params.temperature)).toFixed(2)),
    stream: true
  };
  if (params.includeUsage !== false) {
    body.stream_options = { include_usage: true };
  }
  return body;
}

export function shouldRetryWithoutStreamOptions(status: number, rawBody: string): boolean {
  return (
    status === 400 &&
    /stream_options|unknown field|extra_forbidden|unrecognized/i.test(rawBody)
  );
}

function readFiniteInt(val: unknown): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return undefined;
  return Math.floor(val);
}

export function parseOpenAISSEDataLine(line: string): OpenAISSELineResult {
  const trimmed = line.trim();
  if (
    !trimmed ||
    trimmed.startsWith(':') ||
    trimmed.startsWith('event:') ||
    trimmed.startsWith('id:') ||
    trimmed.startsWith('retry:')
  ) {
    return { kind: 'IGNORE' };
  }

  const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
  if (!payload) return { kind: 'IGNORE' };
  if (payload === '[DONE]') return { kind: 'DONE' };

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(payload);
  } catch {
    return { kind: 'IGNORE' };
  }
  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    return { kind: 'IGNORE' };
  }

  const parsed = parsedRaw as Record<string, unknown>;
  const errObj = parsed.error as Record<string, unknown> | undefined;
  if (errObj && typeof errObj === 'object') {
    const errMsg =
      typeof errObj.message === 'string' && errObj.message.trim()
        ? errObj.message
        : JSON.stringify(errObj);
    const errStatus =
      typeof errObj.code === 'number' && Number.isFinite(errObj.code) ? errObj.code : 500;
    return { kind: 'ERROR', status: errStatus, message: errMsg, parsed };
  }

  const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
  const firstChoice =
    choices[0] && typeof choices[0] === 'object' ? (choices[0] as Record<string, unknown>) : undefined;
  const delta =
    firstChoice?.delta && typeof firstChoice.delta === 'object'
      ? (firstChoice.delta as Record<string, unknown>)
      : undefined;
  const message =
    firstChoice?.message && typeof firstChoice.message === 'object'
      ? (firstChoice.message as Record<string, unknown>)
      : undefined;

  const contentDelta =
    typeof delta?.content === 'string'
      ? delta.content
      : typeof message?.content === 'string'
        ? message.content
        : '';

  const reasoningDelta =
    typeof delta?.reasoning_content === 'string'
      ? delta.reasoning_content
      : typeof delta?.reasoning === 'string'
        ? delta.reasoning
        : typeof message?.reasoning_content === 'string'
          ? message.reasoning_content
          : typeof message?.reasoning === 'string'
            ? message.reasoning
            : '';

  const finishReason =
    typeof firstChoice?.finish_reason === 'string' && firstChoice.finish_reason
      ? firstChoice.finish_reason
      : undefined;

  const rawToolCalls = Array.isArray(delta?.tool_calls)
    ? delta.tool_calls
    : Array.isArray(message?.tool_calls)
      ? message.tool_calls
      : [];
  const hasToolCalls = rawToolCalls.length > 0;
  let toolCallDeltas: OpenAIToolCallDelta[] | undefined;
  if (hasToolCalls) {
    const parsedDeltas: OpenAIToolCallDelta[] = [];
    for (let i = 0; i < rawToolCalls.length; i++) {
      const tc = rawToolCalls[i];
      if (!tc || typeof tc !== 'object') continue;
      const tcObj = tc as Record<string, unknown>;
      const fnObj =
        tcObj.function && typeof tcObj.function === 'object'
          ? (tcObj.function as Record<string, unknown>)
          : undefined;
      parsedDeltas.push({
        index: typeof tcObj.index === 'number' && Number.isFinite(tcObj.index) ? tcObj.index : i,
        id: typeof tcObj.id === 'string' ? tcObj.id : undefined,
        name: typeof fnObj?.name === 'string' ? fnObj.name : undefined,
        argumentsDelta: typeof fnObj?.arguments === 'string' ? fnObj.arguments : undefined
      });
    }
    if (parsedDeltas.length > 0) {
      toolCallDeltas = parsedDeltas;
    }
  }

  let usage:
    | {
        promptTokens?: number;
        thoughtsTokens?: number;
        outputTokens?: number;
        totalTokens?: number;
      }
    | undefined;
  const rawUsage =
    parsed.usage && typeof parsed.usage === 'object'
      ? (parsed.usage as Record<string, unknown>)
      : undefined;
  if (rawUsage) {
    const details =
      rawUsage.completion_tokens_details && typeof rawUsage.completion_tokens_details === 'object'
        ? (rawUsage.completion_tokens_details as Record<string, unknown>)
        : undefined;
    usage = {
      promptTokens: readFiniteInt(rawUsage.prompt_tokens),
      thoughtsTokens: readFiniteInt(details?.reasoning_tokens),
      outputTokens: readFiniteInt(rawUsage.completion_tokens),
      totalTokens: readFiniteInt(rawUsage.total_tokens)
    };
  }

  return {
    kind: 'CHUNK',
    parsed,
    model: typeof parsed.model === 'string' ? parsed.model : undefined,
    contentDelta,
    reasoningDelta,
    finishReason,
    hasToolCalls,
    ...(toolCallDeltas ? { toolCallDeltas } : {}),
    usage
  };
}

export class ThinkTagStreamParser {
  private inThink = false;
  private justClosedThink = false;
  private pending = '';

  public isInsideThink(): boolean {
    return this.inThink;
  }

  public push(chunk: string): ThinkTagParseResult {
    if (!chunk) return { thoughtDelta: '', answerDelta: '' };
    this.pending += chunk;
    let thoughtDelta = '';
    let answerDelta = '';

    while (this.pending.length > 0) {
      if (this.justClosedThink) {
        const stripped = this.pending.replace(/^[\r\n]+/, '');
        if (stripped.length === 0) {
          this.pending = '';
          break;
        }
        this.pending = stripped;
        this.justClosedThink = false;
      }

      const lt = this.pending.indexOf('<');
      if (!this.inThink) {
        if (lt === -1) {
          answerDelta += this.pending;
          this.pending = '';
          break;
        }
        if (lt > 0) {
          answerDelta += this.pending.slice(0, lt);
          this.pending = this.pending.slice(lt);
        }
        const lower = this.pending.toLowerCase();
        if (lower.startsWith('<think>')) {
          this.inThink = true;
          this.pending = this.pending.slice(7);
          continue;
        }
        if (lower.startsWith('<thought>')) {
          this.inThink = true;
          this.pending = this.pending.slice(9);
          continue;
        }
        if ('<think>'.startsWith(lower) || '<thought>'.startsWith(lower)) {
          break;
        }
        answerDelta += this.pending[0];
        this.pending = this.pending.slice(1);
      } else {
        if (lt === -1) {
          thoughtDelta += this.pending;
          this.pending = '';
          break;
        }
        if (lt > 0) {
          thoughtDelta += this.pending.slice(0, lt);
          this.pending = this.pending.slice(lt);
        }
        const lower = this.pending.toLowerCase();
        if (lower.startsWith('</think>')) {
          this.inThink = false;
          this.justClosedThink = true;
          this.pending = this.pending.slice(8);
          continue;
        }
        if (lower.startsWith('</thought>')) {
          this.inThink = false;
          this.justClosedThink = true;
          this.pending = this.pending.slice(10);
          continue;
        }
        if ('</think>'.startsWith(lower) || '</thought>'.startsWith(lower)) {
          break;
        }
        thoughtDelta += this.pending[0];
        this.pending = this.pending.slice(1);
      }
    }

    return { thoughtDelta, answerDelta };
  }

  public flush(): ThinkTagParseResult {
    if (!this.pending) {
      this.inThink = false;
      this.justClosedThink = false;
      return { thoughtDelta: '', answerDelta: '' };
    }
    const rem = this.pending;
    this.pending = '';
    if (this.inThink) {
      this.inThink = false;
      this.justClosedThink = false;
      return { thoughtDelta: rem, answerDelta: '' };
    }
    const cleanAnswer = this.justClosedThink ? rem.replace(/^[\r\n]+/, '') : rem;
    this.justClosedThink = false;
    return { thoughtDelta: '', answerDelta: cleanAnswer };
  }
}

export interface HologramDirectiveExtractResult {
  cleanDelta: string;
  directives: Array<Record<string, unknown>>;
}

const HOLOGRAM_TAG_PREFIX = '[HOLOGRAM:';
const MAX_HOLOGRAM_DIRECTIVE_BUFFER = 12288;

/**
 * Streaming extractor for small-model local AI fallback tags `[HOLOGRAM:{...}]`.
 * Handles arbitrary chunk splits, balanced JSON braces with string escapes, and
 * strips valid directives cleanly so TTS/subtitles never speak raw JSON.
 */
export class HologramDirectiveStreamExtractor {
  private pending = '';
  private capturing = false;

  public push(chunk: string): HologramDirectiveExtractResult {
    if (!chunk) return { cleanDelta: '', directives: [] };
    this.pending += chunk;

    let cleanDelta = '';
    const directives: Array<Record<string, unknown>> = [];

    while (this.pending.length > 0) {
      if (!this.capturing) {
        const bracketIdx = this.pending.indexOf('[');
        if (bracketIdx === -1) {
          cleanDelta += this.pending;
          this.pending = '';
          break;
        }
        if (bracketIdx > 0) {
          cleanDelta += this.pending.slice(0, bracketIdx);
          this.pending = this.pending.slice(bracketIdx);
        }

        const upper = this.pending.toUpperCase();
        if (upper.startsWith(HOLOGRAM_TAG_PREFIX)) {
          this.capturing = true;
          continue;
        }
        if (HOLOGRAM_TAG_PREFIX.startsWith(upper)) {
          // Potential split prefix like "[HOLO" — wait for next chunk
          break;
        }
        cleanDelta += this.pending[0];
        this.pending = this.pending.slice(1);
        continue;
      }

      // Capturing `[HOLOGRAM:{...}]`
      if (this.pending.length > MAX_HOLOGRAM_DIRECTIVE_BUFFER) {
        // Malformed oversized tag -> release safely as text
        cleanDelta += this.pending;
        this.pending = '';
        this.capturing = false;
        break;
      }

      const jsonStart = this.pending.indexOf('{', HOLOGRAM_TAG_PREFIX.length);
      if (jsonStart === -1) {
        const prefixBody = this.pending.slice(HOLOGRAM_TAG_PREFIX.length);
        if (/^\s*$/.test(prefixBody)) {
          break;
        }
        // Not a JSON object immediately after [HOLOGRAM:
        cleanDelta += this.pending[0];
        this.pending = this.pending.slice(1);
        this.capturing = false;
        continue;
      }

      let depth = 0;
      let inString = false;
      let escaped = false;
      let jsonEnd = -1;

      for (let i = jsonStart; i < this.pending.length; i++) {
        const ch = this.pending[i];
        if (inString) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === '"') {
            inString = false;
          }
          continue;
        }
        if (ch === '"') {
          inString = true;
        } else if (ch === '{') {
          depth++;
        } else if (ch === '}') {
          depth--;
          if (depth === 0) {
            jsonEnd = i;
            break;
          }
        }
      }

      if (jsonEnd === -1) {
        // Incomplete JSON object; wait for more chunks
        break;
      }

      // Look for closing `]` after optional whitespace
      let closeIdx = jsonEnd + 1;
      while (closeIdx < this.pending.length && /\s/.test(this.pending[closeIdx])) {
        closeIdx++;
      }
      if (closeIdx >= this.pending.length) {
        break;
      }

      if (this.pending[closeIdx] !== ']') {
        // Malformed closing delimiter -> emit opening bracket and resume scanning
        cleanDelta += this.pending[0];
        this.pending = this.pending.slice(1);
        this.capturing = false;
        continue;
      }

      const jsonStr = this.pending.slice(jsonStart, jsonEnd + 1);
      let consumedEnd = closeIdx + 1;
      // Eat single trailing space/newline right after directive so prose joins cleanly
      if (this.pending[consumedEnd] === ' ') {
        consumedEnd++;
      }
      this.pending = this.pending.slice(consumedEnd);
      this.capturing = false;

      try {
        const parsed = JSON.parse(jsonStr);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          directives.push(parsed as Record<string, unknown>);
        }
      } catch {
        // Invalid JSON inside tag: strip silently rather than polluting spoken output
      }
    }

    return { cleanDelta, directives };
  }

  public flush(): HologramDirectiveExtractResult {
    if (!this.pending) {
      this.capturing = false;
      return { cleanDelta: '', directives: [] };
    }
    const rem = this.pending;
    this.pending = '';
    this.capturing = false;
    return { cleanDelta: rem, directives: [] };
  }
}

function isLocalhostUrl(endpointUrl: string): boolean {
  try {
    const parsed = new URL(endpointUrl);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0'
    );
  } catch {
    return /localhost|127\.0\.0\.1/i.test(endpointUrl);
  }
}

export function classifyLocalAIError(params: {
  status: number;
  rawMessage: string;
  endpointUrl: string;
  model: string;
  isNetworkError?: boolean;
}): LocalAIErrorClassification {
  const safeEndpoint = sanitizeDiagnosticString(maskUrlKey(params.endpointUrl));
  const safeRaw = sanitizeDiagnosticString(maskUrlKey(params.rawMessage)).slice(0, 320);
  const safeModel = params.model.trim() || DEFAULT_LOCAL_MODEL;
  const localHost = isLocalhostUrl(params.endpointUrl);

  if (params.isNetworkError || params.status === 0) {
    return {
      code: 'LOCAL_UNREACHABLE_OR_CORS',
      status: 0,
      message: [
        `Cannot reach local AI endpoint (${safeEndpoint}).`,
        localHost
          ? 'Verify Ollama is running (`ollama serve`) and allow browser CORS with `OLLAMA_ORIGINS="*"` (or `OLLAMA_ORIGINS="http://127.0.0.1:5173"`).'
          : 'Verify the endpoint URL is online and sends CORS `Access-Control-Allow-Origin` headers.',
        'You can also switch to Zero-Key Sandbox anytime in [VAULT].',
        safeRaw ? `Detail: ${safeRaw}` : ''
      ]
        .filter(Boolean)
        .join(' '),
      isAuthError: false,
      isCorsLikely: true
    };
  }

  if (params.status === 403 && localHost) {
    return {
      code: 'LOCAL_CORS_ORIGIN_BLOCKED',
      status: 403,
      message: `Local endpoint rejected browser Origin (HTTP 403). Restart Ollama with \`OLLAMA_ORIGINS="*"\` (or \`OLLAMA_ORIGINS="http://127.0.0.1:5173"\`) or switch to Zero-Key Sandbox in [VAULT].`,
      isAuthError: false,
      isCorsLikely: true
    };
  }

  if (params.status === 404 || /model .* not found|pull model/i.test(safeRaw)) {
    return {
      code: 'LOCAL_MODEL_NOT_FOUND',
      status: params.status || 404,
      message: `Local model "${safeModel}" was not found at ${safeEndpoint}. Run \`ollama pull ${safeModel}\` or choose an installed model tag in [VAULT].`,
      isAuthError: false,
      isCorsLikely: false
    };
  }

  if (params.status === 401 || params.status === 403) {
    return {
      code: 'LOCAL_AUTH_REQUIRED',
      status: params.status,
      message: `Endpoint ${safeEndpoint} rejected credentials (HTTP ${params.status}). Provide a valid Bearer token in [VAULT] or clear it for unauthenticated Ollama.`,
      isAuthError: true,
      isCorsLikely: false
    };
  }

  if (params.status === 408) {
    return {
      code: 'LOCAL_TIMEOUT',
      status: 408,
      message: `Local AI request timed out while waiting for "${safeModel}". Smaller quantized tags (e.g. 7B–8B) respond faster on CPU/VRAM.`,
      isAuthError: false,
      isCorsLikely: false
    };
  }

  if (params.status === 400) {
    return {
      code: 'LOCAL_BAD_REQUEST',
      status: 400,
      message: `Endpoint rejected request payload (HTTP 400): ${safeRaw || 'check model name and endpoint /v1 path.'}`,
      isAuthError: false,
      isCorsLikely: false
    };
  }

  return {
    code: 'LOCAL_SERVER_ERROR',
    status: params.status,
    message: `Local AI error (HTTP ${params.status}): ${safeRaw || 'unexpected server response.'}`,
    isAuthError: false,
    isCorsLikely: false
  };
}

export function buildInteractiveSandboxReply(
  prompt: string,
  theme: ThemeId,
  spatialContext?: SpatialVoiceContextResult | null
): InteractiveSandboxReply {
  const cleanPrompt = prompt.trim();
  const isClassroom = theme === 'CLASSROOM';
  const looksIndonesian =
    isClassroom ||
    /\b(apa|bagaimana|kenapa|mengapa|jelaskan|buatkan|buat|tolong|contoh|tabel|kode|siswa|kelas|halo|hai|siapa|bisa|dengan|untuk|yang|ini|itu|buka|tutup|catatan)\b/i.test(
      cleanPrompt
    );
  const asksCode =
    /\b(code|kode|script|skrip|function|fungsi|typescript|javascript|python|html|css|sql|program|algoritma|algorithm)\b/i.test(
      cleanPrompt
    );
  const asksTable =
    /\b(table|tabel|banding|compare|comparison|jadwal|schedule|matrix|matriks|ringkasan|summary)\b/i.test(
      cleanPrompt
    );
  const asksHologramReset =
    /\b(reset\s+(?:hologram|orb|morph|core)|restore\s+core|kembalikan\s+(?:inti|core|hologram)|tutup\s+hologram)\b/i.test(
      cleanPrompt
    );
  const asksHologramCue =
    /\b(hologram|morph|proyeksi|3d|bentuk|shape|transform|ubah\s+(?:bola|hologram(?:\s+ini)?)|tampilkan\s+model)\b/i.test(
      cleanPrompt
    );
  const podAction = resolveDeicticPodCommand(cleanPrompt);
  const asksDeicticExplain =
    /\b(jelaskan|terangkan|ceritakan|apa\s+ini|yang\s+ini|explain\s+this|what\s+is\s+this|describe\s+this)\b/i.test(
      cleanPrompt
    ) && /\b(ini|this|that|itu)\b/i.test(cleanPrompt);

  if (podAction) {
    const labels = resolveNodeLabels(theme);
    const targetTitle =
      podAction === 'CLOSE' ? 'Sovereign Core' : labels[podAction]?.cardTitle ?? podAction;
    return {
      mood: 'RESOLUTE',
      focusTopic: podAction === 'CLOSE' ? 'CORE_VIEW' : `POD_${podAction}`.slice(0, 22),
      thoughtText: looksIndonesian
        ? [
            '**Konteks Spasial Suara**',
            `Menjalankan perintah navigasi langsung menuju "${targetTitle}".`,
            '**Isolasi Mode Latihan**',
            'Berjalan instan di Sandbox tanpa menulis ke IndexedDB.'
          ].join('\n\n')
        : [
            '**SPATIAL_VOICE_NAV**',
            `Executing hands-free spatial panel routing toward "${targetTitle}".`,
            '**ZERO_KEY_SANDBOX**',
            'Executed transiently without mutating IndexedDB.'
          ].join('\n\n'),
      answerText:
        podAction === 'CLOSE'
          ? looksIndonesian
            ? 'Panel ditutup dan tampilan kembali ke inti utama Sovereign Core.'
            : 'Closing the inspector pod and restoring unobstructed Sovereign Core view.'
          : looksIndonesian
            ? `Membuka panel ${targetTitle} sesuai perintah Anda.`
            : `Opening ${targetTitle} now.`,
      podAction
    };
  }

  const matchedHologramPreset:
    | { preset: 'dna' | 'mobius' | 'latveria_crest' | 'atom' | 'torus_knot'; titleEn: string; titleId: string }
    | null = /\b(dna|helix|heliks)\b/i.test(cleanPrompt)
    ? { preset: 'dna', titleEn: 'DNA Double Helix', titleId: 'Heliks Ganda DNA' }
    : /\b(mobius|m[öo]bius)\b/i.test(cleanPrompt)
      ? { preset: 'mobius', titleEn: 'Möbius Manifold', titleId: 'Pita Möbius' }
      : /\b(latveria|crest|shield|perisai|lambang|doom)\b/i.test(cleanPrompt) &&
          (asksHologramCue || /\b(latveria|crest|shield|perisai)\b/i.test(cleanPrompt))
        ? { preset: 'latveria_crest', titleEn: 'Latveria Sovereign Crest', titleId: 'Lambang Perisai Latveria' }
        : /\b(atom|molekul|nucleus|orbital)\b/i.test(cleanPrompt) &&
            (asksHologramCue || /\b(atom|molekul)\b/i.test(cleanPrompt))
          ? { preset: 'atom', titleEn: 'Quantum Atom Model', titleId: 'Model Atom Kuantum' }
          : /\b(torus|knot|trefoil)\b/i.test(cleanPrompt)
            ? { preset: 'torus_knot', titleEn: 'Trefoil Torus Knot', titleId: 'Simpul Torus Trefoil' }
            : asksHologramCue
              ? { preset: 'dna', titleEn: 'DNA Double Helix', titleId: 'Heliks Ganda DNA' }
              : null;

  if (asksHologramReset) {
    return {
      mood: 'CALM',
      focusTopic: 'CORE_RESTORE',
      thoughtText: looksIndonesian
        ? [
            '**Pemulihan Inti Utama**',
            'Melarutkan proyeksi partikel hologram kembali ke arsitektur Sovereign Core.',
            '**Isolasi Mode Latihan**',
            'Berjalan di sandbox tanpa kunci API.'
          ].join('\n\n')
        : [
            '**HOLOGRAM_DISSOLVE**',
            'Reversing GPU curl-noise morph back to the Sovereign Core Machined Iris & Astrolabe.',
            '**ZERO_KEY_SANDBOX**',
            'Transient sandbox action complete without mutating IndexedDB.'
          ].join('\n\n'),
      answerText: looksIndonesian
        ? 'Proyeksi hologram telah dikembalikan mulus ke Sovereign Core utama. Anda dapat memicu bentuk 3D lain kapan saja lewat perintah /morph.'
        : 'Hologram dissolved cleanly back into the Sovereign Core. Trigger any 3D projection anytime with /morph.',
      hologramRequest: { mode: 'reset' }
    };
  }

  if (matchedHologramPreset) {
    return {
      mood: 'CREATIVE',
      focusTopic: `HOLO_${matchedHologramPreset.preset.toUpperCase()}`.slice(0, 22),
      thoughtText: looksIndonesian
        ? [
            '**Proyeksi Hologram GPU**',
            `Memetakan titik partikel 3D untuk "${matchedHologramPreset.titleId}" melalui shader Curl Noise.`,
            '**Isolasi Mode Latihan**',
            'Dijalankan instan di Sandbox tanpa kunci API.'
          ].join('\n\n')
        : [
            '**HOLOGRAM_PROJECTION**',
            `Evaluating target point cloud for "${matchedHologramPreset.titleEn}" and firing GPU Curl Noise morph.`,
            '**ZERO_KEY_SANDBOX**',
            'Executed locally inside the permanent GPU particle pool with zero IndexedDB writes.'
          ].join('\n\n'),
      answerText: looksIndonesian
        ? `Proyeksi hologram 3D ${matchedHologramPreset.titleId} aktif di tengah panggung. Putar dengan menggeser inti, coba preset lain dengan /morph, atau ketik /morph reset untuk kembali ke Sovereign Core.`
        : `Projecting the 3D ${matchedHologramPreset.titleEn} hologram at center stage. Drag to spin it, explore other presets with /morph, or run /morph reset to restore the Sovereign Core.`,
      hologramRequest: {
        mode: 'preset',
        preset: matchedHologramPreset.preset
      }
    };
  }

  if (asksDeicticExplain && spatialContext?.relevant) {
    if (spatialContext.hologramActive && spatialContext.hologramLabel) {
      return {
        mood: 'ANALYTICAL',
        focusTopic: 'HOLO_CONTEXT',
        thoughtText: looksIndonesian
          ? [
              '**Konteks Hologram Aktif**',
              `Merujuk pada proyeksi 3D "${spatialContext.hologramLabel}" (mode=${spatialContext.hologramMode}).`,
              '**Isolasi Mode Latihan**',
              'Dijawab kontekstual di Sandbox tanpa menulis ke IndexedDB.'
            ].join('\n\n')
          : [
              '**SPATIAL_CONTEXT_RESOLUTION**',
              `Resolved deictic reference to active 3D hologram "${spatialContext.hologramLabel}" (${spatialContext.hologramMode}).`,
              '**ZERO_KEY_SANDBOX**',
              'Answered contextually without modifying IndexedDB.'
            ].join('\n\n'),
        answerText: looksIndonesian
          ? `Anda sedang melihat proyeksi hologram 3D ${spatialContext.hologramLabel}. Anda bisa memutarnya dengan gerakan cubit satu tangan atau menggeser layar, dan melebarkan kedua tangan untuk tampilan mekar.`
          : `You are currently viewing the ${spatialContext.hologramLabel} 3D hologram. Rotate it smoothly with a single-hand pinch or drag, or use a two-hand spread to zoom and inspect its layers.`
      };
    }

    const activeNode = spatialContext.openPodNodeId ?? spatialContext.focusedNodeId;
    if (activeNode) {
      const labels = resolveNodeLabels(theme);
      const activeTitle = labels[activeNode]?.cardTitle ?? activeNode;
      return {
        mood: 'ANALYTICAL',
        focusTopic: `CTX_${activeNode}`.slice(0, 22),
        thoughtText: looksIndonesian
          ? [
              '**Konteks Panel Aktif**',
              `Merujuk pada simpul orbital "${activeTitle}".`,
              '**Isolasi Mode Latihan**',
              'Dijawab kontekstual di Sandbox tanpa menulis ke IndexedDB.'
            ].join('\n\n')
          : [
              '**SPATIAL_CONTEXT_RESOLUTION**',
              `Resolved deictic reference to active orbital node "${activeTitle}".`,
              '**ZERO_KEY_SANDBOX**',
              'Answered contextually without modifying IndexedDB.'
            ].join('\n\n'),
        answerText: looksIndonesian
          ? `Panel yang sedang aktif adalah ${activeTitle}. Anda bisa berpindah antar panel dengan sapuan tangan atau langsung menyuruh saya membuka panel lain lewat suara.`
          : `You are currently inspecting ${activeTitle}. Swipe horizontally with one hand to cycle nodes, or ask by voice to open another panel or morph a 3D hologram.`
      };
    }
  }
  const shortTopic = cleanPrompt
    .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .join(' ')
    .toUpperCase() || 'SANDBOX_QUERY';

  if (asksCode) {
    const codeContent = [
      'export function solveSandboxTask(input: string): { summary: string; tokens: number } {',
      "  const normalized = input.trim().replace(/\\s+/g, ' ');",
      "  const tokens = normalized ? normalized.split(' ').length : 0;",
      '  return {',
      '    summary: normalized || "READY",',
      '    tokens',
      '  };',
      '}'
    ].join('\n');

    return {
      mood: 'CREATIVE',
      focusTopic: 'CODE_SANDBOX',
      thoughtText: looksIndonesian
        ? [
            '**Analisis Permintaan**',
            `Menyusun contoh kode terstruktur untuk: "${cleanPrompt.slice(0, 120)}".`,
            '**Isolasi Mode Latihan**',
            'Berjalan di sandbox tanpa kunci API; hasil karya ditempatkan secara aman tanpa mengubah riwayat Vault permanen.'
          ].join('\n\n')
        : [
            '**INTENT_DECOMPOSITION**',
            `Preparing a structured TypeScript example in zero-key sandbox for: "${cleanPrompt.slice(0, 120)}".`,
            '**SANDBOX_ISOLATION**',
            'Staging output in transient ARTIFACT_BAY without persisting to live IndexedDB.'
          ].join('\n\n'),
      answerText: looksIndonesian
        ? 'Contoh kode terstruktur sudah saya siapkan di panel Hasil Karya agar mudah dibaca dan disalin. Saat ini sistem berjalan di Mode Latihan tanpa kunci API, dan Anda bisa menghubungkan Gemini atau Ollama lokal kapan saja lewat tombol Vault.'
        : 'I staged a clean TypeScript example in the Artifact Bay so it stays easy to inspect and copy. You are running in zero-key Sandbox Mode right now, and you can connect Gemini or local Ollama anytime via Vault.',
      artifact: {
        id: `art_sbx_${Date.now()}`,
        title: 'sandbox-example.ts',
        kind: 'CODE',
        language: 'typescript',
        content: codeContent,
        lines: codeContent.split('\n').length,
        bytes: new TextEncoder().encode(codeContent).length
      }
    };
  }

  if (asksTable) {
    const tableContent = looksIndonesian
      ? [
          '| Mode AI | Kebutuhan Kunci | Kelebihan Utama | Lokasi Data |',
          '| --- | --- | --- | --- |',
          '| Mode Latihan (Sandbox) | Tanpa kunci API | Langsung aktif 1 klik untuk belajar & demo | Memori sementara (terisolasi) |',
          '| Ollama / Lokal | Opsional | Privat offline di perangkat Anda | Tersimpan di sesi Vault lokal |',
          '| Gemini Cloud | Kunci AI Studio | Penalaran mendalam & tool otonom penuh | Tersimpan di sesi Vault lokal |'
        ].join('\n')
      : [
          '| Provider Mode | Key Required | Primary Strength | Persistence |',
          '| --- | --- | --- | --- |',
          '| Zero-Key Sandbox | None | Instant 1-click exploration & classroom safe | Transient isolated memory |',
          '| Local AI (Ollama) | Optional | Private offline inference at localhost:11434/v1 | Local Vault IndexedDB |',
          '| Gemini Cloud | AI Studio Key | Native thoughtSignature & autonomous tool loops | Local Vault IndexedDB |'
        ].join('\n');

    return {
      mood: 'ANALYTICAL',
      focusTopic: 'TABLE_BRIEF',
      thoughtText: looksIndonesian
        ? [
            '**Penyusunan Ringkasan**',
            `Menyusun tabel perbandingan yang ringkas dan jelas untuk "${cleanPrompt.slice(0, 120)}".`,
            '**Status Sandbox**',
            'Data latihan terisolasi aman dari database Vault permanen.'
          ].join('\n\n')
        : [
            '**INTENT_DECOMPOSITION**',
            `Structuring a high-clarity comparison table for "${cleanPrompt.slice(0, 120)}".`,
            '**SANDBOX_ISOLATION**',
            'Transient sandbox stage active; live IndexedDB Vault remains untouched.'
          ].join('\n\n'),
      answerText: looksIndonesian
        ? 'Tabel ringkasan sudah saya susun di panel Hasil Karya agar nyaman dipresentasikan di layar. Ini berjalan dalam Mode Latihan tanpa kunci API; buka Vault jika ingin menyambungkan Gemini atau Ollama lokal.'
        : 'I staged a structured comparison table in the Artifact Bay for clean reading. This response ran in zero-key Sandbox Mode; open Vault whenever you want to switch to local Ollama or Gemini Cloud.',
      artifact: {
        id: `art_sbx_${Date.now()}`,
        title: looksIndonesian ? 'ringkasan-mode-ai.md' : 'provider-comparison.md',
        kind: 'TABLE',
        language: 'markdown',
        content: tableContent,
        lines: tableContent.split('\n').length,
        bytes: new TextEncoder().encode(tableContent).length
      }
    };
  }

  return {
    mood: isClassroom ? 'EMPATHETIC' : 'CALM',
    focusTopic: shortTopic.slice(0, 24),
    thoughtText: looksIndonesian
      ? [
          '**Memahami Pertanyaan**',
          `Memproses masukan di Mode Latihan: "${cleanPrompt.slice(0, 140)}".`,
          '**Mode Sandbox Terisolasi**',
          'Menjawab langsung tanpa kunci API dan menjaga catatan IndexedDB tetap bersih.'
        ].join('\n\n')
      : [
          '**INTENT_DECOMPOSITION**',
          `Processing sandbox prompt: "${cleanPrompt.slice(0, 140)}".`,
          '**ZERO_KEY_SANDBOX**',
          'Synthesizing response directly in transient sandbox state without touching IndexedDB Vault.'
        ].join('\n\n'),
    answerText: looksIndonesian
      ? `Pertanyaan Anda ("${cleanPrompt.slice(0, 90)}") diterima di Mode Latihan AEGIS tanpa memerlukan kunci API. Untuk jawaban AI generatif penuh, Anda bisa mengaktifkan Ollama lokal atau memasukkan kunci Gemini di menu Vault, atau ketik /demo untuk melihat simulasi lengkap.`
      : `Sandbox received your directive ("${cleanPrompt.slice(0, 90)}") with zero API key required. For live generative inference, switch to Local AI (Ollama) or Gemini inside Vault, or run /demo for the full orbital showcase.`
  };
}
