import { RelayApiError, relayClient } from './relayClient';

export type SpotifyRepeatState = 'off' | 'context' | 'track';
export type SpotifyProduct = 'premium' | 'free' | 'open' | null;

export interface SpotifyHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly product: SpotifyProduct;
  readonly avatarUrl: string | null;
  readonly canStream: boolean;
}

export const EMPTY_SPOTIFY_HUB_STATUS: SpotifyHubStatus = {
  configured: false,
  connected: false,
  displayName: null,
  email: null,
  product: null,
  avatarUrl: null,
  canStream: false,
};

export interface SpotifyTrackSummary {
  readonly id: string;
  readonly uri: string;
  readonly kind: 'track' | 'episode';
  readonly name: string;
  readonly artists: readonly string[];
  readonly albumName: string;
  readonly albumArtUrl: string | null;
  readonly durationMs: number;
  readonly explicit: boolean;
  readonly externalUrl: string | null;
}

export interface SpotifyDeviceSummary {
  readonly id: string;
  readonly name: string;
  readonly type: string;
  readonly isActive: boolean;
  readonly isRestricted: boolean;
  readonly supportsVolume: boolean;
  readonly volumePercent: number | null;
}

export interface SpotifyPlaybackState {
  readonly active: boolean;
  readonly isPlaying: boolean;
  readonly progressMs: number;
  readonly shuffleState: boolean;
  readonly repeatState: SpotifyRepeatState;
  readonly timestamp: number;
  readonly item: SpotifyTrackSummary | null;
  readonly device: SpotifyDeviceSummary | null;
  readonly isSaved: boolean | null;
  readonly product: SpotifyProduct;
}

export interface SpotifyPlaylistSummary {
  readonly id: string;
  readonly uri: string;
  readonly name: string;
  readonly description: string;
  readonly ownerName: string;
  readonly trackCount: number;
  readonly imageUrl: string | null;
  readonly externalUrl: string | null;
}

export interface SpotifyQueueState {
  readonly currentlyPlaying: SpotifyTrackSummary | null;
  readonly queue: readonly SpotifyTrackSummary[];
  readonly recentlyPlayed: readonly SpotifyTrackSummary[];
  readonly recentlyPlayedAvailable: boolean;
}

export interface SpotifySearchResult {
  readonly tracks: readonly SpotifyTrackSummary[];
  readonly playlists: readonly SpotifyPlaylistSummary[];
}

export type SpotifyApiResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string; readonly code: string; readonly status: number };

export const SPOTIFY_UPDATED_EVENT = 'dayflow:spotify-updated';

export function emitSpotifyUpdated(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(SPOTIFY_UPDATED_EVENT));
}

export function formatSpotifyDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const secStr = seconds < 10 ? `0${seconds}` : String(seconds);
  if (hours > 0) {
    const minStr = minutes < 10 ? `0${minutes}` : String(minutes);
    return `${hours}:${minStr}:${secStr}`;
  }
  return `${minutes}:${secStr}`;
}

export function nextSpotifyRepeatMode(current: SpotifyRepeatState): SpotifyRepeatState {
  if (current === 'off') return 'context';
  if (current === 'context') return 'track';
  return 'off';
}

export function clampSpotifyVolume(value: number): number {
  if (!Number.isFinite(value)) return 50;
  return Math.max(0, Math.min(100, Math.round(value)));
}

async function spotifyRequest<T>(
  path: string,
  token: string | null,
  opts?: {
    readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    readonly body?: unknown;
    readonly timeoutMs?: number;
    readonly allowAnonymous?: boolean;
  },
): Promise<SpotifyApiResult<T>> {
  if (!token && !opts?.allowAnonymous) {
    return {
      ok: false,
      error: 'Sign in to your DayFlow account to use Spotify.',
      code: 'AUTH_REQUIRED',
      status: 401,
    };
  }
  const timeoutMs = opts?.timeoutMs ?? 10_000;
  try {
    const data = await relayClient.request<T>(path, {
      method: opts?.method ?? 'GET',
      ...(opts?.body !== undefined ? { body: opts.body } : {}),
      signal: AbortSignal.timeout(timeoutMs),
      skipAuthRefresh: !token,
    });
    return { ok: true, data };
  } catch (err) {
    if (opts?.allowAnonymous && err instanceof RelayApiError && err.status === 401) {
      try {
        const res = await fetch(path, { signal: AbortSignal.timeout(timeoutMs) });
        if (res.ok) {
          return { ok: true, data: (await res.json()) as T };
        }
      } catch {
        /* Ignore anonymous fallback failure */
      }
    }
    if (err instanceof RelayApiError) {
      return {
        ok: false,
        error: err.message,
        code: err.code || 'SPOTIFY_ERROR',
        status: err.status,
      };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not reach Spotify.',
      code: 'NETWORK_ERROR',
      status: 0,
    };
  }
}

export async function fetchSpotifyStatus(token: string | null): Promise<SpotifyHubStatus> {
  const res = await spotifyRequest<Record<string, unknown>>(
    '/v1/integrations/spotify/status',
    token,
    { timeoutMs: 5_000, allowAnonymous: true },
  );
  if (!res.ok) return EMPTY_SPOTIFY_HUB_STATUS;
  const d = res.data;
  const product =
    d['product'] === 'premium' || d['product'] === 'free' || d['product'] === 'open'
      ? d['product']
      : null;
  return {
    configured: Boolean(d['configured']),
    connected: Boolean(d['connected']),
    displayName: typeof d['displayName'] === 'string' ? d['displayName'] : null,
    email: typeof d['email'] === 'string' ? d['email'] : null,
    product,
    avatarUrl: typeof d['avatarUrl'] === 'string' ? d['avatarUrl'] : null,
    canStream: Boolean(d['canStream']),
  };
}

export interface SpotifyPlayerToken {
  readonly accessToken: string;
  readonly expiresAt: number;
}

export async function fetchSpotifyPlayerToken(
  token: string | null,
): Promise<SpotifyApiResult<SpotifyPlayerToken>> {
  return spotifyRequest<SpotifyPlayerToken>('/v1/integrations/spotify/player-token', token, {
    timeoutMs: 8_000,
  });
}

export async function startSpotifyConnect(
  token: string | null,
  returnTo: 'overview' | 'hub' = 'overview',
): Promise<{ authUrl?: string; error?: string }> {
  const res = await spotifyRequest<{ authUrl?: string }>('/v1/integrations/spotify/start', token, {
    method: 'POST',
    body: { returnTo },
  });
  if (!res.ok || !res.data.authUrl) {
    return { error: res.ok ? 'Could not start Spotify sign-in.' : res.error };
  }
  return { authUrl: res.data.authUrl };
}

export async function disconnectSpotify(token: string | null): Promise<boolean> {
  const res = await spotifyRequest<unknown>('/v1/integrations/spotify/disconnect', token, {
    method: 'DELETE',
  });
  if (res.ok) emitSpotifyUpdated();
  return res.ok;
}

export async function fetchSpotifyPlayback(
  token: string | null,
): Promise<SpotifyApiResult<SpotifyPlaybackState>> {
  return spotifyRequest<SpotifyPlaybackState>('/v1/integrations/spotify/playback', token, {
    timeoutMs: 8_000,
  });
}

export async function fetchSpotifyDevices(
  token: string | null,
): Promise<SpotifyApiResult<readonly SpotifyDeviceSummary[]>> {
  const res = await spotifyRequest<{ devices?: SpotifyDeviceSummary[] }>(
    '/v1/integrations/spotify/devices',
    token,
    { timeoutMs: 8_000 },
  );
  if (!res.ok) return res;
  return { ok: true, data: res.data.devices ?? [] };
}

export async function transferSpotifyPlayback(
  token: string | null,
  deviceId: string,
  play = true,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/transfer', token, {
    method: 'PUT',
    body: { deviceId, play },
  });
}

export async function spotifyPlay(
  token: string | null,
  opts?: {
    readonly deviceId?: string;
    readonly contextUri?: string;
    readonly uris?: readonly string[];
    readonly offsetUri?: string;
    readonly positionMs?: number;
  },
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/play', token, {
    method: 'PUT',
    body: opts ?? {},
  });
}

export async function spotifyPause(
  token: string | null,
  deviceId?: string,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/pause', token, {
    method: 'PUT',
    body: deviceId ? { deviceId } : {},
  });
}

export async function spotifyNext(
  token: string | null,
  deviceId?: string,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/next', token, {
    method: 'POST',
    body: deviceId ? { deviceId } : {},
  });
}

export async function spotifyPrevious(
  token: string | null,
  deviceId?: string,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/previous', token, {
    method: 'POST',
    body: deviceId ? { deviceId } : {},
  });
}

export async function spotifySeek(
  token: string | null,
  positionMs: number,
  deviceId?: string,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/seek', token, {
    method: 'PUT',
    body: { positionMs: Math.max(0, Math.floor(positionMs)), ...(deviceId ? { deviceId } : {}) },
  });
}

export async function spotifySetVolume(
  token: string | null,
  volumePercent: number,
  deviceId?: string,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/volume', token, {
    method: 'PUT',
    body: { volumePercent: clampSpotifyVolume(volumePercent), ...(deviceId ? { deviceId } : {}) },
  });
}

export async function spotifySetShuffle(
  token: string | null,
  state: boolean,
  deviceId?: string,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/shuffle', token, {
    method: 'PUT',
    body: { state, ...(deviceId ? { deviceId } : {}) },
  });
}

export async function spotifySetRepeat(
  token: string | null,
  state: SpotifyRepeatState,
  deviceId?: string,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/repeat', token, {
    method: 'PUT',
    body: { state, ...(deviceId ? { deviceId } : {}) },
  });
}

export async function spotifySetTrackSaved(
  token: string | null,
  trackId: string,
  saved: boolean,
): Promise<SpotifyApiResult<{ ok: true; saved: boolean }>> {
  return spotifyRequest<{ ok: true; saved: boolean }>('/v1/integrations/spotify/saved', token, {
    method: 'PUT',
    body: { trackId, saved },
  });
}

export async function fetchSpotifyPlaylists(
  token: string | null,
): Promise<SpotifyApiResult<readonly SpotifyPlaylistSummary[]>> {
  const res = await spotifyRequest<{ playlists?: SpotifyPlaylistSummary[] }>(
    '/v1/integrations/spotify/playlists',
    token,
    { timeoutMs: 10_000 },
  );
  if (!res.ok) return res;
  return { ok: true, data: res.data.playlists ?? [] };
}

export async function fetchSpotifyQueue(
  token: string | null,
): Promise<SpotifyApiResult<SpotifyQueueState>> {
  return spotifyRequest<SpotifyQueueState>('/v1/integrations/spotify/queue', token, {
    timeoutMs: 10_000,
  });
}

export async function addSpotifyToQueue(
  token: string | null,
  uri: string,
  deviceId?: string,
): Promise<SpotifyApiResult<{ ok: true }>> {
  return spotifyRequest<{ ok: true }>('/v1/integrations/spotify/queue', token, {
    method: 'POST',
    body: { uri, ...(deviceId ? { deviceId } : {}) },
  });
}

export async function searchSpotify(
  token: string | null,
  query: string,
  limit = 8,
): Promise<SpotifyApiResult<SpotifySearchResult>> {
  const q = query.trim();
  if (!q) return { ok: true, data: { tracks: [], playlists: [] } };
  const params = new URLSearchParams({ q, limit: String(Math.max(1, Math.min(10, limit))) });
  return spotifyRequest<SpotifySearchResult>(
    `/v1/integrations/spotify/search?${params.toString()}`,
    token,
    { timeoutMs: 10_000 },
  );
}
