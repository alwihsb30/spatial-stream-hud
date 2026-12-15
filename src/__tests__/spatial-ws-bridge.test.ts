import { afterEach, describe, expect, it, vi } from 'vitest';
import { HandControlController } from '../services/hand-control';
import {
  SpatialWsClient,
  type WebSocketLike,
  type WebSocketMessageEventLike
} from '../services/spatial-ws-client';
import type { HandControlDiagnosticsSnapshot } from '../types/protocol';
import {
  computeReconnectDelayMs,
  isLoopbackWsUrl,
  parseSpatialBusMessage,
  SpatialToLegacyFrameAdapter
} from '../utils/spatial-protocol';

class FakeWebSocket implements WebSocketLike {
  public readonly OPEN = 1;
  public readyState = 0;
  public readonly sent: string[] = [];
  public closed = false;
  public onopen: ((ev: unknown) => void) | null = null;
  public onmessage: ((ev: WebSocketMessageEventLike) => void) | null = null;
  public onerror: ((ev: unknown) => void) | null = null;
  public onclose: ((ev: unknown) => void) | null = null;

  public send(data: string): void {
    this.sent.push(data);
  }

  public close(): void {
    this.closed = true;
    this.readyState = 3;
  }

  public triggerOpen(): void {
    this.readyState = this.OPEN;
    this.onopen?.({});
  }

  public triggerMessage(payload: Record<string, unknown> | string): void {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    this.onmessage?.({ data });
  }

  public triggerErrorAndClose(): void {
    this.readyState = 3;
    this.onerror?.({});
    this.onclose?.({});
  }

  public triggerClose(): void {
    this.readyState = 3;
    this.onclose?.({});
  }
}

describe('aegis-spatial-bus/v1 codec & loopback guards', () => {
  it('validates loopback WebSocket URLs strictly', () => {
    expect(isLoopbackWsUrl('ws://127.0.0.1:8765/v1/stream')).toBe(true);
    expect(isLoopbackWsUrl('ws://localhost:8765/v1/stream')).toBe(true);
    expect(isLoopbackWsUrl('wss://127.0.0.1:9000/v1/stream')).toBe(true);
    expect(isLoopbackWsUrl('ws://[::1]:8765/v1/stream')).toBe(true);

    expect(isLoopbackWsUrl('ws://evil.com:8765/v1/stream')).toBe(false);
    expect(isLoopbackWsUrl('ws://127.0.0.1.evil.com/v1/stream')).toBe(false);
    expect(isLoopbackWsUrl('http://127.0.0.1:8765/v1/stream')).toBe(false);
    expect(isLoopbackWsUrl('')).toBe(false);
    expect(isLoopbackWsUrl('not-a-url')).toBe(false);
  });

  it('computes capped exponential reconnect backoff delays', () => {
    expect(computeReconnectDelayMs(0, 500, 8000)).toBe(500);
    expect(computeReconnectDelayMs(1, 500, 8000)).toBe(1000);
    expect(computeReconnectDelayMs(2, 500, 8000)).toBe(2000);
    expect(computeReconnectDelayMs(3, 500, 8000)).toBe(4000);
    expect(computeReconnectDelayMs(4, 500, 8000)).toBe(8000);
    expect(computeReconnectDelayMs(10, 500, 8000)).toBe(8000);
  });

  it('parses canonical messages and strips raw landmarks/skeletons', () => {
    const raw = JSON.stringify({
      v: 1,
      ch: 'hands',
      type: 'frame',
      seq: 12,
      ts: 1000,
      infMs: 6.2,
      hands: [
        {
          id: 'R',
          conf: 0.97,
          palm: [0.25, -0.5, 0.1],
          quat: [0, 0, 0, 1],
          scale: 0.21,
          pinch: 0.9,
          grab: 0.2,
          pose: 'PINCH',
          landmarks: [{ x: 0.1, y: 0.2, z: 0 }],
          skeletons: [[{ x: 0.1, y: 0.2 }]]
        }
      ]
    });
    const parsed = parseSpatialBusMessage(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.type).toBe('frame');
    if (parsed?.type === 'frame') {
      expect(parsed.hands).toHaveLength(1);
      expect(Object.keys(parsed.hands[0]).sort()).toEqual([
        'conf',
        'grab',
        'id',
        'palm',
        'pinch',
        'pose',
        'quat',
        'scale'
      ]);
    }

    expect(parseSpatialBusMessage(JSON.stringify({ v: 2, ch: 'sys', type: 'hello' }))).toBeNull();
    expect(parseSpatialBusMessage('invalid-json')).toBeNull();
  });

  it('adapts canonical RH Y-up frames into legacy frame/telemetry with zero skeletons', () => {
    const adapter = new SpatialToLegacyFrameAdapter();
    const out1 = adapter.adapt({
      v: 1,
      ch: 'hands',
      type: 'frame',
      seq: 1,
      ts: 100,
      infMs: 5.5,
      hands: [
        {
          id: 'R',
          conf: 0.95,
          palm: [0, 1, 0],
          quat: [0, 0, 0, 1],
          scale: 0.2,
          pinch: 0.9,
          grab: 0.1,
          pose: 'PINCH'
        }
      ]
    });
    expect(out1.telemetry.handsDetected).toBe(1);
    expect(out1.telemetry.primaryCursor).toEqual({ x: 0.5, y: 0 });
    expect(out1.telemetry.skeletons).toEqual([]);
    expect(out1.frame.activeGesture).toBe('PINCH');

    const out2 = adapter.adapt({
      v: 1,
      ch: 'hands',
      type: 'frame',
      seq: 2,
      ts: 133,
      infMs: 5.1,
      hands: [
        {
          id: 'L',
          conf: 0.95,
          palm: [-0.4, 0, 0],
          quat: [0, 0, 0, 1],
          scale: 0.2,
          pinch: 0.85,
          grab: 0.1,
          pose: 'PINCH'
        },
        {
          id: 'R',
          conf: 0.95,
          palm: [0.4, 0, 0],
          quat: [0, 0, 0, 1],
          scale: 0.2,
          pinch: 0.85,
          grab: 0.1,
          pose: 'PINCH'
        }
      ]
    });
    expect(out2.telemetry.handsDetected).toBe(2);
    expect(out2.frame.activeGesture).toBe('SPREAD');
  });
});

describe('SpatialWsClient reconnect, ping/pong RTT, and pause behavior', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends config+ping on open, measures RTT, drops frames when paused, and backs off on drop', () => {
    vi.useFakeTimers();
    const sockets: FakeWebSocket[] = [];
    let nowMs = 1000;
    const frames: number[] = [];
    const rtts: number[] = [];
    const disconnects: string[] = [];

    const client = new SpatialWsClient(
      {
        url: 'ws://127.0.0.1:8765/v1/stream',
        maxHands: 2,
        webSocketFactory: () => {
          const s = new FakeWebSocket();
          sockets.push(s);
          return s;
        },
        now: () => nowMs,
        reconnectBaseMs: 500,
        reconnectMaxMs: 8000,
        pingIntervalMs: 4000
      },
      {
        onConnected: () => {},
        onHello: () => {},
        onFrame: (msg) => frames.push(msg.seq),
        onStatus: () => {},
        onRtt: (rtt) => rtts.push(rtt),
        onDisconnected: (reason) => disconnects.push(reason)
      }
    );

    client.connect();
    expect(sockets).toHaveLength(1);
    sockets[0].triggerOpen();

    expect(JSON.parse(sockets[0].sent[0])).toEqual({ type: 'config', paused: false, maxHands: 2 });
    expect(JSON.parse(sockets[0].sent[1])).toEqual({ type: 'ping', t: 1000 });

    nowMs = 1004.2;
    sockets[0].triggerMessage({ v: 1, ch: 'sys', type: 'pong', t: 1000 });
    expect(rtts).toEqual([4.2]);

    sockets[0].triggerMessage({
      v: 1,
      ch: 'hands',
      type: 'frame',
      seq: 1,
      ts: 1010,
      infMs: 6.1,
      hands: []
    });
    expect(frames).toEqual([1]);

    // Soft pause sends config.paused without closing socket and drops inbound frames
    client.setPaused(true);
    expect(sockets[0].closed).toBe(false);
    expect(JSON.parse(sockets[0].sent[2])).toEqual({ type: 'config', paused: true });
    sockets[0].triggerMessage({
      v: 1,
      ch: 'hands',
      type: 'frame',
      seq: 2,
      ts: 1040,
      infMs: 6.0,
      hands: []
    });
    expect(frames).toEqual([1]);

    // Error+Close increments backoff ONCE (500ms, then 1000ms, then 2000ms)
    sockets[0].triggerErrorAndClose();
    expect(disconnects).toEqual(['DAEMON_OFFLINE']);
    vi.advanceTimersByTime(499);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);

    sockets[1].triggerClose();
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(3);

    sockets[2].triggerClose();
    vi.advanceTimersByTime(1999);
    expect(sockets).toHaveLength(3);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(4);

    // Reconnecting resets backoff back to 500ms
    sockets[3].triggerOpen();
    sockets[3].triggerClose();
    vi.advanceTimersByTime(500);
    expect(sockets).toHaveLength(5);

    client.disconnect();
    vi.advanceTimersByTime(10000);
    expect(sockets).toHaveLength(5);
  });

  it('rejects non-loopback URLs without creating a socket', () => {
    const factory = vi.fn(() => new FakeWebSocket());
    const disconnects: string[] = [];
    const client = new SpatialWsClient(
      { url: 'ws://evil.example:8765/v1/stream', webSocketFactory: factory },
      {
        onConnected: () => {},
        onHello: () => {},
        onFrame: () => {},
        onStatus: () => {},
        onRtt: () => {},
        onDisconnected: (r) => disconnects.push(r)
      }
    );
    client.connect();
    expect(factory).not.toHaveBeenCalled();
    expect(disconnects).toEqual(['NON_LOOPBACK_WS_URL']);
  });
});

describe('HandControlController NATIVE_WS mutual exclusion, recovery & visibility', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('never touches getUserMedia, Worker, createImageBitmap, or <video> in NATIVE_WS mode', async () => {
    const getUserMedia = vi.fn(async () => {
      throw Object.assign(new Error('mock camera denied'), { name: 'NotAllowedError' });
    });
    const createImageBitmapSpy = vi.fn();
    const workerSpy = vi.fn();
    const createElementSpy = vi.fn();

    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    vi.stubGlobal('createImageBitmap', createImageBitmapSpy);
    vi.stubGlobal('Worker', workerSpy);
    vi.stubGlobal('document', { hidden: false, createElement: createElementSpy });

    let wsCallbacks: {
      onConnected: () => void;
      onHello: (msg: {
        v: 1;
        ch: 'sys';
        type: 'hello';
        daemon: string;
        capabilities: string[];
        targetHz: number;
        coordSpace: string;
      }) => void;
      onFrame: (msg: {
        v: 1;
        ch: 'hands';
        type: 'frame';
        seq: number;
        ts: number;
        infMs: number;
        hands: Array<{
          id: 'L' | 'R';
          conf: number;
          palm: [number, number, number];
          quat: [number, number, number, number];
          scale: number;
          pinch: number;
          grab: number;
          pose: 'OPEN' | 'PINCH' | 'FIST' | 'POINT';
        }>;
      }) => void;
      onStatus: (msg: {
        v: 1;
        ch: 'hands';
        type: 'status';
        state: string;
        fps: number;
        infP50Ms: number;
        cameraState: string;
      }) => void;
      onRtt: (rttMs: number) => void;
      onDisconnected: (reason: string) => void;
    } | null = null;

    const mockClient = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      setPaused: vi.fn(),
      setMaxHands: vi.fn(),
      isConnected: vi.fn(() => true),
      getUrl: vi.fn(() => 'ws://127.0.0.1:8765/v1/stream')
    };

    const statusHistory: HandControlDiagnosticsSnapshot[] = [];
    const controller = new HandControlController(
      {
        onFrame: () => {},
        onStatusChange: (d) => statusHistory.push(d)
      },
      {
        wsClientFactory: (_opts, cbs) => {
          wsCallbacks = cbs;
          return mockClient;
        }
      }
    );

    expect(controller.getTransport()).toBe('NATIVE_WS');
    await controller.enable();
    controller.pumpCaptureFrame(100);

    expect(mockClient.connect).toHaveBeenCalledTimes(1);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(createImageBitmapSpy).not.toHaveBeenCalled();
    expect(workerSpy).not.toHaveBeenCalled();
    expect(createElementSpy).not.toHaveBeenCalled();

    wsCallbacks!.onHello({
      v: 1,
      ch: 'sys',
      type: 'hello',
      daemon: 'aegis-spatial-daemon',
      capabilities: ['hands.2h'],
      targetHz: 30,
      coordSpace: 'rh-norm-yup'
    });
    wsCallbacks!.onRtt(1.8);
    wsCallbacks!.onFrame({
      v: 1,
      ch: 'hands',
      type: 'frame',
      seq: 1,
      ts: 100,
      infMs: 7.4,
      hands: [
        {
          id: 'R',
          conf: 0.96,
          palm: [0.1, 0.2, 0.05],
          quat: [0, 0, 0, 1],
          scale: 0.21,
          pinch: 0.92,
          grab: 0.14,
          pose: 'PINCH'
        }
      ]
    });

    const trackingDiag = controller.getDiagnostics();
    expect(trackingDiag.status).toBe('TRACKING');
    expect(trackingDiag.transport).toBe('NATIVE_WS');
    expect(trackingDiag.wsConnected).toBe(true);
    expect(trackingDiag.wsRttMs).toBe(1.8);
    expect(trackingDiag.resolution).toBe('NATIVE_2H');

    // Zero biometric fields in diagnostics object
    const diagJson = JSON.stringify(trackingDiag);
    expect(diagJson).not.toContain('palm');
    expect(diagJson).not.toContain('quat');
    expect(diagJson).not.toContain('skeleton');
    expect(diagJson).not.toContain('landmarks');
    expect(diagJson).not.toContain('pose');

    // Visibility change pauses/resumes via WS config.paused without TAB_HIDDEN teardown
    controller.handleVisibilityChange(true);
    expect(mockClient.setPaused).toHaveBeenCalledWith(true);
    expect(controller.isEnabled()).toBe(true);
    expect(controller.getDiagnostics().fallbackReason).toBeNull();
    expect(controller.getDiagnostics().status).toBe('NO_HAND');

    controller.handleVisibilityChange(false);
    expect(mockClient.setPaused).toHaveBeenCalledWith(false);
    expect(controller.isEnabled()).toBe(true);

    // Daemon offline enters FALLBACK without launching browser webcam, then recovers cleanly
    wsCallbacks!.onDisconnected('DAEMON_OFFLINE');
    expect(controller.isEnabled()).toBe(true);
    expect(controller.getDiagnostics().status).toBe('FALLBACK');
    expect(controller.getDiagnostics().fallbackReason).toBe('DAEMON_OFFLINE');
    expect(controller.getDiagnostics().wsConnected).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();

    wsCallbacks!.onConnected();
    expect(controller.getDiagnostics().status).toBe('NO_HAND');
    expect(controller.getDiagnostics().wsConnected).toBe(true);
    expect(controller.getDiagnostics().fallbackReason).toBeNull();

    // Switching transport disconnects WS cleanly
    await controller.setTransport('BROWSER_WASM');
    expect(mockClient.disconnect).toHaveBeenCalledTimes(1);
    expect(controller.getTransport()).toBe('BROWSER_WASM');
    expect(controller.getDiagnostics().wsConnected).toBe(false);
    expect(controller.getDiagnostics().wsRttMs).toBeNull();
  });
});
