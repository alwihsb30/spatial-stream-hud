import { describe, expect, it } from 'vitest';
import { buildDemoChunks } from '../services/demo-script';
import { resolveUnifiedPalette } from '../types/protocol';
import {
  budgetToLevel,
  buildCompactRawLine,
  extractAmbientRailPacketBodyLines,
  maskUrlKey,
  MAX_RAIL_COLS,
  normalizeMood,
  normalizeRailSegments,
  sanitizePayloadForWiretap,
  smoothDamp1D,
  softClamp
} from '../utils/protocol-helpers';
import {
  escapeHtml,
  isSafeUrl,
  renderArtifactSafe,
  splitMarkdownBlocks
} from '../utils/safe-markdown';

describe('wiretap and protocol rail payload sanitization', () => {
  it('redacts large base64 data payloads while preserving short metadata fields', () => {
    const bigBase64 = 'A'.repeat(4096);
    const payload = {
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/webp', data: bigBase64 } },
            { text: 'inspect sector' }
          ]
        }
      ],
      data: 'short_val'
    };

    const sanitized = sanitizePayloadForWiretap(payload);
    expect(sanitized).toContain('[IMAGE_BLOB: 3KB]');
    expect(sanitized).toContain('"data": "short_val"');
    expect(sanitized).not.toContain(bigBase64);

    const compact = buildCompactRawLine(payload);
    expect(compact).toContain('[IMAGE_BLOB:3KB]');
    expect(compact.length).toBeLessThanOrEqual(190);
  });

  it('masks api key query parameters in request urls case-insensitively', () => {
    const urlA =
      'https://generativelanguage.googleapis.com/v1beta/models/gemini:streamGenerateContent?alt=sse&key=AIzaSySuperSecret123456';
    const urlB = 'https://example.invalid/stream?KEY=secretToken99&foo=bar';

    expect(maskUrlKey(urlA)).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini:streamGenerateContent?alt=sse&key=***REDACTED***'
    );
    expect(maskUrlKey(urlB)).toBe('https://example.invalid/stream?KEY=***REDACTED***&foo=bar');
  });

  it('wraps protocol rail segments within 76 columns with max 3 lines and ellipsis overflow', () => {
    expect(normalizeRailSegments('   \t\r  ')).toEqual([]);
    expect(normalizeRailSegments('short\tline\r  ')).toEqual(['short line']);

    const longLine =
      'RAW#07 [RX/META] candidates[0].content.parts[0] telemetry frame payload ' +
      'with sustained phase skew across lanes two and three and extra trailing tokens ' +
      'that exceed three full ambient protocol rail rows by a wide margin indeed ' +
      'plus additional diagnostic bytes to force deterministic ellipsis truncation';
    const segments = normalizeRailSegments(longLine);

    expect(segments.length).toBe(3);
    for (const seg of segments) {
      expect(seg.length).toBeLessThanOrEqual(MAX_RAIL_COLS);
    }
    expect(segments[1].startsWith('  ')).toBe(true);
    expect(segments[2].startsWith('  ')).toBe(true);
    expect(segments[2].endsWith('…')).toBe(true);
  });

  it('collapses oversized TX tools declarations and enforces adaptive body line caps', () => {
    const hugeTxPayload = JSON.stringify({
      tools: [{ functionDeclarations: [{ name: 'tool_a', description: 'x'.repeat(5500) }] }],
      generationConfig: { temperature: 0.7 }
    });

    const normalLines = extractAmbientRailPacketBodyLines(
      { dir: 'TX', summary: 'POST STEP_1', rawJson: hugeTxPayload },
      2
    );
    expect(normalLines.length).toBe(3);
    expect(normalLines[0]).toEqual({ text: '  "tools": [', tone: 'key' });
    expect(normalLines[1]).toEqual({ text: '    "[5_AEGIS_TOOLS_DECLARED]"', tone: 'body' });

    const throttledMed = extractAmbientRailPacketBodyLines(
      { dir: 'RX', summary: 'delta chunk', rawJson: JSON.stringify({ a: 1, b: 2, c: 3, d: 4 }) },
      12
    );
    expect(throttledMed.length).toBe(2);

    const throttledHigh = extractAmbientRailPacketBodyLines(
      { dir: 'RX', summary: 'delta chunk', rawJson: JSON.stringify({ a: 1, b: 2, c: 3, d: 4 }) },
      25
    );
    expect(throttledHigh.length).toBe(1);

    const milestoneBypass = extractAmbientRailPacketBodyLines(
      {
        dir: 'RX',
        summary: 'usageMetadata 1216T LOCKED',
        rawJson: JSON.stringify({ a: 1, b: 2, c: 3, d: 4 })
      },
      30
    );
    expect(milestoneBypass.length).toBe(3);
  });

  it('truncates frames over 6000 chars and handles non-JSON text cleanly', () => {
    const giantText = `line1\n${'z'.repeat(6500)}\nline3`;
    const lines = extractAmbientRailPacketBodyLines(
      { dir: 'SYS', summary: 'raw frame', rawJson: giantText },
      0
    );
    expect(lines.length).toBe(3);
    expect(lines[2].text).toBe('// FRAME VIEW TRUNCATED');
  });
});

describe('spatial framing math clamp and damping helpers', () => {
  it('passes through interior values and softly clamps values past knee boundaries', () => {
    expect(softClamp(100, 0, 200, 26)).toBe(100);
    expect(softClamp(50, 100, 100, 26)).toBe(100);
    expect(softClamp(50, 120, 80, 26)).toBe(120);

    const low = softClamp(-400, 0, 200, 26);
    expect(low).toBeGreaterThanOrEqual(0);
    expect(low).toBeLessThan(26);

    const high = softClamp(600, 0, 200, 26);
    expect(high).toBeLessThanOrEqual(200);
    expect(high).toBeGreaterThan(174);
  });

  it('converges smoothDamp1D monotonically toward target without overshoot', () => {
    const vel = { value: 0 };
    let cur = 0;
    const target = 120;

    for (let i = 0; i < 60; i++) {
      const next = smoothDamp1D(cur, target, vel, 0.16, 1 / 60);
      expect(next).toBeGreaterThanOrEqual(cur);
      expect(next).toBeLessThanOrEqual(target + 1e-6);
      cur = next;
    }

    expect(cur).toBeCloseTo(target, 1);
    expect(Math.abs(vel.value)).toBeLessThan(1);
  });
});

describe('protocol normalizers, markdown guards, and deterministic demo chunking', () => {
  it('maps thinking budget thresholds and mood aliases deterministically', () => {
    expect(budgetToLevel(0)).toBe('MINIMAL');
    expect(budgetToLevel(128)).toBe('MINIMAL');
    expect(budgetToLevel(512)).toBe('LOW');
    expect(budgetToLevel(1024)).toBe('MEDIUM');
    expect(budgetToLevel(2048)).toBe('HIGH');

    expect(normalizeMood('calm')).toBe('CALM');
    expect(normalizeMood('urgent_warn')).toBe('TACTICAL_ALERT');
    expect(normalizeMood('technical')).toBe('ANALYTICAL');
    expect(normalizeMood('empathetic_tone')).toBe('EMPATHETIC');
    expect(normalizeMood('creative_mode')).toBe('CREATIVE');
    expect(normalizeMood('unknown_value')).toBe('RESOLUTE');
  });

  it('resolves unified theme/mood palettes with valid RGB triplets', () => {
    const pal = resolveUnifiedPalette('OBSIDIAN_ARC', 'ANALYTICAL');
    expect(pal.primaryHex).toBe('#22D3EE');
    expect(pal.primaryRgb).toBe('34, 211, 238');
    expect(pal.borderStrongRgba).toBe('rgba(34, 211, 238, 0.48)');
  });

  it('blocks unsafe URL schemes and preserves fenced code blocks during markdown splitting', () => {
    expect(isSafeUrl('https://example.com/path')).toBe(true);
    expect(isSafeUrl('mailto:ops@example.com')).toBe(true);
    expect(isSafeUrl('#section')).toBe(true);
    expect(isSafeUrl('/local/route')).toBe(true);
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafeUrl('vbscript:msgbox(1)')).toBe(false);
    expect(escapeHtml('<script>"x\'&</script>')).toBe('&lt;script&gt;&quot;x&#39;&amp;&lt;/script&gt;');

    const md = ['Intro line', '', '```ts', 'const a = 1;', '', 'const b = 2;', '```', '', 'Tail'].join('\n');
    const split = splitMarkdownBlocks(md);
    expect(split.committed).toEqual(['Intro line', '```ts\nconst a = 1;\n\nconst b = 2;\n```']);
    expect(split.tail).toBe('Tail');

    const codeHtml = renderArtifactSafe('CODE', 'ts', 'const x = "<safe>";');
    expect(codeHtml).toContain('&lt;safe&gt;');
    expect(codeHtml).toContain('hud-codeblock');
  });

  it('reconstructs exact text from buildDemoChunks within [22, 55]ms delay bounds', () => {
    const src = 'Line one of telemetry audit.\nLine two with phase trim -14.8ms.\nLine three complete.';
    const steps = buildDemoChunks(src, { targetTotalMs: 900 });
    expect(steps.length).toBeGreaterThan(0);
    expect(steps.map((s) => s.chunk).join('')).toBe(src);
    for (const step of steps) {
      expect(step.delayMs).toBeGreaterThanOrEqual(22);
      expect(step.delayMs).toBeLessThanOrEqual(55);
    }
  });
});
