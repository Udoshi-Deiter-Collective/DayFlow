/** End-to-end encrypted content sync (ADR-0007). The relay stores and returns ciphertext only. */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  type AuthContext,
  type AuthenticatedPrincipal,
  authenticateRequest,
  hashClientIp,
} from '../auth/sessions.js';
import { newUlid } from '../crypto/ulid.js';
import { SyncFullError, type SyncStore, VaultChangedError } from '../db/sync-store.js';

const MAX_ITEMS = 200;
/** One change at most, before base64. A page this long is far beyond normal writing. */
const MAX_ITEM_BYTES = 8 * 1024 * 1024 + 1024;
const ITEMS_BODY_LIMIT = 12 * 1024 * 1024;
/** A 10 MB file, its name, and the encryption's own bytes. */
const FILE_BODY_LIMIT = 10 * 1024 * 1024 + 8 * 1024;

const vaultId = z.string().uuid();
const tag = z.string().regex(/^[0-9a-f]{64}$/);
const base64 = (maxBytes: number) =>
  z
    .string()
    .min(4)
    .max(Math.ceil(maxBytes / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .transform((s) => Buffer.from(s, 'base64'));

const vaultBody = z.object({
  id: vaultId,
  kdf: z.string().min(1).max(64),
  salt: base64(64),
  byPassphrase: base64(256),
  byRecovery: base64(256),
  replaces: vaultId.nullable(),
});
const item = z.object({ doc: tag, data: base64(MAX_ITEM_BYTES) });
const itemsBody = z.object({ items: z.array(item).min(1).max(MAX_ITEMS) });
const position = z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const snapshotBody = item.extend({ upTo: position });
const vaultParams = z.object({ vault: vaultId });
const fileParams = vaultParams.extend({ tag });
const itemsQuery = z.object({ after: position.default(0) });

const limit = (max: number) => ({ rateLimit: { max, timeWindow: '1 minute' } });

export function registerSyncRoutes(app: FastifyInstance, ctx: AuthContext, store: SyncStore): void {
  if (!app.hasContentTypeParser('application/octet-stream')) {
    app.addContentTypeParser(
      'application/octet-stream',
      { parseAs: 'buffer' },
      (_request, body, done) => done(null, body),
    );
  }

  /**
   * Checked before the body is read: these bodies are far larger than on any other route. Not in
   * `onRequest`, where it would run before the rate limit and so leave refused requests unlimited.
   */
  const principals = new WeakMap<FastifyRequest, AuthenticatedPrincipal>();
  const preParsing = async (request: FastifyRequest, reply: FastifyReply): Promise<unknown> => {
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    if (!principal) return reply;
    principals.set(request, principal);
    return undefined;
  };

  /** Run, and turn the store's refusals into answers the client understands. */
  const answer = async (
    request: FastifyRequest,
    reply: FastifyReply,
    run: (principal: AuthenticatedPrincipal) => Promise<unknown>,
  ): Promise<unknown> => {
    const principal = principals.get(request);
    if (!principal) throw new Error('sync route without authentication');
    reply.header('cache-control', 'no-store');
    try {
      return await reply.send(await run(principal));
    } catch (err) {
      const refuse = (status: number, code: string, message: string): FastifyReply =>
        reply.code(status).send({ error: { code, message } });
      if (err instanceof z.ZodError) {
        return refuse(400, 'INVALID_REQUEST', 'The sync request is not valid.');
      }
      if (err instanceof VaultChangedError) {
        return refuse(409, 'VAULT_CHANGED', 'The synced copy was replaced or deleted.');
      }
      if (err instanceof SyncFullError) {
        return refuse(413, 'SYNC_FULL', 'This account has used all its sync space.');
      }
      throw err;
    }
  };

  const record = async (
    request: FastifyRequest,
    { accountId, deviceId }: AuthenticatedPrincipal,
    eventType: string,
    alert: { readonly subject: string; readonly summary: string } | null,
  ): Promise<void> => {
    await ctx.repo.appendAuditEvent(accountId, {
      id: newUlid(),
      deviceId,
      eventType,
      ipHash: hashClientIp(ctx.config, request.ip),
      metadata: {},
    });
    const account = alert === null ? null : await ctx.repo.getAccount(accountId);
    if (alert === null || account === null) return;
    try {
      await ctx.mailer.sendSecurityAlert({ to: account.email, ...alert });
    } catch (err) {
      // The change is made and logged; a mail outage must not report it as failed.
      request.log.error({ err }, 'sync security alert was not sent');
    }
  };

  app.get('/v1/sync/vault', { preParsing, config: limit(60) }, (request, reply) =>
    answer(request, reply, async ({ accountId }) => {
      const vault = await store.getVault(accountId);
      if (vault === null) return { vault: null };
      const { id, kdf, salt, byPassphrase, byRecovery } = vault;
      return {
        vault: {
          id,
          kdf,
          salt: salt.toString('base64'),
          byPassphrase: byPassphrase.toString('base64'),
          byRecovery: byRecovery.toString('base64'),
        },
      };
    }),
  );

  app.put('/v1/sync/vault', { preParsing, config: limit(10) }, (request, reply) =>
    answer(request, reply, async (principal) => {
      const { replaces, ...vault } = vaultBody.parse(request.body);
      await store.putVault(principal.accountId, vault, replaces);
      await record(
        request,
        principal,
        replaces === null ? 'sync.started' : 'sync.replaced',
        replaces === null
          ? null
          : {
              subject: 'Your DayFlow sync passphrase was changed',
              summary:
                'The encrypted copy of your tasks and pages was replaced and its passphrase changed. Your other devices will ask for the new passphrase. If this was not you, open Account & Devices and remove devices you do not recognize.',
            },
      );
      return { ok: true };
    }),
  );

  app.delete('/v1/sync/vault/:vault', { preParsing, config: limit(10) }, (request, reply) =>
    answer(request, reply, async (principal) => {
      await store.deleteVault(principal.accountId, vaultParams.parse(request.params).vault);
      await record(request, principal, 'sync.deleted', {
        subject: 'Your DayFlow synced copy was deleted',
        summary:
          'The encrypted copy of your tasks and pages was deleted from the server. Content on your devices was not changed. If this was not you, open Account & Devices and remove devices you do not recognize.',
      });
      return { ok: true };
    }),
  );

  app.get('/v1/sync/:vault/items', { preParsing, config: limit(120) }, (request, reply) =>
    answer(request, reply, async ({ accountId }) => {
      const { vault } = vaultParams.parse(request.params);
      const { after } = itemsQuery.parse(request.query);
      const page = await store.readItems(accountId, vault, after);
      return {
        items: page.items.map((i) => ({ ...i, data: i.data.toString('base64') })),
        lastSeq: page.lastSeq,
      };
    }),
  );

  app.post(
    '/v1/sync/:vault/items',
    { bodyLimit: ITEMS_BODY_LIMIT, preParsing, config: limit(120) },
    (request, reply) =>
      answer(request, reply, ({ accountId }) => {
        const { vault } = vaultParams.parse(request.params);
        return store.appendItems(accountId, vault, itemsBody.parse(request.body).items);
      }),
  );

  app.post(
    '/v1/sync/:vault/snapshot',
    { bodyLimit: ITEMS_BODY_LIMIT, preParsing, config: limit(60) },
    (request, reply) =>
      answer(request, reply, async ({ accountId }) => {
        const { vault } = vaultParams.parse(request.params);
        const { upTo, ...whole } = snapshotBody.parse(request.body);
        await store.putSnapshot(accountId, vault, whole, upTo);
        return { ok: true };
      }),
  );

  app.get('/v1/sync/:vault/files', { preParsing, config: limit(60) }, (request, reply) =>
    answer(request, reply, async ({ accountId }) => ({
      files: await store.listFiles(accountId, vaultParams.parse(request.params).vault),
    })),
  );

  app.get('/v1/sync/:vault/files/:tag', { preParsing, config: limit(240) }, (request, reply) =>
    answer(request, reply, async ({ accountId }) => {
      const params = fileParams.parse(request.params);
      const data = await store.readFile(accountId, params.vault, params.tag);
      if (data === null) {
        reply.code(404);
        return { error: { code: 'FILE_NOT_FOUND', message: 'That file is not stored here.' } };
      }
      reply.type('application/octet-stream');
      return data;
    }),
  );

  app.put(
    '/v1/sync/:vault/files/:tag',
    { bodyLimit: FILE_BODY_LIMIT, preParsing, config: limit(240) },
    (request, reply) =>
      answer(request, reply, async ({ accountId }) => {
        const params = fileParams.parse(request.params);
        const data = z.instanceof(Buffer).parse(request.body);
        await store.putFile(accountId, params.vault, params.tag, data);
        return { ok: true };
      }),
  );

  app.delete('/v1/sync/:vault/files/:tag', { preParsing, config: limit(240) }, (request, reply) =>
    answer(request, reply, async ({ accountId }) => {
      const params = fileParams.parse(request.params);
      await store.deleteFile(accountId, params.vault, params.tag);
      return { ok: true };
    }),
  );
}
