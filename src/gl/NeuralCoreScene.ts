import * as THREE from 'three';
import particleVert from './shaders/particle.vert.glsl?raw';
import particleFrag from './shaders/particle.frag.glsl?raw';
import { PostPipeline } from './PostPipeline';
import {
  CORE_ARCHITECTURE_SPECS,
  CORE_KINETIC_BOUNDS,
  SatelliteInstrumentSpec,
  buildAstrolabeArmillaryGeometries,
  buildAstrolabeRingGeometries,
  buildMachinedIrisRingGeometries,
  buildSatelliteInstrumentGeometries,
  buildSonarSweepShellGeometry
} from './sovereign-geometry';
import {
  IRIS_BLADE_LINE_FRAG,
  IRIS_BLADE_LINE_VERT,
  IRIS_BLADE_SOLID_VERT,
  MACHINED_CHASSIS_FRAG,
  MACHINED_CHASSIS_VERT,
  SONAR_SWEEP_FRAG,
  SONAR_SWEEP_VERT,
  SOVEREIGN_CORE_FRAG,
  SOVEREIGN_CORE_VERT
} from './sovereign-shaders';
import { CoreKineticFrame } from './core-kinetics';
import { HologramParticleSystem } from './HologramParticleSystem';
import { SpatialHandRig } from './SpatialHandRig';
import type { SpatialFlightVisualState } from '../utils/spatial-flight';
import {
  HAND_GLOBE_BOUNDS,
  type HandGestureFrame,
  HandMotionSmoother
} from '../utils/hand-gestures';
import {
  applyDollyThroughStep,
  applyFreeFlyPan,
  clampFreeFlyPitch,
  computeBehindCameraCoreGuard,
  computeInteriorAutoSpinScale,
  computeLogDollyDistanceDelta,
  FREE_FLY_BOUNDS
} from '../utils/free-fly-camera';
import {
  CoreMood,
  GfxMode,
  HologramDiagnosticsSnapshot,
  HologramMode,
  MOOD_PROFILES,
  OrbitalNodeId,
  PodZone,
  resolveUnifiedPalette,
  SystemState,
  ThemeId,
  UnifiedPalette
} from '../types/protocol';

const MAX_PARTICLES = 11500;
const ECO_PARTICLES = 3800;
const FFT_BINS = 64;
const HALO_SEGMENTS = 128;
const RAIL_SEGMENTS = 128;
const VOICE_RIBBON_SEGMENTS = 160;
const SIGNAL_POOL_SIZE = 6;
const SIGNAL_TRAIL_POINTS = 24;
const SHOCK_RING_POOL_SIZE = 4;
const WORLD_DUST_MAX = 1600;
const WORLD_DUST_ECO = 800;

function smoothDampVec3(
  current: THREE.Vector3,
  target: THREE.Vector3,
  velocity: THREE.Vector3,
  smoothTime: number,
  dt: number
): void {
  const safeTime = Math.max(0.001, smoothTime);
  const omega = 2 / safeTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

  const cx = current.x - target.x;
  const cy = current.y - target.y;
  const cz = current.z - target.z;

  const tx = (velocity.x + omega * cx) * dt;
  const ty = (velocity.y + omega * cy) * dt;
  const tz = (velocity.z + omega * cz) * dt;

  velocity.x = (velocity.x - omega * tx) * exp;
  velocity.y = (velocity.y - omega * ty) * exp;
  velocity.z = (velocity.z - omega * tz) * exp;

  current.x = target.x + (cx + tx) * exp;
  current.y = target.y + (cy + ty) * exp;
  current.z = target.z + (cz + tz) * exp;
}

function smoothDampScalar(
  current: number,
  target: number,
  velRef: { value: number },
  smoothTime: number,
  dt: number
): number {
  const safeTime = Math.max(0.001, smoothTime);
  const omega = 2 / safeTime;
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);

  const change = current - target;
  const temp = (velRef.value + omega * change) * dt;
  velRef.value = (velRef.value - omega * temp) * exp;
  return target + (change + temp) * exp;
}

export interface ProjectedCallout {
  id: OrbitalNodeId;
  label: string;
  x: number;
  y: number;
  ndcX: number;
  ndcY: number;
  worldX: number;
  worldY: number;
  worldZ: number;
  viewZ: number;
  depthNorm: number;
  frontHemisphere: boolean;
  frontBiasWeight: number;
  behind: boolean;
  behindCore: boolean;
  occlusion: number;
  camDist: number;
  depthScale: number;
}

export interface CoreProjectionSnapshot {
  coreX: number;
  coreY: number;
  coreRadiusPx: number;
  coreCamDist: number;
  coreViewZ: number;
  heartRadiusPx: number;
  coreDepthScale: number;
  coreRotX: number;
  coreRotY: number;
  camAzimuthRad: number;
  camElevRad: number;
  cameraFlightProgress: number;
  cameraSettled: boolean;
  focusedNodeId: OrbitalNodeId | null;
  callouts: ProjectedCallout[];
}

const ORBITAL_SLOT_STEP = (Math.PI * 2) / 5;

interface OrbitalDef {
  id: OrbitalNodeId;
  label: string;
  radius: number;
  tiltX: number;
  tiltZ: number;
  slotAngle: number;
  libFreq: number;
  libPhase: number;
}

const ORBITAL_DEFINITIONS: OrbitalDef[] = [
  {
    id: 'COGNITION',
    label: 'COGNITION',
    radius: 2.22,
    tiltX: 0.36,
    tiltZ: -0.22,
    slotAngle: 0.35 + ORBITAL_SLOT_STEP * 0,
    libFreq: 0.23,
    libPhase: 0.0
  },
  {
    id: 'AGENT_OPS',
    label: 'AGENT_OPS',
    radius: 2.34,
    tiltX: -0.28,
    tiltZ: 0.26,
    slotAngle: 0.35 + ORBITAL_SLOT_STEP * 1,
    libFreq: 0.27,
    libPhase: 1.4
  },
  {
    id: 'ARTIFACT_BAY',
    label: 'ARTIFACT_BAY',
    radius: 2.26,
    tiltX: 0.16,
    tiltZ: 0.38,
    slotAngle: 0.35 + ORBITAL_SLOT_STEP * 2,
    libFreq: 0.21,
    libPhase: 2.9
  },
  {
    id: 'MEMORY',
    label: 'MEMORY',
    radius: 2.40,
    tiltX: -0.34,
    tiltZ: -0.19,
    slotAngle: 0.35 + ORBITAL_SLOT_STEP * 3,
    libFreq: 0.25,
    libPhase: 4.3
  },
  {
    id: 'TELEMETRY',
    label: 'TELEMETRY',
    radius: 2.30,
    tiltX: 0.42,
    tiltZ: 0.07,
    slotAngle: 0.35 + ORBITAL_SLOT_STEP * 4,
    libFreq: 0.29,
    libPhase: 5.5
  }
];

interface OrbitalBeacon {
  def: OrbitalDef;
  instrumentSpec: SatelliteInstrumentSpec;
  phase: number;
  orbitQuat: THREE.Quaternion;
  group: THREE.Group;
  crystalGroup: THREE.Group;
  coreOccluder: THREE.Mesh;
  chassisMat: THREE.ShaderMaterial;
  edgeWire: THREE.LineSegments;
  edgeMat: THREE.LineBasicMaterial;
  innerPip: THREE.Mesh;
  innerPipMat: THREE.MeshBasicMaterial;
  gimbalInner: THREE.LineSegments;
  gimbalInnerMat: THREE.LineBasicMaterial;
  gimbalOuter: THREE.LineSegments;
  gimbalOuterMat: THREE.LineBasicMaterial;
  reticle: THREE.LineSegments;
  reticleMat: THREE.LineBasicMaterial;
  reticleSpinAngle: number;
  rail: THREE.LineLoop;
  railMat: THREE.ShaderMaterial;
  worldPos: THREE.Vector3;
  activeBoost: number;
  arrivalFlash: number;
  sonarEcho: number;
  currentRailBase: number;
  currentRailComet: number;
}

interface IrisAssembly {
  group: THREE.Group;
  solidMat: THREE.ShaderMaterial;
  lineMat: THREE.ShaderMaterial;
  baseLineOpacity: number;
  spinMult: number;
  polarity: number;
  apertureBias: number;
}

interface AstrolabeRingAssembly {
  group: THREE.Group;
  solidMat: THREE.ShaderMaterial;
  lineMat: THREE.LineBasicMaterial;
  baseLineOpacity: number;
}

interface SignalPulseSlot {
  active: boolean;
  from: OrbitalNodeId | 'CORE';
  to: OrbitalNodeId | 'CORE';
  elapsed: number;
  duration: number;
  color: THREE.Color;
  line: THREE.Line;
  lineGeom: THREE.BufferGeometry;
  lineMat: THREE.ShaderMaterial;
  positions: Float32Array;
  head: THREE.Points;
  headGeom: THREE.BufferGeometry;
  headMat: THREE.ShaderMaterial;
  headPos: Float32Array;
}

interface ShockwaveRingSlot {
  active: boolean;
  elapsed: number;
  duration: number;
  maxScale: number;
  intensity: number;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
}

const RAIL_VERT = /* glsl */ `
attribute float aAngle;
varying float vAngle;
varying float vViewDistance;
void main() {
  vAngle = aAngle;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewDistance = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const RAIL_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uPhase;
uniform float uBaseOpacity;
uniform float uCometOpacity;
uniform float uNearPlane;
varying float vAngle;
varying float vViewDistance;
void main() {
  float dAngle = mod(uPhase - vAngle + 6.2831853, 6.2831853);
  float tail = exp(-dAngle * 3.0) * step(dAngle, 1.5);
  float lead = exp(-(6.2831853 - dAngle) * 26.0);
  vec3 col = mix(uColor, vec3(1.0), tail * 0.42 + lead * 0.55);
  float nearFade = smoothstep(uNearPlane + 0.04, uNearPlane + 0.34, vViewDistance);
  float alpha = (uBaseOpacity + uCometOpacity * max(tail, lead * 0.7)) * nearFade;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

const WORLD_DUST_VERT = /* glsl */ `
attribute vec3 aMeta;
uniform float uPixelRatio;
uniform float uSonarRadius;
uniform float uSonarStrength;
varying float vAlpha;
varying float vTint;
varying float vSonarGlow;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  float viewZ = -mvPos.z;
  float nearFade = smoothstep(0.35, 1.35, viewZ);
  float farFade = 1.0 - smoothstep(22.0, 32.0, viewZ);
  float dist = length(position);
  float wave = exp(-pow((dist - uSonarRadius) / 0.72, 2.0)) * uSonarStrength;
  vAlpha = clamp((aMeta.y + wave * 0.45) * nearFade * farFade, 0.0, 0.72);
  vTint = aMeta.z;
  vSonarGlow = wave;
  gl_Position = projectionMatrix * mvPos;
  gl_PointSize = clamp((aMeta.x + wave * 0.9) * uPixelRatio, 1.0, 3.0);
}
`;

const WORLD_DUST_FRAG = /* glsl */ `
uniform vec3 uColorPrimary;
varying float vAlpha;
varying float vTint;
varying float vSonarGlow;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  if (d > 0.5) discard;
  float soft = smoothstep(0.5, 0.08, d);
  vec3 baseSlate = vec3(0.76, 0.84, 0.92);
  vec3 col = mix(baseSlate, uColorPrimary, 0.28 * vTint);
  col = mix(col, mix(uColorPrimary, vec3(1.0), 0.35), clamp(vSonarGlow, 0.0, 1.0));
  float alpha = vAlpha * soft;
  if (alpha < 0.003) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

const VOICE_RIBBON_VERT = /* glsl */ `
attribute float aTheta;
uniform float uTime;
uniform float uVocalPulse;
uniform float uVocalFormant;
uniform float uBreathPhase;
uniform float uRadius;
uniform float uPhaseOffset;
varying float vCrest;
varying float vViewDistance;
void main() {
  float idleWave = 0.009 * sin(aTheta * 3.0 + uTime * 2.1 + uPhaseOffset);
  float w1 = sin(aTheta * 3.0 - uTime * 5.6 + uPhaseOffset);
  float w2 = mix(
    sin(aTheta * 4.0 + uTime * 4.1 - uPhaseOffset),
    sin(aTheta * 6.0 - uTime * 4.8 + uPhaseOffset),
    clamp(uVocalFormant, 0.0, 1.0)
  );
  float w3 = cos(aTheta * 2.0 + uTime * 2.8);
  float lobe = 0.58 + 0.42 * abs(cos(aTheta));
  float amp = (0.020 + uVocalPulse * 0.135) * lobe;
  float disp = idleWave + amp * (0.52 * w1 + 0.34 * w2 + 0.14 * w3) + uBreathPhase * 0.028;
  float r = uRadius + disp;
  vCrest = clamp(0.5 + disp / max(0.024, amp * 1.5) * 0.5, 0.0, 1.0);
  // Positioned forward in camera-billboard space so solid opaque Reactor Core never clips the ribbon
  vec3 p = vec3(cos(aTheta) * r, sin(aTheta) * r * 0.92, 0.36);
  vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
  vViewDistance = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const VOICE_RIBBON_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uNearPlane;
varying float vCrest;
varying float vViewDistance;
void main() {
  vec3 col = mix(uColor, vec3(1.0), 0.28 + vCrest * 0.58);
  float nearFade = smoothstep(uNearPlane + 0.06, uNearPlane + 0.38, vViewDistance);
  float alpha = uOpacity * (0.72 + vCrest * 0.28) * nearFade;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

const SIGNAL_LINE_VERT = /* glsl */ `
attribute float aProgress;
varying float vProgress;
void main() {
  vProgress = aProgress;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SIGNAL_LINE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uFade;
varying float vProgress;
void main() {
  float tail = pow(vProgress, 1.75);
  vec3 col = mix(uColor, vec3(1.0), tail * 0.55);
  gl_FragColor = vec4(col, tail * uFade * 0.92);
}
`;

const SIGNAL_HEAD_VERT = /* glsl */ `
uniform float uPixelRatio;
void main() {
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPos;
  gl_PointSize = clamp((8.5 * uPixelRatio) / max(-mvPos.z, 1.2), 3.2, 8.2);
}
`;

const SIGNAL_HEAD_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uFade;
void main() {
  float d = length(gl_PointCoord - vec2(0.5));
  if (d > 0.5) discard;
  float glow = pow(smoothstep(0.5, 0.0, d), 1.6);
  vec3 col = mix(uColor, vec3(1.0), glow * 0.72);
  gl_FragColor = vec4(col, glow * uFade);
}
`;

const SHOCK_RING_VERT = /* glsl */ `
varying vec2 vUv;
varying float vViewDistance;
void main() {
  vUv = uv;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vViewDistance = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

const SHOCK_RING_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uProgress;
uniform float uOpacity;
uniform float uThicknessScale;
uniform float uNearPlane;
varying vec2 vUv;
varying float vViewDistance;
void main() {
  vec2 centered = (vUv - vec2(0.5)) * 2.0;
  float r = length(centered);
  if (r > 1.0 || r < 0.48) discard;

  float thicknessScale = clamp(uThicknessScale, 0.28, 0.85);
  float frontEdge = exp(-pow((r - 0.88) * (28.0 / thicknessScale), 2.0));
  float plasmaWake = exp(-max(0.0, 0.88 - r) * (14.0 / thicknessScale)) * step(r, 0.90) * (0.18 * thicknessScale);
  float azim = 0.78 + 0.22 * sin(atan(centered.y, centered.x) * 6.0 + uProgress * 12.0);
  float intensity = (frontEdge + plasmaWake) * azim;
  vec3 col = mix(uColor, vec3(1.0), frontEdge * 0.28);
  float nearFade = smoothstep(uNearPlane + 0.35, uNearPlane + 1.85, vViewDistance);
  float alpha = min(
    0.22,
    intensity * min(0.22, uOpacity) * (1.0 - smoothstep(0.48, 1.0, uProgress)) * nearFade
  );
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

export class NeuralCoreScene {
  private canvas: HTMLCanvasElement;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private post: PostPipeline | null = null;

  private coreGroup: THREE.Group;
  private coreFieldGroup: THREE.Group;
  private particleGeom!: THREE.BufferGeometry;
  private particleMat!: THREE.ShaderMaterial;
  private irisAssemblies: IrisAssembly[] = [];
  private astrolabeRings: AstrolabeRingAssembly[] = [];
  private baseRingOpacities = [0.42, 0.31, 0.23];
  private armillaryGroup!: THREE.Group;
  private armillarySolidMat!: THREE.ShaderMaterial;
  private armillaryLineMat!: THREE.LineBasicMaterial;
  private reactorHeartMat!: THREE.ShaderMaterial;
  private reactorHeart!: THREE.Mesh;
  private voiceRibbonGroup!: THREE.Group;
  private voiceRibbonMats: THREE.ShaderMaterial[] = [];
  private signalPool: SignalPulseSlot[] = [];
  private shockRingPool: ShockwaveRingSlot[] = [];
  private shockRingCursor = 0;
  private lastShockRingPerf = 0;
  private sonarSweepMesh!: THREE.Mesh;
  private sonarSweepMat!: THREE.ShaderMaterial;
  private kineticFrame: CoreKineticFrame | null = null;
  private lastSignalKey = '';
  private lastSignalPerf = 0;
  private targetCoreY = 0.12;

  private worldReferenceGroup!: THREE.Group;
  private worldDustGeom!: THREE.BufferGeometry;
  private worldDustMat!: THREE.ShaderMaterial;
  private worldDatumMat!: THREE.LineBasicMaterial;

  private haloGeom!: THREE.BufferGeometry;
  private haloMat!: THREE.ShaderMaterial;
  private hologramSystem!: HologramParticleSystem;
  private spatialHandRig!: SpatialHandRig;
  private fftData = new Uint8Array(FFT_BINS);
  private fftTexture!: THREE.DataTexture;

  private gfxMode: GfxMode = 'OVERDRIVE';
  private contextLost = false;
  private active = true;

  private pointerNDC = new THREE.Vector2(0, 0);
  private smoothPointerNDC = new THREE.Vector2(0, 0);
  private pointer3D = new THREE.Vector3(0, 0, 0);
  private raycaster = new THREE.Raycaster();
  private hitPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

  private shockwaveOrigin = new THREE.Vector3(0, 0, 0);
  private shockwaveTime = 99;
  private waveCenterUV = new THREE.Vector2(0.5, 0.5);
  private waveProgress = 0;
  private waveStrength = 0;
  private impactBurst = 0;
  private bloomSurge = 0;

  // Calibrated Ballistic Camera Micro-Shake (140-220ms)
  private shakeRemainingSec = 0;
  private shakeDurationSec = 0.18;
  private shakeAmplitude = 0;
  private shakeSeed = 0;

  private keystrokeImpulse = 0;
  private phaseLockImpulse = 0;
  private speakTransitionFx = 0;
  private tokenVelocity = 0;
  private audioLevel = 0;
  private targetStateValue = 0;
  private currentStateValue = 0;

  // Interactive Camera Orbit, Zoom, Overcharge & Boot Ignition
  private isOrbitDragging = false;
  private handSmoother = new HandMotionSmoother();
  private handViewLocked = false;
  private handMouseBusy = false;
  private currentHandExploreBlend = 0;
  private currentNativeSpatialBlend = 0;
  private spatialFlightHoldSec = 0;
  private targetHandOrbitTimeScale = 1.0;
  private currentHandOrbitTimeScale = 1.0;
  private standbyAzimuth = 0;
  private standbyElev: number = FREE_FLY_BOUNDS.defaultElevation;
  private orbitVelYaw = 0;
  private orbitVelPitch = 0;
  private targetCameraZ: number = FREE_FLY_BOUNDS.defaultRadius;
  private freePivotTarget = new THREE.Vector3(0, FREE_FLY_BOUNDS.defaultOriginY, 0);
  private currentFreePivot = new THREE.Vector3(0, FREE_FLY_BOUNDS.defaultOriginY, 0);
  private freePivotVel = new THREE.Vector3();
  private lastHandPanX = 0;
  private lastHandPanY = 0;
  private targetOvercharge = 0;
  private currentOvercharge = 0;
  private bootProgress = 1;
  private vocalPulse = 0;
  private vocalFormant = 0.45;
  private vocalBreath = 0;
  private currentTheme: ThemeId = 'OBSIDIAN_ARC';
  private currentMood: CoreMood = 'CALM';
  private targetFocusMode = 0;
  private currentFocusMode = 0;
  private readonly doomsdayBronzeColor = new THREE.Color('#C59B4B');
  private targetMoodTurbulence = MOOD_PROFILES.CALM.turbulence;
  private currentMoodTurbulence = MOOD_PROFILES.CALM.turbulence;
  private targetMoodSpinFactor = MOOD_PROFILES.CALM.spinFactor;
  private currentMoodSpinFactor = MOOD_PROFILES.CALM.spinFactor;
  private targetOrbitalBrake = 1.0;
  private currentOrbitalBrake = 1.0;
  private targetCoreReadoutActive = 0;
  private currentCoreReadoutActive = 0;
  private currentRackFocus = 0;
  private currentVoiceRibbonPresence = 0;
  private targetStateBOverdrive = 0;
  private currentStateBOverdrive = 0;
  private targetImplosion = 0;
  private currentImplosion = 0;
  private targetUplinkHandshake = 0;
  private currentUplinkHandshake = 0;

  // Critically Damped 3D Camera-First Over-the-Shoulder Flight + Natural Orbits
  private directorActive = false;
  private directorTarget: OrbitalNodeId | 'CORE_SPEAK' | 'IDLE' = 'IDLE';
  private directorZone: PodZone | null = null;
  private manualPodFocus: { nodeId: OrbitalNodeId; dockSide: 'left' | 'right'; zone?: PodZone } | null = null;
  private activeFocusKey = '';
  private needsFlightErrInit = false;
  private flightInitialErr = 1;
  private flightProgress = 1;
  private flightSettled = true;
  private fastGearActive = false;
  private focusZoomScale = 1.0;
  private focusYawOffset = 0;
  private focusPitchOffset = 0;
  private prevFocusBeaconAz = 0;
  private prevFocusBeaconElev = 0;
  private hasPrevFocusBeaconAngles = false;
  private currentFov = 52;
  private targetFov = 52;
  private snapFovKickDeg = 0;
  private currentRoll = 0;
  private currentCamPos = new THREE.Vector3(0, 0.12 + 5.15 * Math.sin(0.09), 5.15 * Math.cos(0.09));
  private camPosVel = new THREE.Vector3();
  private currentLookAt = new THREE.Vector3(0, 0.12, 0);
  private lookAtVel = new THREE.Vector3();
  private desiredLookAt = new THREE.Vector3(0, 0.12, 0);
  private currentCamAzimuth = 0;
  private camAzimuthVel = { value: 0 };
  private currentCamElev = 0.09;
  private camElevVel = { value: 0 };
  private currentCamRadius = 5.15;
  private camRadiusVel = { value: 0 };

  // Continuous Natural 3D Orbital Phase
  private orbitalBasePhase = 0;
  private podHovered = false;
  private podInteractionPaused = false;
  private currentPodHoverBlend = 0;
  private currentPodPauseBlend = 0;

  private orbitalBeacons: OrbitalBeacon[] = [];
  private sigSeedOffsets = [0, 0, 0];
  private tempProjVec = new THREE.Vector3();
  private tempViewVec = new THREE.Vector3();
  private tempCenterVec = new THREE.Vector3();
  private tempVecA = new THREE.Vector3();
  private tempVecB = new THREE.Vector3();
  private tempVecC = new THREE.Vector3();
  private tempVecD = new THREE.Vector3();
  private tempVecE = new THREE.Vector3();
  private tempVecF = new THREE.Vector3();
  private tempBasisR = new THREE.Vector3();
  private tempBasisT = new THREE.Vector3();
  private tempBasisN = new THREE.Vector3();
  private tempFocusCamPos = new THREE.Vector3();
  private tempFocusLookAt = new THREE.Vector3();
  private tempUpAxis = new THREE.Vector3(0, 1, 0);
  private tempForwardZ = new THREE.Vector3(0, 0, 1);
  private tempInvCoreQuat = new THREE.Quaternion();
  private tempRollQuat = new THREE.Quaternion();
  private hitTestNdc = new THREE.Vector2();
  private hitTestCenter = new THREE.Vector3();
  private hitTestSphere = new THREE.Sphere(new THREE.Vector3(), CORE_KINETIC_BOUNDS.fullCoreHitRadius);
  private hitTestPoint = new THREE.Vector3();

  private bgColor: THREE.Color;
  private targetBgColor: THREE.Color;
  private primaryColor: THREE.Color;
  private targetPrimaryColor: THREE.Color;
  private cognitionColor: THREE.Color;
  private targetCognitionColor: THREE.Color;
  private okColor: THREE.Color;
  private targetOkColor: THREE.Color;
  private faultColor: THREE.Color;
  private targetFaultColor: THREE.Color;

  private elapsedTime = 0;
  private onContextChange?: (lost: boolean) => void;

  constructor(canvas: HTMLCanvasElement, onContextChange?: (lost: boolean) => void) {
    this.canvas = canvas;
    this.onContextChange = onContextChange;

    const initPal = resolveUnifiedPalette('OBSIDIAN_ARC', 'CALM');
    this.bgColor = new THREE.Color(initPal.bgHex);
    this.targetBgColor = new THREE.Color(initPal.bgHex);
    this.primaryColor = new THREE.Color(initPal.primaryHex);
    this.targetPrimaryColor = new THREE.Color(initPal.primaryHex);
    this.cognitionColor = new THREE.Color(initPal.cognitionHex);
    this.targetCognitionColor = new THREE.Color(initPal.cognitionHex);
    this.okColor = new THREE.Color(initPal.okHex);
    this.targetOkColor = new THREE.Color(initPal.okHex);
    this.faultColor = new THREE.Color(initPal.faultHex);
    this.targetFaultColor = new THREE.Color(initPal.faultHex);

    this.scene = new THREE.Scene();
    this.scene.background = this.bgColor;

    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.camera = new THREE.PerspectiveCamera(52, w / h, FREE_FLY_BOUNDS.cameraNear, 100);
    this.camera.position.copy(this.currentCamPos);
    this.camera.lookAt(this.currentLookAt);

    this.coreGroup = new THREE.Group();
    this.coreGroup.position.set(0, this.targetCoreY, 0);
    this.scene.add(this.coreGroup);

    this.coreFieldGroup = new THREE.Group();
    this.coreGroup.add(this.coreFieldGroup);

    this.initRenderer(w, h);
    this.buildWorldSpatialAnchors();
    this.buildParticles();
    this.buildGyroAssembly();
    this.buildVoiceRibbons();
    this.buildOrbitalBeacons();
    this.buildSignalPulses();
    this.buildShockwaveRings();
    this.buildSonarSweepMesh();
    this.buildFftHalo();
    this.hologramSystem = new HologramParticleSystem(this.getDprLimit());
    this.coreFieldGroup.add(this.hologramSystem.points);
    this.spatialHandRig = new SpatialHandRig();
    this.scene.add(this.spatialHandRig.group);
    this.bindContextEvents();
  }

  private buildWorldSpatialAnchors(): void {
    this.worldReferenceGroup = new THREE.Group();
    this.worldReferenceGroup.position.set(0, this.targetCoreY, 0);
    this.scene.add(this.worldReferenceGroup);

    // 1. Multi-depth world-locked dust parallax field (3 shells: 3.8..7.5, 7.5..15.0, 15.0..28.0)
    const dustPos = new Float32Array(WORLD_DUST_MAX * 3);
    const dustMeta = new Float32Array(WORLD_DUST_MAX * 3);
    for (let i = 0; i < WORLD_DUST_MAX; i++) {
      const u = Math.random();
      const v = Math.random();
      const theta = u * Math.PI * 2;
      const phi = Math.acos(2 * v - 1);
      const bucket = i % 20;
      const radius =
        bucket < 9
          ? 3.8 + Math.random() * 3.7
          : bucket < 16
            ? 7.5 + Math.random() * 7.5
            : 15.0 + Math.random() * 13.0;
      const sinPhi = Math.sin(phi);
      dustPos[i * 3] = radius * sinPhi * Math.cos(theta);
      dustPos[i * 3 + 1] = radius * Math.cos(phi);
      dustPos[i * 3 + 2] = radius * sinPhi * Math.sin(theta);

      dustMeta[i * 3] = bucket < 9 ? 1.45 + Math.random() * 0.95 : 1.0 + Math.random() * 0.85;
      dustMeta[i * 3 + 1] = 0.06 + Math.random() * 0.13;
      dustMeta[i * 3 + 2] = 0.45 + Math.random() * 0.55;
    }

    this.worldDustGeom = new THREE.BufferGeometry();
    this.worldDustGeom.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    this.worldDustGeom.setAttribute('aMeta', new THREE.BufferAttribute(dustMeta, 3));
    this.worldDustGeom.setDrawRange(0, this.gfxMode === 'ECO' ? WORLD_DUST_ECO : WORLD_DUST_MAX);

    this.worldDustMat = new THREE.ShaderMaterial({
      uniforms: {
        uPixelRatio: { value: this.getDprLimit() },
        uColorPrimary: { value: this.primaryColor.clone() },
        uSonarRadius: { value: 0 },
        uSonarStrength: { value: 0 }
      },
      vertexShader: WORLD_DUST_VERT,
      fragmentShader: WORLD_DUST_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true
    });
    const dustPoints = new THREE.Points(this.worldDustGeom, this.worldDustMat);
    dustPoints.frustumCulled = false;
    this.worldReferenceGroup.add(dustPoints);

    // 2. Ultra-faint world-locked celestial datum rings & meridian hairlines (r = 6.4)
    const datumVerts: number[] = [];
    const pushSeg = (x1: number, y1: number, z1: number, x2: number, y2: number, z2: number) => {
      datumVerts.push(x1, y1, z1, x2, y2, z2);
    };
    const datumR = 6.4;
    const eqDashes = 48;
    for (let i = 0; i < eqDashes; i++) {
      const a0 = (i / eqDashes) * Math.PI * 2;
      const a1 = a0 + ((Math.PI * 2) / eqDashes) * 0.46;
      pushSeg(
        Math.cos(a0) * datumR,
        0,
        Math.sin(a0) * datumR,
        Math.cos(a1) * datumR,
        0,
        Math.sin(a1) * datumR
      );
    }
    // 30-degree equatorial azimuth ticks
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pushSeg(c * (datumR - 0.14), 0, s * (datumR - 0.14), c * (datumR + 0.14), 0, s * (datumR + 0.14));
    }
    // 2 orthogonal meridian dashed arcs (XY and YZ)
    const merDashes = 48;
    for (let i = 0; i < merDashes; i++) {
      const a0 = (i / merDashes) * Math.PI * 2;
      const a1 = a0 + ((Math.PI * 2) / merDashes) * 0.38;
      pushSeg(
        Math.cos(a0) * datumR,
        Math.sin(a0) * datumR,
        0,
        Math.cos(a1) * datumR,
        Math.sin(a1) * datumR,
        0
      );
      pushSeg(
        0,
        Math.sin(a0) * datumR,
        Math.cos(a0) * datumR,
        0,
        Math.sin(a1) * datumR,
        Math.cos(a1) * datumR
      );
    }
    // +-25 deg latitude hairlines
    const latAngle = THREE.MathUtils.degToRad(25);
    const latR = datumR * Math.cos(latAngle);
    const latY = datumR * Math.sin(latAngle);
    const latDashes = 36;
    for (let i = 0; i < latDashes; i++) {
      const a0 = (i / latDashes) * Math.PI * 2;
      const a1 = a0 + ((Math.PI * 2) / latDashes) * 0.36;
      pushSeg(Math.cos(a0) * latR, latY, Math.sin(a0) * latR, Math.cos(a1) * latR, latY, Math.sin(a1) * latR);
      pushSeg(Math.cos(a0) * latR, -latY, Math.sin(a0) * latR, Math.cos(a1) * latR, -latY, Math.sin(a1) * latR);
    }

    const datumGeom = new THREE.BufferGeometry();
    datumGeom.setAttribute('position', new THREE.Float32BufferAttribute(datumVerts, 3));
    const datumColor = this.bgColor.clone().lerp(this.primaryColor, 0.65);
    this.worldDatumMat = new THREE.LineBasicMaterial({
      color: datumColor,
      transparent: true,
      opacity: 0.052,
      depthWrite: false,
      depthTest: true
    });
    const datumLines = new THREE.LineSegments(datumGeom, this.worldDatumMat);
    datumLines.frustumCulled = false;
    this.worldReferenceGroup.add(datumLines);
  }

  private getDprLimit(): number {
    const rawDpr = window.devicePixelRatio || 1;
    return Math.min(rawDpr, this.gfxMode === 'ECO' ? 1.0 : 1.25);
  }

  private initRenderer(w: number, h: number): void {
    try {
      const renderer = new THREE.WebGLRenderer({
        canvas: this.canvas,
        antialias: false,
        powerPreference: 'high-performance',
        stencil: false,
        alpha: false
      });
      const dpr = this.getDprLimit();
      renderer.setPixelRatio(dpr);
      renderer.setSize(w, h, false);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 0.98;
      this.renderer = renderer;

      this.post = new PostPipeline(renderer, this.scene, this.camera, w, h);
    } catch (err) {
      console.warn('[AEGIS GL] WebGL2 renderer unavailable, continuing in HUD-only fallback:', err);
      this.renderer = null;
      this.active = false;
    }
  }

  private bindContextEvents(): void {
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.onContextChange?.(true);
    });

    this.canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      const w = Math.max(1, window.innerWidth);
      const h = Math.max(1, window.innerHeight);
      if (this.renderer) {
        this.post?.dispose();
        this.post = new PostPipeline(this.renderer, this.scene, this.camera, w, h);
      }
      this.onContextChange?.(false);
    });
  }

  private buildParticles(): void {
    const positions = new Float32Array(MAX_PARTICLES * 3);
    const randoms = new Float32Array(MAX_PARTICLES * 3);

    for (let i = 0; i < MAX_PARTICLES; i++) {
      // Volumetric 3-shell spherical distribution (inner core shell, mid orbital belt, outer deep parallax halo)
      const u = Math.random();
      const v = Math.random();
      const theta = 2 * Math.PI * u;
      const phi = Math.acos(2 * v - 1);
      const bucket = i % 10;
      const band =
        bucket < 3
          ? 0.90 + Math.random() * 0.65
          : bucket < 7
            ? 1.62 + Math.random() * 1.18
            : 2.85 + Math.random() * 1.85;

      positions[i * 3] = band * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = band * Math.sin(phi) * Math.sin(theta);
      positions[i * 3 + 2] = band * Math.cos(phi);

      randoms[i * 3] = Math.random() * 10;
      randoms[i * 3 + 1] = Math.random();
      randoms[i * 3 + 2] = 0.3 + Math.random() * 0.9;
    }

    this.particleGeom = new THREE.BufferGeometry();
    this.particleGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.particleGeom.setAttribute('aRandom', new THREE.BufferAttribute(randoms, 3));
    this.particleGeom.setDrawRange(0, MAX_PARTICLES);

    this.particleMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uState: { value: 0 },
        uPointer3D: { value: this.pointer3D },
        uShockwaveOrigin: { value: this.shockwaveOrigin },
        uShockwaveTime: { value: 99 },
        uKeystrokeImpulse: { value: 0 },
        uTokenVelocity: { value: 0 },
        uAudioLevel: { value: 0 },
        uPixelRatio: { value: this.getDprLimit() },
        uOvercharge: { value: 0 },
        uBootScale: { value: 1 },
        uVocalPulse: { value: 0 },
        uVocalFormant: { value: 0.45 },
        uMoodTurbulence: { value: MOOD_PROFILES.CALM.turbulence },
        uBreathPhase: { value: 0 },
        uCoreReadoutActive: { value: 0 },
        uRackFocus: { value: 0 },
        uStateBOverdrive: { value: 0 },
        uImplosion: { value: 0 },
        uColorPrimary: { value: this.primaryColor },
        uColorCognition: { value: this.cognitionColor },
        uColorFault: { value: this.faultColor }
      },
      vertexShader: particleVert,
      fragmentShader: particleFrag,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending
    });

    const points = new THREE.Points(this.particleGeom, this.particleMat);
    points.frustumCulled = false;
    this.coreFieldGroup.add(points);
  }

  private createMachinedChassisMat(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uBgColor: { value: this.bgColor.clone() },
        uPrimaryColor: { value: this.primaryColor.clone() },
        uActiveBoost: { value: 0 },
        uRackDim: { value: 1.0 },
        uKineticSheen: { value: 0 }
      },
      vertexShader: MACHINED_CHASSIS_VERT,
      fragmentShader: MACHINED_CHASSIS_FRAG,
      transparent: false,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1
    });
  }

  private buildGyroAssembly(): void {
    // 1. Solid Opaque Sovereign Reactor Heart (refined laminar plasma + spherical astrolabe micro-etching)
    const heartGeom = new THREE.SphereGeometry(
      CORE_ARCHITECTURE_SPECS.heartRadius,
      CORE_ARCHITECTURE_SPECS.heartWidthSegments,
      CORE_ARCHITECTURE_SPECS.heartHeightSegments
    );
    this.reactorHeartMat = new THREE.ShaderMaterial({
      uniforms: {
        uBgColor: { value: this.bgColor.clone() },
        uPrimaryColor: { value: this.primaryColor.clone() },
        uSecondaryColor: { value: this.cognitionColor.clone() },
        uTime: { value: 0 },
        uCognitionFactor: { value: 0 },
        uStateBOverdrive: { value: 0 },
        uMoodTurbulence: { value: MOOD_PROFILES.CALM.turbulence },
        uVocalPulse: { value: 0 },
        uBreathPhase: { value: 0 },
        uOvercharge: { value: 0 },
        uCoreReadoutActive: { value: 0 },
        uRackFocus: { value: 0 },
        uKineticSpin: { value: 0 },
        uKineticPulse: { value: 0 },
        uBrakeFlash: { value: 0 },
        uNearPlane: { value: this.camera.near },
        uCameraCoreDist: { value: FREE_FLY_BOUNDS.defaultRadius }
      },
      vertexShader: SOVEREIGN_CORE_VERT,
      fragmentShader: SOVEREIGN_CORE_FRAG,
      transparent: true,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide
    });
    this.reactorHeart = new THREE.Mesh(heartGeom, this.reactorHeartMat);
    this.reactorHeart.renderOrder = 0;
    this.coreFieldGroup.add(this.reactorHeart);

    // 2. Concentric GPU-Articulated 12-Blade Machined Iris Shutter Rings (strictly separated radii)
    const irisConfigs = [
      {
        spec: CORE_ARCHITECTURE_SPECS.irisInner,
        tilt: [0.42, 0.24, 0.14] as [number, number, number],
        baseLineOpacity: 0.68,
        spinMult: 0.56,
        polarity: 1,
        apertureBias: 0.0
      },
      {
        spec: CORE_ARCHITECTURE_SPECS.irisOuter,
        tilt: [-0.74, 0.52, -0.30] as [number, number, number],
        baseLineOpacity: 0.52,
        spinMult: 0.42,
        polarity: -1,
        apertureBias: 0.008
      }
    ];

    for (const cfg of irisConfigs) {
      const { solidGeom, lineGeom } = buildMachinedIrisRingGeometries({
        bladeCount: CORE_ARCHITECTURE_SPECS.irisBladeCount,
        innerRadius: cfg.spec.innerRadius,
        outerRadius: cfg.spec.outerRadius,
        hingeRadius: cfg.spec.hingeRadius,
        thickness: cfg.spec.thickness,
        shingleZ: cfg.spec.shingleZ
      });

      const solidMat = new THREE.ShaderMaterial({
        uniforms: {
          uBgColor: { value: this.bgColor.clone() },
          uPrimaryColor: { value: this.primaryColor.clone() },
          uActiveBoost: { value: 0.15 },
          uRackDim: { value: 1.0 },
          uKineticSheen: { value: 0 },
          uApertureAngle: { value: 0 },
          uBladeFlutter: { value: 0 },
          uTime: { value: 0 }
        },
        vertexShader: IRIS_BLADE_SOLID_VERT,
        fragmentShader: MACHINED_CHASSIS_FRAG,
        transparent: false,
        depthWrite: true,
        depthTest: true,
        side: THREE.DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: 1,
        polygonOffsetUnits: 1
      });

      const lineMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: this.primaryColor.clone() },
          uOpacity: { value: cfg.baseLineOpacity },
          uTime: { value: 0 },
          uEnergyPulse: { value: 0 },
          uApertureAngle: { value: 0 },
          uBladeFlutter: { value: 0 },
          uNearPlane: { value: this.camera.near }
        },
        vertexShader: IRIS_BLADE_LINE_VERT,
        fragmentShader: IRIS_BLADE_LINE_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });

      const group = new THREE.Group();
      group.rotation.set(cfg.tilt[0], cfg.tilt[1], cfg.tilt[2]);
      const solidMesh = new THREE.Mesh(solidGeom, solidMat);
      solidMesh.renderOrder = 1;
      const lineMesh = new THREE.LineSegments(lineGeom, lineMat);
      group.add(solidMesh, lineMesh);
      this.coreFieldGroup.add(group);

      this.irisAssemblies.push({
        group,
        solidMat,
        lineMat,
        baseLineOpacity: cfg.baseLineOpacity,
        spinMult: cfg.spinMult,
        polarity: cfg.polarity,
        apertureBias: cfg.apertureBias
      });
    }

    // 3. Inner Precision Armillary Meridian & Vernier Cage (r = 0.825, replacing generic icosahedron)
    const armillary = buildAstrolabeArmillaryGeometries();
    this.armillaryGroup = new THREE.Group();
    this.armillarySolidMat = this.createMachinedChassisMat();
    this.armillaryLineMat = new THREE.LineBasicMaterial({
      color: this.primaryColor.clone(),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true
    });
    const armillarySolid = new THREE.Mesh(armillary.solidGeom, this.armillarySolidMat);
    const armillaryLines = new THREE.LineSegments(armillary.lineGeom, this.armillaryLineMat);
    this.armillaryGroup.add(armillarySolid, armillaryLines);
    this.coreFieldGroup.add(this.armillaryGroup);

    // 4. Three Calibrated Counter-Rotating Astrolabe Rings (r = 1.02, 1.19, 1.36)
    const ringIndices: Array<0 | 1 | 2> = [0, 1, 2];
    for (const idx of ringIndices) {
      const { solidGeom, lineGeom } = buildAstrolabeRingGeometries(idx);
      const solidMat = this.createMachinedChassisMat();
      const lineMat = new THREE.LineBasicMaterial({
        color: this.primaryColor.clone(),
        transparent: true,
        opacity: this.baseRingOpacities[idx],
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });
      const group = new THREE.Group();
      group.rotation.set(idx * 0.55, idx * 0.72, 0);
      const solidMesh = new THREE.Mesh(solidGeom, solidMat);
      const lineMesh = new THREE.LineSegments(lineGeom, lineMat);
      group.add(solidMesh, lineMesh);
      this.coreFieldGroup.add(group);

      this.astrolabeRings.push({
        group,
        solidMat,
        lineMat,
        baseLineOpacity: this.baseRingOpacities[idx]
      });
    }
  }

  private buildVoiceRibbons(): void {
    this.voiceRibbonGroup = new THREE.Group();
    this.coreGroup.add(this.voiceRibbonGroup);

    const configs = [
      { radius: 0.64, phaseOffset: 0.0 },
      { radius: 0.72, phaseOffset: 2.0943951 }
    ];

    configs.forEach((cfg) => {
      const pos = new Float32Array(VOICE_RIBBON_SEGMENTS * 3);
      const thetas = new Float32Array(VOICE_RIBBON_SEGMENTS);
      for (let i = 0; i < VOICE_RIBBON_SEGMENTS; i++) {
        const theta = (i / VOICE_RIBBON_SEGMENTS) * Math.PI * 2;
        thetas[i] = theta;
        pos[i * 3] = Math.cos(theta) * cfg.radius;
        pos[i * 3 + 1] = Math.sin(theta) * cfg.radius;
        pos[i * 3 + 2] = 0.36;
      }

      const geom = new THREE.BufferGeometry();
      geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geom.setAttribute('aTheta', new THREE.BufferAttribute(thetas, 1));

      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uVocalPulse: { value: 0 },
          uVocalFormant: { value: 0.45 },
          uBreathPhase: { value: 0 },
          uRadius: { value: cfg.radius },
          uPhaseOffset: { value: cfg.phaseOffset },
          uColor: { value: this.primaryColor.clone() },
          uOpacity: { value: 0 },
          uNearPlane: { value: this.camera.near }
        },
        vertexShader: VOICE_RIBBON_VERT,
        fragmentShader: VOICE_RIBBON_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });

      const loop = new THREE.LineLoop(geom, mat);
      loop.frustumCulled = false;
      this.voiceRibbonMats.push(mat);
      this.voiceRibbonGroup.add(loop);
    });
  }

  private buildShockwaveRings(): void {
    const planeGeom = new THREE.PlaneGeometry(2.0, 2.0);
    for (let i = 0; i < SHOCK_RING_POOL_SIZE; i++) {
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: this.primaryColor.clone() },
          uProgress: { value: 0 },
          uOpacity: { value: 0 },
          uThicknessScale: { value: 1 },
          uNearPlane: { value: this.camera.near }
        },
        vertexShader: SHOCK_RING_VERT,
        fragmentShader: SHOCK_RING_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true,
        side: THREE.DoubleSide
      });
      const mesh = new THREE.Mesh(planeGeom, mat);
      mesh.visible = false;
      mesh.frustumCulled = false;
      this.coreGroup.add(mesh);
      this.shockRingPool.push({
        active: false,
        elapsed: 0,
        duration: 0.62,
        maxScale: 2.12,
        intensity: 0.22,
        mesh,
        mat
      });
    }
  }

  private buildSonarSweepMesh(): void {
    const geom = buildSonarSweepShellGeometry();
    this.sonarSweepMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: this.primaryColor.clone() },
        uStrength: { value: 0 },
        uProgress: { value: 0 },
        uNearPlane: { value: this.camera.near },
        uRackFocus: { value: 0 }
      },
      vertexShader: SONAR_SWEEP_VERT,
      fragmentShader: SONAR_SWEEP_FRAG,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide
    });
    this.sonarSweepMesh = new THREE.Mesh(geom, this.sonarSweepMat);
    this.sonarSweepMesh.visible = false;
    this.sonarSweepMesh.frustumCulled = false;
    this.coreGroup.add(this.sonarSweepMesh);
  }

  public triggerEnergyShockwaveRing(
    intensity = 1.0,
    dual = false,
    thicknessScale = 0.56
  ): void {
    const nowPerf = performance.now();
    const hasActiveRing = this.shockRingPool.some((entry) => entry.active);
    if (hasActiveRing && nowPerf - this.lastShockRingPerf < 220) {
      return;
    }
    this.lastShockRingPerf = nowPerf;

    const count = dual ? 2 : 1;
    for (let k = 0; k < count; k++) {
      const slot = this.shockRingPool[this.shockRingCursor % SHOCK_RING_POOL_SIZE];
      this.shockRingCursor++;
      slot.active = true;
      slot.elapsed = k * -0.055;
      slot.duration = this.fastGearActive ? 0.50 : 0.64;
      slot.maxScale = dual ? (k === 0 ? 2.22 : 1.92) : 2.12;
      slot.intensity = Math.max(0.10, Math.min(0.22, intensity * 0.36));

      // Orient in dramatic 3D perspective around Core
      const tiltX = k === 1 ? -0.62 : 0.52 + (Math.random() - 0.5) * 0.35;
      const tiltY = (Math.random() - 0.5) * 0.55;
      const tiltZ = k === 1 ? 0.48 : -0.28 + (Math.random() - 0.5) * 0.35;
      slot.mesh.rotation.set(tiltX, tiltY, tiltZ);
      slot.mesh.scale.setScalar(0.55);
      slot.mesh.visible = true;
      (slot.mat.uniforms.uColor.value as THREE.Color).copy(
        dual && k === 1 ? this.cognitionColor : this.primaryColor
      );
      (slot.mat.uniforms.uProgress.value as number) = 0;
      (slot.mat.uniforms.uOpacity.value as number) = slot.intensity;
      (slot.mat.uniforms.uThicknessScale.value as number) = THREE.MathUtils.clamp(
        thicknessScale,
        0.28,
        0.85
      );
    }

    // Couple with particle radial wave from Core origin
    this.shockwaveOrigin.set(0, 0, 0);
    this.shockwaveTime = 0.001;
  }

  private buildOrbitalBeacons(): void {
    // Segmented macro precision reticle: 4 dual corner arcs + cardinal lock ticks + diagonal ticks
    const reticleVerts: number[] = [];
    const reticleR = 0.0365;
    const halfSpan = THREE.MathUtils.degToRad(27);
    const arcSteps = 10;
    const outerArcR = 0.0390;
    const outerHalfSpan = THREE.MathUtils.degToRad(16);
    const outerArcSteps = 6;
    const cornerCenters = [
      Math.PI * 0.25,
      Math.PI * 0.75,
      Math.PI * 1.25,
      Math.PI * 1.75
    ];
    for (const cAng of cornerCenters) {
      for (let s = 0; s < arcSteps; s++) {
        const a0 = cAng - halfSpan + (s / arcSteps) * (halfSpan * 2);
        const a1 = cAng - halfSpan + ((s + 1) / arcSteps) * (halfSpan * 2);
        reticleVerts.push(
          Math.cos(a0) * reticleR,
          Math.sin(a0) * reticleR,
          0,
          Math.cos(a1) * reticleR,
          Math.sin(a1) * reticleR,
          0
        );
      }
      for (let s = 0; s < outerArcSteps; s++) {
        const a0 = cAng - outerHalfSpan + (s / outerArcSteps) * (outerHalfSpan * 2);
        const a1 = cAng - outerHalfSpan + ((s + 1) / outerArcSteps) * (outerHalfSpan * 2);
        reticleVerts.push(
          Math.cos(a0) * outerArcR,
          Math.sin(a0) * outerArcR,
          0,
          Math.cos(a1) * outerArcR,
          Math.sin(a1) * outerArcR,
          0
        );
      }
      const cc = Math.cos(cAng);
      const cs = Math.sin(cAng);
      reticleVerts.push(cc * 0.0330, cs * 0.0330, 0, cc * reticleR, cs * reticleR, 0);
    }
    for (let k = 0; k < 4; k++) {
      const a = k * Math.PI * 0.5;
      const c = Math.cos(a);
      const s = Math.sin(a);
      reticleVerts.push(c * 0.0348, s * 0.0348, 0, c * 0.0405, s * 0.0405, 0);
    }
    const reticleGeom = new THREE.BufferGeometry();
    reticleGeom.setAttribute('position', new THREE.Float32BufferAttribute(reticleVerts, 3));

    const upEuler = new THREE.Euler();

    for (const def of ORBITAL_DEFINITIONS) {
      upEuler.set(def.tiltX, 0, def.tiltZ, 'XYZ');
      const orbitQuat = new THREE.Quaternion().setFromEuler(upEuler);

      const railPos = new Float32Array(RAIL_SEGMENTS * 3);
      const railAngles = new Float32Array(RAIL_SEGMENTS);
      const localPt = new THREE.Vector3();
      for (let i = 0; i < RAIL_SEGMENTS; i++) {
        const a = (i / RAIL_SEGMENTS) * Math.PI * 2;
        railAngles[i] = a;
        localPt.set(Math.cos(a) * def.radius, 0, Math.sin(a) * def.radius).applyQuaternion(orbitQuat);
        railPos[i * 3] = localPt.x;
        railPos[i * 3 + 1] = localPt.y;
        railPos[i * 3 + 2] = localPt.z;
      }
      const railGeom = new THREE.BufferGeometry();
      railGeom.setAttribute('position', new THREE.BufferAttribute(railPos, 3));
      railGeom.setAttribute('aAngle', new THREE.BufferAttribute(railAngles, 1));

      const railMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: this.primaryColor.clone() },
          uPhase: { value: def.slotAngle },
          uBaseOpacity: { value: 0.15 },
          uCometOpacity: { value: 0.42 },
          uNearPlane: { value: this.camera.near }
        },
        vertexShader: RAIL_VERT,
        fragmentShader: RAIL_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });
      const rail = new THREE.LineLoop(railGeom, railMat);
      rail.frustumCulled = false;
      this.coreGroup.add(rail);

      const group = new THREE.Group();
      const localPos = new THREE.Vector3(
        Math.cos(def.slotAngle) * def.radius,
        0,
        Math.sin(def.slotAngle) * def.radius
      ).applyQuaternion(orbitQuat);
      group.position.copy(localPos);

      // Build bespoke precision 3D mechanical instrument unique to this OrbitalNodeId
      const instrument = buildSatelliteInstrumentGeometries(def.id);
      const { spec } = instrument;

      const crystalGroup = new THREE.Group();
      if (spec.kind === 'CHRONOMETER_STACK') {
        crystalGroup.rotation.set(0.36, 0, -0.18);
      } else if (spec.kind === 'VERNIER_RADAR') {
        crystalGroup.rotation.set(-0.22, 0.45, 0.12);
      }
      const chassisMat = this.createMachinedChassisMat();
      const coreOccluder = new THREE.Mesh(instrument.chassisGeom, chassisMat);
      const edgeMat = new THREE.LineBasicMaterial({
        color: this.primaryColor.clone(),
        transparent: true,
        opacity: 0.90,
        depthWrite: false,
        depthTest: true
      });
      const edgeWire = new THREE.LineSegments(instrument.edgeGeom, edgeMat);
      const innerPipMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
        depthTest: true
      });
      const innerPip = new THREE.Mesh(instrument.corePipGeom, innerPipMat);
      crystalGroup.add(coreOccluder, edgeWire, innerPip);

      const gimbalInnerMat = new THREE.LineBasicMaterial({
        color: this.primaryColor.clone(),
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });
      const gimbalInner = new THREE.LineSegments(instrument.innerMechGeom, gimbalInnerMat);
      gimbalInner.rotation.set(
        spec.spinProfile.innerTilt[0],
        spec.spinProfile.innerTilt[1],
        spec.spinProfile.innerTilt[2]
      );

      const gimbalOuterMat = new THREE.LineBasicMaterial({
        color: this.primaryColor.clone(),
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });
      const gimbalOuter = new THREE.LineSegments(instrument.outerMechGeom, gimbalOuterMat);
      gimbalOuter.rotation.set(
        spec.spinProfile.outerTilt[0],
        spec.spinProfile.outerTilt[1],
        spec.spinProfile.outerTilt[2]
      );

      const reticleMat = new THREE.LineBasicMaterial({
        color: this.primaryColor.clone(),
        transparent: true,
        opacity: 0.48,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });
      const reticle = new THREE.LineSegments(reticleGeom, reticleMat);

      group.add(crystalGroup, gimbalInner, gimbalOuter, reticle);
      this.coreGroup.add(group);

      this.orbitalBeacons.push({
        def,
        instrumentSpec: spec,
        phase: def.slotAngle,
        orbitQuat,
        group,
        crystalGroup,
        coreOccluder,
        chassisMat,
        edgeWire,
        edgeMat,
        innerPip,
        innerPipMat,
        gimbalInner,
        gimbalInnerMat,
        gimbalOuter,
        gimbalOuterMat,
        reticle,
        reticleMat,
        reticleSpinAngle: 0,
        rail,
        railMat,
        worldPos: new THREE.Vector3(),
        activeBoost: 0,
        arrivalFlash: 0,
        sonarEcho: 0,
        currentRailBase: 0.15,
        currentRailComet: 0.42
      });
    }
  }

  private buildSignalPulses(): void {
    const progress = new Float32Array(SIGNAL_TRAIL_POINTS);
    for (let i = 0; i < SIGNAL_TRAIL_POINTS; i++) {
      progress[i] = i / (SIGNAL_TRAIL_POINTS - 1);
    }
    const progressAttr = new THREE.BufferAttribute(progress, 1);
    const dpr = this.getDprLimit();

    for (let i = 0; i < SIGNAL_POOL_SIZE; i++) {
      const positions = new Float32Array(SIGNAL_TRAIL_POINTS * 3);
      const lineGeom = new THREE.BufferGeometry();
      lineGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      lineGeom.setAttribute('aProgress', progressAttr);

      const lineMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: this.primaryColor.clone() },
          uFade: { value: 1.0 }
        },
        vertexShader: SIGNAL_LINE_VERT,
        fragmentShader: SIGNAL_LINE_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });
      const line = new THREE.Line(lineGeom, lineMat);
      line.frustumCulled = false;
      line.visible = false;
      this.coreGroup.add(line);

      const headPos = new Float32Array(3);
      const headGeom = new THREE.BufferGeometry();
      headGeom.setAttribute('position', new THREE.BufferAttribute(headPos, 3));

      const headMat = new THREE.ShaderMaterial({
        uniforms: {
          uColor: { value: this.primaryColor.clone() },
          uFade: { value: 1.0 },
          uPixelRatio: { value: dpr }
        },
        vertexShader: SIGNAL_HEAD_VERT,
        fragmentShader: SIGNAL_HEAD_FRAG,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        depthTest: true
      });
      const head = new THREE.Points(headGeom, headMat);
      head.frustumCulled = false;
      head.visible = false;
      this.coreGroup.add(head);

      this.signalPool.push({
        active: false,
        from: 'CORE',
        to: 'COGNITION',
        elapsed: 0,
        duration: 0.175,
        color: new THREE.Color(),
        line,
        lineGeom,
        lineMat,
        positions,
        head,
        headGeom,
        headMat,
        headPos
      });
    }
  }

  public launchSignalPulse(
    from: OrbitalNodeId | 'CORE',
    to: OrbitalNodeId | 'CORE',
    role: 'cognition' | 'tool' | 'compile' | 'accent' = 'accent'
  ): void {
    if (from === to) return;
    const key = `${from}->${to}`;
    const nowPerf = performance.now();
    if (key === this.lastSignalKey && nowPerf - this.lastSignalPerf < 80) {
      return;
    }
    this.lastSignalKey = key;
    this.lastSignalPerf = nowPerf;

    let slot = this.signalPool.find((s) => !s.active);
    if (!slot) {
      slot = this.signalPool.reduce((oldest, cur) =>
        cur.elapsed > oldest.elapsed ? cur : oldest
      );
    }

    slot.active = true;
    slot.from = from;
    slot.to = to;
    slot.elapsed = 0;
    slot.duration = this.fastGearActive ? 0.11 : 0.17;

    if (role === 'cognition') {
      slot.color.copy(this.cognitionColor);
    } else if (role === 'compile' || role === 'tool') {
      slot.color.copy(this.okColor);
    } else {
      slot.color.copy(this.primaryColor);
    }

    (slot.lineMat.uniforms.uColor.value as THREE.Color).copy(slot.color);
    (slot.headMat.uniforms.uColor.value as THREE.Color).copy(slot.color);
    slot.line.visible = true;
    slot.head.visible = true;
    this.updateSignalSlotGeometry(slot, 0.01);
  }

  private sampleSignalArc(
    from: OrbitalNodeId | 'CORE',
    to: OrbitalNodeId | 'CORE',
    u: number,
    outVec: THREE.Vector3
  ): void {
    const fromBeacon = from === 'CORE' ? null : this.orbitalBeacons.find((b) => b.def.id === from);
    const toBeacon = to === 'CORE' ? null : this.orbitalBeacons.find((b) => b.def.id === to);

    const p0 = this.tempVecB.set(0, 0, 0);
    if (fromBeacon) p0.copy(fromBeacon.group.position);
    const p1 = this.tempVecC.set(0, 0, 0);
    if (toBeacon) p1.copy(toBeacon.group.position);

    if (fromBeacon && toBeacon) {
      const r0 = fromBeacon.def.radius;
      const r1 = toBeacon.def.radius;
      const d0 = this.tempVecD.copy(p0).normalize();
      const d1 = this.tempVecE.copy(p1).normalize();
      outVec.copy(d0).multiplyScalar(1 - u).addScaledVector(d1, u);
      if (outVec.lengthSq() < 0.08) {
        outVec.y += 0.45 * Math.sin(u * Math.PI);
      }
      outVec.normalize();
      const r = THREE.MathUtils.lerp(r0, r1, u) + 0.18 * Math.sin(u * Math.PI);
      outVec.multiplyScalar(r);
      return;
    }

    const satBeacon = toBeacon ?? fromBeacon;
    const ctrl = this.tempVecD.copy(p0).add(p1).multiplyScalar(0.5);
    if (satBeacon) {
      const satPos = satBeacon.group.position;
      const normal = this.tempVecE.copy(this.tempUpAxis).applyQuaternion(satBeacon.orbitQuat);
      const tangent = this.tempVecF.copy(normal).cross(satPos);
      if (tangent.lengthSq() > 0.0001) {
        tangent.normalize();
        ctrl.addScaledVector(tangent, 0.78);
      }
    }
    const inv = 1 - u;
    outVec
      .copy(p0)
      .multiplyScalar(inv * inv)
      .addScaledVector(ctrl, 2 * inv * u)
      .addScaledVector(p1, u * u);
  }

  private updateSignalSlotGeometry(slot: SignalPulseSlot, progress: number): void {
    const tailLen = 0.36;
    for (let i = 0; i < SIGNAL_TRAIL_POINTS; i++) {
      const frac = i / (SIGNAL_TRAIL_POINTS - 1);
      const u = THREE.MathUtils.clamp(progress - (1 - frac) * tailLen, 0, 1);
      this.sampleSignalArc(slot.from, slot.to, u, this.tempVecA);
      slot.positions[i * 3] = this.tempVecA.x;
      slot.positions[i * 3 + 1] = this.tempVecA.y;
      slot.positions[i * 3 + 2] = this.tempVecA.z;
    }
    (slot.lineGeom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

    this.sampleSignalArc(slot.from, slot.to, THREE.MathUtils.clamp(progress, 0, 1), this.tempVecA);
    slot.headPos[0] = this.tempVecA.x;
    slot.headPos[1] = this.tempVecA.y;
    slot.headPos[2] = this.tempVecA.z;
    (slot.headGeom.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;

    const fade = progress > 0.8 ? Math.max(0, (1 - progress) / 0.2) : 1.0;
    (slot.lineMat.uniforms.uFade.value as number) = fade;
    (slot.headMat.uniforms.uFade.value as number) = fade;
  }

  private buildFftHalo(): void {
    this.fftTexture = new THREE.DataTexture(
      this.fftData,
      FFT_BINS,
      1,
      THREE.RedFormat,
      THREE.UnsignedByteType
    );
    this.fftTexture.minFilter = THREE.LinearFilter;
    this.fftTexture.magFilter = THREE.LinearFilter;
    this.fftTexture.wrapS = THREE.RepeatWrapping;
    this.fftTexture.needsUpdate = true;

    const angles = new Float32Array(HALO_SEGMENTS);
    const dummyPos = new Float32Array(HALO_SEGMENTS * 3);
    for (let i = 0; i < HALO_SEGMENTS; i++) {
      const a = (i / HALO_SEGMENTS) * Math.PI * 2;
      angles[i] = i / HALO_SEGMENTS;
      dummyPos[i * 3] = Math.cos(a) * 2.15;
      dummyPos[i * 3 + 1] = Math.sin(a) * 2.15;
      dummyPos[i * 3 + 2] = 0;
    }

    this.haloGeom = new THREE.BufferGeometry();
    this.haloGeom.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3));
    this.haloGeom.setAttribute('aProgress', new THREE.BufferAttribute(angles, 1));

    this.haloMat = new THREE.ShaderMaterial({
      uniforms: {
        uFftTex: { value: this.fftTexture },
        uColor: { value: this.primaryColor },
        uAudioLevel: { value: 0 },
        uTime: { value: 0 },
        uOpacityMult: { value: 1.0 }
      },
      vertexShader: /* glsl */ `
        attribute float aProgress;
        uniform sampler2D uFftTex;
        uniform float uAudioLevel;
        uniform float uTime;
        varying float vAmp;
        void main() {
          // Symmetric 4-quadrant mirror across full 0..2π circle focused on vocal bins (~3%..45%)
          float sym = 1.0 - abs(fract(aProgress * 2.0) * 2.0 - 1.0);
          float fftU = mix(0.03, 0.45, sym);
          float fft = texture2D(uFftTex, vec2(fftU, 0.5)).r;
          vAmp = fft;
          float baseR = 2.18 + 0.032 * sin(aProgress * 12.566 + uTime * 2.4);
          float r = baseR + fft * (0.20 + uAudioLevel * 0.18);
          float angle = aProgress * 6.2831853;
          vec3 p = vec3(cos(angle) * r, sin(angle) * r, (fft - 0.2) * 0.14);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacityMult;
        varying float vAmp;
        void main() {
          gl_FragColor = vec4(mix(uColor, vec3(1.0), vAmp * 0.48), (0.30 + vAmp * 0.56) * uOpacityMult);
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true
    });

    const haloLine = new THREE.LineLoop(this.haloGeom, this.haloMat);
    this.coreFieldGroup.add(haloLine);
  }

  public setUnifiedPalette(pal: UnifiedPalette): void {
    this.targetBgColor.set(pal.bgHex);
    this.targetPrimaryColor.set(pal.primaryHex);
    this.targetCognitionColor.set(pal.cognitionHex);
    this.targetOkColor.set(pal.okHex);
    this.targetFaultColor.set(pal.faultHex);
  }

  public setTheme(themeId: ThemeId): void {
    this.currentTheme = themeId;
    this.setUnifiedPalette(resolveUnifiedPalette(this.currentTheme, this.currentMood));
  }

  public setProjectionActive(_active: boolean): void {
    // Core remains anchored at world (0, 0.12, 0); camera moves around it.
  }

  public setMood(mood: CoreMood): void {
    this.currentMood = mood;
    const profile = MOOD_PROFILES[mood] ?? MOOD_PROFILES.CALM;
    this.targetMoodTurbulence = profile.turbulence;
    this.targetMoodSpinFactor = profile.spinFactor;
    this.setUnifiedPalette(resolveUnifiedPalette(this.currentTheme, this.currentMood));
  }

  public setOrbitalBrake(factor: number): void {
    this.targetOrbitalBrake = Math.max(0.12, Math.min(1.0, factor));
  }

  public setCoreReadoutActive(active: boolean): void {
    this.targetCoreReadoutActive = active ? 1 : 0;
  }

  public setPreSpeakImplosion(level: number): void {
    this.targetImplosion = THREE.MathUtils.clamp(level, 0, 1);
  }

  public setUplinkHandshake(active: boolean): void {
    this.targetUplinkHandshake = active ? 1 : 0;
  }

  public setPodMotionState(hovered: boolean, interactionPaused: boolean): void {
    this.podHovered = hovered;
    this.podInteractionPaused = interactionPaused;
  }

  public setPodReadingLock(locked: boolean): void {
    this.podInteractionPaused = locked;
  }

  public setFocusMode(active: boolean): void {
    this.targetFocusMode = active ? 1 : 0;
  }

  private shortestAngleDelta(from: number, to: number): number {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
  }

  private resolveActiveFocus(): {
    nodeId: OrbitalNodeId;
    podSide: 'left' | 'right';
    zone?: PodZone;
  } | null {
    if (
      this.directorActive &&
      this.directorTarget !== 'IDLE' &&
      this.directorTarget !== 'CORE_SPEAK'
    ) {
      const podSide: 'left' | 'right' = this.directorZone?.startsWith('left') ? 'left' : 'right';
      return {
        nodeId: this.directorTarget,
        podSide,
        zone: this.directorZone ?? undefined
      };
    }
    if (this.manualPodFocus) {
      return {
        nodeId: this.manualPodFocus.nodeId,
        podSide: this.manualPodFocus.dockSide,
        zone: this.manualPodFocus.zone
      };
    }
    return null;
  }

  private syncActiveFocusState(): void {
    const focus = this.resolveActiveFocus();
    const nextKey = focus ? `${focus.nodeId}:${focus.podSide}` : '';
    if (nextKey === this.activeFocusKey) return;
    this.activeFocusKey = nextKey;
    this.focusZoomScale = 1.0;
    this.focusYawOffset = 0;
    this.focusPitchOffset = 0;
    this.hasPrevFocusBeaconAngles = false;
    if (nextKey) {
      this.flightSettled = false;
      this.flightProgress = 0;
      this.needsFlightErrInit = true;
    } else {
      this.flightSettled = true;
      this.flightProgress = 1;
      this.needsFlightErrInit = false;
    }
  }

  public setDirectorTarget(
    target: OrbitalNodeId | 'CORE_SPEAK' | 'IDLE',
    podZone?: PodZone | null
  ): void {
    this.directorTarget = target;
    this.directorActive = target !== 'IDLE';
    this.directorZone = podZone ?? null;
    if (this.directorActive) {
      this.manualPodFocus = null;
    }
    this.syncActiveFocusState();
  }

  public setFastGear(fast: boolean): void {
    const wasFast = this.fastGearActive;
    this.fastGearActive = fast;
    this.targetStateBOverdrive = fast ? 1 : 0;
    if (fast && !wasFast) {
      this.bloomSurge = Math.min(0.14, Math.max(this.bloomSurge, 0.14));
      this.triggerEnergyShockwaveRing(0.55, true, 0.72);
    }
  }

  public triggerCameraSnapFx(
    ndcX: number,
    ndcY: number,
    strength = 0.65,
    fovKickDeg = 11.0,
    shakeMs = 185
  ): void {
    this.snapFovKickDeg = Math.min(4.5, Math.max(this.snapFovKickDeg, fovKickDeg * 0.48));
    this.impactBurst = Math.min(0.38, Math.max(this.impactBurst, strength * 0.62));
    this.bloomSurge = Math.min(0.14, Math.max(this.bloomSurge, strength * 0.24));

    this.shakeDurationSec = THREE.MathUtils.clamp(shakeMs / 1000, 0.14, 0.22);
    this.shakeRemainingSec = this.shakeDurationSec;
    this.shakeAmplitude = 0.036 + strength * 0.038;
    this.shakeSeed = Math.random() * 100;

    this.waveCenterUV.set(
      THREE.MathUtils.clamp(ndcX * 0.5 + 0.5, 0.1, 0.9),
      THREE.MathUtils.clamp(ndcY * 0.5 + 0.5, 0.1, 0.9)
    );
    this.waveProgress = 0.02;
    this.waveStrength = Math.min(0.36, Math.max(this.waveStrength, strength * 0.58));
  }

  public getNodeWorldNdc(nodeId: OrbitalNodeId | 'CORE_SPEAK' | 'IDLE'): { x: number; y: number } {
    if (nodeId === 'CORE_SPEAK' || nodeId === 'IDLE') {
      return { x: 0, y: 0 };
    }
    const beacon = this.orbitalBeacons.find((b) => b.def.id === nodeId);
    if (!beacon) return { x: 0, y: 0 };
    this.coreGroup.updateMatrixWorld();
    beacon.group.getWorldPosition(this.tempProjVec).project(this.camera);
    return {
      x: THREE.MathUtils.clamp(this.tempProjVec.x, -0.95, 0.95),
      y: THREE.MathUtils.clamp(this.tempProjVec.y, -0.95, 0.95)
    };
  }

  public setManualPodFocus(
    nodeId: OrbitalNodeId,
    dockSide: 'left' | 'right',
    zone?: PodZone,
    _preserveInArc = true
  ): void {
    this.manualPodFocus = { nodeId, dockSide, zone };
    this.directorActive = false;
    this.directorTarget = 'IDLE';
    this.directorZone = null;
    this.syncActiveFocusState();
  }

  public resetCameraToDefault(): void {
    this.manualPodFocus = null;
    this.directorActive = false;
    this.directorTarget = 'IDLE';
    this.directorZone = null;
    this.currentHandExploreBlend = 0;
    this.spatialFlightHoldSec = 0;
    this.handSmoother.resetAll();
    this.freePivotTarget.set(0, this.targetCoreY, 0);
    this.lastHandPanX = 0;
    this.lastHandPanY = 0;
    this.standbyAzimuth = this.currentCamAzimuth;
    this.standbyElev = FREE_FLY_BOUNDS.defaultElevation;
    this.targetCameraZ = FREE_FLY_BOUNDS.defaultRadius;
    this.syncActiveFocusState();
  }

  public releaseDirectorControl(): void {
    this.directorActive = false;
    this.directorTarget = 'IDLE';
    this.directorZone = null;
    this.manualPodFocus = null;
    this.freePivotTarget.copy(this.coreGroup.position);
    this.currentFreePivot.copy(this.coreGroup.position);
    this.freePivotVel.set(0, 0, 0);
    this.lastHandPanX = 0;
    this.lastHandPanY = 0;
    this.standbyAzimuth = this.currentCamAzimuth;
    this.standbyElev = clampFreeFlyPitch(this.currentCamElev);
    this.targetCameraZ = THREE.MathUtils.clamp(
      this.currentCamRadius,
      FREE_FLY_BOUNDS.minOrbitRadius,
      FREE_FLY_BOUNDS.maxOrbitRadius
    );
    this.syncActiveFocusState();
  }

  public hasActiveSatelliteFocus(): boolean {
    return this.resolveActiveFocus() !== null;
  }

  public hasManualFocusDisplacement(): boolean {
    return (
      this.isOrbitDragging ||
      Math.abs(this.focusZoomScale - 1.0) > 0.04 ||
      Math.hypot(this.focusYawOffset, this.focusPitchOffset) > 0.04
    );
  }

  public adjustFocusedZoom(deltaY: number): { shouldDismiss: boolean } {
    this.focusZoomScale = THREE.MathUtils.clamp(
      this.focusZoomScale + deltaY * 0.00145,
      0.82,
      2.20
    );
    return { shouldDismiss: this.focusZoomScale >= 1.35 };
  }

  public addFocusedOrbitDelta(dx: number, dy: number): { shouldDismiss: boolean } {
    const yawStep = -dx * 0.0052;
    const pitchStep = dy * 0.0045;
    this.focusYawOffset += yawStep;
    this.focusPitchOffset = THREE.MathUtils.clamp(
      this.focusPitchOffset + pitchStep,
      -0.65,
      0.65
    );
    this.orbitVelYaw = yawStep * 22;
    this.orbitVelPitch = pitchStep * 20;
    return {
      shouldDismiss: Math.hypot(this.focusYawOffset, this.focusPitchOffset * 1.1) >= 0.23
    };
  }

  public shouldReleaseOnOrbitEnd(): boolean {
    return (
      Math.hypot(this.orbitVelYaw, this.orbitVelPitch) >= 1.35 &&
      Math.hypot(this.focusYawOffset, this.focusPitchOffset) >= 0.06
    );
  }

  public releaseFocusToFreeCamera(zoomOutImpulse = 0): void {
    this.directorActive = false;
    this.directorTarget = 'IDLE';
    this.directorZone = null;
    this.manualPodFocus = null;
    this.freePivotTarget.copy(this.coreGroup.position);
    this.currentFreePivot.copy(this.coreGroup.position);
    this.freePivotVel.set(0, 0, 0);
    this.lastHandPanX = 0;
    this.lastHandPanY = 0;
    this.standbyAzimuth = this.currentCamAzimuth;
    this.standbyElev = clampFreeFlyPitch(this.currentCamElev);
    this.targetCameraZ = THREE.MathUtils.clamp(
      this.currentCamRadius + zoomOutImpulse,
      FREE_FLY_BOUNDS.minOrbitRadius,
      FREE_FLY_BOUNDS.maxOrbitRadius
    );
    this.focusZoomScale = 1.0;
    this.focusYawOffset = 0;
    this.focusPitchOffset = 0;
    this.hasPrevFocusBeaconAngles = false;
    this.syncActiveFocusState();
  }

  public getDiagnostics(): {
    exposure: number;
    bloomThreshold: number;
    orbitalBrake: number;
    coreOffsetX: number;
    mood: CoreMood;
    orbitYaw: number;
    orbitPitch: number;
    cameraFov: number;
    rackFocus: number;
    activeSignals: number;
    camPos: [number, number, number];
    camLook: [number, number, number];
  } {
    let activeSignals = 0;
    for (const s of this.signalPool) {
      if (s.active) activeSignals++;
    }
    return {
      exposure: this.renderer?.toneMappingExposure ?? 0.98,
      bloomThreshold: this.post?.getBloomThreshold() ?? 0.68,
      orbitalBrake: Number(this.currentOrbitalBrake.toFixed(2)),
      coreOffsetX: Number(this.coreGroup.position.x.toFixed(2)),
      mood: this.currentMood,
      orbitYaw: Number(this.standbyAzimuth.toFixed(3)),
      orbitPitch: Number(this.standbyElev.toFixed(3)),
      cameraFov: Number(this.camera.fov.toFixed(2)),
      rackFocus: Number(this.currentRackFocus.toFixed(2)),
      activeSignals,
      camPos: [
        Number(this.currentCamPos.x.toFixed(2)),
        Number(this.currentCamPos.y.toFixed(2)),
        Number(this.currentCamPos.z.toFixed(2))
      ],
      camLook: [
        Number(this.currentLookAt.x.toFixed(2)),
        Number(this.currentLookAt.y.toFixed(2)),
        Number(this.currentLookAt.z.toFixed(2))
      ]
    };
  }

  public setState(state: SystemState): void {
    this.targetUplinkHandshake = state === 'UPLINK_INIT' ? 1 : 0;
    switch (state) {
      case 'COGNITION_STREAM':
        this.targetStateValue = 1;
        break;
      case 'SYNTHESIS_STREAM':
        this.targetStateValue = 2;
        break;
      case 'FAULT_RECOVERY':
        this.targetStateValue = 3;
        break;
      default:
        this.targetStateValue = 0;
        break;
    }
  }

  public getHologramPoolCount(): number {
    return this.hologramSystem.getActivePoolCount();
  }

  public morphHologram(params: {
    positions: Float32Array;
    layers: Float32Array;
    mode: Exclude<HologramMode, 'reset'>;
    label: string;
    durationSec?: number;
  }): void {
    this.handSmoother.resetHologramDispersion();
    this.hologramSystem.morphToPointCloud(params);
    this.bloomSurge = Math.min(0.14, Math.max(this.bloomSurge, 0.11));
    this.triggerEnergyShockwaveRing(0.42, true, 0.52);
  }

  public resetHologram(): boolean {
    this.handSmoother.resetHologramDispersion();
    const wasActive = this.hologramSystem.resetToSovereignCore();
    if (wasActive) {
      this.bloomSurge = Math.min(0.12, Math.max(this.bloomSurge, 0.08));
      this.triggerEnergyShockwaveRing(0.32, false, 0.44);
    }
    return wasActive;
  }

  public applyHandGestureFrame(frame: HandGestureFrame): void {
    this.handSmoother.applyGestureFrame(frame, {
      viewLocked: this.handViewLocked,
      hologramActive: this.hologramSystem.isActive(),
      mouseActive: this.isOrbitDragging || this.handMouseBusy
    });
  }

  public setHandViewLocked(locked: boolean): void {
    this.handViewLocked = Boolean(locked);
  }

  public setHandMouseBusy(busy: boolean): void {
    this.handMouseBusy = Boolean(busy);
  }

  public setHandOrbitTimeScale(scale: number): void {
    const safe = Number.isFinite(scale) ? scale : 1.0;
    this.targetHandOrbitTimeScale = THREE.MathUtils.clamp(safe, 0.15, 1.0);
  }

  public setSpatialHandVisual(state: SpatialFlightVisualState | null): void {
    this.spatialHandRig.setVisualState(state);
  }

  public clearSpatialHandVisual(): void {
    this.spatialHandRig.clear();
  }

  public recenterHandStage(): void {
    this.handViewLocked = false;
    this.currentHandExploreBlend = 0;
    this.currentNativeSpatialBlend = 0;
    this.spatialFlightHoldSec = 0;
    this.spatialHandRig.clear();
    this.targetHandOrbitTimeScale = 1.0;
    this.handSmoother.resetAll();
    this.freePivotTarget.set(0, this.targetCoreY, 0);
    this.lastHandPanX = 0;
    this.lastHandPanY = 0;
    this.orbitVelYaw = 0;
    this.orbitVelPitch = 0;
    if (!this.resolveActiveFocus()) {
      this.standbyAzimuth = 0;
      this.standbyElev = FREE_FLY_BOUNDS.defaultElevation;
      this.targetCameraZ = FREE_FLY_BOUNDS.defaultRadius;
    }
  }

  public resetHandControls(): void {
    this.handViewLocked = false;
    this.currentHandExploreBlend = 0;
    this.currentNativeSpatialBlend = 0;
    this.spatialFlightHoldSec = 0;
    this.spatialHandRig.clear();
    this.targetHandOrbitTimeScale = 1.0;
    this.lastHandPanX = 0;
    this.lastHandPanY = 0;
    this.handSmoother.resetAll();
  }

  public applyFreeFlyDelta(params: {
    yawDelta?: number;
    pitchDelta?: number;
    logZoomDelta?: number;
    dollyDelta?: number;
    panRight?: number;
    panUp?: number;
  }): void {
    if (this.resolveActiveFocus() || (this.directorActive && this.directorTarget === 'CORE_SPEAK')) {
      return;
    }
    let applied = false;
    if (params.yawDelta && Number.isFinite(params.yawDelta)) {
      this.standbyAzimuth += params.yawDelta;
      applied = true;
    }
    if (params.pitchDelta && Number.isFinite(params.pitchDelta)) {
      this.standbyElev = clampFreeFlyPitch(this.standbyElev + params.pitchDelta);
      applied = true;
    }
    const logDollyDelta =
      params.logZoomDelta && Number.isFinite(params.logZoomDelta)
        ? computeLogDollyDistanceDelta(this.targetCameraZ, params.logZoomDelta)
        : 0;
    const linearDollyDelta =
      params.dollyDelta && Number.isFinite(params.dollyDelta) ? params.dollyDelta : 0;
    const totalDollyDelta = logDollyDelta + linearDollyDelta;
    if (totalDollyDelta !== 0 && Number.isFinite(totalDollyDelta)) {
      const res = applyDollyThroughStep(
        {
          pivot: this.freePivotTarget,
          radius: this.targetCameraZ,
          azimuth: this.standbyAzimuth,
          elevation: this.standbyElev
        },
        totalDollyDelta,
        this.coreGroup.position
      );
      this.freePivotTarget.set(res.pivot.x, res.pivot.y, res.pivot.z);
      this.targetCameraZ = res.radius;
      applied = true;
    }
    if (
      (params.panRight && Number.isFinite(params.panRight)) ||
      (params.panUp && Number.isFinite(params.panUp))
    ) {
      const nextPivot = applyFreeFlyPan(
        this.freePivotTarget,
        this.standbyAzimuth,
        this.standbyElev,
        params.panRight ?? 0,
        params.panUp ?? 0,
        this.coreGroup.position
      );
      this.freePivotTarget.set(nextPivot.x, nextPivot.y, nextPivot.z);
      applied = true;
    }
    if (applied) {
      this.spatialFlightHoldSec = 0.22;
      if (!this.isOrbitDragging) {
        this.currentNativeSpatialBlend = Math.max(this.currentNativeSpatialBlend, 0.85);
      }
    }
  }

  public getCameraCoreDistance(): number {
    return this.currentCamPos.distanceTo(this.coreGroup.position);
  }

  public isCameraInsideStructure(): boolean {
    return this.getCameraCoreDistance() < FREE_FLY_BOUNDS.interiorSpinHaltRadius;
  }

  public getHologramDiagnostics(): HologramDiagnosticsSnapshot {
    return this.hologramSystem.getDiagnostics();
  }

  public setGfxMode(mode: GfxMode): void {
    this.gfxMode = mode;
    this.particleGeom.setDrawRange(0, mode === 'ECO' ? ECO_PARTICLES : MAX_PARTICLES);
    this.worldDustGeom.setDrawRange(0, mode === 'ECO' ? WORLD_DUST_ECO : WORLD_DUST_MAX);
    this.hologramSystem.setGfxMode(mode, this.getDprLimit());
    if (this.renderer) {
      const dpr = this.getDprLimit();
      this.renderer.setPixelRatio(dpr);
      (this.particleMat.uniforms.uPixelRatio.value as number) = dpr;
      (this.worldDustMat.uniforms.uPixelRatio.value as number) = dpr;
      for (const s of this.signalPool) {
        (s.headMat.uniforms.uPixelRatio.value as number) = dpr;
      }
      this.resize(window.innerWidth, window.innerHeight);
    }
  }

  public setPointerScreen(clientX: number, clientY: number): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.pointerNDC.set((clientX / w) * 2 - 1, -(clientY / h) * 2 + 1);
  }

  public triggerShockwave(clientX: number, clientY: number): void {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const ndc = new THREE.Vector2((clientX / w) * 2 - 1, -(clientY / h) * 2 + 1);

    this.camera.getWorldDirection(this.tempVecA);
    this.hitPlane.setFromNormalAndCoplanarPoint(this.tempVecA.negate(), this.coreGroup.position);
    this.raycaster.setFromCamera(ndc, this.camera);
    const target = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.hitPlane, target)) {
      this.shockwaveOrigin.copy(target);
    } else {
      this.shockwaveOrigin.set(0, 0, 0);
    }

    this.shockwaveTime = 0.001;
    this.waveCenterUV.set(clientX / w, 1 - clientY / h);
    this.waveProgress = 0;
    this.waveStrength = 1;
  }

  public hitTestCore(
    clientX: number,
    clientY: number,
    tightPodMode = false
  ): { hit: boolean; coreX: number; coreY: number; coreRadiusPx: number } {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this.coreGroup.updateMatrixWorld();
    this.camera.updateMatrixWorld();

    this.hitTestCenter.set(0, 0, 0).applyMatrix4(this.coreGroup.matrixWorld);
    this.tempViewVec.copy(this.hitTestCenter).applyMatrix4(this.camera.matrixWorldInverse);
    const rawCoreViewZ = -this.tempViewVec.z;
    if (rawCoreViewZ <= 0.05) {
      return { hit: false, coreX: w * 0.5, coreY: h * 0.5, coreRadiusPx: 64 };
    }
    const coreViewZ = Math.max(0.25, rawCoreViewZ);

    this.tempProjVec.copy(this.hitTestCenter).project(this.camera);
    const coreX = (this.tempProjVec.x * 0.5 + 0.5) * w;
    const coreY = (-this.tempProjVec.y * 0.5 + 0.5) * h;

    const halfFocalPx =
      (0.5 * h) / Math.max(0.05, Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)));
    const worldHitRadius = tightPodMode
      ? CORE_KINETIC_BOUNDS.innerCoreHitRadius
      : CORE_KINETIC_BOUNDS.fullCoreHitRadius;
    const rawRadiusPx = (halfFocalPx * worldHitRadius) / coreViewZ;
    const maxScreenRadiusPx = tightPodMode
      ? Math.min(h * 0.25, 220)
      : Math.min(h * 0.44, 410);
    const coreRadiusPx = Math.max(48, Math.min(rawRadiusPx, maxScreenRadiusPx));

    this.hitTestNdc.set((clientX / w) * 2 - 1, -(clientY / h) * 2 + 1);
    this.raycaster.setFromCamera(this.hitTestNdc, this.camera);
    this.hitTestSphere.center.copy(this.hitTestCenter);
    this.hitTestSphere.radius = worldHitRadius;

    const rayHit =
      this.raycaster.ray.intersectSphere(this.hitTestSphere, this.hitTestPoint) !== null;
    const screenDist = Math.hypot(clientX - coreX, clientY - coreY);
    const screenHit = screenDist <= coreRadiusPx;

    const hit = tightPodMode
      ? rayHit && screenHit
      : screenHit || (rayHit && screenDist <= maxScreenRadiusPx * 1.05);
    return { hit, coreX, coreY, coreRadiusPx };
  }

  public setCoreKineticFrame(frame: CoreKineticFrame): void {
    this.kineticFrame = frame;
  }

  public triggerKineticImpact(
    kind: 'brake' | 'tap' | 'sonar' | 'overcharge_release',
    intensity = 1.0
  ): void {
    const clampedInt = THREE.MathUtils.clamp(intensity, 0.2, 1.4);
    if (kind === 'brake') {
      this.shakeDurationSec = 0.145;
      this.shakeRemainingSec = 0.145;
      this.shakeAmplitude = 0.018 + clampedInt * 0.022;
      this.shakeSeed = Math.random() * 100;
      this.bloomSurge = Math.min(0.12, Math.max(this.bloomSurge, 0.08 + clampedInt * 0.04));
      this.triggerEnergyShockwaveRing(0.34, false, 0.44);
      return;
    }
    if (kind === 'tap') {
      this.triggerEnergyShockwaveRing(0.26, false, 0.36);
      this.bloomSurge = Math.min(0.07, Math.max(this.bloomSurge, 0.05 + clampedInt * 0.02));
      return;
    }
    if (kind === 'sonar') {
      this.triggerEnergyShockwaveRing(0.42, true, 0.52);
      this.bloomSurge = Math.min(0.10, Math.max(this.bloomSurge, 0.07 + clampedInt * 0.03));
      this.shockwaveOrigin.set(0, 0, 0);
      this.shockwaveTime = 0.001;
      return;
    }
    this.shakeDurationSec = 0.19;
    this.shakeRemainingSec = 0.19;
    this.shakeAmplitude = 0.028 + clampedInt * 0.032;
    this.shakeSeed = Math.random() * 100;
  }

  public triggerKeystrokeImpulse(): void {
    this.keystrokeImpulse = Math.min(1, this.keystrokeImpulse + 0.38);
  }

  public triggerPhaseLock(): void {
    this.targetImplosion = 0;
    this.currentImplosion = 0;
    this.speakTransitionFx = 0.9;
    this.triggerEnergyShockwaveRing(0.48, true, 0.65);
  }

  public setTokenVelocity(tokPerSec: number): void {
    this.tokenVelocity = Math.min(2.2, tokPerSec / 60);
  }

  public beginOrbitDrag(): void {
    this.isOrbitDragging = true;
    this.spatialFlightHoldSec = 0;
    this.currentNativeSpatialBlend = 0;
    this.spatialHandRig.clear();
  }

  public addOrbitDelta(dx: number, dy: number): void {
    const yawStep = -dx * 0.0065;
    const pitchStep = dy * 0.0055;
    this.standbyAzimuth += yawStep;
    this.standbyElev = clampFreeFlyPitch(this.standbyElev + pitchStep);
    this.orbitVelYaw = yawStep * 24;
    this.orbitVelPitch = pitchStep * 22;
  }

  public endOrbitDrag(): void {
    this.isOrbitDragging = false;
  }

  public adjustZoom(deltaY: number): void {
    const scaledDelta = deltaY * 0.0032 * Math.max(0.42, this.targetCameraZ / 3.2);
    const res = applyDollyThroughStep(
      {
        pivot: this.freePivotTarget,
        radius: this.targetCameraZ,
        azimuth: this.standbyAzimuth,
        elevation: this.standbyElev
      },
      scaledDelta,
      this.coreGroup.position
    );
    this.freePivotTarget.set(res.pivot.x, res.pivot.y, res.pivot.z);
    this.targetCameraZ = res.radius;
  }

  public getZoomRatio(): number {
    const distRatio =
      FREE_FLY_BOUNDS.defaultRadius /
      Math.max(0.25, this.currentCamPos.distanceTo(this.coreGroup.position));
    const fovRatio =
      Math.tan(THREE.MathUtils.degToRad(26.0)) /
      Math.max(0.12, Math.tan(THREE.MathUtils.degToRad(this.currentFov * 0.5)));
    return distRatio * fovRatio;
  }

  public setOverchargeTarget(val: number): void {
    this.targetOvercharge = Math.max(0, Math.min(1, val));
  }

  public getOverchargeLevel(): number {
    return this.currentOvercharge;
  }

  public triggerOverchargeBurst(clientX: number, clientY: number): void {
    this.targetOvercharge = 0;
    this.phaseLockImpulse = 1.35;
    this.triggerEnergyShockwaveRing(0.58, true, 0.75);
    this.triggerShockwave(clientX, clientY);
    this.waveStrength = 0.52;
    this.impactBurst = 0.42;
    this.bloomSurge = 0.22;
  }

  public triggerBootIgnition(): void {
    this.bootProgress = 0;
    this.triggerEnergyShockwaveRing(0.56, true, 0.72);
  }

  public feedVocalDynamics(pulse: number, formant: number, breath = 0): void {
    this.vocalPulse = pulse;
    this.vocalFormant = formant;
    this.vocalBreath = breath;
  }

  public setSignatureSeed(sig: string | undefined): void {
    if (!sig) {
      this.sigSeedOffsets = [0, 0, 0];
      return;
    }
    let h = 2166136261;
    const len = Math.min(sig.length, 256);
    for (let i = 0; i < len; i++) {
      h ^= sig.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    this.sigSeedOffsets = [
      (((h & 0xff) / 255) - 0.5) * 0.45,
      ((((h >> 8) & 0xff) / 255) - 0.5) * 0.45,
      ((((h >> 16) & 0xff) / 255) - 0.5) * 0.45
    ];
  }

  public projectCallouts(width: number, height: number): CoreProjectionSnapshot {
    this.coreGroup.updateMatrixWorld();
    this.camera.updateMatrixWorld();

    this.tempCenterVec.set(0, 0, 0).applyMatrix4(this.coreGroup.matrixWorld);
    const coreCamDist = Math.max(0.15, this.camera.position.distanceTo(this.tempCenterVec));
    this.tempViewVec.copy(this.tempCenterVec).applyMatrix4(this.camera.matrixWorldInverse);
    const rawCoreViewZ = -this.tempViewVec.z;
    const coreDepthScale = THREE.MathUtils.clamp(5.15 / Math.max(0.5, coreCamDist), 0.68, 1.55);
    this.tempCenterVec.project(this.camera);
    const coreGuard = computeBehindCameraCoreGuard(
      rawCoreViewZ,
      this.tempCenterVec.x,
      this.tempCenterVec.y,
      width,
      height
    );
    const coreX = coreGuard.coreX;
    const coreY = coreGuard.coreY;
    const coreViewZ = coreGuard.coreViewZSafe;
    const coreBehind = coreGuard.coreBehind;

    const halfFocalPx =
      (0.5 * height) / Math.max(0.05, Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)));
    const heartRadiusPx = Math.max(36, Math.min(height * 0.45, (halfFocalPx * 0.62) / coreViewZ));
    const coreRadiusPx = Math.max(64, Math.min(height * 0.6, (halfFocalPx * 1.45) / coreViewZ));
    const silhouetteRadiusPx = heartRadiusPx;

    const callouts: ProjectedCallout[] = this.orbitalBeacons.map((beacon) => {
      beacon.group.getWorldPosition(this.tempProjVec);
      beacon.worldPos.copy(this.tempProjVec);
      const worldX = this.tempProjVec.x;
      const worldY = this.tempProjVec.y;
      const worldZ = this.tempProjVec.z;
      const camDist = Math.max(0.15, this.camera.position.distanceTo(this.tempProjVec));
      this.tempViewVec.copy(this.tempProjVec).applyMatrix4(this.camera.matrixWorldInverse);
      const rawBeaconViewZ = -this.tempViewVec.z;
      const viewZ = Math.max(0.25, rawBeaconViewZ);
      const depthNorm = THREE.MathUtils.clamp(
        (coreViewZ - viewZ) / Math.max(0.5, beacon.def.radius),
        -1,
        1
      );
      const frontHemisphere = coreBehind ? rawBeaconViewZ > this.camera.near : viewZ <= coreViewZ + 0.08;
      const frontBiasWeight = THREE.MathUtils.clamp((depthNorm + 1) * 0.5, 0, 1);
      const depthScale = THREE.MathUtils.clamp(4.6 / viewZ, 0.66, 1.08);

      this.tempProjVec.project(this.camera);
      const ndcX = this.tempProjVec.x;
      const ndcY = this.tempProjVec.y;
      const px = (ndcX * 0.5 + 0.5) * width;
      const py = (-ndcY * 0.5 + 0.5) * height;
      const behind = rawBeaconViewZ <= this.camera.near || this.tempProjVec.z > 1;

      const isBehindDepth = !coreBehind && viewZ > coreViewZ + 0.10;
      const distToCoreCenterPx = Math.hypot(px - coreX, py - coreY);
      const radialCoverage = isBehindDepth
        ? THREE.MathUtils.clamp(1 - distToCoreCenterPx / silhouetteRadiusPx, 0, 1)
        : 0;
      const hemisphereFade = isBehindDepth
        ? THREE.MathUtils.clamp((viewZ - coreViewZ) / 2.15, 0, 0.65)
        : 0;
      const occlusion = THREE.MathUtils.clamp(Math.max(radialCoverage, hemisphereFade), 0, 1);
      const behindCore = !coreBehind && isBehindDepth && radialCoverage > 0.12;

      return {
        id: beacon.def.id,
        label: beacon.def.label,
        x: px,
        y: py,
        ndcX,
        ndcY,
        worldX,
        worldY,
        worldZ,
        viewZ,
        depthNorm,
        frontHemisphere,
        frontBiasWeight,
        behind,
        behindCore,
        occlusion,
        camDist,
        depthScale
      };
    });

    const activeFocus = this.resolveActiveFocus();

    return {
      coreX,
      coreY,
      coreRadiusPx,
      coreCamDist,
      coreViewZ,
      heartRadiusPx,
      coreDepthScale,
      coreRotX: this.coreGroup.rotation.x,
      coreRotY: this.coreGroup.rotation.y,
      camAzimuthRad: this.currentCamAzimuth,
      camElevRad: this.currentCamElev,
      cameraFlightProgress: this.flightProgress,
      cameraSettled: this.flightSettled,
      focusedNodeId: activeFocus?.nodeId ?? null,
      callouts
    };
  }

  public feedFftBins(bins: Uint8Array, audioLevel: number): void {
    const len = Math.min(bins.length, this.fftData.length);
    for (let i = 0; i < len; i++) {
      this.fftData[i] = bins[i];
    }
    this.fftTexture.needsUpdate = true;
    this.audioLevel = audioLevel;
  }

  public resize(width: number, height: number): void {
    if (!this.renderer) return;
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    const dpr = this.getDprLimit();
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.post?.setSize(w, h, dpr);
    (this.particleMat.uniforms.uPixelRatio.value as number) = dpr;
    (this.worldDustMat.uniforms.uPixelRatio.value as number) = dpr;
    this.hologramSystem.setPixelRatio(dpr);
    for (const s of this.signalPool) {
      (s.headMat.uniforms.uPixelRatio.value as number) = dpr;
    }
  }

  public updateAndRender(dt: number): void {
    if (!this.active || !this.renderer || this.contextLost) return;

    const clampedDt = Math.min(dt, 0.05);
    this.elapsedTime += clampedDt;

    const lerpRate = 1 - Math.exp(-8.5 * clampedDt);
    const colorRate = 1 - Math.exp(-7 * clampedDt);

    this.smoothPointerNDC.lerp(this.pointerNDC, lerpRate);
    this.camera.getWorldDirection(this.tempVecA);
    this.hitPlane.setFromNormalAndCoplanarPoint(this.tempVecA.negate(), this.coreGroup.position);
    this.raycaster.setFromCamera(this.smoothPointerNDC, this.camera);
    this.raycaster.ray.intersectPlane(this.hitPlane, this.pointer3D);

    this.currentStateValue += (this.targetStateValue - this.currentStateValue) * lerpRate;
    this.keystrokeImpulse *= Math.exp(-10 * clampedDt);
    this.phaseLockImpulse *= Math.exp(-5.5 * clampedDt);
    this.speakTransitionFx *= Math.exp(-2.8 * clampedDt);
    this.snapFovKickDeg *= Math.exp(-14 * clampedDt);
    this.impactBurst *= Math.exp(-12 * clampedDt);
    this.bloomSurge *= Math.exp(-7.5 * clampedDt);

    this.currentStateBOverdrive +=
      (this.targetStateBOverdrive - this.currentStateBOverdrive) * (1 - Math.exp(-7.5 * clampedDt));
    this.currentImplosion +=
      (this.targetImplosion - this.currentImplosion) * (1 - Math.exp(-16 * clampedDt));
    this.currentUplinkHandshake +=
      (this.targetUplinkHandshake - this.currentUplinkHandshake) * (1 - Math.exp(-5.2 * clampedDt));
    this.currentFocusMode +=
      (this.targetFocusMode - this.currentFocusMode) * (1 - Math.exp(-7.5 * clampedDt));

    const ocRate =
      this.targetOvercharge > this.currentOvercharge
        ? 1 - Math.exp(-2.8 * clampedDt)
        : 1 - Math.exp(-9 * clampedDt);
    this.currentOvercharge += (this.targetOvercharge - this.currentOvercharge) * ocRate;
    this.currentCoreReadoutActive +=
      (this.targetCoreReadoutActive - this.currentCoreReadoutActive) * lerpRate;

    if (this.bootProgress < 1) {
      this.bootProgress = Math.min(1, this.bootProgress + clampedDt / 1.35);
    }
    const bootEase = 1 - Math.pow(1 - this.bootProgress, 3);
    const bootScale = 0.04 + 0.96 * bootEase;

    if (this.shockwaveTime < 2.0) {
      this.shockwaveTime += clampedDt;
    }
    if (this.waveStrength > 0.001) {
      this.waveProgress += clampedDt * 1.55;
      this.waveStrength *= Math.exp(-3.8 * clampedDt);
    } else {
      this.waveStrength = 0;
    }

    // Unified Palette Interpolation
    const kf = this.kineticFrame;
    this.bgColor.lerp(this.targetBgColor, colorRate);
    this.primaryColor.lerp(this.targetPrimaryColor, colorRate);
    this.cognitionColor.lerp(this.targetCognitionColor, colorRate);
    this.okColor.lerp(this.targetOkColor, colorRate);
    this.faultColor.lerp(this.targetFaultColor, colorRate);
    (this.worldDustMat.uniforms.uColorPrimary.value as THREE.Color).copy(this.primaryColor);
    (this.worldDustMat.uniforms.uSonarRadius.value as number) = kf ? kf.sonarRadius : 0;
    (this.worldDustMat.uniforms.uSonarStrength.value as number) =
      kf && kf.sonarActive ? kf.sonarStrength : 0;
    this.worldDatumMat.color.copy(this.bgColor).lerp(this.primaryColor, 0.65);
    if (this.currentTheme === 'DOOMSDAY') {
      this.worldDatumMat.color.lerp(this.doomsdayBronzeColor, 0.42);
    }
    const datumRackCalm = Math.max(this.currentRackFocus, this.currentFocusMode * 0.82);
    this.worldDatumMat.opacity =
      0.052 + (kf ? kf.datumEcho : 0) * 0.22 * (1 - datumRackCalm * 0.45);

    this.currentMoodTurbulence += (this.targetMoodTurbulence - this.currentMoodTurbulence) * colorRate;
    this.currentMoodSpinFactor += (this.targetMoodSpinFactor - this.currentMoodSpinFactor) * colorRate;
    this.currentOrbitalBrake += (this.targetOrbitalBrake - this.currentOrbitalBrake) * lerpRate;
    this.currentPodHoverBlend +=
      ((this.podHovered ? 1 : 0) - this.currentPodHoverBlend) * (1 - Math.exp(-10 * clampedDt));
    const pauseRate = this.podInteractionPaused
      ? 1 - Math.exp(-14 * clampedDt)
      : 1 - Math.exp(-6.5 * clampedDt);
    this.currentPodPauseBlend +=
      ((this.podInteractionPaused ? 1 : 0) - this.currentPodPauseBlend) * pauseRate;
    const parallaxGate =
      (1 - 0.55 * this.currentPodHoverBlend) * (1 - this.currentPodPauseBlend);
    const effectivePtrX = this.smoothPointerNDC.x * parallaxGate;
    const effectivePtrY = this.smoothPointerNDC.y * parallaxGate;

    // 1. Anchor Core at World (0, 0.12, 0) & Advance Continuous Natural 3D Orbits
    this.coreGroup.position.set(0, this.targetCoreY, 0);
    this.coreGroup.rotation.set(0, 0, 0);

    const overdriveOrbitBoost = 1 + this.currentStateBOverdrive * 0.45;
    const uplinkOrbitBoost = 1 + this.currentUplinkHandshake * 0.35;
    const hoverOrbitMult = 1 - 0.55 * this.currentPodHoverBlend;
    const pauseOrbitMult = 1 - 0.72 * this.currentPodPauseBlend;
    const dilationTarget =
      this.isOrbitDragging || this.handMouseBusy ? 1.0 : this.targetHandOrbitTimeScale;
    const dilationRate =
      dilationTarget < this.currentHandOrbitTimeScale
        ? 1 - Math.exp(-12 * clampedDt)
        : 1 - Math.exp(-6.5 * clampedDt);
    this.currentHandOrbitTimeScale +=
      (dilationTarget - this.currentHandOrbitTimeScale) * dilationRate;
    const orbitSpeed =
      0.145 *
      this.currentMoodSpinFactor *
      this.currentOrbitalBrake *
      hoverOrbitMult *
      pauseOrbitMult *
      this.currentHandOrbitTimeScale *
      overdriveOrbitBoost *
      uplinkOrbitBoost;
    this.orbitalBasePhase += clampedDt * orbitSpeed;

    for (const beacon of this.orbitalBeacons) {
      const libOffset =
        Math.sin(this.elapsedTime * beacon.def.libFreq + beacon.def.libPhase) * 0.11;
      const orbitalAngle = this.orbitalBasePhase + beacon.def.slotAngle + libOffset;
      beacon.phase = orbitalAngle;
      this.tempVecA
        .set(
          Math.cos(orbitalAngle) * beacon.def.radius,
          0,
          Math.sin(orbitalAngle) * beacon.def.radius
        )
        .applyQuaternion(beacon.orbitQuat);
      beacon.group.position.copy(this.tempVecA);
    }

    const activeFocus = this.resolveActiveFocus();
    const focusBeacon = activeFocus
      ? this.orbitalBeacons.find((b) => b.def.id === activeFocus.nodeId) ?? null
      : null;

    const handMotion = this.handSmoother.tick(clampedDt, {
      viewLocked: this.handViewLocked,
      mouseActive: this.isOrbitDragging || this.handMouseBusy
    });

    // Subtle magnetic lean on inner core field toward active satellite (or damped kinetic tilt in standby)
    let targetFieldRotX = 0;
    let targetFieldRotY = 0;
    let targetFieldRotZ = 0;
    if (focusBeacon) {
      const len = Math.max(0.5, focusBeacon.group.position.length());
      const dx = focusBeacon.group.position.x / len;
      const dy = focusBeacon.group.position.y / len;
      targetFieldRotY = dx * 0.08;
      targetFieldRotX = -dy * 0.075;
      targetFieldRotZ = -dx * 0.045;
    } else if (kf) {
      targetFieldRotX = kf.tiltPhaseX * 0.20;
      targetFieldRotY = kf.tiltPhaseY * 0.20;
      targetFieldRotZ = -kf.tiltPhaseY * 0.08;
    }
    if (!focusBeacon && !this.isOrbitDragging && !this.handMouseBusy && !this.handViewLocked) {
      targetFieldRotX += handMotion.fieldTiltX;
      targetFieldRotY += handMotion.fieldTiltY;
      targetFieldRotZ -= handMotion.fieldTiltY * 0.35;
    }
    const fieldLeanRate = 1 - Math.exp(-6.5 * clampedDt);
    this.coreFieldGroup.rotation.x += (targetFieldRotX - this.coreFieldGroup.rotation.x) * fieldLeanRate;
    this.coreFieldGroup.rotation.y += (targetFieldRotY - this.coreFieldGroup.rotation.y) * fieldLeanRate;
    this.coreFieldGroup.rotation.z += (targetFieldRotZ - this.coreFieldGroup.rotation.z) * fieldLeanRate;
    this.coreFieldGroup.scale.setScalar(THREE.MathUtils.lerp(1.0, 0.78, this.currentFocusMode));
    this.coreFieldGroup.position.set(0, 0.08 * this.currentFocusMode, 0);

    this.coreGroup.updateMatrixWorld();

    // 2. Over-the-Shoulder 3D Camera Flight Around Core Center (or Movable-Pivot Free-Fly)
    const isCog = Math.max(0, 1 - Math.abs(this.currentStateValue - 1));
    const zoomScale = this.targetCameraZ / 5.15;
    const isFreeCamera = !focusBeacon && !(this.directorActive && this.directorTarget === 'CORE_SPEAK');
    const coreOriginNow = this.coreGroup.position;
    const prevCamCoreDist = this.currentCamPos.distanceTo(coreOriginNow);
    const pivotOffsetSq = this.freePivotTarget.distanceToSquared(coreOriginNow);

    this.spatialFlightHoldSec = Math.max(0, this.spatialFlightHoldSec - clampedDt);
    const nativeSpatialActive =
      isFreeCamera &&
      !this.isOrbitDragging &&
      !this.handMouseBusy &&
      !this.handViewLocked &&
      this.spatialFlightHoldSec > 0;
    const targetNativeSpatialBlend = nativeSpatialActive ? 1 : 0;
    const nativeBlendRate =
      targetNativeSpatialBlend > this.currentNativeSpatialBlend
        ? 1 - Math.exp(-42 * clampedDt)
        : 1 - Math.exp(-6.0 * clampedDt);
    this.currentNativeSpatialBlend +=
      (targetNativeSpatialBlend - this.currentNativeSpatialBlend) * nativeBlendRate;
    if (this.currentNativeSpatialBlend < 0.002 && targetNativeSpatialBlend === 0) {
      this.currentNativeSpatialBlend = 0;
    }

    const handDirectExplore =
      isFreeCamera &&
      !this.isOrbitDragging &&
      !this.handMouseBusy &&
      !this.handViewLocked &&
      (handMotion.directExploreActive || this.spatialFlightHoldSec > 0);

    const targetHandExploreBlend = handDirectExplore ? 1 : 0;
    const exploreBlendRate =
      targetHandExploreBlend > this.currentHandExploreBlend
        ? 1 - Math.exp(-20 * clampedDt)
        : 1 - Math.exp(-5.5 * clampedDt);
    this.currentHandExploreBlend +=
      (targetHandExploreBlend - this.currentHandExploreBlend) * exploreBlendRate;
    if (this.currentHandExploreBlend < 0.002 && targetHandExploreBlend === 0) {
      this.currentHandExploreBlend = 0;
    }

    if (!this.isOrbitDragging) {
      if (isFreeCamera) {
        this.standbyAzimuth += this.orbitVelYaw * clampedDt;
        const shouldIdleOrbit =
          !this.handViewLocked &&
          !handDirectExplore &&
          Math.abs(this.orbitVelYaw) < 0.02 &&
          prevCamCoreDist >= 2.6 &&
          pivotOffsetSq < 0.0025;
        if (shouldIdleOrbit) {
          this.standbyAzimuth += 0.020 * clampedDt;
        }
        this.standbyElev = clampFreeFlyPitch(this.standbyElev + this.orbitVelPitch * clampedDt);
        if (!this.handMouseBusy && !this.handViewLocked) {
          // Always orbit the camera directly (including inside active 26k holograms)
          this.standbyAzimuth -= handMotion.orbitYawStep;
          this.standbyElev = clampFreeFlyPitch(this.standbyElev + handMotion.orbitPitchStep);

          if (Math.abs(handMotion.cameraLogZoomStep) > 0.00005) {
            const dollyDelta = computeLogDollyDistanceDelta(
              this.targetCameraZ,
              handMotion.cameraLogZoomStep
            );
            const res = applyDollyThroughStep(
              {
                pivot: this.freePivotTarget,
                radius: this.targetCameraZ,
                azimuth: this.standbyAzimuth,
                elevation: this.standbyElev
              },
              dollyDelta,
              coreOriginNow
            );
            this.freePivotTarget.set(res.pivot.x, res.pivot.y, res.pivot.z);
            this.targetCameraZ = res.radius;
          }
        }
      }
      const velDamp = Math.exp(-3.6 * clampedDt);
      this.orbitVelYaw *= velDamp;
      this.orbitVelPitch *= velDamp;
    }

    const freeParallaxScale =
      isFreeCamera && (prevCamCoreDist < 2.2 || pivotOffsetSq >= 0.0025) ? 0.15 : 1.0;
    let desiredAzimuth = this.standbyAzimuth + effectivePtrX * 0.022 * freeParallaxScale;
    let desiredElev = clampFreeFlyPitch(
      this.standbyElev +
        (Math.cos(this.elapsedTime * 0.21) * 0.012 - effectivePtrY * 0.016) * freeParallaxScale
    );
    let desiredRadius = THREE.MathUtils.clamp(
      this.targetCameraZ,
      FREE_FLY_BOUNDS.minOrbitRadius,
      FREE_FLY_BOUNDS.maxOrbitRadius
    );
    let smoothPosTime = THREE.MathUtils.lerp(
      THREE.MathUtils.lerp(0.28, 0.055, this.currentHandExploreBlend),
      0.008,
      this.currentNativeSpatialBlend
    );

    let focusRawAz = this.currentCamAzimuth;
    let focusDesElev = this.currentCamElev;
    let focusDesBaseRadius = desiredRadius;
    let settledFocusFov = 28.0;
    let targetFocusAz = this.currentCamAzimuth;
    let targetFocusElev = this.currentCamElev;

    if (this.directorActive && this.directorTarget === 'CORE_SPEAK') {
      desiredAzimuth = this.standbyAzimuth + effectivePtrX * 0.012;
      desiredElev = 0.06 - effectivePtrY * 0.012;
      desiredRadius = 4.18 * THREE.MathUtils.clamp(zoomScale, 0.85, 1.25);
      this.desiredLookAt.copy(this.coreGroup.position);
      this.targetFov = 48.5;
      smoothPosTime = 0.30;
    } else if (activeFocus && focusBeacon) {
      if (!this.isOrbitDragging) {
        const peekRelax = Math.exp(-4.2 * clampedDt);
        this.focusYawOffset *= peekRelax;
        this.focusPitchOffset *= peekRelax;
      }

      focusBeacon.group.getWorldPosition(this.tempVecA);
      this.tempVecC.copy(this.tempVecA).sub(this.coreGroup.position);
      const satRadiusNow = Math.max(0.5, this.tempVecC.length());
      const satAzNow = Math.atan2(this.tempVecC.x, this.tempVecC.z);
      const satElevNow = Math.asin(
        THREE.MathUtils.clamp(this.tempVecC.y / satRadiusNow, -0.95, 0.95)
      );
      if (this.hasPrevFocusBeaconAngles) {
        const dSatAz = this.shortestAngleDelta(this.prevFocusBeaconAz, satAzNow);
        const dSatElev = satElevNow - this.prevFocusBeaconElev;
        const coOrbitCarry = THREE.MathUtils.smoothstep(this.flightProgress, 0.72, 1.0);
        this.currentCamAzimuth += dSatAz * coOrbitCarry;
        this.currentCamElev = THREE.MathUtils.clamp(
          this.currentCamElev + dSatElev * coOrbitCarry,
          -1.12,
          1.12
        );
      }
      this.prevFocusBeaconAz = satAzNow;
      this.prevFocusBeaconElev = satElevNow;
      this.hasPrevFocusBeaconAngles = true;

      this.tempBasisR.copy(this.tempVecA).sub(this.coreGroup.position);
      if (this.tempBasisR.lengthSq() < 1e-6) {
        this.tempBasisR.set(0, 0, 1);
      } else {
        this.tempBasisR.normalize();
      }
      this.tempBasisT.set(0, 1, 0).cross(this.tempBasisR);
      if (this.tempBasisT.lengthSq() < 1e-6) {
        this.tempBasisT.set(1, 0, 0);
      } else {
        this.tempBasisT.normalize();
      }
      this.tempBasisN.copy(this.tempBasisR).cross(this.tempBasisT).normalize();

      const satSideSign = activeFocus.podSide === 'left' ? 1 : -1;
      const isMobile = window.innerWidth <= 820;

      if (!isMobile) {
        const aspectComp = THREE.MathUtils.clamp(this.camera.aspect / 1.72, 0.80, 1.08);
        const focusZoom = this.focusZoomScale;
        settledFocusFov = THREE.MathUtils.clamp(28.0 + (focusZoom - 1.0) * 18.0, 25.5, 42.0);
        const dBack = 0.41 * focusZoom;
        const dLat = 0.160 * aspectComp * focusZoom;
        const dLookLat = 0.125 * aspectComp;
        const isLowerZone = Boolean(activeFocus.zone?.endsWith('lower'));
        const satDeltaY = this.tempVecA.y - this.coreGroup.position.y;

        this.tempFocusLookAt
          .copy(this.coreGroup.position)
          .addScaledVector(this.tempBasisT, satSideSign * dLookLat);
        this.tempFocusLookAt.y += satDeltaY * 0.36 + (isLowerZone ? -0.035 : 0.035);

        this.tempFocusCamPos
          .copy(this.tempVecA)
          .addScaledVector(this.tempBasisR, dBack)
          .addScaledVector(this.tempBasisT, -satSideSign * (dLat - effectivePtrX * 0.018));

        // Analytically align camera Y so macro foreground satellite rides level with the floating Pod
        const bandTargetNdcY = isLowerZone ? -0.04 : 0.06;
        const orbitNdcBreath = THREE.MathUtils.clamp(satDeltaY * 0.055, -0.055, 0.055);
        const targetSatNdcY = bandTargetNdcY + orbitNdcBreath - effectivePtrY * 0.018;

        this.tempVecD.copy(this.tempFocusLookAt).sub(this.tempFocusCamPos);
        const lookDist = Math.max(0.8, this.tempVecD.length());
        this.tempVecD.divideScalar(lookDist);
        this.tempVecE.copy(this.tempVecD).cross(this.tempUpAxis);
        if (this.tempVecE.lengthSq() < 1e-6) {
          this.tempVecE.set(1, 0, 0);
        } else {
          this.tempVecE.normalize();
        }
        this.tempVecF.copy(this.tempVecE).cross(this.tempVecD).normalize();

        this.tempVecC.copy(this.tempVecA).sub(this.tempFocusCamPos);
        const satViewZ = Math.max(0.28, this.tempVecC.dot(this.tempVecD));
        const satViewY = this.tempVecC.dot(this.tempVecF);
        const halfTanFov = Math.tan(THREE.MathUtils.degToRad(settledFocusFov * 0.5));
        const desiredSatViewY = targetSatNdcY * satViewZ * halfTanFov;
        const leverGain = Math.max(0.35, this.tempVecF.y * (1 - satViewZ / lookDist));
        const camDeltaY = THREE.MathUtils.clamp(
          (satViewY - desiredSatViewY) / leverGain,
          -0.85,
          0.85
        );
        this.tempFocusCamPos.y += camDeltaY;
      } else {
        settledFocusFov = 46.0;
        const dBack = 1.12;
        const dLat = 0.22 * THREE.MathUtils.clamp(this.camera.aspect / 0.55, 0.7, 1.2);
        const dElev = -0.14;
        this.tempFocusCamPos
          .copy(this.tempVecA)
          .addScaledVector(this.tempBasisR, dBack)
          .addScaledVector(this.tempBasisT, -satSideSign * (dLat - effectivePtrX * 0.03))
          .addScaledVector(this.tempBasisN, dElev - effectivePtrY * 0.02);
        this.tempFocusLookAt.copy(this.coreGroup.position);
        this.tempFocusLookAt.y -= 0.22;
      }

      this.tempVecB.copy(this.tempFocusCamPos).sub(this.coreGroup.position);
      focusDesBaseRadius = Math.max(2.42, this.tempVecB.length());
      focusRawAz = Math.atan2(this.tempVecB.x, this.tempVecB.z);
      focusDesElev = Math.asin(THREE.MathUtils.clamp(this.tempVecB.y / focusDesBaseRadius, -0.92, 0.92));

      targetFocusAz = focusRawAz + this.focusYawOffset;
      targetFocusElev = THREE.MathUtils.clamp(focusDesElev + this.focusPitchOffset, -1.05, 1.05);

      const angleErr = this.shortestAngleDelta(this.currentCamAzimuth, targetFocusAz);
      const elevErr = targetFocusElev - this.currentCamElev;
      const totalAngErr = Math.hypot(angleErr, elevErr * 0.85);

      if (this.needsFlightErrInit) {
        this.flightInitialErr = Math.max(
          0.35,
          totalAngErr + Math.abs(this.currentCamRadius - focusDesBaseRadius) * 0.45
        );
        this.needsFlightErrInit = false;
      }

      desiredAzimuth = this.currentCamAzimuth + angleErr;
      desiredElev = targetFocusElev;
      const arcLift = 0.88 * THREE.MathUtils.smoothstep(totalAngErr, 0.10, 1.22);
      desiredRadius = focusDesBaseRadius + arcLift;

      const gazePivotBlend = THREE.MathUtils.smoothstep(totalAngErr, 0.10, 0.75) * 0.72;
      this.desiredLookAt.copy(this.tempFocusLookAt).lerp(this.coreGroup.position, gazePivotBlend);
      this.targetFov = settledFocusFov + 16.0 * THREE.MathUtils.smoothstep(totalAngErr, 0.14, 1.15);

      const flightSmoothTime = this.fastGearActive ? 0.25 : 0.35;
      smoothPosTime = this.flightSettled
        ? 0.115
        : THREE.MathUtils.lerp(
            flightSmoothTime,
            0.17,
            THREE.MathUtils.smoothstep(this.flightProgress, 0.68, 1.0)
          );
    } else {
      const dPanX = handMotion.stagePanX - this.lastHandPanX;
      const dPanY = handMotion.stagePanY - this.lastHandPanY;
      this.lastHandPanX = handMotion.stagePanX;
      this.lastHandPanY = handMotion.stagePanY;
      if (
        !this.isOrbitDragging &&
        !this.handMouseBusy &&
        !this.handViewLocked &&
        Math.hypot(dPanX, dPanY) > 1e-6
      ) {
        const panScale = Math.max(0.65, this.currentCamRadius * 0.38);
        const nextPivot = applyFreeFlyPan(
          this.freePivotTarget,
          this.currentCamAzimuth,
          this.currentCamElev,
          -dPanX * panScale,
          dPanY * panScale,
          coreOriginNow
        );
        this.freePivotTarget.set(nextPivot.x, nextPivot.y, nextPivot.z);
      }
      this.desiredLookAt.copy(this.freePivotTarget);
      this.targetFov = 52.0;
      smoothPosTime = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(0.28, 0.055, this.currentHandExploreBlend),
        0.008,
        this.currentNativeSpatialBlend
      );
    }

    const smoothLookTime =
      focusBeacon && this.flightSettled
        ? 0.095
        : !focusBeacon && !(this.directorActive && this.directorTarget === 'CORE_SPEAK')
          ? THREE.MathUtils.lerp(
              THREE.MathUtils.lerp(
                Math.max(0.15, smoothPosTime * 0.85),
                0.055,
                this.currentHandExploreBlend
              ),
              0.008,
              this.currentNativeSpatialBlend
            )
          : Math.max(0.15, smoothPosTime * 0.85);
    smoothDampVec3(this.currentLookAt, this.desiredLookAt, this.lookAtVel, smoothLookTime, clampedDt);
    this.currentCamAzimuth = smoothDampScalar(
      this.currentCamAzimuth,
      desiredAzimuth,
      this.camAzimuthVel,
      smoothPosTime,
      clampedDt
    );
    const baseMaxAzSpeed = this.fastGearActive ? 6.6 : 4.8;
    const maxAzSpeed = !focusBeacon
      ? THREE.MathUtils.lerp(
          THREE.MathUtils.lerp(baseMaxAzSpeed, 9.5, this.currentHandExploreBlend),
          16.0,
          this.currentNativeSpatialBlend
        )
      : baseMaxAzSpeed;
    this.camAzimuthVel.value = THREE.MathUtils.clamp(
      this.camAzimuthVel.value,
      -maxAzSpeed,
      maxAzSpeed
    );
    this.currentCamElev = smoothDampScalar(
      this.currentCamElev,
      desiredElev,
      this.camElevVel,
      smoothPosTime,
      clampedDt
    );
    this.currentCamRadius = smoothDampScalar(
      this.currentCamRadius,
      desiredRadius,
      this.camRadiusVel,
      smoothPosTime,
      clampedDt
    );

    if (focusBeacon) {
      this.standbyAzimuth = this.currentCamAzimuth;
      const remAngleErr = Math.abs(this.shortestAngleDelta(this.currentCamAzimuth, targetFocusAz));
      const remElevErr = Math.abs(targetFocusElev - this.currentCamElev);
      const remRadErr = Math.abs(this.currentCamRadius - focusDesBaseRadius);
      const remFovErr = Math.abs(this.currentFov - settledFocusFov);
      const remErr = Math.hypot(remAngleErr, remElevErr * 0.85) + remRadErr * 0.45;
      const progressNow = THREE.MathUtils.clamp(
        1 - remErr / Math.max(0.35, this.flightInitialErr),
        0,
        1
      );
      this.flightProgress = this.flightSettled
        ? 1
        : Math.max(this.flightProgress, progressNow);
      const lookErr = this.currentLookAt.distanceTo(this.tempFocusLookAt);
      const azSpeed = Math.abs(this.camAzimuthVel.value);
      const elSpeed = Math.abs(this.camElevVel.value);
      if (
        remAngleErr <= 0.085 &&
        remElevErr <= 0.075 &&
        remRadErr <= 0.16 &&
        remFovErr <= 1.6 &&
        lookErr <= 0.14 &&
        azSpeed <= 0.60 &&
        elSpeed <= 0.50
      ) {
        this.flightSettled = true;
        this.flightProgress = 1;
      }
    } else {
      this.flightSettled = true;
      this.flightProgress = 1;
    }

    if (isFreeCamera) {
      smoothDampVec3(
        this.currentFreePivot,
        this.freePivotTarget,
        this.freePivotVel,
        smoothLookTime,
        clampedDt
      );
    } else {
      this.freePivotTarget.copy(coreOriginNow);
      this.currentFreePivot.copy(coreOriginNow);
      this.freePivotVel.set(0, 0, 0);
      this.lastHandPanX = handMotion.stagePanX;
      this.lastHandPanY = handMotion.stagePanY;
    }

    const prevCamX = this.currentCamPos.x;
    const prevCamY = this.currentCamPos.y;
    const prevCamZ = this.currentCamPos.z;
    const cosEl = Math.cos(this.currentCamElev);
    const coreOrigin = this.coreGroup.position;
    const pivotOrigin = isFreeCamera ? this.currentFreePivot : coreOrigin;
    this.currentCamPos.set(
      pivotOrigin.x + this.currentCamRadius * cosEl * Math.sin(this.currentCamAzimuth),
      pivotOrigin.y + this.currentCamRadius * Math.sin(this.currentCamElev),
      pivotOrigin.z + this.currentCamRadius * cosEl * Math.cos(this.currentCamAzimuth)
    );
    this.camPosVel.set(
      (this.currentCamPos.x - prevCamX) / Math.max(0.001, clampedDt),
      (this.currentCamPos.y - prevCamY) / Math.max(0.001, clampedDt),
      (this.currentCamPos.z - prevCamZ) / Math.max(0.001, clampedDt)
    );

    // Director/Satellite focus retains spherical core clearance; Free-Fly removes the invisible inner wall
    // and enforces only a soft generous world radius so the user can fly inside and never get lost.
    const camOffset = this.tempVecA.copy(this.currentCamPos).sub(coreOrigin);
    const camCoreDist = camOffset.length();
    if (!isFreeCamera) {
      const minCoreClearance = 1.95;
      if (camCoreDist < minCoreClearance) {
        if (camCoreDist < 0.001) {
          camOffset.set(0, 0.35, 1).normalize();
        } else {
          camOffset.divideScalar(camCoreDist);
        }
        this.currentCamPos.copy(coreOrigin).addScaledVector(camOffset, minCoreClearance);
      }
    } else if (camCoreDist > FREE_FLY_BOUNDS.maxCamWorldRadius) {
      camOffset.multiplyScalar(FREE_FLY_BOUNDS.maxCamWorldRadius / camCoreDist);
      this.currentCamPos.copy(coreOrigin).add(camOffset);
    }
    const camCoreDistNow = this.currentCamPos.distanceTo(coreOrigin);

    // Smooth FOV Transition (with optional subtle kick)
    const desiredFovWithKick = THREE.MathUtils.clamp(this.targetFov - this.snapFovKickDeg, 24.0, 58.0);
    const fovRate = 1 - Math.exp(-13.5 * clampedDt);
    this.currentFov += (desiredFovWithKick - this.currentFov) * fovRate;
    if (Math.abs(this.currentFov - this.camera.fov) > 0.015) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Calibrated Micro Camera-Shake (140-220ms)
    let shakeX = 0;
    let shakeY = 0;
    let shakeRoll = 0;
    if (this.shakeRemainingSec > 0) {
      this.shakeRemainingSec = Math.max(0, this.shakeRemainingSec - clampedDt);
      const env = Math.pow(this.shakeRemainingSec / Math.max(0.05, this.shakeDurationSec), 1.65);
      const tShake = this.elapsedTime * 74 + this.shakeSeed;
      shakeX = Math.sin(tShake) * this.shakeAmplitude * env;
      shakeY = Math.cos(tShake * 1.27) * this.shakeAmplitude * 0.85 * env;
      shakeRoll = Math.sin(tShake * 0.92) * 0.014 * env;
    }

    const viewDir = this.tempVecA.copy(this.currentLookAt).sub(this.currentCamPos);
    if (viewDir.lengthSq() > 0.0001) {
      viewDir.normalize();
      const camRight = this.tempVecB.copy(viewDir).cross(this.tempVecC.set(0, 1, 0)).normalize();
      const camTrueUp = this.tempVecD.copy(camRight).cross(viewDir).normalize();
      const handRoll =
        !focusBeacon && !this.isOrbitDragging && !this.handMouseBusy
          ? THREE.MathUtils.clamp(
              handMotion.stageTiltRoll,
              -HAND_GLOBE_BOUNDS.maxTiltRollRad,
              HAND_GLOBE_BOUNDS.maxTiltRollRad
            )
          : 0;
      const targetRoll = THREE.MathUtils.clamp(
        -this.camAzimuthVel.value * 0.016 + handRoll,
        -0.30,
        0.30
      );
      this.currentRoll += (targetRoll - this.currentRoll) * (1 - Math.exp(-12 * clampedDt));
      const totalRoll = this.currentRoll + shakeRoll;
      this.camera.up
        .copy(camTrueUp)
        .multiplyScalar(Math.cos(totalRoll))
        .addScaledVector(camRight, Math.sin(totalRoll))
        .normalize();
    }

    this.camera.position.set(
      this.currentCamPos.x + shakeX,
      this.currentCamPos.y + shakeY,
      this.currentCamPos.z
    );
    this.camera.lookAt(this.currentLookAt);
    this.camera.updateMatrixWorld();

    const isSatFocus = focusBeacon !== null;
    this.currentRackFocus += ((isSatFocus ? 1 : 0) - this.currentRackFocus) * lerpRate;
    const visualRackCalm = Math.max(this.currentRackFocus, this.currentFocusMode * 0.82);

    const targetRibbonPresence =
      (this.targetCoreReadoutActive > 0 || this.vocalPulse > 0.025 ? 1 : 0) *
      (1 - visualRackCalm * 0.55);
    this.currentVoiceRibbonPresence +=
      (targetRibbonPresence - this.currentVoiceRibbonPresence) * lerpRate;

    // Update 3D beacon visuals, rails, signals & shockwave rings
    this.tempInvCoreQuat.copy(this.coreGroup.quaternion).invert();
    const isSynth = Math.max(0, 1 - Math.abs(this.currentStateValue - 2));
    const isFault = Math.max(0, 1 - Math.abs(this.currentStateValue - 3));
    const activeAccent = this.primaryColor
      .clone()
      .lerp(this.cognitionColor, isCog * 0.55)
      .lerp(this.faultColor, isFault);

    this.tempCenterVec.set(0, 0, 0).applyMatrix4(this.coreGroup.matrixWorld);
    this.tempViewVec.copy(this.tempCenterVec).applyMatrix4(this.camera.matrixWorldInverse);
    const coreViewZNow = Math.max(0.5, -this.tempViewVec.z);

    for (const beacon of this.orbitalBeacons) {
      beacon.arrivalFlash *= Math.exp(-9 * clampedDt);
      const waveStrike =
        kf && kf.sonarActive
          ? Math.exp(-Math.pow((kf.sonarRadius - beacon.def.radius) / 0.36, 2)) * kf.sonarStrength
          : 0;
      beacon.sonarEcho = Math.max(waveStrike, beacon.sonarEcho * Math.exp(-3.8 * clampedDt));
      const isTarget = activeFocus?.nodeId === beacon.def.id;
      const targetBoost = isTarget ? 1 : 0;
      beacon.activeBoost += (targetBoost - beacon.activeBoost) * lerpRate;

      beacon.group.getWorldPosition(this.tempVecA);
      this.tempViewVec.copy(this.tempVecA).applyMatrix4(this.camera.matrixWorldInverse);
      const viewZNow = Math.max(0.5, -this.tempViewVec.z);
      const depthNormNow = THREE.MathUtils.clamp(
        (coreViewZNow - viewZNow) / Math.max(0.5, beacon.def.radius),
        -1,
        1
      );
      const depthDim = depthNormNow < 0 ? THREE.MathUtils.lerp(0.46, 1.0, depthNormNow + 1) : 1.0;

      // Real 1/viewZ perspective scale (zero distComp anti-perspective shrinking)
      const s =
        (1 + beacon.activeBoost * 0.05 + beacon.arrivalFlash * 0.14 + beacon.sonarEcho * 0.09) *
        bootScale;
      beacon.group.scale.setScalar(s);

      const sp = beacon.instrumentSpec.spinProfile;
      const bodyBoost = 1 + beacon.activeBoost * 1.55;
      const mechBoost = 1 + beacon.activeBoost * 1.85;
      beacon.crystalGroup.rotation.y += clampedDt * sp.bodyY * bodyBoost;
      beacon.crystalGroup.rotation.x += clampedDt * sp.bodyX;
      beacon.crystalGroup.rotation.z += clampedDt * sp.bodyZ;
      beacon.gimbalInner.rotation.z += clampedDt * sp.innerZ * mechBoost;
      beacon.gimbalInner.rotation.y += clampedDt * sp.innerY;
      beacon.gimbalInner.rotation.x += clampedDt * sp.innerX;
      beacon.gimbalOuter.rotation.z += clampedDt * sp.outerZ * mechBoost;
      beacon.gimbalOuter.rotation.x += clampedDt * sp.outerX;
      beacon.gimbalOuter.rotation.y += clampedDt * sp.outerY;

      beacon.reticleSpinAngle += clampedDt * (isTarget ? 0.55 : 0.12 + beacon.sonarEcho * 0.95);
      this.tempRollQuat.setFromAxisAngle(this.tempForwardZ, beacon.reticleSpinAngle);
      beacon.reticle.quaternion
        .copy(this.tempInvCoreQuat)
        .multiply(this.camera.quaternion)
        .multiply(this.tempRollQuat);

      const beaconColor =
        beacon.def.id === 'COGNITION' && isCog > 0.25 ? this.cognitionColor : activeAccent;
      const nonTargetDim =
        (1 - visualRackCalm * (1 - beacon.activeBoost) * 0.36) *
        (isTarget ? 1.0 : depthDim);

      const cu = beacon.chassisMat.uniforms;
      (cu.uBgColor.value as THREE.Color).copy(this.bgColor);
      (cu.uPrimaryColor.value as THREE.Color).copy(beaconColor);
      (cu.uActiveBoost.value as number) = Math.min(
        1.4,
        beacon.activeBoost + beacon.arrivalFlash * 0.65 + beacon.sonarEcho * 0.55
      );
      (cu.uRackDim.value as number) = THREE.MathUtils.lerp(0.68, 1.0, nonTargetDim);
      (cu.uKineticSheen.value as number) = beacon.sonarEcho * 0.85;

      beacon.edgeMat.color.copy(beaconColor);
      beacon.edgeMat.opacity = Math.min(
        1.0,
        Math.max(0.24, (0.86 + beacon.activeBoost * 0.14 + beacon.sonarEcho * 0.22) * nonTargetDim)
      );
      beacon.innerPipMat.color.setHex(0xffffff).lerp(beaconColor, 0.18);
      beacon.innerPipMat.opacity = Math.min(
        1.0,
        Math.max(0.24, (0.76 + beacon.activeBoost * 0.24 + beacon.sonarEcho * 0.24) * nonTargetDim)
      );
      beacon.gimbalInnerMat.color.copy(beaconColor);
      beacon.gimbalInnerMat.opacity = Math.min(
        0.96,
        Math.max(
          0.16,
          (0.46 + beacon.activeBoost * 0.46 + beacon.arrivalFlash * 0.28 + beacon.sonarEcho * 0.36) *
            nonTargetDim
        )
      );
      beacon.gimbalOuterMat.color.copy(beaconColor);
      beacon.gimbalOuterMat.opacity = Math.min(
        0.88,
        Math.max(
          0.12,
          (0.32 + beacon.activeBoost * 0.46 + beacon.arrivalFlash * 0.25 + beacon.sonarEcho * 0.34) *
            nonTargetDim
        )
      );
      beacon.reticleMat.color.copy(beaconColor);
      beacon.reticleMat.opacity = Math.min(
        0.98,
        Math.max(
          0.20,
          (0.48 + beacon.activeBoost * 0.48 + beacon.arrivalFlash * 0.3 + beacon.sonarEcho * 0.38) *
            nonTargetDim
        )
      );

      let targetRailBase = 0.15;
      let targetRailComet = 0.42;
      if (isTarget) {
        targetRailBase = 0.36;
        targetRailComet = 0.84;
      } else if (visualRackCalm > 0.05) {
        targetRailBase = THREE.MathUtils.lerp(0.15, 0.10, visualRackCalm);
        targetRailComet = THREE.MathUtils.lerp(0.42, 0.26, visualRackCalm);
      } else if (this.currentCoreReadoutActive > 0.05) {
        targetRailBase = THREE.MathUtils.lerp(0.15, 0.11, this.currentCoreReadoutActive);
        targetRailComet = THREE.MathUtils.lerp(0.42, 0.25, this.currentCoreReadoutActive);
      }
      targetRailComet += beacon.sonarEcho * 0.32;

      beacon.currentRailBase += (targetRailBase - beacon.currentRailBase) * lerpRate;
      beacon.currentRailComet += (targetRailComet - beacon.currentRailComet) * lerpRate;
      const ru = beacon.railMat.uniforms;
      (ru.uColor.value as THREE.Color).copy(beaconColor);
      (ru.uPhase.value as number) = beacon.phase;
      (ru.uBaseOpacity.value as number) = beacon.currentRailBase;
      (ru.uCometOpacity.value as number) = beacon.currentRailComet;
      (ru.uNearPlane.value as number) = this.camera.near;
    }

    // Physical 3D orbital signal pulses
    for (const slot of this.signalPool) {
      if (!slot.active) continue;
      slot.elapsed += clampedDt;
      const u = slot.elapsed / Math.max(0.02, slot.duration);
      if (u >= 1) {
        slot.active = false;
        slot.line.visible = false;
        slot.head.visible = false;
        if (slot.to !== 'CORE') {
          const destBeacon = this.orbitalBeacons.find((b) => b.def.id === slot.to);
          if (destBeacon) destBeacon.arrivalFlash = 1.0;
        }
        continue;
      }
      this.updateSignalSlotGeometry(slot, u);
    }

    // 3D Energy Shockwave Rings
    for (const ringSlot of this.shockRingPool) {
      if (!ringSlot.active) continue;
      ringSlot.elapsed += clampedDt;
      if (ringSlot.elapsed < 0) {
        ringSlot.mesh.visible = false;
        continue;
      }
      const u = ringSlot.elapsed / ringSlot.duration;
      if (u >= 1) {
        ringSlot.active = false;
        ringSlot.mesh.visible = false;
        continue;
      }
      ringSlot.mesh.visible = true;
      const easeOut = 1 - Math.pow(1 - u, 2.6);
      const scale = THREE.MathUtils.lerp(0.55, ringSlot.maxScale, easeOut) * bootScale;
      ringSlot.mesh.scale.setScalar(scale);
      (ringSlot.mat.uniforms.uProgress.value as number) = u;
      (ringSlot.mat.uniforms.uOpacity.value as number) = ringSlot.intensity;
      (ringSlot.mat.uniforms.uNearPlane.value as number) = this.camera.near;
    }

    // Expanding 3D Tactical Sonar Sweep Shell
    if (kf && kf.sonarActive && kf.sonarStrength > 0.01) {
      this.sonarSweepMesh.visible = true;
      this.sonarSweepMesh.scale.setScalar(kf.sonarRadius * bootScale);
      (this.sonarSweepMat.uniforms.uColor.value as THREE.Color).copy(activeAccent);
      (this.sonarSweepMat.uniforms.uStrength.value as number) = kf.sonarStrength;
      (this.sonarSweepMat.uniforms.uProgress.value as number) = kf.sonarProgress;
      (this.sonarSweepMat.uniforms.uNearPlane.value as number) = this.camera.near;
      (this.sonarSweepMat.uniforms.uRackFocus.value as number) = visualRackCalm;
    } else {
      this.sonarSweepMesh.visible = false;
    }

    // Sovereign Core (Machined Iris & Astrolabe) physics + STATE_B Overdrive + Pre-Speak Implosion + Rack-Focus Contrast + Kinetic Gestures
    const spinDir = isCog > 0.4 || this.currentOvercharge > 0.2 ? -1 : 1;
    const baseSpin =
      0.26 +
      isCog * 1.18 +
      this.currentStateBOverdrive * 2.55 +
      isSynth * (0.36 + this.tokenVelocity * 0.88) +
      this.currentUplinkHandshake * 0.24 +
      this.currentOvercharge * 3.8;
    const spinSpeed = baseSpin * this.currentMoodSpinFactor * this.currentOrbitalBrake;
    const implosionScale = 1 - this.currentImplosion * 0.22;
    const uplinkBreath =
      this.currentUplinkHandshake * (0.018 + 0.026 * Math.sin(this.elapsedTime * 5.0));

    // Permanent GPU Shape-Shifting Particle Hologram update & non-destructive Sovereign Core handoff
    const isExploringNow =
      isFreeCamera &&
      (this.isOrbitDragging ||
        handDirectExplore ||
        this.currentHandExploreBlend > 0.05 ||
        this.freePivotTarget.distanceToSquared(coreOrigin) > 0.0025);
    this.hologramSystem.update({
      dt: clampedDt,
      elapsedTime: this.elapsedTime,
      bootScale,
      audioLevel: this.audioLevel,
      vocalPulse: this.vocalPulse,
      stateBOverdrive: this.currentStateBOverdrive,
      rackFocus: visualRackCalm,
      coreReadoutActive: this.currentCoreReadoutActive,
      pointer3D: this.pointer3D,
      primaryColor: this.primaryColor,
      cognitionColor: this.cognitionColor,
      accentColor: this.okColor,
      theme: this.currentTheme,
      kineticSpinVel: kf ? kf.spinVel : 0,
      kineticTiltVelX: kf ? kf.tiltVelX : 0,
      kineticTiltVelY: kf ? kf.tiltVelY : 0,
      handSpinVelY: 0,
      handSpinVelX: 0,
      handExplode: handMotion.explodeLevel,
      handScale: handMotion.hologramScale,
      handViewLocked: this.handViewLocked,
      autoSpinScale: computeInteriorAutoSpinScale(camCoreDistNow, isExploringNow)
    });
    const holoPresence = this.hologramSystem.getCoreHandoffPresence();
    const coreHandoffScale = THREE.MathUtils.lerp(
      1.0,
      0.02,
      THREE.MathUtils.smoothstep(holoPresence, 0.05, 0.92)
    );
    const coreHardwareVisible = coreHandoffScale > 0.035;
    const coreHandoffAlpha = 1 - THREE.MathUtils.smoothstep(holoPresence, 0.0, 0.85);

    // Solid Opaque Sovereign Reactor Heart update
    const heartPulse =
      (1 +
        0.032 * Math.sin(this.elapsedTime * 2.5) +
        uplinkBreath +
        this.phaseLockImpulse * 0.15 +
        this.audioLevel * 0.052 +
        this.vocalPulse * 0.045 +
        this.vocalBreath * 0.015 +
        this.currentStateBOverdrive * 0.055 -
        this.currentImplosion * 0.14 +
        this.currentOvercharge * 0.48 +
        (kf ? kf.resonancePulse * 0.045 - kf.brakeFlash * 0.032 : 0)) *
      bootScale;
    this.reactorHeart.visible = coreHardwareVisible;
    this.reactorHeart.scale.setScalar(heartPulse * coreHandoffScale);

    const kineticSpinNorm = kf ? kf.flywheelSpeedNorm : 0;
    const kineticPulse = kf
      ? Math.max(kf.resonancePulse, kf.sonarActive ? kf.sonarStrength * 0.45 : 0)
      : 0;
    const brakeFlash = kf ? kf.brakeFlash : 0;

    const hu = this.reactorHeartMat.uniforms;
    (hu.uBgColor.value as THREE.Color).copy(this.bgColor);
    (hu.uPrimaryColor.value as THREE.Color).copy(activeAccent);
    (hu.uSecondaryColor.value as THREE.Color).copy(
      isFault > 0.3 ? this.faultColor : this.cognitionColor
    );
    (hu.uTime.value as number) = this.elapsedTime;
    (hu.uCognitionFactor.value as number) = Math.max(isCog, this.currentUplinkHandshake * 0.28);
    (hu.uStateBOverdrive.value as number) = this.currentStateBOverdrive;
    (hu.uMoodTurbulence.value as number) = this.currentMoodTurbulence;
    (hu.uVocalPulse.value as number) = this.vocalPulse;
    (hu.uBreathPhase.value as number) = this.vocalBreath;
    (hu.uOvercharge.value as number) = this.currentOvercharge;
    (hu.uCoreReadoutActive.value as number) = this.currentCoreReadoutActive;
    (hu.uRackFocus.value as number) = visualRackCalm;
    (hu.uKineticSpin.value as number) = kineticSpinNorm;
    (hu.uKineticPulse.value as number) = kineticPulse;
    (hu.uBrakeFlash.value as number) = brakeFlash;
    (hu.uNearPlane.value as number) = this.camera.near;
    (hu.uCameraCoreDist.value as number) = camCoreDistNow;
    this.reactorHeartMat.depthWrite = camCoreDistNow > 0.92;

    // Machined Iris Shutter Rings: GPU-articulated leaves respond live to breath, speech, cognition, overcharge & kinetic gestures
    const coreHardwareDim =
      (1 - visualRackCalm * 0.24) *
      (1 - this.currentCoreReadoutActive * 0.34) *
      THREE.MathUtils.lerp(1.0, 0.22, holoPresence);
    const coreEnergyPulse = Math.min(
      1.0,
      isCog * 0.45 +
        this.currentStateBOverdrive * 0.55 +
        this.vocalPulse * 0.65 +
        this.currentOvercharge * 0.9
    );
    const baseIrisAperture = THREE.MathUtils.clamp(
      0.014 * Math.sin(this.elapsedTime * 1.85) +
        this.vocalPulse * 0.046 +
        this.vocalBreath * 0.022 +
        isCog * 0.024 +
        this.currentStateBOverdrive * 0.032 +
        this.currentOvercharge * 0.052 -
        this.currentImplosion * 0.045,
      -0.040,
      0.082
    );
    const irisKineticSheen = kf
      ? Math.min(1.0, kf.flywheelSpeedNorm * 0.65 + kf.brakeFlash * 0.75 + kf.resonancePulse * 0.50)
      : 0;
    const irisBladeFlutter = kf ? kf.irisFlutterAmplitude : 0;
    const handCoreSpin =
      !this.isOrbitDragging && !this.handMouseBusy && !this.handViewLocked
        ? handMotion.coreInertiaSpinVel
        : 0;

    this.irisAssemblies.forEach((iris, idx) => {
      iris.group.rotation.z +=
        clampedDt *
        (spinSpeed * iris.spinMult * spinDir * iris.polarity +
          handCoreSpin * (0.48 + idx * 0.16) * iris.polarity +
          (kf
            ? kf.spinVel * (0.48 + idx * 0.16) + kf.brakeRecoilImpulse * 1.45 * iris.polarity
            : 0));
      iris.group.rotation.y +=
        clampedDt *
        ((0.14 + this.currentStateBOverdrive * 0.38) * this.currentOrbitalBrake * iris.polarity +
          (kf ? kf.tiltVelY * 0.45 * iris.polarity : 0));
      if (kf) {
        iris.group.rotation.x += clampedDt * kf.tiltVelX * 0.40 * iris.polarity;
      }
      // Preserve concentric clearance around reactorHeart during breathing, speech & overcharge
      const irisScale = Math.max(
        heartPulse * (1.0 + idx * 0.008),
        bootScale * implosionScale
      );
      iris.group.visible = coreHardwareVisible;
      iris.group.scale.setScalar(irisScale * coreHandoffScale);

      const apertureNow = THREE.MathUtils.clamp(
        baseIrisAperture +
          iris.apertureBias +
          (idx === 1 ? this.currentCoreReadoutActive * 0.024 : 0) +
          (kf ? kf.irisApertureOffset : 0),
        CORE_KINETIC_BOUNDS.irisMinApertureRad,
        CORE_KINETIC_BOUNDS.irisMaxApertureRad
      );
      const su = iris.solidMat.uniforms;
      (su.uBgColor.value as THREE.Color).copy(this.bgColor);
      (su.uPrimaryColor.value as THREE.Color).copy(activeAccent);
      (su.uActiveBoost.value as number) = 0.12 + coreEnergyPulse * 0.58;
      (su.uRackDim.value as number) = coreHardwareDim;
      (su.uKineticSheen.value as number) = irisKineticSheen;
      (su.uApertureAngle.value as number) = apertureNow;
      (su.uBladeFlutter.value as number) = irisBladeFlutter;
      (su.uTime.value as number) = this.elapsedTime;

      const lu = iris.lineMat.uniforms;
      (lu.uColor.value as THREE.Color).copy(activeAccent);
      (lu.uOpacity.value as number) =
        iris.baseLineOpacity *
        (1 - visualRackCalm * 0.30) *
        (1 - this.currentCoreReadoutActive * 0.38) *
        coreHandoffAlpha;
      (lu.uTime.value as number) = this.elapsedTime;
      (lu.uEnergyPulse.value as number) = Math.min(
        1.0,
        coreEnergyPulse + (kf ? kf.brakeFlash * 0.45 + kf.resonancePulse * 0.38 : 0)
      );
      (lu.uApertureAngle.value as number) = apertureNow;
      (lu.uBladeFlutter.value as number) = irisBladeFlutter;
      (lu.uNearPlane.value as number) = this.camera.near;
    });

    // Inner Precision Armillary Meridian Cage
    this.armillaryGroup.rotation.y +=
      clampedDt *
      ((0.36 + isCog * 1.35 + this.currentStateBOverdrive * 2.6 + this.currentOvercharge * 3.2) *
        this.currentMoodSpinFactor *
        this.currentOrbitalBrake *
        spinDir +
        handCoreSpin * 0.55 +
        (kf ? kf.spinVel * 0.55 + kf.tiltVelY * 0.65 : 0));
    this.armillaryGroup.rotation.x -=
      clampedDt *
      ((0.26 + this.currentStateBOverdrive * 0.50) * this.currentOrbitalBrake -
        (kf ? kf.tiltVelX * 0.55 : 0));
    if (kf) {
      this.armillaryGroup.rotation.z += clampedDt * kf.brakeRecoilImpulse * 0.85;
    }
    this.armillaryGroup.visible = coreHardwareVisible;
    this.armillaryGroup.scale.setScalar(
      bootScale *
        implosionScale *
        (1 + this.vocalPulse * 0.022 + this.vocalBreath * 0.012) *
        coreHandoffScale
    );
    const au = this.armillarySolidMat.uniforms;
    (au.uBgColor.value as THREE.Color).copy(this.bgColor);
    (au.uPrimaryColor.value as THREE.Color).copy(activeAccent);
    (au.uActiveBoost.value as number) = 0.08 + coreEnergyPulse * 0.45;
    (au.uRackDim.value as number) = coreHardwareDim;
    (au.uKineticSheen.value as number) = kf
      ? Math.min(1.0, kf.flywheelSpeedNorm * 0.55 + kf.brakeFlash * 0.65)
      : 0;
    this.armillaryLineMat.color.copy(activeAccent);
    this.armillaryLineMat.opacity =
      Math.min(
        0.92,
        (0.42 - this.currentCoreReadoutActive * 0.22) *
          (1 - visualRackCalm * 0.30) *
          (1 + (kf ? kf.flywheelSpeedNorm * 0.30 + kf.brakeFlash * 0.40 : 0))
      ) * coreHandoffAlpha;

    // Three Calibrated Counter-Rotating Astrolabe Rings
    const ringKineticSheen = kf
      ? Math.min(1.0, kf.flywheelSpeedNorm * 0.72 + kf.brakeFlash * 0.80 + kf.resonancePulse * 0.45)
      : 0;
    this.astrolabeRings.forEach((ring, i) => {
      const sign = i % 2 === 0 ? spinDir : -spinDir;
      const ringKineticSign = i % 2 === 0 ? 1 : -0.68;
      ring.group.rotation.z +=
        clampedDt *
        (spinSpeed * (0.62 + i * 0.26) * sign +
          handCoreSpin * (0.72 + i * 0.24) * ringKineticSign +
          (kf
            ? kf.spinVel * (0.72 + i * 0.24) * ringKineticSign +
              kf.brakeRecoilImpulse * 1.2 * ringKineticSign +
              kf.counterSettleOffset * 3.8 * ringKineticSign
            : 0));
      ring.group.rotation.x +=
        clampedDt *
        ((0.16 * (i + 1) + this.sigSeedOffsets[i] * 0.45 + this.currentStateBOverdrive * 0.62) *
          this.currentOrbitalBrake *
          (1 - this.phaseLockImpulse * 0.85) +
          (kf ? kf.tiltVelX * (0.42 + i * 0.14) : 0));
      if (kf) {
        ring.group.rotation.y += clampedDt * kf.tiltVelY * (0.38 + i * 0.12) * ringKineticSign;
      }
      const scalePulse =
        (1 +
          this.phaseLockImpulse * 0.10 +
          this.audioLevel * 0.035 +
          this.vocalPulse * 0.018 +
          this.vocalBreath * 0.01 +
          uplinkBreath * 0.45 -
          this.currentOvercharge * 0.14 +
          (kf
            ? kf.calibrationRecoil * 0.028 * (i === 0 ? 1 : -0.6) - kf.brakeFlash * 0.018
            : 0)) *
        implosionScale *
        bootScale;
      ring.group.visible = coreHardwareVisible;
      ring.group.scale.setScalar(scalePulse * coreHandoffScale);

      const rsu = ring.solidMat.uniforms;
      (rsu.uBgColor.value as THREE.Color).copy(this.bgColor);
      (rsu.uPrimaryColor.value as THREE.Color).copy(activeAccent);
      (rsu.uActiveBoost.value as number) = 0.06 + coreEnergyPulse * 0.42;
      (rsu.uRackDim.value as number) = coreHardwareDim;
      (rsu.uKineticSheen.value as number) = ringKineticSheen;

      ring.lineMat.color.copy(activeAccent);
      ring.lineMat.opacity =
        Math.min(
          0.95,
          ring.baseLineOpacity *
            (1 - visualRackCalm * 0.30) *
            (1 - this.currentCoreReadoutActive * 0.26) *
            (1 + (kf ? kf.flywheelSpeedNorm * 0.35 + kf.brakeFlash * 0.45 : 0))
        ) * coreHandoffAlpha;
    });

    // Billboarded Organic Voice Ribbons in front of solid Reactor Core (fade gently when camera enters Core)
    const ribbonInteriorCalm = THREE.MathUtils.smoothstep(camCoreDistNow, 0.45, 0.95);
    this.voiceRibbonGroup.quaternion.copy(this.tempInvCoreQuat).multiply(this.camera.quaternion);
    this.voiceRibbonGroup.scale.setScalar(bootScale);
    this.voiceRibbonMats.forEach((mat, idx) => {
      const u = mat.uniforms;
      (u.uTime.value as number) = this.elapsedTime;
      (u.uVocalPulse.value as number) = this.vocalPulse;
      (u.uVocalFormant.value as number) = this.vocalFormant;
      (u.uBreathPhase.value as number) = this.vocalBreath;
      (u.uColor.value as THREE.Color).copy(activeAccent);
      (u.uNearPlane.value as number) = this.camera.near;
      const layerMult = idx === 0 ? 0.96 : 0.58;
      (u.uOpacity.value as number) =
        this.currentVoiceRibbonPresence *
        ribbonInteriorCalm *
        layerMult *
        (0.68 + this.vocalPulse * 0.78);
    });

    // Particle Shader Uniforms
    const pu = this.particleMat.uniforms;
    (pu.uTime.value as number) = this.elapsedTime;
    (pu.uState.value as number) = this.currentStateValue;
    (pu.uShockwaveTime.value as number) = this.shockwaveTime;
    (pu.uKeystrokeImpulse.value as number) = this.keystrokeImpulse;
    (pu.uTokenVelocity.value as number) = this.tokenVelocity;
    (pu.uAudioLevel.value as number) = this.audioLevel;
    (pu.uOvercharge.value as number) = this.currentOvercharge;
    (pu.uBootScale.value as number) = bootScale;
    (pu.uVocalPulse.value as number) = this.vocalPulse;
    (pu.uVocalFormant.value as number) = this.vocalFormant;
    (pu.uMoodTurbulence.value as number) = this.currentMoodTurbulence;
    (pu.uBreathPhase.value as number) = this.vocalBreath;
    (pu.uCoreReadoutActive.value as number) = Math.max(
      this.currentCoreReadoutActive,
      holoPresence * 0.92
    );
    (pu.uRackFocus.value as number) = Math.max(visualRackCalm, holoPresence * 0.95);
    (pu.uStateBOverdrive.value as number) = this.currentStateBOverdrive;
    (pu.uImplosion.value as number) = this.currentImplosion;

    (this.haloMat.uniforms.uTime.value as number) = this.elapsedTime;
    (this.haloMat.uniforms.uAudioLevel.value as number) = Math.max(this.audioLevel, this.vocalPulse);
    (this.haloMat.uniforms.uColor.value as THREE.Color).copy(activeAccent);
    (this.haloMat.uniforms.uOpacityMult.value as number) =
      (1 - visualRackCalm * 0.58) *
      (1 - this.currentCoreReadoutActive * 0.45) *
      THREE.MathUtils.lerp(1.0, 0.36, holoPresence);

    // Diegetic 3D Dual Palm Rings & 2-Hand Spatial Tether (camera-relative, depthTest: false)
    this.spatialHandRig.update({
      dt: clampedDt,
      camera: this.camera,
      primaryColor: this.primaryColor,
      theme: this.currentTheme,
      camCoreDist: camCoreDistNow,
      hologramActive: holoPresence > 0.05,
      elapsedTime: this.elapsedTime
    });

    if (this.gfxMode === 'OVERDRIVE' && this.post) {
      const rawBloom =
        0.24 +
        isCog * 0.10 +
        this.currentStateBOverdrive * 0.14 +
        isSynth * (0.06 + this.tokenVelocity * 0.06) +
        this.phaseLockImpulse * 0.22 +
        this.bloomSurge * 0.55 +
        this.vocalPulse * 0.06 +
        this.currentOvercharge * 0.42;
      const speakBloomLimit = 0.42 - this.speakTransitionFx * 0.10;
      const bloomStrength = Math.min(0.42, rawBloom, speakBloomLimit);
      this.post.update({
        time: this.elapsedTime,
        bloomStrength,
        waveCenter: this.waveCenterUV,
        waveProgress: this.waveProgress,
        waveStrength: this.waveStrength,
        impactBurst: this.impactBurst,
        speakTransition: this.speakTransitionFx,
        faultIntensity: isFault
      });
      this.post.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
