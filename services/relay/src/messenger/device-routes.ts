/**
 * What only the relay knows about a person's devices and messages (D-13; UI-SPEC rows 1, 4, 14):
 * which DayFlow device runs which messaging device, and the mark that messages were started again,
 * with the answer of each device to "Was that you?".
 */

import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AuthContext } from '../auth/sessions.js';
import { authenticateSession, type StepUpSession } from '../auth/step-up.js';
import { isOnFor, type MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, isPlainId, noStore, refuse } from './http.js';
import type { ResetStore, RestartMark } from './reset-store.js';

/** Every route of this file. Hidden while the messenger is off. */
export const DEVICE_ROUTES = [
  ['GET', '/v1/messenger/devices'],
  ['GET', '/v1/messenger/restart-mark'],
  ['PUT', '/v1/messenger/restart-mark/:id/answer'],
] as const;

const READS = 60;
const WRITES = 20;

const answerBody = z.strictObject({ answer: z.enum(['me', 'not_me']) });

export interface MarkView {
  readonly id: string;
  /** From the clock of the relay's database. The browser's clock decides nothing. */
  readonly at: string;
  readonly byThisDevice: boolean;
  readonly answer: 'me' | 'not_me' | null;
  /** Another device did it, this one was approved before, and it has not answered. */
  readonly mustAnswer: boolean;
}

export const markView = (mark: RestartMark): MarkView => ({
  id: mark.markId,
  at: mark.at,
  byThisDevice: mark.byThisDevice,
  answer: mark.answer,
  mustAnswer: !mark.byThisDevice && mark.approvedBefore && mark.answer === null,
});

/** What the answer to a sign-in refresh adds while there is something to say. */
export interface RefreshWarnings {
  readonly startedAgain?: { readonly id: string; readonly at: string };
  /** A wait that another device started, and that this one can stop. */
  readonly startAgainWait?: {
    readonly id: string;
    readonly endsAt: string;
    readonly state: 'waiting' | 'ready';
    readonly used: boolean;
  };
}

/**
 * The warnings for one approved device, for the answer to a sign-in refresh. Never rejects: a
 * sign-in must work whatever happens to the messenger's tables (T-03-53). A failure is logged
 * without the account, and the answer then lacks that warning; the other one is still told.
 */
export function createRefreshWarnings({
  reset,
  log,
}: {
  readonly reset: Pick<ResetStore, 'readMark' | 'readWaits'>;
  readonly log: Pick<FastifyBaseLogger, 'warn'>;
}): (accountId: string, deviceId: string) => Promise<RefreshWarnings> {
  const orNothing = async (read: () => Promise<RefreshWarnings>): Promise<RefreshWarnings> => {
    try {
      return await read();
    } catch (error) {
      log.warn(
        { error: error instanceof Error ? error.name : 'unknown' },
        'The warnings of the messenger could not be read for a sign-in refresh',
      );
      return {};
    }
  };
  return async (accountId, deviceId) => {
    const [mark, wait] = await Promise.all([
      orNothing(async () => {
        const stored = await reset.readMark(accountId, deviceId);
        const view = stored === null ? null : markView(stored);
        return view?.mustAnswer ? { startedAgain: { id: view.id, at: view.at } } : {};
      }),
      orNothing(async () => {
        const { wait: now } = await reset.readWaits(accountId, deviceId);
        // Not while it is only starting, not when it is over, and not where it was started.
        if (now === null || now.state === 'starting' || now.state === 'over') return {};
        if (now.startedHere) return {};
        const { id, state, used } = now;
        return { startAgainWait: { id, endsAt: new Date(now.endsAt).toISOString(), state, used } };
      }),
    ]);
    return { ...mark, ...wait };
  };
}

export function registerMessengerDeviceRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  messenger: { readonly config: MessengerConfig; readonly reset: ResetStore } | null,
): void {
  if (messenger === null) {
    for (const [method, url] of DEVICE_ROUTES) {
      app.route({ method, url, onRequest: [noStore, hideRoute], handler: hideRoute });
    }
    return;
  }
  const { config, reset } = messenger;

  // Unrecorded like the identity check: path and time would show who lost their keys, and when.
  const options = (max: number) => ({
    onRequest: noStore,
    errorHandler: handleMessengerError,
    logLevel: 'error' as const,
    config: { rateLimit: { max, timeWindow: '1 minute' }, isUnrecorded: true },
  });

  /** A sign-in that still exists, on an approved device. */
  const callerOf = (request: FastifyRequest, reply: FastifyReply): Promise<StepUpSession | null> =>
    authenticateSession(ctx, request, reply);

  app.get('/v1/messenger/devices', options(READS), async (request, reply) => {
    const session = await callerOf(request, reply);
    if (!session) return reply;
    if (!isOnFor(config, session.accountId)) {
      return refuse(
        reply,
        403,
        'MESSENGER_NOT_AVAILABLE',
        'Messages are not available for this account.',
      );
    }
    const devices = await reset.listDevices(session.accountId);
    return {
      devices: devices.map((device) => ({
        ...device,
        isThisDevice: device.deviceId === session.deviceId,
      })),
    };
  });

  // The mark is about the safety of the account, so it is also told where messages are not allowed.
  app.get('/v1/messenger/restart-mark', options(READS), async (request, reply) => {
    const session = await callerOf(request, reply);
    if (!session) return reply;
    const mark = await reset.readMark(session.accountId, session.deviceId);
    return { mark: mark === null ? null : markView(mark) };
  });

  app.put('/v1/messenger/restart-mark/:id/answer', options(WRITES), async (request, reply) => {
    const session = await callerOf(request, reply);
    if (!session) return reply;
    const body = answerBody.safeParse(request.body);
    const { id } = request.params as { readonly id: string };
    if (!body.success || !isPlainId(id)) {
      return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
    }
    const { accountId, deviceId } = session;
    const stored = await reset.answerMark(accountId, {
      deviceId,
      markId: id,
      answer: body.data.answer,
    });
    const mark = await reset.readMark(accountId, deviceId);
    if (stored && mark?.markId === id) return { mark: markView(mark) };
    // The mark of somebody else is as unknown as one that never was.
    if (mark === null) return refuse(reply, 404, 'NOT_FOUND', 'Not found.');
    return mark.markId === id
      ? refuse(reply, 409, 'NOT_ASKED', 'This device is not asked about it.')
      : refuse(reply, 409, 'MARK_CHANGED', 'Messages were started again since then.');
  });
}
