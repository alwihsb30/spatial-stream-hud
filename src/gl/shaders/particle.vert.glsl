attribute vec3 aRandom;

uniform float uTime;
uniform float uState;
uniform vec3 uPointer3D;
uniform vec3 uShockwaveOrigin;
uniform float uShockwaveTime;
uniform float uKeystrokeImpulse;
uniform float uTokenVelocity;
uniform float uAudioLevel;
uniform float uPixelRatio;
uniform float uOvercharge;
uniform float uBootScale;
uniform float uVocalPulse;
uniform float uVocalFormant;
uniform float uMoodTurbulence;
uniform float uBreathPhase;
uniform float uStateBOverdrive;
uniform float uImplosion;

varying float vEnergy;
varying float vDepth;
varying float vFault;
varying float vCenterRadial;
varying float vViewZ;
varying float vBandMix;

// 3D Simplex Noise (Ashima / Ian McEwan, float-safe for WebGL2)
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
  vec3 g2 = snoiseGrad(p + vec3(31.416, -17.32, 23.71));
  return normalize(cross(g1, g2) + vec3(0.0001));
}

void main() {
  float wCog = 1.0 - smoothstep(0.0, 0.5, abs(uState - 1.0));
  float wSynth = 1.0 - smoothstep(0.0, 0.5, abs(uState - 2.0));
  float wFault = 1.0 - smoothstep(0.0, 0.5, abs(uState - 3.0));

  vec3 pos = position;
  float baseRadius = length(position);
  vBandMix = clamp((baseRadius - 0.9) / 3.6, 0.0, 1.0);

  float turb = max(0.38, uMoodTurbulence) + uStateBOverdrive * 0.85;
  float speed = 0.25 * turb + wCog * 1.05 + uStateBOverdrive * 1.65 + wSynth * (0.42 + min(uTokenVelocity, 1.5) * 0.6);

  // Curl turbulence displacement scaled by affective Mood, cognition & STATE_B overdrive
  vec3 flow = curlNoise(pos * (0.52 + turb * 0.32 + wCog * 0.42) + vec3(uTime * speed * 0.38, -uTime * 0.22, aRandom.x));
  float amp = (0.20 + turb * 0.085) + wCog * 0.34 + uStateBOverdrive * 0.26 + wSynth * (0.24 + uAudioLevel * 0.42) + uKeystrokeImpulse * 0.26;
  pos += flow * amp;

  // Cognition & STATE_B Overdrive vortex rotation
  float cogSpinWeight = clamp(wCog + uStateBOverdrive * 0.65, 0.0, 1.35);
  if (cogSpinWeight > 0.01) {
    float spinRate = 1.45 + uStateBOverdrive * 2.35;
    float angle = (1.75 - min(length(pos), 3.6) * 0.34) * uTime * spinRate * min(cogSpinWeight, 1.0);
    float s = sin(angle);
    float c = cos(angle);
    vec2 rotXZ = vec2(pos.x * c - pos.z * s, pos.x * s + pos.z * c);
    pos.xz = mix(pos.xz, rotXZ, min(cogSpinWeight, 1.0));
    pos *= mix(1.0, 0.84 + 0.12 * sin(uTime * (3.2 + uStateBOverdrive * 4.5) + aRandom.y * 6.2831), wCog * 0.85);
  }

  // Pre-CORE_SPEAK brief inward contraction (implosion before ignition shockwave)
  if (uImplosion > 0.002) {
    float pull = mix(1.0, 0.56 + 0.08 * vBandMix, uImplosion);
    pos *= pull;
  }

  // Synthesis harmonic breathing + audio bloom
  if (wSynth > 0.01) {
    float harmonic = 1.03 + 0.06 * sin(uTime * 2.1 + baseRadius * 2.2) + uAudioLevel * 0.09;
    pos *= mix(1.0, harmonic, wSynth);
  }

  // Fault violent quantized glitch scatter
  if (wFault > 0.01) {
    float snap = floor(uTime * 18.0);
    float glitch = snoise(vec3(pos.xy * 3.5, snap + aRandom.z * 10.0));
    pos += normalize(pos + vec3(0.001)) * glitch * 0.65 * wFault;
    pos.x += step(0.65, abs(glitch)) * sign(glitch) * 0.45 * wFault;
  }

  // Cursor 3D gravitational deflection
  vec3 toPointer = pos - uPointer3D;
  float ptrDist = length(toPointer);
  float ptrInfluence = exp(-ptrDist * 0.88);
  pos += normalize(toPointer + vec3(0.0001)) * ptrInfluence * (0.26 + uKeystrokeImpulse * 0.22);

  // Raycast & Core 3D radial shockwave
  if (uShockwaveTime > 0.0 && uShockwaveTime < 1.6) {
    float waveRadius = uShockwaveTime * 5.8;
    float dWave = length(pos - uShockwaveOrigin);
    float ring = exp(-pow((dWave - waveRadius) * 2.2, 2.0));
    float fade = 1.0 - (uShockwaveTime / 1.6);
    pos += normalize(pos - uShockwaveOrigin + vec3(0.0001)) * ring * fade * 0.92;
  }

  // Hold-to-Overcharge intense singularity suction & high-speed vortex
  if (uOvercharge > 0.005) {
    float ocAngle = (2.8 - length(pos) * 0.35) * uTime * 3.6 * uOvercharge;
    float os = sin(ocAngle);
    float oc = cos(ocAngle);
    vec2 ocXZ = vec2(pos.x * oc - pos.z * os, pos.x * os + pos.z * oc);
    pos.xz = mix(pos.xz, ocXZ, uOvercharge * 0.9);
    float suckRadius = 0.32 + 0.06 * sin(uTime * 24.0 + aRandom.x * 6.2831);
    pos *= mix(1.0, suckRadius, uOvercharge * 0.82);
  }

  // Organic Vocal Syllable Pulse + Prosodic Breath Contraction
  if (uVocalPulse > 0.005 || abs(uBreathPhase) > 0.005) {
    float acousticWave = 0.5 + 0.5 * sin(baseRadius * (4.0 + uVocalFormant * 3.0) - uTime * 10.5);
    pos *= 1.0 + uVocalPulse * (0.026 + 0.022 * acousticWave) + uBreathPhase * 0.032;
  }

  // Keep neuro cloud clear of the solid opaque Reactor Core interior (r > 0.64)
  float curLen = length(pos);
  if (curLen < 0.65) {
    pos = normalize(pos + vec3(0.0, 0.001, 0.0)) * 0.65;
  }

  // Cold-Boot radial expansion
  pos *= uBootScale;

  vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float viewZ = -mvPosition.z;
  float sizeNorm = pow(clamp((aRandom.z - 0.3) / 0.9, 0.0, 1.0), 1.55);
  float layerScale = mix(1.12, 0.88, vBandMix);
  float baseSize = (4.4 + sizeNorm * 8.4) * layerScale * (1.0 + uAudioLevel * 0.16 + wSynth * 0.08 + uStateBOverdrive * 0.22 + uOvercharge * 0.34 + uVocalPulse * 0.10);
  gl_PointSize = clamp((baseSize * uPixelRatio) / max(viewZ, 1.12), 1.6, 9.0);
  vViewZ = viewZ;

  vEnergy = clamp(0.42 + ptrInfluence * 0.55 + uAudioLevel * 0.45 + wSynth * 0.24 + uStateBOverdrive * 0.35 + uOvercharge * 0.65 + uVocalPulse * 0.52 + abs(flow.x) * 0.25, 0.0, 1.0);
  vDepth = clamp((-mvPosition.z - 1.8) / 8.5, 0.0, 1.0);
  vFault = wFault;
  vCenterRadial = length(pos.xy);
}
