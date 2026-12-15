import {
  computeReconnectDelayMs,
  DEFAULT_SPATIAL_WS_URL,
  isLoopbackWsUrl,
  parseSpatialBusMessage,
  SPATIAL_PING_INTERVAL_MS,
  SPATIAL_RECONNECT_BASE_MS,
  SPATIAL_RECONNECT_MAX_MS,
  type SpatialHandFrameMessage,
  type SpatialHelloMessage,
  type SpatialStatusMessage
} from '../utils/spatial-protocol';

export interface WebSocketMessageEventLike {
  data: unknown;
}

export interface WebSocketLike {
  readonly readyState: number;
  readonly OPEN: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((ev: unknown) => void) | null;
  onmessage: ((ev: WebSocketMessageEventLike) => void) | null;
  onerror: ((ev: unknown) => void) | null;
  onclose: ((ev: unknown) => void) | null;
}

export interface SpatialWsClientCallbacks {
  onConnected: () => void;
  onHello: (msg: SpatialHelloMessage) => void;
  onFrame: (msg: SpatialHandFrameMessage) => void;
  onStatus: (msg: SpatialStatusMessage) => void;
  onRtt: (rttMs: number) => void;
  onDisconnected: (reason: string) => void;
}

export interface SpatialWsClientOptions {
  url?: string;
  maxHands?: 1 | 2;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  pingIntervalMs?: number;
  webSocketFactory?: (url: string) => WebSocketLike;
  now?: () => number;
  setTimeoutFn?: (cb: () => void, ms: number) => unknown;
  clearTimeoutFn?: (handle: unknown) => void;
  setIntervalFn?: (cb: () => void, ms: number) => unknown;
  clearIntervalFn?: (handle: unknown) => void;
}

export interface SpatialWsClientLike {
  connect(): void;
  disconnect(): void;
  setPaused(paused: boolean): void;
  setMaxHands(maxHands: 1 | 2): void;
  isConnected(): boolean;
  getUrl(): string;
}

/**
 * Loopback-only WebSocket client for the local native AEGIS spatial tracking daemon.
 * Uses exponential reconnect backoff, RTT ping/pong telemetry, and soft config.paused
 * suspension without closing the socket on tab switches.
 */
export class SpatialWsClient implements SpatialWsClientLike {
  private readonly url: string;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly pingIntervalMs: number;
  private readonly callbacks: SpatialWsClientCallbacks;
  private readonly wsFactory: (url: string) => WebSocketLike;
  private readonly now: () => number;
  private readonly setTimeoutFn: (cb: () => void, ms: number) => unknown;
  private readonly clearTimeoutFn: (handle: unknown) => void;
  private readonly setIntervalFn: (cb: () => void, ms: number) => unknown;
  private readonly clearIntervalFn: (handle: unknown) => void;

  private active = false;
  private connected = false;
  private paused = false;
  private maxHands: 1 | 2;
  private attempt = 0;
  private socket: WebSocketLike | null = null;
  private reconnectTimer: unknown = null;
  private pingTimer: unknown = null;

  constructor(options: SpatialWsClientOptions, callbacks: SpatialWsClientCallbacks) {
    this.url = options.url ?? DEFAULT_SPATIAL_WS_URL;
    this.maxHands = options.maxHands === 1 ? 1 : 2;
    this.reconnectBaseMs = options.reconnectBaseMs ?? SPATIAL_RECONNECT_BASE_MS;
    this.reconnectMaxMs = options.reconnectMaxMs ?? SPATIAL_RECONNECT_MAX_MS;
    this.pingIntervalMs = options.pingIntervalMs ?? SPATIAL_PING_INTERVAL_MS;
    this.callbacks = callbacks;
    this.wsFactory =
      options.webSocketFactory ??
      ((url: string) => new WebSocket(url) as unknown as WebSocketLike);
    this.now = options.now ?? (() => performance.now());
    this.setTimeoutFn = options.setTimeoutFn ?? ((cb, ms) => globalThis.setTimeout(cb, ms));
    this.clearTimeoutFn =
      options.clearTimeoutFn ??
      ((handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.setIntervalFn = options.setIntervalFn ?? ((cb, ms) => globalThis.setInterval(cb, ms));
    this.clearIntervalFn =
      options.clearIntervalFn ??
      ((handle) => globalThis.clearInterval(handle as ReturnType<typeof setInterval>));
  }

  public getUrl(): string {
    return this.url;
  }

  public isConnected(): boolean {
    return this.connected;
  }

  public connect(): void {
    if (!isLoopbackWsUrl(this.url)) {
      this.active = false;
      this.connected = false;
      this.callbacks.onDisconnected('NON_LOOPBACK_WS_URL');
      return;
    }
    if (this.active) return;
    this.active = true;
    this.attempt = 0;
    this.openSocket();
  }

  public disconnect(): void {
    this.active = false;
    this.clearReconnectTimer();
    this.clearPingTimer();
    this.connected = false;
    const sock = this.socket;
    this.socket = null;
    if (sock) {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close(1000, 'client_disconnect');
      } catch {
        // ignore
      }
    }
  }

  public setPaused(paused: boolean): void {
    this.paused = Boolean(paused);
    this.sendJson({ type: 'config', paused: this.paused });
  }

  public setMaxHands(maxHands: 1 | 2): void {
    const next: 1 | 2 = maxHands === 1 ? 1 : 2;
    this.maxHands = next;
    this.sendJson({ type: 'config', maxHands: next });
  }

  private openSocket(): void {
    if (!this.active || this.socket) return;
    this.clearReconnectTimer();

    let sock: WebSocketLike;
    try {
      sock = this.wsFactory(this.url);
    } catch {
      this.handleSocketDrop('DAEMON_OFFLINE');
      return;
    }

    this.socket = sock;

    sock.onopen = () => {
      if (!this.active || this.socket !== sock) return;
      this.attempt = 0;
      this.connected = true;
      this.sendJson({ type: 'config', paused: this.paused, maxHands: this.maxHands });
      this.sendPing();
      this.startPingTimer();
      this.callbacks.onConnected();
    };

    sock.onmessage = (ev: WebSocketMessageEventLike) => {
      if (!this.active || this.socket !== sock) return;
      if (typeof ev.data !== 'string') return;
      const msg = parseSpatialBusMessage(ev.data);
      if (!msg) return;

      if (msg.type === 'hello') {
        this.callbacks.onHello(msg);
      } else if (msg.type === 'pong') {
        const rtt = Math.max(0.1, Number((this.now() - msg.t).toFixed(1)));
        if (Number.isFinite(rtt)) {
          this.callbacks.onRtt(rtt);
        }
      } else if (msg.type === 'status') {
        this.callbacks.onStatus(msg);
      } else if (msg.type === 'frame') {
        if (!this.paused) {
          this.callbacks.onFrame(msg);
        }
      }
    };

    sock.onerror = () => {
      if (this.socket !== sock) return;
      this.handleSocketDrop('DAEMON_OFFLINE');
    };

    sock.onclose = () => {
      if (this.socket !== sock) return;
      this.handleSocketDrop('DAEMON_OFFLINE');
    };
  }

  private handleSocketDrop(reason: string): void {
    this.clearPingTimer();
    const sock = this.socket;
    this.socket = null;
    if (sock) {
      sock.onopen = null;
      sock.onmessage = null;
      sock.onerror = null;
      sock.onclose = null;
      try {
        sock.close(1000, 'reconnect');
      } catch {
        // ignore
      }
    }
    this.connected = false;
    if (!this.active) return;

    this.callbacks.onDisconnected(reason);
    const delayMs = computeReconnectDelayMs(
      this.attempt,
      this.reconnectBaseMs,
      this.reconnectMaxMs
    );
    this.attempt++;
    this.clearReconnectTimer();
    this.reconnectTimer = this.setTimeoutFn(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }

  private sendPing(): void {
    this.sendJson({ type: 'ping', t: this.now() });
  }

  private sendJson(payload: Record<string, unknown>): void {
    const sock = this.socket;
    if (!sock || sock.readyState !== sock.OPEN) return;
    try {
      sock.send(JSON.stringify(payload));
    } catch {
      // ignore closed socket race
    }
  }

  private startPingTimer(): void {
    this.clearPingTimer();
    this.pingTimer = this.setIntervalFn(() => {
      if (this.active && this.connected) {
        this.sendPing();
      }
    }, this.pingIntervalMs);
  }

  private clearPingTimer(): void {
    if (this.pingTimer !== null) {
      this.clearIntervalFn(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      this.clearTimeoutFn(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }
}
