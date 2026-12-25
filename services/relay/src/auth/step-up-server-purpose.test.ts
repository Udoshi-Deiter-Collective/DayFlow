import { expect, it, vi } from 'vitest';
import type * as StepUp from './step-up.js';
import { createHarness } from './step-up-harness.js';

// There is no server purpose yet, so one of the real ones is made to look like it for the routes.
vi.mock('./step-up.js', async (load) => {
  const real = await load<typeof StepUp>();
  return {
    ...real,
    purposeRule: (purpose: StepUp.StepUpPurpose): ReturnType<typeof real.purposeRule> => ({
      ...real.purposeRule(purpose),
      openedBy: purpose === 'passkey.add' ? 'server' : 'client',
    }),
  };
});

it('lets the browser open a check only for a client purpose', async () => {
  const h = await createHarness();
  try {
    const { token } = await h.openSession();
    expect(await h.open(token, 'passkey.add')).toMatchObject({
      status: 400,
      code: 'INVALID_REQUEST',
    });
    expect((await h.open(token, 'totp.enroll')).status).toBe(200);
    // A route on the relay can still open it.
    const opened = await h.call(token, 'POST', '/test/open', { purpose: 'passkey.add' });
    expect(opened.body['methods']).toEqual(['email']);
  } finally {
    await h.app.close();
  }
});
