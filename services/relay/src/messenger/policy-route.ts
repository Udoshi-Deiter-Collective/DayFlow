/** Answers the policy module inside Synapse. The public proxy must refuse this path. */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { handleMessengerError, hideRoute, refuse } from './http.js';

const id = z.string().min(1).max(255); // Matrix limits its IDs to 255 bytes
/** The shapes in deploy/synapse/contract/policy-requests.json. */
const policyRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('invite'), userId: id, targetUserId: id, roomId: id }),
  z.strictObject({ action: z.literal('create_room'), userId: id }),
  z.strictObject({ action: z.literal('join_room'), userId: id, roomId: id, invited: z.boolean() }),
  z.strictObject({ action: z.literal('create_room_alias'), userId: id }),
  z.strictObject({ action: z.literal('publish_room'), userId: id, roomId: id }),
  z.strictObject({ action: z.literal('send_3pid_invite'), userId: id, roomId: id }),
]);

const digest = (value: string): Buffer => createHash('sha256').update(value).digest();

export function registerMessengerPolicyRoute(
  app: FastifyInstance,
  policySecret: string | null,
): void {
  const url = '/v1/internal/messenger/policy';
  if (policySecret === null) {
    app.post(url, { onRequest: hideRoute }, hideRoute);
    return;
  }

  // Digests have one length, so neither the length nor the content of the secret shows in the time.
  const expected = digest(`Bearer ${policySecret}`);
  const checkSecret = async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> =>
    timingSafeEqual(digest(request.headers.authorization ?? ''), expected)
      ? undefined
      : refuse(reply, 401, 'UNAUTHORIZED', 'Not authorized.');

  app.post(
    url,
    {
      onRequest: checkSecret, // before the body is read
      errorHandler: handleMessengerError,
      // All requests come from Synapse's one address, so the general limit would refuse them.
      config: { rateLimit: false },
    },
    async (request, reply) => {
      if (!policyRequest.safeParse(request.body).success) {
        return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
      }
      // Phase 1 has no contacts, so nobody may reach anybody.
      return { allow: false };
    },
  );
}
