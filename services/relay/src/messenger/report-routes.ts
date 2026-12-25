/** How a person reports someone: with the messages they choose, and nothing else (PRD §18.6). */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import { newUlid } from '../crypto/ulid.js';
import { isOnFor, type MessengerConfig } from './config.js';
import { handleMessengerError, hideRoute, noStore, refuse } from './http.js';
import { localpartOf } from './identifiers.js';
import type { ReportStore } from './report-store.js';
import { maxReportBytes, readReport, sealReport } from './reports.js';

const PATH = '/v1/messenger/reports';

/** The person can do something about a report that is too large, so they are told (D-57). */
function handleReportError(
  error: unknown,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  if ((error as { statusCode?: unknown }).statusCode !== 413) {
    return handleMessengerError(error, request, reply);
  }
  return refuse(
    reply,
    413,
    'MESSENGER_REPORT_TOO_LARGE',
    'This report is too large. Please choose fewer messages.',
  );
}

export function registerMessengerReportRoute(
  app: FastifyInstance,
  ctx: AuthContext,
  messenger: { readonly config: MessengerConfig; readonly reports: ReportStore } | null,
): void {
  if (messenger === null) {
    app.post(PATH, { onRequest: [noStore, hideRoute] }, hideRoute);
    return;
  }
  const { config, reports } = messenger;
  const { serverName } = config;

  // A plugin of its own, so that the other routes keep their parser. This one hands over the bytes,
  // because a report is stored exactly as it was sent.
  app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer' },
      async (_request: FastifyRequest, body: Buffer) => body,
    );
    scope.post(
      PATH,
      {
        bodyLimit: maxReportBytes(serverName),
        onRequest: noStore,
        errorHandler: handleReportError,
        // The request log is readable for every admin and with the everyday database role. It must
        // not show who sent a report, or when.
        logLevel: 'error',
        config: { rateLimit: { max: 5, timeWindow: '1 minute' }, isUnrecorded: true },
      },
      async (request, reply) => {
        // Without a look at the age band: someone whose messaging was turned off may need to report.
        const person = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!person) return reply;
        if (!isOnFor(config, person.accountId)) {
          return refuse(
            reply,
            403,
            'MESSENGER_NOT_AVAILABLE',
            'Messages are not available for this account.',
          );
        }
        const raw = Buffer.isBuffer(request.body) ? request.body : null;
        const report = raw && readReport(raw, serverName);
        const reportedLocalpart = report && localpartOf(report.reportedUserId, serverName);
        if (!raw || !report || !reportedLocalpart) {
          return refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
        }
        const id = newUlid();
        const isTaken = await reports.submit(person.accountId, {
          id,
          reportedLocalpart,
          category: report.category,
          messageCount: report.messages.length,
          ciphertext: sealReport(ctx.config.masterKey, id, raw),
        });
        if (!isTaken) {
          return refuse(
            reply,
            429,
            'MESSENGER_REPORT_LIMIT',
            'You have sent as many reports as one day allows. Please try again tomorrow.',
          );
        }
        // The same whether or not the reported name belongs to anyone.
        return reply.code(202).send({ ok: true });
      },
    );
  });
}
