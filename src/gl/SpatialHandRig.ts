import * as THREE from 'three';
import type { ThemeId } from '../types/protocol';
import type { SpatialHandPose } from '../utils/spatial-protocol';
import type {
  SpatialFlightVisualState,
  SpatialHandVisualSlotState
} from '../utils/spatial-flight';

export const HAND_RIG_CONSTANTS = {
  baseDepth: 1.45,
  depthParallaxRange: 0.24,
  minDepth: 1.12,
  maxDepth: 1.78,
  outerRadius: 0.092,
  innerRadiusOpen: 0.074,
  innerRadiusLock: 0.028,
  innerRadiusFist: 0.024,
  dwellRadius: 0.106,
  edgeArcRadius: 0.118,
  tetherClearance: 0.104,
  tetherMidGap: 0.026,
  openOuterOpacity: 0.25,
  pinchOuterOpacity: 0.88,
  fistOuterOpacity: 0.82,
  lockedOuterOpacity: 0.34,
  fadeInTauSec: 0.065,
  fadeOutTauSec: 0.11
} as const;

export type HandVisualMode = 'OPEN' | 'PRE_CLUTCH' | 'PINCH' | 'FIST' | 'LOCKED';

export interface HandRingVisualStyle {
  mode: HandVisualMode;
  tension: number;
  outerScale: number;
  outerOpacity: number;
  innerRadius: number;
  innerOpacity: number;
  showLockPip: boolean;
  showBrakeCross: boolean;
  showDwellArc: boolean;
  dwellProgress: number;
  edgeCueOpacity: number;
  edgeCueAngleRad: number;
}

export interface CameraLocalHandProjection {
  x: number;
  y: number;
  z: number;
  depth: number;
  fovScale: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface TetherGeometryLayout {
  visible: boolean;
  lineVisible: boolean;
  start: Vec3Like;
  end: Vec3Like;
  midGapStart: Vec3Like;
  midGapEnd: Vec3Like;
  midpoint: Vec3Like;
  length: number;
  angleRad: number;
}

export interface SpatialHandRigUpdateParams {
  dt: number;
  camera: THREE.PerspectiveCamera;
  primaryColor: THREE.Color;
  theme: ThemeId;
  camCoreDist: number;
  hologramActive: boolean;
  elapsedTime: number;
}

const RING_SEGMENTS = 64;
const EDGE_ARC_SEGMENTS = 24;
const REF_TAN_HALF_FOV = Math.tan(THREE.MathUtils.degToRad(26.0));
const FADE_ZERO_EPS = 0.004;
const FADE_ONE_EPS = 0.996;

const COLOR_TITANIUM = new THREE.Color('#CBD5E1');
const COLOR_AMBER_WARM = new THREE.Color('#FBBF24');
const COLOR_AMBER_LOCK = new THREE.Color('#FDE68A');
const COLOR_FIST_BRAKE = new THREE.Color('#FB923C');
const COLOR_DWELL_ARC = new THREE.Color('#FEF3C7');
const COLOR_EDGE_WARN = new THREE.Color('#F97316');
const COLOR_OBSIDIAN_UNDERLAY = new THREE.Color('#05080E');

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Maps analog `pinch` (0..1) and canonical pose into continuous pre-clutch tension in [0, 1].
 * Monotonically tracks thumb-index approach before snapping cleanly to 1.0 on `PINCH`.
 */
export function computePreClutchTension(pinch: number, pose: SpatialHandPose): number {
  if (pose === 'FIST') return 0;
  if (pose === 'PINCH') return 1;
  const safePinch = Number.isFinite(pinch) ? clamp(pinch, 0, 1) : 0;
  const norm = clamp((safePinch - 0.08) / 0.74, 0, 1);
  return Math.pow(norm, 1.08) * 0.92;
}

/**
 * Computes the inner indicator ring radius as analog pre-clutch tension contracts toward clutch lock.
 */
export function computeInnerRingRadius(tension: number, pose: SpatialHandPose): number {
  if (pose === 'FIST') {
    return HAND_RIG_CONSTANTS.innerRadiusFist;
  }
  const t = Number.isFinite(tension) ? clamp(tension, 0, 1) : 0;
  return lerp(HAND_RIG_CONSTANTS.innerRadiusOpen, HAND_RIG_CONSTANTS.innerRadiusLock, t);
}

/**
 * Pure visual state derivation for a single diegetic 3D palm ring.
 */
export function computeHandVisualStyle(
  slot: SpatialHandVisualSlotState,
  viewLocked: boolean
): HandRingVisualStyle {
  const edgeProx = Number.isFinite(slot.edgeProximity) ? clamp(slot.edgeProximity, 0, 1) : 0;
  const edgeCueOpacity = edgeProx > 0.01 ? edgeProx * 0.82 : 0;
  const edgeCueAngleRad =
    edgeProx > 0.01 ? Math.atan2(slot.edgeDirY, slot.edgeDirX) : 0;

  if (slot.pose === 'FIST') {
    const dwell = Number.isFinite(slot.fistDwellProgress)
      ? clamp(slot.fistDwellProgress, 0, 1)
      : 0;
    return {
      mode: 'FIST',
      tension: 0,
      outerScale: 0.84,
      outerOpacity: viewLocked ? 0.68 : HAND_RIG_CONSTANTS.fistOuterOpacity,
      innerRadius: HAND_RIG_CONSTANTS.innerRadiusFist,
      innerOpacity: 0.76,
      showLockPip: false,
      showBrakeCross: true,
      showDwellArc: dwell > 0.005,
      dwellProgress: dwell,
      edgeCueOpacity,
      edgeCueAngleRad
    };
  }

  if (viewLocked) {
    return {
      mode: 'LOCKED',
      tension: 0,
      outerScale: 0.96,
      outerOpacity: HAND_RIG_CONSTANTS.lockedOuterOpacity,
      innerRadius: HAND_RIG_CONSTANTS.innerRadiusOpen * 0.92,
      innerOpacity: 0.16,
      showLockPip: false,
      showBrakeCross: false,
      showDwellArc: false,
      dwellProgress: 0,
      edgeCueOpacity,
      edgeCueAngleRad
    };
  }

  if (slot.pose === 'PINCH') {
    return {
      mode: 'PINCH',
      tension: 1,
      outerScale: 0.92,
      outerOpacity: HAND_RIG_CONSTANTS.pinchOuterOpacity,
      innerRadius: HAND_RIG_CONSTANTS.innerRadiusLock,
      innerOpacity: 0.95,
      showLockPip: true,
      showBrakeCross: false,
      showDwellArc: false,
      dwellProgress: 0,
      edgeCueOpacity,
      edgeCueAngleRad
    };
  }

  const tension = computePreClutchTension(slot.pinch, slot.pose);
  const mode: HandVisualMode = tension >= 0.18 ? 'PRE_CLUTCH' : 'OPEN';
  return {
    mode,
    tension,
    outerScale: lerp(1.0, 0.94, tension),
    outerOpacity: lerp(HAND_RIG_CONSTANTS.openOuterOpacity, 0.62, tension),
    innerRadius: computeInnerRingRadius(tension, slot.pose),
    innerOpacity: lerp(0.16, 0.84, tension),
    showLockPip: false,
    showBrakeCross: false,
    showDwellArc: false,
    dwellProgress: 0,
    edgeCueOpacity,
    edgeCueAngleRad
  };
}

/**
 * Projects canonical RH Y-up filtered palm coords `[-1, 1]^3` into camera-local interaction space.
 * Screen XY projection stays locked across Z parallax while perspective subtly conveys hand depth.
 */
export function projectPalmToCameraLocal(
  palm: readonly [number, number, number],
  fovDeg: number,
  aspect: number
): CameraLocalHandProjection {
  const px = Number.isFinite(palm[0]) ? clamp(palm[0], -1, 1) : 0;
  const py = Number.isFinite(palm[1]) ? clamp(palm[1], -1, 1) : 0;
  const pz = Number.isFinite(palm[2]) ? clamp(palm[2], -1, 1) : 0;

  const safeFov = Number.isFinite(fovDeg) ? clamp(fovDeg, 20, 75) : 52;
  const safeAspect = Number.isFinite(aspect) ? clamp(aspect, 0.4, 3.5) : 16 / 9;

  const depth = clamp(
    HAND_RIG_CONSTANTS.baseDepth - pz * HAND_RIG_CONSTANTS.depthParallaxRange,
    HAND_RIG_CONSTANTS.minDepth,
    HAND_RIG_CONSTANTS.maxDepth
  );
  const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(safeFov * 0.5));
  const halfH = tanHalfFov * depth;
  const halfW = halfH * safeAspect;
  const spanX = Math.min(halfW * 0.78, halfH * 1.38);
  const spanY = halfH * 0.76;

  return {
    x: px * spanX,
    y: py * spanY,
    z: -depth,
    depth,
    fovScale: clamp(tanHalfFov / REF_TAN_HALF_FOV, 0.65, 1.35)
  };
}

/**
 * Computes clipped hairline endpoints and midpoint gap for the 2-hand spatial tether.
 */
export function computeTetherEndpoints(
  leftPos: Vec3Like,
  rightPos: Vec3Like,
  ringClearance: number = HAND_RIG_CONSTANTS.tetherClearance,
  midGap: number = HAND_RIG_CONSTANTS.tetherMidGap
): TetherGeometryLayout {
  const dx = rightPos.x - leftPos.x;
  const dy = rightPos.y - leftPos.y;
  const dz = rightPos.z - leftPos.z;
  const length = Math.hypot(dx, dy, dz);

  const midpoint: Vec3Like = {
    x: (leftPos.x + rightPos.x) * 0.5,
    y: (leftPos.y + rightPos.y) * 0.5,
    z: (leftPos.z + rightPos.z) * 0.5
  };

  if (!Number.isFinite(length) || length < 1e-4) {
    return {
      visible: false,
      lineVisible: false,
      start: { ...midpoint },
      end: { ...midpoint },
      midGapStart: { ...midpoint },
      midGapEnd: { ...midpoint },
      midpoint,
      length: 0,
      angleRad: 0
    };
  }

  const inv = 1 / length;
  const ux = dx * inv;
  const uy = dy * inv;
  const uz = dz * inv;
  const angleRad = Math.atan2(dy, dx);

  const minLineLen = ringClearance * 2 + midGap * 2 + 0.015;
  if (length <= minLineLen) {
    return {
      visible: true,
      lineVisible: false,
      start: { ...midpoint },
      end: { ...midpoint },
      midGapStart: { ...midpoint },
      midGapEnd: { ...midpoint },
      midpoint,
      length,
      angleRad
    };
  }

  return {
    visible: true,
    lineVisible: true,
    start: {
      x: leftPos.x + ux * ringClearance,
      y: leftPos.y + uy * ringClearance,
      z: leftPos.z + uz * ringClearance
    },
    end: {
      x: rightPos.x - ux * ringClearance,
      y: rightPos.y - uy * ringClearance,
      z: rightPos.z - uz * ringClearance
    },
    midGapStart: {
      x: midpoint.x - ux * midGap,
      y: midpoint.y - uy * midGap,
      z: midpoint.z - uz * midGap
    },
    midGapEnd: {
      x: midpoint.x + ux * midGap,
      y: midpoint.y + uy * midGap,
      z: midpoint.z + uz * midGap
    },
    midpoint,
    length,
    angleRad
  };
}

/**
 * Exponential opacity fade helper for clean hand appearance and dropout/takeover dissolve.
 */
export function stepFadeOpacity(
  current: number,
  targetVisible: boolean,
  dtSec: number
): number {
  const safeCur = Number.isFinite(current) ? clamp(current, 0, 1) : 0;
  const safeDt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / 60, 0.001, 0.05);
  const target = targetVisible ? 1 : 0;
  const tau = targetVisible ? HAND_RIG_CONSTANTS.fadeInTauSec : HAND_RIG_CONSTANTS.fadeOutTauSec;
  const alpha = 1 - Math.exp(-safeDt / tau);
  const next = safeCur + (target - safeCur) * alpha;
  if (!targetVisible && next <= FADE_ZERO_EPS) return 0;
  if (targetVisible && next >= FADE_ONE_EPS) return 1;
  return clamp(next, 0, 1);
}

interface HandRingAssembly {
  root: THREE.Group;
  orientGroup: THREE.Group;
  underlayMesh: THREE.Mesh;
  underlayMat: THREE.MeshBasicMaterial;
  outerRing: THREE.LineLoop;
  outerMat: THREE.LineBasicMaterial;
  cardinalTicks: THREE.LineSegments;
  ticksMat: THREE.LineBasicMaterial;
  innerRing: THREE.LineLoop;
  innerMat: THREE.LineBasicMaterial;
  lockPip: THREE.LineLoop;
  lockPipMat: THREE.LineBasicMaterial;
  brakeCross: THREE.LineSegments;
  brakeCrossMat: THREE.LineBasicMaterial;
  dwellArc: THREE.Line;
  dwellGeom: THREE.BufferGeometry;
  dwellMat: THREE.LineBasicMaterial;
  edgeArc: THREE.Line;
  edgeMat: THREE.LineBasicMaterial;
  fadeAlpha: number;
  lastStyle: HandRingVisualStyle;
  lastLocalPos: THREE.Vector3;
  lastQuat: THREE.Quaternion;
  hasPose: boolean;
}

function buildUnitCircleGeometry(segments: number): THREE.BufferGeometry {
  const positions = new Float32Array(segments * 3);
  for (let i = 0; i < segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    positions[i * 3] = Math.cos(theta);
    positions[i * 3 + 1] = Math.sin(theta);
    positions[i * 3 + 2] = 0;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geom;
}

function buildCardinalTicksGeometry(): THREE.BufferGeometry {
  const r = HAND_RIG_CONSTANTS.outerRadius;
  const verts: number[] = [];
  // 4 cardinal machined hairlines (E, S, W, N)
  const tickIn = r - 0.011;
  const tickOut = r + 0.008;
  for (let k = 0; k < 4; k++) {
    const a = k * Math.PI * 0.5;
    const c = Math.cos(a);
    const s = Math.sin(a);
    verts.push(c * tickIn, s * tickIn, 0, c * tickOut, s * tickOut, 0);
  }
  // Subtle +Y orientation chevron (wrist -> middle knuckle axis) so 3D palm roll/tilt reads clearly
  const chevY = r + 0.013;
  verts.push(-0.011, chevY - 0.008, 0, 0, chevY + 0.004, 0);
  verts.push(0, chevY + 0.004, 0, 0.011, chevY - 0.008, 0);

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geom;
}

function buildDiamondGeometry(radius: number): THREE.BufferGeometry {
  const positions = new Float32Array([
    0, radius, 0,
    radius, 0, 0,
    0, -radius, 0,
    -radius, 0, 0
  ]);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geom;
}

function buildBrakeCrossGeometry(radius: number): THREE.BufferGeometry {
  const inner = radius * 0.34;
  const positions = new Float32Array([
    -radius, -radius, 0, -inner, -inner, 0,
    inner, inner, 0, radius, radius, 0,
    -radius, radius, 0, -inner, inner, 0,
    inner, -inner, 0, radius, -radius, 0
  ]);
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geom;
}

function buildDwellArcGeometry(radius: number, segments: number): THREE.BufferGeometry {
  const positions = new Float32Array((segments + 1) * 3);
  for (let i = 0; i <= segments; i++) {
    // Starts at 12 o'clock (+Y) and sweeps clockwise
    const theta = Math.PI * 0.5 - (i / segments) * Math.PI * 2;
    positions[i * 3] = Math.cos(theta) * radius;
    positions[i * 3 + 1] = Math.sin(theta) * radius;
    positions[i * 3 + 2] = 0;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setDrawRange(0, 0);
  return geom;
}

function buildEdgeArcGeometry(radius: number, segments: number, spanRad: number): THREE.BufferGeometry {
  const positions = new Float32Array((segments + 1) * 3);
  const half = spanRad * 0.5;
  for (let i = 0; i <= segments; i++) {
    const theta = -half + (i / segments) * spanRad;
    positions[i * 3] = Math.cos(theta) * radius;
    positions[i * 3 + 1] = Math.sin(theta) * radius;
    positions[i * 3 + 2] = 0;
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  return geom;
}

function makeHairlineMat(renderOrder: number): THREE.LineBasicMaterial {
  const mat = new THREE.LineBasicMaterial({
    color: COLOR_TITANIUM.clone(),
    transparent: true,
    opacity: 0,
    blending: THREE.NormalBlending,
    depthTest: false,
    depthWrite: false
  });
  // renderOrder is applied on the Object3D; keep helper focused on uniform material flags
  void renderOrder;
  return mat;
}

function makeDefaultStyle(): HandRingVisualStyle {
  return {
    mode: 'OPEN',
    tension: 0,
    outerScale: 1,
    outerOpacity: HAND_RIG_CONSTANTS.openOuterOpacity,
    innerRadius: HAND_RIG_CONSTANTS.innerRadiusOpen,
    innerOpacity: 0.16,
    showLockPip: false,
    showBrakeCross: false,
    showDwellArc: false,
    dwellProgress: 0,
    edgeCueOpacity: 0,
    edgeCueAngleRad: 0
  };
}

/**
 * Standalone, zero-allocation diegetic 3D dual palm ring & 2-hand spatial tether rig.
 * Mounts in camera-relative interaction space with `depthTest: false` and subtle obsidian
 * micro-underlays so rings stay legible even when flying deep inside bright holograms or the Core.
 */
export class SpatialHandRig {
  public readonly group: THREE.Group;

  private readonly unitCircleGeom: THREE.BufferGeometry;
  private readonly cardinalTicksGeom: THREE.BufferGeometry;
  private readonly lockPipGeom: THREE.BufferGeometry;
  private readonly brakeCrossGeom: THREE.BufferGeometry;
  private readonly edgeArcGeom: THREE.BufferGeometry;
  private readonly underlayRingGeom: THREE.RingGeometry;
  private readonly midDiamondGeom: THREE.BufferGeometry;

  private readonly leftRig: HandRingAssembly;
  private readonly rightRig: HandRingAssembly;

  private readonly tetherGroup: THREE.Group;
  private readonly tetherLinePositions: Float32Array;
  private readonly tetherLineGeom: THREE.BufferGeometry;
  private readonly tetherLineAttr: THREE.BufferAttribute;
  private readonly tetherLineMat: THREE.LineBasicMaterial;
  private readonly tetherLine: THREE.LineSegments;

  private readonly tetherUnderlayPositions: Float32Array;
  private readonly tetherUnderlayGeom: THREE.BufferGeometry;
  private readonly tetherUnderlayAttr: THREE.BufferAttribute;
  private readonly tetherUnderlayMat: THREE.LineBasicMaterial;
  private readonly tetherUnderlay: THREE.Line;

  private readonly midpointGroup: THREE.Group;
  private readonly midDiamondMat: THREE.LineBasicMaterial;
  private readonly vernierPositions: Float32Array;
  private readonly vernierGeom: THREE.BufferGeometry;
  private readonly vernierAttr: THREE.BufferAttribute;
  private readonly vernierMat: THREE.LineBasicMaterial;

  private visualState: SpatialFlightVisualState | null = null;
  private tetherFadeAlpha = 0;
  private lastTetherSpanRatio = 0;

  private readonly tempBaseColor = new THREE.Color();
  private readonly tempAmberColor = new THREE.Color();
  private readonly tempLockColor = new THREE.Color();
  private readonly tempColorScratch = new THREE.Color();

  constructor() {
    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.frustumCulled = false;

    this.unitCircleGeom = buildUnitCircleGeometry(RING_SEGMENTS);
    this.cardinalTicksGeom = buildCardinalTicksGeometry();
    this.lockPipGeom = buildDiamondGeometry(0.011);
    this.brakeCrossGeom = buildBrakeCrossGeometry(0.022);
    this.edgeArcGeom = buildEdgeArcGeometry(
      HAND_RIG_CONSTANTS.edgeArcRadius,
      EDGE_ARC_SEGMENTS,
      THREE.MathUtils.degToRad(72)
    );
    this.underlayRingGeom = new THREE.RingGeometry(
      HAND_RIG_CONSTANTS.outerRadius - 0.0055,
      HAND_RIG_CONSTANTS.outerRadius + 0.0055,
      48
    );
    this.midDiamondGeom = buildDiamondGeometry(0.018);

    this.leftRig = this.createHandAssembly();
    this.rightRig = this.createHandAssembly();
    this.group.add(this.leftRig.root, this.rightRig.root);

    // 2-hand hairline spatial tether + midpoint anchor + scale vernier ticks
    this.tetherGroup = new THREE.Group();
    this.tetherGroup.visible = false;
    this.tetherGroup.frustumCulled = false;

    this.tetherUnderlayPositions = new Float32Array(2 * 3);
    this.tetherUnderlayGeom = new THREE.BufferGeometry();
    this.tetherUnderlayAttr = new THREE.BufferAttribute(this.tetherUnderlayPositions, 3);
    this.tetherUnderlayGeom.setAttribute('position', this.tetherUnderlayAttr);
    this.tetherUnderlayMat = new THREE.LineBasicMaterial({
      color: COLOR_OBSIDIAN_UNDERLAY.clone(),
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthTest: false,
      depthWrite: false
    });
    this.tetherUnderlay = new THREE.Line(this.tetherUnderlayGeom, this.tetherUnderlayMat);
    this.tetherUnderlay.renderOrder = 948;
    this.tetherUnderlay.frustumCulled = false;

    this.tetherLinePositions = new Float32Array(4 * 3);
    this.tetherLineGeom = new THREE.BufferGeometry();
    this.tetherLineAttr = new THREE.BufferAttribute(this.tetherLinePositions, 3);
    this.tetherLineGeom.setAttribute('position', this.tetherLineAttr);
    this.tetherLineMat = makeHairlineMat(950);
    this.tetherLine = new THREE.LineSegments(this.tetherLineGeom, this.tetherLineMat);
    this.tetherLine.renderOrder = 950;
    this.tetherLine.frustumCulled = false;

    this.midpointGroup = new THREE.Group();
    this.midpointGroup.frustumCulled = false;

    this.midDiamondMat = makeHairlineMat(951);
    const midDiamond = new THREE.LineLoop(this.midDiamondGeom, this.midDiamondMat);
    midDiamond.renderOrder = 951;
    midDiamond.frustumCulled = false;

    this.vernierPositions = new Float32Array(4 * 3);
    this.vernierGeom = new THREE.BufferGeometry();
    this.vernierAttr = new THREE.BufferAttribute(this.vernierPositions, 3);
    this.vernierGeom.setAttribute('position', this.vernierAttr);
    this.vernierMat = makeHairlineMat(951);
    const vernierLines = new THREE.LineSegments(this.vernierGeom, this.vernierMat);
    vernierLines.renderOrder = 951;
    vernierLines.frustumCulled = false;

    this.midpointGroup.add(midDiamond, vernierLines);
    this.tetherGroup.add(this.tetherUnderlay, this.tetherLine, this.midpointGroup);
    this.group.add(this.tetherGroup);
  }

  public setVisualState(state: SpatialFlightVisualState | null): void {
    this.visualState = state;
  }

  public clear(): void {
    this.visualState = null;
  }

  public update(params: SpatialHandRigUpdateParams): void {
    const { dt, camera, primaryColor, theme, camCoreDist, hologramActive, elapsedTime } = params;
    const clampedDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0.001, 0.05);

    const state = this.visualState;
    const leftVisible = Boolean(state && state.active && state.left.visible);
    const rightVisible = Boolean(state && state.active && state.right.visible);
    const tetherTargetVisible = Boolean(
      state && state.active && state.tether.active && leftVisible && rightVisible
    );

    this.leftRig.fadeAlpha = stepFadeOpacity(this.leftRig.fadeAlpha, leftVisible, clampedDt);
    this.rightRig.fadeAlpha = stepFadeOpacity(this.rightRig.fadeAlpha, rightVisible, clampedDt);
    this.tetherFadeAlpha = stepFadeOpacity(this.tetherFadeAlpha, tetherTargetVisible, clampedDt);

    if (
      this.leftRig.fadeAlpha <= 0 &&
      this.rightRig.fadeAlpha <= 0 &&
      this.tetherFadeAlpha <= 0
    ) {
      this.group.visible = false;
      this.leftRig.root.visible = false;
      this.rightRig.root.visible = false;
      this.tetherGroup.visible = false;
      return;
    }

    this.group.visible = true;
    this.group.position.copy(camera.position);
    this.group.quaternion.copy(camera.quaternion);

    // Harmonize AEGIS brushed titanium / Stark amber with active theme without losing contrast
    const themeBlend = theme === 'STARK_TITANIUM' ? 0.35 : theme === 'DOOMSDAY' ? 0.28 : 0.18;
    this.tempBaseColor.copy(COLOR_TITANIUM).lerp(primaryColor, themeBlend);
    this.tempAmberColor.copy(COLOR_AMBER_WARM).lerp(primaryColor, theme === 'STARK_TITANIUM' ? 0.25 : 0.12);
    this.tempLockColor.copy(COLOR_AMBER_LOCK).lerp(primaryColor, 0.08);

    const interiorProximity = 1 - smoothstep(1.1, 2.7, Number.isFinite(camCoreDist) ? camCoreDist : 5.0);
    const interiorBoost = clamp(Math.max(interiorProximity, hologramActive ? 0.55 : 0), 0, 1);
    const viewLocked = Boolean(state?.viewLocked);

    const fovScaleL = this.updateHandAssembly(
      this.leftRig,
      leftVisible && state ? state.left : null,
      viewLocked,
      camera.fov,
      camera.aspect,
      interiorBoost,
      elapsedTime
    );
    const fovScaleR = this.updateHandAssembly(
      this.rightRig,
      rightVisible && state ? state.right : null,
      viewLocked,
      camera.fov,
      camera.aspect,
      interiorBoost,
      elapsedTime
    );

    if (tetherTargetVisible && state) {
      this.lastTetherSpanRatio = state.tether.spanRatio;
    }
    this.updateTetherAssembly(
      (fovScaleL + fovScaleR) * 0.5,
      interiorBoost
    );
  }

  public dispose(): void {
    this.unitCircleGeom.dispose();
    this.cardinalTicksGeom.dispose();
    this.lockPipGeom.dispose();
    this.brakeCrossGeom.dispose();
    this.edgeArcGeom.dispose();
    this.underlayRingGeom.dispose();
    this.midDiamondGeom.dispose();

    for (const rig of [this.leftRig, this.rightRig]) {
      rig.underlayMat.dispose();
      rig.outerMat.dispose();
      rig.ticksMat.dispose();
      rig.innerMat.dispose();
      rig.lockPipMat.dispose();
      rig.brakeCrossMat.dispose();
      rig.dwellGeom.dispose();
      rig.dwellMat.dispose();
      rig.edgeMat.dispose();
    }

    this.tetherLineGeom.dispose();
    this.tetherLineMat.dispose();
    this.tetherUnderlayGeom.dispose();
    this.tetherUnderlayMat.dispose();
    this.midDiamondMat.dispose();
    this.vernierGeom.dispose();
    this.vernierMat.dispose();
  }

  private createHandAssembly(): HandRingAssembly {
    const root = new THREE.Group();
    root.visible = false;
    root.frustumCulled = false;

    const orientGroup = new THREE.Group();
    orientGroup.frustumCulled = false;

    const underlayMat = new THREE.MeshBasicMaterial({
      color: COLOR_OBSIDIAN_UNDERLAY.clone(),
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide
    });
    const underlayMesh = new THREE.Mesh(this.underlayRingGeom, underlayMat);
    underlayMesh.renderOrder = 948;
    underlayMesh.frustumCulled = false;

    const outerMat = makeHairlineMat(950);
    const outerRing = new THREE.LineLoop(this.unitCircleGeom, outerMat);
    outerRing.scale.setScalar(HAND_RIG_CONSTANTS.outerRadius);
    outerRing.renderOrder = 950;
    outerRing.frustumCulled = false;

    const ticksMat = makeHairlineMat(950);
    const cardinalTicks = new THREE.LineSegments(this.cardinalTicksGeom, ticksMat);
    cardinalTicks.renderOrder = 950;
    cardinalTicks.frustumCulled = false;

    const innerMat = makeHairlineMat(951);
    const innerRing = new THREE.LineLoop(this.unitCircleGeom, innerMat);
    innerRing.scale.setScalar(HAND_RIG_CONSTANTS.innerRadiusOpen);
    innerRing.renderOrder = 951;
    innerRing.frustumCulled = false;

    const lockPipMat = makeHairlineMat(952);
    const lockPip = new THREE.LineLoop(this.lockPipGeom, lockPipMat);
    lockPip.visible = false;
    lockPip.renderOrder = 952;
    lockPip.frustumCulled = false;

    const brakeCrossMat = makeHairlineMat(952);
    const brakeCross = new THREE.LineSegments(this.brakeCrossGeom, brakeCrossMat);
    brakeCross.visible = false;
    brakeCross.renderOrder = 952;
    brakeCross.frustumCulled = false;

    const dwellGeom = buildDwellArcGeometry(HAND_RIG_CONSTANTS.dwellRadius, RING_SEGMENTS);
    const dwellMat = makeHairlineMat(952);
    dwellMat.color.copy(COLOR_DWELL_ARC);
    const dwellArc = new THREE.Line(dwellGeom, dwellMat);
    dwellArc.visible = false;
    dwellArc.renderOrder = 952;
    dwellArc.frustumCulled = false;

    orientGroup.add(
      underlayMesh,
      outerRing,
      cardinalTicks,
      innerRing,
      lockPip,
      brakeCross,
      dwellArc
    );

    const edgeMat = makeHairlineMat(951);
    edgeMat.color.copy(COLOR_EDGE_WARN);
    const edgeArc = new THREE.Line(this.edgeArcGeom, edgeMat);
    edgeArc.visible = false;
    edgeArc.renderOrder = 951;
    edgeArc.frustumCulled = false;

    root.add(orientGroup, edgeArc);

    return {
      root,
      orientGroup,
      underlayMesh,
      underlayMat,
      outerRing,
      outerMat,
      cardinalTicks,
      ticksMat,
      innerRing,
      innerMat,
      lockPip,
      lockPipMat,
      brakeCross,
      brakeCrossMat,
      dwellArc,
      dwellGeom,
      dwellMat,
      edgeArc,
      edgeMat,
      fadeAlpha: 0,
      lastStyle: makeDefaultStyle(),
      lastLocalPos: new THREE.Vector3(0, 0, -HAND_RIG_CONSTANTS.baseDepth),
      lastQuat: new THREE.Quaternion(),
      hasPose: false
    };
  }

  private updateHandAssembly(
    rig: HandRingAssembly,
    slot: SpatialHandVisualSlotState | null,
    viewLocked: boolean,
    fovDeg: number,
    aspect: number,
    interiorBoost: number,
    elapsedTime: number
  ): number {
    if (rig.fadeAlpha <= 0) {
      rig.root.visible = false;
      return 1;
    }

    let fovScale = 1;
    if (slot) {
      const proj = projectPalmToCameraLocal(slot.palm, fovDeg, aspect);
      fovScale = proj.fovScale;
      rig.lastLocalPos.set(proj.x, proj.y, proj.z);
      rig.lastQuat.set(slot.quat[0], slot.quat[1], slot.quat[2], slot.quat[3]).normalize();
      rig.lastStyle = computeHandVisualStyle(slot, viewLocked);
      rig.hasPose = true;
    } else if (!rig.hasPose) {
      rig.root.visible = false;
      return 1;
    }

    const style = rig.lastStyle;
    const alpha = rig.fadeAlpha;
    rig.root.visible = true;
    rig.root.position.copy(rig.lastLocalPos);
    rig.root.scale.setScalar(fovScale);
    rig.orientGroup.quaternion.copy(rig.lastQuat);

    // Select crisp amber / titanium accent based on pose & analog pre-clutch tension
    if (style.mode === 'FIST') {
      this.tempColorScratch.copy(COLOR_FIST_BRAKE);
    } else if (style.mode === 'PINCH') {
      this.tempColorScratch.copy(this.tempAmberColor).lerp(this.tempLockColor, 0.45);
    } else if (style.mode === 'PRE_CLUTCH') {
      this.tempColorScratch.copy(this.tempBaseColor).lerp(this.tempAmberColor, style.tension);
    } else {
      this.tempColorScratch.copy(this.tempBaseColor);
    }

    const outerRadiusScaled = HAND_RIG_CONSTANTS.outerRadius * style.outerScale;
    rig.outerRing.scale.setScalar(outerRadiusScaled);
    rig.cardinalTicks.scale.setScalar(style.outerScale);
    rig.underlayMesh.scale.setScalar(style.outerScale);

    const interiorReadabilityLift = 1 + interiorBoost * 0.18;
    rig.outerMat.color.copy(this.tempColorScratch);
    rig.outerMat.opacity = clamp(style.outerOpacity * alpha * interiorReadabilityLift, 0, 0.96);

    rig.ticksMat.color.copy(this.tempColorScratch);
    rig.ticksMat.opacity = clamp(
      style.outerOpacity * (style.mode === 'PINCH' ? 0.95 : 0.78) * alpha * interiorReadabilityLift,
      0,
      0.92
    );

    // Subtle obsidian micro-underlay keeps hairlines crisp across bright Core / 26k hologram plasma
    rig.underlayMat.opacity = clamp(
      (0.14 + interiorBoost * 0.24) * Math.max(style.outerOpacity, 0.35) * alpha,
      0,
      0.38
    );

    // Analog pre-clutch inner indicator ring
    rig.innerRing.scale.setScalar(style.innerRadius);
    if (style.mode === 'FIST') {
      rig.innerMat.color.copy(COLOR_FIST_BRAKE);
    } else if (style.mode === 'PINCH') {
      rig.innerMat.color.copy(this.tempLockColor);
    } else {
      rig.innerMat.color.copy(this.tempBaseColor).lerp(this.tempLockColor, style.tension);
    }
    rig.innerMat.opacity = clamp(style.innerOpacity * alpha * interiorReadabilityLift, 0, 0.98);

    // Clutch-lock diamond pip
    rig.lockPip.visible = style.showLockPip && alpha > 0.02;
    if (rig.lockPip.visible) {
      rig.lockPipMat.color.copy(this.tempLockColor);
      rig.lockPipMat.opacity = clamp(0.92 * alpha, 0, 0.96);
    }

    // Fist brake crosshair
    rig.brakeCross.visible = style.showBrakeCross && alpha > 0.02;
    if (rig.brakeCross.visible) {
      rig.brakeCrossMat.color.copy(COLOR_FIST_BRAKE);
      rig.brakeCrossMat.opacity = clamp(0.88 * alpha, 0, 0.95);
    }

    // Fist lock-dwell radial progress arc
    rig.dwellArc.visible = style.showDwellArc && alpha > 0.02;
    if (rig.dwellArc.visible) {
      const drawCount = Math.max(2, Math.min(RING_SEGMENTS + 1, Math.round(style.dwellProgress * RING_SEGMENTS) + 1));
      rig.dwellGeom.setDrawRange(0, drawCount);
      rig.dwellMat.color.copy(COLOR_DWELL_ARC);
      rig.dwellMat.opacity = clamp((0.55 + 0.42 * style.dwellProgress) * alpha, 0, 0.98);
    }

    // Camera-aligned FOV edge warning arc (always points toward the real webcam FOV boundary)
    rig.edgeArc.visible = style.edgeCueOpacity > 0.01 && alpha > 0.02;
    if (rig.edgeArc.visible) {
      rig.edgeArc.rotation.set(0, 0, style.edgeCueAngleRad);
      const pulse = 0.86 + 0.14 * Math.sin(elapsedTime * 9.0);
      rig.edgeMat.color.copy(COLOR_EDGE_WARN);
      rig.edgeMat.opacity = clamp(style.edgeCueOpacity * pulse * alpha, 0, 0.88);
    }

    return fovScale;
  }

  private updateTetherAssembly(fovScale: number, interiorBoost: number): void {
    const alpha = this.tetherFadeAlpha;
    if (alpha <= 0 || !this.leftRig.hasPose || !this.rightRig.hasPose) {
      this.tetherGroup.visible = false;
      return;
    }

    const layout = computeTetherEndpoints(
      this.leftRig.lastLocalPos,
      this.rightRig.lastLocalPos,
      HAND_RIG_CONSTANTS.tetherClearance * fovScale,
      HAND_RIG_CONSTANTS.tetherMidGap * fovScale
    );
    if (!layout.visible) {
      this.tetherGroup.visible = false;
      return;
    }

    this.tetherGroup.visible = true;

    this.tetherLine.visible = layout.lineVisible;
    this.tetherUnderlay.visible = layout.lineVisible;
    if (layout.lineVisible) {
      const p = this.tetherLinePositions;
      // Segment 1: left ring edge -> midpoint gap left
      p[0] = layout.start.x;
      p[1] = layout.start.y;
      p[2] = layout.start.z;
      p[3] = layout.midGapStart.x;
      p[4] = layout.midGapStart.y;
      p[5] = layout.midGapStart.z;
      // Segment 2: midpoint gap right -> right ring edge
      p[6] = layout.midGapEnd.x;
      p[7] = layout.midGapEnd.y;
      p[8] = layout.midGapEnd.z;
      p[9] = layout.end.x;
      p[10] = layout.end.y;
      p[11] = layout.end.z;
      this.tetherLineAttr.needsUpdate = true;

      const u = this.tetherUnderlayPositions;
      u[0] = layout.start.x;
      u[1] = layout.start.y;
      u[2] = layout.start.z;
      u[3] = layout.end.x;
      u[4] = layout.end.y;
      u[5] = layout.end.z;
      this.tetherUnderlayAttr.needsUpdate = true;

      this.tetherLineMat.color.copy(this.tempAmberColor).lerp(this.tempBaseColor, 0.32);
      this.tetherLineMat.opacity = clamp((0.58 + interiorBoost * 0.14) * alpha, 0, 0.78);
      this.tetherUnderlayMat.opacity = clamp((0.12 + interiorBoost * 0.22) * alpha, 0, 0.34);
    }

    // Midpoint anchor diamond + symmetric depth/scale vernier ticks
    this.midpointGroup.position.set(layout.midpoint.x, layout.midpoint.y, layout.midpoint.z);
    this.midpointGroup.rotation.set(0, 0, layout.angleRad);
    this.midpointGroup.scale.setScalar(fovScale);

    this.midDiamondMat.color.copy(this.tempLockColor);
    this.midDiamondMat.opacity = clamp((0.76 + interiorBoost * 0.14) * alpha, 0, 0.92);

    const tickOffset = clamp(0.032 + clamp(this.lastTetherSpanRatio, -0.5, 0.6) * 0.034, 0.022, 0.058);
    const tickHalfH = 0.0085;
    const v = this.vernierPositions;
    v[0] = -tickOffset;
    v[1] = -tickHalfH;
    v[2] = 0;
    v[3] = -tickOffset;
    v[4] = tickHalfH;
    v[5] = 0;
    v[6] = tickOffset;
    v[7] = -tickHalfH;
    v[8] = 0;
    v[9] = tickOffset;
    v[10] = tickHalfH;
    v[11] = 0;
    this.vernierAttr.needsUpdate = true;

    this.vernierMat.color.copy(this.tempAmberColor);
    this.vernierMat.opacity = clamp(0.68 * alpha, 0, 0.84);
  }
}
