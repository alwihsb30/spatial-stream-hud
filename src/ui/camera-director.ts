import { OrbitalNodeId, PodZone } from '../types/protocol';
import { KineticProfile } from './kinetic-text';

export type DirectorTarget = OrbitalNodeId | 'CORE_SPEAK' | 'IDLE';
export type PacingGear = 'IDLE' | 'STATE_A' | 'STATE_B';

interface SatelliteQueueEntry {
  nodeId: OrbitalNodeId;
  microText: string;
  profile: KineticProfile;
  minDwellSec?: number;
  onEnter?: () => void;
}

export interface DirectorCallbacks {
  onSignalDispatch?: (from: DirectorTarget, to: DirectorTarget) => void;
  onTargetChange: (
    target: DirectorTarget,
    zone: PodZone | null,
    microText?: string,
    profile?: KineticProfile,
    presentationWindowSec?: number
  ) => void;
  onMicroTextUpdate: (nodeId: OrbitalNodeId, microText: string, profile?: KineticProfile) => void;
  isTargetTextDone: (nodeId: OrbitalNodeId) => boolean;
  forceCompleteTargetText: (nodeId: OrbitalNodeId) => void;
  onGearChange: (gear: PacingGear, multiplier: number) => void;
  onPreSpeakImplosion?: (level: number) => void;
  onManualOverride: () => void;
  onManualSatelliteFocus: (
    nodeId: OrbitalNodeId | null,
    dockSide: 'left' | 'right',
    zone?: PodZone
  ) => void;
}

interface PendingTransit {
  target: DirectorTarget;
  zone: PodZone | null;
  microText?: string;
  profile?: KineticProfile;
  minDwellSec?: number;
  onEnter?: () => void;
  coreSpeakCbs?: Array<() => void>;
  elapsedSec: number;
  leadSec: number;
}

const STATE_A_POST_HOLD_SEC = 0.38;
const STATE_B_POST_HOLD_SEC = 0.18;
const ARTIFACT_POST_HOLD_SEC = 1.12;
const ACTIVE_PHASE_MIN_DWELL_SEC = 3.0;
const STATE_B_MULTIPLIER = 2.35;
const STATE_A_TRANSIT_LEAD_SEC = 0.14;
const STATE_B_TRANSIT_LEAD_SEC = 0.095;
const CORE_SPEAK_IMPLOSION_LEAD_SEC = 0.22;

/**
 * Drain-Gated Two-Gear Autonomous Full-Pod & Camera Director:
 * - State A (1.0x): Exploratory pace while answer is not yet ready; blooms Full Inspector Pod in alternating safe zones.
 * - State B (2.35x Overdrive): Accelerates remaining Full Pod streams once answer is staged,
 *   NEVER skipping or cutting off unread process text, ending with a brief pre-speak implosion before CORE_SPEAK.
 */
export class CinematicDirector {
  private callbacks: DirectorCallbacks;
  private satelliteQueue: SatelliteQueueEntry[] = [];
  private pendingCoreSpeakCbs: Array<() => void> = [];
  private currentTarget: DirectorTarget = 'IDLE';
  private currentZone: PodZone | null = null;
  private lastSide: 'left' | 'right' | null = null;
  private lastBand: 'upper' | 'lower' | null = null;
  private dwellElapsedSec = 0;
  private postTextHoldElapsedSec = 0;
  private activeCustomMinDwell: number | undefined;
  private answerStaged = false;
  private currentGear: PacingGear = 'IDLE';
  private manualOverride = false;
  private manualFocusNode: OrbitalNodeId | null = null;
  private manualOrbitOrWheelUsed = false;
  private pendingTransit: PendingTransit | null = null;
  private stageWindowIndex = 0;

  constructor(callbacks: DirectorCallbacks) {
    this.callbacks = callbacks;
  }

  /**
   * Smart Semi-Random Safe Zone Picker:
   * Strictly alternates left <-> right side on every module change, and semi-randomly varies upper <-> lower band.
   */
  private pickNextSafeZone(): PodZone {
    const nextSide: 'left' | 'right' =
      this.lastSide === null
        ? Math.random() < 0.5
          ? 'left'
          : 'right'
        : this.lastSide === 'left'
          ? 'right'
          : 'left';

    let nextBand: 'upper' | 'lower';
    if (this.lastBand === null) {
      nextBand = Math.random() < 0.55 ? 'upper' : 'lower';
    } else if (Math.random() < 0.7) {
      nextBand = this.lastBand === 'upper' ? 'lower' : 'upper';
    } else {
      nextBand = this.lastBand;
    }

    this.lastSide = nextSide;
    this.lastBand = nextBand;
    return `${nextSide}-${nextBand}`;
  }

  public resetForNewTurn(): void {
    this.satelliteQueue = [];
    this.pendingCoreSpeakCbs = [];
    this.pendingTransit = null;
    this.manualOverride = false;
    this.manualFocusNode = null;
    this.manualOrbitOrWheelUsed = false;
    this.currentTarget = 'IDLE';
    this.currentZone = null;
    this.dwellElapsedSec = 0;
    this.postTextHoldElapsedSec = 0;
    this.activeCustomMinDwell = undefined;
    this.stageWindowIndex = 0;
    this.answerStaged = false;
    this.callbacks.onPreSpeakImplosion?.(0);
    this.recomputeGear();
    this.callbacks.onTargetChange('IDLE', null);
  }

  public getCurrentTarget(): DirectorTarget {
    return this.currentTarget;
  }

  public getCurrentZone(): PodZone | null {
    return this.currentZone;
  }

  public isManualOverride(): boolean {
    return this.manualOverride;
  }

  public getGearState(): PacingGear {
    return this.currentGear;
  }

  public getQueuedCount(): number {
    return this.satelliteQueue.length;
  }

  public isAnswerStaged(): boolean {
    return this.answerStaged;
  }

  private nextOrganicStageWindow(): number {
    this.stageWindowIndex += 1;
    const jitter = ((this.stageWindowIndex * 37) % 11) / 10;
    return 3.05 + jitter * 1.0;
  }

  private normalizeStageWindow(durationSec: number): number {
    return Math.max(3.0, Math.min(4.2, durationSec));
  }

  public hasActiveSatelliteDrain(): boolean {
    return (
      (this.currentTarget !== 'IDLE' && this.currentTarget !== 'CORE_SPEAK') ||
      (this.pendingTransit !== null &&
        this.pendingTransit.target !== 'IDLE' &&
        this.pendingTransit.target !== 'CORE_SPEAK') ||
      this.satelliteQueue.length > 0
    );
  }

  public setAnswerStaged(staged: boolean): void {
    this.answerStaged = staged;
    if (staged && this.pendingTransit && this.pendingTransit.target !== 'CORE_SPEAK') {
      this.pendingTransit.leadSec = Math.min(
        this.pendingTransit.leadSec,
        STATE_B_TRANSIT_LEAD_SEC
      );
    }
    this.recomputeGear();
  }

  private resolveNodeZone(nodeId: OrbitalNodeId, requested?: PodZone): PodZone {
    if (nodeId === 'TELEMETRY') return 'right-upper';
    if (nodeId === 'ARTIFACT_BAY') {
      return requested && requested.startsWith('right') ? requested : 'right-lower';
    }
    return requested ?? this.pickNextSafeZone();
  }

  public promoteImmediateSatellite(nodeId: OrbitalNodeId, zone: PodZone = 'left-upper'): void {
    if (this.manualOverride || this.manualFocusNode) return;
    const resolvedZone = this.resolveNodeZone(nodeId, zone);
    this.pendingTransit = null;
    this.satelliteQueue = this.satelliteQueue.filter((item) => item.nodeId !== nodeId);
    this.currentTarget = nodeId;
    this.currentZone = resolvedZone;
    this.lastSide = resolvedZone.startsWith('left') ? 'left' : 'right';
    this.lastBand = resolvedZone.endsWith('upper') ? 'upper' : 'lower';
    this.dwellElapsedSec = 0;
    this.postTextHoldElapsedSec = 0;
    this.activeCustomMinDwell = this.nextOrganicStageWindow();
    this.recomputeGear();
    this.callbacks.onTargetChange(
      nodeId,
      resolvedZone,
      undefined,
      undefined,
      this.activeCustomMinDwell
    );
  }

  public touchActiveSatellite(nodeId: OrbitalNodeId): void {
    if (this.currentTarget === nodeId) {
      this.postTextHoldElapsedSec = 0;
    }
  }

  public enqueueSatellite(
    nodeId: OrbitalNodeId,
    microText: string,
    onEnter?: () => void,
    customMinDwellSec?: number,
    profile: KineticProfile = 'prose'
  ): void {
    if (this.manualOverride || this.manualFocusNode) {
      onEnter?.();
      return;
    }

    if (this.pendingTransit?.target === nodeId && this.satelliteQueue.length === 0) {
      this.pendingTransit.microText = microText;
      this.pendingTransit.profile = profile;
      if (customMinDwellSec !== undefined) {
        this.pendingTransit.minDwellSec = customMinDwellSec;
      }
      if (onEnter) {
        const prevEnter = this.pendingTransit.onEnter;
        this.pendingTransit.onEnter = () => {
          prevEnter?.();
          onEnter();
        };
      }
      this.recomputeGear();
      return;
    }

    // Stream update in-place if this Full Pod module is currently active (never push a duplicate behind later queued stages)
    if (this.currentTarget === nodeId && !this.pendingTransit) {
      if (customMinDwellSec !== undefined) {
        this.activeCustomMinDwell = customMinDwellSec;
      }
      if (!this.callbacks.isTargetTextDone(nodeId)) {
        this.postTextHoldElapsedSec = 0;
      }
      this.callbacks.onMicroTextUpdate(nodeId, microText, profile);
      onEnter?.();
      this.recomputeGear();
      return;
    }

    // Coalesce into existing queued entry for the same node while preserving strict FIFO ordering
    const existingQueued = this.satelliteQueue.find((item) => item.nodeId === nodeId);
    if (existingQueued) {
      existingQueued.microText = microText;
      existingQueued.profile = profile;
      if (customMinDwellSec !== undefined) {
        existingQueued.minDwellSec = customMinDwellSec;
      }
      if (onEnter) {
        const prevEnter = existingQueued.onEnter;
        existingQueued.onEnter = () => {
          prevEnter?.();
          onEnter();
        };
      }
      this.recomputeGear();
      return;
    }

    this.satelliteQueue.push({
      nodeId,
      microText,
      profile,
      minDwellSec: customMinDwellSec,
      onEnter
    });
    this.recomputeGear();
    this.tryAdvanceQueue();
  }

  public updateSatelliteMicro(
    nodeId: OrbitalNodeId,
    microText: string,
    profile: KineticProfile = 'prose'
  ): void {
    if (this.pendingTransit?.target === nodeId) {
      this.pendingTransit.microText = microText;
      this.pendingTransit.profile = profile;
      return;
    }
    if (this.currentTarget === nodeId) {
      this.callbacks.onMicroTextUpdate(nodeId, microText, profile);
      return;
    }
    for (let i = this.satelliteQueue.length - 1; i >= 0; i--) {
      const item = this.satelliteQueue[i];
      if (item.nodeId === nodeId) {
        item.microText = microText;
        item.profile = profile;
        break;
      }
    }
  }

  /**
   * Stages CORE_SPEAK in the Synthesis Staging Buffer.
   * NEVER skips or cuts off active/queued Full Inspector Pods; shifts system into STATE_B Overdrive.
   */
  public enqueueCoreSpeak(onReady: () => void): void {
    this.answerStaged = true;

    if (this.answerStaged && this.pendingTransit && this.pendingTransit.target !== 'CORE_SPEAK') {
      this.pendingTransit.leadSec = Math.min(
        this.pendingTransit.leadSec,
        STATE_B_TRANSIT_LEAD_SEC
      );
    }

    if (this.manualOverride || this.manualFocusNode) {
      this.recomputeGear();
      onReady();
      return;
    }

    if (this.pendingTransit?.target === 'CORE_SPEAK' && this.satelliteQueue.length === 0) {
      this.pendingTransit.coreSpeakCbs = this.pendingTransit.coreSpeakCbs ?? [];
      this.pendingTransit.coreSpeakCbs.push(onReady);
      this.recomputeGear();
      return;
    }

    if (
      this.currentTarget === 'CORE_SPEAK' &&
      this.satelliteQueue.length === 0 &&
      !this.pendingTransit
    ) {
      this.answerStaged = false;
      this.recomputeGear();
      onReady();
      return;
    }

    this.pendingCoreSpeakCbs.push(onReady);
    this.recomputeGear();
    this.tryAdvanceQueue();
  }

  /**
   * Manual operator override ONLY (invoked when user clicks [SKIP TRACE]).
   */
  public skipToCoreSpeak(): void {
    this.satelliteQueue = [];
    const transitCbs =
      this.pendingTransit?.target === 'CORE_SPEAK' && this.pendingTransit.coreSpeakCbs
        ? this.pendingTransit.coreSpeakCbs
        : [];
    this.pendingTransit = null;
    this.callbacks.onPreSpeakImplosion?.(0);
    if (this.currentTarget !== 'IDLE' && this.currentTarget !== 'CORE_SPEAK') {
      this.callbacks.forceCompleteTargetText(this.currentTarget);
    }
    const cbs = [...transitCbs, ...this.pendingCoreSpeakCbs.splice(0)];
    this.dwellElapsedSec = 0;
    this.postTextHoldElapsedSec = 0;
    this.activeCustomMinDwell = undefined;

    if (cbs.length > 0) {
      this.answerStaged = false;
      this.currentTarget = 'CORE_SPEAK';
      this.currentZone = null;
      this.recomputeGear();
      this.callbacks.onTargetChange('CORE_SPEAK', null);
      for (const cb of cbs) cb();
    } else if (this.currentTarget !== 'IDLE') {
      this.answerStaged = false;
      this.currentTarget = 'IDLE';
      this.currentZone = null;
      this.recomputeGear();
      this.callbacks.onTargetChange('IDLE', null);
    }
  }

  public returnToIdle(): void {
    this.satelliteQueue = [];
    this.pendingCoreSpeakCbs = [];
    this.pendingTransit = null;
    this.answerStaged = false;
    this.callbacks.onPreSpeakImplosion?.(0);
    if (this.manualOverride) {
      this.recomputeGear();
      return;
    }
    if (this.currentTarget !== 'IDLE') {
      this.currentTarget = 'IDLE';
      this.currentZone = null;
      this.dwellElapsedSec = 0;
      this.postTextHoldElapsedSec = 0;
      this.activeCustomMinDwell = undefined;
      this.recomputeGear();
      this.callbacks.onTargetChange('IDLE', null);
    } else {
      this.recomputeGear();
    }
  }

  public reengageAutoDirector(): void {
    this.manualOverride = false;
    this.manualOrbitOrWheelUsed = false;
    this.manualFocusNode = null;
    this.pendingTransit = null;
    this.currentTarget = 'IDLE';
    this.currentZone = null;
    this.dwellElapsedSec = 0;
    this.postTextHoldElapsedSec = 0;
    this.callbacks.onPreSpeakImplosion?.(0);
    this.recomputeGear();
    this.callbacks.onTargetChange('IDLE', null);
  }

  public focusManualSatellite(
    nodeId: OrbitalNodeId,
    dockSide: 'left' | 'right',
    zone?: PodZone
  ): void {
    const resolvedZone = this.resolveNodeZone(
      nodeId,
      zone ?? (dockSide === 'left' ? 'left-upper' : 'right-upper')
    );
    const resolvedDockSide: 'left' | 'right' = resolvedZone.startsWith('left') ? 'left' : 'right';
    const transitCbs =
      this.pendingTransit?.target === 'CORE_SPEAK' && this.pendingTransit.coreSpeakCbs
        ? this.pendingTransit.coreSpeakCbs
        : [];
    this.pendingTransit = null;
    this.callbacks.onPreSpeakImplosion?.(0);
    const cbs = [...transitCbs, ...this.pendingCoreSpeakCbs.splice(0)];
    this.satelliteQueue = [];
    this.answerStaged = false;
    this.manualOverride = true;
    this.manualOrbitOrWheelUsed = false;
    this.manualFocusNode = nodeId;
    this.currentTarget = nodeId;
    this.currentZone = resolvedZone;
    this.lastSide = resolvedDockSide;
    this.lastBand = resolvedZone.endsWith('upper') ? 'upper' : 'lower';
    this.dwellElapsedSec = 0;
    this.postTextHoldElapsedSec = 0;
    this.recomputeGear();
    this.callbacks.onManualSatelliteFocus(nodeId, resolvedDockSide, this.currentZone);
    for (const cb of cbs) {
      cb();
    }
  }

  public releaseManualSatelliteFocus(): void {
    const hadFocus = this.manualFocusNode !== null;
    this.manualFocusNode = null;
    if (!this.manualOrbitOrWheelUsed) {
      this.manualOverride = false;
      this.currentTarget = 'IDLE';
      this.currentZone = null;
      this.dwellElapsedSec = 0;
      this.postTextHoldElapsedSec = 0;
    }
    this.recomputeGear();
    if (hadFocus) {
      this.callbacks.onManualSatelliteFocus(null, 'right');
    }
  }

  public engageManualOverride(): void {
    const transitCbs =
      this.pendingTransit?.target === 'CORE_SPEAK' && this.pendingTransit.coreSpeakCbs
        ? this.pendingTransit.coreSpeakCbs
        : [];
    this.pendingTransit = null;
    this.callbacks.onPreSpeakImplosion?.(0);
    const cbs = [...transitCbs, ...this.pendingCoreSpeakCbs.splice(0)];
    this.satelliteQueue = [];
    this.answerStaged = false;
    const wasOverridden = this.manualOverride && !this.manualFocusNode;
    this.manualOverride = true;
    this.manualOrbitOrWheelUsed = true;
    this.manualFocusNode = null;
    this.currentTarget = 'IDLE';
    this.currentZone = null;
    this.dwellElapsedSec = 0;
    this.postTextHoldElapsedSec = 0;
    this.recomputeGear();

    if (!wasOverridden) {
      this.callbacks.onManualOverride();
    }

    for (const cb of cbs) {
      cb();
    }
  }

  private recomputeGear(): void {
    const draining = !this.manualOverride && !this.manualFocusNode && this.hasActiveSatelliteDrain();
    const nextGear: PacingGear = !draining
      ? 'IDLE'
      : this.answerStaged
        ? 'STATE_B'
        : 'STATE_A';
    if (nextGear !== this.currentGear) {
      this.currentGear = nextGear;
      const mult = nextGear === 'STATE_B' ? STATE_B_MULTIPLIER : 1.0;
      this.callbacks.onGearChange(nextGear, mult);
    }
  }

  public tick(dt: number): void {
    if (this.manualOverride || this.manualFocusNode) return;
    const clampedDt = Math.min(dt, 0.05);

    if (this.pendingTransit !== null) {
      this.pendingTransit.elapsedSec += clampedDt;
      if (this.pendingTransit.target === 'CORE_SPEAK') {
        const u = Math.min(1, this.pendingTransit.elapsedSec / Math.max(0.05, this.pendingTransit.leadSec));
        this.callbacks.onPreSpeakImplosion?.(Math.sin(u * Math.PI * 0.5));
      }

      if (this.pendingTransit.elapsedSec >= this.pendingTransit.leadSec) {
        const tr = this.pendingTransit;
        this.pendingTransit = null;
        this.currentTarget = tr.target;
        this.currentZone = tr.zone;
        this.dwellElapsedSec = 0;
        this.postTextHoldElapsedSec = 0;
        this.activeCustomMinDwell = this.normalizeStageWindow(
          tr.minDwellSec ?? this.nextOrganicStageWindow()
        );
        if (tr.target === 'CORE_SPEAK') {
          this.callbacks.onPreSpeakImplosion?.(0);
          this.answerStaged = false;
          this.recomputeGear();
          this.callbacks.onTargetChange('CORE_SPEAK', null);
          for (const cb of tr.coreSpeakCbs ?? []) {
            cb();
          }
        } else {
          this.recomputeGear();
          tr.onEnter?.();
          this.callbacks.onTargetChange(
            tr.target,
            tr.zone,
            tr.microText,
            tr.profile,
            this.activeCustomMinDwell
          );
        }
      }
      return;
    }

    if (this.currentTarget !== 'IDLE' && this.currentTarget !== 'CORE_SPEAK') {
      this.dwellElapsedSec += clampedDt;
      if (this.callbacks.isTargetTextDone(this.currentTarget)) {
        this.postTextHoldElapsedSec += clampedDt;
      } else {
        this.postTextHoldElapsedSec = 0;
      }
    }
    this.tryAdvanceQueue();
  }

  private tryAdvanceQueue(): void {
    if (this.manualOverride || this.manualFocusNode || this.pendingTransit !== null) return;
    if (this.satelliteQueue.length === 0 && this.pendingCoreSpeakCbs.length === 0) return;

    const isSatelliteActive =
      this.currentTarget !== 'IDLE' && this.currentTarget !== 'CORE_SPEAK';

    if (isSatelliteActive) {
      const configuredMinDwell = this.activeCustomMinDwell ?? 3.4;
      const clampedMinDwell = Math.max(
        ACTIVE_PHASE_MIN_DWELL_SEC,
        Math.min(4.2, configuredMinDwell)
      );
      const effectiveMinDwell =
        this.answerStaged && this.satelliteQueue.length > 0
          ? ACTIVE_PHASE_MIN_DWELL_SEC
          : clampedMinDwell;
      const reqPostHold =
        this.currentTarget === 'ARTIFACT_BAY'
          ? ARTIFACT_POST_HOLD_SEC
          : this.answerStaged
            ? STATE_B_POST_HOLD_SEC
            : STATE_A_POST_HOLD_SEC;
      const textDone = this.callbacks.isTargetTextDone(this.currentTarget as OrbitalNodeId);
      if (
        !textDone ||
        this.dwellElapsedSec < effectiveMinDwell ||
        this.postTextHoldElapsedSec < reqPostHold
      ) {
        return;
      }
    }

    if (this.satelliteQueue.length > 0) {
      const next = this.satelliteQueue.shift()!;
      const nextZone = this.resolveNodeZone(next.nodeId);
      this.lastSide = nextZone.startsWith('left') ? 'left' : 'right';
      this.lastBand = nextZone.endsWith('upper') ? 'upper' : 'lower';
      this.callbacks.onSignalDispatch?.(this.currentTarget, next.nodeId);
      this.pendingTransit = {
        target: next.nodeId,
        zone: nextZone,
        microText: next.microText,
        profile: next.profile,
        minDwellSec: this.normalizeStageWindow(
          next.minDwellSec ?? this.nextOrganicStageWindow()
        ),
        onEnter: next.onEnter,
        elapsedSec: 0,
        leadSec: this.answerStaged ? STATE_B_TRANSIT_LEAD_SEC : STATE_A_TRANSIT_LEAD_SEC
      };
      this.recomputeGear();
      return;
    }

    if (this.pendingCoreSpeakCbs.length > 0) {
      const cbs = this.pendingCoreSpeakCbs.splice(0);
      this.callbacks.onSignalDispatch?.(this.currentTarget, 'CORE_SPEAK');
      this.pendingTransit = {
        target: 'CORE_SPEAK',
        zone: null,
        coreSpeakCbs: cbs,
        elapsedSec: 0,
        leadSec: CORE_SPEAK_IMPLOSION_LEAD_SEC
      };
      this.recomputeGear();
    }
  }
}
