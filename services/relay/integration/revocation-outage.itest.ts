import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  bothEnded,
  createLiveRelay,
  eventually,
  type LiveRelay,
  type Person,
  queuedRows,
  renew,
  type TokenPair,
  whoami,
} from './relay-harness.js';
import { compose, restartProxy, synapseHealthy } from './support.js';

/** The attempt after which the relay waits longest: 30 seconds, against 1 after the first. */
const LONGEST_PAUSE_AFTER = 6;
const OUTAGE_MS = 20_000;
/** An outage, a restart of Synapse, and the 60 seconds themselves. */
const TEST_TIMEOUT_MS = 240_000;

const open: LiveRelay[] = [];
async function newRelay(): Promise<LiveRelay> {
  const relay = await createLiveRelay();
  open.push(relay);
  return relay;
}

const times: string[] = [];
beforeAll(async () => {
  await synapseHealthy();
});
// Also after a failure: the next test and the other files need Synapse.
afterEach(async () => {
  await Promise.allSettled(open.splice(0).map((relay) => relay.close()));
  await startSynapse();
});
afterAll(async () => {
  await restartProxy();
  console.log(`Milliseconds from Synapse's first healthy answer:\n${times.join('\n')}`);
});

/** Starts Synapse and returns the moment of its first healthy answer. */
async function startSynapse(): Promise<number> {
  const [, healthyAt] = await Promise.all([
    compose('start', 'synapse'),
    synapseHealthy().then(() => performance.now()),
  ]);
  return healthyAt;
}

interface OpenSession {
  readonly person: Person;
  readonly matrixDeviceId: string;
  readonly pair: TokenPair;
}
async function openSession(relay: LiveRelay): Promise<OpenSession> {
  const person = await relay.signIn();
  const session = await relay.openSession(person);
  return { person, matrixDeviceId: session.deviceId, pair: await renew(session) };
}

const bearer = (who: Person) => ({ authorization: `Bearer ${who.accessToken}` });

describe('a revocation while Synapse is down', () => {
  it(
    'succeeds at once in DayFlow, waits, and ends the session when Synapse is back',
    async () => {
      const relay = await newRelay();
      const admin = await relay.signInAdmin();
      const revoked = await openSession(relay);
      const signedOut = await openSession(relay);
      const purged = await openSession(relay);
      const newcomer = await relay.signIn();
      const helper = await relay.signIn(revoked.person.email, { approve: true });
      const sessions = [revoked, signedOut, purged];
      const ids = sessions.map((s) => s.matrixDeviceId);

      await compose('stop', 'synapse');
      const downSince = performance.now();

      await expect(whoami(revoked.pair.accessToken)).rejects.toThrow();

      const requests = [
        {
          method: 'DELETE',
          url: `/v1/devices/${revoked.person.deviceId}`,
          remoteAddress: helper.remoteAddress,
          headers: bearer(helper),
        },
        {
          method: 'POST',
          url: '/v1/auth/logout',
          remoteAddress: signedOut.person.remoteAddress,
          headers: { cookie: signedOut.person.refreshCookie },
        },
        {
          method: 'POST',
          url: `/v1/admin/users/${purged.person.accountId}/deletion`,
          headers: { cookie: admin },
          payload: { action: 'purge' },
        },
      ] as const;
      for (const request of requests) {
        const start = performance.now();
        const { statusCode } = await relay.app.inject(request);
        expect(statusCode, request.url).toBe(200);
        expect(performance.now() - start, request.url).toBeLessThan(2_000);
      }
      expect(await relay.repo.getAccount(purged.person.accountId)).toBeNull();

      const refused = await relay.requestSession(newcomer);
      expect(refused.statusCode).toBe(503);
      expect(refused.json().error.code).toBe('MESSENGER_UNAVAILABLE');

      // Start again just after a failed sixth attempt, when the next one is as far off as it gets.
      await eventually(async () => {
        const waiting = await queuedRows(relay.owner, ids);
        expect(waiting.map((row) => row.matrixDeviceId).sort()).toEqual([...ids].sort());
        return waiting.every(({ attempts }) => attempts >= LONGEST_PAUSE_AFTER);
      });
      expect(performance.now() - downSince).toBeGreaterThan(OUTAGE_MS);
      expect(relay.logText()).toContain('Matrix sessions could not be ended yet');

      const since = await startSynapse();
      const names = ['device revoke', 'sign-out', 'admin purge'];
      const ended = await Promise.all(
        sessions.map(({ pair }) => eventually(bothEnded(pair), { since })),
      );
      times.push(...ended.map((ms, at) => `  ${ms}  ${names[at]}`));
      await eventually(async () => (await queuedRows(relay.owner, ids)).length === 0, { since });
      // The outage changed nothing for someone who lost nothing.
      expect((await relay.requestSession(newcomer)).statusCode).toBe(200);
      const log = relay.logText();
      expect([...relay.exchanged].filter((value) => log.includes(value))).toHaveLength(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'survives a restart of the relay',
    async () => {
      const before = await newRelay();
      const { person, matrixDeviceId, pair } = await openSession(before);

      await compose('stop', 'synapse');
      const downSince = performance.now();
      const { statusCode } = await before.app.inject({
        method: 'POST',
        url: '/v1/auth/logout',
        remoteAddress: person.remoteAddress,
        headers: { cookie: person.refreshCookie },
      });
      expect(statusCode).toBe(200);
      const attempted = async (relay: LiveRelay, atLeast: number) =>
        ((await queuedRows(relay.owner, [matrixDeviceId]))[0]?.attempts ?? 0) >= atLeast;
      await eventually(() => attempted(before, 1));
      await before.close();

      const after = await newRelay();
      await sleep(OUTAGE_MS - (performance.now() - downSince));
      expect(await attempted(after, 1)).toBe(true);

      const since = await startSynapse();
      times.push(`  ${await eventually(bothEnded(pair), { since })}  sign-out, relay restarted`);
      const isGone = async () => (await queuedRows(after.owner, [matrixDeviceId])).length === 0;
      await eventually(isGone, { since });
    },
    TEST_TIMEOUT_MS,
  );
});
