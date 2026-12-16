import type { CoreMood, OrbitalNodeId, ProviderMode, SystemState, ThemeId } from '../types/protocol';
import type { SnapshotKeyEventLike, SnapshotShortcutContext } from './runtime-snapshot';

export const THEME_ORDER: readonly ThemeId[] = [
  'OBSIDIAN_ARC',
  'STARK_TITANIUM',
  'PHOSPHOR_BLACKOPS',
  'DOOMSDAY',
  'CLASSROOM'
];

export interface OrbitalNodeLabelSet {
  cardTitle: string;
  podHeader: string;
  switchTab: string;
  defaultStatus: string;
  defaultDetail: string;
}

export interface CommandChromeCopy {
  prefix: string;
  placeholder: string;
  statusHint: string;
  quickArtifactLabel: string;
}

export interface FocusModeVisualProfile {
  active: boolean;
  coreFieldScale: number;
  coreFieldOffsetY: number;
  rackCalmFloor: number;
  podWidthFraction: number;
  podMinWidthPx: number;
  podMaxWidthPx: number;
  podMaxHeightFraction: number;
  podVerticalClearancePx: number;
}

const TACTICAL_NODE_LABELS: Record<OrbitalNodeId, OrbitalNodeLabelSet> = {
  COGNITION: {
    cardTitle: '01 // COGNITION',
    podHeader: 'NODE 01 // COGNITION',
    switchTab: '01 COG',
    defaultStatus: 'IDLE',
    defaultDetail: 'AWAITING STREAM'
  },
  AGENT_OPS: {
    cardTitle: '02 // AGENT_OPS',
    podHeader: 'NODE 02 // AGENT_OPS',
    switchTab: '02 OPS',
    defaultStatus: 'ARMED',
    defaultDetail: '6 TOOLS READY'
  },
  ARTIFACT_BAY: {
    cardTitle: '03 // ARTIFACT_BAY',
    podHeader: 'NODE 03 // ARTIFACT_BAY',
    switchTab: '03 ART',
    defaultStatus: 'EMPTY',
    defaultDetail: '0 STAGED'
  },
  MEMORY: {
    cardTitle: '04 // MEMORY',
    podHeader: 'NODE 04 // MEMORY_VAULT',
    switchTab: '04 MEM',
    defaultStatus: 'VAULT',
    defaultDetail: '0 TURNS STORED'
  },
  TELEMETRY: {
    cardTitle: '05 // TELEMETRY',
    podHeader: 'NODE 05 // TELEMETRY',
    switchTab: '05 TEL',
    defaultStatus: 'IDLE',
    defaultDetail: 'PIPE // STANDBY'
  }
};

const CLASSROOM_NODE_LABELS: Record<OrbitalNodeId, OrbitalNodeLabelSet> = {
  COGNITION: {
    cardTitle: '01 // Sedang Berpikir',
    podHeader: '01 // Sedang Berpikir',
    switchTab: '01 Berpikir',
    defaultStatus: 'Siap',
    defaultDetail: 'Menunggu pertanyaan'
  },
  AGENT_OPS: {
    cardTitle: '02 // Langkah Kerja',
    podHeader: '02 // Langkah Kerja',
    switchTab: '02 Langkah',
    defaultStatus: 'Siap',
    defaultDetail: 'Alat bantu aktif'
  },
  ARTIFACT_BAY: {
    cardTitle: '03 // Hasil Karya',
    podHeader: '03 // Hasil Karya',
    switchTab: '03 Karya',
    defaultStatus: 'Kosong',
    defaultDetail: 'Belum ada lampiran'
  },
  MEMORY: {
    cardTitle: '04 // Catatan',
    podHeader: '04 // Catatan',
    switchTab: '04 Catatan',
    defaultStatus: 'Arsip',
    defaultDetail: '0 catatan tersimpan'
  },
  TELEMETRY: {
    cardTitle: '05 // Status Sistem',
    podHeader: '05 // Status Sistem',
    switchTab: '05 Sistem',
    defaultStatus: 'Normal',
    defaultDetail: 'Sistem siap'
  }
};

const CLASSROOM_STATE_LABELS: Record<SystemState, string> = {
  BOOT_CHECK: 'Memulai',
  VAULT_LOCKED: 'Perlu Pengaturan',
  STANDBY: 'Siap Membantu',
  ARMED_INPUT: 'Siap Dikirim',
  UPLINK_INIT: 'Menghubungkan',
  UPLINK_WAIT: 'Menunggu Respon',
  COGNITION_STREAM: 'Sedang Berpikir',
  SYNTHESIS_STREAM: 'Menyampaikan',
  FAULT_RECOVERY: 'Perlu Perhatian'
};

const CLASSROOM_MOOD_LABELS: Record<CoreMood, string> = {
  CALM: 'Tenang',
  ANALYTICAL: 'Analitis',
  EMPATHETIC: 'Ramah',
  TACTICAL_ALERT: 'Fokus Penuh',
  CREATIVE: 'Kreatif',
  RESOLUTE: 'Tegas'
};

export function isValidThemeId(val: string | null | undefined): val is ThemeId {
  return (
    val === 'OBSIDIAN_ARC' ||
    val === 'STARK_TITANIUM' ||
    val === 'PHOSPHOR_BLACKOPS' ||
    val === 'DOOMSDAY' ||
    val === 'CLASSROOM'
  );
}

export function parseThemeAlias(raw: string): ThemeId {
  const key = raw.trim().toLowerCase();
  if (!key) return 'OBSIDIAN_ARC';
  if (key.includes('doom') || key.includes('emerald') || key.includes('latveria')) {
    return 'DOOMSDAY';
  }
  if (
    key.includes('class') ||
    key.includes('kelas') ||
    key.includes('edu') ||
    key.includes('project') ||
    key.includes('student')
  ) {
    return 'CLASSROOM';
  }
  if (key.includes('stark') || key.includes('tit')) {
    return 'STARK_TITANIUM';
  }
  if (key.includes('black') || key.includes('phos') || key.includes('ops')) {
    return 'PHOSPHOR_BLACKOPS';
  }
  return 'OBSIDIAN_ARC';
}

export function getThemeShortCode(theme: ThemeId): string {
  switch (theme) {
    case 'STARK_TITANIUM':
      return 'TITAN';
    case 'PHOSPHOR_BLACKOPS':
      return 'OPS';
    case 'DOOMSDAY':
      return 'DOOM';
    case 'CLASSROOM':
      return 'CLASS';
    default:
      return 'ARC';
  }
}

export function isClassroomTheme(theme: ThemeId): boolean {
  return theme === 'CLASSROOM';
}

export function shouldQuietTechnicalNoise(theme: ThemeId): boolean {
  return theme === 'CLASSROOM';
}

export function resolveNodeLabels(theme: ThemeId): Record<OrbitalNodeId, OrbitalNodeLabelSet> {
  return theme === 'CLASSROOM' ? CLASSROOM_NODE_LABELS : TACTICAL_NODE_LABELS;
}

export function resolveSystemStateLabel(state: SystemState, theme: ThemeId): string {
  return theme === 'CLASSROOM' ? (CLASSROOM_STATE_LABELS[state] ?? state) : state;
}

export function resolveMoodLabel(mood: CoreMood, theme: ThemeId): string {
  return theme === 'CLASSROOM' ? (CLASSROOM_MOOD_LABELS[mood] ?? mood) : mood;
}

export function resolveCommandChromeCopy(
  theme: ThemeId,
  providerMode: ProviderMode
): CommandChromeCopy {
  if (theme === 'CLASSROOM') {
    return {
      prefix: 'TANYA://',
      placeholder:
        providerMode === 'SANDBOX'
          ? 'Mode Latihan: ketik pertanyaan, /demo, atau tempel gambar...'
          : providerMode === 'LOCAL_OPENAI'
            ? 'AI Lokal siap: ketik pertanyaan atau perintah /slash...'
            : 'Ketik pertanyaan, perintah /slash, atau tempel gambar...',
      statusHint:
        providerMode === 'SANDBOX'
          ? 'MODE LATIHAN (TANPA KUNCI API) • KLIK KARTU UNTUK BACA • KLIK [VAULT] UNTUK ATUR AI'
          : providerMode === 'LOCAL_OPENAI'
            ? 'AI LOKAL AKTIF • KLIK KARTU UNTUK BACA • ALT+SHIFT+F MODE FOKUS'
            : 'KLIK KARTU UNTUK BACA • GESER INTI • SPASI SONAR • ALT+SHIFT+F MODE FOKUS',
      quickArtifactLabel: '[BUKA HASIL KARYA]'
    };
  }

  return {
    prefix: 'CMD://',
    placeholder:
      providerMode === 'SANDBOX'
        ? 'Zero-key sandbox ready: ask anything, try /demo, or /key for Gemini/Ollama...'
        : providerMode === 'LOCAL_OPENAI'
          ? 'Local AI directive, /slash command, or drop frame...'
          : 'Directive, /slash command, or drop frame...',
    statusHint:
      providerMode === 'SANDBOX'
        ? 'SANDBOX MODE (NO KEY) • CLICK ORBITAL NODES • DRAG/HOLD CORE • [VAULT] FOR GEMINI/OLLAMA'
        : providerMode === 'LOCAL_OPENAI'
          ? 'LOCAL AI (OLLAMA/OPENAI) • CLICK ORBITAL NODES • DRAG/HOLD CORE • ALT+SHIFT+F FOCUS'
          : 'CLICK ORBITAL NODES • DRAG/HOLD CORE • SPACE PING • RMB RADIAL',
    quickArtifactLabel: '[OPEN ARTIFACT]'
  };
}

export function resolveFocusModeVisualProfile(active: boolean): FocusModeVisualProfile {
  if (active) {
    return {
      active: true,
      coreFieldScale: 0.78,
      coreFieldOffsetY: 0.08,
      rackCalmFloor: 0.82,
      podWidthFraction: 0.46,
      podMinWidthPx: 440,
      podMaxWidthPx: 720,
      podMaxHeightFraction: 0.66,
      podVerticalClearancePx: 188
    };
  }

  return {
    active: false,
    coreFieldScale: 1.0,
    coreFieldOffsetY: 0,
    rackCalmFloor: 0,
    podWidthFraction: 0.315,
    podMinWidthPx: 332,
    podMaxWidthPx: 488,
    podMaxHeightFraction: 0.50,
    podVerticalClearancePx: 236
  };
}

export function resolvePodWidthForLayout(viewportW: number, focusMode: boolean): number {
  const safeW = Math.max(240, Math.round(viewportW));
  if (safeW <= 820) {
    return Math.max(200, safeW - 28);
  }
  const profile = resolveFocusModeVisualProfile(focusMode);
  const desired = Math.min(
    profile.podMaxWidthPx,
    Math.max(profile.podMinWidthPx, Math.round(safeW * profile.podWidthFraction))
  );
  return Math.min(desired, Math.max(280, safeW - 64));
}

export function resolvePodMaxHeightForLayout(
  viewportW: number,
  viewportH: number,
  focusMode: boolean
): number {
  const safeH = Math.max(320, Math.round(viewportH));
  if (viewportW <= 820) {
    return Math.max(240, Math.min(Math.round(safeH * 0.54), safeH - 196));
  }
  const profile = resolveFocusModeVisualProfile(focusMode);
  return Math.max(
    252,
    Math.min(Math.round(safeH * profile.podMaxHeightFraction), safeH - profile.podVerticalClearancePx)
  );
}

export function shouldTriggerFocusShortcut(
  ev: SnapshotKeyEventLike,
  context?: SnapshotShortcutContext
): boolean {
  if (!ev.altKey || !ev.shiftKey || ev.ctrlKey || ev.metaKey) return false;
  if (ev.repeat || ev.isComposing) return false;

  const isKeyF =
    ev.code === 'KeyF' || (typeof ev.key === 'string' && ev.key.toLowerCase() === 'f');
  if (!isKeyF) return false;

  if (context?.vaultModalOpen) return false;
  if (context?.isContentEditable) return false;
  if (context?.activeInputType?.toLowerCase() === 'password') return false;

  const tag = context?.activeTagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'SELECT') return false;
  if (tag === 'TEXTAREA' && (context?.activeInputValueLength ?? 0) > 0) return false;

  return true;
}
