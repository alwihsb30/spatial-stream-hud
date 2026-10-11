uniform vec3 uColorPrimary;
uniform vec3 uColorCognition;
uniform vec3 uColorFault;
uniform float uState;
uniform float uCoreReadoutActive;
uniform float uRackFocus;
uniform float uStateBOverdrive;

varying float vEnergy;
varying float vDepth;
varying float vFault;
varying float vCenterRadial;
varying float vViewZ;
varying float vBandMix;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float dist = length(uv);
  if (dist > 0.5) {
    discard;
  }

  // Crisp luminous neural node falloff (zero blurry bokeh disc)
  float core = pow(smoothstep(0.5, 0.0, dist), 2.15);
  float hotCenter = smoothstep(0.21, 0.0, dist);

  float wCog = clamp((1.0 - smoothstep(0.0, 0.5, abs(uState - 1.0))) + uStateBOverdrive * 0.35, 0.0, 1.0);
  vec3 stateColor = mix(uColorPrimary, uColorCognition, clamp(wCog * 0.72 + vBandMix * 0.28, 0.0, 1.0));
  stateColor = mix(stateColor, uColorFault, vFault);

  vec3 finalColor = mix(stateColor, vec3(1.0), hotCenter * (0.30 + uStateBOverdrive * 0.16));

  // Calibrated near-camera optical lens fade (smoothstep(0.45, 1.55, vViewZ))
  float nearFade = smoothstep(0.45, 1.55, vViewZ);
  float centerAperture = mix(1.0, smoothstep(0.28, 0.88, vCenterRadial), uCoreReadoutActive * 0.55);

  // Subtle ~28% rack-focus atmospheric dimming so the 3D neuro cloud stays majestic & alive
  float rackDim = mix(1.0, 0.72, uRackFocus);
  float depthFade = mix(0.88, 0.34, vDepth);
  float alpha = core * depthFade * (0.48 + vEnergy * 0.44) * nearFade * centerAperture * rackDim;

  gl_FragColor = vec4(finalColor, alpha);
}
