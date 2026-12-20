import { STORAGE_KEYS, type StorageLike } from '../state/storage';

export interface TelemetryEventItem {
  readonly eventType: string;
  readonly metadata: Record<string, string | number | boolean>;
  readonly durationMs?: number;
}

export interface TelemetryConfig {
  readonly surface?: 'react' | 'alpha';
  readonly fetchImpl?: typeof fetch;
  readonly sessionStorage?: StorageLike | null;
  readonly getAccessToken?: () => string | null;
  readonly flushIntervalMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly maxQueue?: number;
}

function browserSessionStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function createSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function sanitizeRoute(raw: string): string {
  return raw.split(/[?#]/)[0]?.trim().slice(0, 48) || '/';
}

/**
 * Privacy-preserving batched telemetry client mirroring `apps/web/public/alpha/telemetry.js`.
 * Strictly suppressed in guest mode (zero requests leave the browser without a live session)
 * and strips query/fragment strings so auth tokens or URL secrets can never be logged.
 */
export class TelemetryClient {
  private readonly surface: 'react' | 'alpha';
  private readonly fetchImpl: typeof fetch;
  private getAccessToken: () => string | null;
  private readonly flushIntervalMs: number;
  private readonly heartbeatIntervalMs: number;
  private readonly maxQueue: number;
  private readonly sessionKey: string;
  private readonly queue: TelemetryEventItem[] = [];
  private disabled = false;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private cleanupBrowserListeners: (() => void) | null = null;

  constructor(config: TelemetryConfig = {}) {
    this.surface = config.surface ?? 'react';
    this.fetchImpl = config.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.getAccessToken = config.getAccessToken ?? (() => null);
    this.flushIntervalMs = config.flushIntervalMs ?? 15_000;
    this.heartbeatIntervalMs = config.heartbeatIntervalMs ?? 60_000;
    this.maxQueue = config.maxQueue ?? 30;
    this.sessionKey = this.loadOrCreateSessionKey(
      config.sessionStorage === undefined ? browserSessionStorage() : config.sessionStorage,
    );
  }

  configureAuth(getAccessToken: () => string | null): void {
    this.getAccessToken = getAccessToken;
    if (!this.getAccessToken()) {
      this.clearQueue();
    }
  }

  clearQueue(): void {
    this.queue.length = 0;
  }

  getSessionKey(): string {
    return this.sessionKey;
  }

  getPendingCount(): number {
    return this.queue.length;
  }

  isDisabled(): boolean {
    return this.disabled;
  }

  track(
    eventType: string,
    metadata: Record<string, string | number | boolean> = {},
    durationMs?: number,
  ): void {
    if (this.disabled || !eventType) return;
    // Guest privacy promise: never enqueue or transmit events without an authenticated session.
    if (!this.getAccessToken()) return;

    const sanitizedMeta: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(metadata)) {
      sanitizedMeta[k] = k === 'route' && typeof v === 'string' ? sanitizeRoute(v) : v;
    }

    const item: TelemetryEventItem =
      typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
        ? { eventType, metadata: sanitizedMeta, durationMs: Math.round(durationMs) }
        : { eventType, metadata: sanitizedMeta };
    this.queue.push(item);
    if (this.queue.length >= this.maxQueue) {
      void this.flush(false);
    }
  }

  async flush(useKeepalive = false): Promise<void> {
    if (this.disabled || this.queue.length === 0) return;
    const token = this.getAccessToken();
    if (!token) {
      this.clearQueue();
      return;
    }
    const batch = this.queue.splice(0, this.maxQueue);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };

    try {
      const response = await this.fetchImpl('/v1/telemetry/events', {
        method: 'POST',
        credentials: 'include',
        keepalive: useKeepalive,
        headers,
        body: JSON.stringify({
          sessionKey: this.sessionKey,
          surface: this.surface,
          events: batch,
        }),
      });
      if (response.ok) {
        const data = (await response.json().catch(() => null)) as { disabled?: boolean } | null;
        if (data?.disabled) this.disabled = true;
      }
    } catch {
      // Non-blocking: telemetry must never impact UX.
    }
  }

  start(getRoute: () => string): void {
    this.stop();
    if (typeof window === 'undefined' || window.location.protocol === 'file:') return;

    this.track('session.start', {
      route: getRoute().slice(0, 48),
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
    });

    this.flushTimer = setInterval(() => {
      void this.flush(false);
    }, this.flushIntervalMs);

    this.heartbeatTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        this.track(
          'session.heartbeat',
          { route: getRoute().slice(0, 48) },
          this.heartbeatIntervalMs,
        );
      }
    }, this.heartbeatIntervalMs);

    const onVisibility = (): void => {
      if (document.visibilityState === 'hidden') void this.flush(true);
    };
    const onPageHide = (): void => {
      void this.flush(true);
    };
    const onError = (ev: ErrorEvent): void => {
      this.track('client.error', {
        kind: 'error',
        message: String(ev.message || 'Script error').slice(0, 140),
        source:
          String(ev.filename || '')
            .split('/')
            .pop()
            ?.slice(0, 64) ?? '',
        line: Number(ev.lineno || 0),
      });
    };
    const onRejection = (ev: PromiseRejectionEvent): void => {
      const reason =
        ev.reason instanceof Error ? ev.reason.message : String(ev.reason || 'Promise rejected');
      this.track('client.error', {
        kind: 'unhandledrejection',
        message: reason.slice(0, 140),
      });
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);

    this.cleanupBrowserListeners = () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }

  stop(): void {
    if (this.flushTimer !== null) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.cleanupBrowserListeners) {
      this.cleanupBrowserListeners();
      this.cleanupBrowserListeners = null;
    }
  }

  private loadOrCreateSessionKey(storage: StorageLike | null): string {
    if (!storage) return `anon-${createSessionId()}`;
    try {
      const existing = storage.getItem(STORAGE_KEYS.telemetrySession);
      if (existing) return existing;
      const generated = createSessionId();
      storage.setItem(STORAGE_KEYS.telemetrySession, generated);
      return generated;
    } catch {
      return `anon-${createSessionId()}`;
    }
  }
}

export const workspaceTelemetry = new TelemetryClient({ surface: 'react' });
