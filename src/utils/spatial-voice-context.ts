import type {
  HandControlStatus,
  HandGestureKind,
  HandPointingZone,
  HologramMode,
  OrbitalNodeId,
  ThemeId
} from '../types/protocol';
import { sanitizeDiagnosticString } from './runtime-snapshot';
import { resolveNodeLabels } from './theme-workspace';

export type SpatialVoiceSource = 'voice' | 'hands_free' | 'keyboard';

export interface SpatialVoiceContextInput {
  source: SpatialVoiceSource;
  theme: ThemeId;
  focusedNodeId: OrbitalNodeId | null;
  openPodNodeId: OrbitalNodeId | null;
  displayedPaneId?: OrbitalNodeId | null;
  hologram?: {
    active: boolean;
    mode: HologramMode | 'idle';
    label: string;
  };
  handControl?: {
    enabled: boolean;
    status: HandControlStatus;
    activeGesture: HandGestureKind;
    viewLocked: boolean;
    pointingZone?: HandPointingZone;
  };
}

export interface SpatialVoiceContextResult {
  relevant: boolean;
  source: SpatialVoiceSource;
  promptMetadataBlock: string | null;
  focusedNodeId: OrbitalNodeId | null;
  openPodNodeId: OrbitalNodeId | null;
  hologramActive: boolean;
  hologramLabel: string | null;
  hologramMode: HologramMode | 'idle';
  viewLocked: boolean;
  pointingZone: HandPointingZone;
}

export function buildSpatialVoiceContext(
  input: SpatialVoiceContextInput
): SpatialVoiceContextResult {
  const holoActive = Boolean(input.hologram?.active);
  const holoMode: HologramMode | 'idle' = holoActive ? input.hologram?.mode ?? 'preset' : 'idle';
  const holoLabel = holoActive
    ? sanitizeDiagnosticString(String(input.hologram?.label || 'ACTIVE_HOLOGRAM')).slice(0, 64)
    : null;
  const activePane = input.displayedPaneId ?? input.openPodNodeId;
  const handEnabled = Boolean(input.handControl?.enabled);
  const viewLocked = Boolean(handEnabled && input.handControl?.viewLocked);
  const activeGesture: HandGestureKind = handEnabled
    ? input.handControl?.activeGesture ?? 'NONE'
    : 'NONE';
  const pointingZone: HandPointingZone = handEnabled
    ? input.handControl?.pointingZone ?? 'NONE'
    : 'NONE';

  const hasHandRelevantState =
    handEnabled && (viewLocked || activeGesture !== 'NONE' || pointingZone !== 'NONE');

  const hasSpatialState =
    input.focusedNodeId !== null ||
    input.openPodNodeId !== null ||
    activePane !== null ||
    holoActive ||
    hasHandRelevantState;

  if (input.source === 'keyboard' || !hasSpatialState) {
    return {
      relevant: false,
      source: input.source,
      promptMetadataBlock: null,
      focusedNodeId: input.focusedNodeId,
      openPodNodeId: input.openPodNodeId,
      hologramActive: holoActive,
      hologramLabel: holoLabel,
      hologramMode: holoMode,
      viewLocked,
      pointingZone
    };
  }

  const nodeLabels = resolveNodeLabels(input.theme);
  const lines: string[] = ['[AEGIS_SPATIAL_CONTEXT (read-only metadata; do not repeat verbatim)]'];

  if (input.focusedNodeId) {
    const label = nodeLabels[input.focusedNodeId]?.cardTitle ?? input.focusedNodeId;
    lines.push(`focused_node: ${input.focusedNodeId} (${label})`);
  }

  if (activePane) {
    const paneLabel = nodeLabels[activePane]?.cardTitle ?? activePane;
    lines.push(`active_pod_pane: ${activePane} (${paneLabel})`);
  }

  if (holoActive && holoLabel) {
    lines.push(`active_hologram: ${holoLabel} (mode=${holoMode})`);
  }

  if (hasHandRelevantState && input.handControl) {
    lines.push(
      `hand_state: ${input.handControl.status} | view_locked=${viewLocked} | gesture=${activeGesture} | pointing=${pointingZone}`
    );
  }

  lines.push(
    'deictic_hint: Resolve references like "ini/yang ini/this/hologram ini" using the active state above.'
  );

  return {
    relevant: true,
    source: input.source,
    promptMetadataBlock: lines.join('\n'),
    focusedNodeId: input.focusedNodeId,
    openPodNodeId: input.openPodNodeId,
    hologramActive: holoActive,
    hologramLabel: holoLabel,
    hologramMode: holoMode,
    viewLocked,
    pointingZone
  };
}

export function appendSpatialVoiceContextToSystemInstruction(
  baseInstruction: string,
  spatialBlock: string | null | undefined
): string {
  const cleanBase = baseInstruction.trim();
  const cleanBlock = spatialBlock?.trim() ?? '';
  if (!cleanBlock) return cleanBase;
  return [cleanBase, cleanBlock].filter(Boolean).join('\n\n');
}

export function resolveDeicticPodCommand(prompt: string): OrbitalNodeId | 'CLOSE' | null {
  const clean = prompt.trim();
  if (!clean) return null;

  if (
    /\b(?:tutup\s+(?:panel|pod|catatan|karya|jendela)|close\s+(?:pod|panel)|kembali\s+ke\s+(?:inti|core)|core\s+view)\b/i.test(
      clean
    )
  ) {
    return 'CLOSE';
  }

  const hasOpenVerb =
    /\b(?:buka(?:kan)?|lihat|tampilkan|cek|open|show|switch\s+to|inspect)\b/i.test(clean);
  if (!hasOpenVerb) return null;

  if (/\b(?:catatan|memori|memory|vault|arsip|riwayat)\b/i.test(clean)) {
    return 'MEMORY';
  }
  if (/\b(?:hasil\s+karya|karya|artifact|artefak|lampiran)\b/i.test(clean)) {
    return 'ARTIFACT_BAY';
  }
  if (/\b(?:kognisi|berpikir|cognition|thinking|pikiran)\b/i.test(clean)) {
    return 'COGNITION';
  }
  if (/\b(?:langkah\s+kerja|agent\s+ops|ops|tools|alat)\b/i.test(clean)) {
    return 'AGENT_OPS';
  }
  if (/\b(?:status\s+sistem|telemetri|telemetry|sistem|diagnostik)\b/i.test(clean)) {
    return 'TELEMETRY';
  }

  return null;
}
