import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect } from 'vitest';
import { computeTotpAtStep } from '../src/crypto/totp.js';
import { createVirtualPasskeyAuthenticator } from '../src/test-helpers.js';
import { type Device, PAGE_ORIGIN } from './browser.js';
import type { RealRelay } from './real-relay.js';
import type { Person } from './relay-harness.js';
import { type Answer, type Json, object, text } from './support.js';
import { waitSteps } from './wait-steps.js';

/**
 * The ways to a permission to start again, against the relay's container: with a real passkey, a
 * real authenticator or a code by email, now, after a wait, or after an interrupted first setup.
 */

export type Passkey = ReturnType<typeof createVirtualPasskeyAuthenticator>;
/** A passkey, the secret of an authenticator, or nothing: a code by email. */
export type By = Passkey | string | undefined;
export type Way =
  | { readonly way: 'now' }
  | { readonly way: 'after_wait'; readonly waitId: unknown }
  | { readonly way: 'first_setup'; readonly lost: readonly string[] };

const STEP_MS = 30_000;
/** The steps of each secret whose code was used. The relay takes every code once. */
const usedSteps = new Map<string, Set<number>>();
async function unusedCode(secret: string): Promise<string> {
  const used = usedSteps.get(secret) ?? new Set<number>();
  usedSteps.set(secret, used);
  for (;;) {
    const now = Math.floor(Date.now() / STEP_MS);
    const step = [now, now + 1, now - 1].find((candidate) => !used.has(candidate));
    if (step !== undefined) {
      // No earlier code works after a later one.
      for (let earlier = now - 1; earlier <= step; earlier += 1) used.add(earlier);
      return computeTotpAtStep(secret, step);
    }
    await sleep(STEP_MS - (Date.now() % STEP_MS) + 50);
  }
}

export const lab = ({ browser }: Device) => browser.lab;

/** A new recovery key, confirmed. Nothing has left the browser. */
export async function newKey(device: Device): Promise<string> {
  const key = await lab(device).prepare();
  expect(await lab(device).confirm(key.slice(-9))).toBe(true);
  return key;
}

export function ways(relay: RealRelay) {
  const steps = waitSteps(relay);
  const counters = new WeakMap<Passkey, number>();

  /** Through the real routes, in a session that has just signed in. */
  async function addPasskey(who: Person): Promise<Passkey> {
    const passkey = createVirtualPasskeyAuthenticator(new URL(PAGE_ORIGIN).hostname, PAGE_ORIGIN);
    const options = await relay.api(who, 'POST', 'auth/passkey/register/options', {});
    expect(options.status, JSON.stringify(options.json)).toBe(200);
    const saved = await relay.api(who, 'POST', 'auth/passkey/register/verify', {
      response: passkey.createRegistrationResponse(
        text(object(options.json['options'])['challenge']),
      ),
    });
    expect(saved.status, JSON.stringify(saved.json)).toBe(201);
    counters.set(passkey, 1);
    return passkey;
  }

  /** A passkey that nobody can use any more: it is in the database, and its key is nowhere. */
  async function lostPasskey(who: Person): Promise<void> {
    await relay.live().repo.insertPasskey(who.accountId, {
      id: `pk_${randomBytes(8).toString('hex')}`,
      credentialId: `cred_${randomBytes(8).toString('hex')}`,
      publicKey: randomBytes(32),
      counter: 0,
      deviceType: 'singleDevice',
      backedUp: false,
      transports: [],
      label: 'Passkey',
    });
  }

  /** Returns the secret. */
  async function addAuthenticator(who: Person): Promise<string> {
    const setup = await relay.api(who, 'POST', 'auth/totp/enroll', {});
    expect(setup.status, JSON.stringify(setup.json)).toBe(200);
    const secret = text(setup.json['secret']);
    const done = await relay.api(who, 'POST', 'auth/totp/verify', {
      code: await unusedCode(secret),
    });
    expect(done.status, JSON.stringify(done.json)).toBe(200);
    return secret;
  }

  /** Answers an opened check, and returns the proof. */
  async function proofOf(who: Person, check: Answer, by: By): Promise<string> {
    expect(check.status, JSON.stringify(check.json)).toBe(200);
    const { checkId } = check.json;
    if (by === undefined) return steps.proofByEmail(who, check);
    const methods = check.json['methods'];
    expect(methods).toContain(typeof by === 'string' ? 'totp' : 'passkey');
    expect(methods).not.toContain('email');
    let answer: Json;
    if (typeof by === 'string') {
      answer = { checkId, method: 'totp', code: await unusedCode(by) };
    } else {
      const options = await relay.api(who, 'POST', 'auth/step-up/passkey/options', { checkId });
      expect(options.status, JSON.stringify(options.json)).toBe(200);
      const counter = (counters.get(by) ?? 1) + 1;
      counters.set(by, counter);
      const challenge = text(object(options.json['options'])['challenge']);
      const response = by.createAuthenticationResponse(challenge, counter);
      answer = { checkId, method: 'passkey', response };
    }
    const passed = await relay.api(who, 'POST', 'auth/step-up/verify', answer);
    expect(passed.status, JSON.stringify(passed.json)).toBe(200);
    return text(passed.json['proof']);
  }

  const openWay = (who: Person, way: Way): Promise<Answer> =>
    relay.api(who, 'POST', 'messenger/identity-check', way);
  const permit = (who: Person, way: Way, stepUpProof: string): Promise<Answer> =>
    relay.api(who, 'POST', 'messenger/reset-permissions', { ...way, stepUpProof });
  /** Check, proof and permission on this way, or the test fails. Returns the permission's ID. */
  async function permitted(who: Person, way: Way, by?: By): Promise<string> {
    const answer = await permit(who, way, await proofOf(who, await openWay(who, way), by));
    expect(answer.status, JSON.stringify(answer.json)).toBe(200);
    return text(answer.json['permissionId']);
  }

  /** A wait that runs, started by this proof, or the test fails. */
  async function begun(who: Person, lost: readonly string[], by?: By): Promise<Json> {
    const check = await relay.api(who, 'POST', 'messenger/reset-waits/check', { lost });
    const answer = await steps.startWait(who, lost, await proofOf(who, check, by));
    expect(answer.status, JSON.stringify(answer.json)).toBe(200);
    const wait = object(answer.json['wait']);
    expect(wait).toMatchObject({ state: 'waiting' });
    return wait;
  }

  /** With a new key and this permission: done, and this device is ready. Returns the key. */
  async function startsAgain(device: Device, permissionId: string): Promise<string> {
    const key = await newKey(device);
    expect(await lab(device).run('start_again', permissionId)).toMatchObject({
      ...{ kind: 'done', variant: 'start_again' },
    });
    expect(await lab(device).inspect()).toMatchObject({ kind: 'complete', thisDevice: 'ready' });
    return key;
  }

  return {
    ...steps,
    addPasskey,
    lostPasskey,
    addAuthenticator,
    proofOf,
    openWay,
    permit,
    permitted,
    begun,
    startsAgain,
  };
}
