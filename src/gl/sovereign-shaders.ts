/**
 * Sovereign Core (Machined Iris & Astrolabe) and Precision Machined Hardware GLSL shaders.
 * Strictly preserves all theme/mood/speech/overcharge reactivity while maintaining crisp dark
 * contrast behind the floating Inspector Pod (`uRackFocus`) and Core Pulse Word (`uCoreReadoutActive`).
 */

export const SOVEREIGN_CORE_VERT = /* glsl */ `
varying vec3 vNormalDir;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying float vViewDistance;
void main() {
  vLocalPos = position;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalDir = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  vViewDistance = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

export const SOVEREIGN_CORE_FRAG = /* glsl */ `
uniform vec3 uBgColor;
uniform vec3 uPrimaryColor;
uniform vec3 uSecondaryColor;
uniform float uTime;
uniform float uCognitionFactor;
uniform float uStateBOverdrive;
uniform float uMoodTurbulence;
uniform float uVocalPulse;
uniform float uBreathPhase;
uniform float uOvercharge;
uniform float uCoreReadoutActive;
uniform float uRackFocus;
uniform float uKineticSpin;
uniform float uKineticPulse;
uniform float uBrakeFlash;
uniform float uNearPlane;
uniform float uCameraCoreDist;

varying vec3 vNormalDir;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying float vViewDistance;

vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

float snoise(vec3 v) {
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
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

// 3-octave ridged plasma FBM (disciplined laminar containment arcs, lower ALU than 4-octave)
float fbmLaminar(vec3 p) {
  float sum = 0.0;
  float amp = 0.56;
  for (int i = 0; i < 3; i++) {
    sum += amp * (1.0 - abs(snoise(p)));
    p = p * 2.12 + vec3(1.6, -2.1, 1.3);
    amp *= 0.48;
  }
  return sum;
}

void main() {
  vec3 N = normalize(vNormalDir);
  vec3 V = normalize(vViewDir);
  if (!gl_FrontFacing) N = -N;
  vec3 S = normalize(vLocalPos);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);

  // 1. Deep Obsidian-Titanium Reactor Substrate (100% opaque physical mass)
  vec3 obsidianBase = mix(vec3(0.008, 0.012, 0.019), uBgColor * 0.58, 0.48);

  // Subtle architectural view-space specular sheen across the containment sphere
  vec3 keyDir = normalize(vec3(0.42, 0.68, 0.60));
  vec3 halfVec = normalize(keyDir + V);
  float specSheen = pow(max(dot(N, halfVec), 0.0), 32.0) * 0.14;

  // 2. Refined Subsurface Laminar Magnetic-Containment Plasma Currents
  float boilSpeed = 0.24 + uMoodTurbulence * 0.22 + uCognitionFactor * 0.90 + uStateBOverdrive * 1.75 + uOvercharge * 2.25 + uKineticSpin * 0.34;
  // Gentle swirl around the core polar axis
  float swirlA = uTime * (0.14 + uCognitionFactor * 0.28 + uStateBOverdrive * 0.45);
  float cs = cos(swirlA);
  float sn = sin(swirlA);
  vec3 rotS = vec3(S.x * cs - S.z * sn, S.y, S.x * sn + S.z * cs);
  vec3 pCoord = rotS * 2.75 + vec3(uTime * boilSpeed * 0.28, -uTime * boilSpeed * 0.22, uTime * boilSpeed * 0.16);

  vec3 warp = vec3(
    snoise(pCoord * 0.88),
    snoise(pCoord * 0.88 + vec3(4.1, 2.3, -1.9)),
    snoise(pCoord * 0.88 + vec3(-2.6, 5.1, 3.0))
  );

  float ridgeMain = fbmLaminar(pCoord + warp * (0.62 + uCognitionFactor * 0.34 + uStateBOverdrive * 0.44));
  float filament = pow(clamp(ridgeMain, 0.0, 1.08), 4.1);
  float fineArc = pow(clamp(1.0 - abs(snoise(pCoord * 2.65 - warp * 0.78)), 0.0, 1.0), 6.2);
  float deepCurrent = smoothstep(0.44, 0.92, ridgeMain) * 0.20;

  // 3. Precision Etched Spherical Astrolabe Micro-Engraving (emerges razor-sharp in colossal super-zoom!)
  float lat = asin(clamp(S.y, -1.0, 1.0));
  float safeLonX = (abs(S.x) + abs(S.z) < 1e-5) ? 1e-5 : S.x;
  float lon = atan(S.z, safeLonX);
  // Equatorial + ±30° + ±60° containment groove channels
  float latFreq = lat * (6.0 / 3.14159265);
  float latDist = abs(fract(latFreq + 0.5) - 0.5);
  float latLine = 1.0 - smoothstep(0.012, 0.036, latDist);
  // 12 calibrated meridian channels (30° steps), suppressed right at the poles to avoid pinching
  float poleMask = smoothstep(0.96, 0.82, abs(S.y));
  float lonFreq = lon * (6.0 / 3.14159265);
  float lonDist = abs(fract(lonFreq + 0.5) - 0.5);
  float lonLine = (1.0 - smoothstep(0.009, 0.028, lonDist)) * poleMask;
  // Subtle equatorial vernier tick band
  float eqBand = 1.0 - smoothstep(0.045, 0.075, abs(S.y));
  float eqTicks = (1.0 - smoothstep(0.06, 0.16, abs(fract(lon * (36.0 / 6.2831853) + 0.5) - 0.5))) * eqBand;
  // Concentric iris-recess ring around the poles
  float polarRing = 1.0 - smoothstep(0.010, 0.028, abs(abs(S.y) - 0.865));
  // Subtle harmonic acoustic containment ripple from vocal pulse + breath
  float acousticWave = 0.5 + 0.5 * sin(abs(S.y) * 18.0 - uTime * 5.2 + uBreathPhase * 3.0);
  float acousticRing = pow(acousticWave, 4.0) * (uVocalPulse * 0.42 + abs(uBreathPhase) * 0.14);
  // Polar-to-equatorial kinetic containment ripple from Core taps & overcharge discharges
  float kineticWave = 0.5 + 0.5 * cos(abs(S.y) * 14.0 - uTime * 9.5);
  float kineticRipple = pow(kineticWave, 3.0) * uKineticPulse * 0.52;

  float etchMask = clamp(max(max(latLine * 0.65, lonLine * 0.52), max(eqTicks * 0.58, polarRing * 0.85)), 0.0, 1.0);
  // Engraved dark shadow groove beside luminous micro-etching for machined depth
  float grooveDarken = 1.0 - etchMask * 0.35;

  // 4. Legibility & Contrast Protection Masks:
  //    - During CORE_SPEAK (uCoreReadoutActive), calm center face so Core Pulse Word stays razor-crisp
  //    - During Inspector Pod super-zoom (uRackFocus), tame bright center plasma so floating Pod text stays ultra-legible
  float centerMask = smoothstep(0.28, 0.86, ndotv);
  float speakCalm = mix(1.0, 0.08, centerMask * uCoreReadoutActive);
  float podContrastCalm = mix(1.0, 0.62, centerMask * uRackFocus);
  float combinedCalm = speakCalm * podContrastCalm;

  float energyBoost = 0.48 + uCognitionFactor * 0.40 + uStateBOverdrive * 0.48 + uVocalPulse * 0.34 + uOvercharge * 0.68 + uKineticSpin * 0.24 + uKineticPulse * 0.34;
  float veinLuminance = min(1.18, (filament * 0.72 + fineArc * 0.56 + deepCurrent + acousticRing + kineticRipple) * energyBoost) * combinedCalm;

  vec3 veinColor = mix(uSecondaryColor, uPrimaryColor, clamp(filament * 1.12, 0.0, 1.0));
  veinColor = mix(veinColor, vec3(1.0), clamp(fineArc * (0.26 + uStateBOverdrive * 0.24 + uOvercharge * 0.32), 0.0, 0.68));

  // Crisp luminous etching highlights along machined spherical calibration channels
  float etchGain = (0.14 + 0.20 * (1.0 - ndotv) + uVocalPulse * 0.14 + uCognitionFactor * 0.10 + uOvercharge * 0.22 + uKineticSpin * 0.12 + uKineticPulse * 0.18 + uBrakeFlash * 0.28) * mix(1.0, 0.24, centerMask * uCoreReadoutActive);
  vec3 etchColor = mix(uPrimaryColor, vec3(0.95, 0.98, 1.0), 0.22);

  // 5. Disciplined Fresnel Containment Rim (keeps dark interior architectural while edge glows crisply)
  float fresnel = pow(1.0 - ndotv, 2.75);
  float hotRim = pow(1.0 - ndotv, 6.2);
  float rimGain = (0.86 + uCognitionFactor * 0.30 + uStateBOverdrive * 0.40 + uVocalPulse * 0.30 + uOvercharge * 0.72 + uKineticSpin * 0.22 + uKineticPulse * 0.24 + uBrakeFlash * 0.38) * mix(1.0, 0.84, uRackFocus);

  vec3 color = obsidianBase * grooveDarken;
  color += mix(uPrimaryColor, vec3(0.88, 0.94, 1.0), 0.55) * specSheen * (1.0 - uCoreReadoutActive * 0.65);
  color += veinColor * veinLuminance * (0.52 + 0.48 * (1.0 - ndotv * 0.45));
  color += etchColor * etchMask * etchGain;
  color = mix(color, uPrimaryColor * 1.08, clamp(fresnel * rimGain, 0.0, 0.88));
  color += vec3(1.0) * hotRim * (0.28 + uStateBOverdrive * 0.22 + uOvercharge * 0.34 + uBrakeFlash * 0.32);

  // Seamless exterior-opaque -> interior plasma containment chamber pass-through
  float exteriorMask = smoothstep(0.58, 0.92, uCameraCoreDist);
  float nearMembrane = smoothstep(uNearPlane + 0.03, uNearPlane + 0.30, vViewDistance);
  float interiorChamber = clamp(0.36 + fresnel * 0.38 + etchMask * 0.22 + veinLuminance * 0.18, 0.24, 0.88);
  float chamberAlpha = gl_FrontFacing
    ? mix(nearMembrane * 0.76, 1.0, exteriorMask)
    : mix(interiorChamber * nearMembrane, 1.0, exteriorMask);
  if (!gl_FrontFacing) {
    color += mix(uPrimaryColor, uSecondaryColor, 0.45) * (0.12 + fresnel * 0.24) * (1.0 - exteriorMask);
  }
  float alpha = clamp(chamberAlpha, 0.0, 1.0);
  if (alpha < 0.004) discard;

  gl_FragColor = vec4(color, alpha);
}
`;

/**
 * Machined Dark Obsidian-Titanium Hardware Shader for:
 *  - Astrolabe segmented bezel plates & armillary lugs
 *  - All 5 precision 3D satellite instrument solid bodies
 * Produces crisp beveled metallic planes & Fresnel edge catch without blooming out overlaid LineSegments.
 */
export const MACHINED_CHASSIS_VERT = /* glsl */ `
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;
void main() {
  vLocalPos = position;
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

export const MACHINED_CHASSIS_FRAG = /* glsl */ `
uniform vec3 uBgColor;
uniform vec3 uPrimaryColor;
uniform float uActiveBoost;
uniform float uRackDim;
uniform float uKineticSheen;

varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;

void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewDir);
  if (!gl_FrontFacing) N = -N;

  // Dual studio directional key + cool rim lighting for crisp machined chamfer readability
  vec3 L1 = normalize(vec3(0.46, 0.72, 0.52));
  vec3 L2 = normalize(vec3(-0.62, -0.34, 0.70));
  vec3 H1 = normalize(L1 + V);

  float diff1 = max(dot(N, L1), 0.0);
  float diff2 = max(dot(N, L2), 0.0);
  float spec1 = pow(max(dot(N, H1), 0.0), 26.0);
  float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.85);

  // Subtle brushed-titanium micro-grain along local geometry axes
  float grain = 0.94 + 0.06 * sin((vLocalPos.x * 190.0 + vLocalPos.y * 140.0 + vLocalPos.z * 170.0));

  vec3 darkMetal = mix(vec3(0.018, 0.026, 0.038), uBgColor * 1.45, 0.45) * grain;
  vec3 facetTint = mix(vec3(0.065, 0.088, 0.118), uPrimaryColor * 0.24, 0.42);
  vec3 rimTint = mix(uPrimaryColor, vec3(0.92, 0.97, 1.0), 0.22);

  float boost = 1.0 + uActiveBoost * 0.45 + uKineticSheen * 0.32;
  vec3 color = darkMetal;
  color += facetTint * (diff1 * 0.52 + diff2 * 0.24) * boost;
  color += rimTint * (spec1 * (0.20 + uActiveBoost * 0.14 + uKineticSheen * 0.22) + fresnel * (0.28 + uActiveBoost * 0.22 + uKineticSheen * 0.24));
  color *= uRackDim;

  gl_FragColor = vec4(color, 1.0);
}
`;

/**
 * GPU-Articulated Iris Shutter Blade Vertex Shader (Solid Machined Blades).
 * Smoothly pivots each blade around its individual `aBladePivot` hinge in ring XY plane by `uApertureAngle` + traveling flutter.
 */
export const IRIS_BLADE_SOLID_VERT = /* glsl */ `
attribute vec3 aBladePivot;
attribute vec2 aBladeMeta;

uniform float uApertureAngle;
uniform float uBladeFlutter;
uniform float uTime;

varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;

void main() {
  // Positive aperture angle flares blade tips smoothly outward around each blade's hinge
  float bladeWave = sin(aBladeMeta.y * 6.2831853 * 2.0 - uTime * 22.0);
  float effectiveAperture = clamp(uApertureAngle + uBladeFlutter * bladeWave, -0.042, 0.088);
  float ang = -effectiveAperture;
  float c = cos(ang);
  float s = sin(ang);

  vec3 rel = position - aBladePivot;
  vec3 rotRel = vec3(
    rel.x * c - rel.y * s,
    rel.x * s + rel.y * c,
    rel.z
  );
  vec3 displaced = aBladePivot + rotRel;

  vec3 rotNorm = vec3(
    normal.x * c - normal.y * s,
    normal.x * s + normal.y * c,
    normal.z
  );

  vLocalPos = displaced;
  vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
  vNormalView = normalize(normalMatrix * rotNorm);
  vViewDir = normalize(-mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

/**
 * GPU-Articulated Iris Shutter Blade Edge Vertex & Fragment Shaders (Luminous Bevel Seams).
 * Uses the exact same pivot & flutter transform as `IRIS_BLADE_SOLID_VERT` so glowing edges stay 100% locked.
 */
export const IRIS_BLADE_LINE_VERT = /* glsl */ `
attribute vec3 aBladePivot;
attribute vec2 aBladeMeta;

uniform float uApertureAngle;
uniform float uBladeFlutter;
uniform float uTime;

varying float vBladeIndex;
varying float vViewDistance;

void main() {
  float bladeWave = sin(aBladeMeta.y * 6.2831853 * 2.0 - uTime * 22.0);
  float effectiveAperture = clamp(uApertureAngle + uBladeFlutter * bladeWave, -0.042, 0.088);
  float ang = -effectiveAperture;
  float c = cos(ang);
  float s = sin(ang);

  vec3 rel = position - aBladePivot;
  vec3 displaced = aBladePivot + vec3(
    rel.x * c - rel.y * s,
    rel.x * s + rel.y * c,
    rel.z
  );

  vBladeIndex = aBladeMeta.y;
  vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
  vViewDistance = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

export const IRIS_BLADE_LINE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uTime;
uniform float uEnergyPulse;
uniform float uNearPlane;

varying float vBladeIndex;
varying float vViewDistance;

void main() {
  // Subtle harmonic travel wave around the 12 iris shutter leaves
  float wave = 0.82 + 0.18 * sin(vBladeIndex * 6.2831853 * 2.0 - uTime * 2.6);
  vec3 col = mix(uColor, vec3(1.0), 0.14 + uEnergyPulse * 0.24);
  float nearFade = smoothstep(uNearPlane + 0.02, uNearPlane + 0.18, vViewDistance);
  float alpha = clamp(uOpacity * wave, 0.0, 0.95) * nearFade;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

/**
 * Expanding 3D Tactical Sonar Sweep Spherical Shell Shaders.
 */
export const SONAR_SWEEP_VERT = /* glsl */ `
varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying float vViewDistance;

void main() {
  vLocalPos = normalize(position);
  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vNormalView = normalize(normalMatrix * normal);
  vViewDir = normalize(-mvPos.xyz);
  vViewDistance = -mvPos.z;
  gl_Position = projectionMatrix * mvPos;
}
`;

export const SONAR_SWEEP_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
uniform float uProgress;
uniform float uNearPlane;
uniform float uRackFocus;

varying vec3 vNormalView;
varying vec3 vViewDir;
varying vec3 vLocalPos;
varying float vViewDistance;

void main() {
  vec3 N = normalize(vNormalView);
  vec3 V = normalize(vViewDir);
  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.6);

  float lat = asin(clamp(vLocalPos.y, -1.0, 1.0));
  float safeLonX = (abs(vLocalPos.x) + abs(vLocalPos.z) < 1e-5) ? 1e-5 : vLocalPos.x;
  float lon = atan(vLocalPos.z, safeLonX);

  float latLine = 1.0 - smoothstep(0.014, 0.042, abs(fract(lat * (6.0 / 3.14159265) + 0.5) - 0.5));
  float poleMask = smoothstep(0.95, 0.78, abs(vLocalPos.y));
  float lonLine = (1.0 - smoothstep(0.012, 0.036, abs(fract(lon * (6.0 / 3.14159265) + 0.5) - 0.5))) * poleMask;
  float eqRing = 1.0 - smoothstep(0.018, 0.055, abs(vLocalPos.y));
  float pulseBand = exp(-pow((vLocalPos.y - cos(uProgress * 3.14159265)) * 4.5, 2.0));

  float nearFade = smoothstep(uNearPlane + 0.35, uNearPlane + 1.65, vViewDistance);
  float rackDim = mix(1.0, 0.55, uRackFocus);

  float pattern = fresnel * 0.75 + max(latLine * 0.42, lonLine * 0.34) + eqRing * 0.45 + pulseBand * 0.35;
  float alpha = min(0.30, pattern * uStrength * 0.34 * nearFade * rackDim);
  if (alpha < 0.004) discard;

  vec3 col = mix(uColor, vec3(1.0), fresnel * 0.35 + eqRing * 0.20);
  gl_FragColor = vec4(col, alpha);
}
`;
