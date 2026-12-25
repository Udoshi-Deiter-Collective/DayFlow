/** What every reset store must do about the wait. Run against Postgres and against memory. */

import { randomBytes } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { newUlid } from '../crypto/ulid.js';
import type { LostFactor, NewWait, PermissionWay, ResetStore, WaitView } from './reset-store.js';
import {
  createResetActors,
  HOUR,
  MINUTE,
  newMasterKey,
  type Person,
  type ResetDriver,
  type Tied,
} from './reset-store-cases.js';
import { startsOf, USABLE_MS, WAIT_MS } from './reset-wait.js';

const DAY = 24 * HOUR;

export interface StoredWaitRow {
  readonly id: string;
  readonly state: string;
  readonly reason: string | null;
  readonly weight: number;
  readonly step: number;
}

/** People who start, stop and look at waits, on either store. Also used by the race tests. */
export function createWaitActors(driver: ResetDriver) {
  const { store } = driver;
  const actors = createResetActors(driver);
  const newToken = (): string => randomBytes(32).toString('hex');

  const create = (who: Person, changes: Partial<Omit<NewWait, 'deviceId'>> = {}): Promise<string> =>
    store.createWait(who.accountId, {
      id: newUlid(),
      deviceId: who.deviceId,
      method: 'email',
      lost: [],
      steps: 1,
      previousId: null,
      tokenHash: newToken(),
      ...changes,
    });
  /** Both halves of a start, as the route does them when the mail server takes the email. */
  const start = async (
    who: Person,
    changes: Partial<Omit<NewWait, 'deviceId'>> = {},
  ): Promise<{ readonly id: string; readonly tokenHash: string; readonly result: string }> => {
    const [id, tokenHash] = [newUlid(), newToken()];
    const created = await create(who, { id, tokenHash, ...changes });
    if (created !== 'created') return { id, tokenHash, result: created };
    return { id, tokenHash, result: await store.beginWait(who.accountId, id) };
  };
  const read = (who: Person) => store.readWaits(who.accountId, who.deviceId);
  const waitOf = async (who: Person): Promise<WaitView> => {
    const { wait } = await read(who);
    if (wait === null || wait.state === 'starting') throw new Error(`no wait: ${wait?.state}`);
    return wait;
  };
  const stop = (who: Person, waitId: string) =>
    store.stopWait({ accountId: who.accountId, deviceId: who.deviceId, waitId });
  const waitEvents = async (accountId: string) =>
    (await driver.repo.listAuditEvents(accountId, 200))
      .filter((event) => event.eventType.startsWith('messenger.wait'))
      .map(({ eventType, deviceId, metadata }) => ({ eventType, deviceId, metadata }))
      .reverse();

  /** A permission on a way of its own, tied to a new key; null if the store gives none. */
  const permit = async (
    who: Person,
    way: PermissionWay,
    method: 'passkey' | 'totp' | 'email',
  ): Promise<Tied | null> => {
    const given = await store.grantPermission(who.accountId, {
      id: newUlid(),
      deviceId: who.deviceId,
      method,
      way,
    });
    if (!given) return null;
    const masterKey = newMasterKey();
    if (!(await actors.tie(who, given.permissionId, masterKey))) throw new Error('not tied');
    return { id: given.permissionId, masterKey, localpart: await driver.nameOf(who.accountId) };
  };

  return { ...actors, create, start, read, waitOf, stop, waitEvents, newToken, permit };
}

export function describeResetWaits(name: string, createDriver: () => Promise<ResetDriver>): void {
  describe(`${name}: the wait`, () => {
    let driver: ResetDriver;
    let store: ResetStore;
    let actors: ReturnType<typeof createWaitActors>;
    let ann: Person;
    beforeEach(async () => {
      driver = await createDriver();
      store = driver.store;
      actors = createWaitActors(driver);
      ann = await actors.person();
      // The account and its address are older than anything that follows.
      await driver.advance(DAY);
    });
    const rows = () => driver.waits(ann.accountId);
    const begun = async (who: Person, changes: Partial<Omit<NewWait, 'deviceId'>> = {}) => {
      const started = await actors.start(who, changes);
      expect(started.result).toBe('begun');
      return started;
    };

    describe('its start', () => {
      it('is no wait until the email was taken, and then runs for 24 hours by the store clock', async () => {
        expect(await actors.read(ann)).toEqual({
          now: expect.any(Number),
          starts: [],
          wait: null,
          firstSetupRefused: false,
        });
        const id = newUlid();
        expect(await actors.create(ann, { id })).toBe('created');
        const between = await actors.read(ann);
        expect(between.wait).toEqual({ state: 'starting' });
        expect(between.starts).toEqual([]);
        expect(await actors.waitEvents(ann.accountId)).toEqual([]);

        expect(await store.beginWait(ann.accountId, id)).toBe('begun');
        const { now, starts, wait } = await actors.read(ann);
        expect(wait).toEqual({
          id,
          state: 'waiting',
          method: 'email',
          lost: [],
          step: { at: 1, of: 1 },
          startedAt: expect.any(Number),
          endsAt: expect.any(Number),
          usableUntil: expect.any(Number),
          earliestAt: expect.any(Number),
          startedHere: true,
          used: false,
          reason: null,
        });
        const view = await actors.waitOf(ann);
        expect(Math.abs(view.startedAt - now)).toBeLessThan(MINUTE);
        expect(view.endsAt - view.startedAt).toBe(WAIT_MS);
        expect(view.usableUntil - view.endsAt).toBe(USABLE_MS);
        expect(view.earliestAt).toBe(view.endsAt);
        expect(starts).toEqual([{ at: view.startedAt, weight: 1 }]);
        expect(await actors.waitEvents(ann.accountId)).toEqual([
          {
            eventType: 'messenger.wait_started',
            deviceId: ann.deviceId,
            metadata: { method: 'email', step: 1, of: 1 },
          },
        ]);
      });

      it('is told to every approved device of the account, and to nobody else', async () => {
        const { id } = await begun(ann);
        const tablet = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        const pending = { ...ann, deviceId: await actors.addDevice(ann.accountId, 'pending') };
        const ben = await actors.person();
        expect(await actors.waitOf(tablet)).toMatchObject({ id, startedHere: false });
        expect((await actors.read(pending)).wait).toBeNull();
        expect((await actors.read(ben)).wait).toBeNull();
        expect((await store.readWaits(ben.accountId, ann.deviceId)).wait).toBeNull();
        expect((await store.readWaits(ann.accountId, ben.deviceId)).wait).toBeNull();
      });

      it('changes nothing when one is started again while it is starting, waiting or ready', async () => {
        const id = newUlid();
        expect(await actors.create(ann, { id })).toBe('created');
        expect(await actors.create(ann, { method: 'totp' })).toBe('exists');
        expect(await store.beginWait(ann.accountId, id)).toBe('begun');
        const tablet = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        /** How far the end is away. On Postgres time passes by moving what is stored. */
        const left = async (): Promise<number> => {
          const { now, wait } = await actors.read(ann);
          return wait !== null && wait.state !== 'starting' ? wait.endsAt - now : Number.NaN;
        };
        let passed = 0;
        for (const pass of [HOUR, WAIT_MS]) {
          await driver.advance(pass);
          passed += pass;
          expect(await actors.create(tablet, { method: 'totp' })).toBe('exists');
          expect((await actors.start(tablet)).result).toBe('exists');
          expect(Math.abs((await left()) - (WAIT_MS - passed))).toBeLessThan(MINUTE);
        }
        const after = await actors.waitOf(ann);
        expect(after).toMatchObject({ id, state: 'ready', method: 'email', startedHere: true });
        expect(after.endsAt - after.startedAt).toBe(WAIT_MS);
        expect(await rows()).toHaveLength(1);
      });

      it('is dropped without a trace when the email was not taken, and never begins after 30 seconds', async () => {
        const id = newUlid();
        expect(await actors.create(ann, { id })).toBe('created');
        expect(await store.dropWait(ann.accountId, id)).toBe(true);
        expect(await store.dropWait(ann.accountId, id)).toBe(false);
        expect(await store.beginWait(ann.accountId, id)).toBe('gone');
        expect(await actors.read(ann)).toMatchObject({ wait: null, starts: [] });

        const late = newUlid();
        expect(await actors.create(ann, { id: late })).toBe('created');
        await driver.advance(29_000);
        expect((await actors.read(ann)).wait).toEqual({ state: 'starting' });
        await driver.advance(2_000);
        expect((await actors.read(ann)).wait).toBeNull();
        expect(await store.beginWait(ann.accountId, late)).toBe('gone');
        expect(await actors.read(ann)).toMatchObject({ wait: null, starts: [] });
        expect(await rows()).toEqual([]);
      });

      it('is refused for a device that is pending or of another account, and for an account that may not act', async () => {
        const pending = { ...ann, deviceId: await actors.addDevice(ann.accountId, 'pending') };
        const ben = await actors.person();
        expect(await actors.create(pending)).toBe('refused');
        expect(await actors.create({ ...ann, deviceId: ben.deviceId })).toBe('refused');
        await driver.repo.requestAccountDeletion(ann.accountId, new Date(Date.now() + 7 * DAY));
        expect(await actors.create(ann)).toBe('refused');
        expect(await rows()).toEqual([]);
      });

      it('cannot begin for another account', async () => {
        const ben = await actors.person();
        const id = newUlid();
        expect(await actors.create(ann, { id })).toBe('created');
        expect(await store.beginWait(ben.accountId, id)).toBe('gone');
        expect(await store.dropWait(ben.accountId, id)).toBe(false);
        expect((await actors.read(ann)).wait).toEqual({ state: 'starting' });
      });
    });

    describe('the limit of three starts in 30 days', () => {
      it('counts a start that was stopped, refuses the fourth, and frees one after 30 days', async () => {
        for (let round = 0; round < 3; round += 1) {
          const { id } = await begun(ann);
          expect(await actors.stop(ann, id)).toEqual({ stopped: true, used: false });
          await driver.advance(DAY);
        }
        const { now, starts } = await actors.read(ann);
        expect(starts.map((start) => start.weight)).toEqual([1, 1, 1]);
        const { left, oneFrom } = startsOf(now, starts);
        expect(left).toBe(0);
        expect(await actors.create(ann)).toBe('limit');
        expect(await rows()).toHaveLength(3);

        await driver.advance((oneFrom ?? 0) - now - MINUTE);
        expect(await actors.create(ann)).toBe('limit');
        await driver.advance(2 * MINUTE);
        expect((await actors.start(ann)).result).toBe('begun');
      });

      it('wants two free starts for two lost factors, so the second step is never refused for it', async () => {
        const both: LostFactor[] = ['passkey', 'totp'];
        const { id } = await begun(ann);
        await actors.stop(ann, id);
        // One used: two are free, and the start takes both.
        const first = await begun(ann, { method: 'totp', lost: both, steps: 2 });
        const view = await actors.waitOf(ann);
        expect(view.step).toEqual({ at: 1, of: 2 });
        expect(view.earliestAt).toBe(view.endsAt + WAIT_MS);
        expect(startsOf((await actors.read(ann)).now, (await actors.read(ann)).starts).left).toBe(
          0,
        );

        // Not before the first one is ready.
        const second = {
          method: 'email' as const,
          lost: both,
          steps: 2 as const,
          previousId: first.id,
        };
        expect(await actors.create(ann, second)).toBe('exists');
        // Also after it ran for nearly its whole 7 days.
        await driver.advance(WAIT_MS + USABLE_MS - HOUR);
        const next = await begun(ann, second);
        expect(await actors.waitOf(ann)).toMatchObject({
          id: next.id,
          state: 'waiting',
          method: 'email',
          step: { at: 2, of: 2 },
        });
        const after = await actors.waitOf(ann);
        expect(after.earliestAt).toBe(after.endsAt);
        expect(await rows()).toMatchObject([
          { reason: 'stopped', weight: 1 },
          { id: first.id, state: 'over', reason: 'continued', weight: 2, step: 1 },
          { id: next.id, state: 'waiting', weight: 0, step: 2 },
        ]);
      });

      it('refuses two lost factors at once when fewer than two starts are free', async () => {
        const both: LostFactor[] = ['passkey', 'totp'];
        for (let used = 0; used < 2; used += 1) {
          const { id } = await begun(ann);
          await actors.stop(ann, id);
        }
        expect(await actors.create(ann, { method: 'totp', lost: both, steps: 2 })).toBe('limit');
        expect((await actors.start(ann)).result).toBe('begun');
      });

      it('lets a second step follow a wait of one step, which then takes a start of its own', async () => {
        const first = await begun(ann, { method: 'totp', lost: ['passkey'] });
        await driver.advance(WAIT_MS);
        const second = { method: 'email' as const, lost: ['passkey', 'totp'] as LostFactor[] };
        expect(await actors.create(ann, { ...second, steps: 1, previousId: first.id })).toBe(
          'exists',
        );
        expect(await actors.create(ann, { ...second, steps: 2, previousId: newUlid() })).toBe(
          'exists',
        );
        const next = await begun(ann, { ...second, steps: 2, previousId: first.id });
        expect(await rows()).toMatchObject([
          { id: first.id, reason: 'continued', weight: 1 },
          { id: next.id, state: 'waiting', weight: 1, step: 2 },
        ]);
        // A third step does not exist.
        await driver.advance(WAIT_MS);
        expect(await actors.create(ann, { ...second, steps: 2, previousId: next.id })).toBe(
          'exists',
        );
      });

      it('refuses a second step without a wait to continue', async () => {
        const gone = { method: 'email' as const, steps: 2 as const, previousId: newUlid() };
        expect(await actors.create(ann, gone)).toBe('refused');
      });
    });

    describe('its early end', () => {
      const changes: readonly (readonly [string, (who: Person) => Promise<unknown>])[] = [
        ['a passkey is added', (who) => actors.addPasskey(who.accountId)],
        ['an authenticator is added', (who) => actors.addAuthenticator(who.accountId)],
        [
          'an administrator verifies the address',
          (who) => actors.adminDid('user.force_verified', who.accountId, {}),
        ],
        [
          'a passkey is added and removed again',
          async (who) => {
            const { id } = await actors.addPasskey(who.accountId);
            await actors.removePasskey(who.accountId, id);
          },
        ],
        [
          'an administrator resets the authenticator',
          (who) => actors.adminDid('user.totp_reset', who.accountId, {}),
        ],
      ];
      for (const [what, change] of changes) {
        it(`begins no wait when ${what} while the email is on its way`, async () => {
          const id = newUlid();
          expect(await actors.create(ann, { id })).toBe('created');
          await change(ann);
          expect(await store.beginWait(ann.accountId, id)).toBe('refused');
          const { wait, starts } = await actors.read(ann);
          expect(wait).toBeNull();
          // The email is out, so the start counts.
          expect(starts).toHaveLength(1);
          expect(await rows()).toMatchObject([{ id, state: 'failed' }]);
          expect(await actors.waitEvents(ann.accountId)).toEqual([]);
        });

        it(`is over when ${what} after it began, also if nobody looked in between`, async () => {
          const { id } = await begun(ann);
          await driver.advance(HOUR);
          await change(ann);
          await driver.advance(WAIT_MS);
          expect(await actors.waitOf(ann)).toMatchObject({
            id,
            state: 'over',
            reason: 'factor_changed',
          });
          expect(await actors.waitEvents(ann.accountId)).toMatchObject([
            { eventType: 'messenger.wait_started' },
            {
              eventType: 'messenger.wait_ended',
              deviceId: null,
              metadata: { reason: 'factor_changed' },
            },
          ]);
        });
      }

      it('is not ended by a passkey that is older than the wait', async () => {
        await actors.addPasskey(ann.accountId);
        await driver.advance(MINUTE);
        await begun(ann);
        await driver.advance(WAIT_MS);
        expect(await actors.waitOf(ann)).toMatchObject({ state: 'ready', reason: null });
      });

      it('is over for an account that is due for deletion, and stays over when that is cancelled', async () => {
        const { id } = await begun(ann);
        await driver.repo.requestAccountDeletion(ann.accountId, new Date(Date.now() + 7 * DAY));
        await actors.note(ann.accountId, 'account.deletion_requested');
        await driver.repo.cancelAccountDeletion(ann.accountId);
        await driver.advance(WAIT_MS);
        expect(await actors.waitOf(ann)).toMatchObject({ id, state: 'over', reason: 'account' });
        expect((await actors.start(ann)).result).toBe('begun');
      });

      it('is over after its 7 days', async () => {
        const { id } = await begun(ann);
        await driver.advance(WAIT_MS + USABLE_MS - MINUTE);
        expect(await actors.waitOf(ann)).toMatchObject({ state: 'ready' });
        await driver.advance(2 * MINUTE);
        expect(await actors.waitOf(ann)).toMatchObject({ id, state: 'over', reason: 'expired' });
      });
    });

    describe('stopping it', () => {
      it('is open to every approved device of the account, and leaves its entry', async () => {
        const { id } = await begun(ann);
        const tablet = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        const pending = { ...ann, deviceId: await actors.addDevice(ann.accountId, 'pending') };
        const ben = await actors.person();
        const nothing = { stopped: false, used: false };
        expect(await actors.stop(ben, id)).toEqual(nothing);
        expect(await actors.stop(pending, id)).toEqual(nothing);
        expect(await actors.stop({ ...ann, deviceId: ben.deviceId }, id)).toEqual(nothing);
        expect(await actors.stop(tablet, newUlid())).toEqual(nothing);
        expect(await actors.waitOf(ann)).toMatchObject({ state: 'waiting' });

        expect(await actors.stop(tablet, id)).toEqual({ stopped: true, used: false });
        expect(await actors.stop(tablet, id)).toEqual(nothing);
        expect(await actors.waitOf(ann)).toMatchObject({ id, state: 'over', reason: 'stopped' });
        expect((await actors.waitEvents(ann.accountId)).at(-1)).toEqual({
          eventType: 'messenger.wait_stopped',
          deviceId: tablet.deviceId,
          metadata: { by: 'device' },
        });
      });

      it('works with the token of the email, once, also when it is ready, and with no other', async () => {
        const nothing = { stopped: false, used: false };
        const { id, tokenHash } = await begun(ann);
        expect(await store.stopWait({ tokenHash: actors.newToken() })).toEqual(nothing);
        expect(await store.stopWait({ tokenHash: id })).toEqual(nothing);
        await driver.advance(WAIT_MS + HOUR);
        expect(await store.stopWait({ tokenHash })).toEqual({ stopped: true, used: false });
        expect(await store.stopWait({ tokenHash })).toEqual(nothing);
        expect((await actors.waitEvents(ann.accountId)).at(-1)).toEqual({
          eventType: 'messenger.wait_stopped',
          deviceId: null,
          metadata: { by: 'link' },
        });
        // A start that never began cannot be stopped, and is not turned into anything.
        const token = actors.newToken();
        expect(await actors.create(ann, { tokenHash: token })).toBe('created');
        expect(await store.stopWait({ tokenHash: token })).toEqual(nothing);
        expect((await actors.read(ann)).wait).toEqual({ state: 'starting' });
      });
    });

    describe('a permission after the wait', () => {
      const afterWait = (waitId: string): PermissionWay => ({ way: 'after_wait', waitId });
      /** A permission of the wait that must exist, or the test fails. */
      const permitted = async (who: Person, waitId: string) => {
        const permission = await actors.permit(who, afterWait(waitId), 'email');
        if (!permission) throw new Error('no permission');
        return permission;
      };

      it('needs the wait to be over, the factor it was for, and its own account', async () => {
        const { id } = await begun(ann);
        const ben = await actors.person();
        await driver.advance(WAIT_MS - MINUTE);
        expect(await actors.permit(ann, afterWait(id), 'email')).toBeNull();
        await driver.advance(2 * MINUTE);
        expect(await actors.permit(ann, afterWait(id), 'totp')).toBeNull();
        expect(await actors.permit(ann, afterWait(id), 'passkey')).toBeNull();
        expect(await actors.permit(ben, afterWait(id), 'email')).toBeNull();
        expect(await actors.permit(ann, afterWait(newUlid()), 'email')).toBeNull();
        // Email never counts at once, with or without a wait beside it.
        expect(await actors.permit(ann, { way: 'now' }, 'email')).toBeNull();
        const permission = await permitted(ann, id);
        expect(await actors.use(permission)).toBe(true);
        expect(await actors.waitOf(ann)).toMatchObject({ id, state: 'ready', used: true });
      });

      it('is refused at the upload when the wait has ended since, however it ended', async () => {
        const ends: readonly (readonly [string, (id: string) => Promise<unknown>])[] = [
          ['stopped', (id) => actors.stop(ann, id)],
          ['factor_changed', () => actors.addPasskey(ann.accountId)],
          ['expired', () => driver.advance(USABLE_MS)],
        ];
        for (const [reason, end] of ends) {
          const { id } = await begun(ann);
          await driver.advance(WAIT_MS);
          const permission = await permitted(ann, id);
          await end(id);
          expect(await actors.use(permission), reason).toBe(false);
          expect(await actors.waitOf(ann), reason).toMatchObject({ id, reason, used: false });
          expect(await driver.marks(ann.accountId)).toEqual([]);
          // A day later the factors have settled again, and the next round can begin.
          await driver.advance(2 * WAIT_MS);
        }
      });

      it('stays ready after a certain refusal, and is usable for 24 hours after any other use', async () => {
        const { id } = await begun(ann);
        await driver.advance(WAIT_MS + HOUR);
        const before = await actors.waitOf(ann);

        const refused = await permitted(ann, id);
        expect(await actors.use(refused)).toBe(true);
        expect(await actors.waitOf(ann)).toMatchObject({ state: 'ready', used: true });
        expect(await actors.report(refused, 'refused')).toBe(true);
        // A certain refusal that arrives late makes it false again, and gives the time back.
        expect(await actors.waitOf(ann)).toEqual(before);

        await driver.advance(HOUR);
        const used = await permitted(ann, id);
        expect(await actors.use(used)).toBe(true);
        const after = await actors.waitOf(ann);
        expect(after).toMatchObject({ id, state: 'ready', used: true });
        const { now } = await actors.read(ann);
        expect(Math.abs(after.usableUntil - (now + WAIT_MS))).toBeLessThan(MINUTE);
        // A second use within these 24 hours needs a permission of its own, and does not add time.
        await driver.advance(HOUR);
        const again = await permitted(ann, id);
        expect(await actors.use(again)).toBe(true);
        expect(await actors.report(again, 'replaced')).toBe(true);
        const later = await actors.read(ann);
        const left = (await actors.waitOf(ann)).usableUntil - later.now;
        expect(Math.abs(left - (WAIT_MS - HOUR))).toBeLessThan(MINUTE);

        await driver.advance(WAIT_MS);
        expect(await actors.permit(ann, afterWait(id), 'email')).toBeNull();
        expect(await rows()).toMatchObject([{ id, state: 'over', reason: 'expired' }]);
        // Messages were started again since, so the old wait is no longer told to anyone.
        expect((await actors.read(ann)).wait).toBeNull();
      });

      it('is never usable beyond its 7 days, also after a late use', async () => {
        const { id } = await begun(ann);
        await driver.advance(WAIT_MS + USABLE_MS - HOUR);
        const permission = await permitted(ann, id);
        expect(await actors.use(permission)).toBe(true);
        const { usableUntil } = await actors.waitOf(ann);
        const { now } = await actors.read(ann);
        expect(Math.abs(usableUntil - (now + HOUR))).toBeLessThan(MINUTE);
        await driver.advance(HOUR + MINUTE);
        expect(await actors.waitOf(ann)).toMatchObject({ state: 'over', reason: 'expired' });
      });

      it('tells whoever stops it that it was used already, by device and by link', async () => {
        for (const by of ['device', 'link'] as const) {
          const { id, tokenHash } = await begun(ann);
          await driver.advance(WAIT_MS);
          expect(await actors.use(await permitted(ann, id))).toBe(true);
          const stopped = by === 'device' ? actors.stop(ann, id) : store.stopWait({ tokenHash });
          expect(await stopped, by).toEqual({ stopped: true, used: true });
          expect(await actors.waitOf(ann)).toMatchObject({ id, reason: 'stopped', used: true });
          await store.markWaitShown(ann.accountId, { waitId: id, deviceId: ann.deviceId });
        }
      });

      it('gives way to a stronger factor, which ends the wait', async () => {
        const { id } = await begun(ann);
        await driver.advance(WAIT_MS);
        const weaker = await permitted(ann, id);
        const stronger = await actors.permit(ann, { way: 'now' }, 'passkey');
        expect(stronger).not.toBeNull();
        expect(await actors.waitOf(ann)).toMatchObject({
          id,
          state: 'over',
          reason: 'stronger_used',
        });
        expect(await actors.use(weaker)).toBe(false);
        expect(await actors.permit(ann, afterWait(id), 'email')).toBeNull();
      });

      it('leaves one permission open when two are asked for one wait', async () => {
        const { id } = await begun(ann);
        await driver.advance(WAIT_MS);
        const first = await permitted(ann, id);
        const second = await permitted(ann, id);
        expect(await actors.stateOf(ann.accountId, first.id)).toBe('voided');
        expect(await actors.use(first)).toBe(false);
        expect(await actors.use(second)).toBe(true);
      });
    });

    describe('a permission for an interrupted first setup', () => {
      const FIRST: PermissionWay = { way: 'first_setup' };
      const useWith = (
        { localpart, masterKey }: Tied,
        recoverySetup?: 'never' | 'exists' | 'unknown',
      ) =>
        store.usePermission({ localpart, masterKey, ...(recoverySetup ? { recoverySetup } : {}) });
      const permitted = async (who: Person, method: 'passkey' | 'totp' | 'email' = 'email') => {
        const permission = await actors.permit(who, FIRST, method);
        if (!permission) throw new Error('no permission');
        return permission;
      };

      it('counts only where Synapse never had a recovery setup', async () => {
        const permission = await permitted(ann);
        expect(await useWith(permission, 'never')).toBe(true);
        expect(await actors.traces(ann.accountId, permission.id)).toMatchObject({
          state: 'used',
          events: ['messenger.restarted'],
          marks: [permission.id],
        });
        expect((await actors.read(ann)).firstSetupRefused).toBe(false);
      });

      it.each(['exists', 'unknown', undefined] as const)(
        'is refused and void for %s, and tells that device alone',
        async (recoverySetup) => {
          const tablet = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
          const permission = await permitted(ann, 'passkey');
          expect(await useWith(permission, recoverySetup)).toBe(false);
          expect(await actors.traces(ann.accountId, permission.id)).toEqual({
            state: 'voided',
            events: ['messenger.restart_refused'],
            marks: [],
            notices: [{ outcome: 'refused', sentAs: null }],
          });
          expect((await actors.read(ann)).firstSetupRefused).toBe(true);
          expect((await actors.read(tablet)).firstSetupRefused).toBe(false);
          // Void for good, also if Synapse says something else the next time.
          expect(await useWith(permission, 'never')).toBe(false);
          // Until that device starts a wait.
          await begun(ann);
          expect((await actors.read(ann)).firstSetupRefused).toBe(false);
        },
      );

      it('is forgotten as refused once messages were started again', async () => {
        expect(await useWith(await permitted(ann), 'exists')).toBe(false);
        expect((await actors.read(ann)).firstSetupRefused).toBe(true);
        const normal = await actors.tied(ann);
        expect(await actors.use(normal)).toBe(true);
        expect((await actors.read(ann)).firstSetupRefused).toBe(true);
        expect(await actors.report(normal, 'replaced')).toBe(true);
        expect((await actors.read(ann)).firstSetupRefused).toBe(false);
      });

      it('leaves every other permission alone, whatever Synapse says about a setup', async () => {
        for (const recoverySetup of ['never', 'exists', 'unknown'] as const) {
          expect(await useWith(await actors.tied(ann), recoverySetup), recoverySetup).toBe(true);
        }
        const { id } = await begun(ann);
        await driver.advance(WAIT_MS);
        const waited = await actors.permit(ann, { way: 'after_wait', waitId: id }, 'email');
        if (!waited) throw new Error('no permission');
        expect(await useWith(waited, 'exists')).toBe(true);
        expect((await actors.read(ann)).firstSetupRefused).toBe(false);
      });
    });

    describe('after its end', () => {
      it('stays for the device that started it until that has seen it, and for no other', async () => {
        const tablet = { ...ann, deviceId: await actors.addDevice(ann.accountId) };
        const { id } = await begun(ann);
        const shown = (who: Person, waitId = id) =>
          store.markWaitShown(who.accountId, { waitId, deviceId: who.deviceId });
        expect(await shown(ann)).toBe(false); // it still runs
        await actors.stop(tablet, id);
        expect((await actors.read(tablet)).wait).toBeNull();
        expect(await actors.waitOf(ann)).toMatchObject({ id, state: 'over', startedHere: true });
        expect(await shown(tablet)).toBe(false);
        expect(await shown(await actors.person())).toBe(false);
        expect(await shown(ann)).toBe(true);
        expect(await shown(ann)).toBe(false);
        expect((await actors.read(ann)).wait).toBeNull();
      });

      it('gives way to another wait', async () => {
        const first = await begun(ann);
        await actors.stop(ann, first.id);
        const second = await begun(ann);
        expect(await actors.waitOf(ann)).toMatchObject({ id: second.id, state: 'waiting' });
      });
    });

    it('goes with its account', async () => {
      await begun(ann);
      await driver.repo.requestAccountDeletion(ann.accountId, new Date(Date.now() - DAY));
      await driver.deleteAccount(ann.accountId);
      expect(await rows()).toEqual([]);
    });
  });
}
