import { expect, it } from 'vitest';
import { RelayClient } from '../../api/relayClient';
import { createContactsApi } from './contactsApi';

/** `null`: the connection breaks. */
const answering = (status: number | null, body: unknown = {}) => {
  const sent: string[] = [];
  const client = new RelayClient({
    fetchImpl: async (path, init) => {
      const text =
        init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : init?.body;
      sent.push(`${init?.method} ${String(path)} ${String(text ?? '')}`.trim());
      if (status === null) throw new TypeError('failed');
      return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  return { api: createContactsApi(client), sent };
};
const refusal = (code: string) => ({ error: { code, message: 'No.' } });
const CONTACT = {
  id: 'c1',
  status: 'accepted',
  isMineToAnswer: false,
  displayName: 'Ben',
  userId: '@ben:x.test',
  updatedAt: '2026-12-23T10:00:00.000Z',
};

it('reads contacts, and takes an answer of another shape for none', async () => {
  expect(await answering(200, { contacts: [CONTACT] }).api.contacts()).toEqual([CONTACT]);
  const wrong = { ...CONTACT, status: 'friend' };
  expect(await answering(200, { contacts: [CONTACT, wrong] }).api.contacts()).toBeNull();
  expect(await answering(200, {}).api.contacts()).toBeNull();
  expect(await answering(503, refusal('UNAVAILABLE')).api.contacts()).toBeNull();
  expect(await answering(null).api.contacts()).toBeNull();
});

it.each([
  [201, { contactId: 'c1' }, { kind: 'sent', contactId: 'c1' }],
  [403, refusal('MESSENGER_INVITE_REFUSED'), { kind: 'refused' }],
  [400, refusal('INVALID_REQUEST'), { kind: 'refused' }],
  [429, refusal('RATE_LIMITED'), { kind: 'refused' }],
  [503, refusal('UNAVAILABLE'), { kind: 'failed' }],
  [201, {}, { kind: 'failed' }],
  [null, {}, { kind: 'failed' }],
])('redeems: %s %j', async (status, body, expected) => {
  const { api, sent } = answering(status, body);
  expect(await api.redeem('secret')).toEqual(expected);
  // In the body, never in the address.
  expect(sent).toEqual(['POST /v1/messenger/invites/redeem {"token":"secret"}']);
});

it('makes an invite', async () => {
  const made = { id: 'i1', kind: 'code', token: 'ABCDE-FGHJK', expiresAt: 'soon' };
  expect(await answering(201, made).api.makeInvite('code')).toEqual({
    kind: 'made',
    invite: { id: 'i1', kind: 'code', expiresAt: 'soon' },
    token: 'ABCDE-FGHJK',
  });
  const limit = refusal('MESSENGER_INVITE_UNAVAILABLE');
  expect(await answering(403, limit).api.makeInvite('link')).toEqual({ kind: 'refused' });
  expect(await answering(null).api.makeInvite('link')).toEqual({ kind: 'failed' });
});

it('answers, removes, blocks and reports', async () => {
  const { api, sent } = answering(200, { ok: true });
  expect(await api.accept('a/b')).toBe(true);
  await api.decline('d');
  await api.remove('r');
  await api.block({ userId: '@x:x.test' });
  await api.unblock('u');
  await api.cancelInvite('i');
  expect(await api.sendReport(new TextEncoder().encode('{"exactly": 1}'))).toBe('sent');
  expect(sent).toEqual([
    'POST /v1/messenger/contacts/a%2Fb/accept',
    'POST /v1/messenger/contacts/d/decline',
    'DELETE /v1/messenger/contacts/r',
    'POST /v1/messenger/blocks {"userId":"@x:x.test"}',
    'DELETE /v1/messenger/blocks/u',
    'DELETE /v1/messenger/invites/i',
    'POST /v1/messenger/reports {"exactly": 1}',
  ]);
  expect(await answering(404, refusal('NOT_FOUND')).api.accept('a')).toBe(false);
  const report = (status: number, code: string) =>
    answering(status, refusal(code)).api.sendReport(new Uint8Array());
  expect(await report(413, 'MESSENGER_REPORT_TOO_LARGE')).toBe('too_large');
  expect(await report(429, 'RATE_LIMITED')).toBe('limit');
  expect(await report(403, 'MESSENGER_NOT_AVAILABLE')).toBe('failed');
});
