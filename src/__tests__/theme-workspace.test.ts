import { describe, expect, it } from 'vitest';
import { CoreMood, resolveUnifiedPalette, ThemeId } from '../types/protocol';
import {
  getThemeShortCode,
  isClassroomTheme,
  isValidThemeId,
  parseThemeAlias,
  resolveCommandChromeCopy,
  resolveFocusModeVisualProfile,
  resolveMoodLabel,
  resolveNodeLabels,
  resolvePodMaxHeightForLayout,
  resolvePodWidthForLayout,
  resolveSystemStateLabel,
  shouldQuietTechnicalNoise,
  shouldTriggerFocusShortcut,
  THEME_ORDER
} from '../utils/theme-workspace';

const ALL_MOODS: CoreMood[] = [
  'CALM',
  'ANALYTICAL',
  'EMPATHETIC',
  'TACTICAL_ALERT',
  'CREATIVE',
  'RESOLUTE'
];

describe('DOOMSDAY & CLASSROOM themes and label resolvers', () => {
  it('resolves unified palettes cleanly across all 5 theme presets and 6 moods', () => {
    expect(THEME_ORDER).toEqual([
      'OBSIDIAN_ARC',
      'STARK_TITANIUM',
      'PHOSPHOR_BLACKOPS',
      'DOOMSDAY',
      'CLASSROOM'
    ]);

    for (const theme of THEME_ORDER) {
      expect(isValidThemeId(theme)).toBe(true);
      for (const mood of ALL_MOODS) {
        const pal = resolveUnifiedPalette(theme, mood);
        expect(pal.primaryHex).toMatch(/^#[0-9A-F]{6}$/i);
        expect(pal.primaryRgb).toMatch(/^\d+, \d+, \d+$/);
        expect(pal.borderStrongRgba).toContain(pal.primaryRgb);
      }
    }

    const doomCalm = resolveUnifiedPalette('DOOMSDAY', 'CALM');
    expect(doomCalm.bgHex).toBe('#030806');
    expect(doomCalm.primaryHex).toBe('#00FF88');
    expect(resolveUnifiedPalette('DOOMSDAY', 'TACTICAL_ALERT').cognitionHex).toBe('#D4A853');

    const classCalm = resolveUnifiedPalette('CLASSROOM', 'CALM');
    expect(classCalm.bgHex).toBe('#0B1322');
    expect(classCalm.primaryHex).toBe('#38BDF8');
    expect(classCalm.pulseTextHex).toBe('#FFFFFF');
  });

  it('provides plain human-friendly labels and quiets technical noise in CLASSROOM mode', () => {
    expect(isClassroomTheme('CLASSROOM')).toBe(true);
    expect(shouldQuietTechnicalNoise('CLASSROOM')).toBe(true);
    expect(shouldQuietTechnicalNoise('DOOMSDAY')).toBe(false);
    expect(shouldQuietTechnicalNoise('OBSIDIAN_ARC')).toBe(false);

    const classNodes = resolveNodeLabels('CLASSROOM');
    expect(classNodes.COGNITION.cardTitle).toContain('Sedang Berpikir');
    expect(classNodes.AGENT_OPS.cardTitle).toContain('Langkah Kerja');
    expect(classNodes.ARTIFACT_BAY.cardTitle).toContain('Hasil Karya');
    expect(classNodes.MEMORY.cardTitle).toContain('Catatan');
    expect(classNodes.TELEMETRY.cardTitle).toContain('Status Sistem');

    expect(resolveSystemStateLabel('COGNITION_STREAM', 'CLASSROOM')).toBe('Sedang Berpikir');
    expect(resolveSystemStateLabel('STANDBY', 'CLASSROOM')).toBe('Siap Membantu');
    expect(resolveMoodLabel('EMPATHETIC', 'CLASSROOM')).toBe('Ramah');
    expect(resolveCommandChromeCopy('CLASSROOM', 'SANDBOX').prefix).toBe('TANYA://');

    const tacNodes = resolveNodeLabels('DOOMSDAY');
    expect(tacNodes.COGNITION.podHeader).toBe('NODE 01 // COGNITION');
    expect(resolveSystemStateLabel('COGNITION_STREAM', 'DOOMSDAY')).toBe('COGNITION_STREAM');
    expect(resolveCommandChromeCopy('DOOMSDAY', 'GEMINI').prefix).toBe('CMD://');
  });

  it('parses theme aliases and short codes deterministically', () => {
    const cases: Array<[string, ThemeId, string]> = [
      ['doomsday', 'DOOMSDAY', 'DOOM'],
      ['emerald', 'DOOMSDAY', 'DOOM'],
      ['classroom', 'CLASSROOM', 'CLASS'],
      ['kelas', 'CLASSROOM', 'CLASS'],
      ['stark', 'STARK_TITANIUM', 'TITAN'],
      ['blackops', 'PHOSPHOR_BLACKOPS', 'OPS'],
      ['obsidian', 'OBSIDIAN_ARC', 'ARC']
    ];
    for (const [alias, expectedTheme, shortCode] of cases) {
      const resolved = parseThemeAlias(alias);
      expect(resolved).toBe(expectedTheme);
      expect(getThemeShortCode(resolved)).toBe(shortCode);
    }
    expect(isValidThemeId('UNKNOWN_THEME')).toBe(false);
  });
});

describe('Focus / Workspace Mode invariants and shortcut guard', () => {
  it('computes reversible Focus Mode core scale-offset and expanded desktop Pod layout', () => {
    const normalProfile = resolveFocusModeVisualProfile(false);
    const focusProfile = resolveFocusModeVisualProfile(true);
    expect(normalProfile.coreFieldScale).toBe(1.0);
    expect(normalProfile.coreFieldOffsetY).toBe(0);
    expect(focusProfile.coreFieldScale).toBeLessThan(1.0);
    expect(focusProfile.coreFieldOffsetY).toBeGreaterThan(0);
    expect(focusProfile.rackCalmFloor).toBeGreaterThan(0.7);

    expect(resolvePodWidthForLayout(1440, false)).toBe(454);
    expect(resolvePodWidthForLayout(1440, true)).toBe(662);
    expect(resolvePodWidthForLayout(720, true)).toBe(692);
    expect(resolvePodMaxHeightForLayout(1440, 900, true)).toBeGreaterThan(
      resolvePodMaxHeightForLayout(1440, 900, false)
    );
  });

  it('guards Alt+Shift+F focus toggle so active CMD:// typing and Vault modal are never interrupted', () => {
    const validEv = {
      altKey: true,
      shiftKey: true,
      ctrlKey: false,
      metaKey: false,
      repeat: false,
      isComposing: false,
      code: 'KeyF',
      key: 'F'
    };

    expect(shouldTriggerFocusShortcut(validEv, { activeTagName: 'BODY' })).toBe(true);
    expect(
      shouldTriggerFocusShortcut(validEv, { activeTagName: 'TEXTAREA', activeInputValueLength: 0 })
    ).toBe(true);
    expect(
      shouldTriggerFocusShortcut(validEv, { activeTagName: 'TEXTAREA', activeInputValueLength: 12 })
    ).toBe(false);
    expect(shouldTriggerFocusShortcut(validEv, { vaultModalOpen: true })).toBe(false);
    expect(shouldTriggerFocusShortcut({ ...validEv, ctrlKey: true })).toBe(false);
    expect(shouldTriggerFocusShortcut({ ...validEv, code: 'KeyD', key: 'D' })).toBe(false);
  });
});
