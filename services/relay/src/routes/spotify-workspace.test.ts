import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import {
  normalizeSpotifyPlaylist,
  normalizeSpotifyTrack,
  safeSpotifyExternalUrl,
  safeSpotifyImageUrl,
} from './spotify-client.js';

const json = (body: unknown, status = 200, headers?: Record<string, string>): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const noContent = (): Response => new Response(null, { status: 204 });

const SAMPLE_TRACK = {
  id: '4cOdK2wGLETKBW3PvgPWqT',
  uri: 'spotify:track:4cOdK2wGLETKBW3PvgPWqT',
  type: 'track',
  name: 'Midnight City',
  artists: [{ name: 'M83' }],
  album: {
    name: "Hurry Up, We're Dreaming",
    images: [
      { url: 'https://i.scdn.co/image/ab67616d00004851aaa', width: 64 },
      { url: 'https://i.scdn.co/image/ab67616d00001e02bbb', width: 300 },
    ],
  },
  duration_ms: 243_000,
  explicit: false,
  external_urls: { spotify: 'https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT' },
};

const SAMPLE_PLAYLIST = {
  id: '37i9dQZF1DX4sWSpwq3LiO',
  uri: 'spotify:playlist:37i9dQZF1DX4sWSpwq3LiO',
  name: 'Peaceful Piano',
  description: 'Relax and indulge with <b>calm</b> piano.',
  owner: { display_name: 'Spotify' },
  items: { total: 42 },
  images: [{ url: 'https://i.scdn.co/image/ab67706f00000002ccc', width: 300 }],
  external_urls: { spotify: 'https://open.spotify.com/playlist/37i9dQZF1DX4sWSpwq3LiO' },
};

async function setup(
  respond: (url: string, method: string, body: string) => Response | null,
  configured = true,
) {
  const repo = createMemoryRepository();
  const mailer = createMemoryMailer();
  const calls: Array<{ url: string; method: string; body: string; auth: string }> = [];

  const app = await buildServer({
    config: loadConfig(
      makeValidTestEnv(
        configured
          ? { SPOTIFY_CLIENT_ID: 'sp-client-id', SPOTIFY_CLIENT_SECRET: 'sp-secret-value' }
          : {},
      ),
    ),
    checkDb: async () => true,
    checkRedis: async () => true,
    repo,
    challenges: createMemoryChallengeStore(),
    mailer,
    spotifyFetch: (async (input: unknown, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const body = String(init?.body ?? '');
      calls.push({
        url,
        method,
        body,
        auth: new Headers(init?.headers).get('authorization') ?? '',
      });
      const custom = respond(url, method, body);
      if (custom) return custom;

      if (url.endsWith('/api/token')) {
        return json({
          access_token: 'sp-access-1',
          refresh_token: 'sp-refresh-1',
          expires_in: 3600,
          scope: 'streaming user-read-private user-read-playback-state user-modify-playback-state',
        });
      }
      if (url.endsWith('/v1/me')) {
        return json({
          id: 'u1',
          display_name: 'Maya Lin',
          email: 'maya@example.com',
          product: 'premium',
          images: [{ url: 'https://i.scdn.co/image/avatar300', width: 300 }],
        });
      }
      if (url.includes('/v1/me/player?additional_types')) {
        return json({
          is_playing: true,
          progress_ms: 45_000,
          shuffle_state: true,
          repeat_state: 'context',
          timestamp: 1_700_000_000_000,
          item: SAMPLE_TRACK,
          device: {
            id: 'dev-1',
            name: 'MacBook Pro',
            type: 'Computer',
            is_active: true,
            is_restricted: false,
            supports_volume: true,
            volume_percent: 68,
          },
        });
      }
      if (url.includes('/v1/me/tracks/contains')) {
        return json([true]);
      }
      if (url.endsWith('/v1/me/player/devices')) {
        return json({
          devices: [
            {
              id: 'dev-1',
              name: 'MacBook Pro',
              type: 'Computer',
              is_active: true,
              is_restricted: false,
              supports_volume: true,
              volume_percent: 68,
            },
          ],
        });
      }
      if (url.includes('/v1/me/playlists')) {
        return json({ items: [SAMPLE_PLAYLIST] });
      }
      if (url.endsWith('/v1/me/player/queue')) {
        return json({ currently_playing: SAMPLE_TRACK, queue: [SAMPLE_TRACK] });
      }
      if (url.includes('/v1/me/player/recently-played')) {
        return json({ items: [{ track: SAMPLE_TRACK }] });
      }
      if (url.includes('/v1/search?')) {
        return json({ tracks: { items: [SAMPLE_TRACK] }, playlists: { items: [SAMPLE_PLAYLIST] } });
      }
      return noContent();
    }) as typeof fetch,
  });

  const start = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/start',
    payload: { email: 'sp@example.com', deviceLabel: 'Chrome' },
  });
  const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
  const session = (
    await app.inject({
      method: 'POST',
      url: '/v1/auth/email/verify',
      payload: { challengeId: start.json().challengeId, code, deviceLabel: 'Chrome' },
    })
  ).json() as { accessToken: string; account: { id: string } };
  const headers = { authorization: `Bearer ${session.accessToken}` };

  const call = (
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    payload?: Record<string, unknown>,
  ) =>
    app.inject({
      method,
      url: `/v1/integrations/spotify/${path}`,
      headers,
      ...(payload !== undefined ? { payload } : {}),
    });

  const connect = async (returnTo: 'overview' | 'hub' = 'overview'): Promise<string> => {
    const begun = await call('POST', 'start', { returnTo });
    const authUrl = new URL(begun.json().authUrl);
    const state = authUrl.searchParams.get('state') ?? '';
    const back = await app.inject({
      method: 'GET',
      url: `/v1/integrations/spotify/callback?code=sp-code&state=${state}`,
      cookies: { df_sp_state: begun.cookies.find((c) => c.name === 'df_sp_state')?.value ?? '' },
    });
    return String(back.headers.location);
  };

  return { app, repo, calls, call, connect, accountId: session.account.id };
}

describe('Spotify normalizers and URL guards', () => {
  it('allows only official Spotify links and CDN artwork URLs', () => {
    expect(safeSpotifyExternalUrl('https://open.spotify.com/track/123')).toBe(
      'https://open.spotify.com/track/123',
    );
    expect(safeSpotifyExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeSpotifyExternalUrl('https://evil.example/track/123')).toBeNull();

    expect(safeSpotifyImageUrl('https://i.scdn.co/image/abc')).toBe('https://i.scdn.co/image/abc');
    expect(safeSpotifyImageUrl('https://mosaic.scdn.co/300/abc')).toBe(
      'https://mosaic.scdn.co/300/abc',
    );
    expect(safeSpotifyImageUrl('http://i.scdn.co/image/abc')).toBeNull();
    expect(safeSpotifyImageUrl('https://evil.example/img.png')).toBeNull();
  });

  it('normalizes tracks and 2026 playlist items.total schema cleanly', () => {
    const track = normalizeSpotifyTrack(SAMPLE_TRACK);
    expect(track).toMatchObject({
      id: '4cOdK2wGLETKBW3PvgPWqT',
      name: 'Midnight City',
      artists: ['M83'],
      albumArtUrl: 'https://i.scdn.co/image/ab67616d00001e02bbb',
    });

    const playlist = normalizeSpotifyPlaylist(SAMPLE_PLAYLIST);
    expect(playlist).toMatchObject({
      id: '37i9dQZF1DX4sWSpwq3LiO',
      name: 'Peaceful Piano',
      description: 'Relax and indulge with calm piano.',
      trackCount: 42,
    });
  });
});

describe('Spotify workspace routes', () => {
  it('reports unconfigured cleanly when client credentials are absent', async () => {
    const { app, call } = await setup(() => null, false);
    try {
      expect((await call('GET', 'status')).json()).toEqual({
        configured: false,
        connected: false,
        displayName: null,
        email: null,
        product: null,
        avatarUrl: null,
        canStream: false,
      });
      expect((await call('POST', 'start')).statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });

  it('connects with PKCE S256, serves playback/library/controls, and disconnects cleanly', async () => {
    const { app, repo, calls, call, connect, accountId } = await setup(() => null);
    try {
      const begun = await call('POST', 'start', { returnTo: 'overview' });
      const authUrl = new URL(begun.json().authUrl);
      expect(authUrl.origin + authUrl.pathname).toBe('https://accounts.spotify.com/authorize');
      expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
      expect(authUrl.searchParams.get('code_challenge')).toBeTruthy();

      const location = await connect('hub');
      expect(location).toContain('#hub?spotify=ok');

      // Token exchange must send PKCE code_verifier.
      const tokenCall = calls.find((c) => c.url.endsWith('/api/token'));
      expect(tokenCall?.body).toContain('code_verifier=');
      expect(await repo.getOAuthToken(accountId, 'spotify')).not.toBeNull();

      const status = (await call('GET', 'status')).json();
      expect(status).toMatchObject({
        configured: true,
        connected: true,
        displayName: 'Maya Lin',
        email: 'maya@example.com',
        product: 'premium',
        canStream: true,
      });

      const playerToken = await call('GET', 'player-token');
      expect(playerToken.statusCode).toBe(200);
      expect(playerToken.json()).toMatchObject({ accessToken: 'sp-access-1' });

      const playback = (await call('GET', 'playback')).json();
      expect(playback).toMatchObject({
        active: true,
        isPlaying: true,
        isSaved: true,
        shuffleState: true,
        repeatState: 'context',
        product: 'premium',
      });
      expect(playback.item.name).toBe('Midnight City');

      expect((await call('GET', 'devices')).json().devices).toHaveLength(1);
      expect((await call('PUT', 'transfer', { deviceId: 'dev-1', play: true })).statusCode).toBe(
        200,
      );
      expect((await call('PUT', 'play', { contextUri: SAMPLE_PLAYLIST.uri })).statusCode).toBe(200);
      expect((await call('PUT', 'pause')).statusCode).toBe(200);
      expect((await call('POST', 'next')).statusCode).toBe(200);
      expect((await call('POST', 'previous')).statusCode).toBe(200);
      expect((await call('PUT', 'seek', { positionMs: 12_000 })).statusCode).toBe(200);
      expect((await call('PUT', 'volume', { volumePercent: 75 })).statusCode).toBe(200);
      expect((await call('PUT', 'shuffle', { state: false })).statusCode).toBe(200);
      expect((await call('PUT', 'repeat', { state: 'track' })).statusCode).toBe(200);
      expect(
        (await call('PUT', 'saved', { trackId: SAMPLE_TRACK.id, saved: false })).statusCode,
      ).toBe(200);

      expect((await call('GET', 'playlists')).json().playlists).toHaveLength(1);
      const queueRes = (await call('GET', 'queue')).json();
      expect(queueRes.queue).toHaveLength(1);
      expect(queueRes.recentlyPlayedAvailable).toBe(true);
      expect((await call('POST', 'queue', { uri: SAMPLE_TRACK.uri })).statusCode).toBe(200);

      // Search enforces Spotify Feb 2026 limit <= 10.
      const searchRes = await call('GET', 'search?q=midnight&limit=50');
      expect(searchRes.statusCode).toBe(200);
      const searchCall = calls.find((c) => c.url.includes('/v1/search?'));
      expect(searchCall?.url).toContain('limit=10');

      // Disconnect removes stored per-user tokens.
      expect((await call('DELETE', 'disconnect')).statusCode).toBe(200);
      expect(await repo.getOAuthToken(accountId, 'spotify')).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('rejects callback with mismatched CSRF state cookie', async () => {
    const { app, repo, call, accountId } = await setup(() => null);
    try {
      const begun = await call('POST', 'start');
      const state = new URL(begun.json().authUrl).searchParams.get('state') ?? '';
      const back = await app.inject({
        method: 'GET',
        url: `/v1/integrations/spotify/callback?code=abc&state=${state}`,
        cookies: { df_sp_state: 'tampered-cookie' },
      });
      expect(back.headers.location).toContain('spotify=cancelled');
      expect(await repo.getOAuthToken(accountId, 'spotify')).toBeNull();
    } finally {
      await app.close();
    }
  });

  it('maps Premium-required and No-Active-Device errors to structured codes', async () => {
    const { app, call, connect } = await setup((url) => {
      if (url.includes('/v1/me/player/pause')) {
        return json(
          {
            error: {
              status: 403,
              message: 'Player command failed: Premium required',
              reason: 'PREMIUM_REQUIRED',
            },
          },
          403,
        );
      }
      if (url.includes('/v1/me/player/play')) {
        return json(
          { error: { status: 404, message: 'No active device found', reason: 'NO_ACTIVE_DEVICE' } },
          404,
        );
      }
      return null;
    });
    try {
      await connect();
      const prem = await call('PUT', 'pause');
      expect(prem.statusCode).toBe(403);
      expect(prem.json().error.code).toBe('SPOTIFY_PREMIUM_REQUIRED');

      const noDev = await call('PUT', 'play');
      expect(noDev.statusCode).toBe(404);
      expect(noDev.json().error.code).toBe('SPOTIFY_NO_ACTIVE_DEVICE');
    } finally {
      await app.close();
    }
  });

  it('requires streaming scope before issuing a Web Playback SDK token', async () => {
    const { app, call, connect } = await setup((url) => {
      if (url.endsWith('/api/token')) {
        return json({
          access_token: 'sp-no-stream',
          refresh_token: 'sp-refresh-1',
          expires_in: 3600,
          scope: 'user-read-private user-read-playback-state',
        });
      }
      return null;
    });
    try {
      await connect();
      expect((await call('GET', 'status')).json().canStream).toBe(false);
      const res = await call('GET', 'player-token');
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('SPOTIFY_STREAMING_SCOPE_REQUIRED');
    } finally {
      await app.close();
    }
  });

  it('handles 200 OK non-JSON plain-text responses from Spotify player control endpoints', async () => {
    const { app, call, connect } = await setup((url) => {
      if (
        url.includes('/v1/me/player/play') ||
        url.includes('/v1/me/player/pause') ||
        url.endsWith('/v1/me/player')
      ) {
        return new Response('snapshot-id-non-json', {
          status: 200,
          headers: { 'content-type': 'text/plain' },
        });
      }
      return null;
    });
    try {
      await connect();
      expect((await call('PUT', 'play')).statusCode).toBe(200);
      expect((await call('PUT', 'pause')).statusCode).toBe(200);
      expect((await call('PUT', 'transfer', { deviceId: 'dev-1', play: true })).statusCode).toBe(
        200,
      );
    } finally {
      await app.close();
    }
  });
});
