/**
 * Permanent GPU Shape-Shifting Particle Hologram Shaders (WebGL2 / GLSL).
 * Morphs smoothly between dual pre-allocated target buffers (`aPosA` -> `aPosB`)
 * driven by `uMorphProgress` [0..1] and analytical 3D Curl Noise turbulence peaking
 * mid-transition so the orb shatters into luminous swirling dust before locking tight.
 */

export const HOLOGRAM_PARTICLE_VERT = /* glsl */ `
attribute vec3 aPosA;
attribute vec3 aPosB;
attribute vec2 aLayerPair;
attribute vec4 aSeed;

uniform float uTime;
uniform float uMorphProgress;
uniform float uVisibility;
uniform float uPixelRatio;
uniform float uBootScale;
uniform float uAudioLevel;
uniform float uVocalPulse;
uniform float uStateBOverdrive;
uniform float uRackFocus;
uniform vec3 uPointer3D;
uniform float uDissolveMode;
uniform float uExplode;
uniform float uHandScale;

varying float vLayer;
varying float vMorphBell;
varying float vDepth;
varying float vViewZ;
varying float vSpark;
varying float vCenterRadial;

// Ashima / Ian McEwan float-safe 3D Simplex Noise gradient for divergence-free Curl Noise
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

vec3 snoiseGrad(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod289(i);
  vec4 p = permute(permute(permute(
             i.z + vec4(0.0, i1.z, i2.z, 1.0))
           + i.y + vec4(0.0, i1.y, i2.y, 1.0))
           + i.x + vec4(0.0, i1.x, i2.x, 1.0));

  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  vec4 m2 = m * m;
  vec4 m3 = m2 * m;
  vec4 m4 = m2 * m2;
  vec4 px = vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3));

  vec3 grad =
    m4.x * p0 - 8.0 * m3.x * px.x * x0 +
    m4.y * p1 - 8.0 * m3.y * px.y * x1 +
    m4.z * p2 - 8.0 * m3.z * px.z * x2 +
    m4.w * p3 - 8.0 * m3.w * px.w * x3;
  return 42.0 * grad;
}

vec3 curlNoise(vec3 p) {
  vec3 g1 = snoiseGrad(p);
  vec3 g2 = snoiseGrad(p + vec3(29.17, -19.43, 17.83));
  return normalize(cross(g1, g2) + vec3(0.0001));
}

void main() {
  // Staggered organic peel wave so particles shatter & lock fluidly across the silhouette
  float stagger = aSeed.z * 0.22;
  float localT = clamp((uMorphProgress * 1.22 - stagger), 0.0, 1.0);
  float easeT = localT * localT * (3.0 - 2.0 * localT);

  vec3 pos = mix(aPosA, aPosB, easeT);
  float layer = mix(aLayerPair.x, aLayerPair.y, easeT);

  // Bell curve peaking at mid-transition (easeT = 0.5) drives divergence-free 3D Curl Noise shatter
  // Clamp float32 sin(pi) < 0 and guard pow(0, y) so settled vertices never produce NaN
  float morphBell = max(0.0, sin(easeT * 3.14159265));
  float bellSharp = morphBell > 1e-5 ? pow(morphBell, 1.15) : 0.0;

  if (bellSharp > 0.002) {
    vec3 noiseCoord = pos * 1.12 + vec3(uTime * 0.62, -uTime * 0.46, aSeed.x * 6.2831853);
    vec3 curl = curlNoise(noiseCoord);
    float dispScale = mix(0.86, 0.72, uDissolveMode) * (0.72 + aSeed.w * 0.56);
    pos += curl * (bellSharp * dispScale);

    // Subtle mid-flight vortex twist around vertical axis
    float swirlAngle = bellSharp * (1.18 - min(length(pos), 2.0) * 0.24) * (1.0 - 2.0 * uDissolveMode);
    float cs = cos(swirlAngle);
    float sn = sin(swirlAngle);
    pos.xz = vec2(pos.x * cs - pos.z * sn, pos.x * sn + pos.z * cs);
  }

  // Tight settled micro-shimmer + acoustic/vocal breathing so locked hologram feels alive yet razor-sharp
  float settleMask = 1.0 - bellSharp;
  float microPhase = uTime * 1.9 + aSeed.x * 12.56637 + layer * 4.2;
  vec3 microJitter = vec3(
    sin(microPhase),
    cos(microPhase * 1.17 + aSeed.z * 6.283),
    sin(microPhase * 0.83 - aSeed.w * 6.283)
  ) * (0.0075 * settleMask);
  pos += microJitter;

  // Subtle vocal/audio harmonic pulse when settled
  float acousticLift = 1.0 + (uVocalPulse * 0.024 + uAudioLevel * 0.018) * settleMask;
  pos *= acousticLift;

  // Gentle 3D cursor magnetic deflection (tightened so silhouette never loses fidelity)
  vec3 toPtr = pos - uPointer3D;
  float ptrDist = length(toPtr);
  float ptrInfluence = exp(-ptrDist * 1.65) * settleMask * (1.0 - uRackFocus * 0.75);
  pos += normalize(toPtr + vec3(0.0001)) * ptrInfluence * 0.085;

  if (uExplode > 0.001) {
    vec3 radialDir = normalize(pos + vec3(0.0001));
    vec3 explodeCurl = curlNoise(pos * 1.35 + vec3(0.0, uTime * 0.25, aSeed.x * 6.2831853));
    float explodeAmp = uExplode * (0.32 + aSeed.w * 0.44);
    pos += radialDir * explodeAmp + explodeCurl * (uExplode * 0.14);
  }

  pos *= clamp(uHandScale, 0.55, 1.85);
  float maxStageR = length(pos);
  if (maxStageR > 3.6) {
    pos *= 3.6 / maxStageR;
  }

  pos *= uBootScale;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float viewZ = -mvPosition.z;
  float sizeBase = mix(5.2, 9.6, aSeed.y);
  float morphSizeBoost = 1.0 + bellSharp * 0.42 + uVocalPulse * 0.14 + uStateBOverdrive * 0.16;
  gl_PointSize = clamp((sizeBase * morphSizeBoost * uPixelRatio) / max(viewZ, 0.42), 1.75, 7.6);

  vLayer = layer;
  vMorphBell = bellSharp;
  vDepth = clamp((viewZ - 0.15) / 5.5, 0.0, 1.0);
  vViewZ = viewZ;
  vSpark = 0.5 + 0.5 * sin(uTime * 3.4 + aSeed.x * 31.4159 + aSeed.z * 12.566);
  vCenterRadial = length(pos.xy);
}
`;

export const HOLOGRAM_PARTICLE_FRAG = /* glsl */ `
uniform vec3 uColorPrimary;
uniform vec3 uColorCognition;
uniform vec3 uColorAccent;
uniform float uVisibility;
uniform float uRackFocus;
uniform float uCoreReadoutActive;
uniform float uClassroomBoost;
uniform float uDoomsdayBoost;

varying float vLayer;
varying float vMorphBell;
varying float vDepth;
varying float vViewZ;
varying float vSpark;
varying float vCenterRadial;

void main() {
  if (uVisibility <= 0.002) discard;

  vec2 uv = gl_PointCoord - vec2(0.5);
  float dist = length(uv);
  if (dist > 0.5) discard;

  // Crisp luminous holographic dust falloff (monotonic smoothstep + guarded pow for GLSL ES portability)
  float edgeMask = 1.0 - smoothstep(0.0, 0.5, dist);
  float core = edgeMask > 1e-5 ? pow(edgeMask, 2.05) : 0.0;
  float hotCenter = 1.0 - smoothstep(0.0, 0.22, dist);

  // Theme-faithful layered gradient: primary -> cognition -> secondary accent
  vec3 col = mix(uColorPrimary, uColorCognition, clamp(vLayer * 0.78, 0.0, 1.0));
  col = mix(col, uColorAccent, clamp(vMorphBell * 0.55 + vSpark * 0.14, 0.0, 0.72));

  // Arcane emerald-white shimmer in DOOMSDAY; crisp high-contrast cyan-white in CLASSROOM
  float whiteCoreMix = 0.30 + hotCenter * 0.38 + vMorphBell * 0.24 + uClassroomBoost * 0.22 + uDoomsdayBoost * 0.08;
  vec3 finalColor = mix(col, vec3(1.0), clamp(whiteCoreMix * hotCenter + vMorphBell * 0.18, 0.0, 0.85));

  // Interior optical near-clip fade, close-range additive overdraw calm, rack-focus & CORE_SPEAK clarity
  float nearFade = smoothstep(0.06, 0.28, vViewZ);
  float closeCalm = mix(0.58, 1.0, smoothstep(0.16, 0.95, vViewZ));
  float rackDim = mix(1.0, 0.38, uRackFocus);
  float readoutDim = mix(1.0, smoothstep(0.32, 1.05, vCenterRadial) * 0.72 + 0.18, uCoreReadoutActive * 0.65);
  float depthFade = mix(0.95, 0.42, vDepth);

  float alpha = core * depthFade * (0.56 + vSpark * 0.24 + vMorphBell * 0.22) * nearFade * closeCalm * rackDim * readoutDim * uVisibility;
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(finalColor, min(0.96, alpha));
}
`;
