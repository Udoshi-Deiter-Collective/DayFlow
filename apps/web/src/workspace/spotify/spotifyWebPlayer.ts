/**
 * Lazy singleton manager for Spotify's official Web Playback SDK.
 *
 * Registers the current DayFlow browser tab as a real Spotify Connect audio device
 * ("DayFlow (This Browser)") so users can pull playback straight onto their local machine
 * without needing the Spotify desktop app or open.spotify.com open separately.
 *
 * The SDK script is loaded strictly on demand when the user clicks "Play here"
 * or plays a track while no other Spotify device is active.
 */

import { fetchSpotifyPlayerToken } from '../api/spotifyApi';

const SDK_URL = 'https://sdk.scdn.co/spotify-player.js';
export const BROWSER_PLAYER_NAME = 'DayFlow (This Browser)';

export type BrowserPlayerStatus = 'idle' | 'connecting' | 'ready' | 'error';

export interface BrowserPlayerSnapshot {
  readonly status: BrowserPlayerStatus;
  readonly deviceId: string | null;
  readonly error: string | null;
}

interface SdkPlaybackStatePayload {
  readonly paused?: boolean;
  readonly shuffle?: boolean;
  readonly repeat_mode?: number;
  readonly track_window?: {
    readonly current_track?: { readonly id?: string | null } | null;
  } | null;
}

interface SpotifySdkPlayer {
  connect(): Promise<boolean>;
  disconnect(): void;
  activateElement?(): Promise<void>;
  addListener(event: 'ready' | 'not_ready', cb: (payload: { device_id: string }) => void): boolean;
  addListener(
    event: 'initialization_error' | 'authentication_error' | 'account_error' | 'playback_error',
    cb: (payload: { message: string }) => void,
  ): boolean;
  addListener(
    event: 'player_state_changed',
    cb: (state: SdkPlaybackStatePayload | null) => void,
  ): boolean;
}

interface SpotifySdkNamespace {
  Player: new (options: {
    name: string;
    getOAuthToken: (cb: (token: string) => void) => void;
    volume?: number;
  }) => SpotifySdkPlayer;
}

declare global {
  interface Window {
    Spotify?: SpotifySdkNamespace;
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}

const STATE_NOTIFY_MIN_INTERVAL_MS = 1_500;

let sdkLoadPromise: Promise<SpotifySdkNamespace> | null = null;
let playerInstance: SpotifySdkPlayer | null = null;
let readyPromise: Promise<string> | null = null;
let latestGetAccessToken: () => string | null = () => null;
let stateChangeTimer = 0;
let lastStateFingerprint = '';
let lastStateNotifiedAt = 0;

let snapshot: BrowserPlayerSnapshot = {
  status: 'idle',
  deviceId: null,
  error: null,
};

const listeners = new Set<() => void>();
const stateChangeListeners = new Set<() => void>();

function notify(): void {
  for (const fn of listeners) fn();
}

function setSnapshot(next: BrowserPlayerSnapshot): void {
  snapshot = next;
  notify();
}

function resetPlayerInstance(): void {
  window.clearTimeout(stateChangeTimer);
  lastStateFingerprint = '';
  if (playerInstance) {
    try {
      playerInstance.disconnect();
    } catch {
      /* Ignore teardown error */
    }
    playerInstance = null;
  }
  readyPromise = null;
}

function stateFingerprint(state: SdkPlaybackStatePayload | null): string {
  if (!state) return 'inactive';
  const trackId = state.track_window?.current_track?.id ?? '';
  return `${trackId}|${state.paused ? '1' : '0'}|${state.shuffle ? '1' : '0'}|${state.repeat_mode ?? 0}`;
}

export function getBrowserPlayerSnapshot(): BrowserPlayerSnapshot {
  return snapshot;
}

export function subscribeBrowserPlayer(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function subscribeBrowserPlayerStateChange(fn: () => void): () => void {
  stateChangeListeners.add(fn);
  return () => {
    stateChangeListeners.delete(fn);
  };
}

function loadSpotifySdk(): Promise<SpotifySdkNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Browser playback is unavailable outside the browser.'));
  }
  if (window.Spotify?.Player) {
    return Promise.resolve(window.Spotify);
  }
  if (sdkLoadPromise) return sdkLoadPromise;

  sdkLoadPromise = new Promise<SpotifySdkNamespace>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      sdkLoadPromise = null;
      reject(new Error('Spotify Web Playback SDK timed out while loading.'));
    }, 15_000);

    const prevReady = window.onSpotifyWebPlaybackSDKReady;
    window.onSpotifyWebPlaybackSDKReady = () => {
      window.clearTimeout(timeout);
      prevReady?.();
      if (window.Spotify?.Player) {
        resolve(window.Spotify);
      } else {
        sdkLoadPromise = null;
        reject(new Error('Spotify Web Playback SDK loaded without a Player constructor.'));
      }
    };

    const existing = document.querySelector<HTMLScriptElement>(`script[src="${SDK_URL}"]`);
    if (!existing) {
      const script = document.createElement('script');
      script.src = SDK_URL;
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        sdkLoadPromise = null;
        reject(
          new Error(
            'Could not load Spotify Web Playback SDK (check content blockers for sdk.scdn.co).',
          ),
        );
      };
      document.head.appendChild(script);
    }
  });

  return sdkLoadPromise;
}

/**
 * Ensures this browser tab is registered as a ready Spotify Connect device and returns its
 * `deviceId`. Invoked from a direct user click so browser audio unlock succeeds.
 */
export async function ensureBrowserPlayerReady(
  getAccessToken: () => string | null,
): Promise<{ ok: true; deviceId: string } | { ok: false; code: string; error: string }> {
  latestGetAccessToken = getAccessToken;

  // Unlock browser audio synchronously inside the user gesture if a player already exists.
  if (playerInstance && snapshot.status === 'ready' && snapshot.deviceId) {
    try {
      await playerInstance.activateElement?.();
    } catch {
      /* Ignore autoplay unlock error */
    }
    return { ok: true, deviceId: snapshot.deviceId };
  }

  if (readyPromise) {
    try {
      const deviceId = await readyPromise;
      return { ok: true, deviceId };
    } catch (err) {
      return {
        ok: false,
        code: 'SPOTIFY_SDK_ERROR',
        error: err instanceof Error ? err.message : 'Browser player could not connect.',
      };
    }
  }

  // Verify token & streaming scope upfront before injecting the external SDK script.
  const preflight = await fetchSpotifyPlayerToken(getAccessToken());
  if (!preflight.ok) {
    return { ok: false, code: preflight.code, error: preflight.error };
  }

  resetPlayerInstance();
  setSnapshot({ status: 'connecting', deviceId: null, error: null });

  let initialToken: string | null = preflight.data.accessToken;

  readyPromise = (async () => {
    const sdk = await loadSpotifySdk();
    return new Promise<string>((resolve, reject) => {
      let settled = false;
      const fail = (message: string) => {
        resetPlayerInstance();
        setSnapshot({ status: 'error', deviceId: null, error: message });
        if (!settled) {
          settled = true;
          reject(new Error(message));
        }
      };

      const player = new sdk.Player({
        name: BROWSER_PLAYER_NAME,
        volume: 0.75,
        getOAuthToken: (cb) => {
          if (initialToken) {
            const t = initialToken;
            initialToken = null;
            cb(t);
            return;
          }
          void fetchSpotifyPlayerToken(latestGetAccessToken()).then((res) => {
            if (res.ok) cb(res.data.accessToken);
          });
        },
      });
      playerInstance = player;

      const timer = window.setTimeout(() => {
        fail('Spotify browser player took too long to connect.');
      }, 15_000);

      player.addListener('ready', ({ device_id }) => {
        window.clearTimeout(timer);
        readyPromise = null;
        setSnapshot({ status: 'ready', deviceId: device_id, error: null });
        if (!settled) {
          settled = true;
          resolve(device_id);
        }
      });

      player.addListener('not_ready', () => {
        // Tear down the stale instance so the next "Play here" establishes a fresh session.
        resetPlayerInstance();
        setSnapshot({
          status: 'idle',
          deviceId: null,
          error: 'Browser player went offline. Click Play here to reconnect.',
        });
      });

      player.addListener('initialization_error', ({ message }) => {
        window.clearTimeout(timer);
        fail(
          message ||
            'This browser could not initialize Spotify DRM playback (enable Protected Content).',
        );
      });

      player.addListener('authentication_error', ({ message }) => {
        window.clearTimeout(timer);
        fail(message || 'Spotify rejected browser playback authentication. Try reconnecting.');
      });

      player.addListener('account_error', ({ message }) => {
        window.clearTimeout(timer);
        fail(message || 'In-browser playback requires Spotify Premium.');
      });

      player.addListener('playback_error', ({ message }) => {
        if (message && snapshot.status === 'ready') {
          setSnapshot({ ...snapshot, error: message });
        }
      });

      // Deduplicate & throttle SDK state events so heartbeats/buffering never spam the relay.
      player.addListener('player_state_changed', (state) => {
        const fp = stateFingerprint(state);
        if (fp === lastStateFingerprint) return;
        lastStateFingerprint = fp;
        const now = Date.now();
        const wait = Math.max(450, STATE_NOTIFY_MIN_INTERVAL_MS - (now - lastStateNotifiedAt));
        window.clearTimeout(stateChangeTimer);
        stateChangeTimer = window.setTimeout(() => {
          lastStateNotifiedAt = Date.now();
          for (const fn of stateChangeListeners) fn();
        }, wait);
      });

      void player.activateElement?.().catch(() => {});
      void player.connect().then((connected) => {
        if (!connected) {
          window.clearTimeout(timer);
          fail('Could not connect this browser to Spotify Connect.');
        }
      });
    });
  })();

  try {
    const deviceId = await readyPromise;
    return { ok: true, deviceId };
  } catch (err) {
    return {
      ok: false,
      code: 'SPOTIFY_SDK_ERROR',
      error: err instanceof Error ? err.message : 'Browser player could not connect.',
    };
  }
}

export function disconnectBrowserPlayer(): void {
  resetPlayerInstance();
  setSnapshot({ status: 'idle', deviceId: null, error: null });
}
