import { describe, expect, it } from 'vitest';
import { buildDemoChunks, DEMO_THOUGHT_SIGNATURE } from '../services/demo-script';
import { resolveUnifiedPalette } from '../types/protocol';
import {
  AmbientRailQueuedLine,
  budgetToLevel,
  buildCompactRawLine,
  buildUplinkHandshakeRailLines,
  formatAmbientRailPacketLines,
  maskUrlKey,
  MAX_AMBIENT_RAIL_DOM_LINES,
  MAX_AMBIENT_RAIL_QUEUE_LINES,
  MAX_RAIL_COLS,
  normalizeMood,
  normalizeRailSegments,
  pushBoundedAmbientRailLines,
  sanitizePayloadForWiretap,
  sanitizeWireValueForRail,
  serializeWireJsonLines,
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

  it('streams authentic parseable JSON wire frames for SSE chunks, tool calls, and uplink handshakes without summary stubs', () => {
    const thoughtChunk = {
      modelVersion: 'gemini-3.1-flash-lite',
      candidates: [
        {
          content: {
            role: 'model',
            parts: [
              {
                thought: true,
                text: 'Evaluating relay sector 04 phase drift (+14.8ms).',
                thoughtSignature: DEMO_THOUGHT_SIGNATURE
              }
            ]
          }
        }
      ],
      usageMetadata: {
        promptTokenCount: 512,
        thoughtsTokenCount: 48,
        totalTokenCount: 560
      }
    };

    const sanitizedThought = sanitizeWireValueForRail(thoughtChunk, { dir: 'RX' });
    const serializedThought = serializeWireJsonLines(sanitizedThought);
    expect(() => JSON.parse(serializedThought.join('\n'))).not.toThrow();
    for (const line of serializedThought) {
      expect(/^[{}[\]],?$/.test(line.trim())).toBe(false);
    }

    const railLines = formatAmbientRailPacketLines(
      { dir: 'RX', kind: 'THOUGHT', summary: 'STEP_1 // THOUGHT // TOT:560', rawJson: JSON.stringify(thoughtChunk) },
      0
    );
    const joined = railLines.map((l) => l.text).join('\n');
    expect(railLines[0].isPacketStart).toBe(true);
    expect(railLines[0].tone).toBe('header-rx');
    expect(joined).toContain('"candidates":');
    expect(joined).toContain('"thought": true');
    expect(joined).toContain('Evaluating relay sector 04 phase drift');
    expect(joined).toContain(`[SIG:${DEMO_THOUGHT_SIGNATURE.length}B]`);
    expect(joined).toContain('"thoughtsTokenCount": 48');
    expect(joined).not.toContain('RAW#');
    expect(joined).not.toContain('STEP_1 // THOUGHT');
    for (const line of railLines) {
      expect(line.text.length).toBeLessThanOrEqual(MAX_RAIL_COLS);
    }

    const toolCallChunk = {
      functionCall: {
        id: 'call_1_probe',
        name: 'probe_relay_telemetry',
        args: { sector: 'relay-sector-04', sampleWindowMs: 250 }
      }
    };
    const toolLines = formatAmbientRailPacketLines(
      { dir: 'TX', kind: 'META', summary: 'CALL probe_relay_telemetry', rawJson: JSON.stringify(toolCallChunk) },
      0
    );
    const toolJoined = toolLines.map((l) => l.text).join('\n');
    expect(toolJoined).toContain('"functionCall":');
    expect(toolJoined).toContain('"probe_relay_telemetry"');
    expect(toolJoined).toContain('"sampleWindowMs": 250');

    const uplinkLines = buildUplinkHandshakeRailLines({
      model: 'gemini-3.1-flash-lite',
      protoLabel: 'LVL:HIGH',
      temperature: 0.7,
      toolCount: 5,
      contextTurns: 2,
      promptBytes: 96,
      mediaCount: 0
    });
    const uplinkJoined = uplinkLines.map((l) => l.text).join('\n');
    expect(uplinkLines.length).toBeGreaterThanOrEqual(2);
    expect(uplinkJoined).toContain('"uplink":');
    expect(uplinkJoined).toContain('"UPLINK_INIT"');
    expect(uplinkJoined).toContain('"toolsDeclared": 5');
    expect(uplinkJoined).not.toContain('MANIFEST //');
    expect(uplinkJoined).not.toContain('PAYLOAD //');
  });

  it('redacts secrets, compacts oversized TX tools/blobs, and preserves numeric token counts', () => {
    const hugeTxPayload = JSON.stringify({
      endpoint: 'https://generativelanguage.googleapis.com/v1beta/models?alt=sse&key=AIzaSySuperSecret1234567890',
      apiKey: 'AIzaSySuperSecret1234567890',
      headers: { Authorization: 'Bearer ya29.secretToken999' },
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { mimeType: 'image/webp', data: 'B'.repeat(4096) } },
            { text: 'inspect sector' }
          ]
        }
      ],
      tools: [
        {
          functionDeclarations: [
            { name: 'query_neural_vault', description: 'x'.repeat(5500) },
            { name: 'inspect_system_telemetry', description: 'y'.repeat(200) }
          ]
        }
      ],
      generationConfig: { temperature: 0.7 },
      usageMetadata: { promptTokenCount: 512, thoughtsTokenCount: 128, totalTokenCount: 640 }
    });

    const txLines = formatAmbientRailPacketLines(
      { dir: 'TX', kind: 'REQ', summary: 'POST STEP_1', rawJson: hugeTxPayload },
      0
    );
    const txJoined = txLines.map((l) => l.text).join('\n');
    expect(txLines[0].tone).toBe('header-tx');
    expect(txJoined).toContain('[IMAGE_BLOB:3KB]');
    expect(txJoined).toContain('"query_neural_vault"');
    expect(txJoined).toContain('"inspect_system_telemetry"');
    expect(txJoined).toContain('"apiKey": "[REDACTED]"');
    expect(txJoined).toContain('"Authorization": "[REDACTED]"');
    expect(txJoined).not.toContain('AIzaSySuperSecret');
    expect(txJoined).not.toContain('ya29.secretToken999');
    expect(txJoined).not.toContain('B'.repeat(120));
    expect(txJoined).toContain('"promptTokenCount": 512');
    expect(txJoined).toContain('"totalTokenCount": 640');
  });

  it('handles non-JSON frames, adaptive high-rate backpressure, and bounded 220-line queue caps', () => {
    const rawErrLines = formatAmbientRailPacketLines(
      {
        dir: 'SYS',
        kind: 'ERR',
        summary: 'TIMEOUT',
        rawJson: 'Uplink timed out on ?key=AIzaSyLeakedSecret1234567890'
      },
      0
    );
    const rawErrJoined = rawErrLines.map((l) => l.text).join('\n');
    expect(rawErrJoined).toContain('"wireFrame":');
    expect(rawErrJoined).not.toContain('AIzaSyLeakedSecret');
    expect(rawErrJoined).toContain('REDACTED');

    const rapidDelta = JSON.stringify({
      modelVersion: 'gemini-3.1-flash-lite',
      candidates: [
        { content: { parts: [{ thought: true, text: 'Rapid streaming token chunk delta payload text.' }] } }
      ],
      usageMetadata: { promptTokenCount: 512, thoughtsTokenCount: 92, totalTokenCount: 604 }
    });
    const medLines = formatAmbientRailPacketLines(
      { dir: 'RX', kind: 'THOUGHT', summary: 'delta chunk', rawJson: rapidDelta },
      30
    );
    const highLines = formatAmbientRailPacketLines(
      { dir: 'RX', kind: 'THOUGHT', summary: 'delta chunk', rawJson: rapidDelta },
      70
    );
    expect(medLines.length).toBeLessThanOrEqual(5);
    expect(highLines.length).toBeLessThanOrEqual(3);
    expect(highLines.map((l) => l.text).join('\n')).toContain('"candidates":');

    const milestoneLines = formatAmbientRailPacketLines(
      {
        dir: 'RX',
        kind: 'META',
        summary: 'usageMetadata 1216T LOCKED',
        rawJson: JSON.stringify({
          status: 200,
          modelVersion: 'gemini-3.1-flash-lite',
          usageMetadata: {
            promptTokenCount: 512,
            thoughtsTokenCount: 386,
            candidatesTokenCount: 318,
            totalTokenCount: 1216
          },
          finishReason: 'STOP'
        })
      },
      90
    );
    expect(milestoneLines.map((l) => l.text).join('\n')).toContain('"totalTokenCount": 1216');

    expect(MAX_AMBIENT_RAIL_DOM_LINES).toBe(4);
    expect(MAX_AMBIENT_RAIL_QUEUE_LINES).toBe(220);

    const queue: AmbientRailQueuedLine[] = [];
    for (let i = 0; i < 120; i++) {
      pushBoundedAmbientRailLines(queue, [
        { text: `{"seq": ${i}, "phase": "THOUGHT",`, tone: 'header-rx', isPacketStart: true },
        { text: `  "delta": "chunk_${i}",`, tone: 'key', isPacketStart: false },
        { text: `  "tokens": ${500 + i}}`, tone: 'key', isPacketStart: false }
      ]);
      expect(queue.length).toBeLessThanOrEqual(MAX_AMBIENT_RAIL_QUEUE_LINES);
    }
    expect(queue.length).toBeLessThanOrEqual(MAX_AMBIENT_RAIL_QUEUE_LINES);
    expect(queue[0].isPacketStart).toBe(true);
    expect(queue[queue.length - 1].text).toContain('"tokens": 619');
  });

  it('formats OpenAI/Ollama SSE JSON payloads cleanly on the 4-line Protocol Rail with secret redaction', () => {
    const localTxPayload = JSON.stringify({
      model: 'qwen2.5:7b',
      localApiKey: 'sk-local-secret-value',
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'turn 1' },
        { role: 'assistant', content: 'ans 1' },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'inspect image' },
            { type: 'image_url', image_url: { url: `data:image/webp;base64,${'C'.repeat(4096)}` } }
          ]
        }
      ],
      stream: true
    });

    const txLines = formatAmbientRailPacketLines(
      { dir: 'TX', kind: 'REQ', summary: 'POST LOCAL llama3.2', rawJson: localTxPayload },
      0
    );
    const txJoined = txLines.map((l) => l.text).join('\n');
    expect(txJoined).toContain('"archivedTurns": 2');
    expect(txJoined).toContain('[IMAGE_BLOB:');
    expect(txJoined).toContain('"localApiKey": "[REDACTED]"');
    expect(txJoined).not.toContain('sk-local-secret-value');

    const localRxChunk = JSON.stringify({
      model: 'deepseek-r1:8b',
      choices: [{ delta: { content: 'Local reply' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 24, completion_tokens: 12, total_tokens: 36 }
    });
    const rxLines = formatAmbientRailPacketLines(
      { dir: 'RX', kind: 'SYNTH', summary: 'LOCAL // SYNTH', rawJson: localRxChunk },
      40
    );
    const rxJoined = rxLines.map((l) => l.text).join('\n');
    expect(rxJoined).toContain('"choices":');
    expect(rxJoined).toContain('"total_tokens": 36');
    for (const line of rxLines) {
      expect(line.text.length).toBeLessThanOrEqual(MAX_RAIL_COLS);
    }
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
