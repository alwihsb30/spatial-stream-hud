import { evaluateParametricPointCloud, HOLOGRAM_STAGE_MAX_RADIUS } from '../gl/hologram-math';
import type { HologramParametricSpec } from '../types/protocol';

export interface ParametricWorkerRequest {
  requestId: string;
  spec: HologramParametricSpec;
  particleCount: number;
  maxRadius?: number;
}

export type ParametricWorkerResponse =
  | {
      requestId: string;
      ok: true;
      positions: Float32Array;
      layers: Float32Array;
      elapsedMs: number;
    }
  | {
      requestId: string;
      ok: false;
      error: string;
    };

const workerCtx = self as unknown as {
  postMessage: (msg: ParametricWorkerResponse, transfer?: Transferable[]) => void;
  onmessage: ((ev: MessageEvent<ParametricWorkerRequest>) => void) | null;
};

workerCtx.onmessage = (ev: MessageEvent<ParametricWorkerRequest>) => {
  const req = ev.data;
  if (!req || typeof req.requestId !== 'string') return;

  const t0 = performance.now();
  try {
    const { positions, layers } = evaluateParametricPointCloud(
      req.spec,
      req.particleCount,
      req.maxRadius ?? HOLOGRAM_STAGE_MAX_RADIUS
    );
    const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
    workerCtx.postMessage(
      {
        requestId: req.requestId,
        ok: true,
        positions,
        layers,
        elapsedMs
      },
      [positions.buffer, layers.buffer]
    );
  } catch (err) {
    workerCtx.postMessage({
      requestId: req.requestId,
      ok: false,
      error: err instanceof Error ? err.message : 'Parametric evaluation failed.'
    });
  }
};
