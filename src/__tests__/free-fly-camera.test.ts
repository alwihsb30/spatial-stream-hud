import { describe, expect, it } from 'vitest';
import { HOLOGRAM_PARTICLE_FRAG, HOLOGRAM_PARTICLE_VERT } from '../gl/hologram-shaders';
import {
  IRIS_BLADE_LINE_FRAG,
  IRIS_BLADE_LINE_VERT,
  SOVEREIGN_CORE_FRAG,
  SOVEREIGN_CORE_VERT
} from '../gl/sovereign-shaders';
import {
  applyDollyThroughStep,
  applyFreeFlyPan,
  clampFreeFlyPitch,
  clampPivotToWorldBounds,
  computeBehindCameraCoreGuard,
  computeFreeFlyBasis,
  computeInteriorAutoSpinScale,
  computeLogDollyDistanceDelta,
  FREE_FLY_BOUNDS
} from '../utils/free-fly-camera';

const CORE_ORIGIN = { x: 0, y: FREE_FLY_BOUNDS.defaultOriginY, z: 0 };

describe('movable-pivot dolly-through free-fly camera math', () => {
  it('computes right-handed orthonormal camera basis across azimuth and elevation', () => {
    for (const [az, el] of [
      [0, 0],
      [Math.PI * 0.35, 0.65],
      [-Math.PI * 0.72, -1.2],
      [Math.PI, 1.42]
    ]) {
      const b = computeFreeFlyBasis(az, el);
      const len = (v: { x: number; y: number; z: number }) => Math.hypot(v.x, v.y, v.z);
      const dot = (
        a: { x: number; y: number; z: number },
        c: { x: number; y: number; z: number }
      ) => a.x * c.x + a.y * c.y + a.z * c.z;

      expect(len(b.forward)).toBeCloseTo(1, 6);
      expect(len(b.right)).toBeCloseTo(1, 6);
      expect(len(b.up)).toBeCloseTo(1, 6);
      expect(len(b.backOffset)).toBeCloseTo(1, 6);
      expect(dot(b.forward, b.right)).toBeCloseTo(0, 6);
      expect(dot(b.forward, b.up)).toBeCloseTo(0, 6);
      expect(dot(b.right, b.up)).toBeCloseTo(0, 6);
      expect(dot(b.forward, b.backOffset)).toBeCloseTo(-1, 6);
    }
  });

  it('shrinks orbit radius cleanly to 0.55 then dollies pivot smoothly through Core origin and out the far side', () => {
    let pivot = { ...CORE_ORIGIN };
    let radius: number = FREE_FLY_BOUNDS.defaultRadius;
    const az = 0;
    const el = 0;

    // Exterior approach: 5.15 -> 1.15 keeps pivot locked at origin
    const approach = applyDollyThroughStep({ pivot, radius, azimuth: az, elevation: el }, -4.0, CORE_ORIGIN);
    expect(approach.radius).toBeCloseTo(1.15, 5);
    expect(approach.translatedForward).toBe(0);
    expect(approach.pivot).toEqual(CORE_ORIGIN);

    // Cross the threshold: remaining 1.60 forward travel moves pivot past origin along -Z (forward)
    const cross = applyDollyThroughStep(
      { pivot: approach.pivot, radius: approach.radius, azimuth: az, elevation: el },
      -2.2,
      CORE_ORIGIN
    );
    expect(cross.radius).toBe(FREE_FLY_BOUNDS.dollyPivotThreshold);
    expect(cross.translatedForward).toBeCloseTo(1.6, 5);
    expect(cross.pivot.z).toBeCloseTo(-1.6, 5);

    // Camera position = pivot + radius * backOffset(0,0,1) -> z = -1.6 + 0.55 = -1.05 (past origin!)
    const basis = computeFreeFlyBasis(az, el);
    const camZ = cross.pivot.z + cross.radius * basis.backOffset.z;
    expect(camZ).toBeCloseTo(-1.05, 5);
    expect(camZ).toBeLessThan(0);

    // Pulling back smoothly increases radius and retreats camera along +Z
    const retreat = applyDollyThroughStep(
      { pivot: cross.pivot, radius: cross.radius, azimuth: az, elevation: el },
      1.2,
      CORE_ORIGIN
    );
    expect(retreat.radius).toBeCloseTo(FREE_FLY_BOUNDS.dollyPivotThreshold + 1.2, 5);
    expect(retreat.translatedForward).toBe(0);
    const camZRetreat = retreat.pivot.z + retreat.radius * basis.backOffset.z;
    expect(camZRetreat).toBeGreaterThan(camZ);
  });

  it('keeps log-zoom dolly active at dollyPivotThreshold so 2-hand spread glides through the interior', () => {
    const inwardStep = computeLogDollyDistanceDelta(FREE_FLY_BOUNDS.dollyPivotThreshold, -0.35);
    const outwardStep = computeLogDollyDistanceDelta(FREE_FLY_BOUNDS.dollyPivotThreshold, 0.35);
    expect(inwardStep).toBeLessThan(-0.1);
    expect(outwardStep).toBeGreaterThan(0.1);

    const res = applyDollyThroughStep(
      {
        pivot: CORE_ORIGIN,
        radius: FREE_FLY_BOUNDS.dollyPivotThreshold,
        azimuth: 0,
        elevation: 0
      },
      inwardStep,
      CORE_ORIGIN
    );
    expect(res.translatedForward).toBeGreaterThan(0.1);
    expect(res.pivot.z).toBeLessThan(-0.1);
  });

  it('pans pivot in camera-relative 3D space, enforces soft world bounds, and clamps pitch safely', () => {
    // At azimuth = pi/2, camera looks along -X so camera-right is -Z and camera-up is +Y
    const panned = applyFreeFlyPan(CORE_ORIGIN, Math.PI * 0.5, 0, 1.0, 0.5, CORE_ORIGIN);
    expect(panned.x).toBeCloseTo(0, 5);
    expect(panned.y).toBeCloseTo(CORE_ORIGIN.y + 0.5, 5);
    expect(panned.z).toBeCloseTo(-1.0, 5);

    // Soft world sphere clamp prevents getting lost far in void
    const farClamped = clampPivotToWorldBounds({ x: 50, y: 0.12, z: 0 }, CORE_ORIGIN);
    expect(
      Math.hypot(
        farClamped.x - CORE_ORIGIN.x,
        farClamped.y - CORE_ORIGIN.y,
        farClamped.z - CORE_ORIGIN.z
      )
    ).toBeCloseTo(FREE_FLY_BOUNDS.maxPivotWorldRadius, 5);

    // Pitch allows steep ±81° looks inside structures while staying strictly below ±pi/2
    expect(clampFreeFlyPitch(1.35)).toBeCloseTo(1.35, 5);
    expect(clampFreeFlyPitch(3.0)).toBe(FREE_FLY_BOUNDS.maxPitchRad);
    expect(clampFreeFlyPitch(-3.0)).toBe(-FREE_FLY_BOUNDS.maxPitchRad);
    expect(FREE_FLY_BOUNDS.maxPitchRad).toBeLessThan(Math.PI * 0.5);
    expect(clampFreeFlyPitch(Number.NaN)).toBe(0);
  });

  it('guards core callout projection when camera flies at or past the core origin', () => {
    const inFront = computeBehindCameraCoreGuard(3.2, 0.2, -0.1, 1440, 900);
    expect(inFront.coreBehind).toBe(false);
    expect(inFront.coreX).toBeCloseTo(864, 3);
    expect(inFront.coreY).toBeCloseTo(495, 3);
    expect(inFront.coreViewZSafe).toBeCloseTo(3.2, 3);

    const behind = computeBehindCameraCoreGuard(-0.4, -12.5, 9.8, 1440, 900);
    expect(behind.coreBehind).toBe(true);
    expect(behind.coreX).toBe(720);
    expect(behind.coreY).toBe(450);
    expect(behind.coreViewZSafe).toBe(0.25);

    const exactOrigin = computeBehindCameraCoreGuard(0.0, Number.NaN, Number.NaN, 1280, 720);
    expect(exactOrigin.coreBehind).toBe(true);
    expect(exactOrigin.coreX).toBe(640);
    expect(exactOrigin.coreY).toBe(360);
  });

  it('halts hologram auto-spin while exploring or inside the structure and restores it outside', () => {
    expect(computeInteriorAutoSpinScale(0.4, false)).toBe(0);
    expect(computeInteriorAutoSpinScale(FREE_FLY_BOUNDS.interiorSpinHaltRadius, false)).toBe(0);
    expect(computeInteriorAutoSpinScale(5.15, true)).toBe(0);

    const mid = computeInteriorAutoSpinScale(2.35, false);
    expect(mid).toBeGreaterThan(0.1);
    expect(mid).toBeLessThan(0.9);
    expect(computeInteriorAutoSpinScale(5.15, false)).toBe(1);
  });
});

describe('interior hologram and Sovereign Core shader contracts', () => {
  it('configures hologram shaders for close interior entry without overdraw blowup', () => {
    expect(HOLOGRAM_PARTICLE_VERT).toContain('max(viewZ, 0.42)');
    expect(HOLOGRAM_PARTICLE_VERT).toContain('clamp(uHandScale, 0.55, 1.85)');
    expect(HOLOGRAM_PARTICLE_FRAG).toContain('smoothstep(0.06, 0.28, vViewZ)');
    expect(HOLOGRAM_PARTICLE_FRAG).toContain('closeCalm');
  });

  it('configures Sovereign Core and iris line shaders for double-sided interior pass-through', () => {
    expect(SOVEREIGN_CORE_VERT).toContain('varying float vViewDistance;');
    expect(SOVEREIGN_CORE_FRAG).toContain('if (!gl_FrontFacing) N = -N;');
    expect(SOVEREIGN_CORE_FRAG).toContain('uniform float uNearPlane;');
    expect(SOVEREIGN_CORE_FRAG).toContain('uniform float uCameraCoreDist;');
    expect(SOVEREIGN_CORE_FRAG).toContain('vViewDistance');

    expect(IRIS_BLADE_LINE_VERT).toContain('varying float vViewDistance;');
    expect(IRIS_BLADE_LINE_FRAG).toContain('uniform float uNearPlane;');
    expect(IRIS_BLADE_LINE_FRAG).toContain('vViewDistance');
  });
});
