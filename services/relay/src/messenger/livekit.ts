/** The little of LiveKit that the relay needs: tokens to join, and who is in a call. */

import { SignJWT } from 'jose';
import { z } from 'zod';
import type { CallSettings } from './config.js';

/** Enough to open the connection. LiveKit keeps a connected client going by itself. */
const JOIN_TTL_SECONDS = 60;
const ADMIN_TTL_SECONDS = 30;
const REQUEST_TIMEOUT_MS = 3000;

/** Each method rejects when LiveKit gives no clear answer. */
export interface LiveKit {
  joinToken(room: string, identity: string): Promise<string>;
  rooms(): Promise<readonly string[]>;
  participants(room: string): Promise<readonly string[]>;
  remove(room: string, identity: string): Promise<void>;
}

const roomList = z.object({ rooms: z.array(z.object({ name: z.string() })).default([]) });
const participantList = z.object({
  participants: z.array(z.object({ identity: z.string() })).default([]),
});

export function createLiveKit({
  settings,
  fetch,
  now,
}: {
  readonly settings: CallSettings;
  readonly fetch: typeof globalThis.fetch;
  readonly now: () => number;
}): LiveKit {
  const key = new TextEncoder().encode(settings.apiSecret);
  const sign = (video: Record<string, unknown>, ttl: number, subject?: string): Promise<string> => {
    const issuedAt = Math.floor(now() / 1000);
    const token = new SignJWT({ video })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(settings.apiKey)
      .setNotBefore(issuedAt)
      .setExpirationTime(issuedAt + ttl);
    return (subject === undefined ? token : token.setSubject(subject)).sign(key);
  };

  const call = async (
    method: string,
    video: Record<string, unknown>,
    body: unknown,
  ): Promise<unknown> => {
    const res = await fetch(`${settings.internalUrl}/twirp/livekit.RoomService/${method}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await sign(video, ADMIN_TTL_SECONDS)}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    // A room that ended meanwhile has nobody in it.
    if (res.status === 404) return {};
    if (!res.ok) throw Object.assign(new Error('LiveKit refused'), { code: 'LIVEKIT' });
    return res.json();
  };

  return {
    joinToken: (room, identity) =>
      sign(
        {
          room,
          roomJoin: true,
          canPublish: true,
          canSubscribe: true,
          // Only encrypted media. Data and metadata would pass the SFU readable.
          canPublishData: false,
          canUpdateOwnMetadata: false,
        },
        JOIN_TTL_SECONDS,
        identity,
      ),
    rooms: async () =>
      roomList.parse(await call('ListRooms', { roomList: true }, {})).rooms.map((r) => r.name),
    participants: async (room) =>
      participantList
        .parse(await call('ListParticipants', { roomAdmin: true, room }, { room }))
        .participants.map((p) => p.identity),
    remove: async (room, identity) => {
      await call('RemoveParticipant', { roomAdmin: true, room }, { room, identity });
    },
  };
}
