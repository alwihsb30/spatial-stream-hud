import { CoreMood, ThinkingLevel, WiretapPacket } from '../types/protocol';

export const MAX_RAIL_COLS = 76;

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
        if (key === 'data' && typeof value === 'string' && value.length > 100) {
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
      if (key === 'data' && typeof value === 'string' && value.length > 100) {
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

export function extractAmbientRailPacketBodyLines(
  pkt: Pick<WiretapPacket, 'dir' | 'summary' | 'rawJson'>,
  queueDepth: number
): Array<{ text: string; tone: 'key' | 'body' }> {
  let raw = pkt.rawJson;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (pkt.dir === 'TX' && raw.length > 5000 && Array.isArray(parsed.tools)) {
      parsed.tools = ['[5_AEGIS_TOOLS_DECLARED]'];
    }
    raw = JSON.stringify(parsed, null, 2);
  } catch {
    // Keep non-JSON protocol text as received.
  }
  if (raw.length > 6000) raw = `${raw.slice(0, 6000)}\n// FRAME VIEW TRUNCATED`;

  const isMilestone =
    pkt.summary.includes('usageMetadata') || pkt.summary.includes('MEMORY_VAULT');
  const maxBodyLines =
    queueDepth >= 22 && !isMilestone
      ? 1
      : queueDepth >= 10 && !isMilestone
        ? 2
        : 3;

  const lines: Array<{ text: string; tone: 'key' | 'body' }> = [];
  for (const rawLine of raw.split('\n')) {
    const trimmed = rawLine.trim();
    if (!trimmed || /^[{}[\]],?$/.test(trimmed)) continue;
    const isKey = /^\s*"(?:\\.|[^"\\])*"\s*:/.test(rawLine);
    lines.push({ text: rawLine.trimEnd(), tone: isKey ? 'key' : 'body' });
    if (lines.length >= maxBodyLines) break;
  }
  return lines;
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
