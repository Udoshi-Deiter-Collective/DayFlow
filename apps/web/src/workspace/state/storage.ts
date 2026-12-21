/**
 * Byte-identical localStorage / sessionStorage keys shared with legacy Alpha
 * (`apps/web/public/alpha/`) so user data, sessions, bookmarks, scenarios, and
 * Glance history migrate with zero loss.
 */
export const STORAGE_KEYS = {
  account: 'df_alpha_account_v1',
  liveAccount: 'df_alpha_live_account',
  appearance: 'df-alpha-appearance',
  board: 'df-alpha-v1',
  tuning: 'df_alpha_tuning_v1',
  satellites: 'df_alpha_satellites_v2',
  satellitesLegacy: 'df_alpha_satellites_v1',
  scenarios: 'df_alpha_scenarios_v1',
  glance: 'df_alpha_glance_v1',
  hubIcsFeeds: 'df_hub_ics_feeds_v1',
  telemetrySession: 'df_telemetry_sid_v1',
  /** Device-wide keyboard preferences (WCAG 2.1.4 single-key switch); stored unscoped. */
  keyboard: 'df_keyboard_prefs_v1',
} as const;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface StorageChangeEvent {
  readonly key: string | null;
  readonly accountId: string | null;
}

export type StorageListener = (event: StorageChangeEvent) => void;

function browserLocalStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Account-scoped storage adapter preserving Alpha's `${baseKey}:${accountId}` naming convention.
 * Compatible with React 19 `useSyncExternalStore` via `subscribe()` + `getVersion()`.
 */
export class WorkspaceStorage {
  private readonly backend: StorageLike | null;
  private accountId: string | null = null;
  private version = 0;
  private readonly listeners = new Set<StorageListener>();
  private windowBound = false;

  constructor(backend?: StorageLike | null) {
    this.backend = backend === undefined ? browserLocalStorage() : backend;
  }

  /** Match `window.alphaWorkspace.key(baseKey, id)` byte-for-byte. */
  key(baseKey: string, id: string | null | undefined = this.accountId): string {
    return id ? `${baseKey}:${id}` : baseKey;
  }

  getAccountId(): string | null {
    return this.accountId;
  }

  selectAccount(id: string | null): boolean {
    const trimmed = id?.trim();
    const normalized = trimmed ? trimmed : null;
    if (normalized === this.accountId) return false;
    this.accountId = normalized;
    this.emit(null);
    return true;
  }

  getVersion(): number {
    return this.version;
  }

  getItem(baseKey: string, opts?: { scoped?: boolean; accountId?: string | null }): string | null {
    if (!this.backend) return null;
    const scoped = opts?.scoped ?? true;
    const resolved = scoped ? this.key(baseKey, opts?.accountId) : baseKey;
    try {
      return this.backend.getItem(resolved);
    } catch {
      return null;
    }
  }

  setItem(
    baseKey: string,
    value: string,
    opts?: { scoped?: boolean; accountId?: string | null },
  ): boolean {
    if (!this.backend) return false;
    const scoped = opts?.scoped ?? true;
    const resolved = scoped ? this.key(baseKey, opts?.accountId) : baseKey;
    try {
      this.backend.setItem(resolved, value);
      this.emit(resolved);
      return true;
    } catch {
      return false;
    }
  }

  removeItem(baseKey: string, opts?: { scoped?: boolean; accountId?: string | null }): boolean {
    if (!this.backend) return false;
    const scoped = opts?.scoped ?? true;
    const resolved = scoped ? this.key(baseKey, opts?.accountId) : baseKey;
    try {
      this.backend.removeItem(resolved);
      this.emit(resolved);
      return true;
    } catch {
      return false;
    }
  }

  getJson<T>(
    baseKey: string,
    fallback: T,
    opts?: { scoped?: boolean; accountId?: string | null },
  ): T {
    const raw = this.getItem(baseKey, opts);
    if (raw === null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  setJson(
    baseKey: string,
    value: unknown,
    opts?: { scoped?: boolean; accountId?: string | null },
  ): boolean {
    try {
      return this.setItem(baseKey, JSON.stringify(value), opts);
    } catch {
      return false;
    }
  }

  subscribe(listener: StorageListener): () => void {
    this.bindWindowStorage();
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(key: string | null): void {
    this.version += 1;
    const event: StorageChangeEvent = { key, accountId: this.accountId };
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private bindWindowStorage(): void {
    if (this.windowBound || typeof window === 'undefined') return;
    this.windowBound = true;
    window.addEventListener('storage', (ev) => {
      this.emit(ev.key);
    });
  }
}

export const workspaceStorage = new WorkspaceStorage();
