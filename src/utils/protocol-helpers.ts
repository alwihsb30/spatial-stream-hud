import type { CoreMood, ThinkingLevel, WiretapPacket } from '../types/protocol';
import { isSensitiveFieldKey, sanitizeDiagnosticString } from './runtime-snapshot';

export const MAX_RAIL_COLS = 76;
export const MAX_AMBIENT_RAIL_DOM_LINES = 4;
export const MAX_AMBIENT_RAIL_QUEUE_LINES = 220;

export type AmbientRailTone = 'header-tx' | 'header-rx' | 'header-sys' | 'key' | 'body';

export interface AmbientRailQueuedLine {
  text: string;
  tone: AmbientRailTone;
  isPacketStart?: boolean;
}

export interface UplinkHandshakeRailParams {
  model: string;
  protoLabel: string;
  temperature: number;
  toolCount: number;
  contextTurns: number;
  promptBytes: number;
  mediaCount: number;
}

const VALID_MOODS: ReadonlySet<CoreMood> = new Set([
  'CALM',
  'ANALYTICAL',
  'EMPATHETIC',
  'TACTICAL_ALERT',
  'CREATIVE',
  'RESOLUTE'
]);

export function sanitizePayloadForWiretap(body: unknown): string {
  try {
    const clone = JSON.parse(
      JSON.stringify(body, (key, value) => {
        if (
          (key === 'data' || (key === 'url' && typeof value === 'string' && /^data:image\//i.test(value))) &&
          typeof value === 'string' &&
          value.length > 100
        ) {
          return `[IMAGE_BLOB: ${Math.max(1, Math.round((value.length * 0.75) / 1024))}KB]`;
        }
        return value;
      })
    );
    return JSON.stringify(clone, null, 2);
  } catch {
    return String(body);
  }
}

export function buildCompactRawLine(rawObjOrStr: unknown): string {
  try {
    if (typeof rawObjOrStr === 'string') {
      return rawObjOrStr.replace(/\s+/g, ' ').slice(0, 180);
    }
    const compact = JSON.stringify(rawObjOrStr, (key, value) => {
      if (
        (key === 'data' || (key === 'url' && typeof value === 'string' && /^data:image\//i.test(value))) &&
        typeof value === 'string' &&
        value.length > 100
      ) {
        return `[IMAGE_BLOB:${Math.max(1, Math.round((value.length * 0.75) / 1024))}KB]`;
      }
      return value;
    });
    return compact.slice(0, 190);
  } catch {
    return String(rawObjOrStr).slice(0, 180);
  }
}

export function maskUrlKey(url: string): string {
  return url.replace(/([?&]key=)[^&]+/gi, '$1***REDACTED***');
}

export function budgetToLevel(budget: number): ThinkingLevel {
  if (budget <= 128) return 'MINIMAL';
  if (budget <= 768) return 'LOW';
  if (budget < 2048) return 'MEDIUM';
  return 'HIGH';
}

export function normalizeMood(rawMood: string): CoreMood {
  const upper = rawMood.trim().toUpperCase();
  if (VALID_MOODS.has(upper as CoreMood)) {
    return upper as CoreMood;
  }
  if (upper.includes('ALERT') || upper.includes('WARN') || upper.includes('URGENT')) {
    return 'TACTICAL_ALERT';
  }
  if (upper.includes('EMP')) return 'EMPATHETIC';
  if (upper.includes('CREA')) return 'CREATIVE';
  if (upper.includes('ANALY') || upper.includes('TECH')) return 'ANALYTICAL';
  if (upper.includes('CALM')) return 'CALM';
  return 'RESOLUTE';
}

export function normalizeRailSegments(raw: string, maxCols = MAX_RAIL_COLS): string[] {
  const clean = raw.replace(/[\r\t]+/g, ' ').replace(/\s+$/, '');
  if (!clean.trim()) return [];
  if (clean.length <= maxCols) return [clean];

  const out: string[] = [];
  let rest = clean;
  while (rest.length > maxCols && out.length < 2) {
    let cut = rest.lastIndexOf(' ', maxCols);
    if (cut < Math.floor(maxCols * 0.45)) {
      cut = maxCols;
    }
    out.push(rest.slice(0, cut).trimEnd());
    rest = `  ${rest.slice(cut).trimStart()}`;
  }
  if (rest.trim()) {
    out.push(rest.length > maxCols ? `${rest.slice(0, maxCols - 1)}…` : rest);
  }
  return out;
}

interface WireSanitizeOptions {
  dir?: 'TX' | 'RX' | 'SYS';
  maxStringChars?: number;
}

function compactToolsDeclarationForRail(toolsArr: unknown[]): unknown[] {
  try {
    if (JSON.stringify(toolsArr).length <= 320) {
      return toolsArr;
    }
  } catch {
    // Fall through to compact summary shape.
  }

  return toolsArr.map((entry) => {
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const decls = (entry as Record<string, unknown>).functionDeclarations;
      if (Array.isArray(decls)) {
        return {
          functionDeclarations: decls.map((decl) =>
            decl && typeof decl === 'object' && typeof (decl as Record<string, unknown>).name === 'string'
              ? String((decl as Record<string, unknown>).name)
              : '[TOOL]'
          )
        };
      }
    }
    return '[TOOLS_DECLARED]';
  });
}

export function sanitizeWireValueForRail(
  value: unknown,
  opts: WireSanitizeOptions = {},
  key = '',
  depth = 0
): unknown {
  if (depth > 8) return '[MAX_DEPTH]';
  if (key && isSensitiveFieldKey(key)) return '[REDACTED]';

  if (typeof value === 'string') {
    if (
      (key === 'data' || (key === 'url' && /^data:image\//i.test(value))) &&
      value.length > 100
    ) {
      return `[IMAGE_BLOB:${Math.max(1, Math.round((value.length * 0.75) / 1024))}KB]`;
    }
    if (key === 'thoughtSignature' && value.length > 40) {
      return `${value.slice(0, 10)}…${value.slice(-6)} [SIG:${value.length}B]`;
    }
    const cleaned = sanitizeDiagnosticString(maskUrlKey(value));
    if (cleaned.length > 96 && !/\s/.test(cleaned)) {
      return `${cleaned.slice(0, 14)}…${cleaned.slice(-6)} [BLOB:${cleaned.length}B]`;
    }
    const maxStr = opts.maxStringChars ?? 120;
    if (cleaned.length > maxStr) {
      const keep = Math.max(24, maxStr - 14);
      return `${cleaned.slice(0, keep)}…[+${cleaned.length - keep}ch]`;
    }
    return cleaned;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }

  if (value === null || typeof value === 'boolean') {
    return value;
  }

  if (Array.isArray(value)) {
    if (opts.dir === 'TX' && depth === 1 && key === 'tools') {
      return compactToolsDeclarationForRail(value).map((item) =>
        sanitizeWireValueForRail(item, opts, '', depth + 1)
      );
    }
    if (opts.dir === 'TX' && depth === 1 && key === 'contents' && value.length > 3) {
      return [
        { archivedTurns: value.length - 2 },
        ...value.slice(-2).map((item) => sanitizeWireValueForRail(item, opts, '', depth + 1))
      ];
    }
    if (opts.dir === 'TX' && depth === 1 && key === 'messages' && value.length > 3) {
      return [
        { archivedTurns: value.length - 2 },
        ...value.slice(-2).map((item) => sanitizeWireValueForRail(item, opts, '', depth + 1))
      ];
    }
    const limit = 10;
    const out = value
      .slice(0, limit)
      .map((item) => sanitizeWireValueForRail(item, opts, '', depth + 1));
    if (value.length > limit) {
      out.push(`[+${value.length - limit}_MORE]`);
    }
    return out;
  }

  if (typeof value === 'object') {
    const nextOpts =
      opts.dir === 'TX' && depth === 1 && key === 'systemInstruction'
        ? { ...opts, maxStringChars: Math.min(opts.maxStringChars ?? 84, 84) }
        : opts;
    const out: Record<string, unknown> = {};
    for (const [entryKey, entryVal] of Object.entries(value as Record<string, unknown>)) {
      if (entryVal === undefined) continue;
      out[entryKey] = sanitizeWireValueForRail(entryVal, nextOpts, entryKey, depth + 1);
    }
    return out;
  }

  return String(value);
}

function inlineWireJson(val: unknown): string {
  if (val === null || typeof val !== 'object') {
    const serialized = JSON.stringify(val);
    return serialized === undefined ? 'null' : serialized;
  }
  if (Array.isArray(val)) {
    return `[${val.map((item) => inlineWireJson(item)).join(', ')}]`;
  }
  const entries = Object.entries(val as Record<string, unknown>).filter(([, v]) => v !== undefined);
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}: ${inlineWireJson(v)}`).join(', ')}}`;
}

function formatWireJsonNode(val: unknown, indentCols: number, maxCols: number): string[] {
  if (val === null || typeof val !== 'object') {
    return [inlineWireJson(val)];
  }

  if (Array.isArray(val)) {
    if (val.length === 0) return ['[]'];
    const oneLine = inlineWireJson(val);
    if (indentCols + oneLine.length <= maxCols) return [oneLine];

    const childIndent = Math.min(8, indentCols + 2);
    const childPad = ' '.repeat(childIndent);
    const groups: string[][] = [];

    for (let i = 0; i < val.length; i++) {
      const elemLines = formatWireJsonNode(val[i], childIndent, maxCols);
      if (i < val.length - 1) {
        elemLines[elemLines.length - 1] += ',';
      }
      if (groups.length > 0 && elemLines.length === 1) {
        const prev = groups[groups.length - 1];
        if (prev.length === 1 && childIndent + prev[0].length + 1 + elemLines[0].length <= maxCols) {
          prev[0] = `${prev[0]} ${elemLines[0]}`;
          continue;
        }
      }
      groups.push(elemLines);
    }

    const out: string[] = [];
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[g];
      if (g === 0) {
        out.push(`[${grp[0]}`);
      } else {
        out.push(`${childPad}${grp[0]}`);
      }
      for (let j = 1; j < grp.length; j++) {
        out.push(grp[j]);
      }
    }
    out[out.length - 1] += ']';
    return out;
  }

  const entries = Object.entries(val as Record<string, unknown>).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return ['{}'];
  const oneLine = inlineWireJson(val);
  if (indentCols + oneLine.length <= maxCols) return [oneLine];

  const childIndent = Math.min(8, indentCols + 2);
  const childPad = ' '.repeat(childIndent);
  const innerPad = ' '.repeat(Math.min(8, childIndent + 2));
  const groups: string[][] = [];

  for (let i = 0; i < entries.length; i++) {
    const [k, entryVal] = entries[i];
    const prefix = `${JSON.stringify(k)}: `;
    const vLines = formatWireJsonNode(entryVal, childIndent, maxCols);

    let propLines: string[];
    if (childIndent + prefix.length + vLines[0].length <= maxCols) {
      propLines = [`${prefix}${vLines[0]}`, ...vLines.slice(1)];
    } else if ((vLines[0].startsWith('{') || vLines[0].startsWith('[')) && vLines[0].length > 2) {
      const openCh = vLines[0][0];
      const rest = vLines[0].slice(1);
      propLines = [`${prefix}${openCh}`, `${innerPad}${rest}`, ...vLines.slice(1)];
    } else {
      propLines = [`${prefix}${vLines[0]}`, ...vLines.slice(1)];
    }

    if (i < entries.length - 1) {
      propLines[propLines.length - 1] += ',';
    }

    if (groups.length > 0 && propLines.length === 1) {
      const prev = groups[groups.length - 1];
      if (prev.length === 1 && childIndent + prev[0].length + 1 + propLines[0].length <= maxCols) {
        prev[0] = `${prev[0]} ${propLines[0]}`;
        continue;
      }
    }
    groups.push(propLines);
  }

  const out: string[] = [];
  for (let g = 0; g < groups.length; g++) {
    const grp = groups[g];
    if (g === 0) {
      out.push(`{${grp[0]}`);
    } else {
      out.push(`${childPad}${grp[0]}`);
    }
    for (let j = 1; j < grp.length; j++) {
      out.push(grp[j]);
    }
  }
  out[out.length - 1] += '}';
  return out;
}

export function serializeWireJsonLines(value: unknown, maxCols = MAX_RAIL_COLS - 4): string[] {
  return formatWireJsonNode(value, 0, Math.max(24, maxCols));
}

function hasMilestoneStructure(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;
  if (
    'functionCall' in obj ||
    'functionResponse' in obj ||
    'toolExecution' in obj ||
    'uplink' in obj ||
    'protocolFrame' in obj ||
    'stateFrame' in obj ||
    'error' in obj ||
    'finishReason' in obj ||
    'usage' in obj
  ) {
    return true;
  }
  const cands = obj.candidates;
  if (Array.isArray(cands) && cands.length > 0 && cands[0] && typeof cands[0] === 'object') {
    const first = cands[0] as Record<string, unknown>;
    if (typeof first.finishReason === 'string' && first.finishReason) return true;
    const content = first.content as Record<string, unknown> | undefined;
    const parts = content?.parts;
    if (Array.isArray(parts)) {
      for (const part of parts) {
        if (part && typeof part === 'object' && ('functionCall' in part || 'functionResponse' in part)) {
          return true;
        }
      }
    }
  }
  const choices = obj.choices;
  if (Array.isArray(choices) && choices.length > 0 && choices[0] && typeof choices[0] === 'object') {
    const firstChoice = choices[0] as Record<string, unknown>;
    if (typeof firstChoice.finish_reason === 'string' && firstChoice.finish_reason) return true;
    const delta = firstChoice.delta as Record<string, unknown> | undefined;
    if (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) return true;
  }
  return false;
}

export function formatAmbientRailJsonLines(
  payload: unknown,
  opts: {
    dir?: 'TX' | 'RX' | 'SYS';
    kind?: WiretapPacket['kind'];
    summary?: string;
    queueDepth?: number;
    maxCols?: number;
  } = {}
): AmbientRailQueuedLine[] {
  const dir = opts.dir ?? 'RX';
  const kind = opts.kind ?? 'META';
  const summary = opts.summary ?? '';
  const queueDepth = Math.max(0, opts.queueDepth ?? 0);
  const maxCols = Math.max(32, opts.maxCols ?? MAX_RAIL_COLS);

  let parsed: unknown = payload;
  if (typeof payload === 'string') {
    const stripped = payload.replace(/^data:\s*/i, '').trim();
    try {
      parsed = JSON.parse(stripped);
    } catch {
      parsed = {
        wireFrame: {
          dir,
          kind,
          payload: stripped.replace(/\s+/g, ' ').trim()
        }
      };
    }
  }

  const isMilestone =
    dir === 'TX' ||
    kind === 'ERR' ||
    /usageMetadata|MEMORY_VAULT|FUNCTION_CALL|TOOL_/i.test(summary) ||
    hasMilestoneStructure(parsed);

  let targetPayload: unknown = parsed;
  let maxStringChars = 120;
  if (queueDepth >= 24 && !isMilestone) {
    maxStringChars = queueDepth >= 64 ? 54 : 84;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;
      if ('candidates' in obj) {
        targetPayload = {
          candidates: obj.candidates,
          ...(obj.usageMetadata ? { usageMetadata: obj.usageMetadata } : {})
        };
      } else if ('choices' in obj) {
        targetPayload = {
          choices: obj.choices,
          ...(obj.usage ? { usage: obj.usage } : {})
        };
      }
    }
  }

  const sanitized = sanitizeWireValueForRail(targetPayload, { dir, maxStringChars });
  const rawLines = serializeWireJsonLines(sanitized, maxCols - 2);
  const headerTone: AmbientRailTone =
    dir === 'TX' ? 'header-tx' : dir === 'SYS' ? 'header-sys' : 'header-rx';

  const out: AmbientRailQueuedLine[] = [];
  for (const rawLine of rawLines) {
    const segments = normalizeRailSegments(rawLine, maxCols);
    for (const seg of segments) {
      const isFirst = out.length === 0;
      const isKey = /"(?:\\.|[^"\\])*"\s*:/.test(seg);
      out.push({
        text: seg,
        tone: isFirst ? headerTone : isKey ? 'key' : 'body',
        isPacketStart: isFirst
      });
    }
  }

  const maxLines = isMilestone ? 12 : queueDepth >= 64 ? 3 : queueDepth >= 24 ? 5 : 10;
  if (out.length > maxLines) {
    const sliced = out.slice(0, maxLines);
    if (sliced.length > 0) sliced[0].isPacketStart = true;
    return sliced;
  }
  return out;
}

export function formatAmbientRailPacketLines(
  pkt: Pick<WiretapPacket, 'dir' | 'summary' | 'rawJson'> & Partial<Pick<WiretapPacket, 'kind'>>,
  queueDepth: number
): AmbientRailQueuedLine[] {
  return formatAmbientRailJsonLines(pkt.rawJson, {
    dir: pkt.dir,
    kind: pkt.kind,
    summary: pkt.summary,
    queueDepth
  });
}

export function buildUplinkHandshakeRailLines(
  params: UplinkHandshakeRailParams
): AmbientRailQueuedLine[] {
  return formatAmbientRailJsonLines(
    {
      uplink: { dir: 'TX', transport: 'HTTP/2_SSE', state: 'UPLINK_INIT' },
      model: params.model,
      generationConfig: {
        protocol: params.protoLabel,
        temperature: Number(params.temperature.toFixed(2)),
        toolsDeclared: params.toolCount
      },
      payload: {
        contextTurns: params.contextTurns,
        promptBytes: params.promptBytes,
        mediaParts: params.mediaCount
      }
    },
    { dir: 'TX', kind: 'REQ', queueDepth: 0 }
  );
}

export function pushBoundedAmbientRailLines(
  queue: AmbientRailQueuedLine[],
  incoming: readonly AmbientRailQueuedLine[],
  maxLines = MAX_AMBIENT_RAIL_QUEUE_LINES
): AmbientRailQueuedLine[] {
  const safeMax = Math.max(1, Math.floor(maxLines));
  for (const entry of incoming) {
    queue.push(entry);
  }
  if (queue.length > safeMax) {
    const minDrop = queue.length - safeMax;
    let dropCount = minDrop;
    const scanLimit = Math.min(queue.length - 1, minDrop + 8);
    for (let idx = minDrop; idx <= scanLimit; idx++) {
      if (queue[idx]?.isPacketStart) {
        dropCount = idx;
        break;
      }
    }
    queue.splice(0, dropCount);
  }
  return queue;
}

export function smoothDamp1D(
  current: number,
  target: number,
  velRef: { value: number },
  smoothTime: number,
  dt: number
): number {
  const safeTime = Math.max(0.001, smoothTime);
  const omega = 2 / safeTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = current - target;
  const temp = (velRef.value + omega * change) * dt;
  velRef.value = (velRef.value - omega * temp) * exp;
  return target + (change + temp) * exp;
}

export function softClamp(val: number, min: number, max: number, knee = 26): number {
  if (max <= min) return min;
  const safeKnee = Math.min(knee, (max - min) * 0.45);
  if (safeKnee < 1) return Math.max(min, Math.min(max, val));
  if (val < min + safeKnee) {
    const over = min + safeKnee - val;
    return min + safeKnee - safeKnee * Math.tanh(over / safeKnee);
  }
  if (val > max - safeKnee) {
    const over = val - (max - safeKnee);
    return max - safeKnee + safeKnee * Math.tanh(over / safeKnee);
  }
  return val;
}
