import { SerializedMedia, StagedMedia } from '../types/protocol';
import { audioEngine } from './audio-engine';
import { blobToBase64Data } from './vault-db';

const MAX_DIMENSION = 1536;

function encodeCanvasToBlob(
  canvas: HTMLCanvasElement,
  mime: 'image/webp' | 'image/jpeg',
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), mime, quality);
  });
}

/**
 * Guardrail 4: Ensures resulting StagedMedia.mimeType strictly matches the actual encoded Blob type.
 */
export async function compressDrawableToMedia(
  source: HTMLVideoElement | ImageBitmap,
  srcWidth: number,
  srcHeight: number,
  name: string
): Promise<StagedMedia> {
  const scale = Math.min(1, MAX_DIMENSION / Math.max(1, Math.max(srcWidth, srcHeight)));
  const w = Math.max(1, Math.round(srcWidth * scale));
  const h = Math.max(1, Math.round(srcHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D Canvas context unavailable for optical compression');
  }
  ctx.drawImage(source, 0, 0, w, h);

  let blob = await encodeCanvasToBlob(canvas, 'image/webp', 0.85);
  if (!blob || blob.type !== 'image/webp') {
    blob = await encodeCanvasToBlob(canvas, 'image/jpeg', 0.86);
  }
  if (!blob) {
    throw new Error('Failed to encode optical frame');
  }

  const mimeType: StagedMedia['mimeType'] =
    blob.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

  return {
    id: `med_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name,
    mimeType,
    blob,
    previewUrl: URL.createObjectURL(blob),
    width: w,
    height: h,
    sizeBytes: blob.size
  };
}

export async function compressFileToMedia(file: File): Promise<StagedMedia> {
  const bitmap = await createImageBitmap(file);
  try {
    return await compressDrawableToMedia(bitmap, bitmap.width, bitmap.height, file.name);
  } finally {
    bitmap.close();
  }
}

export async function serializeStagedMedia(items: StagedMedia[]): Promise<SerializedMedia[]> {
  const out: SerializedMedia[] = [];
  for (const item of items) {
    const data = await blobToBase64Data(item.blob);
    out.push({
      mimeType: item.mimeType,
      data,
      sizeBytes: item.sizeBytes
    });
  }
  return out;
}

export class OpticalLinkController {
  private modal: HTMLElement;
  private videoEl: HTMLVideoElement;
  private placeholderEl: HTMLElement;
  private statusEl: HTMLElement;
  private snapBtn: HTMLButtonElement;
  private fileInput: HTMLInputElement;

  private activeStream: MediaStream | null = null;
  private onCapture: (media: StagedMedia) => void;

  constructor(onCapture: (media: StagedMedia) => void) {
    this.onCapture = onCapture;
    this.modal = document.getElementById('optical-modal')!;
    this.videoEl = document.getElementById('optical-video') as HTMLVideoElement;
    this.placeholderEl = document.getElementById('optical-placeholder')!;
    this.statusEl = document.getElementById('optical-status')!;
    this.snapBtn = document.getElementById('btn-opt-snap') as HTMLButtonElement;
    this.fileInput = document.getElementById('optical-file-input') as HTMLInputElement;

    this.bindEvents();
  }

  private bindEvents(): void {
    document.getElementById('btn-opt-close')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.close();
    });

    document.getElementById('btn-opt-webcam')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      void this.startWebcam();
    });

    document.getElementById('btn-opt-screen')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      void this.startScreenCapture();
    });

    document.getElementById('btn-opt-file')?.addEventListener('click', () => {
      audioEngine.playClickPulse();
      this.fileInput.click();
    });

    this.fileInput.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files || []);
      this.fileInput.value = '';
      if (files.length === 0) return;
      void this.ingestFiles(files);
      this.close();
    });

    this.snapBtn.addEventListener('click', () => {
      void this.snapActiveVideoFrame();
    });

    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });
  }

  public open(): void {
    this.modal.classList.add('is-open');
    this.statusEl.textContent = 'READY // AUTO-DOWNSCALE MAX 1536PX WEBP';
  }

  public async openWithMode(
    mode: 'webcam' | 'screen'
  ): Promise<{ status: string; mode: string; note: string }> {
    this.open();
    try {
      if (mode === 'screen') {
        await this.startScreenCapture();
      } else {
        await this.startWebcam();
      }
      const isLive = Boolean(this.activeStream);
      return {
        status: isLive ? 'VIEWFINDER_ACTIVE' : 'PERMISSION_OR_USER_PENDING',
        mode,
        note: this.statusEl.textContent || 'Optical modal opened.'
      };
    } catch (err) {
      return {
        status: 'OPTICAL_FALLBACK',
        mode,
        note: err instanceof Error ? err.message : 'Optical acquisition awaiting user interaction.'
      };
    }
  }

  public close(): void {
    this.stopActiveStream();
    this.modal.classList.remove('is-open');
  }

  public async ingestFiles(files: File[]): Promise<void> {
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      try {
        const media = await compressFileToMedia(file);
        audioEngine.playOpticalShutter();
        this.onCapture(media);
      } catch (err) {
        this.statusEl.textContent = `OPTICAL ERR // ${err instanceof Error ? err.message : 'Decode failed'}`;
      }
    }
  }

  private async startWebcam(): Promise<void> {
    this.stopActiveStream();
    if (!navigator.mediaDevices?.getUserMedia) {
      this.statusEl.textContent = 'WEBCAM UNAVAILABLE IN THIS CONTEXT';
      audioEngine.playFault();
      return;
    }
    try {
      this.statusEl.textContent = 'INITIALIZING WEBCAM FEED...';
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 } }
      });
      this.attachStream(stream, 'WEBCAM LIVE // PRESS [SNAP_FRAME]');
    } catch (err) {
      this.statusEl.textContent = `WEBCAM DENIED // ${err instanceof Error ? err.message : 'Permission blocked'}`;
      audioEngine.playFault();
    }
  }

  private async startScreenCapture(): Promise<void> {
    this.stopActiveStream();
    if (!navigator.mediaDevices?.getDisplayMedia) {
      this.statusEl.textContent = 'SCREEN CAPTURE UNAVAILABLE';
      audioEngine.playFault();
      return;
    }
    try {
      this.statusEl.textContent = 'SELECT DISPLAY OR WINDOW SOURCE...';
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      this.attachStream(stream, 'DISPLAY LINK LIVE // PRESS [SNAP_FRAME]');
    } catch (err) {
      this.statusEl.textContent = `SCREEN LINK ABORTED // ${err instanceof Error ? err.message : 'Cancelled'}`;
    }
  }

  private attachStream(stream: MediaStream, msg: string): void {
    this.activeStream = stream;
    this.videoEl.srcObject = stream;
    this.placeholderEl.style.display = 'none';
    this.snapBtn.disabled = false;
    this.statusEl.textContent = msg;

    const track = stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener('ended', () => {
        this.stopActiveStream();
        this.statusEl.textContent = 'STREAM ENDED';
      });
    }
  }

  private async snapActiveVideoFrame(): Promise<void> {
    if (!this.activeStream || this.videoEl.videoWidth === 0) return;
    try {
      const media = await compressDrawableToMedia(
        this.videoEl,
        this.videoEl.videoWidth,
        this.videoEl.videoHeight,
        `OPT_${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`
      );
      audioEngine.playOpticalShutter();
      this.onCapture(media);
      this.close();
    } catch (err) {
      this.statusEl.textContent = `SNAP FAILED // ${err instanceof Error ? err.message : 'Error'}`;
      audioEngine.playFault();
    }
  }

  private stopActiveStream(): void {
    if (this.activeStream) {
      this.activeStream.getTracks().forEach((t) => t.stop());
      this.activeStream = null;
    }
    this.videoEl.srcObject = null;
    this.placeholderEl.style.display = '';
    this.snapBtn.disabled = true;
  }
}
