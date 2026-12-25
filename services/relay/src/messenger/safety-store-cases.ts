import { beforeEach, describe, expect, it } from 'vitest';
import { newMatrixIdentifiers } from './identifiers.js';
import { AGE_BANDS, type AgeBand, type ContactMethod, ruleTable } from './pair-rules.js';
import type { Contact, RoomJob, SafetyStore } from './safety-store.js';
import {
  type Actors,
  createActors,
  DAY,
  HOUR,
  newToken,
  type SafetyDriver,
  uid,
} from './safety-store-actors.js';

/** Test support, not part of the relay: the cases that both safety stores must pass. */

export function describeSafetyStore(name: string, createDriver: () => Promise<SafetyDriver>): void {
  describe(name, () => {
    let driver: SafetyDriver;
    let actors: Actors;
    let store: SafetyStore;

    beforeEach(async () => {
      driver = await createDriver();
      actors = createActors(driver);
      store = actors.store;
    });

    const lists = async (account: string) => ({
      contacts: await store.listContacts(account),
      blocks: await store.listBlocks(account),
      invites: await store.listInvites(account),
    });
    const onlyContact = async (account: string): Promise<Contact> => {
      const [contact, ...rest] = await store.listContacts(account);
      if (!contact || rest.length > 0) throw new Error('expected one contact');
      return contact;
    };
    /** Nobody redeemed it: another person still can. */
    const isStillUsable = async (token: string): Promise<boolean> =>
      (await store.redeemInvite(await actors.person(), token)) !== null;

    describe('from invite to contact', () => {
      it.each<ContactMethod>(['link', 'code'])('works by %s', async (kind) => {
        const [ann, ben] = [await actors.person('18+', 'Ann'), await actors.person('18+', 'Ben')];
        const token = newToken();
        const created = await store.createInvite(ann, kind, token);
        const [listed] = await store.listInvites(ann);
        expect(listed).toEqual({ ...created, kind, createdAt: expect.any(String) });
        const lifetime = Date.parse(listed?.expiresAt ?? '') - Date.parse(listed?.createdAt ?? '');
        expect(lifetime).toBe(kind === 'link' ? 72 * HOUR : 5 * 60_000);

        const id = await store.redeemInvite(ben, token);
        expect(await store.listInvites(ann)).toEqual([]);
        const pending = { id, status: 'requested', localpart: null, updatedAt: expect.any(String) };
        expect(await store.listContacts(ann)).toEqual([
          { ...pending, displayName: 'Ben', isMineToAnswer: true },
        ]);
        expect(await store.listContacts(ben)).toEqual([
          { ...pending, displayName: 'Ann', isMineToAnswer: false },
        ]);
        expect(await actors.mayWrite(ben, ann)).toBe(false);

        const contact = id ?? '';
        const stranger = await actors.person();
        expect(await store.answerRequest(ben, contact, true)).toBe(false);
        expect(await store.answerRequest(stranger, contact, true)).toBe(false);
        expect(await store.answerRequest(ann, uid('contact'), true)).toBe(false);
        expect(await actors.mayWrite(ben, ann)).toBe(false);
        expect(await store.answerRequest(ann, contact, true)).toBe(true);
        expect(await store.answerRequest(ann, contact, true)).toBe(false);

        const accepted = { ...pending, status: 'accepted', isMineToAnswer: false };
        expect(await store.listContacts(ann)).toEqual([
          { ...accepted, displayName: 'Ben', localpart: await actors.nameOf(ben) },
        ]);
        expect(await store.listContacts(ben)).toEqual([
          { ...accepted, displayName: 'Ann', localpart: await actors.nameOf(ann) },
        ]);
        expect(await actors.mayWrite(ben, ann)).toBe(true);
        expect(await actors.mayWrite(ann, ben)).toBe(true);
      });

      it('lets the inviter decline, and either side ask again later', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        const first = await actors.request(ann, ben);
        expect(await store.answerRequest(ann, first, false)).toBe(true);
        expect([await store.listContacts(ann), await store.listContacts(ben)]).toEqual([[], []]);
        expect(await store.answerRequest(ann, first, true)).toBe(false);
        const second = await actors.connect(ben, ann);
        expect(second).not.toBe(first);
        expect(await actors.mayWrite(ann, ben)).toBe(true);
      });

      it('lets only the inviter see and revoke an invite', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        const token = newToken();
        const id = (await store.createInvite(ann, 'link', token))?.id ?? '';
        expect(await store.listInvites(ben)).toEqual([]);
        expect(await store.revokeInvite(ben, id)).toBe(false);
        expect(await store.revokeInvite(ann, uid('invite'))).toBe(false);
        expect(await store.revokeInvite(ann, id)).toBe(true);
        expect(await store.revokeInvite(ann, id)).toBe(false);
        expect(await store.listInvites(ann)).toEqual([]);
      });
    });

    describe('a refused redemption gives null and leaves the invite unused', () => {
      it('for an unknown token, and for the own one', async () => {
        const ann = await actors.person();
        const token = await actors.invite(ann);
        expect(await store.redeemInvite(ann, newToken())).toBeNull();
        expect(await store.redeemInvite(ann, token)).toBeNull();
        expect(await isStillUsable(token)).toBe(true);
      });

      it.each<readonly [ContactMethod, number]>([
        ['link', 72 * HOUR],
        ['code', 5 * 60_000],
      ])('for an expired %s', async (kind, lifetime) => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        const [early, late] = [await actors.invite(ann, kind), await actors.invite(ann, kind)];
        await driver.advance(lifetime - 10_000);
        expect(await store.redeemInvite(ben, early)).not.toBeNull();
        await driver.advance(11_000);
        expect(await store.redeemInvite(await actors.person(), late)).toBeNull();
        expect(await store.listInvites(ann)).toEqual([]);
      });

      it('for a revoked and for a used one', async () => {
        const ann = await actors.person();
        const [revoked, used] = [newToken(), await actors.invite(ann)];
        const id = (await store.createInvite(ann, 'link', revoked))?.id ?? '';
        await store.revokeInvite(ann, id);
        expect(await isStillUsable(revoked)).toBe(false);
        expect(await isStillUsable(used)).toBe(true);
        expect(await isStillUsable(used)).toBe(false);
      });

      it.each<readonly [AgeBand, AgeBand]>([
        ['18+', '16-17'],
        ['16-17', '18+'],
        ['18+', '13-15'],
        ['13-15', '18+'],
      ])('for a link from %s to %s', async (from, to) => {
        const [inviter, redeemer] = [await actors.person(from), await actors.person(to)];
        const token = await actors.invite(inviter, 'link');
        expect(await store.redeemInvite(redeemer, token)).toBeNull();
        expect(await store.listInvites(inviter)).toHaveLength(1);
        expect((await lists(inviter)).contacts).toEqual([]);
        expect(await store.redeemInvite(await actors.person(from), token)).not.toBeNull();
      });

      it('after a block in either direction', async () => {
        const [ann, ben, cem] = [
          await actors.person(),
          await actors.person(),
          await actors.person(),
        ];
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        await store.block(cem, { localpart: await actors.nameOf(ann) });
        const token = await actors.invite(ann);
        expect(await store.redeemInvite(ben, token)).toBeNull();
        expect(await store.redeemInvite(cem, token)).toBeNull();
        expect(await isStillUsable(token)).toBe(true);
      });

      it('for someone without a band, under review, suspended or leaving', async () => {
        const ann = await actors.person();
        const token = await actors.invite(ann);
        const nobody = await actors.person(null);
        const [reviewed, suspended, leaving] = [
          await actors.person(),
          await actors.person(),
          await actors.person(),
        ];
        await store.requireReview(reviewed);
        await driver.admin.updateAccount(suspended, { suspend: true });
        await driver.repo.requestAccountDeletion(leaving, new Date(Date.now() + DAY));
        for (const who of [nobody, reviewed, suspended, leaving]) {
          expect(await store.redeemInvite(who, token)).toBeNull();
          expect(await store.createInvite(who, 'code', newToken())).toBeNull();
        }
        expect(await isStillUsable(token)).toBe(true);
      });

      it('when the inviter is the one under review', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        const token = await actors.invite(ann);
        await store.requireReview(ann);
        expect(await store.redeemInvite(ben, token)).toBeNull();
        expect(await store.adminSetAgeBand(ann, '18+', 'root')).toBe(true);
        expect(await store.redeemInvite(ben, token)).not.toBeNull();
      });

      it('to a minor while messaging for minors is off', async () => {
        const off = actors.storeWith({ minorsEnabled: false });
        const [mia, noa] = [await actors.person('13-15'), await actors.person('16-17')];
        const token = await actors.invite(mia);
        expect(await off.createInvite(mia, 'code', newToken())).toBeNull();
        expect(await off.redeemInvite(noa, token)).toBeNull();
        expect(await store.redeemInvite(noa, token)).not.toBeNull();
        const { id } = await onlyContact(mia);
        expect(await off.answerRequest(mia, id, true)).toBe(false);
        expect(await store.answerRequest(mia, id, true)).toBe(true);
      });
    });

    describe('every pair of bands, as in the rule table', () => {
      const matrix = AGE_BANDS.flatMap((from) =>
        AGE_BANDS.flatMap((to) =>
          (['link', 'code'] as const).flatMap((kind) =>
            [true, false].map((isMinorsOn) => [from, to, kind, isMinorsOn] as const),
          ),
        ),
      );
      it('has 36 cases', () => {
        expect(matrix).toHaveLength(36);
      });
      it.each(matrix)('%s invites %s by %s, minors %s', async (from, to, kind, isMinorsOn) => {
        const isAllowed = ruleTable(isMinorsOn)[from]?.[to]?.includes(kind) ?? false;
        const under = actors.storeWith({ minorsEnabled: isMinorsOn });
        const [inviter, redeemer] = [await actors.person(from), await actors.person(to)];
        const token = await actors.invite(inviter, kind);
        const contact = await under.redeemInvite(redeemer, token);
        expect(contact !== null).toBe(isAllowed);
        expect(await store.listInvites(inviter)).toHaveLength(isAllowed ? 0 : 1);
        if (contact) expect(await under.answerRequest(inviter, contact, true)).toBe(true);
        expect(await actors.mayWrite(redeemer, inviter, under, isMinorsOn)).toBe(isAllowed);
      });
    });

    describe('a change of band', () => {
      it('stops a contact made by link, until a code renews it', async () => {
        const [ann, ben] = [await actors.person('16-17'), await actors.person('16-17')];
        await actors.connect(ann, ben, 'link');
        expect(await actors.mayWrite(ann, ben)).toBe(true);
        expect(await store.setProfile(ann, { ageBand: '18+', displayName: 'Ann' })).toBe('review');
        expect(await store.adminSetAgeBand(ann, '18+', 'root')).toBe(true);
        expect(await actors.mayWrite(ann, ben)).toBe(false);
        expect(await store.redeemInvite(ben, await actors.invite(ann, 'link'))).toBeNull();

        const renewed = await store.redeemInvite(ben, await actors.invite(ann, 'code'));
        expect(await actors.mayWrite(ann, ben)).toBe(false);
        expect(await store.answerRequest(ann, renewed ?? '', true)).toBe(true);
        expect(await actors.mayWrite(ann, ben)).toBe(true);
      });

      it('makes a waiting request by link impossible to accept', async () => {
        const [ann, ben] = [await actors.person('16-17'), await actors.person('16-17')];
        const contact = await actors.request(ann, ben, 'link');
        await store.adminSetAgeBand(ben, '18+', 'root');
        expect(await store.answerRequest(ann, contact, true)).toBe(false);
        expect(await store.answerRequest(ann, contact, false)).toBe(true);
      });

      it('is not needed for a second invite to a valid contact, which is refused', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        const waiting = await actors.request(ann, ben);
        const [second, third] = [await actors.invite(ann), await actors.invite(ben)];
        expect(await store.redeemInvite(ben, second)).toBeNull();
        expect(await store.redeemInvite(ann, third)).toBeNull();
        await store.answerRequest(ann, waiting, true);
        expect(await store.redeemInvite(ben, second)).toBeNull();
        expect(await store.redeemInvite(ann, third)).toBeNull();
        expect(await isStillUsable(second)).toBe(true);
        expect((await store.listContacts(ben)).map((c) => c.status)).toEqual(['accepted']);
      });
    });

    describe('limits', () => {
      it('allows 10 invites a day, also when they were revoked', async () => {
        const ann = await actors.person();
        for (let i = 0; i < 10; i += 1) {
          const made = await store.createInvite(ann, 'link', newToken());
          expect(await store.revokeInvite(ann, made?.id ?? '')).toBe(true);
        }
        expect(await store.createInvite(ann, 'code', newToken())).toBeNull();
        await driver.advance(DAY + 1000);
        expect(await store.createInvite(ann, 'code', newToken())).not.toBeNull();
      });

      it('allows 3 invites a day in the first 7 days', async () => {
        const account = await driver.newAccount();
        await store.setProfile(account, { ageBand: '18+', displayName: 'New' });
        for (let i = 0; i < 3; i += 1) await actors.invite(account);
        expect(await store.createInvite(account, 'code', newToken())).toBeNull();
        await driver.age(account, 6);
        expect(await store.createInvite(account, 'code', newToken())).toBeNull();
        await driver.age(account, 2);
        expect(await store.createInvite(account, 'code', newToken())).not.toBeNull();
      });

      it('never gives a new account more than an old one', async () => {
        const strict = actors.storeWith({ invitesPerDay: 1 });
        const account = await driver.newAccount();
        await store.setProfile(account, { ageBand: '18+', displayName: 'New' });
        expect(await strict.createInvite(account, 'code', newToken())).not.toBeNull();
        expect(await strict.createInvite(account, 'code', newToken())).toBeNull();
      });

      it('allows 20 waiting requests, for the person who asks', async () => {
        const ann = await actors.person();
        const inviters = [];
        for (let i = 0; i < 20; i += 1) {
          const inviter = await actors.person();
          inviters.push({ inviter, contact: await actors.request(inviter, ann) });
        }
        const token = await actors.invite(await actors.person());
        expect(await store.redeemInvite(ann, token)).toBeNull();
        const [first] = inviters;
        await store.answerRequest(first?.inviter ?? '', first?.contact ?? '', true);
        expect(await store.redeemInvite(ann, token)).not.toBeNull();
      });

      it('allows 20 waiting requests, for the person who invited', async () => {
        const generous = actors.storeWith({ invitesPerDay: 100 });
        const ann = await actors.person();
        const tokens = Array.from({ length: 21 }, newToken);
        for (const token of tokens) await generous.createInvite(ann, 'code', token);
        const last = tokens.at(-1) ?? '';
        for (const token of tokens.slice(0, 20)) {
          expect(await store.redeemInvite(await actors.person(), token)).not.toBeNull();
        }
        const ben = await actors.person();
        expect(await store.redeemInvite(ben, last)).toBeNull();
        const [waiting] = await store.listContacts(ann);
        await store.answerRequest(ann, waiting?.id ?? '', false);
        expect(await store.redeemInvite(ben, last)).not.toBeNull();
      });

      it('refuses the sixth try after 5 wrong codes in an hour, even with a good code', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        const good = await actors.invite(ann, 'link');
        for (let i = 0; i < 5; i += 1) {
          expect(await store.redeemInvite(ben, newToken())).toBeNull();
        }
        expect(await store.redeemInvite(ben, good)).toBeNull();
        await driver.advance(HOUR - 10_000);
        expect(await store.redeemInvite(ben, good)).toBeNull();
        await driver.advance(11_000);
        expect(await store.redeemInvite(ben, good)).not.toBeNull();
      });

      it('does not count a try that worked', async () => {
        const ben = await actors.person();
        for (let i = 0; i < 6; i += 1) await actors.request(await actors.person(), ben);
        expect(await store.listContacts(ben)).toHaveLength(6);
      });
    });

    describe('removal and block', () => {
      it('give the other person the same answers', async () => {
        const [ann, ben, cem, dan] = [
          await actors.person('18+', 'Ann'),
          await actors.person('18+', 'Ben'),
          await actors.person('18+', 'Ann'),
          await actors.person('18+', 'Dan'),
        ];
        const [removed, blocked] = [await actors.connect(ann, ben), await actors.connect(cem, dan)];
        expect(await store.removeContact(ann, removed)).toBe(true);
        await store.block(cem, { contactId: blocked });

        const nothing = { contacts: [], blocks: [], invites: [] };
        expect(await lists(ben)).toEqual(nothing);
        expect(await lists(dan)).toEqual(nothing);
        for (const [who, contact] of [
          [ben, removed],
          [dan, blocked],
        ] as const) {
          expect(await store.removeContact(who, contact)).toBe(false);
          expect(await store.answerRequest(who, contact, true)).toBe(false);
        }
        expect(await actors.mayWrite(ben, ann)).toBe(false);
        expect(await actors.mayWrite(dan, cem)).toBe(false);
        expect(await store.listContacts(ann)).toEqual([]);
        expect(await store.listContacts(cem)).toEqual([]);
        expect(await store.listBlocks(ann)).toEqual([]);
        expect(await store.listBlocks(cem)).toEqual([
          {
            id: expect.any(String),
            displayName: 'Dan',
            localpart: null,
            createdAt: expect.any(String),
          },
        ]);
      });

      it('end a request that waits, from either side', async () => {
        const [ann, ben, cem] = [
          await actors.person(),
          await actors.person(),
          await actors.person(),
        ];
        const [taken, blocked] = [await actors.request(ann, ben), await actors.request(ann, cem)];
        expect(await store.removeContact(ben, taken)).toBe(true);
        await store.block(ann, { contactId: blocked });
        for (const contact of [taken, blocked]) {
          expect(await store.answerRequest(ann, contact, true)).toBe(false);
        }
        expect(await store.listContacts(ann)).toEqual([]);
      });

      it('are refused for the contact of other people', async () => {
        const [ann, ben, eve] = [
          await actors.person(),
          await actors.person(),
          await actors.person(),
        ];
        const contact = await actors.connect(ann, ben);
        expect(await store.removeContact(eve, contact)).toBe(false);
        await store.block(eve, { contactId: contact });
        expect(await store.listBlocks(eve)).toEqual([]);
        expect(await actors.mayWrite(ann, ben)).toBe(true);
      });

      it('by Matrix name shows only that name, and an unknown one gives the same answer', async () => {
        const [ann, ben] = [await actors.person(), await actors.person('18+', 'Ben')];
        const localpart = await actors.nameOf(ben);
        const answers = [
          await store.block(ann, { localpart }),
          await store.block(ann, { localpart }),
          await store.block(ann, { localpart: newMatrixIdentifiers().localpart }),
          await store.block(ann, { localpart: await actors.nameOf(ann) }),
          await store.block(ann, { contactId: uid('contact') }),
        ];
        expect(answers).toEqual(Array(5).fill(undefined));
        expect(await store.listBlocks(ann)).toEqual([
          { id: expect.any(String), displayName: null, localpart, createdAt: expect.any(String) },
        ]);
      });

      it('unblocking queues a job and does not bring the contact back', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.block(ann, { contactId: await actors.connect(ann, ben) });
        const id = (await store.listBlocks(ann))[0]?.id ?? '';
        for (let run = 0; run < 2; run += 1) {
          const [job] = await store.claimRoomJobs(10, HOUR);
          await store.completeRoomJob(job?.id ?? '', job?.version ?? '');
          await driver.advance(11_000);
        }
        expect(await store.unblock(ben, id)).toBe(false);
        expect(await store.unblock(ann, id)).toBe(true);
        expect(await store.unblock(ann, id)).toBe(false);
        expect(await store.claimRoomJobs(10, HOUR)).toMatchObject([
          { isUnignore: true, isBlocked: false, isContact: false },
        ]);
        expect(await lists(ann)).toEqual({ contacts: [], blocks: [], invites: [] });
        expect(await actors.mayWrite(ann, ben)).toBe(false);
        await actors.connect(ben, ann);
        expect(await actors.mayWrite(ann, ben)).toBe(true);
      });

      it('a block by one side stays when the other lifts theirs', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        await store.block(ben, { localpart: await actors.nameOf(ann) });
        await store.unblock(ann, (await store.listBlocks(ann))[0]?.id ?? '');
        expect(await store.redeemInvite(ann, await actors.invite(ben))).toBeNull();
      });
    });

    describe('names (D-43)', () => {
      it('shows the messaging name everywhere, and the account name nowhere', async () => {
        const [ann, ben] = [await actors.person('18+', 'Ann'), await actors.person('18+', 'Ben')];
        const contact = await actors.request(ann, ben);
        const answers: unknown[] = [await lists(ann), await lists(ben)];
        await store.answerRequest(ann, contact, true);
        answers.push(await lists(ann), await lists(ben));
        await store.block(ann, { contactId: contact });
        answers.push(await lists(ann), await store.getProfile(ann));
        await store.requireReview(ben);
        const reviews = (await store.listBandReviews(100)).filter((r) => r.accountId === ben);
        expect(reviews.map((r) => r.displayName)).toEqual(['Ben']);
        const text = JSON.stringify([...answers, reviews]);
        expect(text).toContain('"Ann"');
        expect(text).not.toContain('account name');
        expect(text).not.toContain('@');
        // Only the review, which is for an admin, may name the account.
        expect(JSON.stringify(answers)).not.toMatch(new RegExp(`${ann}|${ben}`));
      });

      it('refuses an empty one, more than 40 characters, and one with @', async () => {
        const ann = await actors.person(null);
        const set = (displayName: string) => store.setProfile(ann, { ageBand: '18+', displayName });
        for (const bad of ['', 'x'.repeat(41), 'ann@example.test']) {
          await expect(set(bad)).rejects.toThrow();
          expect(await store.getProfile(ann)).toBeNull();
        }
        // Characters, not UTF-16 units.
        expect(await set('🌱'.repeat(40))).toBe('set');
        await expect(set('a@b')).rejects.toThrow();
        expect((await store.getProfile(ann))?.displayName).toBe('🌱'.repeat(40));
      });
    });

    describe('bands', () => {
      it('sets the first one, and then only changes the name for the same one', async () => {
        const ann = await actors.person(null);
        expect(await store.getProfile(ann)).toBeNull();
        expect(await store.setProfile(ann, { ageBand: '16-17', displayName: 'Ann' })).toBe('set');
        expect(await store.setProfile(ann, { ageBand: '16-17', displayName: 'Anna' })).toBe(
          'unchanged',
        );
        const profile = {
          ageBand: '16-17',
          displayName: 'Anna',
          isReviewPending: false,
          isAvailable: true,
        };
        expect(await store.getProfile(ann)).toEqual(profile);
        const off = actors.storeWith({ minorsEnabled: false });
        expect(await off.getProfile(ann)).toEqual({ ...profile, isAvailable: false });
        expect(await driver.bandHistory(ann)).toEqual([
          { oldBand: null, newBand: '16-17', adminUsername: null },
        ]);
      });

      it('allows one change in 365 days', async () => {
        const ann = await actors.person('13-15');
        const set = (ageBand: AgeBand) => store.setProfile(ann, { ageBand, displayName: 'Ann' });
        expect(await set('16-17')).toBe('set');
        expect(await set('18+')).toBe('refused');
        await driver.advance(364 * DAY);
        expect(await set('18+')).toBe('refused');
        expect((await store.getProfile(ann))?.ageBand).toBe('16-17');
        await driver.advance(2 * DAY);
        expect(await set('18+')).toBe('review');
      });

      it.each<readonly [AgeBand, boolean]>([
        ['16-17', true],
        ['16-17', false],
        ['13-15', true],
        ['13-15', false],
      ])('turns messaging off when %s becomes 18+, minors %s (D-55)', async (from, isMinorsOn) => {
        const under = actors.storeWith({ minorsEnabled: isMinorsOn });
        const [mia, ann] = [await actors.person(from), await actors.person()];
        await actors.connect(ann, mia, 'code');
        const { matrixDeviceId } = await actors.openSession(mia);
        expect(await under.setProfile(mia, { ageBand: '18+', displayName: 'Mia' })).toBe('review');
        expect(await actors.ended()).toEqual([matrixDeviceId]);
        expect(await under.getProfile(mia)).toEqual({
          ageBand: '18+',
          displayName: 'Mia',
          isReviewPending: true,
          isAvailable: false,
        });
        for (const [one, other] of [
          [ann, mia],
          [mia, ann],
        ] as const) {
          expect(await actors.mayWrite(one, other, under, isMinorsOn)).toBe(false);
        }
        expect(await under.createInvite(mia, 'code', newToken())).toBeNull();
        expect(await under.listBandReviews(100)).toContainEqual({
          accountId: mia,
          displayName: 'Mia',
          ageBand: '18+',
          previousBand: from,
          reviewSince: expect.any(String),
        });

        expect(await under.adminSetAgeBand(mia, '18+', 'root')).toBe(true);
        expect((await under.getProfile(mia))?.isAvailable).toBe(true);
        expect(await actors.mayWrite(mia, ann, under, isMinorsOn)).toBe(true);
      });

      it('needs no review between the two bands of minors', async () => {
        const [mia, noa] = [await actors.person('13-15'), await actors.person('16-17')];
        expect(await store.setProfile(mia, { ageBand: '16-17', displayName: 'Mia' })).toBe('set');
        expect(await store.setProfile(noa, { ageBand: '13-15', displayName: 'Noa' })).toBe('set');
        expect((await store.getProfile(noa))?.isAvailable).toBe(true);
      });

      it('refuses a suspended, leaving or missing account', async () => {
        const [ann, ben] = [await actors.person(null), await actors.person(null)];
        await driver.admin.updateAccount(ann, { suspend: true });
        await driver.repo.requestAccountDeletion(ben, new Date(Date.now() + DAY));
        for (const who of [ann, ben, uid('acct')]) {
          expect(await store.setProfile(who, { ageBand: '18+', displayName: 'A' })).toBe('refused');
          expect(await store.getProfile(who)).toBeNull();
        }
      });

      it('turns messaging off when an adult becomes younger, until an admin has looked', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await actors.connect(ann, ben, 'code');
        const { matrixDeviceId } = await actors.openSession(ann);
        const change = { ageBand: '16-17', displayName: 'Ann' } as const;
        expect(await store.setProfile(ann, change)).toBe('review');
        expect(await actors.ended()).toEqual([matrixDeviceId]);
        expect(await store.getProfile(ann)).toMatchObject({
          ageBand: '16-17',
          isReviewPending: true,
          isAvailable: false,
        });
        expect(await actors.mayWrite(ann, ben)).toBe(false);
        expect(await actors.mayWrite(ben, ann)).toBe(false);
        expect(await store.setProfile(ann, { ...change, ageBand: '18+' })).toBe('refused');
        const reviews = (await store.listBandReviews(100)).filter((r) => r.accountId === ann);
        expect(reviews).toEqual([
          {
            accountId: ann,
            displayName: 'Ann',
            ageBand: '16-17',
            previousBand: '18+',
            reviewSince: expect.any(String),
          },
        ]);

        await actors.ended();
        expect(await store.adminSetAgeBand(ann, '16-17', 'root')).toBe(true);
        expect(await actors.ended()).toEqual([]);
        expect(await store.listBandReviews(100)).not.toContainEqual(reviews[0]);
        expect(await actors.mayWrite(ann, ben)).toBe(true);
        expect(await driver.bandHistory(ann)).toEqual([
          { oldBand: null, newBand: '18+', adminUsername: null },
          { oldBand: '18+', newBand: '16-17', adminUsername: null },
          { oldBand: '16-17', newBand: '16-17', adminUsername: 'root' },
        ]);
      });

      describe('set by an admin, is locked for the person (D-54)', () => {
        /** What the person can ask for. Only the name may change. */
        const expectLocked = async (
          who: string,
          band: AgeBand,
          under: SafetyStore,
        ): Promise<void> => {
          const before = await under.getProfile(who);
          for (const ageBand of AGE_BANDS.filter((other) => other !== band)) {
            expect(await under.setProfile(who, { ageBand, displayName: 'Other' })).toBe('refused');
          }
          expect(await under.getProfile(who)).toEqual(before);
          const displayName = uid('name');
          expect(await under.setProfile(who, { ageBand: band, displayName })).toBe('unchanged');
          expect(await under.getProfile(who)).toEqual({ ...before, displayName });
        };

        it.each([true, false])('at once, after 366 days and after years, minors %s', async (on) => {
          const under = actors.storeWith({ minorsEnabled: on });
          for (const band of AGE_BANDS) {
            const who = await actors.person();
            expect(await under.adminSetAgeBand(who, band, 'root')).toBe(true);
            await expectLocked(who, band, under);
            for (const days of [366, 3660]) {
              await driver.advance(days * DAY);
              await expectLocked(who, band, under);
            }
            expect(await driver.bandHistory(who)).toHaveLength(2);
          }
        });

        it('also when the person had changed it before', async () => {
          const mia = await actors.person('13-15');
          expect(await store.setProfile(mia, { ageBand: '16-17', displayName: 'M' })).toBe('set');
          await store.adminSetAgeBand(mia, '13-15', 'root');
          await driver.advance(366 * DAY);
          await expectLocked(mia, '13-15', store);
        });

        it('also when the admin confirms what the person said', async () => {
          for (const [from, to] of [
            ['18+', '16-17'],
            ['16-17', '18+'],
          ] as const) {
            const who = await actors.person(from);
            await store.setProfile(who, { ageBand: to, displayName: 'P' });
            await store.adminSetAgeBand(who, to, 'root');
            await driver.advance(366 * DAY);
            await expectLocked(who, to, store);
          }
        });

        it('and an answer under 13 still turns messaging off, without opening the lock', async () => {
          const mia = await actors.person();
          await store.adminSetAgeBand(mia, '13-15', 'root');
          const { matrixDeviceId } = await actors.openSession(mia);
          expect(await store.requireReview(mia)).toBe(true);
          expect(await actors.ended()).toEqual([matrixDeviceId]);
          expect(await store.getProfile(mia)).toMatchObject({
            ageBand: '13-15',
            isReviewPending: true,
            isAvailable: false,
          });
          await expectLocked(mia, '13-15', store);
          await driver.advance(366 * DAY);
          await expectLocked(mia, '13-15', store);
          await store.adminSetAgeBand(mia, '13-15', 'root');
          expect((await store.getProfile(mia))?.isAvailable).toBe(true);
          await expectLocked(mia, '13-15', store);
        });

        it('and only an admin changes it again', async () => {
          const who = await actors.person();
          await store.adminSetAgeBand(who, '13-15', 'root');
          expect(await store.adminSetAgeBand(who, '18+', 'root')).toBe(true);
          expect((await store.getProfile(who))?.ageBand).toBe('18+');
          await expectLocked(who, '18+', store);
        });

        it('whichever request comes first', async () => {
          for (let i = 0; i < 20; i += 1) {
            const who = await actors.person(i % 2 === 0 ? '18+' : '16-17');
            const ask = () => store.setProfile(who, { ageBand: '18+', displayName: 'P' });
            const set = () => store.adminSetAgeBand(who, '13-15', 'root');
            await Promise.all(i % 4 < 2 ? [ask(), set(), ask()] : [set(), ask(), ask()]);
            expect(await store.getProfile(who)).toMatchObject({
              ageBand: '13-15',
              isReviewPending: false,
            });
            await expectLocked(who, '13-15', store);
          }
        });
      });

      it('changes once when two requests of one person arrive together', async () => {
        for (let i = 0; i < 20; i += 1) {
          const who = await actors.person('13-15');
          const results = await Promise.all(
            (['16-17', '18+'] as const).map((ageBand) =>
              store.setProfile(who, { ageBand, displayName: 'P' }),
            ),
          );
          expect(results.filter((result) => result === 'refused')).toHaveLength(1);
          expect(await driver.bandHistory(who)).toHaveLength(2);
        }
      });

      it('lets an admin only change a band that exists, by name', async () => {
        const [ann, nobody] = [await actors.person(), await actors.person(null)];
        expect(await store.adminSetAgeBand(nobody, '18+', 'root')).toBe(false);
        expect(await store.adminSetAgeBand(uid('acct'), '18+', 'root')).toBe(false);
        expect(await store.getProfile(nobody)).toBeNull();
        await expect(store.adminSetAgeBand(ann, '16-17', '')).rejects.toThrow();
        expect((await store.getProfile(ann))?.ageBand).toBe('18+');
      });

      it('ends sessions when an admin sets a band that may not message', async () => {
        const ann = await actors.person();
        const { matrixDeviceId } = await actors.openSession(ann);
        const off = actors.storeWith({ minorsEnabled: false });
        expect(await off.adminSetAgeBand(ann, '18+', 'root')).toBe(true);
        expect(await actors.ended()).toEqual([]);
        expect(await off.adminSetAgeBand(ann, '13-15', 'root')).toBe(true);
        expect(await actors.ended()).toEqual([matrixDeviceId]);
      });

      it('ends the sessions of minors when messaging for them is turned off', async () => {
        const off = actors.storeWith({ minorsEnabled: false });
        const [ann, mia, reviewed] = [
          await actors.person(),
          await actors.person('13-15'),
          await actors.person(),
        ];
        await store.requireReview(reviewed);
        await actors.openSession(ann);
        const [minor, waiting] = [
          await actors.openSession(mia),
          await actors.openSession(reviewed),
        ];
        expect(await store.endDisallowedSessions()).toBe(1);
        expect(await actors.ended()).toEqual([waiting.matrixDeviceId]);
        expect(await off.endDisallowedSessions()).toBe(1);
        expect(await actors.ended()).toEqual([minor.matrixDeviceId]);
        expect(await off.endDisallowedSessions()).toBe(0);
      });
    });

    describe('requireReview, after an answer under 13 (D-44)', () => {
      it('turns messaging off at once and keeps no trace of the answer', async () => {
        const [ann, ben] = [await actors.person('16-17'), await actors.person('16-17')];
        await actors.connect(ann, ben);
        const sessions = [await actors.openSession(ann), await actors.openSession(ann)];
        const history = await driver.bandHistory(ann);
        expect(await store.requireReview(ann)).toBe(true);
        expect([...(await actors.ended())].sort()).toEqual(
          sessions.map((s) => s.matrixDeviceId).sort(),
        );
        expect(await actors.mayWrite(ben, ann)).toBe(false);
        expect(await store.getProfile(ann)).toMatchObject({
          ageBand: '16-17',
          isReviewPending: true,
          isAvailable: false,
        });
        expect(await driver.bandHistory(ann)).toEqual(history);
        expect(await store.setProfile(ann, { ageBand: '18+', displayName: 'Ann' })).toBe('refused');
        expect(await store.setProfile(ann, { ageBand: '16-17', displayName: 'Ann' })).toBe(
          'unchanged',
        );
        expect((await store.getProfile(ann))?.isAvailable).toBe(false);
        expect(await store.adminSetAgeBand(ann, '16-17', 'root')).toBe(true);
        expect((await store.getProfile(ann))?.isAvailable).toBe(true);
      });

      it('keeps the time of the first answer', async () => {
        const ann = await actors.person();
        const since = async () =>
          (await store.listBandReviews(100)).find((r) => r.accountId === ann)?.reviewSince;
        await store.requireReview(ann);
        await driver.advance(HOUR);
        const first = await since();
        await store.requireReview(ann);
        expect(await since()).toBe(first);
      });

      it('writes nothing for an account without a band', async () => {
        const ann = await actors.person(null);
        expect(await store.requireReview(ann)).toBe(false);
        expect(await store.getProfile(ann)).toBeNull();
        expect(await driver.bandHistory(ann)).toEqual([]);
        expect((await store.listBandReviews(100)).map((r) => r.accountId)).not.toContain(ann);
      });
    });

    describe('messagingNames', () => {
      it('names everyone as before a block, a suspension or a review, but no deleted account', async () => {
        const people = [
          await actors.person('18+', 'Ann'),
          await actors.person('18+', 'Ben'),
          await actors.person('16-17', 'Cem'),
          await actors.person('18+', 'Dan'),
          await actors.person('18+', 'Eve'),
        ] as const;
        const [ann, ben, cem, dan, eve] = people;
        const names = await Promise.all(people.map(actors.nameOf));
        const ask = async () =>
          [...(await store.messagingNames([...names, newMatrixIdentifiers().localpart]))]
            .map(({ localpart, displayName }) => [names.indexOf(localpart), displayName])
            .sort();
        const all = [
          [0, 'Ann'],
          [1, 'Ben'],
          [2, 'Cem'],
          [3, 'Dan'],
          [4, 'Eve'],
        ];
        expect(await ask()).toEqual(all);
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        await driver.admin.updateAccount(cem, { suspend: true });
        await store.requireReview(dan);
        await driver.repo.requestAccountDeletion(eve, new Date(Date.now() + DAY));
        expect(await ask()).toEqual(all);
        await driver.admin.manageAccountDeletion(eve, 'purge');
        expect(await ask()).toEqual(all.slice(0, 4));
        expect(await store.messagingNames([])).toEqual([]);
      });

      it('knows the Matrix name of an account that has one', async () => {
        const ann = await actors.person();
        expect(await store.localpartOf(ann)).toBe(await actors.nameOf(ann));
        expect(await store.localpartOf(await actors.person(null))).toBeNull();
      });
    });

    describe('policyFacts', () => {
      it('answers for everyone it was asked about (D-48)', async () => {
        const [ann, ben, mia, nobody, gone] = [
          await actors.person(),
          await actors.person(),
          await actors.person('13-15'),
          await actors.person(null),
          await actors.person(),
        ];
        await actors.connect(ann, ben, 'link');
        await actors.connect(mia, ann, 'code');
        await actors.connect(ann, gone);
        await store.block(ben, { localpart: await actors.nameOf(mia) });
        await store.block(gone, { localpart: await actors.nameOf(ben) });
        await driver.admin.updateAccount(mia, { suspend: true });
        await driver.admin.updateAccount(mia, { suspend: false });
        const [a, b, m, n, g] = [
          await actors.nameOf(ann),
          await actors.nameOf(ben),
          await actors.nameOf(mia),
          await actors.nameOf(nobody),
          await actors.nameOf(gone),
        ];
        await driver.admin.manageAccountDeletion(gone, 'purge');
        const never = newMatrixIdentifiers().localpart;

        const facts = await store.policyFacts([a, b, m, n, g, never, a, g]);
        const byName = (x: { localpart: string }, y: { localpart: string }) =>
          x.localpart < y.localpart ? -1 : 1;
        expect([...facts.people].sort(byName)).toEqual(
          [
            { localpart: a, band: '18+', isActive: true },
            { localpart: b, band: '18+', isActive: true },
            { localpart: m, band: '13-15', isActive: true },
            { localpart: n, band: null, isActive: false },
          ].sort(byName),
        );
        expect([...facts.deleted].sort()).toEqual([g, never].sort());
        const contacts = facts.contacts.map((c) => [...[c.a, c.b].sort(), c.method].join(' '));
        expect(contacts.sort()).toEqual(
          [`${[a, b].sort().join(' ')} link`, `${[a, m].sort().join(' ')} code`].sort(),
        );
        expect(facts.blocks).toEqual([{ blocker: b, blocked: m }]);
        expect(facts.leaving).toEqual([{ who: b, from: m }]);
        expect(await store.policyFacts([])).toEqual({
          people: [],
          contacts: [],
          blocks: [],
          leaving: [],
          deleted: [],
        });
      });

      it('names a suspended or leaving account as inactive, not as deleted', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        const names = [await actors.nameOf(ann), await actors.nameOf(ben)];
        await driver.admin.updateAccount(ann, { suspend: true });
        await driver.repo.requestAccountDeletion(ben, new Date(Date.now() + DAY));
        const facts = await store.policyFacts(names);
        expect(facts.deleted).toEqual([]);
        expect(facts.people.map((p) => p.isActive)).toEqual([false, false]);
      });

      it('says nothing about contacts and blocks with people who were not asked about', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await actors.connect(ann, ben);
        await store.block(ann, { localpart: await actors.nameOf(await actors.person()) });
        const facts = await store.policyFacts([await actors.nameOf(ann)]);
        expect([facts.contacts, facts.blocks]).toEqual([[], []]);
      });
    });

    describe('room jobs', () => {
      const claim = async (leaseMs = HOUR): Promise<RoomJob> => {
        const [job, ...rest] = await store.claimRoomJobs(10, leaseMs);
        if (!job || rest.length > 0) throw new Error('expected one job');
        return job;
      };

      it('describe the pair, for the person who acted', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.removeContact(ann, await actors.connect(ann, ben));
        expect(await store.claimRoomJobs(10, HOUR)).toEqual([
          {
            id: expect.any(String),
            version: '1',
            attempts: 1,
            failures: 0,
            actorLocalpart: await actors.nameOf(ann),
            otherLocalpart: await actors.nameOf(ben),
            matrixDeviceId: expect.stringMatching(/^[0-9a-f]{32}$/),
            isBlocked: false,
            isContact: false,
            isUnignore: false,
          },
        ]);
      });

      it('see a contact that was made again meanwhile', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.removeContact(ann, await actors.connect(ann, ben));
        await actors.connect(ben, ann);
        expect(await claim()).toMatchObject({ isContact: true, isBlocked: false });
      });

      it('are hidden while claimed, then return with the same Matrix device', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        const first = await claim();
        expect(first.isBlocked).toBe(true);
        expect(await store.claimRoomJobs(10, HOUR)).toEqual([]);
        await driver.advance(HOUR + 1000);
        const second = await claim();
        expect(second).toEqual({ ...first, attempts: 2 });
        await store.rescheduleRoomJob(second.id, second.version, 10_000, false);
        expect(await store.claimRoomJobs(10, HOUR)).toEqual([]);
        await driver.advance(11_000);
        expect(await claim()).toEqual({ ...first, attempts: 3 });
      });

      it('keep a newer request when an older attempt finishes', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.removeContact(ann, await actors.connect(ann, ben));
        const old = await claim();
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        await store.completeRoomJob(old.id, old.version);
        await store.rescheduleRoomJob(old.id, old.version, HOUR, true);
        expect(await claim()).toEqual({ ...old, version: '2', attempts: 2, isBlocked: true });
      });

      it('are taken up to the limit, one row for each direction', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        await store.block(ben, { localpart: await actors.nameOf(ann) });
        const [one, two] = [await store.claimRoomJobs(1, HOUR), await store.claimRoomJobs(1, HOUR)];
        expect([one.length, two.length]).toEqual([1, 1]);
        expect(one[0]?.actorLocalpart).toBe(two[0]?.otherLocalpart);
      });

      /** Lets one person block `count` others. Their jobs, in the order of the blocks. */
      const queue = async (count: number): Promise<readonly [string, readonly string[]]> => {
        const actor = await actors.person();
        const others: string[] = [];
        for (let i = 0; i < count; i += 1) {
          const localpart = await actors.nameOf(await actors.person());
          await store.block(actor, { localpart });
          others.push(localpart);
        }
        return [await actors.nameOf(actor), others];
      };

      it('are taken one for each person, and none for a person who is busy (D-59)', async () => {
        const [[ann, ofAnn], [ben, ofBen]] = [await queue(3), await queue(2)];
        const first = await store.claimRoomJobs(10, HOUR);
        expect(new Map(first.map((j) => [j.actorLocalpart, j.otherLocalpart]))).toEqual(
          new Map([
            [ann, ofAnn[0]],
            [ben, ofBen[0]],
          ]),
        );
        expect(first).toHaveLength(2);
        expect(await store.claimRoomJobs(10, HOUR, [ann, ben])).toEqual([]);
        expect(await store.claimRoomJobs(10, HOUR, [ann])).toMatchObject([
          { actorLocalpart: ben, otherLocalpart: ofBen[1] },
        ]);
      });

      it('take a new one of a person before one that has failed (D-59)', async () => {
        const [ann, ben, cem] = [
          await actors.person(),
          await actors.person(),
          await actors.person(),
        ];
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        const old = await claim();
        await store.rescheduleRoomJob(old.id, old.version, 0, true);
        await driver.advance(1000);
        await store.block(ann, { localpart: await actors.nameOf(cem) });
        // Both are due, the old one for longer.
        for (const other of [cem, ben]) {
          expect(await store.claimRoomJobs(1, HOUR)).toMatchObject([
            { otherLocalpart: await actors.nameOf(other) },
          ]);
        }
      });

      it('count failures of their own only, and forget them when queued again', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        const localpart = await actors.nameOf(ben);
        await store.block(ann, { localpart });
        const failTimes = async (isOwnFailure: boolean): Promise<RoomJob> => {
          const job = await claim();
          await store.rescheduleRoomJob(job.id, job.version, 0, isOwnFailure);
          return job;
        };
        expect((await failTimes(true)).failures).toBe(0);
        expect((await failTimes(false)).failures).toBe(1);
        expect((await failTimes(true)).failures).toBe(1);
        const last = await claim();
        expect(last).toMatchObject({ failures: 2, attempts: 4 });
        await store.rescheduleRoomJob(last.id, last.version, HOUR, true);
        // Ben is blocked again after an unblock: due at once, whatever failed before.
        const [found] = await store.listBlocks(ann);
        await store.unblock(ann, found?.id ?? '');
        await store.block(ann, { localpart });
        expect(await claim()).toMatchObject({ failures: 0, isBlocked: true });
      });

      it('outlive the account of the other person', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        await driver.admin.manageAccountDeletion(ben, 'purge');
        expect(await claim()).toMatchObject({ isBlocked: false, isContact: false });
      });

      it('are done twice, the second time 10 seconds later (D-62)', async () => {
        const [ann, ben] = [await actors.person(), await actors.person()];
        await store.block(ann, { localpart: await actors.nameOf(ben) });
        const first = await claim();
        await store.completeRoomJob(first.id, first.version);
        await driver.advance(9_000);
        expect(await store.claimRoomJobs(10, HOUR)).toEqual([]);
        await driver.advance(2_000);
        const second = await claim();
        expect(second).toEqual({ ...first, attempts: 2 });
        // Queued again, it starts over.
        const [found] = await store.listBlocks(ann);
        await store.unblock(ann, found?.id ?? '');
        for (const waits of [11_000, 2 * HOUR]) {
          const job = await claim();
          expect(job).toMatchObject({ isUnignore: true });
          await store.completeRoomJob(job.id, job.version);
          await driver.advance(waits);
        }
        expect(await store.claimRoomJobs(10, HOUR)).toEqual([]);
      });

      it('show in the facts who is leaving whom, until they are done (D-62)', async () => {
        const [ann, ben, cem] = [
          await actors.person(),
          await actors.person(),
          await actors.person(),
        ];
        const names = [
          await actors.nameOf(ann),
          await actors.nameOf(ben),
          await actors.nameOf(cem),
        ];
        const leaving = async () => (await store.policyFacts(names)).leaving;
        await actors.connect(ann, cem);
        expect(await leaving()).toEqual([]);
        await store.removeContact(ann, await actors.connect(ann, ben));
        const pair = { who: names[0], from: names[1] };
        expect(await leaving()).toEqual([pair]);
        expect((await store.policyFacts([names[0] ?? '', names[2] ?? ''])).leaving).toEqual([]);
        const job = await claim();
        await store.rescheduleRoomJob(job.id, job.version, 0, true);
        expect(await leaving()).toEqual([pair]);
        const again = await claim();
        await store.completeRoomJob(again.id, again.version);
        await driver.advance(11_000);
        const last = await claim();
        await store.completeRoomJob(last.id, last.version);
        expect(await leaving()).toEqual([]);
      });
    });

    it('forgets a deleted account everywhere', async () => {
      const [ann, ben, cem] = [await actors.person(), await actors.person(), await actors.person()];
      await actors.connect(ann, ben);
      await store.block(cem, { localpart: await actors.nameOf(ben) });
      const token = await actors.invite(ben);
      await driver.admin.manageAccountDeletion(ben, 'purge');
      expect(await store.listContacts(ann)).toEqual([]);
      expect(await store.listBlocks(cem)).toEqual([]);
      expect(await store.getProfile(ben)).toBeNull();
      expect(await store.redeemInvite(ann, token)).toBeNull();
    });
  });
}
