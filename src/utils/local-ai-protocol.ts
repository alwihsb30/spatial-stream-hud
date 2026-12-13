import type { CoreMood, GeminiContent, OrbitalArtifact, ThemeId } from '../types/protocol';
import { maskUrlKey } from './protocol-helpers';
import { sanitizeDiagnosticString } from './runtime-snapshot';

export const DEFAULT_LOCAL_BASE_URL = 'http://localhost:11434/v1';
export const DEFAULT_LOCAL_MODEL = 'llama3.2';

export const LOCAL_SMALL_MODEL_DIRECTIVE = [
  'AEGIS LOCAL AI PROTOCOL:',
  '- Match the user language naturally (Indonesian or English) and answer clearly.',
  '- Default to 1-3 crisp natural sentences for conversational queries, or clean Markdown/code blocks when code, tables, or detailed breakdowns are requested.',
  '- Optional compact header at very start: [MOOD:<CALM|ANALYTICAL|EMPATHETIC|TACTICAL_ALERT|CREATIVE|RESOLUTE>|FOCUS:<1-3_WORD_TOPIC>] followed by a single space (never explain the tag).'
].join('\n');

export type OpenAIContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface OpenAIChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | OpenAIContentPart[];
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

  const hasToolCalls =
    (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) ||
    (Array.isArray(message?.tool_calls) && message.tool_calls.length > 0);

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
  theme: ThemeId
): InteractiveSandboxReply {
  const cleanPrompt = prompt.trim();
  const isClassroom = theme === 'CLASSROOM';
  const looksIndonesian =
    isClassroom ||
    /\b(apa|bagaimana|kenapa|mengapa|jelaskan|buatkan|buat|tolong|contoh|tabel|kode|siswa|kelas|halo|hai|siapa|bisa|dengan|untuk)\b/i.test(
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
