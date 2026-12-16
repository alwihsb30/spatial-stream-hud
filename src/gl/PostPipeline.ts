import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import postFrag from './shaders/post.frag.glsl?raw';

const POST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export class PostPipeline {
  private composer: EffectComposer;
  private bloomPass: UnrealBloomPass;
  private shockPass: ShaderPass;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    width: number,
    height: number
  ) {
    this.composer = new EffectComposer(renderer);
    this.composer.setPixelRatio(renderer.getPixelRatio());
    this.composer.setSize(width, height);

    const renderPass = new RenderPass(scene, camera);
    this.composer.addPass(renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2))),
      0.24,
      0.42,
      0.68
    );
    this.composer.addPass(this.bloomPass);

    this.shockPass = new ShaderPass({
      uniforms: {
        tDiffuse: { value: null },
        uWaveCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uWaveProgress: { value: 0.0 },
        uWaveStrength: { value: 0.0 },
        uImpactBurst: { value: 0.0 },
        uSpeakTransition: { value: 0.0 },
        uFaultIntensity: { value: 0.0 },
        uTime: { value: 0.0 }
      },
      vertexShader: POST_VERT,
      fragmentShader: postFrag
    });
    this.composer.addPass(this.shockPass);
  }

  public setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    this.bloomPass.setSize(Math.max(1, Math.floor(width / 2)), Math.max(1, Math.floor(height / 2)));
  }

  public update(params: {
    time: number;
    bloomStrength: number;
    waveCenter: THREE.Vector2;
    waveProgress: number;
    waveStrength: number;
    impactBurst: number;
    speakTransition: number;
    faultIntensity: number;
  }): void {
    this.bloomPass.strength = params.bloomStrength;
    const u = this.shockPass.uniforms;
    (u.uTime.value as number) = params.time;
    (u.uWaveCenter.value as THREE.Vector2).copy(params.waveCenter);
    (u.uWaveProgress.value as number) = params.waveProgress;
    (u.uWaveStrength.value as number) = params.waveStrength;
    (u.uImpactBurst.value as number) = params.impactBurst;
    (u.uSpeakTransition.value as number) = params.speakTransition;
    (u.uFaultIntensity.value as number) = params.faultIntensity;
  }

  public getBloomThreshold(): number {
    return this.bloomPass.threshold;
  }

  public render(): void {
    this.composer.render();
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.composer.dispose();
  }
}
