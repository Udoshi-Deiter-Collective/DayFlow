import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMessengerHarness, type MessengerHarness } from './test-harness.js';

/** Also used by the tests of the Python module, so both sides agree on the shapes. */
const REQUESTS = JSON.parse(
  readFileSync(
    new URL('../../../../deploy/synapse/contract/policy-requests.json', import.meta.url),
    'utf8',
  ),
) as readonly { readonly action: string }[];

describe('policy route', () => {
  let h: MessengerHarness;
  let secret: string;
  beforeEach(async () => {
    h = await createMessengerHarness();
    secret = h.config.messenger?.policySecret ?? '';
  });
  afterEach(() => h.app.close());

  const ask = (payload: object | string | undefined, authorization?: string) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/internal/messenger/policy',
      headers: {
        ...(payload === undefined ? {} : { 'content-type': 'application/json' }),
        ...(authorization === undefined ? {} : { authorization }),
      },
      ...(payload === undefined ? {} : { payload }),
    });

  it('refuses callers without the exact secret, before reading the body', async () => {
    const wrong = `${secret.slice(0, -1)}${secret.endsWith('A') ? 'B' : 'A'}`;
    for (const authorization of [
      undefined,
      '',
      'Bearer ',
      secret,
      `Basic ${secret}`,
      `Bearer ${wrong}`,
      `Bearer ${secret}x`,
      `Bearer ${secret.slice(1)}`,
    ]) {
      for (const body of [REQUESTS[0], '{']) {
        const res = await ask(body, authorization);
        expect(res.statusCode).toBe(401);
        expect(res.json().error.code).toBe('UNAUTHORIZED');
      }
    }
  });

  it.each(REQUESTS.map((r) => [r.action, r] as const))('denies %s', async (_action, body) => {
    const res = await ask(body, `Bearer ${secret}`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ allow: false });
  });

  it('refuses unknown actions and bad bodies', async () => {
    const invite = REQUESTS.find((r) => r.action === 'invite');
    for (const body of [
      { ...invite, action: 'delete_room' },
      { ...invite, targetUserId: undefined },
      { ...invite, roomId: 7 },
      { ...invite, extra: true },
      {},
      [],
      '{"action":"invite","userId":"@a:localhost"x',
      undefined,
    ]) {
      const res = await ask(body, `Bearer ${secret}`);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('INVALID_REQUEST');
      expect(res.body).not.toContain('@a');
    }
  });

  it('does not limit Synapse, whose requests all come from one address', async () => {
    for (let i = 0; i < 150; i += 1) {
      expect((await ask(REQUESTS[0], `Bearer ${secret}`)).statusCode).toBe(200);
    }
  });
});
