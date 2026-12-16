import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { OrbitalNodeId } from '../types/protocol';
import {
  CORE_ARCHITECTURE_SPECS,
  CORE_KINETIC_BOUNDS,
  SATELLITE_ENVELOPE_SPECS,
  SATELLITE_INSTRUMENT_REGISTRY,
  buildAstrolabeArmillaryGeometries,
  buildAstrolabeRingGeometries,
  buildMachinedIrisRingGeometries,
  buildSatelliteInstrumentGeometries,
  buildSonarSweepShellGeometry,
  computeGeometryBoundingRadius,
  resolveSatelliteInstrumentSpec
} from '../gl/sovereign-geometry';

const ALL_ORBITAL_NODES: OrbitalNodeId[] = [
  'COGNITION',
  'AGENT_OPS',
  'ARTIFACT_BAY',
  'MEMORY',
  'TELEMETRY'
];

function assertFiniteGeometry(geom: THREE.BufferGeometry, requireNormals: boolean): void {
  const pos = geom.getAttribute('position');
  expect(pos).toBeDefined();
  expect(pos.count).toBeGreaterThan(0);
  for (let i = 0; i < pos.array.length; i++) {
    expect(Number.isFinite(pos.array[i])).toBe(true);
  }
  if (requireNormals) {
    const norm = geom.getAttribute('normal');
    expect(norm).toBeDefined();
    expect(norm.count).toBe(pos.count);
    for (let i = 0; i < norm.array.length; i++) {
      expect(Number.isFinite(norm.array[i])).toBe(true);
    }
  }
}

function computeCentroidOffset(geom: THREE.BufferGeometry): number {
  const pos = geom.getAttribute('position');
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (let i = 0; i < pos.count; i++) {
    sx += pos.getX(i);
    sy += pos.getY(i);
    sz += pos.getZ(i);
  }
  const n = Math.max(1, pos.count);
  return Math.hypot(sx / n, sy / n, sz / n);
}

/**
 * Mirrors the exact GPU hinge rotation in `IRIS_BLADE_SOLID_VERT` / `IRIS_BLADE_LINE_VERT`
 * to verify radial bounds across the entire live aperture sweep.
 */
function computeArticulatedRadialRange(
  geom: THREE.BufferGeometry,
  apertureAngleRad: number
): { minR: number; maxR: number } {
  const pos = geom.getAttribute('position');
  const pivot = geom.getAttribute('aBladePivot');
  expect(pivot).toBeDefined();
  expect(pivot.count).toBe(pos.count);

  const ang = -apertureAngleRad;
  const c = Math.cos(ang);
  const s = Math.sin(ang);

  let minR = Infinity;
  let maxR = 0;
  for (let i = 0; i < pos.count; i++) {
    const px = pivot.getX(i);
    const py = pivot.getY(i);
    const pz = pivot.getZ(i);
    const rx = pos.getX(i) - px;
    const ry = pos.getY(i) - py;
    const rz = pos.getZ(i) - pz;

    const dx = px + (rx * c - ry * s);
    const dy = py + (rx * s + ry * c);
    const dz = pz + rz;

    const r = Math.hypot(dx, dy, dz);
    if (r < minR) minR = r;
    if (r > maxR) maxR = r;
  }
  return { minR, maxR };
}

describe('Sovereign Core (Machined Iris & Astrolabe) procedural geometry contracts', () => {
  it('builds concentric GPU-articulated 12-blade iris rings with strict non-overlapping clearance across full aperture sweep', () => {
    const inner = buildMachinedIrisRingGeometries({
      bladeCount: CORE_ARCHITECTURE_SPECS.irisBladeCount,
      ...CORE_ARCHITECTURE_SPECS.irisInner
    });
    const outer = buildMachinedIrisRingGeometries({
      bladeCount: CORE_ARCHITECTURE_SPECS.irisBladeCount,
      ...CORE_ARCHITECTURE_SPECS.irisOuter
    });

    assertFiniteGeometry(inner.solidGeom, true);
    assertFiniteGeometry(inner.lineGeom, false);
    assertFiniteGeometry(outer.solidGeom, true);
    assertFiniteGeometry(outer.lineGeom, false);

    // Both solid and edge geometries must expose lockstep GPU pivot + metadata attributes
    for (const layer of [inner, outer]) {
      expect(layer.solidGeom.getAttribute('aBladePivot')?.count).toBe(
        layer.solidGeom.getAttribute('position').count
      );
      expect(layer.solidGeom.getAttribute('aBladeMeta')?.count).toBe(
        layer.solidGeom.getAttribute('position').count
      );
      expect(layer.lineGeom.getAttribute('aBladePivot')?.count).toBe(
        layer.lineGeom.getAttribute('position').count
      );
      expect(layer.lineGeom.getAttribute('aBladeMeta')?.count).toBe(
        layer.lineGeom.getAttribute('position').count
      );
    }

    // Verify zero intersection across full live aperture sweep [-0.042, +0.088] rad
    const sweepAngles = [-0.042, 0.0, 0.045, 0.088];
    for (const angle of sweepAngles) {
      const innerRange = computeArticulatedRadialRange(inner.solidGeom, angle);
      const outerRange = computeArticulatedRadialRange(outer.solidGeom, angle);

      // Inner iris clears Reactor Heart (r = 0.56) and stays inside Outer iris inner boundary
      expect(innerRange.minR).toBeGreaterThan(CORE_ARCHITECTURE_SPECS.heartRadius + 0.008);
      expect(innerRange.maxR).toBeLessThan(outerRange.minR - 0.012);

      // Outer iris clears voice-ribbon / armillary inner boundary
      expect(outerRange.maxR).toBeLessThan(CORE_ARCHITECTURE_SPECS.armillaryRadius - 0.06);
    }

    // Compact triangle budget guard (both 12-blade rings stay lightweight for 60fps ECO + OVERDRIVE)
    const innerTris = inner.solidGeom.getAttribute('position').count / 3;
    const outerTris = outer.solidGeom.getAttribute('position').count / 3;
    expect(innerTris).toBeLessThanOrEqual(480);
    expect(outerTris).toBeLessThanOrEqual(480);

    inner.solidGeom.dispose();
    inner.lineGeom.dispose();
    outer.solidGeom.dispose();
    outer.lineGeom.dispose();
  });

  it('builds precision armillary cage and 3 calibrated astrolabe rings strictly inside camera avoidance and core envelope', () => {
    const armillary = buildAstrolabeArmillaryGeometries();
    assertFiniteGeometry(armillary.solidGeom, true);
    assertFiniteGeometry(armillary.lineGeom, false);

    const armillaryMaxR = Math.max(
      computeGeometryBoundingRadius(armillary.solidGeom),
      computeGeometryBoundingRadius(armillary.lineGeom)
    );
    expect(armillaryMaxR).toBeGreaterThan(0.80);
    expect(armillaryMaxR).toBeLessThan(0.92);

    const ringIndices: Array<0 | 1 | 2> = [0, 1, 2];
    let prevMaxR = armillaryMaxR;
    let totalRingTris = 0;

    for (const idx of ringIndices) {
      const ring = buildAstrolabeRingGeometries(idx);
      assertFiniteGeometry(ring.solidGeom, true);
      assertFiniteGeometry(ring.lineGeom, false);

      const solidR = computeGeometryBoundingRadius(ring.solidGeom);
      const lineR = computeGeometryBoundingRadius(ring.lineGeom);
      const maxR = Math.max(solidR, lineR);

      expect(maxR).toBeGreaterThan(prevMaxR + 0.08);
      expect(maxR).toBeLessThanOrEqual(CORE_ARCHITECTURE_SPECS.maxCoreAssemblyRadius);
      prevMaxR = maxR;
      totalRingTris += ring.solidGeom.getAttribute('position').count / 3;

      ring.solidGeom.dispose();
      ring.lineGeom.dispose();
    }

    // Ensure total astrolabe solid triangles stay far below the legacy 4,608-tri torus rings
    expect(totalRingTris).toBeLessThan(1800);

    armillary.solidGeom.dispose();
    armillary.lineGeom.dispose();
  });

  it('builds a lightweight unit Sonar Sweep shell and enforces CORE_KINETIC_BOUNDS iris aperture clearance', () => {
    const sonarGeom = buildSonarSweepShellGeometry();
    assertFiniteGeometry(sonarGeom, true);

    const maxR = computeGeometryBoundingRadius(sonarGeom);
    expect(maxR).toBeCloseTo(1.0, 2);
    const tris = sonarGeom.index
      ? sonarGeom.index.count / 3
      : sonarGeom.getAttribute('position').count / 3;
    expect(tris).toBeLessThanOrEqual(2600);
    sonarGeom.dispose();

    const inner = buildMachinedIrisRingGeometries({
      bladeCount: CORE_ARCHITECTURE_SPECS.irisBladeCount,
      ...CORE_ARCHITECTURE_SPECS.irisInner
    });
    const outer = buildMachinedIrisRingGeometries({
      bladeCount: CORE_ARCHITECTURE_SPECS.irisBladeCount,
      ...CORE_ARCHITECTURE_SPECS.irisOuter
    });

    for (const boundAngle of [
      CORE_KINETIC_BOUNDS.irisMinApertureRad,
      CORE_KINETIC_BOUNDS.irisMaxApertureRad
    ]) {
      const innerRange = computeArticulatedRadialRange(inner.solidGeom, boundAngle);
      const outerRange = computeArticulatedRadialRange(outer.solidGeom, boundAngle);
      expect(innerRange.minR).toBeGreaterThan(CORE_ARCHITECTURE_SPECS.heartRadius + 0.008);
      expect(innerRange.maxR).toBeLessThan(outerRange.minR - 0.012);
    }

    expect(CORE_KINETIC_BOUNDS.innerCoreHitRadius).toBeLessThan(
      CORE_KINETIC_BOUNDS.fullCoreHitRadius
    );
    inner.solidGeom.dispose();
    inner.lineGeom.dispose();
    outer.solidGeom.dispose();
    outer.lineGeom.dispose();
  });
});

describe('5 distinct precision 3D satellite instruments', () => {
  it('maps every OrbitalNodeId deterministically to 5 unique mechanical instrument kinds & silhouettes', () => {
    const kinds = new Set<string>();
    const codeNames = new Set<string>();
    const geometrySignatures = new Set<string>();

    for (const nodeId of ALL_ORBITAL_NODES) {
      const spec = resolveSatelliteInstrumentSpec(nodeId);
      expect(spec).toEqual(SATELLITE_INSTRUMENT_REGISTRY[nodeId]);
      kinds.add(spec.kind);
      codeNames.add(spec.codeName);

      const built = buildSatelliteInstrumentGeometries(nodeId);
      const sig = [
        built.chassisGeom.getAttribute('position').count,
        built.edgeGeom.getAttribute('position').count,
        built.corePipGeom.getAttribute('position').count,
        built.innerMechGeom.getAttribute('position').count,
        built.outerMechGeom.getAttribute('position').count
      ].join(':');
      geometrySignatures.add(sig);

      built.chassisGeom.dispose();
      built.edgeGeom.dispose();
      built.corePipGeom.dispose();
      built.innerMechGeom.dispose();
      built.outerMechGeom.dispose();
    }

    expect(kinds.size).toBe(5);
    expect(codeNames.size).toBe(5);
    expect(geometrySignatures.size).toBe(5);
  });

  it('keeps all 5 instruments centered, watertight, within macro reticle bounds, and safe from camera.near clipping', () => {
    const cameraNear = 0.1;
    const minSuperZoomSatViewZ = 0.28;

    for (const nodeId of ALL_ORBITAL_NODES) {
      const built = buildSatelliteInstrumentGeometries(nodeId);

      assertFiniteGeometry(built.chassisGeom, true);
      assertFiniteGeometry(built.edgeGeom, false);
      assertFiniteGeometry(built.corePipGeom, true);
      assertFiniteGeometry(built.innerMechGeom, false);
      assertFiniteGeometry(built.outerMechGeom, false);

      const chassisR = computeGeometryBoundingRadius(built.chassisGeom);
      const edgeR = computeGeometryBoundingRadius(built.edgeGeom);
      const pipR = computeGeometryBoundingRadius(built.corePipGeom);
      const innerR = computeGeometryBoundingRadius(built.innerMechGeom);
      const outerR = computeGeometryBoundingRadius(built.outerMechGeom);

      // Visible substantial body that fits cleanly inside the inner mechanical ring
      expect(chassisR).toBeGreaterThanOrEqual(0.015);
      expect(chassisR).toBeLessThanOrEqual(SATELLITE_ENVELOPE_SPECS.maxBodyRadius);
      expect(edgeR).toBeLessThanOrEqual(SATELLITE_ENVELOPE_SPECS.maxBodyRadius);
      expect(pipR).toBeLessThanOrEqual(SATELLITE_ENVELOPE_SPECS.maxBodyRadius);

      // Inner and outer counter-rotating sub-mechanics stay strictly inside active reticle lock
      expect(innerR).toBeGreaterThan(0.020);
      expect(innerR).toBeLessThanOrEqual(SATELLITE_ENVELOPE_SPECS.maxInnerMechRadius);
      expect(outerR).toBeGreaterThan(0.028);
      expect(outerR).toBeLessThanOrEqual(SATELLITE_ENVELOPE_SPECS.maxOuterMechRadius);
      expect(outerR).toBeLessThan(SATELLITE_ENVELOPE_SPECS.reticleInnerRadius);

      // Generous clearance from camera.near even at max colossal super-zoom
      const frontmostViewZ = minSuperZoomSatViewZ - outerR;
      expect(frontmostViewZ).toBeGreaterThan(cameraNear + 0.14);

      // Balanced centroid near local (0, 0, 0) so tether anchor and reticle stay dead-center
      expect(computeCentroidOffset(built.chassisGeom)).toBeLessThan(0.0045);
      expect(computeCentroidOffset(built.outerMechGeom)).toBeLessThan(0.0025);

      // Compact vertex/triangle discipline per satellite
      expect(built.chassisGeom.getAttribute('position').count / 3).toBeLessThanOrEqual(360);

      built.chassisGeom.dispose();
      built.edgeGeom.dispose();
      built.corePipGeom.dispose();
      built.innerMechGeom.dispose();
      built.outerMechGeom.dispose();
    }
  });
});
