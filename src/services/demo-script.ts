export interface DemoToolStepScript {
  step: number;
  idSuffix: string;
  toolName: string;
  execPauseMs: number;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  txSummary: string;
  rxSummary: string;
  pulseTarget?: 'TELEMETRY' | 'MEMORY' | 'ARTIFACT_BAY';
}

export interface StreamChunkStep {
  chunk: string;
  delayMs: number;
}

export const DEMO_DIRECTIVE =
  'Audit telemetry phase drift on relay sector four, isolate the faulted frame buffer, and stage a non-disruptive containment patch.';

export const DEMO_THOUGHT_SIGNATURE =
  'CiQBEv8DAg0r9vH7qM2pLmZ4wX8nBc2R7tY5kQpW1vZ3xH8jN6mF4sD2cL9gT1qV7rW0pY3kM5nB8xZ2fC4vQ6jH1lP9sD3tY7wR5eK2nM8bV4xC0zQ7uW5eR9tY1iO3pA6sD8fG0hJ2kL4qW6eR8tY0uI2oP4=';

export const DEMO_UPLINK_TX_PAYLOAD = {
  endpoint: 'generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:streamGenerateContent',
  method: 'POST',
  sector: 'relay-sector-04',
  protocol: 'HTTP/2 SSE',
  thinkingConfig: {
    thinkingLevel: 'HIGH',
    includeThoughts: true
  },
  auditPolicy: 'NON_DISRUPTIVE_CONTAINMENT',
  activeUplinks: 14
};

export const DEMO_UPLINK_RX_PAYLOAD = {
  status: 200,
  ttfbMs: 118,
  modelVersion: 'gemini-3.1-flash-lite',
  telemetryLock: 'SECTOR_04_PHASE_MONITOR',
  observedDriftMs: 14.8,
  drainGate: 'STATE_A_EXPLORATORY',
  streamState: 'UPLINK_SYNCHRONIZED'
};

export const DEMO_COGNITION_TEXT = [
  '[PHASE_DRIFT_AUDIT // RELAY_SECTOR_04]',
  'Telemetry ingress on relay sector four shows a sustained +14.8ms phase skew across lanes 2 and 3.',
  'Jitter peaks breach the 12.0ms safety guard band while 14 active downlinks remain locked and healthy.',
  '',
  '[MITIGATION_ANALYSIS // REJECT_HARD_RESET]',
  'Triggering a cold hard reset would drop all 14 live uplinks and force full session renegotiation.',
  'Selecting non-disruptive containment: quarantine faulted slots in rx_ring_04 and swap buffer descriptors atomically.',
  '',
  '[HOT_PATCH_SEQUENCE // 4_TOOL_CHAIN]',
  '1. probe_relay_telemetry  -> establish phase skew and p99 jitter baseline',
  '2. inspect_buffer_frames  -> isolate corrupted frame slots 0x4F2A and 0x4F2B',
  '3. verify_uplink_quorum   -> lock 3 standby failover paths before mutation',
  '4. stage_kernel_patch     -> compile relay-containment-patch.ts with -14.8ms trim'
].join('\n');

export const DEMO_TOOL_STEPS: readonly DemoToolStepScript[] = [
  {
    step: 1,
    idSuffix: 'probe',
    toolName: 'probe_relay_telemetry',
    execPauseMs: 240,
    args: {
      sector: 'relay-sector-04',
      sampleWindowMs: 250,
      channels: ['phaseSkewMs', 'jitterP99Ms', 'activeUplinks']
    },
    result: {
      status: 'DRIFT_CONFIRMED',
      phaseSkewMs: 14.8,
      jitterP99Ms: 16.2,
      activeUplinks: 14,
      carrierState: 'LOCKED'
    },
    txSummary: 'CALL probe_relay_telemetry(relay-sector-04)',
    rxSummary: 'OK +14.8ms skew on 14 active uplinks',
    pulseTarget: 'TELEMETRY'
  },
  {
    step: 2,
    idSuffix: 'inspect',
    toolName: 'inspect_buffer_frames',
    execPauseMs: 360,
    args: {
      sector: 'relay-sector-04',
      ringId: 'rx_ring_04',
      scanFrames: 256,
      verifyCrc32: true
    },
    result: {
      scannedFrames: 256,
      faultedSlots: ['0x4F2A', '0x4F2B'],
      crcFailures: 19,
      isolationStatus: 'SLOTS_QUARANTINED'
    },
    txSummary: 'CALL inspect_buffer_frames(rx_ring_04)',
    rxSummary: 'ISOLATED slots 0x4F2A, 0x4F2B (19 CRC errs)'
  },
  {
    step: 3,
    idSuffix: 'quorum',
    toolName: 'verify_uplink_quorum',
    execPauseMs: 290,
    args: {
      sector: 'relay-sector-04',
      requiredStandbyPaths: 3,
      maxFailoverMs: 2.5
    },
    result: {
      quorumState: 'LOCKED_SAFE',
      standbyPaths: ['uplink-b1', 'uplink-b2', 'uplink-b3'],
      activeSessionsPreserved: 14,
      failoverHeadroomMs: 1.4
    },
    txSummary: 'CALL verify_uplink_quorum(min=3)',
    rxSummary: 'QUORUM 3/3 standby links locked safe',
    pulseTarget: 'TELEMETRY'
  },
  {
    step: 4,
    idSuffix: 'stage',
    toolName: 'stage_kernel_patch',
    execPauseMs: 410,
    args: {
      artifact: 'relay-containment-patch.ts',
      manifest: 'relay-patch-manifest.json',
      swapMode: 'ATOMIC_BUFFER_SWAP',
      phaseTrimMs: -14.8
    },
    result: {
      status: 'STAGED_READY',
      sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      stagedFiles: ['relay-containment-patch.ts', 'relay-patch-manifest.json'],
      uplinkDrops: 0
    },
    txSummary: 'CALL stage_kernel_patch(ATOMIC_BUFFER_SWAP)',
    rxSummary: 'STAGED_READY sha256:e3b0c442 (0 drops)',
    pulseTarget: 'ARTIFACT_BAY'
  }
];

export const DEMO_ARTIFACT_PATCH_TS = [
  'export interface RelayFrameDescriptor {',
  '  readonly slotId: string;',
  '  phaseOffsetMs: number;',
  '  crcValid: boolean;',
  '  quarantined: boolean;',
  '}',
  '',
  'export interface ContainmentPatchResult {',
  '  readonly sectorId: string;',
  '  readonly purgedSlots: string[];',
  '  readonly appliedOffsetMs: number;',
  '  readonly quorumPaths: readonly string[];',
  '  readonly ringBuffer: RelayFrameDescriptor[];',
  '}',
  '',
  "const FAULTED_SLOTS = new Set<string>(['0x4F2A', '0x4F2B']);",
  'const PHASE_OFFSET_TRIM_MS = -14.8;',
  "const QUORUM_PATHS = ['uplink-b1', 'uplink-b2', 'uplink-b3'] as const;",
  '',
  'export function applyAtomicContainmentSwap(',
  '  ingressRing: readonly RelayFrameDescriptor[]',
  '): ContainmentPatchResult {',
  '  const purgedSlots: string[] = [];',
  '  const nextRing = ingressRing.map((frame) => {',
  '    if (FAULTED_SLOTS.has(frame.slotId) || !frame.crcValid) {',
  '      purgedSlots.push(frame.slotId);',
  '      return { ...frame, phaseOffsetMs: 0, crcValid: true, quarantined: true };',
  '    }',
  '    return { ...frame, phaseOffsetMs: Number((frame.phaseOffsetMs + PHASE_OFFSET_TRIM_MS).toFixed(2)) };',
  '  });',
  '',
  '  return {',
  "    sectorId: 'relay-sector-04',",
  '    purgedSlots,',
  '    appliedOffsetMs: PHASE_OFFSET_TRIM_MS,',
  '    quorumPaths: QUORUM_PATHS,',
  '    ringBuffer: nextRing',
  '  };',
  '}'
].join('\n');

export const DEMO_ARTIFACT_MANIFEST_JSON = JSON.stringify(
  {
    patchId: 'relay-04-containment-v1',
    entryFile: 'relay-containment-patch.ts',
    sector: 'relay-sector-04',
    isolatedSlots: ['0x4F2A', '0x4F2B'],
    phaseTrimMs: -14.8,
    backupQuorum: ['uplink-b1', 'uplink-b2', 'uplink-b3'],
    activeUplinksPreserved: 14,
    swapStrategy: 'ATOMIC_DESCRIPTOR_SWAP',
    sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    status: 'STAGED_READY'
  },
  null,
  2
);

export const DEMO_SPEECH =
  'Containment complete. I isolated a fourteen-millisecond phase drift on relay sector four, purged two corrupted buffer frames, and staged a non-disruptive routing patch without dropping any active uplinks. All telemetry nodes are nominal. The verified containment script is ready in your artifact bay whenever you want to deploy.';

export const DEMO_MEMORY_RECAP_SUMMARY = [
  '### Containment Audit — Relay Sector 04',
  '- **Phase Drift:** Isolated `+14.8ms` skew without hard-resetting `14` active uplinks.',
  '- **Buffer Isolation:** Quarantined corrupted slots `0x4F2A` and `0x4F2B` (`19` CRC failures).',
  '- **Quorum Lock:** `uplink-b1`, `uplink-b2`, `uplink-b3` verified within `1.4ms` failover margin.',
  '- **Staged Artifacts:** `relay-containment-patch.ts` (`39L`) & `relay-patch-manifest.json` (`STAGED_READY`).'
].join('\n');

export function buildDemoChunks(
  text: string,
  opts: {
    minChunk?: number;
    maxChunk?: number;
    minDelayMs?: number;
    maxDelayMs?: number;
    targetTotalMs?: number;
  } = {}
): StreamChunkStep[] {
  const minDelayMs = Math.max(22, opts.minDelayMs ?? 24);
  const maxDelayMs = Math.min(55, Math.max(minDelayMs, opts.maxDelayMs ?? 52));
  const avgDelay = (minDelayMs + maxDelayMs) * 0.5;

  let minChunk = Math.max(2, opts.minChunk ?? 6);
  let maxChunk = Math.max(minChunk + 2, opts.maxChunk ?? 14);
  if (opts.targetTotalMs && text.length > 0) {
    const targetSteps = Math.max(1, opts.targetTotalMs / avgDelay);
    const avgChars = text.length / targetSteps;
    minChunk = Math.max(2, Math.floor(avgChars * 0.72));
    maxChunk = Math.max(minChunk + 2, Math.ceil(avgChars * 1.28));
  }

  const rawSteps: StreamChunkStep[] = [];
  let pos = 0;
  let stepIdx = 0;

  while (pos < text.length) {
    const wave = (Math.sin(stepIdx * 0.82 + pos * 0.045) + 1) * 0.5;
    let size = Math.round(minChunk + wave * (maxChunk - minChunk));

    const nlIdx = text.indexOf('\n', pos + Math.max(2, Math.floor(minChunk * 0.6)));
    if (nlIdx !== -1 && nlIdx - pos <= maxChunk + 2) {
      size = nlIdx - pos + 1;
    }

    const chunk = text.slice(pos, pos + Math.max(1, size));
    pos += chunk.length;
    stepIdx += 1;

    const jitter = Math.sin(stepIdx * 0.58 + pos * 0.018) * 0.5 + 0.5;
    let delayMs = Math.round(minDelayMs + jitter * (maxDelayMs - minDelayMs));
    if (chunk.endsWith('\n')) {
      delayMs = Math.min(55, delayMs + 6);
    }
    rawSteps.push({ chunk, delayMs });
  }

  if (opts.targetTotalMs && rawSteps.length > 0) {
    const curSum = rawSteps.reduce((acc, s) => acc + s.delayMs, 0);
    if (curSum > 0) {
      const ratio = opts.targetTotalMs / curSum;
      for (const s of rawSteps) {
        s.delayMs = Math.max(22, Math.min(55, Math.round(s.delayMs * ratio)));
      }
    }
  }

  return rawSteps;
}
