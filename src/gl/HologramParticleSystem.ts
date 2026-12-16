import * as THREE from 'three';
import type {
  GfxMode,
  HologramDiagnosticsSnapshot,
  HologramMode,
  ThemeId
} from '../types/protocol';
import { HOLOGRAM_PARTICLE_FRAG, HOLOGRAM_PARTICLE_VERT } from './hologram-shaders';

export const HOLOGRAM_POOL_OVERDRIVE = 26000;
export const HOLOGRAM_POOL_ECO = 15000;

export interface HologramUpdateParams {
  dt: number;
  elapsedTime: number;
  bootScale: number;
  audioLevel: number;
  vocalPulse: number;
  stateBOverdrive: number;
  rackFocus: number;
  coreReadoutActive: number;
  pointer3D: THREE.Vector3;
  primaryColor: THREE.Color;
  cognitionColor: THREE.Color;
  accentColor: THREE.Color;
  theme: ThemeId;
  kineticSpinVel: number;
  kineticTiltVelX: number;
  kineticTiltVelY: number;
  handSpinVelY?: number;
  handSpinVelX?: number;
  handExplode?: number;
  handScale?: number;
  handViewLocked?: boolean;
  autoSpinScale?: number;
}

/**
 * Single pre-allocated, GPU-resident shape-shifting particle pool.
 * Zero per-frame buffer allocations; reuses dual `aPosA` / `aPosB` `Float32Array`
 * buffers via `BufferAttribute.needsUpdate` and adjusts draw range cleanly across `OVERDRIVE` / `ECO`.
 */
export class HologramParticleSystem {
  public readonly points: THREE.Points;

  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  private readonly posABuffer: Float32Array;
  private readonly posBBuffer: Float32Array;
  private readonly layerPairBuffer: Float32Array;
  private readonly seedBuffer: Float32Array;

  private readonly posAAttr: THREE.BufferAttribute;
  private readonly posBAttr: THREE.BufferAttribute;
  private readonly layerPairAttr: THREE.BufferAttribute;

  // Cached compact Sovereign Core shell used for seamless Core -> Hologram -> Core handoffs
  private readonly coreShellPositions: Float32Array;
  private readonly coreShellLayers: Float32Array;

  private gfxMode: GfxMode = 'OVERDRIVE';
  private active = false;
  private dissolvingToCore = false;
  private currentMode: HologramMode | 'idle' = 'idle';
  private currentLabel = 'SOVEREIGN CORE';
  private morphProgress = 1.0;
  private morphDurationSec = 1.55;
  private visibility = 0.0;
  private coreHandoffPresence = 0.0;

  constructor(initialDpr: number) {
    const capacity = HOLOGRAM_POOL_OVERDRIVE;
    this.posABuffer = new Float32Array(capacity * 3);
    this.posBBuffer = new Float32Array(capacity * 3);
    this.layerPairBuffer = new Float32Array(capacity * 2);
    this.seedBuffer = new Float32Array(capacity * 4);
    this.coreShellPositions = new Float32Array(capacity * 3);
    this.coreShellLayers = new Float32Array(capacity);

    this.populateCoreShellAndSeeds();
    this.posABuffer.set(this.coreShellPositions);
    this.posBBuffer.set(this.coreShellPositions);
    for (let i = 0; i < capacity; i++) {
      this.layerPairBuffer[i * 2] = this.coreShellLayers[i];
      this.layerPairBuffer[i * 2 + 1] = this.coreShellLayers[i];
    }

    this.posAAttr = new THREE.BufferAttribute(this.posABuffer, 3);
    this.posAAttr.setUsage(THREE.DynamicDrawUsage);
    this.posBAttr = new THREE.BufferAttribute(this.posBBuffer, 3);
    this.posBAttr.setUsage(THREE.DynamicDrawUsage);
    this.layerPairAttr = new THREE.BufferAttribute(this.layerPairBuffer, 2);
    this.layerPairAttr.setUsage(THREE.DynamicDrawUsage);
    const seedAttr = new THREE.BufferAttribute(this.seedBuffer, 4);

    this.geometry = new THREE.BufferGeometry();
    // Share posAAttr as `position` so Three.js binds a single VBO with zero duplicate GPU memory
    this.geometry.setAttribute('position', this.posAAttr);
    this.geometry.setAttribute('aPosA', this.posAAttr);
    this.geometry.setAttribute('aPosB', this.posBAttr);
    this.geometry.setAttribute('aLayerPair', this.layerPairAttr);
    this.geometry.setAttribute('aSeed', seedAttr);
    this.geometry.setDrawRange(0, HOLOGRAM_POOL_OVERDRIVE);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uMorphProgress: { value: 1 },
        uVisibility: { value: 0 },
        uPixelRatio: { value: initialDpr },
        uBootScale: { value: 1 },
        uAudioLevel: { value: 0 },
        uVocalPulse: { value: 0 },
        uStateBOverdrive: { value: 0 },
        uRackFocus: { value: 0 },
        uCoreReadoutActive: { value: 0 },
        uPointer3D: { value: new THREE.Vector3() },
        uDissolveMode: { value: 0 },
        uExplode: { value: 0 },
        uHandScale: { value: 1 },
        uColorPrimary: { value: new THREE.Color('#00F0FF') },
        uColorCognition: { value: new THREE.Color('#38BDF8') },
        uColorAccent: { value: new THREE.Color('#22D3EE') },
        uClassroomBoost: { value: 0 },
        uDoomsdayBoost: { value: 0 }
      },
      vertexShader: HOLOGRAM_PARTICLE_VERT,
      fragmentShader: HOLOGRAM_PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    this.points.renderOrder = 3;
  }

  private populateCoreShellAndSeeds(): void {
    const n = HOLOGRAM_POOL_OVERDRIVE;
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    let state = 0x51a7f2c3;
    const nextRand = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };

    for (let i = 0; i < n; i++) {
      const y = 1 - (i / Math.max(1, n - 1)) * 2;
      const rUnit = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * i;
      const shellMix = nextRand();
      const radius = shellMix < 0.55 ? 0.58 + nextRand() * 0.24 : 0.82 + nextRand() * 0.36;

      this.coreShellPositions[i * 3] = Math.cos(theta) * rUnit * radius;
      this.coreShellPositions[i * 3 + 1] = y * radius;
      this.coreShellPositions[i * 3 + 2] = Math.sin(theta) * rUnit * radius;
      this.coreShellLayers[i] = Math.min(1, Math.max(0, (radius - 0.56) / 0.64));

      const sIdx = i * 4;
      this.seedBuffer[sIdx] = nextRand(); // Curl noise seed
      this.seedBuffer[sIdx + 1] = Math.pow(nextRand(), 1.45); // Crisp weighted size distribution
      this.seedBuffer[sIdx + 2] = nextRand(); // Stagger phase for organic peel wave
      this.seedBuffer[sIdx + 3] = nextRand(); // Radial curl amplitude variation
    }
  }

  public getActivePoolCount(): number {
    return this.gfxMode === 'ECO' ? HOLOGRAM_POOL_ECO : HOLOGRAM_POOL_OVERDRIVE;
  }

  public setGfxMode(mode: GfxMode, dpr: number): void {
    this.gfxMode = mode;
    this.geometry.setDrawRange(0, this.getActivePoolCount());
    (this.material.uniforms.uPixelRatio.value as number) = dpr;
  }

  public setPixelRatio(dpr: number): void {
    (this.material.uniforms.uPixelRatio.value as number) = dpr;
  }

  public isActive(): boolean {
    return this.active;
  }

  public getCoreHandoffPresence(): number {
    return this.coreHandoffPresence;
  }

  /**
   * Snapshots the currently displayed interpolated particle positions into `posABuffer` in-place
   * so mid-transition re-morphs or resets never pop visually and allocate zero memory.
   */
  private snapshotCurrentPositionsIntoPosA(): void {
    const cap = HOLOGRAM_POOL_OVERDRIVE;
    const rawP = this.morphProgress;
    for (let i = 0; i < cap; i++) {
      const stagger = this.seedBuffer[i * 4 + 2] * 0.22;
      const localT = Math.max(0, Math.min(1, rawP * 1.22 - stagger));
      const easeT = localT * localT * (3 - 2 * localT);
      const invT = 1 - easeT;

      const idx3 = i * 3;
      this.posABuffer[idx3] = this.posABuffer[idx3] * invT + this.posBBuffer[idx3] * easeT;
      this.posABuffer[idx3 + 1] =
        this.posABuffer[idx3 + 1] * invT + this.posBBuffer[idx3 + 1] * easeT;
      this.posABuffer[idx3 + 2] =
        this.posABuffer[idx3 + 2] * invT + this.posBBuffer[idx3 + 2] * easeT;

      const idx2 = i * 2;
      this.layerPairBuffer[idx2] =
        this.layerPairBuffer[idx2] * invT + this.layerPairBuffer[idx2 + 1] * easeT;
    }
  }

  /**
   * Uploads target positions & layers into the pre-allocated `aPosB` buffer (tiling safely
   * across full OVERDRIVE capacity if generated on ECO so live GFX switches stay complete).
   */
  public morphToPointCloud(params: {
    positions: Float32Array;
    layers: Float32Array;
    mode: Exclude<HologramMode, 'reset'>;
    label: string;
    durationSec?: number;
  }): void {
    const srcCount = Math.min(
      Math.floor(params.positions.length / 3),
      params.layers.length
    );
    if (srcCount <= 0) return;

    if (this.visibility > 0.04) {
      this.snapshotCurrentPositionsIntoPosA();
    } else {
      this.posABuffer.set(this.coreShellPositions);
      for (let i = 0; i < HOLOGRAM_POOL_OVERDRIVE; i++) {
        this.layerPairBuffer[i * 2] = this.coreShellLayers[i];
      }
      // Reset gentle viewing orientation when spawning fresh from Sovereign Core
      this.points.rotation.set(0.08, 0, 0);
    }

    const cap = HOLOGRAM_POOL_OVERDRIVE;
    for (let i = 0; i < cap; i++) {
      const s = i % srcCount;
      const dst3 = i * 3;
      const src3 = s * 3;
      this.posBBuffer[dst3] = params.positions[src3];
      this.posBBuffer[dst3 + 1] = params.positions[src3 + 1];
      this.posBBuffer[dst3 + 2] = params.positions[src3 + 2];
      this.layerPairBuffer[i * 2 + 1] = params.layers[s];
    }

    this.posAAttr.needsUpdate = true;
    this.posBAttr.needsUpdate = true;
    this.layerPairAttr.needsUpdate = true;

    this.active = true;
    this.dissolvingToCore = false;
    this.currentMode = params.mode;
    this.currentLabel = params.label;
    this.morphProgress = 0.0;
    this.morphDurationSec = Math.max(0.65, Math.min(2.6, params.durationSec ?? 1.65));
    this.points.visible = true;
  }

  public resetToSovereignCore(): boolean {
    if (!this.active && !this.dissolvingToCore && this.visibility <= 0.004) {
      return false;
    }

    this.snapshotCurrentPositionsIntoPosA();
    this.posBBuffer.set(this.coreShellPositions);
    for (let i = 0; i < HOLOGRAM_POOL_OVERDRIVE; i++) {
      this.layerPairBuffer[i * 2 + 1] = this.coreShellLayers[i];
    }

    this.posAAttr.needsUpdate = true;
    this.posBAttr.needsUpdate = true;
    this.layerPairAttr.needsUpdate = true;

    this.active = false;
    this.dissolvingToCore = true;
    this.currentMode = 'idle';
    this.currentLabel = 'SOVEREIGN CORE';
    this.morphProgress = 0.0;
    this.morphDurationSec = 1.15;
    return true;
  }

  public update(params: HologramUpdateParams): void {
    const dt = Math.min(0.05, Math.max(0.0001, params.dt));

    // Smooth non-destructive Sovereign Core handoff presence
    const targetPresence = this.active ? 1.0 : 0.0;
    const presenceRate = this.active
      ? 1 - Math.exp(-5.4 * dt)
      : 1 - Math.exp(-4.6 * dt);
    this.coreHandoffPresence += (targetPresence - this.coreHandoffPresence) * presenceRate;
    if (this.coreHandoffPresence < 0.002 && !this.active) {
      this.coreHandoffPresence = 0;
    } else if (this.coreHandoffPresence > 0.998 && this.active) {
      this.coreHandoffPresence = 1;
    }

    if (!this.active && !this.dissolvingToCore && this.visibility <= 0.002) {
      this.visibility = 0;
      this.points.visible = false;
      return;
    }

    if (this.morphProgress < 1.0) {
      this.morphProgress = Math.min(1.0, this.morphProgress + dt / this.morphDurationSec);
    }

    if (this.active) {
      this.visibility = Math.min(1.0, this.visibility + dt * 4.5);
    } else if (this.dissolvingToCore) {
      // Fade hologram out smoothly during the final 35% of convergence back into Sovereign Core
      const fadeOut = 1.0 - THREE.MathUtils.smoothstep(this.morphProgress, 0.55, 1.0);
      this.visibility = Math.min(this.visibility, fadeOut);
      if (this.morphProgress >= 1.0 || this.visibility <= 0.003) {
        this.dissolvingToCore = false;
        this.visibility = 0;
        this.morphProgress = 0;
        this.points.visible = false;
        return;
      }
    }

    this.points.visible = this.visibility > 0.002;

    // Gentle living exhibition rotation + inherit Core kinetic flywheel inertia + 60fps hand spin
    const viewLocked = Boolean(params.handViewLocked);
    const autoSpinScale = THREE.MathUtils.clamp(params.autoSpinScale ?? 1.0, 0, 1);
    const baseSpinY = viewLocked ? 0 : (this.currentMode === 'svg' ? 0.24 : 0.34) * autoSpinScale;
    const handSpinY = viewLocked ? 0 : (params.handSpinVelY ?? 0);
    const handSpinX = viewLocked ? 0 : (params.handSpinVelX ?? 0);
    this.points.rotation.y += dt * (baseSpinY + params.kineticSpinVel * 0.62 + handSpinY);
    if (this.currentMode === 'svg') {
      // Keep 2.5D emblems mostly front-readable with subtle floating nod
      if (!viewLocked) {
        if (autoSpinScale > 0.05) {
          const targetPitch = Math.sin(params.elapsedTime * 0.65) * 0.10 * autoSpinScale;
          this.points.rotation.x += (targetPitch - this.points.rotation.x) * (1 - Math.exp(-3.5 * dt));
        }
        this.points.rotation.x += dt * (params.kineticTiltVelX * 0.32 + handSpinX * 0.55);
      }
    } else {
      const ambientPitch = viewLocked ? 0 : 0.065 * autoSpinScale;
      this.points.rotation.x +=
        dt * (ambientPitch + params.kineticTiltVelX * 0.42 + handSpinX * 0.65);
      if (!viewLocked) {
        this.points.rotation.z += dt * params.kineticTiltVelY * 0.16;
      }
    }

    const u = this.material.uniforms;
    (u.uTime.value as number) = params.elapsedTime;
    (u.uMorphProgress.value as number) = this.morphProgress;
    (u.uVisibility.value as number) = this.visibility;
    (u.uBootScale.value as number) = params.bootScale;
    (u.uAudioLevel.value as number) = params.audioLevel;
    (u.uVocalPulse.value as number) = params.vocalPulse;
    (u.uStateBOverdrive.value as number) = params.stateBOverdrive;
    (u.uRackFocus.value as number) = params.rackFocus;
    (u.uCoreReadoutActive.value as number) = params.coreReadoutActive;
    (u.uPointer3D.value as THREE.Vector3).copy(params.pointer3D);
    (u.uDissolveMode.value as number) = this.dissolvingToCore ? 1.0 : 0.0;
    (u.uExplode.value as number) = THREE.MathUtils.clamp(params.handExplode ?? 0, 0, 0.85);
    (u.uHandScale.value as number) = THREE.MathUtils.clamp(params.handScale ?? 1, 0.55, 1.85);
    (u.uColorPrimary.value as THREE.Color).copy(params.primaryColor);
    (u.uColorCognition.value as THREE.Color).copy(params.cognitionColor);
    (u.uColorAccent.value as THREE.Color).copy(params.accentColor);
    (u.uClassroomBoost.value as number) = params.theme === 'CLASSROOM' ? 1.0 : 0.0;
    (u.uDoomsdayBoost.value as number) = params.theme === 'DOOMSDAY' ? 1.0 : 0.0;
  }

  public getDiagnostics(): HologramDiagnosticsSnapshot {
    return {
      active: this.active,
      mode: this.active ? this.currentMode : 'idle',
      label: this.active ? this.currentLabel : 'SOVEREIGN CORE',
      particleCount: this.getActivePoolCount(),
      morphProgress: Number((this.active || this.dissolvingToCore ? this.morphProgress : 0).toFixed(3))
    };
  }

  public dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
