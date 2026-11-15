import * as THREE from 'three';
import type {
  HologramMode,
  HologramParametricSpec,
  HologramPresetId,
  HologramPrimitiveKind,
  HologramPrimitiveSpec,
  HologramSvgSpec,
  MorphHologramRequest
} from '../types/protocol';
import type {
  ParametricWorkerRequest,
  ParametricWorkerResponse
} from '../workers/parametric.worker';
import {
  evaluateParametricPointCloud,
  HOLOGRAM_STAGE_MAX_RADIUS,
  normalizePointCloudInPlace,
  parseMathExpression
} from './hologram-math';

export const MAX_PRIMITIVE_PARTS = 24;
export const MAX_SVG_BYTES = 32768;
export const MAX_SVG_ELEMENTS = 96;
export const MAX_SVG_PATH_COMMANDS = 1500;
export const PARAMETRIC_WORKER_TIMEOUT_MS = 1800;

export interface HologramPointCloudResult {
  positions: Float32Array;
  layers: Float32Array;
  mode: Exclude<HologramMode, 'reset'>;
  label: string;
  particleCount: number;
  elapsedMs: number;
}

export interface ValidatedMorphCommand {
  mode: HologramMode;
  label: string;
  preset?: HologramPresetId;
  primitives?: HologramPrimitiveSpec[];
  svgSpec?: HologramSvgSpec;
  parametricSpec?: HologramParametricSpec;
}

const VALID_PRIMITIVE_KINDS = new Set<HologramPrimitiveKind>([
  'sphere',
  'box',
  'torus',
  'cylinder',
  'cone',
  'octahedron',
  'icosahedron',
  'ring'
]);

const LATVERIA_CREST_SVG = [
  '<svg viewBox="0 0 200 220" xmlns="http://www.w3.org/2000/svg">',
  '  <polygon points="100,10 182,48 172,144 100,208 28,144 18,48" />',
  '  <polygon points="100,24 168,56 160,138 100,192 40,138 32,56" />',
  '  <path d="M 52 72 L 100 44 L 148 72 L 136 128 L 100 166 L 64 128 Z" />',
  '  <path d="M 46 86 L 86 98 L 76 112 L 50 102 Z" />',
  '  <path d="M 154 86 L 114 98 L 124 112 L 150 102 Z" />',
  '  <path d="M 78 134 L 100 148 L 122 134 L 114 156 L 100 174 L 86 156 Z" />',
  '  <circle cx="100" cy="74" r="14" />',
  '  <line x1="100" y1="24" x2="100" y2="56" />',
  '  <line x1="100" y1="90" x2="100" y2="146" />',
  '  <polyline points="68,38 100,16 132,38" />',
  '</svg>'
].join('\n');

export const HOLOGRAM_PRESET_REGISTRY: Record<
  HologramPresetId,
  {
    id: HologramPresetId;
    label: string;
    description: string;
    request: MorphHologramRequest;
  }
> = {
  dna: {
    id: 'dna',
    label: 'DNA DOUBLE HELIX',
    description: 'Twin antiparallel helical strands with discrete base-pair rungs (Parametric Worker)',
    request: {
      mode: 'parametric',
      label: 'DNA DOUBLE HELIX',
      parametric: {
        x: '(1 - min(1, floor(abs(v) / 0.34))) * (v / 0.34) * cos(floor(u * 1.91) / 1.91) + min(1, floor(abs(v) / 0.34)) * (v / abs(v) * cos(u) + 0.13 * cos((abs(v) - 0.34) * 9.52) * cos(u))',
        y: '0.26 * ((1 - min(1, floor(abs(v) / 0.34))) * (floor(u * 1.91) / 1.91) + min(1, floor(abs(v) / 0.34)) * (u + 0.22 * sin((abs(v) - 0.34) * 9.52)))',
        z: '(1 - min(1, floor(abs(v) / 0.34))) * (v / 0.34) * sin(floor(u * 1.91) / 1.91) + min(1, floor(abs(v) / 0.34)) * (v / abs(v) * sin(u) + 0.13 * cos((abs(v) - 0.34) * 9.52) * sin(u))',
        uRange: [-6.283185, 6.283185],
        vRange: [-1, 1],
        scale: 0.96
      }
    }
  },
  mobius: {
    id: 'mobius',
    label: 'MOBIUS MANIFOLD',
    description: 'Non-orientable single-surface Möbius topology (Parametric Worker)',
    request: {
      mode: 'parametric',
      label: 'MOBIUS MANIFOLD',
      parametric: {
        x: '(1 + v * cos(u / 2)) * cos(u)',
        y: 'v * sin(u / 2) * 1.45',
        z: '(1 + v * cos(u / 2)) * sin(u)',
        uRange: [0, 6.283185],
        vRange: [-0.46, 0.46],
        scale: 0.94
      }
    }
  },
  torus_knot: {
    id: 'torus_knot',
    label: 'TREFOIL TORUS KNOT',
    description: '(3,2) braided tubular torus knot surface (Parametric Worker)',
    request: {
      mode: 'parametric',
      label: 'TREFOIL TORUS KNOT',
      parametric: {
        x: '(1.0 + 0.42 * cos(3 * u) + 0.20 * cos(v)) * cos(2 * u)',
        y: '0.42 * sin(3 * u) + 0.20 * sin(v)',
        z: '(1.0 + 0.42 * cos(3 * u) + 0.20 * cos(v)) * sin(2 * u)',
        uRange: [0, 6.283185],
        vRange: [0, 6.283185],
        scale: 0.95
      }
    }
  },
  atom: {
    id: 'atom',
    label: 'QUANTUM ATOM MODEL',
    description: 'Multi-shell composite nucleus, inclined orbitals, and electrons (3D Primitives)',
    request: {
      mode: 'primitives',
      label: 'QUANTUM ATOM MODEL',
      primitives: [
        { kind: 'icosahedron', radius: 0.30, weight: 2.5, layer: 0.05 },
        { kind: 'octahedron', radius: 0.19, weight: 1.0, layer: 0.0 },
        { kind: 'torus', radius: 1.12, tube: 0.032, rotation: [1.05, 0.0, 0.2], weight: 1.8, layer: 0.58 },
        { kind: 'torus', radius: 1.12, tube: 0.032, rotation: [1.05, 2.094, 0.2], weight: 1.8, layer: 0.65 },
        { kind: 'torus', radius: 1.12, tube: 0.032, rotation: [1.05, 4.188, 0.2], weight: 1.8, layer: 0.72 },
        { kind: 'sphere', radius: 0.12, position: [1.08, 0.22, 0.18], weight: 1.1, layer: 0.98 },
        { kind: 'sphere', radius: 0.12, position: [-0.62, 0.78, -0.52], weight: 1.1, layer: 0.98 },
        { kind: 'sphere', radius: 0.12, position: [-0.46, -0.82, 0.62], weight: 1.1, layer: 0.98 }
      ]
    }
  },
  latveria_crest: {
    id: 'latveria_crest',
    label: 'LATVERIA SOVEREIGN CREST',
    description: '2.5D layered holographic armored crest extruded from safe SVG geometry',
    request: {
      mode: 'svg',
      label: 'LATVERIA SOVEREIGN CREST',
      svg: LATVERIA_CREST_SVG,
      depth: 0.32,
      layers: 6
    }
  },
  shield: {
    id: 'shield',
    label: 'AEGIS TACTICAL SHIELD',
    description: '2.5D extruded armored shield emblem (alias of Sovereign Crest)',
    request: {
      mode: 'svg',
      label: 'AEGIS TACTICAL SHIELD',
      svg: LATVERIA_CREST_SVG,
      depth: 0.30,
      layers: 6
    }
  }
};

export const HOLOGRAM_PRESET_IDS: readonly HologramPresetId[] = [
  'dna',
  'mobius',
  'latveria_crest',
  'shield',
  'atom',
  'torus_knot'
];

// Deterministic PRNG (Mulberry32) for reproducible sampling & tests
function createDeterministicRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeVec3(
  raw: unknown,
  min: number,
  max: number,
  fallback: [number, number, number]
): [number, number, number] {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const c = Math.max(min, Math.min(max, raw));
    return [c, c, c];
  }
  if (!Array.isArray(raw) || raw.length < 3) return fallback;
  return [
    clampNum(raw[0], min, max, fallback[0]),
    clampNum(raw[1], min, max, fallback[1]),
    clampNum(raw[2], min, max, fallback[2])
  ];
}

function buildPrimitiveGeometry(spec: HologramPrimitiveSpec): THREE.BufferGeometry {
  const radius = clampNum(spec.radius, 0.04, 4.0, 0.55);
  const tube = clampNum(spec.tube, 0.015, 1.5, Math.min(0.18, radius * 0.28));
  const height = clampNum(spec.height, 0.05, 6.0, 1.1);

  switch (spec.kind) {
    case 'sphere':
      return new THREE.SphereGeometry(radius, 24, 16);
    case 'box':
      return new THREE.BoxGeometry(radius * 1.6, radius * 1.6, radius * 1.6, 2, 2, 2);
    case 'torus':
      return new THREE.TorusGeometry(radius, tube, 14, 40);
    case 'cylinder':
      return new THREE.CylinderGeometry(radius, radius, height, 24, 2);
    case 'cone':
      return new THREE.ConeGeometry(radius, height, 24, 2);
    case 'octahedron':
      return new THREE.OctahedronGeometry(radius, 0);
    case 'icosahedron':
      return new THREE.IcosahedronGeometry(radius, 1);
    case 'ring': {
      const innerR = Math.max(0.02, radius * 0.66);
      return new THREE.RingGeometry(innerR, radius, 40, 2);
    }
  }
}

/**
 * Mode 1 — `primitives`: Area-weighted triangle surface sampling (MeshSurfaceSampler-equivalent)
 * over a composite 3D blueprint, returning exact `particleCount * 3` bounded finite coordinates.
 */
export function samplePrimitivesPointCloud(
  primitives: readonly HologramPrimitiveSpec[],
  particleCount: number,
  maxRadius = HOLOGRAM_STAGE_MAX_RADIUS
): { positions: Float32Array; layers: Float32Array } {
  const safeCount = Math.max(1, Math.min(40000, Math.floor(particleCount)));
  const clampedPrimitives = primitives
    .filter((p) => p && VALID_PRIMITIVE_KINDS.has(p.kind))
    .slice(0, MAX_PRIMITIVE_PARTS);

  if (clampedPrimitives.length === 0) {
    throw new Error('Primitives blueprint requires at least 1 valid 3D primitive.');
  }

  interface TriBucket {
    verts: Float32Array; // 9 floats per triangle (ax,ay,az, bx,by,bz, cx,cy,cz)
    triCount: number;
    layer: number;
    cdf: Float64Array;
    totalWeightedArea: number;
  }

  const buckets: TriBucket[] = [];
  const mat = new THREE.Matrix4();
  const posVec = new THREE.Vector3();
  const rotEuler = new THREE.Euler();
  const quat = new THREE.Quaternion();
  const scaleVec = new THREE.Vector3();
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const cross = new THREE.Vector3();

  let grandTotalWeight = 0;

  for (let pIdx = 0; pIdx < clampedPrimitives.length; pIdx++) {
    const spec = clampedPrimitives[pIdx];
    const weight = clampNum(spec.weight, 0.05, 20, 1.0);
    const layer = clampNum(
      spec.layer,
      0,
      1,
      clampedPrimitives.length > 1 ? pIdx / (clampedPrimitives.length - 1) : 0.4
    );

    const pos = sanitizeVec3(spec.position, -10, 10, [0, 0, 0]);
    const rot = sanitizeVec3(spec.rotation, -Math.PI * 4, Math.PI * 4, [0, 0, 0]);
    const scl = sanitizeVec3(spec.scale, 0.05, 8, [1, 1, 1]);

    posVec.set(pos[0], pos[1], pos[2]);
    rotEuler.set(rot[0], rot[1], rot[2], 'XYZ');
    quat.setFromEuler(rotEuler);
    scaleVec.set(scl[0], scl[1], scl[2]);
    mat.compose(posVec, quat, scaleVec);

    const rawGeom = buildPrimitiveGeometry(spec);
    const geom = rawGeom.index ? rawGeom.toNonIndexed() : rawGeom;
    if (geom !== rawGeom) rawGeom.dispose();
    geom.applyMatrix4(mat);

    const posAttr = geom.getAttribute('position');
    const triCount = Math.floor(posAttr.count / 3);
    const verts = new Float32Array(triCount * 9);
    const cdf = new Float64Array(triCount);

    let accumArea = 0;
    for (let t = 0; t < triCount; t++) {
      const baseV = t * 3;
      va.fromBufferAttribute(posAttr, baseV);
      vb.fromBufferAttribute(posAttr, baseV + 1);
      vc.fromBufferAttribute(posAttr, baseV + 2);

      const dst = t * 9;
      verts[dst] = va.x;
      verts[dst + 1] = va.y;
      verts[dst + 2] = va.z;
      verts[dst + 3] = vb.x;
      verts[dst + 4] = vb.y;
      verts[dst + 5] = vb.z;
      verts[dst + 6] = vc.x;
      verts[dst + 7] = vc.y;
      verts[dst + 8] = vc.z;

      ab.subVectors(vb, va);
      ac.subVectors(vc, va);
      cross.crossVectors(ab, ac);
      const area = Math.max(1e-7, 0.5 * cross.length()) * weight;
      accumArea += area;
      cdf[t] = accumArea;
    }

    geom.dispose();

    if (triCount > 0 && accumArea > 0) {
      buckets.push({
        verts,
        triCount,
        layer,
        cdf,
        totalWeightedArea: accumArea
      });
      grandTotalWeight += accumArea;
    }
  }

  if (buckets.length === 0 || grandTotalWeight <= 0) {
    throw new Error('Failed to build finite surface triangles from primitives blueprint.');
  }

  const positions = new Float32Array(safeCount * 3);
  const layers = new Float32Array(safeCount);
  const rng = createDeterministicRng(0x85a3c7e1 ^ clampedPrimitives.length);

  // Build bucket-level CDF
  const bucketCdf = new Float64Array(buckets.length);
  let running = 0;
  for (let b = 0; b < buckets.length; b++) {
    running += buckets[b].totalWeightedArea;
    bucketCdf[b] = running;
  }

  const binarySearchCdf = (arr: Float64Array, target: number): number => {
    let lo = 0;
    let hi = arr.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid] < target) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return lo;
  };

  for (let i = 0; i < safeCount; i++) {
    // Stratified primary draw over global area CDF guarantees uniform primitive coverage
    const strata = (i + rng()) / safeCount;
    const targetGlobal = strata * grandTotalWeight;
    const bIdx = binarySearchCdf(bucketCdf, targetGlobal);
    const bucket = buckets[bIdx];

    const localTarget = rng() * bucket.totalWeightedArea;
    const tIdx = binarySearchCdf(bucket.cdf, localTarget);
    const base = tIdx * 9;

    // Uniform barycentric triangle coordinates
    let r1 = rng();
    let r2 = rng();
    if (r1 + r2 > 1) {
      r1 = 1 - r1;
      r2 = 1 - r2;
    }
    const r0 = 1 - r1 - r2;

    const outIdx = i * 3;
    positions[outIdx] =
      bucket.verts[base] * r0 + bucket.verts[base + 3] * r1 + bucket.verts[base + 6] * r2;
    positions[outIdx + 1] =
      bucket.verts[base + 1] * r0 + bucket.verts[base + 4] * r1 + bucket.verts[base + 7] * r2;
    positions[outIdx + 2] =
      bucket.verts[base + 2] * r0 + bucket.verts[base + 5] * r1 + bucket.verts[base + 8] * r2;
    layers[i] = bucket.layer;
  }

  normalizePointCloudInPlace(positions, safeCount, maxRadius);
  return { positions, layers };
}

// ============================================================================
// Mode 2 — `svg`: Strictly Sanitized 2.5D SVG-to-Hologram Extruder (Zero DOM)
// ============================================================================

export class UnsafeSvgError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnsafeSvgError';
  }
}

interface Segment2D {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  len: number;
  shapeIdx: number;
}

const DANGEROUS_SVG_PATTERNS: readonly RegExp[] = [
  /<\s*script\b/i,
  /<\s*\/\s*script\b/i,
  /<\s*foreignobject\b/i,
  /<\s*iframe\b/i,
  /<\s*object\b/i,
  /<\s*embed\b/i,
  /<\s*style\b/i,
  /<!\s*(?:entity|doctype)\b/i,
  /\bon[a-z]{2,24}\s*=/i,
  /(?:javascript|vbscript|data)\s*:/i,
  /(?:https?|ftp|file)\s*:/i,
  /\b(?:xlink:href|href)\s*=/i
];

export function validateSafeSvgPayload(rawSvg: string): string {
  if (typeof rawSvg !== 'string') {
    throw new UnsafeSvgError('SVG payload must be a string.');
  }
  const trimmed = rawSvg.trim();
  if (!trimmed) {
    throw new UnsafeSvgError('SVG payload cannot be empty.');
  }
  const byteLen = new TextEncoder().encode(trimmed).length;
  if (byteLen > MAX_SVG_BYTES) {
    throw new UnsafeSvgError(`SVG payload exceeds maximum safe size (${MAX_SVG_BYTES} bytes).`);
  }

  // Strip safe xmlns="http://www.w3.org/2000/svg" declaration before scanning for external URLs
  const strippedXmlns = trimmed.replace(
    /\bxmlns(?::svg)?\s*=\s*(?:"http:\/\/www\.w3\.org\/2000\/svg"|'http:\/\/www\.w3\.org\/2000\/svg')/gi,
    ''
  );

  for (const pat of DANGEROUS_SVG_PATTERNS) {
    if (pat.test(strippedXmlns)) {
      throw new UnsafeSvgError('Rejected unsafe SVG content (scripts, handlers, or external URLs disallowed).');
    }
  }

  return trimmed;
}

function readSvgAttr(attrsStr: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrsStr.match(re);
  if (!m) return null;
  return (m[1] ?? m[2] ?? '').trim();
}

function readSvgNumberAttr(attrsStr: string, name: string, fallback = 0): number {
  const raw = readSvgAttr(attrsStr, name);
  if (raw === null) return fallback;
  const n = Number.parseFloat(raw);
  return Number.isFinite(n) ? n : fallback;
}

function parseSvgPointsList(rawPoints: string): Array<[number, number]> {
  const nums = rawPoints.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!nums || nums.length < 4) return [];
  const pts: Array<[number, number]> = [];
  for (let i = 0; i + 1 < nums.length && pts.length < 512; i += 2) {
    const x = Number.parseFloat(nums[i]);
    const y = Number.parseFloat(nums[i + 1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      pts.push([x, y]);
    }
  }
  return pts;
}

function pushPolylineSegments(
  out: Segment2D[],
  pts: Array<[number, number]>,
  closed: boolean,
  shapeIdx: number
): void {
  if (pts.length < 2) return;
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len > 1e-6) {
      out.push({ x0, y0, x1, y1, len, shapeIdx });
    }
  }
  if (closed && pts.length >= 3) {
    const [x0, y0] = pts[pts.length - 1];
    const [x1, y1] = pts[0];
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len > 1e-6) {
      out.push({ x0, y0, x1, y1, len, shapeIdx });
    }
  }
}

function sampleSvgPathData(d: string, shapeIdx: number, out: Segment2D[]): void {
  const tokenRe = /[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g;
  const tokens = d.match(tokenRe);
  if (!tokens || tokens.length === 0) return;

  let idx = 0;
  let cmd = '';
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let prevCtrlX = 0;
  let prevCtrlY = 0;
  let prevCmd = '';
  let commandsProcessed = 0;

  const isLetter = (s: string | undefined): boolean => Boolean(s && /^[a-zA-Z]$/.test(s));
  const nextNum = (): number => {
    if (idx >= tokens.length || isLetter(tokens[idx])) return NaN;
    const v = Number.parseFloat(tokens[idx++]);
    return Number.isFinite(v) ? v : NaN;
  };

  const addSeg = (x0: number, y0: number, x1: number, y1: number) => {
    const len = Math.hypot(x1 - x0, y1 - y0);
    if (len > 1e-6) {
      out.push({ x0, y0, x1, y1, len, shapeIdx });
    }
  };

  while (idx < tokens.length && commandsProcessed < MAX_SVG_PATH_COMMANDS) {
    if (isLetter(tokens[idx])) {
      cmd = tokens[idx++];
    } else if (!cmd) {
      idx++;
      continue;
    }

    commandsProcessed++;
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;

    if (upper === 'M') {
      const x = nextNum();
      const y = nextNum();
      if (Number.isNaN(x) || Number.isNaN(y)) break;
      cx = rel ? cx + x : x;
      cy = rel ? cy + y : y;
      sx = cx;
      sy = cy;
      prevCtrlX = cx;
      prevCtrlY = cy;
      prevCmd = cmd;
      // Subsequent coordinate pairs after M/m are implicit L/l
      cmd = rel ? 'l' : 'L';
    } else if (upper === 'L') {
      const x = nextNum();
      const y = nextNum();
      if (Number.isNaN(x) || Number.isNaN(y)) break;
      const nx = rel ? cx + x : x;
      const ny = rel ? cy + y : y;
      addSeg(cx, cy, nx, ny);
      cx = nx;
      cy = ny;
      prevCtrlX = cx;
      prevCtrlY = cy;
      prevCmd = cmd;
    } else if (upper === 'H') {
      const x = nextNum();
      if (Number.isNaN(x)) break;
      const nx = rel ? cx + x : x;
      addSeg(cx, cy, nx, cy);
      cx = nx;
      prevCtrlX = cx;
      prevCtrlY = cy;
      prevCmd = cmd;
    } else if (upper === 'V') {
      const y = nextNum();
      if (Number.isNaN(y)) break;
      const ny = rel ? cy + y : y;
      addSeg(cx, cy, cx, ny);
      cy = ny;
      prevCtrlX = cx;
      prevCtrlY = cy;
      prevCmd = cmd;
    } else if (upper === 'Q' || upper === 'T') {
      let qx: number;
      let qy: number;
      if (upper === 'Q') {
        const rx = nextNum();
        const ry = nextNum();
        if (Number.isNaN(rx) || Number.isNaN(ry)) break;
        qx = rel ? cx + rx : rx;
        qy = rel ? cy + ry : ry;
      } else {
        const hadQuad = prevCmd.toUpperCase() === 'Q' || prevCmd.toUpperCase() === 'T';
        qx = hadQuad ? 2 * cx - prevCtrlX : cx;
        qy = hadQuad ? 2 * cy - prevCtrlY : cy;
      }
      const ex = nextNum();
      const ey = nextNum();
      if (Number.isNaN(ex) || Number.isNaN(ey)) break;
      const nx = rel ? cx + ex : ex;
      const ny = rel ? cy + ey : ey;

      const steps = 10;
      let px = cx;
      let py = cy;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const it = 1 - t;
        const tx = it * it * cx + 2 * it * t * qx + t * t * nx;
        const ty = it * it * cy + 2 * it * t * qy + t * t * ny;
        addSeg(px, py, tx, ty);
        px = tx;
        py = ty;
      }
      prevCtrlX = qx;
      prevCtrlY = qy;
      cx = nx;
      cy = ny;
      prevCmd = cmd;
    } else if (upper === 'C' || upper === 'S') {
      let c1x: number;
      let c1y: number;
      if (upper === 'C') {
        const rx1 = nextNum();
        const ry1 = nextNum();
        if (Number.isNaN(rx1) || Number.isNaN(ry1)) break;
        c1x = rel ? cx + rx1 : rx1;
        c1y = rel ? cy + ry1 : ry1;
      } else {
        const hadCubic = prevCmd.toUpperCase() === 'C' || prevCmd.toUpperCase() === 'S';
        c1x = hadCubic ? 2 * cx - prevCtrlX : cx;
        c1y = hadCubic ? 2 * cy - prevCtrlY : cy;
      }
      const rx2 = nextNum();
      const ry2 = nextNum();
      const ex = nextNum();
      const ey = nextNum();
      if (Number.isNaN(rx2) || Number.isNaN(ry2) || Number.isNaN(ex) || Number.isNaN(ey)) break;
      const c2x = rel ? cx + rx2 : rx2;
      const c2y = rel ? cy + ry2 : ry2;
      const nx = rel ? cx + ex : ex;
      const ny = rel ? cy + ey : ey;

      const steps = 12;
      let px = cx;
      let py = cy;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const it = 1 - t;
        const tx =
          it * it * it * cx +
          3 * it * it * t * c1x +
          3 * it * t * t * c2x +
          t * t * t * nx;
        const ty =
          it * it * it * cy +
          3 * it * it * t * c1y +
          3 * it * t * t * c2y +
          t * t * t * ny;
        addSeg(px, py, tx, ty);
        px = tx;
        py = ty;
      }
      prevCtrlX = c2x;
      prevCtrlY = c2y;
      cx = nx;
      cy = ny;
      prevCmd = cmd;
    } else if (upper === 'A') {
      const rx = Math.abs(nextNum());
      const ry = Math.abs(nextNum());
      nextNum(); // x-axis-rotation
      nextNum(); // large-arc-flag
      const sweep = nextNum();
      const ex = nextNum();
      const ey = nextNum();
      if (Number.isNaN(ex) || Number.isNaN(ey)) break;
      const nx = rel ? cx + ex : ex;
      const ny = rel ? cy + ey : ey;
      // Smooth curved arc approximation between (cx,cy) and (nx,ny)
      const mx = (cx + nx) * 0.5;
      const my = (cy + ny) * 0.5;
      const dx = nx - cx;
      const dy = ny - cy;
      const chord = Math.hypot(dx, dy);
      const bulge = chord > 1e-4 ? Math.min(Math.max(rx, ry) * 0.45, chord * 0.45) : 0;
      const sign = sweep ? 1 : -1;
      const ctrlX = chord > 1e-4 ? mx - (dy / chord) * bulge * sign : mx;
      const ctrlY = chord > 1e-4 ? my + (dx / chord) * bulge * sign : my;
      const steps = 10;
      let px = cx;
      let py = cy;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const it = 1 - t;
        const tx = it * it * cx + 2 * it * t * ctrlX + t * t * nx;
        const ty = it * it * cy + 2 * it * t * ctrlY + t * t * ny;
        addSeg(px, py, tx, ty);
        px = tx;
        py = ty;
      }
      cx = nx;
      cy = ny;
      prevCtrlX = cx;
      prevCtrlY = cy;
      prevCmd = cmd;
    } else if (upper === 'Z') {
      addSeg(cx, cy, sx, sy);
      cx = sx;
      cy = sy;
      prevCtrlX = cx;
      prevCtrlY = cy;
      prevCmd = cmd;
      cmd = '';
    } else {
      // Unrecognized command token -> skip safely
      cmd = '';
    }
  }
}

export function sanitizeAndParseSvgSegments(rawSvg: string): Segment2D[] {
  const safeSvg = validateSafeSvgPayload(rawSvg);
  const segments: Segment2D[] = [];
  const tagRe = /<\s*(path|circle|ellipse|rect|line|polygon|polyline)\b([^>]*?)\/?\s*>/gi;

  let match: RegExpExecArray | null;
  let elemCount = 0;

  while ((match = tagRe.exec(safeSvg)) !== null && elemCount < MAX_SVG_ELEMENTS) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] || '';
    const shapeIdx = elemCount++;

    if (tag === 'path') {
      const d = readSvgAttr(attrs, 'd');
      if (d) sampleSvgPathData(d, shapeIdx, segments);
    } else if (tag === 'circle') {
      const cx = readSvgNumberAttr(attrs, 'cx', 0);
      const cy = readSvgNumberAttr(attrs, 'cy', 0);
      const r = Math.abs(readSvgNumberAttr(attrs, 'r', 0));
      if (r > 1e-4) {
        const steps = 36;
        const pts: Array<[number, number]> = [];
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
        pushPolylineSegments(segments, pts, true, shapeIdx);
      }
    } else if (tag === 'ellipse') {
      const cx = readSvgNumberAttr(attrs, 'cx', 0);
      const cy = readSvgNumberAttr(attrs, 'cy', 0);
      const rx = Math.abs(readSvgNumberAttr(attrs, 'rx', 0));
      const ry = Math.abs(readSvgNumberAttr(attrs, 'ry', 0));
      if (rx > 1e-4 && ry > 1e-4) {
        const steps = 36;
        const pts: Array<[number, number]> = [];
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
        }
        pushPolylineSegments(segments, pts, true, shapeIdx);
      }
    } else if (tag === 'rect') {
      const x = readSvgNumberAttr(attrs, 'x', 0);
      const y = readSvgNumberAttr(attrs, 'y', 0);
      const w = Math.abs(readSvgNumberAttr(attrs, 'width', 0));
      const h = Math.abs(readSvgNumberAttr(attrs, 'height', 0));
      if (w > 1e-4 && h > 1e-4) {
        pushPolylineSegments(
          segments,
          [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h]
          ],
          true,
          shapeIdx
        );
      }
    } else if (tag === 'line') {
      const x1 = readSvgNumberAttr(attrs, 'x1', 0);
      const y1 = readSvgNumberAttr(attrs, 'y1', 0);
      const x2 = readSvgNumberAttr(attrs, 'x2', 0);
      const y2 = readSvgNumberAttr(attrs, 'y2', 0);
      pushPolylineSegments(
        segments,
        [
          [x1, y1],
          [x2, y2]
        ],
        false,
        shapeIdx
      );
    } else if (tag === 'polygon' || tag === 'polyline') {
      const rawPts = readSvgAttr(attrs, 'points');
      if (rawPts) {
        pushPolylineSegments(segments, parseSvgPointsList(rawPts), tag === 'polygon', shapeIdx);
      }
    }
  }

  // Also allow raw bare SVG path `d` string if user/AI passed just "M 0 0 L 10 10 ..." without <svg>
  if (segments.length === 0 && !safeSvg.includes('<')) {
    sampleSvgPathData(safeSvg, 0, segments);
  }

  if (segments.length === 0) {
    throw new UnsafeSvgError('SVG contains no supported geometric path or shape primitives.');
  }

  return segments;
}

/**
 * Mode 2 — `svg`: Sanitizes SVG geometry (zero DOM), samples contour segments proportionally,
 * and extrudes points across discrete Z-depth planes for crisp 2.5D holographic emblems.
 */
export function sampleSvgPointCloud(
  spec: HologramSvgSpec,
  particleCount: number,
  maxRadius = HOLOGRAM_STAGE_MAX_RADIUS
): { positions: Float32Array; layers: Float32Array; zSpan: number } {
  const safeCount = Math.max(1, Math.min(40000, Math.floor(particleCount)));
  const segments = sanitizeAndParseSvgSegments(spec.svg);
  const depth = clampNum(spec.depth, 0.04, 0.72, 0.28);
  const layerCount = Math.round(clampNum(spec.layers, 1, 12, 5));

  // Normalize 2D coordinates before applying crisp metric Z-depth extrusion so Z-thickness
  // stays proportional regardless of whether SVG viewBox is 24x24 or 1000x1000.
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let totalLen = 0;

  for (const s of segments) {
    if (s.x0 < minX) minX = s.x0;
    if (s.x1 < minX) minX = s.x1;
    if (s.x0 > maxX) maxX = s.x0;
    if (s.x1 > maxX) maxX = s.x1;
    if (s.y0 < minY) minY = s.y0;
    if (s.y1 < minY) minY = s.y1;
    if (s.y0 > maxY) maxY = s.y0;
    if (s.y1 > maxY) maxY = s.y1;
    totalLen += s.len;
  }

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const halfDiag = Math.max(1e-4, Math.hypot((maxX - minX) * 0.5, (maxY - minY) * 0.5));
  const xyScale = (maxRadius * 0.94) / halfDiag;

  const segCdf = new Float64Array(segments.length);
  let accum = 0;
  for (let i = 0; i < segments.length; i++) {
    accum += segments[i].len;
    segCdf[i] = accum;
  }

  const positions = new Float32Array(safeCount * 3);
  const layers = new Float32Array(safeCount);
  const rng = createDeterministicRng(0x41e7b913 ^ segments.length);

  for (let i = 0; i < safeCount; i++) {
    const targetLen = ((i + rng()) / safeCount) * totalLen;
    let lo = 0;
    let hi = segCdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (segCdf[mid] < targetLen) lo = mid + 1;
      else hi = mid;
    }
    const seg = segments[lo];
    const u = rng();
    const rawX = seg.x0 + (seg.x1 - seg.x0) * u;
    const rawY = seg.y0 + (seg.y1 - seg.y0) * u;

    // Flip SVG Y-down -> WebGL Y-up
    const nx = (rawX - cx) * xyScale;
    const ny = -(rawY - cy) * xyScale;

    // Assign discrete 2.5D Z-plane layer + micro thickness jitter for volumetric holographic depth
    const layerIndex = i % layerCount;
    const layerNorm = layerCount > 1 ? layerIndex / (layerCount - 1) : 0.5;
    const zPlane = (layerNorm - 0.5) * depth + (rng() - 0.5) * 0.012;

    // Slight bevel taper on front/rear extrusion planes for architectural depth
    const bevelScale = 1.0 - Math.abs(layerNorm - 0.5) * 0.06;

    const outIdx = i * 3;
    positions[outIdx] = nx * bevelScale;
    positions[outIdx + 1] = ny * bevelScale;
    positions[outIdx + 2] = zPlane;
    layers[i] = layerNorm;
  }

  normalizePointCloudInPlace(positions, safeCount, maxRadius);

  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < safeCount; i++) {
    const z = positions[i * 3 + 2];
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  return { positions, layers, zSpan: Math.max(0, maxZ - minZ) };
}

// ============================================================================
// Validation, Preset Resolution & Slash-Command Parsing
// ============================================================================

export function resolveHologramPresetId(raw: string): HologramPresetId | null {
  const clean = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!clean) return null;
  if (clean === 'dna' || clean === 'helix' || clean === 'double_helix') return 'dna';
  if (clean === 'mobius' || clean === 'moebius' || clean === 'strip') return 'mobius';
  if (clean === 'latveria_crest' || clean === 'latveria' || clean === 'crest' || clean === 'doom') {
    return 'latveria_crest';
  }
  if (clean === 'shield' || clean === 'aegis') return 'shield';
  if (clean === 'atom' || clean === 'nucleus' || clean === 'quantum') return 'atom';
  if (clean === 'torus_knot' || clean === 'torus' || clean === 'knot' || clean === 'trefoil') {
    return 'torus_knot';
  }
  return null;
}

export function validateMorphHologramArgs(
  rawArgs: Record<string, unknown>
): ValidatedMorphCommand {
  const modeRaw = typeof rawArgs.mode === 'string' ? rawArgs.mode.trim().toLowerCase() : '';
  const presetRaw = typeof rawArgs.preset === 'string' ? rawArgs.preset.trim() : '';
  const customLabel =
    typeof rawArgs.label === 'string' && rawArgs.label.trim()
      ? rawArgs.label.trim().slice(0, 48).toUpperCase()
      : '';

  if (modeRaw === 'reset' || presetRaw.toLowerCase() === 'reset') {
    return {
      mode: 'reset',
      label: 'SOVEREIGN CORE'
    };
  }

  if (modeRaw === 'preset' || (!modeRaw && presetRaw)) {
    const presetId = resolveHologramPresetId(presetRaw || 'dna');
    if (!presetId) {
      throw new Error(
        `Unknown hologram preset "${presetRaw}". Valid presets: ${HOLOGRAM_PRESET_IDS.join(', ')}.`
      );
    }
    const entry = HOLOGRAM_PRESET_REGISTRY[presetId];
    const resolved = validateMorphHologramArgs(entry.request as unknown as Record<string, unknown>);
    return {
      ...resolved,
      preset: presetId,
      label: customLabel || entry.label
    };
  }

  if (modeRaw === 'primitives' || (!modeRaw && Array.isArray(rawArgs.primitives))) {
    if (!Array.isArray(rawArgs.primitives) || rawArgs.primitives.length === 0) {
      throw new Error('Mode "primitives" requires a non-empty primitives array.');
    }
    const sanitized: HologramPrimitiveSpec[] = [];
    for (const item of rawArgs.primitives.slice(0, MAX_PRIMITIVE_PARTS)) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const kind = typeof obj.kind === 'string' ? (obj.kind.trim().toLowerCase() as HologramPrimitiveKind) : null;
      if (!kind || !VALID_PRIMITIVE_KINDS.has(kind)) continue;
      sanitized.push({
        kind,
        position: sanitizeVec3(obj.position, -10, 10, [0, 0, 0]),
        rotation: sanitizeVec3(obj.rotation, -Math.PI * 4, Math.PI * 4, [0, 0, 0]),
        scale: sanitizeVec3(obj.scale, 0.05, 8, [1, 1, 1]),
        radius: clampNum(obj.radius, 0.04, 4.0, 0.55),
        tube: clampNum(obj.tube, 0.015, 1.5, 0.14),
        height: clampNum(obj.height, 0.05, 6.0, 1.1),
        weight: clampNum(obj.weight, 0.05, 20, 1.0),
        layer: obj.layer !== undefined ? clampNum(obj.layer, 0, 1, 0.5) : undefined
      });
    }
    if (sanitized.length === 0) {
      throw new Error('No valid 3D primitives found in primitives blueprint.');
    }
    return {
      mode: 'primitives',
      label: customLabel || '3D BLUEPRINT',
      primitives: sanitized
    };
  }

  if (modeRaw === 'svg' || (!modeRaw && typeof rawArgs.svg === 'string')) {
    const svgText = typeof rawArgs.svg === 'string' ? rawArgs.svg : '';
    validateSafeSvgPayload(svgText);
    return {
      mode: 'svg',
      label: customLabel || '2.5D SVG HOLOGRAM',
      svgSpec: {
        svg: svgText,
        depth: clampNum(rawArgs.depth, 0.04, 0.72, 0.28),
        layers: Math.round(clampNum(rawArgs.layers, 1, 12, 5))
      }
    };
  }

  if (
    modeRaw === 'parametric' ||
    (!modeRaw && (typeof rawArgs.x === 'string' || typeof rawArgs.parametric === 'object'))
  ) {
    const src =
      rawArgs.parametric && typeof rawArgs.parametric === 'object'
        ? (rawArgs.parametric as Record<string, unknown>)
        : rawArgs;
    const x = typeof src.x === 'string' ? src.x.trim() : '';
    const y = typeof src.y === 'string' ? src.y.trim() : '';
    const z = typeof src.z === 'string' ? src.z.trim() : '';
    if (!x || !y || !z) {
      throw new Error('Mode "parametric" requires string equations for x, y, and z.');
    }
    // Fail fast on syntax or security violation before touching the worker
    parseMathExpression(x);
    parseMathExpression(y);
    parseMathExpression(z);

    const parseRange = (r: unknown, fallback: [number, number]): [number, number] => {
      if (!Array.isArray(r) || r.length < 2) return fallback;
      const a = Number(r[0]);
      const b = Number(r[1]);
      if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 1e-6) return fallback;
      return [a, b];
    };

    return {
      mode: 'parametric',
      label: customLabel || 'PARAMETRIC FIELD',
      parametricSpec: {
        x,
        y,
        z,
        uRange: parseRange(src.uRange, [0, Math.PI * 2]),
        vRange: parseRange(src.vRange, [0, Math.PI * 2]),
        t: clampNum(src.t, -1e3, 1e3, 0),
        scale: clampNum(src.scale, 0.25, 1.0, 0.96)
      }
    };
  }

  throw new Error(
    `Invalid morph_hologram payload (mode="${modeRaw || 'missing'}"). Expected primitives, svg, parametric, preset, or reset.`
  );
}

export function parseMorphSlashArg(rawArg: string): ValidatedMorphCommand {
  const trimmed = rawArg.trim();
  if (!trimmed || trimmed.toLowerCase() === 'reset' || trimmed.toLowerCase() === 'core') {
    return { mode: 'reset', label: 'SOVEREIGN CORE' };
  }
  if (trimmed.startsWith('{')) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error('Invalid JSON payload passed to /morph.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('/morph JSON payload must be an object.');
    }
    return validateMorphHologramArgs(parsed as Record<string, unknown>);
  }
  const presetId = resolveHologramPresetId(trimmed);
  if (!presetId) {
    throw new Error(
      `Unknown /morph target "${trimmed}". Try: ${HOLOGRAM_PRESET_IDS.join(', ')}, or reset.`
    );
  }
  return validateMorphHologramArgs({ mode: 'preset', preset: presetId });
}

// ============================================================================
// Off-Thread Parametric Worker Client (Hard Timeout + Safe Respawn)
// ============================================================================

export class ParametricHologramWorkerClient {
  private worker: Worker | null = null;
  private reqSeq = 0;
  private activeRequestId: string | null = null;
  private activeTimer: ReturnType<typeof setTimeout> | null = null;
  private activeReject: ((err: Error) => void) | null = null;
  private activeResolve: ((res: { positions: Float32Array; layers: Float32Array; elapsedMs: number }) => void) | null = null;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('../workers/parametric.worker.ts', import.meta.url), {
        type: 'module'
      });
      this.worker.onmessage = (ev: MessageEvent<ParametricWorkerResponse>) => {
        this.handleMessage(ev.data);
      };
      this.worker.onerror = (ev) => {
        const msg = ev.message || 'Parametric math worker encountered an error.';
        this.rejectActiveAndReset(new Error(msg), true);
      };
    }
    return this.worker;
  }

  private clearActiveTimer(): void {
    if (this.activeTimer !== null) {
      clearTimeout(this.activeTimer);
      this.activeTimer = null;
    }
  }

  private rejectActiveAndReset(err: Error, terminateWorker: boolean): void {
    this.clearActiveTimer();
    const rej = this.activeReject;
    this.activeRequestId = null;
    this.activeResolve = null;
    this.activeReject = null;
    if (terminateWorker && this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    rej?.(err);
  }

  private handleMessage(msg: ParametricWorkerResponse): void {
    if (!msg || msg.requestId !== this.activeRequestId) return;
    this.clearActiveTimer();
    const res = this.activeResolve;
    const rej = this.activeReject;
    this.activeRequestId = null;
    this.activeResolve = null;
    this.activeReject = null;

    if (msg.ok) {
      res?.({
        positions: msg.positions,
        layers: msg.layers,
        elapsedMs: msg.elapsedMs
      });
    } else {
      rej?.(new Error(msg.error));
    }
  }

  public evaluate(
    spec: HologramParametricSpec,
    particleCount: number,
    timeoutMs = PARAMETRIC_WORKER_TIMEOUT_MS
  ): Promise<{ positions: Float32Array; layers: Float32Array; elapsedMs: number }> {
    // Fallback cleanly in non-Worker environments (e.g. headless Node unit tests)
    if (typeof Worker === 'undefined') {
      const t0 = performance.now();
      const { positions, layers } = evaluateParametricPointCloud(spec, particleCount);
      return Promise.resolve({
        positions,
        layers,
        elapsedMs: Math.max(1, Math.round(performance.now() - t0))
      });
    }

    if (this.activeRequestId) {
      this.rejectActiveAndReset(new Error('Superseded by newer hologram morph request.'), false);
    }

    const requestId = `param_${++this.reqSeq}_${Date.now()}`;
    const worker = this.ensureWorker();

    return new Promise((resolve, reject) => {
      this.activeRequestId = requestId;
      this.activeResolve = resolve;
      this.activeReject = reject;

      this.activeTimer = setTimeout(() => {
        this.rejectActiveAndReset(
          new Error(`Parametric math worker timed out after ${timeoutMs}ms.`),
          true
        );
      }, Math.max(250, timeoutMs));

      const payload: ParametricWorkerRequest = {
        requestId,
        spec,
        particleCount,
        maxRadius: HOLOGRAM_STAGE_MAX_RADIUS
      };
      worker.postMessage(payload);
    });
  }

  public dispose(): void {
    this.clearActiveTimer();
    this.activeRequestId = null;
    this.activeResolve = null;
    this.activeReject = null;
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}

export async function generateHologramPointCloud(
  command: ValidatedMorphCommand,
  particleCount: number,
  workerClient?: ParametricHologramWorkerClient
): Promise<HologramPointCloudResult> {
  if (command.mode === 'reset') {
    throw new Error('Reset command does not generate a target point cloud.');
  }

  const t0 = performance.now();

  if (command.mode === 'primitives' && command.primitives) {
    const { positions, layers } = samplePrimitivesPointCloud(command.primitives, particleCount);
    return {
      positions,
      layers,
      mode: 'primitives',
      label: command.label,
      particleCount,
      elapsedMs: Math.max(1, Math.round(performance.now() - t0))
    };
  }

  if (command.mode === 'svg' && command.svgSpec) {
    const { positions, layers } = sampleSvgPointCloud(command.svgSpec, particleCount);
    return {
      positions,
      layers,
      mode: 'svg',
      label: command.label,
      particleCount,
      elapsedMs: Math.max(1, Math.round(performance.now() - t0))
    };
  }

  if (command.mode === 'parametric' && command.parametricSpec) {
    const evalRes = workerClient
      ? await workerClient.evaluate(command.parametricSpec, particleCount)
      : (() => {
          const r = evaluateParametricPointCloud(command.parametricSpec, particleCount);
          return {
            positions: r.positions,
            layers: r.layers,
            elapsedMs: Math.max(1, Math.round(performance.now() - t0))
          };
        })();
    return {
      positions: evalRes.positions,
      layers: evalRes.layers,
      mode: 'parametric',
      label: command.label,
      particleCount,
      elapsedMs: evalRes.elapsedMs
    };
  }

  throw new Error(`Incomplete hologram command for mode "${command.mode}".`);
}
