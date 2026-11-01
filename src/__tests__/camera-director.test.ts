import { describe, expect, it, vi } from 'vitest';
import { OrbitalNodeId, PodZone } from '../types/protocol';
import { CinematicDirector, DirectorTarget, PacingGear } from '../ui/camera-director';

function createDirectorHarness() {
  const doneFlags = new Map<OrbitalNodeId, boolean>();
  const targets: Array<{ target: DirectorTarget; zone: PodZone | null }> = [];
  const gears: Array<{ gear: PacingGear; mult: number }> = [];
  const microUpdates: Array<{ nodeId: OrbitalNodeId; text: string }> = [];
  const onManualOverride = vi.fn();
  const onManualSatelliteFocus = vi.fn();
  const forceCompleteTargetText = vi.fn((nodeId: OrbitalNodeId) => {
    doneFlags.set(nodeId, true);
  });

  const director = new CinematicDirector({
    onTargetChange: (target, zone) => {
      targets.push({ target, zone });
    },
    onMicroTextUpdate: (nodeId, text) => {
      microUpdates.push({ nodeId, text });
    },
    isTargetTextDone: (nodeId) => doneFlags.get(nodeId) ?? false,
    forceCompleteTargetText,
    onGearChange: (gear, mult) => {
      gears.push({ gear, mult });
    },
    onManualOverride,
    onManualSatelliteFocus
  });

  return {
    director,
    doneFlags,
    targets,
    gears,
    microUpdates,
    onManualOverride,
    onManualSatelliteFocus,
    forceCompleteTargetText
  };
}

function advanceTime(director: CinematicDirector, totalSec: number, stepSec = 0.05): void {
  const steps = Math.ceil(totalSec / stepSec);
  for (let i = 0; i < steps; i++) {
    director.tick(stepSec);
  }
}

describe('CinematicDirector state-machine guards', () => {
  it('transitions IDLE -> STATE_A -> STATE_B overdrive and drains satellites before CORE_SPEAK', () => {
    const h = createDirectorHarness();
    const coreSpeakReady = vi.fn();

    h.director.enqueueSatellite('COGNITION', 'thinking stream', undefined, 3.0, 'prose');
    expect(h.director.getGearState()).toBe('STATE_A');

    // Complete transit into COGNITION
    advanceTime(h.director, 0.2);
    expect(h.director.getCurrentTarget()).toBe('COGNITION');
    const firstZone = h.director.getCurrentZone();
    expect(firstZone).not.toBeNull();

    // Queue a second satellite and stage CORE_SPEAK; should engage STATE_B without skipping
    h.director.enqueueSatellite('AGENT_OPS', 'tool step 1', undefined, 3.0, 'telemetry');
    h.director.enqueueCoreSpeak(coreSpeakReady);

    expect(h.director.getGearState()).toBe('STATE_B');
    expect(h.director.isAnswerStaged()).toBe(true);
    expect(coreSpeakReady).not.toHaveBeenCalled();

    // Even after 4s, COGNITION must NOT exit while text is still unfinished
    advanceTime(h.director, 4.0);
    expect(h.director.getCurrentTarget()).toBe('COGNITION');
    expect(coreSpeakReady).not.toHaveBeenCalled();

    // Mark COGNITION done -> post-hold + transit moves to AGENT_OPS on opposite side
    h.doneFlags.set('COGNITION', true);
    advanceTime(h.director, 0.5);
    expect(h.director.getCurrentTarget()).toBe('AGENT_OPS');
    const secondZone = h.director.getCurrentZone();
    expect(secondZone).not.toBeNull();
    expect(secondZone!.startsWith('left')).not.toBe(firstZone!.startsWith('left'));
    expect(coreSpeakReady).not.toHaveBeenCalled();

    // Finish AGENT_OPS dwell + text -> transitions through implosion lead into CORE_SPEAK
    h.doneFlags.set('AGENT_OPS', true);
    advanceTime(h.director, 4.0);
    expect(h.director.getCurrentTarget()).toBe('CORE_SPEAK');
    expect(h.director.getGearState()).toBe('IDLE');
    expect(coreSpeakReady).toHaveBeenCalledTimes(1);
  });

  it('coalesces duplicate queued satellites while preserving strict FIFO order', () => {
    const h = createDirectorHarness();
    const enterA = vi.fn();
    const enterB = vi.fn();

    h.director.enqueueSatellite('COGNITION', 'initial');
    advanceTime(h.director, 0.2);

    h.director.enqueueSatellite('AGENT_OPS', 'step 1', enterA);
    h.director.enqueueSatellite('ARTIFACT_BAY', 'artifact 1');
    h.director.enqueueSatellite('AGENT_OPS', 'step 2 coalesced', enterB);

    expect(h.director.getQueuedCount()).toBe(2);

    h.doneFlags.set('COGNITION', true);
    advanceTime(h.director, 4.5);

    expect(h.director.getCurrentTarget()).toBe('AGENT_OPS');
    expect(enterA).toHaveBeenCalledTimes(1);
    expect(enterB).toHaveBeenCalledTimes(1);
  });

  it('enforces manual override and manual satellite focus guards and flushes staged speech', () => {
    const h = createDirectorHarness();
    const coreSpeakReady = vi.fn();

    h.director.enqueueSatellite('COGNITION', 'trace');
    advanceTime(h.director, 0.2);
    h.director.enqueueCoreSpeak(coreSpeakReady);

    h.director.engageManualOverride();
    expect(h.director.isManualOverride()).toBe(true);
    expect(h.director.getGearState()).toBe('IDLE');
    expect(h.onManualOverride).toHaveBeenCalledTimes(1);
    expect(coreSpeakReady).toHaveBeenCalledTimes(1);

    // Enqueueing satellites while overridden should not capture camera or start drain
    const directEnter = vi.fn();
    h.director.enqueueSatellite('TELEMETRY', 'ignored while manual', directEnter);
    expect(directEnter).toHaveBeenCalledTimes(1);
    expect(h.director.hasActiveSatelliteDrain()).toBe(false);

    // Focus manual satellite & release back to auto
    h.director.focusManualSatellite('MEMORY', 'left', 'left-lower');
    expect(h.director.getCurrentTarget()).toBe('MEMORY');
    expect(h.director.getCurrentZone()).toBe('left-lower');
    expect(h.onManualSatelliteFocus).toHaveBeenCalledWith('MEMORY', 'left', 'left-lower');

    h.director.reengageAutoDirector();
    expect(h.director.isManualOverride()).toBe(false);
    expect(h.director.getCurrentTarget()).toBe('IDLE');
  });

  it('fast-forwards immediately to CORE_SPEAK on skipToCoreSpeak()', () => {
    const h = createDirectorHarness();
    const coreSpeakReady = vi.fn();

    h.director.enqueueSatellite('COGNITION', 'long reasoning');
    advanceTime(h.director, 0.2);
    h.director.enqueueSatellite('AGENT_OPS', 'queued op');
    h.director.enqueueCoreSpeak(coreSpeakReady);

    h.director.skipToCoreSpeak();
    expect(h.forceCompleteTargetText).toHaveBeenCalledWith('COGNITION');
    expect(h.director.getCurrentTarget()).toBe('CORE_SPEAK');
    expect(h.director.getQueuedCount()).toBe(0);
    expect(coreSpeakReady).toHaveBeenCalledTimes(1);
  });
});
