export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface FreeFlyBasis {
  /** Unit vector pointing from pivot toward camera (spherical offset direction). */
  backOffset: Vec3Tuple;
  /** Unit vector pointing from camera toward pivot (view direction). */
  forward: Vec3Tuple;
  /** Unit vector pointing camera-right on the horizontal XZ plane. */
  right: Vec3Tuple;
  /** Unit vector pointing camera-up orthogonal to forward and right. */
  up: Vec3Tuple;
}

export interface FreeFlyDollyState {
  pivot: Vec3Tuple;
  radius: number;
  azimuth: number;
  elevation: number;
}

export interface FreeFlyDollyResult {
  pivot: Vec3Tuple;
  radius: number;
  translatedForward: number;
}

export interface BehindCameraCoreGuardResult {
  coreBehind: boolean;
  coreX: number;
  coreY: number;
  coreViewZSafe: number;
}

export const FREE_FLY_BOUNDS = {
  cameraNear: 0.035,
  defaultRadius: 5.15,
  defaultElevation: 0.09,
  defaultOriginY: 0.12,
  dollyPivotThreshold: 0.55,
  minOrbitRadius: 0.55,
  maxOrbitRadius: 11.5,
  maxPitchRad: 1.42,
  maxPivotWorldRadius: 6.5,
  maxCamWorldRadius: 13.5,
  interiorSpinHaltRadius: 1.85,
  exteriorSpinFullRadius: 2.85
} as const;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Clamps free-fly camera pitch strictly inside ±81.3° to prevent gimbal flip while allowing vertical interior looks. */
export function clampFreeFlyPitch(
  pitchRad: number,
  maxPitchRad = FREE_FLY_BOUNDS.maxPitchRad
): number {
  const safeMax = clamp(
    Number.isFinite(maxPitchRad) ? Math.abs(maxPitchRad) : FREE_FLY_BOUNDS.maxPitchRad,
    0.2,
    Math.PI * 0.48
  );
  if (!Number.isFinite(pitchRad)) return 0;
  return clamp(pitchRad, -safeMax, safeMax);
}

/**
 * Computes the right-handed orthonormal camera basis matching NeuralCoreScene's spherical convention:
 * `camPos = pivot + radius * backOffset`, looking along `forward = -backOffset`.
 */
export function computeFreeFlyBasis(azimuth: number, elevation: number): FreeFlyBasis {
  const safeAz = Number.isFinite(azimuth) ? azimuth : 0;
  const safeEl = clampFreeFlyPitch(elevation);
  const sinAz = Math.sin(safeAz);
  const cosAz = Math.cos(safeAz);
  const sinEl = Math.sin(safeEl);
  const cosEl = Math.cos(safeEl);

  const backOffset: Vec3Tuple = {
    x: cosEl * sinAz,
    y: sinEl,
    z: cosEl * cosAz
  };
  const forward: Vec3Tuple = {
    x: -backOffset.x,
    y: -backOffset.y,
    z: -backOffset.z
  };
  // right = normalize(cross(forward, (0, 1, 0))) = (cosAz, 0, -sinAz)
  const right: Vec3Tuple = {
    x: cosAz,
    y: 0,
    z: -sinAz
  };
  // up = cross(right, forward) = (-sinEl * sinAz, cosEl, -sinEl * cosAz)
  const up: Vec3Tuple = {
    x: -sinEl * sinAz,
    y: cosEl,
    z: -sinEl * cosAz
  };

  return { backOffset, forward, right, up };
}

/** Softly bounds the movable free-fly pivot within a generous sphere around `coreOrigin`. */
export function clampPivotToWorldBounds(
  pivot: Vec3Tuple,
  coreOrigin: Vec3Tuple,
  maxRadius = FREE_FLY_BOUNDS.maxPivotWorldRadius
): Vec3Tuple {
  const px = Number.isFinite(pivot.x) ? pivot.x : coreOrigin.x;
  const py = Number.isFinite(pivot.y) ? pivot.y : coreOrigin.y;
  const pz = Number.isFinite(pivot.z) ? pivot.z : coreOrigin.z;
  const dx = px - coreOrigin.x;
  const dy = py - coreOrigin.y;
  const dz = pz - coreOrigin.z;
  const dist = Math.hypot(dx, dy, dz);
  const safeMax = Math.max(0.5, Number.isFinite(maxRadius) ? maxRadius : FREE_FLY_BOUNDS.maxPivotWorldRadius);
  if (dist <= safeMax || dist < 1e-6) {
    return { x: px, y: py, z: pz };
  }
  const scale = safeMax / dist;
  return {
    x: coreOrigin.x + dx * scale,
    y: coreOrigin.y + dy * scale,
    z: coreOrigin.z + dz * scale
  };
}

/**
 * Converts a multiplicative log-zoom delta into a linear dolly distance step that stays responsive
 * even at `radius === dollyPivotThreshold` so spreading hands glides smoothly through the center.
 */
export function computeLogDollyDistanceDelta(currentRadius: number, logZoomStep: number): number {
  if (!Number.isFinite(logZoomStep) || Math.abs(logZoomStep) < 1e-7) return 0;
  const safeRadius = Number.isFinite(currentRadius)
    ? Math.max(FREE_FLY_BOUNDS.dollyPivotThreshold, currentRadius)
    : FREE_FLY_BOUNDS.defaultRadius;
  const safeStep = clamp(logZoomStep, -1.25, 1.25);
  return safeRadius * (Math.exp(safeStep) - 1);
}

/**
 * Movable-pivot dolly-through step:
 * - Negative `dollyDistanceDelta` moves the camera forward (inward). Once `radius` reaches
 *   `dollyPivotThreshold` (0.55), excess forward travel translates `pivot` along `basis.forward`,
 *   allowing the camera to glide seamlessly through the Hologram / Sovereign Core and out the far side.
 * - Positive `dollyDistanceDelta` pulls the camera smoothly backward up to `maxOrbitRadius`.
 */
export function applyDollyThroughStep(
  state: FreeFlyDollyState,
  dollyDistanceDelta: number,
  coreOrigin: Vec3Tuple
): FreeFlyDollyResult {
  const safeDelta = Number.isFinite(dollyDistanceDelta) ? clamp(dollyDistanceDelta, -4.0, 4.0) : 0;
  const safeRadius = Number.isFinite(state.radius)
    ? clamp(state.radius, FREE_FLY_BOUNDS.minOrbitRadius, FREE_FLY_BOUNDS.maxOrbitRadius)
    : FREE_FLY_BOUNDS.defaultRadius;

  const candidateRadius = safeRadius + safeDelta;
  if (candidateRadius < FREE_FLY_BOUNDS.dollyPivotThreshold) {
    const forwardAdvance = FREE_FLY_BOUNDS.dollyPivotThreshold - candidateRadius;
    const basis = computeFreeFlyBasis(state.azimuth, state.elevation);
    const rawPivot: Vec3Tuple = {
      x: state.pivot.x + basis.forward.x * forwardAdvance,
      y: state.pivot.y + basis.forward.y * forwardAdvance,
      z: state.pivot.z + basis.forward.z * forwardAdvance
    };
    const clampedPivot = clampPivotToWorldBounds(rawPivot, coreOrigin);
    return {
      pivot: clampedPivot,
      radius: FREE_FLY_BOUNDS.dollyPivotThreshold,
      translatedForward: forwardAdvance
    };
  }

  return {
    pivot: clampPivotToWorldBounds(state.pivot, coreOrigin),
    radius: clamp(candidateRadius, FREE_FLY_BOUNDS.minOrbitRadius, FREE_FLY_BOUNDS.maxOrbitRadius),
    translatedForward: 0
  };
}

/** Translates the free-fly pivot in camera-relative 3D space (right / up) without frustum choking. */
export function applyFreeFlyPan(
  pivot: Vec3Tuple,
  azimuth: number,
  elevation: number,
  panRightDelta: number,
  panUpDelta: number,
  coreOrigin: Vec3Tuple
): Vec3Tuple {
  const dxRight = Number.isFinite(panRightDelta) ? clamp(panRightDelta, -3.0, 3.0) : 0;
  const dyUp = Number.isFinite(panUpDelta) ? clamp(panUpDelta, -3.0, 3.0) : 0;
  const basis = computeFreeFlyBasis(azimuth, elevation);
  const nextPivot: Vec3Tuple = {
    x: pivot.x + basis.right.x * dxRight + basis.up.x * dyUp,
    y: pivot.y + basis.right.y * dxRight + basis.up.y * dyUp,
    z: pivot.z + basis.right.z * dxRight + basis.up.z * dyUp
  };
  return clampPivotToWorldBounds(nextPivot, coreOrigin);
}

/**
 * Guards HUD/callout projection of the Core origin when the camera flies at or past `(0, 0.12, 0)`
 * so negative/near-zero view depth never flips screen coordinates or audio panning.
 */
export function computeBehindCameraCoreGuard(
  rawCoreViewZ: number,
  ndcX: number,
  ndcY: number,
  width: number,
  height: number
): BehindCameraCoreGuardResult {
  const safeW = Math.max(1, Number.isFinite(width) ? width : 1280);
  const safeH = Math.max(1, Number.isFinite(height) ? height : 720);
  if (!Number.isFinite(rawCoreViewZ) || rawCoreViewZ <= 0.05) {
    return {
      coreBehind: true,
      coreX: safeW * 0.5,
      coreY: safeH * 0.5,
      coreViewZSafe: 0.25
    };
  }
  const safeNdcX = Number.isFinite(ndcX) ? clamp(ndcX, -2.5, 2.5) : 0;
  const safeNdcY = Number.isFinite(ndcY) ? clamp(ndcY, -2.5, 2.5) : 0;
  return {
    coreBehind: false,
    coreX: (safeNdcX * 0.5 + 0.5) * safeW,
    coreY: (-safeNdcY * 0.5 + 0.5) * safeH,
    coreViewZSafe: Math.max(0.25, rawCoreViewZ)
  };
}

/** Halts hologram ambient auto-spin smoothly when exploring actively or flying inside the structure. */
export function computeInteriorAutoSpinScale(camCoreDist: number, isExploring: boolean): number {
  if (isExploring) return 0;
  if (!Number.isFinite(camCoreDist)) return 1;
  return smoothstep(
    FREE_FLY_BOUNDS.interiorSpinHaltRadius,
    FREE_FLY_BOUNDS.exteriorSpinFullRadius,
    camCoreDist
  );
}
