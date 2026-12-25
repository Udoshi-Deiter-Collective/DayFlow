import { expect } from 'vitest';
import { codeOf } from '../auth/step-up-harness.js';
import { newUlid } from '../crypto/ulid.js';
import {
  type Answer,
  CHECK,
  HOUR,
  type IdentityHarness,
  MINUTE,
  type Passkey,
  PERMISSIONS,
  type Who,
} from './identity-check-harness.js';
import type { LostFactor } from './reset-store.js';
import { newMasterKey } from './reset-store-cases.js';
import type { SignedIn } from './test-harness.js';

/** Test support, not part of the relay: people who start waits and use them, through HTTP only. */

export const WAITS = '/v1/messenger/reset-waits';
export const DAY = 24 * HOUR;
export const JUNK = 'x'.repeat(43);
export const REFUSED = { status: 403, code: 'STEP_UP_REQUIRED' };
export const NOT_OPEN = { status: 409, code: 'WAY_NOT_OPEN' };

export type Caller = Pick<SignedIn, 'accessToken' | 'accountId' | 'deviceId'>;
export type WayBody =
  | { readonly way: 'now' }
  | { readonly way: 'after_wait'; readonly waitId: unknown }
  | { readonly way: 'first_setup'; readonly lost: readonly LostFactor[] };
/** What answers a check: the secret of an authenticator, a passkey, or nothing for a code by email. */
export type By = string | Passkey | undefined;
export type StartedWait = Record<string, unknown> & { readonly id: string };

export function waitActorsOf(h: IdentityHarness) {
  const codes = () => h.mailer.sent.filter((mail) => mail.kind === 'identity_check');
  const announcements = () => h.mailer.sent.filter((mail) => mail.kind === 'timed_notice');
  /** The token of the stop link in an announcement; the last one by default. */
  const tokenOf = (text = announcements().at(-1)?.summary ?? ''): string =>
    text.match(/#(\S+)/)?.[1] ?? '';
  const read = async (who: Caller) => (await h.call(who, 'GET', CHECK)).body;
  const waitOf = async (who: Caller) => (await read(who))['wait'] as StartedWait | null;

  /** Answers an opened check, and returns the proof. Fails the test if the check is not open. */
  const proofOf = async (who: Caller, check: Answer, by: By): Promise<string> => {
    const methods =
      by === undefined
        ? ['email']
        : typeof by === 'string'
          ? ['totp', 'recovery_code']
          : ['passkey'];
    expect(check, JSON.stringify(check.body)).toMatchObject({ status: 200, body: { methods } });
    const { checkId } = check.body;
    const person = who as Who;
    if (by !== undefined && typeof by !== 'string') {
      const passed = await h.answerWithPasskey(person, checkId, by);
      expect(passed, JSON.stringify(passed.body)).toMatchObject({ status: 200 });
      return String(passed.body['proof']);
    }
    if (by === undefined) {
      const sent = await h.call(who, 'POST', '/v1/auth/step-up/email/start', { checkId });
      expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 202 });
    }
    const passed =
      by === undefined
        ? await h.answerWithCode(person, checkId, 'email', codes().at(-1)?.code ?? '')
        : await h.answerWithCode(person, checkId, 'totp', codeOf(by));
    expect(passed, JSON.stringify(passed.body)).toMatchObject({ status: 200 });
    return String(passed.body['proof']);
  };

  const openWait = (who: Caller, lost: readonly LostFactor[]) =>
    h.call(who, 'POST', `${WAITS}/check`, { lost });
  const waitProof = async (who: Caller, lost: readonly LostFactor[], by?: By) =>
    proofOf(who, await openWait(who, lost), by);
  const startWait = (who: Caller, lost: readonly LostFactor[], stepUpProof: string) =>
    h.call(who, 'POST', WAITS, { lost, stepUpProof });
  /** The whole way to a wait that runs, or the test fails. */
  const begun = async (who: Caller, lost: readonly LostFactor[] = [], by?: By) => {
    const answer = await startWait(who, lost, await waitProof(who, lost, by));
    expect(answer, JSON.stringify(answer.body)).toMatchObject({
      status: 200,
      body: { wait: { state: 'waiting' } },
    });
    return answer.body['wait'] as StartedWait;
  };
  const stopHere = (who: Caller, id: unknown) => h.call(who, 'DELETE', `${WAITS}/${String(id)}`);
  const stopByLink = (token: string) => h.call(null, 'POST', `${WAITS}/stop`, { token });

  const openWay = (who: Caller, way: WayBody) => h.call(who, 'POST', CHECK, way);
  const wayProof = async (who: Caller, way: WayBody, by?: By) =>
    proofOf(who, await openWay(who, way), by);
  const permitWay = (who: Caller, way: WayBody, stepUpProof: string) =>
    h.call(who, 'POST', PERMISSIONS, { ...way, stepUpProof });
  /** A permission on this way, or the test fails. */
  const permitted = async (who: Caller, way: WayBody, by?: By): Promise<string> => {
    const answer = await permitWay(who, way, await wayProof(who, way, by));
    expect(answer, JSON.stringify(answer.body)).toMatchObject({ status: 200 });
    return String(answer.body['permissionId']);
  };

  /** A question as Synapse sends it, with whatever is in it. */
  const askRaw = (extra: object) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/internal/messenger/policy',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${h.config.messenger?.policySecret ?? ''}`,
      },
      payload: {
        action: 'replace_identity',
        userId: `@nobody:${h.config.messenger?.serverName ?? ''}`,
        masterKey: newMasterKey(),
        ...extra,
      },
    });
  const askSynapse = async (payload: object): Promise<Record<string, unknown>> => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/internal/messenger/policy',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${h.config.messenger?.policySecret ?? ''}`,
      },
      payload,
    });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  /**
   * The upload of new identity keys, as Synapse sees it: the permission is tied to a new key, and
   * Synapse asks the relay. `recoverySetup` is what Synapse's own records say; left out, as an
   * older module would.
   */
  const prepareUpload = async (who: Caller, permissionId: unknown) => {
    const masterKey = newMasterKey();
    const tied = await h.tie(who as Who, permissionId, masterKey);
    const { userId } = await h.openSession(who as SignedIn);
    const report = (outcome: 'replaced' | 'refused') =>
      askSynapse({ action: 'identity_outcome', userId, masterKey, outcome });
    const ask = async (recoverySetup?: 'never' | 'exists' | 'unknown') => {
      const question = { action: 'replace_identity', userId, masterKey };
      const said = await askSynapse({ ...question, ...(recoverySetup ? { recoverySetup } : {}) });
      return { tied: tied.status, allow: said['allow'], report };
    };
    return { ask, report };
  };
  const upload = async (
    who: Caller,
    permissionId: unknown,
    recoverySetup?: 'never' | 'exists' | 'unknown',
  ) => (await prepareUpload(who, permissionId)).ask(recoverySetup);
  /** An entry of the administrator's log, as the admin routes write it. */
  const adminDid = (action: string, accountId: string) =>
    h.adminRepo.appendAdminAudit({
      id: newUlid(),
      adminUsername: 'admin',
      sessionId: null,
      action,
      targetType: 'account',
      targetId: accountId,
      details: {},
      ipHash: null,
    });
  /** Signed in a minute ago: the address is older than anything that follows. */
  const entered = async (email: string): Promise<Who> => {
    const who = await h.enter(email);
    h.later(MINUTE);
    return who;
  };
  /** Someone with a passkey and an authenticator that both count. */
  const withBoth = async (email: string) => {
    const first = await h.enter(email);
    const { passkey } = await h.addPasskey(first);
    const { secret } = await h.addAuthenticator(first);
    h.later(25 * HOUR);
    return { who: await h.enterAgain(first), passkey, secret };
  };

  return {
    codes,
    announcements,
    tokenOf,
    read,
    waitOf,
    proofOf,
    openWait,
    waitProof,
    startWait,
    begun,
    stopHere,
    stopByLink,
    openWay,
    wayProof,
    permitWay,
    permitted,
    askRaw,
    prepareUpload,
    upload,
    adminDid,
    entered,
    withBoth,
  };
}
