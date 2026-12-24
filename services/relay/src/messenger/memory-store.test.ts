import { beforeEach, describe, expect, it } from 'vitest';
import {
  createMemoryRelayStore,
  createMemoryRepository,
  type MemoryRelayStore,
  type RelayRepository,
} from '../db/repository.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createMemoryMessengerStore } from './memory-store.js';
import type { MatrixDevice, MessengerStore, PendingRevocation } from './store.js';

const ACCOUNT = 'acct_1';
const DEVICE = 'dev_1';
const FAMILY = 'fam_1';
const DAY = 86_400_000;

const pair = ({ localpart, matrixDeviceId }: MatrixDevice): MatrixDevice => ({
  localpart,
  matrixDeviceId,
});

describe('memory messenger store', () => {
  let time: number;
  let store: MessengerStore;

  const open = async (device = DEVICE, account = ACCOUNT): Promise<MatrixDevice> => {
    const result = await store.openDevice(account, device, FAMILY, newMatrixIdentifiers(), null);
    if (result.kind !== 'opened') throw new Error(`expected a session, got ${result.kind}`);
    return result.device;
  };
  const claim = (limit = 100, leaseMs = 1000): Promise<readonly PendingRevocation[]> =>
    store.claimDue(limit, leaseMs);
  const queued = async (): Promise<readonly MatrixDevice[]> => (await claim()).map(pair);

  beforeEach(() => {
    time = Date.now();
    store = createMemoryMessengerStore({ now: () => time });
  });

  describe('openDevice', () => {
    it('stores the candidate', async () => {
      const candidate = newMatrixIdentifiers();
      expect(await store.openDevice(ACCOUNT, DEVICE, FAMILY, candidate, null)).toEqual({
        kind: 'opened',
        device: candidate,
      });
      expect(await store.isCurrent(ACCOUNT, DEVICE, candidate)).toBe(true);
      expect(await queued()).toEqual([]);
    });

    it('keeps the localpart on a second call and queues the old device', async () => {
      const first = await open();
      const candidate = newMatrixIdentifiers();
      const second = await store.openDevice(ACCOUNT, DEVICE, FAMILY, candidate, null);
      expect(second).toEqual({
        kind: 'opened',
        device: { localpart: first.localpart, matrixDeviceId: candidate.matrixDeviceId },
      });
      expect(await store.isCurrent(ACCOUNT, DEVICE, first)).toBe(false);
      expect(await queued()).toEqual([first]);
    });

    it('gives devices of one account the same localpart, and other accounts another', async () => {
      const [a, b, other] = [await open(), await open('dev_2'), await open('dev_3', 'acct_2')];
      expect(b.localpart).toBe(a.localpart);
      expect(b.matrixDeviceId).not.toBe(a.matrixDeviceId);
      expect(other.localpart).not.toBe(a.localpart);
      expect(await queued()).toEqual([]);
    });

    it('resumes the current device and queues nothing', async () => {
      const device = await open();
      expect(
        await store.openDevice(
          ACCOUNT,
          DEVICE,
          FAMILY,
          newMatrixIdentifiers(),
          device.matrixDeviceId,
        ),
      ).toEqual({ kind: 'opened', device });
      expect(await queued()).toEqual([]);
    });

    it('refuses to resume another device, or none, and changes nothing', async () => {
      const wrong = newMatrixIdentifiers();
      const resume = (): Promise<unknown> =>
        store.openDevice(ACCOUNT, DEVICE, FAMILY, newMatrixIdentifiers(), wrong.matrixDeviceId);
      expect(await resume()).toEqual({ kind: 'resume_mismatch' });
      const device = await open();
      expect(await resume()).toEqual({ kind: 'resume_mismatch' });
      expect(await store.isCurrent(ACCOUNT, DEVICE, device)).toBe(true);
      expect(await queued()).toEqual([]);
    });
  });

  describe('endSessions', () => {
    it('queues one device once, however often it is called', async () => {
      const [first, second] = [await open(), await open('dev_2')];
      await store.endSessions(ACCOUNT, DEVICE);
      await store.endSessions(ACCOUNT, DEVICE);
      expect(await claim()).toEqual([
        { ...first, id: expect.any(String), version: '1', attempts: 1 },
      ]);
      expect(await store.isCurrent(ACCOUNT, DEVICE, first)).toBe(false);
      expect(await store.isCurrent(ACCOUNT, 'dev_2', second)).toBe(true);
    });

    it('queues every device of an account, and no other account', async () => {
      const mine = [await open(), await open('dev_2')];
      await open('dev_3', 'acct_2');
      await store.endSessions(ACCOUNT);
      await store.endSessions(ACCOUNT);
      expect(await queued()).toEqual(mine);
    });

    it('ignores a device that belongs to another account', async () => {
      const device = await open();
      await store.endSessions('acct_2', DEVICE);
      expect(await store.isCurrent(ACCOUNT, DEVICE, device)).toBe(true);
    });

    it('gives the next session a new device', async () => {
      const first = await open();
      await store.endSessions(ACCOUNT, DEVICE);
      const second = await open();
      expect(second.localpart).toBe(first.localpart);
      expect(second.matrixDeviceId).not.toBe(first.matrixDeviceId);
    });
  });

  describe('revocation queue', () => {
    it('returns due rows oldest first, up to the limit, and counts attempts', async () => {
      const devices = [newMatrixIdentifiers(), newMatrixIdentifiers(), newMatrixIdentifiers()];
      for (const device of devices) {
        await store.enqueueRevocation(device);
        time += 1;
      }
      const first = await claim(2);
      expect(first.map(pair)).toEqual(devices.slice(0, 2));
      expect(first.map((r) => r.attempts)).toEqual([1, 1]);
      expect((await claim()).map(pair)).toEqual(devices.slice(2));
    });

    it('hides claimed rows until the lease ends', async () => {
      await store.enqueueRevocation(newMatrixIdentifiers());
      expect(await claim(10, 1000)).toHaveLength(1);
      time += 999;
      expect(await claim()).toEqual([]);
      time += 1;
      expect((await claim()).map((r) => r.attempts)).toEqual([2]);
    });

    it('removes a completed row and delays a rescheduled one', async () => {
      await store.enqueueRevocation(newMatrixIdentifiers());
      const [row] = await claim();
      if (!row) throw new Error('nothing claimed');
      await store.reschedule(row.id, row.version, 5000);
      time += 4999;
      expect(await claim()).toEqual([]);
      time += 1;
      expect(await claim()).toHaveLength(1);
      await store.complete(row.id, row.version);
      time += DAY;
      expect(await claim()).toEqual([]);
    });

    it('version rule: finishing an older attempt keeps a newer request', async () => {
      const device = newMatrixIdentifiers();
      await store.enqueueRevocation(device);
      const [old] = await claim(1, DAY);
      if (!old) throw new Error('nothing claimed');
      await store.enqueueRevocation(device);

      await store.complete(old.id, old.version);
      await store.reschedule(old.id, old.version, DAY);
      // Still there, and due at once in spite of the lease.
      const [next] = await claim();
      expect(next).toEqual({ ...device, id: old.id, version: '2', attempts: 2 });
      await store.complete(old.id, '2');
      time += DAY;
      expect(await claim()).toEqual([]);
    });
  });

  describe('with the relay store', () => {
    let relay: MemoryRelayStore;
    let repo: RelayRepository;
    const attempt = async (resume: string | null = null, family = FAMILY): Promise<string> =>
      (await store.openDevice(ACCOUNT, DEVICE, family, newMatrixIdentifiers(), resume)).kind;
    const addSession = (id: string, familyId: string, expiresAt: number): Promise<void> =>
      repo.createRefreshSession(ACCOUNT, {
        id,
        familyId,
        deviceId: DEVICE,
        tokenHash: `hash_${id}`,
        expiresAt: new Date(expiresAt),
      });

    beforeEach(async () => {
      relay = createMemoryRelayStore();
      repo = createMemoryRepository(relay);
      store = createMemoryMessengerStore({ relay, now: () => time });
      await repo.createAccount({
        id: ACCOUNT,
        email: 'a@example.test',
        displayName: 'A',
        emailVerifiedAt: null,
        wrappedDek: Buffer.alloc(48),
      });
      await repo.createDevice(ACCOUNT, {
        id: DEVICE,
        label: 'Browser',
        platform: 'web',
        approvalStatus: 'approved',
        approvedAt: null,
      });
      await repo.createRefreshSession(ACCOUNT, {
        id: 'ses_1',
        familyId: FAMILY,
        deviceId: DEVICE,
        tokenHash: 'hash_1',
        expiresAt: new Date(time + DAY),
      });
    });

    it('opens for an approved, signed-in device', async () => {
      expect(await attempt()).toBe('opened');
    });

    it.each(['suspendedAt', 'deletionScheduledFor'] as const)(
      'refuses an account with %s set, also to resume',
      async (field) => {
        const device = await open();
        const account = await repo.getAccount(ACCOUNT);
        if (!account) throw new Error('no account');
        relay.accounts.set(ACCOUNT, { ...account, [field]: new Date(time).toISOString() });
        expect(await attempt()).toBe('ineligible');
        expect(await attempt(device.matrixDeviceId)).toBe('ineligible');
        expect(await store.isCurrent(ACCOUNT, DEVICE, device)).toBe(false);
      },
    );

    it('refuses a missing account, but still ends its sessions', async () => {
      const device = await open();
      relay.accounts.delete(ACCOUNT);
      relay.devices.clear();
      expect(await attempt()).toBe('ineligible');
      await store.endSessions(ACCOUNT);
      expect(await queued()).toEqual([device]);
    });

    it.each(['pending', 'revoked'] as const)('refuses a %s device', async (approvalStatus) => {
      const mapped = await open();
      const device = await repo.getDevice(ACCOUNT, DEVICE);
      if (!device) throw new Error('no device');
      relay.devices.set(DEVICE, { ...device, approvalStatus });
      expect(await attempt()).toBe('ineligible');
      expect(await store.isCurrent(ACCOUNT, DEVICE, mapped)).toBe(false);
    });

    it('refuses a missing device and one of another account', async () => {
      const mine = newMatrixIdentifiers();
      expect(await store.openDevice(ACCOUNT, 'dev_x', FAMILY, mine, null)).toEqual({
        kind: 'ineligible',
      });
      expect(await store.openDevice('acct_2', DEVICE, FAMILY, mine, null)).toEqual({
        kind: 'ineligible',
      });
    });

    it('refuses openDevice after sign-out, although the access token is still valid', async () => {
      await open();
      await repo.revokeRefreshFamily(ACCOUNT, FAMILY, false);
      expect(await attempt()).toBe('ineligible');
    });

    it('counts only the sign-in that asks, not another one on the same device', async () => {
      await addSession('ses_2', 'fam_2', time + 2 * DAY);
      const device = await open();
      await repo.revokeRefreshFamily(ACCOUNT, FAMILY, false);
      expect(await attempt()).toBe('ineligible');
      expect(await attempt(device.matrixDeviceId)).toBe('ineligible');
      expect(await attempt(null, 'fam_unknown')).toBe('ineligible');
      expect(await attempt(null, 'fam_2')).toBe('opened');
      time += 2 * DAY;
      expect(await attempt(null, 'fam_2')).toBe('ineligible');
    });

    it('ends a family with its sign-out, even if a refresh added a session meanwhile', async () => {
      await repo.revokeRefreshFamily(ACCOUNT, FAMILY, false);
      await addSession('ses_2', FAMILY, time + DAY);
      expect(await attempt()).toBe('ineligible');
      expect(await store.isSignedIn(ACCOUNT, DEVICE, FAMILY)).toBe(false);
    });

    it('reports whether a sign-in is live, on its own device only', async () => {
      expect(await store.isSignedIn(ACCOUNT, DEVICE, FAMILY)).toBe(true);
      expect(await store.isSignedIn(ACCOUNT, 'dev_2', FAMILY)).toBe(false);
      expect(await store.isSignedIn('acct_2', DEVICE, FAMILY)).toBe(false);
      time += DAY;
      expect(await store.isSignedIn(ACCOUNT, DEVICE, FAMILY)).toBe(false);
    });

    it('ends a session when the last sign-in of its device has expired, and not before', async () => {
      await addSession('ses_2', 'fam_2', time + 2 * DAY);
      const device = await open();
      time += DAY;
      expect(await store.endExpired(10)).toBe(0);
      expect(await store.isCurrent(ACCOUNT, DEVICE, device)).toBe(true);
      time += DAY;
      expect(await store.endExpired(10)).toBe(1);
      expect(await store.isCurrent(ACCOUNT, DEVICE, device)).toBe(false);
      expect(await store.endExpired(10)).toBe(0);
      expect(await queued()).toEqual([device]);
    });

    it('refuses a device whose refresh session has expired', async () => {
      time += DAY;
      expect(await attempt()).toBe('ineligible');
    });

    it('accepts a rotated session until its family is revoked', async () => {
      await repo.rotateRefreshSession(ACCOUNT, {
        oldSessionId: 'ses_1',
        newSessionId: 'ses_2',
        familyId: FAMILY,
        deviceId: DEVICE,
        newTokenHash: 'hash_2',
        newExpiresAt: new Date(time + DAY),
      });
      expect(await attempt()).toBe('opened');
      await repo.revokeRefreshFamily(ACCOUNT, FAMILY, true);
      expect(await attempt()).toBe('ineligible');
    });
  });
});
