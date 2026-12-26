import type { FastifyReply, FastifyRequest } from 'fastify';

export function refuse(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  extra: { readonly retryAfterSeconds?: number } = {},
): FastifyReply {
  return reply.code(status).send({ error: { code, message, ...extra } });
}

/** `onRequest` hook: answers about messaging are personal. */
export const noStore = async (_request: FastifyRequest, reply: FastifyReply): Promise<void> => {
  reply.header('cache-control', 'no-store');
};

/**
 * Paths that no log of requests may hold while the messenger is on (D-44, D-58). Their routes are
 * quiet themselves. This also covers what has no route: a browser's preflight, or a wrong method.
 */
export const isUnrecordedPath = (url: string): boolean =>
  /^\/v1\/messenger\/(profile|people|presence|invites|contacts|blocks|reports|names|identity-check|reset-permissions|reset-waits|devices|restart-mark|calls|push)(?![^/?])/i.test(
    url,
  );

/** Whether a text can be an ID of ours. Postgres rejects some others, such as a null character. */
export const isPlainId = (id: string): boolean => /^[0-9A-Za-z_-]{1,64}$/.test(id);

/** `onRequest` hook for a route that does not exist while the messenger is off. */
export const hideRoute = async (_request: FastifyRequest, reply: FastifyReply) =>
  refuse(reply, 404, 'NOT_FOUND', 'Not found.');

/**
 * Error handler for messenger routes. The relay's general one repeats the parser's message, which
 * quotes the body, and logs database errors whole, which quote rows. Both can hold Matrix IDs.
 */
export function handleMessengerError(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  const { statusCode, code } = error as { statusCode?: unknown; code?: unknown };
  if (statusCode === 429) throw error; // the general handler adds the waiting time
  if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
    return refuse(reply, statusCode, 'INVALID_REQUEST', 'The request is not valid.');
  }
  request.log.error(
    {
      error: error instanceof Error ? error.name : 'unknown',
      reason: typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? code : null,
    },
    'Messenger request failed',
  );
  return refuse(reply, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
}
