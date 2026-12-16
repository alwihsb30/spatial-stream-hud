uniform sampler2D tDiffuse;
uniform vec2 uWaveCenter;
uniform float uWaveProgress;
uniform float uWaveStrength;
uniform float uImpactBurst;
uniform float uSpeakTransition;
uniform float uFaultIntensity;
uniform float uTime;

varying vec2 vUv;

void main() {
  vec2 uv = vUv;
  vec2 centered = uv - vec2(0.5);
  float edgeDist = length(centered);

  // Ballistic Impact Radial Lens Kick (snap-zoom & Phase-Lock)
  float impact = clamp(uImpactBurst, 0.0, 0.42);
  float wave = clamp(uWaveStrength, 0.0, 0.42);

  if (impact > 0.001) {
    float barrel = edgeDist * edgeDist * impact * 0.028;
    uv -= centered * barrel;
  }

  float splitScale = mix(1.0, 0.58, clamp(uSpeakTransition, 0.0, 1.0));
  float aberration =
    (uFaultIntensity * 0.0055 + impact * (0.002 + edgeDist * 0.005)) * splitScale;

  // Radial Shockwave UV distortion
  if (wave > 0.001) {
    vec2 dir = uv - uWaveCenter;
    float dist = length(dir);
    float radius = uWaveProgress * 1.22;
    float band = exp(-pow((dist - radius) * 13.0, 2.0));
    vec2 offset = normalize(dir + vec2(0.0001)) * band * wave * 0.018;
    uv -= offset;
    aberration += band * wave * 0.006 * splitScale;
  }

  // Chromatic RGB dispersion along radial vector + subtle horizontal split
  vec4 baseSample = texture2D(tDiffuse, uv);
  vec2 radialDir = normalize(centered + vec2(0.0001));
  vec2 shift = radialDir * aberration + vec2(aberration * 0.45, 0.0);
  float r = texture2D(tDiffuse, clamp(uv + shift, 0.001, 0.999)).r;
  float g = baseSample.g;
  float b = texture2D(tDiffuse, clamp(uv - shift, 0.001, 0.999)).b;

  vec3 color = vec3(r, g, b);

  // Subtle tactical scanline + edge vignette
  float scan = sin(vUv.y * 720.0 + uTime * 2.0) * 0.010;
  color -= scan;

  float vig = smoothstep(0.98, 0.26, edgeDist);
  color *= mix(0.74, 1.0, vig);

  gl_FragColor = vec4(color, baseSample.a);
}
