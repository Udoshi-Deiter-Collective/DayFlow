/** The little of LiveKit that chat needs: a token to join a call, and who is in one. */

import { SignJWT } from 'jose';
import { z } from 'zod';

export interface CallSettings {
  /** Origin of LiveKit that the browser opens a WebSocket to. */
  readonly publicUrl: string;
  /** Origin that the relay asks. */
  readonly internalUrl: string;
  readonly apiKey: string;
  /** Whoever holds it can put anyone into any call. */
  readonly apiSecret: string;
}

const participantList = z.object({
  participants: z.array(z.object({ identity: z.string() })).default([]),
});

export function createLiveKit(settings: CallSettings, fetch: typeof globalThis.fetch) {
  const key = new TextEncoder().encode(settings.apiSecret);
  const sign = (video: object, ttlSeconds: number, subject?: string, name?: string) => {
    const issuedAt = Math.floor(Date.now() / 1000);
    const token = new SignJWT({ video, ...(name === undefined ? {} : { name }) })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(settings.apiKey)
      .setNotBefore(issuedAt)
      .setExpirationTime(issuedAt + ttlSeconds);
    return (subject === undefined ? token : token.setSubject(subject)).sign(key);
  };

  return {
    url: settings.publicUrl,
    joinToken: (room: string, identity: string, name: string): Promise<string> =>
      sign({ room, roomJoin: true, canPublish: true, canSubscribe: true }, 60, identity, name),

    /** Identities in the call. Rejects when LiveKit gives no clear answer. */
    async participants(room: string): Promise<readonly string[]> {
      const res = await fetch(
        `${settings.internalUrl}/twirp/livekit.RoomService/ListParticipants`,
        {
          method: 'POST',
          headers: {
            authorization: `Bearer ${await sign({ roomAdmin: true, room }, 30)}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ room }),
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
        },
      );
      // A room that ended has nobody in it.
      if (res.status === 404) return [];
      if (!res.ok) throw new Error('LiveKit refused');
      return participantList.parse(await res.json()).participants.map((p) => p.identity);
    },
  };
}

export type LiveKit = ReturnType<typeof createLiveKit>;
