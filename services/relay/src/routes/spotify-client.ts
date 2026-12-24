/**
 * Pure Spotify Web API client and payload normalizers.
 *
 * Keeps all Spotify payload parsing, URL allowlisting, and structured error
 * classification isolated from Fastify routes so both relay tests and routes
 * remain clean and deterministic.
 */

export type SpotifyFetch = typeof fetch;

export type SpotifyRepeatState = 'off' | 'context' | 'track';
export type SpotifyProduct = 'premium' | 'free' | 'open' | null;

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

export interface SpotifyUserProfile {
  readonly id: string | null;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly product: SpotifyProduct;
  readonly avatarUrl: string | null;
}

export class SpotifyApiError extends Error {
  readonly status: number;
  readonly reason: string | null;
  readonly retryAfterSeconds: number | null;

  constructor(
    status: number,
    message: string,
    reason: string | null = null,
    retryAfterSeconds: number | null = null,
  ) {
    super(message);
    this.name = 'SpotifyApiError';
    this.status = status;
    this.reason = reason;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const API_BASE = 'https://api.spotify.com/v1';

/** Allow only official Spotify web links. */
export function safeSpotifyExternalUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 500) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'open.spotify.com' && host !== 'play.spotify.com') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Allow only official Spotify CDN image hosts for album/playlist/avatar artwork. */
export function safeSpotifyImageUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 500) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    const ok =
      host === 'i.scdn.co' ||
      host.endsWith('.scdn.co') ||
      host.endsWith('.spotifycdn.com') ||
      host.endsWith('.fbsbx.com');
    return ok ? parsed.toString() : null;
  } catch {
    return null;
  }
}

interface RawSpotifyImage {
  readonly url?: unknown;
  readonly width?: unknown;
}

function pickBestImage(images: unknown, preferSmall = false): string | null {
  if (!Array.isArray(images) || images.length === 0) return null;
  const candidates = images
    .map((img) => {
      const rec = img as RawSpotifyImage | null;
      const url = safeSpotifyImageUrl(rec?.url);
      const width = typeof rec?.width === 'number' && rec.width > 0 ? rec.width : 300;
      return url ? { url, width } : null;
    })
    .filter((entry): entry is { url: string; width: number } => entry !== null);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.width - b.width);
  if (preferSmall) {
    // Prefer a crisp 200-320px thumbnail when available rather than 64px or 640px.
    const medium = candidates.find((c) => c.width >= 200);
    return (medium ?? candidates[candidates.length - 1])?.url ?? null;
  }
  return candidates[candidates.length - 1]?.url ?? null;
}

export function normalizeSpotifyProduct(raw: unknown): SpotifyProduct {
  if (raw === 'premium' || raw === 'free' || raw === 'open') return raw;
  return null;
}

export function normalizeSpotifyTrack(raw: unknown): SpotifyTrackSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj['id'] === 'string' ? obj['id'] : '';
  const uri = typeof obj['uri'] === 'string' ? obj['uri'] : '';
  const name = typeof obj['name'] === 'string' ? obj['name'].trim() : '';
  if (!id || !uri || !name) return null;

  const isEpisode = obj['type'] === 'episode' || uri.startsWith('spotify:episode:');
  if (isEpisode) {
    const show = (obj['show'] ?? {}) as Record<string, unknown>;
    const publisher = typeof show['publisher'] === 'string' ? show['publisher'].trim() : '';
    const showName = typeof show['name'] === 'string' ? show['name'].trim() : 'Podcast';
    const externalUrls = (obj['external_urls'] ?? {}) as Record<string, unknown>;
    return {
      id,
      uri,
      kind: 'episode',
      name,
      artists: publisher ? [publisher] : [showName],
      albumName: showName,
      albumArtUrl: pickBestImage(obj['images'], true) ?? pickBestImage(show['images'], true),
      durationMs: typeof obj['duration_ms'] === 'number' ? Math.max(0, obj['duration_ms']) : 0,
      explicit: Boolean(obj['explicit']),
      externalUrl: safeSpotifyExternalUrl(externalUrls['spotify']),
    };
  }

  const rawArtists = Array.isArray(obj['artists']) ? obj['artists'] : [];
  const artists = rawArtists
    .map((a) => (a && typeof a === 'object' ? (a as Record<string, unknown>)['name'] : null))
    .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
    .map((n) => n.trim());
  const album = (obj['album'] ?? {}) as Record<string, unknown>;
  const albumName = typeof album['name'] === 'string' ? album['name'].trim() : '';
  const externalUrls = (obj['external_urls'] ?? {}) as Record<string, unknown>;

  return {
    id,
    uri,
    kind: 'track',
    name,
    artists: artists.length > 0 ? artists : ['Unknown artist'],
    albumName,
    albumArtUrl: pickBestImage(album['images'], true),
    durationMs: typeof obj['duration_ms'] === 'number' ? Math.max(0, obj['duration_ms']) : 0,
    explicit: Boolean(obj['explicit']),
    externalUrl: safeSpotifyExternalUrl(externalUrls['spotify']),
  };
}

export function normalizeSpotifyDevice(raw: unknown): SpotifyDeviceSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj['id'] === 'string' ? obj['id'] : '';
  const name = typeof obj['name'] === 'string' ? obj['name'].trim() : '';
  if (!id || !name) return null;
  const volumeRaw = obj['volume_percent'];
  const volumePercent =
    typeof volumeRaw === 'number' && Number.isFinite(volumeRaw)
      ? Math.max(0, Math.min(100, Math.round(volumeRaw)))
      : null;
  return {
    id,
    name,
    type: typeof obj['type'] === 'string' ? obj['type'] : 'Device',
    isActive: Boolean(obj['is_active']),
    isRestricted: Boolean(obj['is_restricted']),
    supportsVolume: obj['supports_volume'] !== false,
    volumePercent,
  };
}

export function normalizeSpotifyPlaylist(raw: unknown): SpotifyPlaylistSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj['id'] === 'string' ? obj['id'] : '';
  const uri = typeof obj['uri'] === 'string' ? obj['uri'] : '';
  const name = typeof obj['name'] === 'string' ? obj['name'].trim() : '';
  if (!id || !uri || !name) return null;
  const owner = (obj['owner'] ?? {}) as Record<string, unknown>;
  const ownerName =
    typeof owner['display_name'] === 'string' && owner['display_name'].trim()
      ? owner['display_name'].trim()
      : typeof owner['id'] === 'string'
        ? owner['id']
        : '';
  // Spotify 2026 playlist schema may expose either `items.total` or `tracks.total`.
  const itemsObj = (obj['items'] ?? obj['tracks'] ?? {}) as Record<string, unknown>;
  const trackCount =
    typeof itemsObj['total'] === 'number' && Number.isFinite(itemsObj['total'])
      ? Math.max(0, Math.floor(itemsObj['total']))
      : 0;
  const externalUrls = (obj['external_urls'] ?? {}) as Record<string, unknown>;
  const rawDesc = typeof obj['description'] === 'string' ? obj['description'].trim() : '';
  // Strip any simple HTML anchor tags Spotify sometimes embeds in playlist descriptions.
  const description = rawDesc.replace(/<[^>]+>/g, '').slice(0, 180);

  return {
    id,
    uri,
    name,
    description,
    ownerName,
    trackCount,
    imageUrl: pickBestImage(obj['images'], true),
    externalUrl: safeSpotifyExternalUrl(externalUrls['spotify']),
  };
}

function parseRepeatState(raw: unknown): SpotifyRepeatState {
  if (raw === 'context' || raw === 'track') return raw;
  return 'off';
}

async function parseSpotifyError(res: Response): Promise<SpotifyApiError> {
  const retryHeader = res.headers.get('retry-after');
  const retryAfterSeconds =
    retryHeader && /^\d+$/.test(retryHeader.trim())
      ? Number.parseInt(retryHeader.trim(), 10)
      : null;

  let message = `Spotify request failed (${res.status})`;
  let reason: string | null = null;
  try {
    const body = (await res.json()) as {
      error?: { message?: unknown; reason?: unknown } | string;
    };
    if (body && typeof body.error === 'object' && body.error !== null) {
      if (typeof body.error.message === 'string' && body.error.message.trim()) {
        message = body.error.message.trim();
      }
      if (typeof body.error.reason === 'string' && body.error.reason.trim()) {
        reason = body.error.reason.trim().toUpperCase();
      }
    } else if (typeof body?.error === 'string' && body.error.trim()) {
      message = body.error.trim();
    }
  } catch {
    // Non-JSON error body
  }

  // Classify common Spotify reasons even when `reason` field is omitted.
  const lower = message.toLowerCase();
  if (!reason) {
    if (res.status === 403 && lower.includes('premium')) reason = 'PREMIUM_REQUIRED';
    else if (res.status === 404 && lower.includes('no active device')) reason = 'NO_ACTIVE_DEVICE';
    else if (res.status === 429) reason = 'RATE_LIMITED';
  }

  return new SpotifyApiError(res.status, message, reason, retryAfterSeconds);
}

export interface SpotifyClient {
  getProfile(accessToken: string): Promise<SpotifyUserProfile>;
  getPlayback(accessToken: string, product: SpotifyProduct): Promise<SpotifyPlaybackState>;
  getDevices(accessToken: string): Promise<readonly SpotifyDeviceSummary[]>;
  transferPlayback(accessToken: string, deviceId: string, play?: boolean): Promise<void>;
  play(
    accessToken: string,
    opts?: {
      readonly deviceId?: string;
      readonly contextUri?: string;
      readonly uris?: readonly string[];
      readonly offsetUri?: string;
      readonly positionMs?: number;
    },
  ): Promise<void>;
  pause(accessToken: string, deviceId?: string): Promise<void>;
  next(accessToken: string, deviceId?: string): Promise<void>;
  previous(accessToken: string, deviceId?: string): Promise<void>;
  seek(accessToken: string, positionMs: number, deviceId?: string): Promise<void>;
  setVolume(accessToken: string, volumePercent: number, deviceId?: string): Promise<void>;
  setShuffle(accessToken: string, state: boolean, deviceId?: string): Promise<void>;
  setRepeat(accessToken: string, state: SpotifyRepeatState, deviceId?: string): Promise<void>;
  setTrackSaved(accessToken: string, trackId: string, saved: boolean): Promise<void>;
  getPlaylists(accessToken: string, limit?: number): Promise<readonly SpotifyPlaylistSummary[]>;
  getQueue(accessToken: string): Promise<SpotifyQueueState>;
  addToQueue(accessToken: string, uri: string, deviceId?: string): Promise<void>;
  search(accessToken: string, query: string, limit?: number): Promise<SpotifySearchResult>;
}

export function createSpotifyClient(fetchFn: SpotifyFetch = fetch): SpotifyClient {
  async function requestJson<T>(
    accessToken: string,
    path: string,
    init?: {
      readonly method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      readonly body?: unknown;
      readonly timeoutMs?: number;
      readonly voidResponse?: boolean;
    },
  ): Promise<T | null> {
    const method = init?.method ?? 'GET';
    const headers: Record<string, string> = {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
    };
    let encodedBody: string | undefined;
    if (init?.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      encodedBody = JSON.stringify(init.body);
    }
    const res = await fetchFn(`${API_BASE}${path}`, {
      method,
      headers,
      ...(encodedBody !== undefined ? { body: encodedBody } : {}),
      signal: AbortSignal.timeout(init?.timeoutMs ?? 10_000),
    });
    if (res.status === 204) {
      return null;
    }
    if (!res.ok) {
      throw await parseSpotifyError(res);
    }
    // Spotify player control endpoints frequently return 200/202 with non-JSON text (e.g. snapshot IDs)
    // or empty bodies. Never JSON.parse void command responses or valid commands turn into 502s.
    if (init?.voidResponse) {
      await res.arrayBuffer().catch(() => {});
      return null;
    }
    const text = await res.text();
    if (!text.trim()) return null;
    return JSON.parse(text) as T;
  }

  return {
    async getProfile(accessToken) {
      const data = await requestJson<Record<string, unknown>>(accessToken, '/me');
      if (!data) {
        return { id: null, displayName: null, email: null, product: null, avatarUrl: null };
      }
      return {
        id: typeof data['id'] === 'string' ? data['id'] : null,
        displayName:
          typeof data['display_name'] === 'string' && data['display_name'].trim()
            ? data['display_name'].trim()
            : null,
        email: typeof data['email'] === 'string' && data['email'].trim() ? data['email'] : null,
        product: normalizeSpotifyProduct(data['product']),
        avatarUrl: pickBestImage(data['images'], true),
      };
    },

    async getPlayback(accessToken, product) {
      const data = await requestJson<Record<string, unknown>>(
        accessToken,
        '/me/player?additional_types=track,episode',
      );
      if (!data) {
        return {
          active: false,
          isPlaying: false,
          progressMs: 0,
          shuffleState: false,
          repeatState: 'off',
          timestamp: Date.now(),
          item: null,
          device: null,
          isSaved: null,
          product,
        };
      }

      const item = normalizeSpotifyTrack(data['item']);
      const device = normalizeSpotifyDevice(data['device']);
      let isSaved: boolean | null = null;
      if (item && item.kind === 'track') {
        try {
          const savedArr = await requestJson<unknown[]>(
            accessToken,
            `/me/tracks/contains?ids=${encodeURIComponent(item.id)}`,
            { timeoutMs: 5_000 },
          );
          if (Array.isArray(savedArr) && typeof savedArr[0] === 'boolean') {
            isSaved = savedArr[0];
          }
        } catch {
          // Non-fatal: e.g. missing library scope or restricted dev tier
          isSaved = null;
        }
      }

      return {
        active: Boolean(item || device),
        isPlaying: Boolean(data['is_playing']),
        progressMs:
          typeof data['progress_ms'] === 'number' && Number.isFinite(data['progress_ms'])
            ? Math.max(0, Math.floor(data['progress_ms']))
            : 0,
        shuffleState: Boolean(data['shuffle_state']),
        repeatState: parseRepeatState(data['repeat_state']),
        timestamp:
          typeof data['timestamp'] === 'number' && Number.isFinite(data['timestamp'])
            ? data['timestamp']
            : Date.now(),
        item,
        device,
        isSaved,
        product,
      };
    },

    async getDevices(accessToken) {
      const data = await requestJson<{ devices?: unknown[] }>(accessToken, '/me/player/devices');
      if (!data || !Array.isArray(data.devices)) return [];
      return data.devices
        .map(normalizeSpotifyDevice)
        .filter((d): d is SpotifyDeviceSummary => d !== null);
    },

    async transferPlayback(accessToken, deviceId, play) {
      await requestJson(accessToken, '/me/player', {
        method: 'PUT',
        body: {
          device_ids: [deviceId],
          ...(typeof play === 'boolean' ? { play } : {}),
        },
        voidResponse: true,
      });
    },

    async play(accessToken, opts) {
      const qs = opts?.deviceId ? `?device_id=${encodeURIComponent(opts.deviceId)}` : '';
      const payload: Record<string, unknown> = {};
      if (opts?.contextUri) {
        payload['context_uri'] = opts.contextUri;
        if (opts.offsetUri) {
          payload['offset'] = { uri: opts.offsetUri };
        }
      } else if (opts?.uris && opts.uris.length > 0) {
        payload['uris'] = [...opts.uris];
      }
      if (typeof opts?.positionMs === 'number') {
        payload['position_ms'] = Math.max(0, Math.floor(opts.positionMs));
      }
      await requestJson(accessToken, `/me/player/play${qs}`, {
        method: 'PUT',
        ...(Object.keys(payload).length > 0 ? { body: payload } : {}),
        voidResponse: true,
      });
    },

    async pause(accessToken, deviceId) {
      const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
      await requestJson(accessToken, `/me/player/pause${qs}`, {
        method: 'PUT',
        voidResponse: true,
      });
    },

    async next(accessToken, deviceId) {
      const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
      await requestJson(accessToken, `/me/player/next${qs}`, {
        method: 'POST',
        voidResponse: true,
      });
    },

    async previous(accessToken, deviceId) {
      const qs = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : '';
      await requestJson(accessToken, `/me/player/previous${qs}`, {
        method: 'POST',
        voidResponse: true,
      });
    },

    async seek(accessToken, positionMs, deviceId) {
      const params = new URLSearchParams({
        position_ms: String(Math.max(0, Math.floor(positionMs))),
      });
      if (deviceId) params.set('device_id', deviceId);
      await requestJson(accessToken, `/me/player/seek?${params.toString()}`, {
        method: 'PUT',
        voidResponse: true,
      });
    },

    async setVolume(accessToken, volumePercent, deviceId) {
      const clamped = Math.max(0, Math.min(100, Math.round(volumePercent)));
      const params = new URLSearchParams({ volume_percent: String(clamped) });
      if (deviceId) params.set('device_id', deviceId);
      await requestJson(accessToken, `/me/player/volume?${params.toString()}`, {
        method: 'PUT',
        voidResponse: true,
      });
    },

    async setShuffle(accessToken, state, deviceId) {
      const params = new URLSearchParams({ state: state ? 'true' : 'false' });
      if (deviceId) params.set('device_id', deviceId);
      await requestJson(accessToken, `/me/player/shuffle?${params.toString()}`, {
        method: 'PUT',
        voidResponse: true,
      });
    },

    async setRepeat(accessToken, state, deviceId) {
      const params = new URLSearchParams({ state });
      if (deviceId) params.set('device_id', deviceId);
      await requestJson(accessToken, `/me/player/repeat?${params.toString()}`, {
        method: 'PUT',
        voidResponse: true,
      });
    },

    async setTrackSaved(accessToken, trackId, saved) {
      await requestJson(accessToken, `/me/tracks?ids=${encodeURIComponent(trackId)}`, {
        method: saved ? 'PUT' : 'DELETE',
        voidResponse: true,
      });
    },

    async getPlaylists(accessToken, limit = 24) {
      const bounded = Math.max(1, Math.min(50, Math.floor(limit)));
      const data = await requestJson<{ items?: unknown[] }>(
        accessToken,
        `/me/playlists?limit=${bounded}`,
      );
      if (!data || !Array.isArray(data.items)) return [];
      return data.items
        .map(normalizeSpotifyPlaylist)
        .filter((p): p is SpotifyPlaylistSummary => p !== null);
    },

    async getQueue(accessToken) {
      const [queueRes, recentRes] = await Promise.allSettled([
        requestJson<{ currently_playing?: unknown; queue?: unknown[] }>(
          accessToken,
          '/me/player/queue',
        ),
        requestJson<{ items?: Array<{ track?: unknown }> }>(
          accessToken,
          '/me/player/recently-played?limit=10',
        ),
      ]);

      if (queueRes.status === 'rejected' && queueRes.reason instanceof SpotifyApiError) {
        if (queueRes.reason.status === 401) throw queueRes.reason;
      }

      const queuePayload = queueRes.status === 'fulfilled' ? queueRes.value : null;
      const currentlyPlaying = normalizeSpotifyTrack(queuePayload?.currently_playing);
      const rawQueue = Array.isArray(queuePayload?.queue) ? queuePayload.queue : [];
      const seenQueue = new Set<string>();
      const queue: SpotifyTrackSummary[] = [];
      for (const raw of rawQueue) {
        const track = normalizeSpotifyTrack(raw);
        if (!track || seenQueue.has(track.uri)) continue;
        seenQueue.add(track.uri);
        queue.push(track);
        if (queue.length >= 16) break;
      }

      const recentlyPlayed: SpotifyTrackSummary[] = [];
      let recentlyPlayedAvailable = false;
      if (recentRes.status === 'fulfilled' && Array.isArray(recentRes.value?.items)) {
        recentlyPlayedAvailable = true;
        const seenRecent = new Set<string>();
        for (const row of recentRes.value.items) {
          const track = normalizeSpotifyTrack(row?.track);
          if (!track || seenRecent.has(track.uri)) continue;
          seenRecent.add(track.uri);
          recentlyPlayed.push(track);
        }
      }

      return {
        currentlyPlaying,
        queue,
        recentlyPlayed,
        recentlyPlayedAvailable,
      };
    },

    async addToQueue(accessToken, uri, deviceId) {
      const params = new URLSearchParams({ uri });
      if (deviceId) params.set('device_id', deviceId);
      await requestJson(accessToken, `/me/player/queue?${params.toString()}`, {
        method: 'POST',
        voidResponse: true,
      });
    },

    async search(accessToken, query, limit = 8) {
      // Spotify February 2026 Web API caps search `limit` at 10.
      const bounded = Math.max(1, Math.min(10, Math.floor(limit)));
      const params = new URLSearchParams({
        q: query.trim(),
        type: 'track,playlist',
        limit: String(bounded),
      });
      const data = await requestJson<{
        tracks?: { items?: unknown[] };
        playlists?: { items?: unknown[] };
      }>(accessToken, `/search?${params.toString()}`);

      const tracks = Array.isArray(data?.tracks?.items)
        ? data.tracks.items
            .map(normalizeSpotifyTrack)
            .filter((t): t is SpotifyTrackSummary => t !== null)
        : [];
      const playlists = Array.isArray(data?.playlists?.items)
        ? data.playlists.items
            .map(normalizeSpotifyPlaylist)
            .filter((p): p is SpotifyPlaylistSummary => p !== null)
        : [];
      return { tracks, playlists };
    },
  };
}
