/** Export, erasure and the admin's access rules (DF-173). The database's part: lifecycle.pg.test.ts. */

import type { FastifyBaseLogger } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createErasureWorker } from './erasure-worker.js';
import { createMessengerExport } from './export.js';
import { createMemoryLifecycleStore, type PendingErasure } from './lifecycle-store.js';
import type { MatrixFailure } from './matrix-client.js';
import { sealReport } from './reports.js';
import { parseReportDays } from './retention.js';
import type { SafetyStore } from './safety-store.js';
import { createMessengerHarness, type MessengerHarness, type SignedIn } from './test-harness.js';

let h: MessengerHarness | undefined;
afterEach(() => h?.app.close());

const bearer = (who: SignedIn) => ({ authorization: `Bearer ${who.accessToken}` });
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() } as unknown as FastifyBaseLogger;
const LOCALPART = `u${'a'.repeat(32)}`;

describe('the erasure of deleted accounts', () => {
  const queued = () =>
    new Map<string, PendingErasure & { dueAt: number }>([
      [LOCALPART, { localpart: LOCALPART, version: '1', attempts: 0, dueAt: 0 }],
    ]);

  it('erases the homeserver account and then forgets it', async () => {
    const erasures = queued();
    const eraseUser = vi.fn(async () => ({ ok: true as const, value: null }));
    const store = createMemoryLifecycleStore({ safety: {} as SafetyStore, erasures });
    const worker = createErasureWorker({
      store,
      matrix: { eraseUser },
      serverName: 'example.test',
      log,
    });
    await worker.drainOnce();
    expect(eraseUser).toHaveBeenCalledWith(`@${LOCALPART}:example.test`);
    expect(erasures.size).toBe(0);
  });

  it('keeps the work when Synapse does not confirm it', async () => {
    const erasures = queued();
    const failure: MatrixFailure = {
      ok: false,
      reason: 'unavailable',
      status: 503,
      errcode: null,
      retryAfterMs: null,
    };
    const store = createMemoryLifecycleStore({
      safety: {} as SafetyStore,
      erasures,
      now: () => 1000,
    });
    const worker = createErasureWorker({
      store,
      matrix: { eraseUser: async () => failure },
      serverName: 'example.test',
      log,
    });
    await worker.drainOnce();
    expect(erasures.get(LOCALPART)).toMatchObject({ attempts: 1, dueAt: 2000 });
  });
});

describe('the export', () => {
  const masterKey = Buffer.alloc(32, 7);
  const data = {
    matrixName: LOCALPART,
    profile: null,
    ageBandChanges: [],
    contacts: [],
    openInvites: [],
    blocks: [],
  };

  it('opens the reports that the person sent, and says when one cannot be opened', async () => {
    const id = 'report-1';
    const sealed = sealReport(masterKey, id, Buffer.from('{"reason":"why"}'));
    const exported = await createMessengerExport({
      masterKey,
      store: {
        exportData: async () => ({
          ...data,
          reports: [
            { id, sealed },
            { id: 'report-2', sealed },
          ],
        }),
      },
    })('account');
    expect(exported).toMatchObject({
      reports: [
        { id, content: { reason: 'why' } },
        { id: 'report-2', content: null },
      ],
    });
    expect(JSON.stringify(exported)).not.toContain('sealed');
  });

  it('is absent for someone who never used messages', async () => {
    const store = { exportData: async () => ({ ...data, matrixName: null, reports: [] }) };
    expect(await createMessengerExport({ masterKey, store })('account')).toBeNull();
  });

  it('is part of the account export, with the own messaging name only', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn('one@example.test', { messagingName: 'Pat' });
    await h.signIn('two@example.test', { messagingName: 'Sam' });
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/account/export',
      headers: bearer(who),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().messenger.profile).toMatchObject({ displayName: 'Pat' });
    expect(res.body).not.toContain('Sam');
  });
});

describe('the admin of messaging', () => {
  const off = (accountId: string, headers: Record<string, string>) =>
    (h as MessengerHarness).app.inject({
      method: 'POST',
      url: `/v1/admin/messenger/accounts/${accountId}/messaging-off`,
      headers,
    });
  const get = (url: string, headers: Record<string, string>) =>
    (h as MessengerHarness).app.inject({ url: `/v1/admin/messenger/${url}`, headers });

  it('is for admins only', async () => {
    h = await createMessengerHarness();
    const who = await h.signIn('one@example.test');
    for (const headers of [{}, bearer(who)]) {
      expect((await off(who.accountId, headers)).statusCode).toBe(401);
      expect((await get('health', headers)).statusCode).toBe(401);
      expect((await get('reports', headers)).statusCode).toBe(401);
    }
  });

  it('turns messaging off for one account, ends its session and records it', async () => {
    h = await createMessengerHarness();
    const cookie = await h.signInAdmin();
    const who = await h.signIn('one@example.test');
    const session = await h.openSession(who);

    expect((await off(who.accountId, { cookie })).statusCode).toBe(200);
    await vi.waitFor(() => expect(h?.fake.isLive(session.accessToken)).toBe(false));
    expect((await h.requestSession(who)).statusCode).toBe(403);
    const audits = await h.adminRepo.listAdminAudit({
      action: 'messenger.account.messaging_off',
    });
    expect(audits.items).toMatchObject([{ targetId: who.accountId }]);
    expect((await off('nobody', { cookie })).statusCode).toBe(404);
  });

  it('records who listed the report queue, and gives counts without names', async () => {
    h = await createMessengerHarness();
    const cookie = await h.signInAdmin();
    await h.signIn('one@example.test', { messagingName: 'Pat' });
    expect((await get('reports?status=closed', { cookie })).statusCode).toBe(200);
    const audits = await h.adminRepo.listAdminAudit({ action: 'messenger.report.list' });
    expect(audits.items).toMatchObject([{ details: { status: 'closed' } }]);

    const health = await get('health', { cookie });
    expect(health.statusCode).toBe(200);
    expect(Object.keys(health.json())).toEqual(['homeserverUp', 'counts', 'limits']);
    expect(health.body).not.toContain('Pat');
  });
});

describe('the retention of closed reports', () => {
  it('is 180 days unless set higher, and never lower', () => {
    expect(parseReportDays(undefined)).toBe(180);
    expect(parseReportDays('365')).toBe(365);
    for (const wrong of ['179', '0', 'forever', '3651']) {
      expect(() => parseReportDays(wrong)).toThrow('DAYFLOW_MESSENGER_REPORT_DAYS');
    }
  });
});
