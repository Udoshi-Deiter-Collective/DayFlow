/**
 * Shared Spotify Connect playback operations extracted cleanly from SpotifyModal UI (§4).
 *
 * Invariants (§3):
 * - Always reads playback and active device state before acting.
 * - Names the active Connect device when acting or when ambiguous.
 * - NEVER silently transfers playback to another device.
 * - NEVER claims Meta glasses are a Spotify Connect endpoint.
 */

import type {
  SpotifyApiResult,
  SpotifyDeviceSummary,
  SpotifyHubStatus,
  SpotifyPlaybackState,
} from '../../api/spotifyApi';

export interface WearableSpotifyDeps {
  readonly fetchStatus: (token: string | null) => Promise<SpotifyHubStatus>;
  readonly fetchPlayback: (token: string | null) => Promise<SpotifyApiResult<SpotifyPlaybackState>>;
  readonly fetchDevices: (
    token: string | null,
  ) => Promise<SpotifyApiResult<readonly SpotifyDeviceSummary[]>>;
  readonly pause: (
    token: string | null,
    deviceId?: string,
  ) => Promise<SpotifyApiResult<{ ok: true }>>;
  readonly play: (
    token: string | null,
    opts?: { readonly deviceId?: string },
  ) => Promise<SpotifyApiResult<{ ok: true }>>;
  readonly next: (
    token: string | null,
    deviceId?: string,
  ) => Promise<SpotifyApiResult<{ ok: true }>>;
  readonly previous: (
    token: string | null,
    deviceId?: string,
  ) => Promise<SpotifyApiResult<{ ok: true }>>;
}

export const DEFAULT_WEARABLE_SPOTIFY_DEPS: WearableSpotifyDeps = {
  fetchStatus: async (token) => (await import('../../api/spotifyApi')).fetchSpotifyStatus(token),
  fetchPlayback: async (token) =>
    (await import('../../api/spotifyApi')).fetchSpotifyPlayback(token),
  fetchDevices: async (token) => (await import('../../api/spotifyApi')).fetchSpotifyDevices(token),
  pause: async (token, deviceId) =>
    (await import('../../api/spotifyApi')).spotifyPause(token, deviceId),
  play: async (token, opts) => (await import('../../api/spotifyApi')).spotifyPlay(token, opts),
  next: async (token, deviceId) =>
    (await import('../../api/spotifyApi')).spotifyNext(token, deviceId),
  previous: async (token, deviceId) =>
    (await import('../../api/spotifyApi')).spotifyPrevious(token, deviceId),
};

export type WearableSpotifyOutcome =
  | {
      readonly status: 'ok';
      readonly spoken: string;
      /** Said instead where others may listen: no track, artist or device names. */
      readonly publicSpoken?: string;
      readonly phoneLines: readonly string[];
      readonly deviceName?: string;
    }
  | {
      readonly status: 'needs_clarification';
      readonly spoken: string;
      /** Said instead where others may listen: no track, artist or device names. */
      readonly publicSpoken?: string;
      readonly devices: readonly SpotifyDeviceSummary[];
    }
  | {
      readonly status: 'unavailable' | 'failed';
      readonly spoken: string;
      /** Said instead where others may listen: no track, artist or device names. */
      readonly publicSpoken?: string;
      readonly phoneLines: readonly string[];
    };

const PICK_DEVICE = 'More than one Spotify device is available. Choose on your phone.';
const DONE = {
  pause: 'Paused Spotify.',
  play: 'Resumed Spotify.',
  next: 'Skipped to the next track.',
  previous: 'Went back a track.',
} as const;

export async function readWearableSpotifyStatus(
  accessToken: string | null,
  deps: WearableSpotifyDeps = DEFAULT_WEARABLE_SPOTIFY_DEPS,
): Promise<WearableSpotifyOutcome> {
  if (!accessToken) {
    return {
      status: 'unavailable',
      spoken: 'Sign in to DayFlow on your phone to check Spotify.',
      phoneLines: ['Spotify requires an active signed-in DayFlow session.'],
    };
  }
  const st = await deps.fetchStatus(accessToken);
  if (!st.connected) {
    return {
      status: 'unavailable',
      spoken: 'Spotify is not connected. Connect it on your phone first.',
      phoneLines: ['Spotify account is not connected in DayFlow.'],
    };
  }
  const pb = await deps.fetchPlayback(accessToken);
  if (!pb.ok) {
    return {
      status: 'failed',
      spoken:
        pb.code === 'SPOTIFY_RECONNECT_REQUIRED'
          ? 'Spotify permission expired. Reconnect it on your phone.'
          : 'Could not read Spotify playback right now.',
      phoneLines: [pb.error],
    };
  }
  if (!pb.data.active || !pb.data.item) {
    return {
      status: 'ok',
      spoken: 'Nothing is playing on Spotify right now.',
      phoneLines: ['No active Spotify Connect playback session.'],
    };
  }
  const track = pb.data.item;
  const artist = track.artists[0] ?? 'unknown artist';
  const devName = pb.data.device?.name ?? 'your active device';
  const verb = pb.data.isPlaying ? 'Playing' : 'Paused';
  return {
    status: 'ok',
    spoken: `${verb} ${track.name} by ${artist} on ${devName}.`,
    publicSpoken: `Spotify is ${pb.data.isPlaying ? 'playing' : 'paused'}.`,
    phoneLines: [
      `${verb}: ${track.name} — ${track.artists.join(', ') || 'Unknown artist'}`,
      `Spotify Connect device: ${devName}`,
    ],
    deviceName: devName,
  };
}

export async function runWearableSpotifyCommand(params: {
  readonly accessToken: string | null;
  readonly command: 'pause' | 'play' | 'next' | 'previous';
  readonly deviceHint?: string;
  readonly explicitDeviceId?: string;
  readonly deps?: WearableSpotifyDeps;
}): Promise<WearableSpotifyOutcome> {
  const deps = params.deps ?? DEFAULT_WEARABLE_SPOTIFY_DEPS;
  if (!params.accessToken) {
    return {
      status: 'unavailable',
      spoken: 'Sign in to DayFlow on your phone to control Spotify.',
      phoneLines: ['Spotify control requires an active DayFlow session.'],
    };
  }

  const st = await deps.fetchStatus(params.accessToken);
  if (!st.connected) {
    return {
      status: 'unavailable',
      spoken: 'Spotify is not connected. Connect it on your phone first.',
      phoneLines: ['Connect Spotify in DayFlow before using voice playback controls.'],
    };
  }

  // Always read playback and Connect devices first — never silently transfer playback.
  const [pb, devRes] = await Promise.all([
    deps.fetchPlayback(params.accessToken),
    deps.fetchDevices(params.accessToken),
  ]);

  if (!pb.ok) {
    return {
      status: 'failed',
      spoken:
        pb.code === 'SPOTIFY_RECONNECT_REQUIRED'
          ? 'Spotify permission expired. Reconnect it on your phone.'
          : 'Could not check your Spotify device right now.',
      phoneLines: [pb.error],
    };
  }

  const devices = devRes.ok ? devRes.data.filter((d) => !d.isRestricted) : [];
  let targetDevice: SpotifyDeviceSummary | null = null;

  if (params.explicitDeviceId) {
    targetDevice = devices.find((d) => d.id === params.explicitDeviceId) ?? null;
  } else if (params.deviceHint) {
    const hint = params.deviceHint.toLowerCase();
    const matches = devices.filter((d) => d.name.toLowerCase().includes(hint));
    if (matches.length === 1 && matches[0]) {
      targetDevice = matches[0];
    } else if (matches.length > 1) {
      return {
        status: 'needs_clarification',
        spoken: `Which Spotify device: ${matches[0]?.name} or ${matches[1]?.name}?`,
        publicSpoken: PICK_DEVICE,
        devices: matches.slice(0, 3),
      };
    }
  } else if (pb.data.device && !pb.data.device.isRestricted) {
    targetDevice = pb.data.device;
  } else {
    const activeDevices = devices.filter((d) => d.isActive);
    if (activeDevices.length === 1 && activeDevices[0]) {
      targetDevice = activeDevices[0];
    } else if (devices.length === 1 && devices[0]) {
      // Single non-active device: do not silently move/start without naming or if pausing an inactive device.
      if (params.command === 'pause') {
        return {
          status: 'ok',
          spoken: 'Nothing is actively playing on Spotify.',
          phoneLines: [`Available Connect device: ${devices[0].name} (inactive)`],
        };
      }
      targetDevice = devices[0];
    } else if (devices.length > 1) {
      return {
        status: 'needs_clarification',
        spoken: `Multiple Spotify devices available: ${devices[0]?.name} or ${devices[1]?.name}?`,
        publicSpoken: PICK_DEVICE,
        devices: devices.slice(0, 3),
      };
    }
  }

  if (!targetDevice) {
    return {
      status: 'unavailable',
      spoken: 'No active Spotify Connect device found. Open Spotify on your phone or speaker.',
      phoneLines: [
        'No active Spotify Connect device detected.',
        'Glasses act as Bluetooth audio only and are not a Spotify Connect endpoint.',
      ],
    };
  }

  if (params.command === 'pause' && !pb.data.isPlaying) {
    return {
      status: 'ok',
      spoken: `Spotify is already paused on ${targetDevice.name}.`,
      publicSpoken: 'Spotify is already paused.',
      phoneLines: [`Device: ${targetDevice.name} (already paused)`],
      deviceName: targetDevice.name,
    };
  }

  let res: SpotifyApiResult<{ ok: true }>;
  if (params.command === 'pause') {
    res = await deps.pause(params.accessToken, targetDevice.id);
  } else if (params.command === 'play') {
    res = await deps.play(params.accessToken, { deviceId: targetDevice.id });
  } else if (params.command === 'next') {
    res = await deps.next(params.accessToken, targetDevice.id);
  } else {
    res = await deps.previous(params.accessToken, targetDevice.id);
  }

  if (!res.ok) {
    return {
      status: 'failed',
      spoken: `Spotify rejected that command on ${targetDevice.name}.`,
      publicSpoken: 'Spotify rejected that command.',
      phoneLines: [res.error, `Device: ${targetDevice.name}`],
    };
  }

  const label =
    params.command === 'pause'
      ? `Paused Spotify on ${targetDevice.name}.`
      : params.command === 'play'
        ? `Resumed Spotify on ${targetDevice.name}.`
        : params.command === 'next'
          ? `Skipped to the next track on ${targetDevice.name}.`
          : `Went back a track on ${targetDevice.name}.`;

  return {
    status: 'ok',
    spoken: label,
    publicSpoken: DONE[params.command],
    phoneLines: [label],
    deviceName: targetDevice.name,
  };
}
