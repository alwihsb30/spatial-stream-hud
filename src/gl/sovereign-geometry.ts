import * as THREE from 'three';
import { OrbitalNodeId } from '../types/protocol';

/**
 * Deterministic spatial envelope & architecture constants for the Sovereign Core
 * (Machined Iris & Astrolabe) and the 5 precision 3D satellite instruments.
 * All bounds preserve near-plane clearance (`camera.near = 0.1`), particle exclusion (`r >= 0.65`),
 * voice ribbon clearance (`r_eff >= 0.734`), and macro super-zoom framing (`~35-42%` viewport height).
 */
export const CORE_ARCHITECTURE_SPECS = {
  heartRadius: 0.56,
  heartWidthSegments: 48,
  heartHeightSegments: 48,
  irisBladeCount: 12,
  irisInner: {
    innerRadius: 0.578,
    outerRadius: 0.616,
    hingeRadius: 0.604,
    thickness: 0.011,
    shingleZ: 0.0085,
    maxFlaredRadius: 0.634
  },
  irisOuter: {
    innerRadius: 0.662,
    outerRadius: 0.706,
    hingeRadius: 0.692,
    thickness: 0.013,
    shingleZ: 0.010,
    maxFlaredRadius: 0.726
  },
  armillaryRadius: 0.825,
  astrolabeRadii: [1.02, 1.19, 1.36] as readonly [number, number, number],
  maxCoreAssemblyRadius: 1.43
} as const;

export const CORE_KINETIC_BOUNDS = {
  innerCoreHitRadius: 0.86,
  fullCoreHitRadius: CORE_ARCHITECTURE_SPECS.maxCoreAssemblyRadius,
  irisMinApertureRad: -0.042,
  irisMaxApertureRad: 0.088,
  sonarDatumRadius: 6.4
} as const;

export const SATELLITE_ENVELOPE_SPECS = {
  maxBodyRadius: 0.0215,
  maxInnerMechRadius: 0.0265,
  maxOuterMechRadius: 0.0345,
  reticleInnerRadius: 0.0365,
  reticleOuterRadius: 0.0405
} as const;

export type SatelliteInstrumentKind =
  | 'NEURAL_PRISM'
  | 'TACTICAL_GIMBAL'
  | 'VAULT_LATTICE'
  | 'CHRONOMETER_STACK'
  | 'VERNIER_RADAR';

export interface SatelliteSpinProfile {
  bodyY: number;
  bodyX: number;
  bodyZ: number;
  innerZ: number;
  innerY: number;
  innerX: number;
  outerZ: number;
  outerX: number;
  outerY: number;
  innerTilt: readonly [number, number, number];
  outerTilt: readonly [number, number, number];
}

export interface SatelliteInstrumentSpec {
  nodeId: OrbitalNodeId;
  kind: SatelliteInstrumentKind;
  codeName: string;
  spinProfile: SatelliteSpinProfile;
}

export const SATELLITE_INSTRUMENT_REGISTRY: Record<OrbitalNodeId, SatelliteInstrumentSpec> = {
  COGNITION: {
    nodeId: 'COGNITION',
    kind: 'NEURAL_PRISM',
    codeName: 'NEURAL_PRISM_GYRO',
    spinProfile: {
      bodyY: 1.15,
      bodyX: 0.22,
      bodyZ: 0.08,
      innerZ: 0.92,
      innerY: 0.42,
      innerX: 0.14,
      outerZ: -0.64,
      outerX: 0.34,
      outerY: -0.18,
      innerTilt: [0.62, 0.0, 0.28],
      outerTilt: [-0.52, 0.42, -0.24]
    }
  },
  AGENT_OPS: {
    nodeId: 'AGENT_OPS',
    kind: 'TACTICAL_GIMBAL',
    codeName: 'TACTICAL_RELAY_GIMBAL',
    spinProfile: {
      bodyY: 0.96,
      bodyX: 0.18,
      bodyZ: 0.12,
      innerZ: 1.18,
      innerY: 0.22,
      innerX: -0.15,
      outerZ: -0.78,
      outerX: 0.24,
      outerY: 0.16,
      innerTilt: [0.46, 0.24, -0.18],
      outerTilt: [-0.48, -0.32, 0.22]
    }
  },
  ARTIFACT_BAY: {
    nodeId: 'ARTIFACT_BAY',
    kind: 'VAULT_LATTICE',
    codeName: 'CALIPER_VAULT_LATTICE',
    spinProfile: {
      bodyY: 0.78,
      bodyX: 0.44,
      bodyZ: 0.16,
      innerZ: -0.82,
      innerY: 0.36,
      innerX: 0.18,
      outerZ: 0.52,
      outerX: -0.26,
      outerY: 0.14,
      innerTilt: [0.54, -0.22, 0.32],
      outerTilt: [-0.42, 0.28, -0.34]
    }
  },
  MEMORY: {
    nodeId: 'MEMORY',
    kind: 'CHRONOMETER_STACK',
    codeName: 'CHRONOMETER_VAULT_STACK',
    spinProfile: {
      bodyY: 0.88,
      bodyX: 0.0,
      bodyZ: 0.0,
      innerZ: 0.95,
      innerY: 0.14,
      innerX: 0.08,
      outerZ: -0.58,
      outerX: 0.18,
      outerY: -0.12,
      innerTilt: [1.18, 0.12, 0.24],
      outerTilt: [0.76, -0.28, -0.32]
    }
  },
  TELEMETRY: {
    nodeId: 'TELEMETRY',
    kind: 'VERNIER_RADAR',
    codeName: 'VERNIER_SENSOR_ARRAY',
    spinProfile: {
      bodyY: 0.84,
      bodyX: 0.16,
      bodyZ: 0.28,
      innerZ: 1.05,
      innerY: 0.28,
      innerX: -0.22,
      outerZ: -0.68,
      outerX: 0.26,
      outerY: 0.22,
      innerTilt: [0.58, -0.34, 0.18],
      outerTilt: [-0.54, 0.38, -0.16]
    }
  }
};

export function resolveSatelliteInstrumentSpec(nodeId: OrbitalNodeId): SatelliteInstrumentSpec {
  return SATELLITE_INSTRUMENT_REGISTRY[nodeId];
}

export interface CoreLayerGeometries {
  solidGeom: THREE.BufferGeometry;
  lineGeom: THREE.BufferGeometry;
}

export interface SatelliteInstrumentGeometries {
  spec: SatelliteInstrumentSpec;
  chassisGeom: THREE.BufferGeometry;
  edgeGeom: THREE.BufferGeometry;
  corePipGeom: THREE.BufferGeometry;
  innerMechGeom: THREE.BufferGeometry;
  outerMechGeom: THREE.BufferGeometry;
}

/**
 * Computes exact maximum Euclidean vertex radius from local origin (0, 0, 0).
 */
export function computeGeometryBoundingRadius(geom: THREE.BufferGeometry): number {
  const pos = geom.getAttribute('position');
  if (!pos || pos.count === 0) return 0;
  let maxSq = 0;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const sq = x * x + y * y + z * z;
    if (sq > maxSq) maxSq = sq;
  }
  return Math.sqrt(maxSq);
}

/**
 * Merges multiple BufferGeometries into a single flat-normal non-indexed BufferGeometry
 * (position + normal only) and disposes the temporary input geometries.
 */
export function mergeSolidGeometries(
  parts: THREE.BufferGeometry[],
  disposeInputs = true
): THREE.BufferGeometry {
  const nonIndexedParts: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (const part of parts) {
    const clean = part.index ? part.toNonIndexed() : part.clone();
    clean.computeVertexNormals();
    const pos = clean.getAttribute('position');
    if (pos && pos.count > 0) {
      totalVerts += pos.count;
      nonIndexedParts.push(clean);
    } else {
      clean.dispose();
    }
    if (disposeInputs) {
      part.dispose();
    }
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;

  for (const part of nonIndexedParts) {
    const pos = part.getAttribute('position') as THREE.BufferAttribute;
    const norm = part.getAttribute('normal') as THREE.BufferAttribute;
    positions.set(pos.array as Float32Array, offset);
    normals.set(norm.array as Float32Array, offset);
    offset += pos.count * 3;
    part.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingSphere();
  return merged;
}

function createLineGeometry(verts: number[]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.computeBoundingSphere();
  return g;
}

function pushSeg(
  verts: number[],
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number
): void {
  verts.push(x0, y0, z0, x1, y1, z1);
}

function pushArcXY(
  verts: number[],
  radius: number,
  startAng: number,
  endAng: number,
  segs: number,
  z = 0
): void {
  for (let i = 0; i < segs; i++) {
    const a0 = startAng + (i / segs) * (endAng - startAng);
    const a1 = startAng + ((i + 1) / segs) * (endAng - startAng);
    pushSeg(
      verts,
      Math.cos(a0) * radius,
      Math.sin(a0) * radius,
      z,
      Math.cos(a1) * radius,
      Math.sin(a1) * radius,
      z
    );
  }
}

function pushArcXZ(
  verts: number[],
  radius: number,
  startAng: number,
  endAng: number,
  segs: number,
  y = 0
): void {
  for (let i = 0; i < segs; i++) {
    const a0 = startAng + (i / segs) * (endAng - startAng);
    const a1 = startAng + ((i + 1) / segs) * (endAng - startAng);
    pushSeg(
      verts,
      Math.cos(a0) * radius,
      y,
      Math.sin(a0) * radius,
      Math.cos(a1) * radius,
      y,
      Math.sin(a1) * radius
    );
  }
}

function pushArcYZ(
  verts: number[],
  radius: number,
  startAng: number,
  endAng: number,
  segs: number,
  x = 0
): void {
  for (let i = 0; i < segs; i++) {
    const a0 = startAng + (i / segs) * (endAng - startAng);
    const a1 = startAng + ((i + 1) / segs) * (endAng - startAng);
    pushSeg(
      verts,
      x,
      Math.cos(a0) * radius,
      Math.sin(a0) * radius,
      x,
      Math.cos(a1) * radius,
      Math.sin(a1) * radius
    );
  }
}

function appendEdgesFromGeometry(
  targetVerts: number[],
  source: THREE.BufferGeometry,
  thresholdAngle = 14
): void {
  const edges = new THREE.EdgesGeometry(source, thresholdAngle);
  const arr = edges.getAttribute('position').array as Float32Array;
  for (let i = 0; i < arr.length; i++) {
    targetVerts.push(arr[i]);
  }
  edges.dispose();
}

/**
 * Builds a single solid curved arc sector prism in the XY plane between rIn and rOut,
 * spanning [startAng, endAng], with axial half-thickness `halfZ`.
 */
function buildArcSectorBlock(
  rIn: number,
  rOut: number,
  startAng: number,
  endAng: number,
  segs: number,
  halfZ: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
  };
  const pushQuad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3) => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };

  const v = (r: number, ang: number, z: number) =>
    new THREE.Vector3(Math.cos(ang) * r, Math.sin(ang) * r, z);

  for (let i = 0; i < segs; i++) {
    const a0 = startAng + (i / segs) * (endAng - startAng);
    const a1 = startAng + ((i + 1) / segs) * (endAng - startAng);

    const fIn0 = v(rIn, a0, halfZ);
    const fOut0 = v(rOut, a0, halfZ);
    const fOut1 = v(rOut, a1, halfZ);
    const fIn1 = v(rIn, a1, halfZ);

    const bIn0 = v(rIn, a0, -halfZ);
    const bOut0 = v(rOut, a0, -halfZ);
    const bOut1 = v(rOut, a1, -halfZ);
    const bIn1 = v(rIn, a1, -halfZ);

    // Front (+Z) & back (-Z) faces
    pushQuad(fIn0, fOut0, fOut1, fIn1);
    pushQuad(bIn1, bOut1, bOut0, bIn0);
    // Outer & inner curved walls (outward right-hand-rule normals)
    pushQuad(fOut0, bOut0, bOut1, fOut1);
    pushQuad(bIn0, fIn0, fIn1, bIn1);

    // Start cap
    if (i === 0) {
      pushQuad(bIn0, bOut0, fOut0, fIn0);
    }
    // End cap
    if (i === segs - 1) {
      pushQuad(fIn1, fOut1, bOut1, bIn1);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * Builds GPU-articulated 12-blade Machined Iris shutter geometry (1 solid mesh + 1 locked edge LineSegments).
 * Both BufferGeometries carry custom attributes:
 *  - `aBladePivot` (vec3): local hinge pivot point in ring space
 *  - `aBladeMeta` (vec2): [hingeAngleRad, bladeIndexNormalized]
 * so the vertex shader smoothly pivots every beveled shutter leaf around its own hinge with zero CPU work.
 */
export function buildMachinedIrisRingGeometries(config: {
  bladeCount: number;
  innerRadius: number;
  outerRadius: number;
  hingeRadius: number;
  thickness: number;
  shingleZ: number;
}): CoreLayerGeometries {
  const { bladeCount, innerRadius, outerRadius, hingeRadius, thickness, shingleZ } = config;
  const halfT = thickness * 0.5;
  const spanRad = (Math.PI * 2) / bladeCount;
  // Curved overlapping crescent profile with beveled leading aperture edge
  const phiTail = -spanRad * 0.14;
  const phiMid = spanRad * 0.44;
  const phiTip = spanRad * 0.94;

  const solidPos: number[] = [];
  const solidNorm: number[] = [];
  const solidPivot: number[] = [];
  const solidMeta: number[] = [];

  const linePos: number[] = [];
  const linePivot: number[] = [];
  const lineMeta: number[] = [];

  const tmpA = new THREE.Vector3();
  const tmpB = new THREE.Vector3();
  const tmpC = new THREE.Vector3();
  const tmpAB = new THREE.Vector3();
  const tmpAC = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  for (let k = 0; k < bladeCount; k++) {
    const theta = k * spanRad;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const px = cosT * hingeRadius;
    const py = sinT * hingeRadius;
    const pz = 0;
    const meta1 = k / bladeCount;

    const toRing = (r: number, dPhi: number, z: number): THREE.Vector3 => {
      const a = theta + dPhi;
      return new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, z);
    };

    // 3 cross-section stations along the blade (tail -> mid -> beveled tapered tip)
    // Shingled in Z so each overlapping blade clears its neighbor cleanly without z-fighting
    const zTail = -shingleZ;
    const zMid = 0.0;
    const zTip = shingleZ;

    const rMidIn = innerRadius;
    const rMidOut = outerRadius;
    const rTailIn = innerRadius + (outerRadius - innerRadius) * 0.34;
    const rTailOut = outerRadius - (outerRadius - innerRadius) * 0.04;
    const rTipIn = innerRadius + (outerRadius - innerRadius) * 0.10;
    const rTipOut = innerRadius + (outerRadius - innerRadius) * 0.64;

    const fTIn = toRing(rTailIn, phiTail, zTail + halfT);
    const fTOut = toRing(rTailOut, phiTail, zTail + halfT);
    const fMIn = toRing(rMidIn, phiMid, zMid + halfT);
    const fMOut = toRing(rMidOut, phiMid, zMid + halfT);
    const fPIn = toRing(rTipIn, phiTip, zTip + halfT * 0.72);
    const fPOut = toRing(rTipOut, phiTip, zTip + halfT * 0.72);

    const bTIn = toRing(rTailIn, phiTail, zTail - halfT);
    const bTOut = toRing(rTailOut, phiTail, zTail - halfT);
    const bMIn = toRing(rMidIn, phiMid, zMid - halfT);
    const bMOut = toRing(rMidOut, phiMid, zMid - halfT);
    const bPIn = toRing(rTipIn, phiTip, zTip - halfT * 0.72);
    const bPOut = toRing(rTipOut, phiTip, zTip - halfT * 0.72);

    const pushBladeTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
      tmpA.copy(a);
      tmpB.copy(b);
      tmpC.copy(c);
      tmpAB.subVectors(tmpB, tmpA);
      tmpAC.subVectors(tmpC, tmpA);
      tmpN.crossVectors(tmpAB, tmpAC);
      if (tmpN.lengthSq() > 1e-12) tmpN.normalize();
      else tmpN.set(0, 0, 1);

      solidPos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
      solidNorm.push(
        tmpN.x,
        tmpN.y,
        tmpN.z,
        tmpN.x,
        tmpN.y,
        tmpN.z,
        tmpN.x,
        tmpN.y,
        tmpN.z
      );
      solidPivot.push(px, py, pz, px, py, pz, px, py, pz);
      solidMeta.push(theta, meta1, theta, meta1, theta, meta1);
    };

    const pushBladeQuad = (
      a: THREE.Vector3,
      b: THREE.Vector3,
      c: THREE.Vector3,
      d: THREE.Vector3
    ) => {
      pushBladeTri(a, b, c);
      pushBladeTri(a, c, d);
    };

    // Front (+Z) bevel panels
    pushBladeQuad(fTIn, fTOut, fMOut, fMIn);
    pushBladeQuad(fMIn, fMOut, fPOut, fPIn);
    // Back (-Z) bevel panels
    pushBladeQuad(bMIn, bMOut, bTOut, bTIn);
    pushBladeQuad(bPIn, bPOut, bMOut, bMIn);
    // Outer spine wall (outward +r normals)
    pushBladeQuad(fTOut, bTOut, bMOut, fMOut);
    pushBladeQuad(fMOut, bMOut, bPOut, fPOut);
    // Inner aperture edge wall (outward -r normals into core cavity)
    pushBladeQuad(bTIn, fTIn, fMIn, bMIn);
    pushBladeQuad(bMIn, fMIn, fPIn, bPIn);
    // Tail & Tip bevel end caps
    pushBladeQuad(bTIn, bTOut, fTOut, fTIn);
    pushBladeQuad(fPIn, fPOut, bPOut, bPIn);

    const pushBladeEdge = (a: THREE.Vector3, b: THREE.Vector3) => {
      linePos.push(a.x, a.y, a.z, b.x, b.y, b.z);
      linePivot.push(px, py, pz, px, py, pz);
      lineMeta.push(theta, meta1, theta, meta1);
    };

    // Crisp leading aperture edge + outer machined spine + bevel seam ribs (front & back)
    pushBladeEdge(fTIn, fMIn);
    pushBladeEdge(fMIn, fPIn);
    pushBladeEdge(fTOut, fMOut);
    pushBladeEdge(fMOut, fPOut);
    pushBladeEdge(fPIn, fPOut);
    pushBladeEdge(fTIn, fTOut);
    pushBladeEdge(fMIn, fMOut);

    pushBladeEdge(bTIn, bMIn);
    pushBladeEdge(bMIn, bPIn);
    pushBladeEdge(bTOut, bMOut);
    pushBladeEdge(bMOut, bPOut);
    pushBladeEdge(bPIn, bPOut);

    // Leading edge thickness seam
    pushBladeEdge(fPIn, bPIn);
    pushBladeEdge(fPOut, bPOut);

    // Machined pivot calibration notch at mid-spine
    const notchA = toRing(rMidOut - 0.002, phiMid, zMid + halfT + 0.0012);
    const notchB = toRing(rMidOut + 0.007, phiMid, zMid + halfT + 0.0012);
    pushBladeEdge(notchA, notchB);
  }

  const solidGeom = new THREE.BufferGeometry();
  solidGeom.setAttribute('position', new THREE.Float32BufferAttribute(solidPos, 3));
  solidGeom.setAttribute('normal', new THREE.Float32BufferAttribute(solidNorm, 3));
  solidGeom.setAttribute('aBladePivot', new THREE.Float32BufferAttribute(solidPivot, 3));
  solidGeom.setAttribute('aBladeMeta', new THREE.Float32BufferAttribute(solidMeta, 2));
  solidGeom.computeBoundingSphere();

  const lineGeom = new THREE.BufferGeometry();
  lineGeom.setAttribute('position', new THREE.Float32BufferAttribute(linePos, 3));
  lineGeom.setAttribute('aBladePivot', new THREE.Float32BufferAttribute(linePivot, 3));
  lineGeom.setAttribute('aBladeMeta', new THREE.Float32BufferAttribute(lineMeta, 2));
  lineGeom.computeBoundingSphere();

  return { solidGeom, lineGeom };
}

/**
 * Builds the Inner Sovereign Armillary Cage (r = 0.785..0.855), replacing the old generic
 * IcosahedronGeometry wireframe with calibrated meridian arcs, equatorial datum, cardinal trunnions,
 * and precision Vernier graduation ticks.
 */
export function buildAstrolabeArmillaryGeometries(): CoreLayerGeometries {
  const r = CORE_ARCHITECTURE_SPECS.armillaryRadius;
  const solidParts: THREE.BufferGeometry[] = [];
  const lineVerts: number[] = [];

  // 6 machined cardinal trunnion lugs at ±X, ±Y, ±Z
  const cardinalDirs: Array<[number, number, number]> = [
    [1, 0, 0],
    [-1, 0, 0],
    [0, 1, 0],
    [0, -1, 0],
    [0, 0, 1],
    [0, 0, -1]
  ];
  for (const [dx, dy, dz] of cardinalDirs) {
    const lug = new THREE.BoxGeometry(
      dx !== 0 ? 0.028 : 0.044,
      dy !== 0 ? 0.028 : 0.044,
      dz !== 0 ? 0.028 : 0.044
    );
    lug.translate(dx * r, dy * r, dz * r);
    appendEdgesFromGeometry(lineVerts, lug, 20);
    solidParts.push(lug);
  }

  // 4 machined equatorial stabilizer plates at 45°, 135°, 225°, 315° (XZ plane)
  for (let i = 0; i < 4; i++) {
    const cAng = (i + 0.5) * Math.PI * 0.5;
    const plate = buildArcSectorBlock(r - 0.016, r + 0.016, cAng - 0.14, cAng + 0.14, 4, 0.008);
    plate.rotateX(Math.PI * 0.5);
    appendEdgesFromGeometry(lineVerts, plate, 22);
    solidParts.push(plate);
  }

  // 3 orthogonal twin-rail precision meridian/equatorial rings (XY, XZ, YZ)
  const rIn = r - 0.012;
  const rOut = r + 0.012;
  const segs = 72;
  pushArcXY(lineVerts, rIn, 0, Math.PI * 2, segs, 0);
  pushArcXY(lineVerts, rOut, 0, Math.PI * 2, segs, 0);
  pushArcXZ(lineVerts, rIn, 0, Math.PI * 2, segs, 0);
  pushArcXZ(lineVerts, rOut, 0, Math.PI * 2, segs, 0);
  pushArcYZ(lineVerts, rIn, 0, Math.PI * 2, segs, 0);
  pushArcYZ(lineVerts, rOut, 0, Math.PI * 2, segs, 0);

  // Calibrated 15° vernier ticks around all 3 principal meridian planes
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const isMajor = i % 3 === 0;
    const tIn = isMajor ? r - 0.032 : r - 0.015;
    const tOut = isMajor ? r + 0.028 : r + 0.016;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // XY meridian ticks
    pushSeg(lineVerts, c * tIn, s * tIn, 0, c * tOut, s * tOut, 0);
    // XZ equatorial ticks
    pushSeg(lineVerts, c * tIn, 0, s * tIn, c * tOut, 0, s * tOut);
    // YZ meridian ticks
    pushSeg(lineVerts, 0, c * tIn, s * tIn, 0, c * tOut, s * tOut);
  }

  // ±35° latitude calibration dashed arcs
  const latAng = THREE.MathUtils.degToRad(35);
  const latR = r * Math.cos(latAng);
  const latY = r * Math.sin(latAng);
  for (let i = 0; i < 24; i++) {
    const a0 = (i / 24) * Math.PI * 2;
    const a1 = a0 + ((Math.PI * 2) / 24) * 0.44;
    pushArcXZ(lineVerts, latR, a0, a1, 2, latY);
    pushArcXZ(lineVerts, latR, a0, a1, 2, -latY);
  }

  return {
    solidGeom: mergeSolidGeometries(solidParts, true),
    lineGeom: createLineGeometry(lineVerts)
  };
}

/**
 * Builds each of the 3 counter-rotating calibrated Astrolabe rings (r = 1.02, 1.19, 1.36):
 *  - Index 0 (r = 1.02): Inner Ecliptic Vernier Ring — 4 beveled bezel sectors, 72 degree ticks, inner alignment calipers
 *  - Index 1 (r = 1.19): Meridian Gimbal Ring — 6 slotted bridge plates, nonius vernier sub-scales, trunnion pins
 *  - Index 2 (r = 1.36): Sovereign Horizon Astrolabe — 8 inward cardinal pointers, 4 counterweight tabs, 36 horizon ticks
 */
export function buildAstrolabeRingGeometries(ringIndex: 0 | 1 | 2): CoreLayerGeometries {
  const radius = CORE_ARCHITECTURE_SPECS.astrolabeRadii[ringIndex];
  const solidParts: THREE.BufferGeometry[] = [];
  const lineVerts: number[] = [];

  if (ringIndex === 0) {
    // Inner Ecliptic Vernier Ring (r = 1.02)
    const rIn = radius - 0.015;
    const rOut = radius + 0.015;
    pushArcXY(lineVerts, rIn, 0, Math.PI * 2, 96, 0);
    pushArcXY(lineVerts, rOut, 0, Math.PI * 2, 96, 0);

    // 4 machined dark-titanium quadrant bezel sectors
    for (let q = 0; q < 4; q++) {
      const center = q * Math.PI * 0.5 + Math.PI * 0.25;
      const sector = buildArcSectorBlock(
        radius - 0.018,
        radius + 0.018,
        center - 0.24,
        center + 0.24,
        6,
        0.0085
      );
      appendEdgesFromGeometry(lineVerts, sector, 22);
      solidParts.push(sector);
    }

    // 72 precision vernier ticks (every 5°) + 12 major cardinal/ecliptic index pointers
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const isMajor = i % 6 === 0;
      const isMid = i % 3 === 0;
      const t0 = isMajor ? radius - 0.036 : isMid ? radius - 0.022 : radius - 0.015;
      const t1 = isMajor ? radius + 0.028 : radius + 0.015;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pushSeg(lineVerts, c * t0, s * t0, 0, c * t1, s * t1, 0);
    }
  } else if (ringIndex === 1) {
    // Meridian Gimbal Ring (r = 1.19)
    const rIn = radius - 0.016;
    const rOut = radius + 0.016;
    // Segmented twin precision rails with 6 architectural bridge slots
    for (let k = 0; k < 6; k++) {
      const base = (k / 6) * Math.PI * 2;
      const span = (Math.PI * 2) / 6;
      pushArcXY(lineVerts, rIn, base + 0.08, base + span - 0.08, 14, 0.004);
      pushArcXY(lineVerts, rIn, base + 0.08, base + span - 0.08, 14, -0.004);
      pushArcXY(lineVerts, rOut, base + 0.05, base + span - 0.05, 14, 0);

      // Slotted bridge plate centered at base
      const plate = buildArcSectorBlock(
        radius - 0.022,
        radius + 0.022,
        base - 0.11,
        base + 0.11,
        4,
        0.010
      );
      appendEdgesFromGeometry(lineVerts, plate, 22);
      solidParts.push(plate);

      // Twin nonius vernier graduation cluster flanking each bridge
      for (let t = -4; t <= 4; t++) {
        const ta = base + 0.18 + t * 0.022;
        const c = Math.cos(ta);
        const s = Math.sin(ta);
        const len = t === 0 ? 0.034 : 0.018;
        pushSeg(lineVerts, c * (radius - len), s * (radius - len), 0, c * rOut, s * rOut, 0);
      }
    }
    // 36 standard 10° meridian calibration ticks
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const isMajor = i % 3 === 0;
      pushSeg(
        lineVerts,
        c * (radius - (isMajor ? 0.028 : 0.016)),
        s * (radius - (isMajor ? 0.028 : 0.016)),
        0,
        c * (radius + (isMajor ? 0.032 : 0.016)),
        s * (radius + (isMajor ? 0.032 : 0.016)),
        0
      );
    }
  } else {
    // Sovereign Horizon Astrolabe (r = 1.36)
    const rIn = radius - 0.018;
    const rOut = radius + 0.016;
    pushArcXY(lineVerts, rIn, 0, Math.PI * 2, 112, 0);
    pushArcXY(lineVerts, rOut, 0, Math.PI * 2, 112, 0);

    // 4 machined outer horizon counterweight tabs at cardinal axes
    for (let q = 0; q < 4; q++) {
      const cAng = q * Math.PI * 0.5;
      const tab = buildArcSectorBlock(
        radius - 0.020,
        radius + 0.042,
        cAng - 0.12,
        cAng + 0.12,
        4,
        0.010
      );
      appendEdgesFromGeometry(lineVerts, tab, 22);
      solidParts.push(tab);

      // Subtle detached outer horizon vernier arc
      pushArcXY(lineVerts, radius + 0.056, cAng - 0.24, cAng + 0.24, 10, 0);
    }

    // 8 crisp inward-pointing astrolabe index chevrons
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const tipX = Math.cos(a) * (radius - 0.058);
      const tipY = Math.sin(a) * (radius - 0.058);
      const b1X = Math.cos(a - 0.028) * rIn;
      const b1Y = Math.sin(a - 0.028) * rIn;
      const b2X = Math.cos(a + 0.028) * rIn;
      const b2Y = Math.sin(a + 0.028) * rIn;
      pushSeg(lineVerts, b1X, b1Y, 0, tipX, tipY, 0);
      pushSeg(lineVerts, b2X, b2Y, 0, tipX, tipY, 0);
    }

    // 48 fine horizon degree ticks
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * Math.PI * 2;
      const isMajor = i % 4 === 0;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pushSeg(
        lineVerts,
        c * (radius - (isMajor ? 0.032 : 0.018)),
        s * (radius - (isMajor ? 0.032 : 0.018)),
        0,
        c * (radius + (isMajor ? 0.028 : 0.016)),
        s * (radius + (isMajor ? 0.028 : 0.016)),
        0
      );
    }
  }

  return {
    solidGeom: mergeSolidGeometries(solidParts, true),
    lineGeom: createLineGeometry(lineVerts)
  };
}

// ============================================================================
// 5 DISTINCT PRECISION 3D SATELLITE INSTRUMENTS
// ============================================================================

function buildCognitionInstrument(): Omit<SatelliteInstrumentGeometries, 'spec'> {
  // NEURAL PRISM: Faceted hexagonal bipyramid crystal + waist collar + harmonic resonance gyro
  const chassisParts: THREE.BufferGeometry[] = [];
  const edgeVerts: number[] = [];

  const upperCone = new THREE.ConeGeometry(0.0118, 0.0155, 6, 1);
  upperCone.translate(0, 0.0102, 0);
  appendEdgesFromGeometry(edgeVerts, upperCone, 12);
  chassisParts.push(upperCone);

  const lowerCone = new THREE.ConeGeometry(0.0118, 0.0155, 6, 1);
  lowerCone.rotateX(Math.PI);
  lowerCone.translate(0, -0.0102, 0);
  appendEdgesFromGeometry(edgeVerts, lowerCone, 12);
  chassisParts.push(lowerCone);

  const waistCollar = new THREE.CylinderGeometry(0.0138, 0.0138, 0.0044, 6, 1);
  waistCollar.rotateY(Math.PI / 6);
  appendEdgesFromGeometry(edgeVerts, waistCollar, 12);
  chassisParts.push(waistCollar);

  // Polar axis needle extensions & hexagonal facet cross-ties
  pushSeg(edgeVerts, 0, -0.0205, 0, 0, -0.0178, 0);
  pushSeg(edgeVerts, 0, 0.0178, 0, 0, 0.0205, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(edgeVerts, c * 0.0118, 0.0024, s * 0.0118, c * 0.0154, 0, s * 0.0154);
    pushSeg(edgeVerts, c * 0.0118, -0.0024, s * 0.0118, c * 0.0154, 0, s * 0.0154);
  }

  // Luminous suspended neural core prism
  const corePipGeom = new THREE.OctahedronGeometry(0.0058, 0);
  corePipGeom.scale(0.85, 1.45, 0.85);

  // Inner harmonic resonance gyro ring (r = 0.0218..0.0242) with 6 hexagonal phase chevrons
  const innerVerts: number[] = [];
  pushArcXY(innerVerts, 0.0218, 0, Math.PI * 2, 48, 0);
  pushArcXY(innerVerts, 0.0238, 0, Math.PI * 2, 48, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const aL = a - 0.12;
    const aR = a + 0.12;
    pushSeg(innerVerts, Math.cos(aL) * 0.0218, Math.sin(aL) * 0.0218, 0, c * 0.0182, s * 0.0182, 0);
    pushSeg(innerVerts, Math.cos(aR) * 0.0218, Math.sin(aR) * 0.0218, 0, c * 0.0182, s * 0.0182, 0);
    pushSeg(innerVerts, c * 0.0238, s * 0.0238, 0, c * 0.0258, s * 0.0258, 0);
  }
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(innerVerts, c * 0.0218, s * 0.0218, 0, c * 0.0238, s * 0.0238, 0);
  }

  // Outer dual-plane resonance meridian gyro (r = 0.0282..0.0320)
  const outerVerts: number[] = [];
  for (let q = 0; q < 4; q++) {
    const start = q * Math.PI * 0.5 + 0.12;
    const end = (q + 1) * Math.PI * 0.5 - 0.12;
    pushArcXY(outerVerts, 0.0284, start, end, 14, 0);
    pushArcXY(outerVerts, 0.0306, start, end, 14, 0);
  }
  // Orthogonal harmonic meridian arcs (YZ)
  pushArcYZ(outerVerts, 0.0295, -0.95, 0.95, 16, 0);
  pushArcYZ(outerVerts, 0.0295, Math.PI - 0.95, Math.PI + 0.95, 16, 0);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(outerVerts, c * 0.0284, s * 0.0284, 0, c * 0.0324, s * 0.0324, 0);
  }

  return {
    chassisGeom: mergeSolidGeometries(chassisParts, true),
    edgeGeom: createLineGeometry(edgeVerts),
    corePipGeom,
    innerMechGeom: createLineGeometry(innerVerts),
    outerMechGeom: createLineGeometry(outerVerts)
  };
}

function buildAgentOpsInstrument(): Omit<SatelliteInstrumentGeometries, 'spec'> {
  // TACTICAL GIMBAL: Armored relay core + 4 swept radial stabilizer fins + ballistic targeting gimbal
  const chassisParts: THREE.BufferGeometry[] = [];
  const edgeVerts: number[] = [];

  const hub = new THREE.OctahedronGeometry(0.0112, 0);
  appendEdgesFromGeometry(edgeVerts, hub, 10);
  chassisParts.push(hub);

  // 4 swept tactical stabilizer fins at 0°, 90°, 180°, 270° around Y
  for (let i = 0; i < 4; i++) {
    const fin = new THREE.BoxGeometry(0.0084, 0.0030, 0.0042);
    fin.translate(0.0132, 0, 0);
    fin.rotateY(i * Math.PI * 0.5);
    appendEdgesFromGeometry(edgeVerts, fin, 15);
    chassisParts.push(fin);

    // Angled dorsal vane per fin
    const vane = new THREE.BoxGeometry(0.0046, 0.0066, 0.0020);
    vane.rotateZ(-0.42);
    vane.translate(0.0138, 0.0038, 0);
    vane.rotateY(i * Math.PI * 0.5);
    appendEdgesFromGeometry(edgeVerts, vane, 15);
    chassisParts.push(vane);
  }

  // Polar tactical relay mast stubs
  const topMast = new THREE.CylinderGeometry(0.0014, 0.0032, 0.0072, 4, 1);
  topMast.translate(0, 0.0124, 0);
  appendEdgesFromGeometry(edgeVerts, topMast, 15);
  chassisParts.push(topMast);

  const botMast = new THREE.CylinderGeometry(0.0032, 0.0014, 0.0072, 4, 1);
  botMast.translate(0, -0.0124, 0);
  appendEdgesFromGeometry(edgeVerts, botMast, 15);
  chassisParts.push(botMast);

  // Extended dipole reticle tips on the 4 fins
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(edgeVerts, c * 0.0174, 0, s * 0.0174, c * 0.0198, 0, s * 0.0198);
  }

  // Luminous core beacon + 4 micro tip pips merged
  const pipParts: THREE.BufferGeometry[] = [new THREE.OctahedronGeometry(0.0048, 0)];
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    const tip = new THREE.OctahedronGeometry(0.0017, 0);
    tip.translate(Math.cos(a) * 0.0182, 0, Math.sin(a) * 0.0182);
    pipParts.push(tip);
  }
  const corePipGeom = mergeSolidGeometries(pipParts, true);

  // Inner ballistic targeting sight ring (r = 0.0220..0.0244) with 4 inward aiming chevrons
  const innerVerts: number[] = [];
  for (let q = 0; q < 4; q++) {
    const start = q * Math.PI * 0.5 + 0.14;
    const end = (q + 1) * Math.PI * 0.5 - 0.14;
    pushArcXY(innerVerts, 0.0222, start, end, 12, 0);
    pushArcXY(innerVerts, 0.0242, start, end, 12, 0);
  }
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI * 0.5;
    const c = Math.cos(a);
    const s = Math.sin(a);
    // Inward aiming chevron + crosshair gate
    pushSeg(innerVerts, Math.cos(a - 0.12) * 0.0226, Math.sin(a - 0.12) * 0.0226, 0, c * 0.0182, s * 0.0182, 0);
    pushSeg(innerVerts, Math.cos(a + 0.12) * 0.0226, Math.sin(a + 0.12) * 0.0226, 0, c * 0.0182, s * 0.0182, 0);
    pushSeg(innerVerts, c * 0.0222, s * 0.0222, 0, c * 0.0260, s * 0.0260, 0);
  }
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(innerVerts, c * 0.0222, s * 0.0222, 0, c * 0.0242, s * 0.0242, 0);
  }

  // Outer fire-control azimuth gimbal (r = 0.0286..0.0328)
  const outerVerts: number[] = [];
  for (let q = 0; q < 4; q++) {
    const cAng = q * Math.PI * 0.5 + Math.PI * 0.25;
    pushArcXY(outerVerts, 0.0286, cAng - 0.54, cAng + 0.54, 14, 0);
    pushArcXY(outerVerts, 0.0308, cAng - 0.44, cAng + 0.44, 12, 0);
    // End bracket caps
    for (const sgn of [-1, 1]) {
      const ea = cAng + sgn * 0.54;
      pushSeg(
        outerVerts,
        Math.cos(ea) * 0.0268,
        Math.sin(ea) * 0.0268,
        0,
        Math.cos(ea) * 0.0318,
        Math.sin(ea) * 0.0318,
        0
      );
    }
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const outR = i % 3 === 0 ? 0.0334 : 0.0318;
    pushSeg(outerVerts, c * 0.0286, s * 0.0286, 0, c * outR, s * outR, 0);
  }

  return {
    chassisGeom: mergeSolidGeometries(chassisParts, true),
    edgeGeom: createLineGeometry(edgeVerts),
    corePipGeom,
    innerMechGeom: createLineGeometry(innerVerts),
    outerMechGeom: createLineGeometry(outerVerts)
  };
}

function buildArtifactBayInstrument(): Omit<SatelliteInstrumentGeometries, 'spec'> {
  // VAULT LATTICE: Hollow architectural containment cube (8 corner gussets + 12 perimeter rails)
  // enclosing a suspended glowing polyhedral core, framed by caliper jaws & chamfered square gantry
  const chassisParts: THREE.BufferGeometry[] = [];
  const edgeVerts: number[] = [];

  const h = 0.0102;
  const beamThick = 0.0028;
  const beamLen = h * 2 + beamThick;

  // 12 structural perimeter cube rails (open bay windows on all 6 faces!)
  for (const sy of [-h, h]) {
    for (const sz of [-h, h]) {
      const bx = new THREE.BoxGeometry(beamLen, beamThick, beamThick);
      bx.translate(0, sy, sz);
      appendEdgesFromGeometry(edgeVerts, bx, 20);
      chassisParts.push(bx);
    }
  }
  for (const sx of [-h, h]) {
    for (const sz of [-h, h]) {
      const by = new THREE.BoxGeometry(beamThick, beamLen, beamThick);
      by.translate(sx, 0, sz);
      appendEdgesFromGeometry(edgeVerts, by, 20);
      chassisParts.push(by);
    }
  }
  for (const sx of [-h, h]) {
    for (const sy of [-h, h]) {
      const bz = new THREE.BoxGeometry(beamThick, beamThick, beamLen);
      bz.translate(sx, sy, 0);
      appendEdgesFromGeometry(edgeVerts, bz, 20);
      chassisParts.push(bz);
    }
  }

  // 8 corner reinforcement gussets
  for (const sx of [-1, 1]) {
    for (const sy of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const gusset = new THREE.BoxGeometry(0.0044, 0.0044, 0.0044);
        gusset.translate(sx * h, sy * h, sz * h);
        appendEdgesFromGeometry(edgeVerts, gusset, 20);
        chassisParts.push(gusset);
      }
    }
  }

  // Suspended luminous polyhedral artifact inside the open vault bay
  const corePipGeom = new THREE.IcosahedronGeometry(0.0058, 0);

  // Inner twin-jaw containment caliper assembly (r = 0.0222..0.0252)
  const innerVerts: number[] = [];
  for (const side of [0, Math.PI]) {
    const halfSpan = THREE.MathUtils.degToRad(62);
    pushArcXY(innerVerts, 0.0222, side - halfSpan, side + halfSpan, 18, 0);
    pushArcXY(innerVerts, 0.0246, side - halfSpan, side + halfSpan, 18, 0);
    // Caliper end clamping jaws pointing inward toward vault corners
    for (const sgn of [-1, 1]) {
      const a = side + sgn * halfSpan;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pushSeg(innerVerts, c * 0.0176, s * 0.0176, 0, c * 0.0252, s * 0.0252, 0);
      const aIn = a - sgn * 0.14;
      pushSeg(
        innerVerts,
        c * 0.0176,
        s * 0.0176,
        0,
        Math.cos(aIn) * 0.0196,
        Math.sin(aIn) * 0.0196,
        0
      );
    }
    // Graduated caliper vernier ticks along jaw spine
    for (let t = -3; t <= 3; t++) {
      const a = side + t * 0.24;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pushSeg(innerVerts, c * 0.0222, s * 0.0222, 0, c * 0.0254, s * 0.0254, 0);
    }
  }

  // Outer chamfered octagonal-square architectural gantry lattice (distinct geometric frame!)
  const outerVerts: number[] = [];
  const pushChamferSquare = (halfExtent: number, chamfer: number, z = 0) => {
    const e = halfExtent;
    const c = halfExtent - chamfer;
    const pts: Array<[number, number]> = [
      [c, e],
      [e, c],
      [e, -c],
      [c, -e],
      [-c, -e],
      [-e, -c],
      [-e, c],
      [-c, e]
    ];
    for (let i = 0; i < pts.length; i++) {
      const p0 = pts[i];
      const p1 = pts[(i + 1) % pts.length];
      pushSeg(outerVerts, p0[0], p0[1], z, p1[0], p1[1], z);
    }
  };
  pushChamferSquare(0.0254, 0.0088, 0.0016);
  pushChamferSquare(0.0254, 0.0088, -0.0016);
  pushChamferSquare(0.0274, 0.0096, 0);

  // Corner gantry clamping struts & metric notches
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + Math.PI * 0.25;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(outerVerts, c * 0.0268, s * 0.0268, 0, c * 0.0326, s * 0.0326, 0);
  }
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(outerVerts, c * 0.0246, s * 0.0246, 0, c * 0.0306, s * 0.0306, 0);
  }

  return {
    chassisGeom: mergeSolidGeometries(chassisParts, true),
    edgeGeom: createLineGeometry(edgeVerts),
    corePipGeom,
    innerMechGeom: createLineGeometry(innerVerts),
    outerMechGeom: createLineGeometry(outerVerts)
  };
}

function buildMemoryInstrument(): Omit<SatelliteInstrumentGeometries, 'spec'> {
  // CHRONOMETER STACK: 3-tier precision memory platter stack + glowing data-bus collars
  // + escapement data-ring + calibrated chronometer bezel with read-head brackets
  const chassisParts: THREE.BufferGeometry[] = [];
  const edgeVerts: number[] = [];

  // 3 stacked machined 12-sided memory platters
  const centerPlatter = new THREE.CylinderGeometry(0.0156, 0.0156, 0.0036, 12, 1);
  appendEdgesFromGeometry(edgeVerts, centerPlatter, 14);
  chassisParts.push(centerPlatter);

  const topPlatter = new THREE.CylinderGeometry(0.0118, 0.0132, 0.0032, 12, 1);
  topPlatter.translate(0, 0.0086, 0);
  appendEdgesFromGeometry(edgeVerts, topPlatter, 14);
  chassisParts.push(topPlatter);

  const botPlatter = new THREE.CylinderGeometry(0.0132, 0.0118, 0.0032, 12, 1);
  botPlatter.translate(0, -0.0086, 0);
  appendEdgesFromGeometry(edgeVerts, botPlatter, 14);
  chassisParts.push(botPlatter);

  // Polar chronometer spindle caps
  const topCap = new THREE.CylinderGeometry(0.0034, 0.0062, 0.0044, 8, 1);
  topCap.translate(0, 0.0124, 0);
  appendEdgesFromGeometry(edgeVerts, topCap, 16);
  chassisParts.push(topCap);

  const botCap = new THREE.CylinderGeometry(0.0062, 0.0034, 0.0044, 8, 1);
  botCap.translate(0, -0.0124, 0);
  appendEdgesFromGeometry(edgeVerts, botCap, 16);
  chassisParts.push(botCap);

  // 4 vertical data-bus tie columns & radial archive sector lines on platters
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5 + Math.PI * 0.25;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(edgeVerts, c * 0.0110, -0.0086, s * 0.0110, c * 0.0110, 0.0086, s * 0.0110);
  }
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(edgeVerts, c * 0.0072, 0.0019, s * 0.0072, c * 0.0156, 0.0019, s * 0.0156);
    pushSeg(edgeVerts, c * 0.0072, -0.0019, s * 0.0072, c * 0.0156, -0.0019, s * 0.0156);
  }

  // Luminous core spindle + 2 glowing inter-platter data-bus rings
  const pipParts: THREE.BufferGeometry[] = [];
  const spindle = new THREE.CylinderGeometry(0.0032, 0.0032, 0.020, 8, 1);
  pipParts.push(spindle);
  for (const yOff of [-0.0044, 0.0044]) {
    const busRing = new THREE.TorusGeometry(0.0086, 0.0011, 6, 16);
    busRing.rotateX(Math.PI * 0.5);
    busRing.translate(0, yOff, 0);
    pipParts.push(busRing);
  }
  const corePipGeom = mergeSolidGeometries(pipParts, true);

  // Inner horology escapement / toothed data-ring (r = 0.0218..0.0246)
  const innerVerts: number[] = [];
  pushArcXY(innerVerts, 0.0218, 0, Math.PI * 2, 48, 0);
  pushArcXY(innerVerts, 0.0234, 0, Math.PI * 2, 48, 0);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const toothOut = i % 2 === 0 ? 0.0252 : 0.0242;
    pushSeg(innerVerts, c * 0.0218, s * 0.0218, 0, c * toothOut, s * toothOut, 0);
  }
  // 4 stepped escapement spokes
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI * 0.5;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(innerVerts, c * 0.0185, s * 0.0185, 0, c * 0.0218, s * 0.0218, 0);
  }

  // Outer calibrated chronometer archive bezel (r = 0.0282..0.0324) + opposing read-head brackets
  const outerVerts: number[] = [];
  pushArcXY(outerVerts, 0.0282, 0, Math.PI * 2, 64, 0);
  pushArcXY(outerVerts, 0.0304, 0, Math.PI * 2, 64, 0);
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    const isMajor = i % 6 === 0;
    const isMid = i % 2 === 0;
    const r0 = isMajor ? 0.0260 : 0.0282;
    const r1 = isMajor ? 0.0326 : isMid ? 0.0314 : 0.0304;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(outerVerts, c * r0, s * r0, 0, c * r1, s * r1, 0);
  }
  // Dual read/write magnetic head clamp brackets at 0° and 180°
  for (const side of [0, Math.PI]) {
    pushArcXY(outerVerts, 0.0328, side - 0.16, side + 0.16, 4, 0);
    for (const sgn of [-1, 1]) {
      const ea = side + sgn * 0.16;
      pushSeg(
        outerVerts,
        Math.cos(ea) * 0.0274,
        Math.sin(ea) * 0.0274,
        0,
        Math.cos(ea) * 0.0328,
        Math.sin(ea) * 0.0328,
        0
      );
    }
  }

  return {
    chassisGeom: mergeSolidGeometries(chassisParts, true),
    edgeGeom: createLineGeometry(edgeVerts),
    corePipGeom,
    innerMechGeom: createLineGeometry(innerVerts),
    outerMechGeom: createLineGeometry(outerVerts)
  };
}

function buildTelemetryInstrument(): Omit<SatelliteInstrumentGeometries, 'spec'> {
  // VERNIER RADAR: Faceted concave parabolic collector dish + 3 tripod feedhorn struts
  // + dipole emitter + sweeping radar elevation arc + 360° Vernier azimuth compass ring
  const chassisParts: THREE.BufferGeometry[] = [];
  const edgeVerts: number[] = [];

  // Concave 12-sided parabolic collector dish facing +Z (built via LatheGeometry rotated onto Z)
  const dishProfile = [
    new THREE.Vector2(0.0022, -0.0046),
    new THREE.Vector2(0.0084, -0.0034),
    new THREE.Vector2(0.0140, 0.0004),
    new THREE.Vector2(0.0170, 0.0046),
    new THREE.Vector2(0.0156, 0.0052),
    new THREE.Vector2(0.0112, 0.0002),
    new THREE.Vector2(0.0054, -0.0022),
    new THREE.Vector2(0.0020, -0.0026)
  ];
  const dish = new THREE.LatheGeometry(dishProfile, 12);
  dish.rotateX(Math.PI * 0.5);
  appendEdgesFromGeometry(edgeVerts, dish, 14);
  chassisParts.push(dish);

  // Rear sensor housing & gyro counterbalance pod (-Z)
  const rearPod = new THREE.CylinderGeometry(0.0056, 0.0038, 0.0068, 8, 1);
  rearPod.rotateX(Math.PI * 0.5);
  rearPod.translate(0, 0, -0.0068);
  appendEdgesFromGeometry(edgeVerts, rearPod, 16);
  chassisParts.push(rearPod);

  // Central feedhorn receiver collar at focal point (+Z)
  const feedCollar = new THREE.CylinderGeometry(0.0026, 0.0034, 0.0046, 6, 1);
  feedCollar.rotateX(Math.PI * 0.5);
  feedCollar.translate(0, 0, 0.0098);
  appendEdgesFromGeometry(edgeVerts, feedCollar, 16);
  chassisParts.push(feedCollar);

  // 3 tripod support struts from dish rim to feedhorn + crossed dipole antenna whiskers
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI * 0.167;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(edgeVerts, c * 0.0154, s * 0.0154, 0.0048, c * 0.0026, s * 0.0026, 0.0102);
  }
  pushSeg(edgeVerts, -0.0062, 0, 0.0124, 0.0062, 0, 0.0124);
  pushSeg(edgeVerts, 0, -0.0062, 0.0124, 0, 0.0062, 0.0124);

  // Glowing focal transceiver tip + tiny rear telemetry beacon
  const pipParts: THREE.BufferGeometry[] = [];
  const frontTip = new THREE.OctahedronGeometry(0.0034, 0);
  frontTip.translate(0, 0, 0.0132);
  pipParts.push(frontTip);
  const rearPip = new THREE.OctahedronGeometry(0.0026, 0);
  rearPip.translate(0, 0, -0.0108);
  pipParts.push(rearPip);
  const corePipGeom = mergeSolidGeometries(pipParts, true);

  // Inner radar sweep elevation arc-frame (r = 0.0220..0.0252)
  const innerVerts: number[] = [];
  // Asymmetric 230° calibrated radar sweep quadrant + opposing counterweight arc
  pushArcXY(innerVerts, 0.0220, -2.0, 2.0, 28, 0);
  pushArcXY(innerVerts, 0.0242, -2.0, 2.0, 28, 0);
  pushArcXY(innerVerts, 0.0230, 2.55, Math.PI * 2 - 2.55, 8, 0);
  for (let i = -5; i <= 5; i++) {
    const a = i * 0.36;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const r0 = i === 0 ? 0.0188 : 0.0220;
    const r1 = i === 0 ? 0.0258 : 0.0246;
    pushSeg(innerVerts, c * r0, s * r0, 0, c * r1, s * r1, 0);
  }
  // Orthogonal directional sweep arc (YZ)
  pushArcYZ(innerVerts, 0.0232, -1.15, 1.15, 14, 0);

  // Outer 360° Vernier azimuth sensor ring (r = 0.0284..0.0332)
  const outerVerts: number[] = [];
  pushArcXY(outerVerts, 0.0284, 0, Math.PI * 2, 72, 0);
  pushArcXY(outerVerts, 0.0304, 0, Math.PI * 2, 72, 0);
  // 36 calibrated 10° Vernier ticks + bold cardinal compass notches
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const isCard = i % 9 === 0;
    const isMid = i % 3 === 0;
    const r0 = isCard ? 0.0260 : 0.0284;
    const r1 = isCard ? 0.0332 : isMid ? 0.0316 : 0.0304;
    const c = Math.cos(a);
    const s = Math.sin(a);
    pushSeg(outerVerts, c * r0, s * r0, 0, c * r1, s * r1, 0);
  }
  // Twin nonius Vernier fine sub-scales on opposite azimuth arcs
  for (const base of [0, Math.PI]) {
    for (let k = -3; k <= 3; k++) {
      const a = base + k * 0.065;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pushSeg(outerVerts, c * 0.0308, s * 0.0308, 0, c * 0.0326, s * 0.0326, 0);
    }
  }

  return {
    chassisGeom: mergeSolidGeometries(chassisParts, true),
    edgeGeom: createLineGeometry(edgeVerts),
    corePipGeom,
    innerMechGeom: createLineGeometry(innerVerts),
    outerMechGeom: createLineGeometry(outerVerts)
  };
}

/**
 * Deterministic factory returning the complete precision 3D instrument geometry bundle
 * for any of the 5 orbital nodes.
 */
export function buildSatelliteInstrumentGeometries(
  nodeId: OrbitalNodeId
): SatelliteInstrumentGeometries {
  const spec = resolveSatelliteInstrumentSpec(nodeId);
  switch (spec.kind) {
    case 'NEURAL_PRISM':
      return { spec, ...buildCognitionInstrument() };
    case 'TACTICAL_GIMBAL':
      return { spec, ...buildAgentOpsInstrument() };
    case 'VAULT_LATTICE':
      return { spec, ...buildArtifactBayInstrument() };
    case 'CHRONOMETER_STACK':
      return { spec, ...buildMemoryInstrument() };
    case 'VERNIER_RADAR':
      return { spec, ...buildTelemetryInstrument() };
  }
}

/**
 * Builds the pre-allocated unit spherical wavefront shell used for 3D Sonar Sweep pulses.
 * Scaled uniformly via GPU transform (`mesh.scale.setScalar(radius)`) with zero per-frame allocations.
 */
export function buildSonarSweepShellGeometry(): THREE.BufferGeometry {
  const geom = new THREE.SphereGeometry(1.0, 40, 28);
  geom.computeBoundingSphere();
  return geom;
}
