import { expect } from 'vitest';
import { mailsFor, mailsTo } from './mail-sink.js';
import type { RealRelay } from './real-relay.js';
import { eventually, type Person } from './relay-harness.js';
import { type Answer, type Json, object, required, text } from './support.js';

/**
 * Steps of a wait against the relay's container, which sends its emails by SMTP. Time is moved in
 * the test database; the length of the wait is never changed.
 */

export const RELAY_URL = required('MESSENGER_IT_BUILT_RELAY_URL');
export const DAY_MS = 24 * 60 * 60 * 1000;
const ANNOUNCED = /asked (again )?to start your messages again/;

/** Every time a wait depends on, moved into the past for this account. */
const TIMES: Readonly<Record<string, readonly [string, readonly string[]]>> = {
  accounts: ['id', ['created_at', 'email_verified_at']],
  passkey_credentials: ['account_id', ['created_at']],
  totp_factors: ['account_id', ['created_at', 'verified_at']],
  audit_events: ['account_id', ['created_at']],
  messenger_reset_waits: [
    'account_id',
    ['created_at', 'counted_at', 'started_at', 'ends_at', 'usable_until', 'ended_at', 'shown_at'],
  ],
};

export function waitSteps(relay: RealRelay) {
  const live = () => relay.live();

  async function later(who: Person, ms: number): Promise<void> {
    for (const [table, [key, columns]] of Object.entries(TIMES)) {
      const moved = columns.map((c) => `${c} = ${c} - $1 * INTERVAL '1 millisecond'`).join(', ');
      await live().owner.query(`UPDATE ${table} SET ${moved} WHERE ${key} = $2`, [
        ms,
        who.accountId,
      ]);
    }
  }

  const state = async (who: Person): Promise<Json> =>
    (await relay.api(who, 'GET', 'messenger/identity-check')).json;
  const waitOf = async (who: Person): Promise<Json | null> => {
    const { wait } = await state(who);
    return wait === null ? null : object(wait);
  };
  const announcements = async (who: Person) =>
    (await mailsFor(who.email)).filter((mail) => ANNOUNCED.test(mail.subject));

  /** A fresh proof by a code that the container sent to the mail server. */
  async function proofByEmail(who: Person, check: Answer): Promise<string> {
    expect(check.json).toMatchObject({ methods: ['email'] });
    const { checkId } = check.json;
    const known = new Set(await mailsTo(who.email));
    expect((await relay.api(who, 'POST', 'auth/step-up/email/start', { checkId })).status).toBe(
      202,
    );
    let code = '';
    await eventually(
      async () => {
        const fresh = (await mailsTo(who.email)).length - known.size;
        const mails = (await mailsFor(who.email)).slice(-Math.max(fresh, 0));
        const mail = mails.find((m) => m.subject.includes('Confirm it is you'));
        code = mail?.text.split(/\r?\n/)[2]?.trim() ?? '';
        return code !== '';
      },
      { timeoutMs: 20_000 },
    );
    const passed = await relay.api(who, 'POST', 'auth/step-up/verify', {
      checkId,
      method: 'email',
      code,
    });
    expect(passed.status).toBe(200);
    return text(passed.json['proof']);
  }
  const waitProof = async (who: Person, lost: readonly string[]): Promise<string> => {
    const check = await relay.api(who, 'POST', 'messenger/reset-waits/check', { lost });
    expect(check.status).toBe(200);
    return proofByEmail(who, check);
  };
  const startWait = (who: Person, lost: readonly string[], stepUpProof: string): Promise<Answer> =>
    relay.api(who, 'POST', 'messenger/reset-waits', { lost, stepUpProof });
  /** A wait that runs, or the test fails. */
  async function begun(who: Person, lost: readonly string[] = []): Promise<Json> {
    const answer = await startWait(who, lost, await waitProof(who, lost));
    expect(answer.status).toBe(200);
    const wait = object(answer.json['wait']);
    expect(wait).toMatchObject({ state: 'waiting' });
    return wait;
  }
  const stopByToken = async (token: string): Promise<{ status: number; body: string }> => {
    const res = await fetch(`${RELAY_URL}/v1/messenger/reset-waits/stop`, {
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '198.51.100.77' },
      body: JSON.stringify({ token }),
    });
    return { status: res.status, body: await res.text() };
  };
  const linkIn = (mailText: string): string => /https?:\/\/\S+/.exec(mailText)?.[0] ?? '';

  return {
    later,
    state,
    waitOf,
    announcements,
    proofByEmail,
    waitProof,
    startWait,
    begun,
    stopByToken,
    linkIn,
  };
}
