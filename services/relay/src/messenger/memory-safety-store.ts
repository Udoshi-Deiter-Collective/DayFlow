import { randomUUID } from 'node:crypto';
import { newUlid } from '../crypto/ulid.js';
import type { MemoryRelayStore } from '../db/repository.js';
import type { SafetySettings } from './config.js';
import { newMatrixIdentifiers } from './identifiers.js';
import type { MemoryMessengerState } from './memory-store.js';
import { type AgeBand, type ContactMethod, ruleTable } from './pair-rules.js';
import {
  type BandReview,
  type Block,
  type Contact,
  INVITE_TTL_SECONDS,
  type Invite,
  type ListedPerson,
  type PeopleAccess,
  type RoomJob,
  type SafetyStore,
} from './safety-store.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MAX_NAME_LENGTH = 40;
const MAX_REVIEWS = 100;
const SECOND_RUN_AFTER = 10_000;

interface ProfileRow {
  readonly ageBand: AgeBand;
  readonly displayName: string;
  readonly reviewSince: number | null;
  readonly selfChangedAt: number | null;
  readonly isBandLocked: boolean;
}
interface InviteRow {
  readonly id: string;
  readonly inviter: string;
  readonly kind: ContactMethod;
  readonly tokenHmac: string;
  readonly createdAt: number;
  readonly expiresAt: number;
  readonly isUsed: boolean;
  readonly isRevoked: boolean;
}
interface ContactRow {
  readonly id: string;
  /** In a fixed order, as in Postgres. */
  readonly pair: readonly [string, string];
  readonly status: 'requested' | 'accepted' | 'declined' | 'removed';
  readonly requestedBy: string;
  readonly method: ContactMethod;
  readonly updatedAt: number;
}
interface BlockRow {
  readonly id: string;
  readonly blocker: string;
  readonly blocked: string;
  readonly isByLocalpart: boolean;
  readonly createdAt: number;
}
interface JobRow {
  readonly id: number;
  readonly version: number;
  readonly attempts: number;
  readonly failures: number;
  readonly actorLocalpart: string;
  readonly otherLocalpart: string;
  readonly matrixDeviceId: string;
  readonly isUnignore: boolean;
  readonly isDoneOnce: boolean;
  readonly nextAttemptAt: number;
}
export interface BandChange {
  readonly accountId: string;
  readonly oldBand: AgeBand | null;
  readonly newBand: AgeBand;
  readonly adminUsername: string | null;
}

/** The rows, so that stores with different settings can work on the same data. */
export interface MemorySafetyData {
  readonly profiles: Map<string, ProfileRow>;
  readonly bandChanges: BandChange[];
  readonly invites: Map<string, InviteRow>;
  readonly contacts: Map<string, ContactRow>;
  readonly blocks: Map<string, BlockRow>;
  readonly attempts: Map<string, readonly number[]>;
  readonly jobs: Map<string, JobRow>;
  /** By account: the ID of its row in the People list. */
  readonly listings: Map<string, string>;
  /** By account: when it asked somebody from the list. */
  readonly peopleRequests: Map<string, readonly number[]>;
}

export function createMemorySafetyData(): MemorySafetyData {
  return {
    profiles: new Map(),
    bandChanges: [],
    invites: new Map(),
    contacts: new Map(),
    blocks: new Map(),
    attempts: new Map(),
    jobs: new Map(),
    listings: new Map(),
    peopleRequests: new Map(),
  };
}

const iso = (at: number): string => new Date(at).toISOString();
const directed = (from: string, to: string): string => JSON.stringify([from, to]);
const pairOf = (p: string, q: string): readonly [string, string] => (p < q ? [p, q] : [q, p]);
const keyOf = (p: string, q: string): string => directed(...pairOf(p, q));
const otherIn = ([p, q]: readonly [string, string], me: string): string => (p === me ? q : p);

/** Characters are counted as Postgres counts them. */
function assertName(name: string): void {
  if (name === '' || [...name].length > MAX_NAME_LENGTH || name.includes('@')) {
    throw new Error('Messaging name refused');
  }
}

/**
 * Behaves like 008_messenger_contacts.sql, for tests and local runs without a database. Both run
 * the cases in safety-store-cases.ts. No method awaits anything, so none can overlap with another.
 */
export function createMemorySafetyStore({
  relay,
  messenger,
  settings,
  now = messenger.now,
  data = createMemorySafetyData(),
}: {
  readonly relay: MemoryRelayStore;
  readonly messenger: MemoryMessengerState;
  readonly settings: SafetySettings;
  readonly now?: () => number;
  readonly data?: MemorySafetyData;
}): SafetyStore {
  const rules = ruleTable(settings.minorsEnabled);
  const { localparts } = messenger;
  const { profiles, bandChanges, invites, contacts, blocks, attempts, jobs } = data;
  const { listings, peopleRequests } = data;

  const exists = (accountId: string): boolean => relay.accounts.has(accountId);
  const isOpen = (accountId: string): boolean => {
    const account = relay.accounts.get(accountId);
    return account?.suspendedAt === null && account.deletionScheduledFor === null;
  };
  const isActive = (accountId: string): boolean =>
    isOpen(accountId) && profiles.get(accountId)?.reviewSince === null;
  /** The band of someone who may message now. */
  const activeBand = (accountId: string): AgeBand | null => {
    const band = isActive(accountId) ? profiles.get(accountId)?.ageBand : undefined;
    return band !== undefined && rules[band] !== undefined ? band : null;
  };
  const allows = (p: string, q: string, method: ContactMethod): boolean => {
    const [bandP, bandQ] = [activeBand(p), activeBand(q)];
    if (bandP === null || bandQ === null) return false;
    if (blocks.has(directed(p, q)) || blocks.has(directed(q, p))) return false;
    return rules[bandP]?.[bandQ]?.includes(method) ?? false;
  };
  const accountOf = (localpart: string): string | null => {
    const found = [...localparts].find(([, name]) => name === localpart)?.[0];
    return found !== undefined && exists(found) ? found : null;
  };

  const contactOf = (accountId: string, contactId: string): ContactRow | null => {
    const found = [...contacts.values()].find((c) => c.id === contactId);
    return found?.pair.includes(accountId) && found.pair.every(exists) ? found : null;
  };
  const setStatus = (contact: ContactRow, status: ContactRow['status']): void => {
    contacts.set(directed(...contact.pair), { ...contact, status, updatedAt: now() });
  };
  const pendingCount = (accountId: string): number =>
    [...contacts.values()].filter(
      (c) => c.status === 'requested' && c.pair.includes(accountId) && c.pair.every(exists),
    ).length;

  let lastJobId = Math.max(0, ...[...jobs.values()].map((job) => job.id));
  const enqueueJob = (actor: string, other: string, isUnignore: boolean): void => {
    const [actorLocalpart, otherLocalpart] = [localparts.get(actor), localparts.get(other)];
    if (actorLocalpart === undefined || otherLocalpart === undefined) return;
    const key = directed(actorLocalpart, otherLocalpart);
    const known = jobs.get(key);
    if (known) {
      jobs.set(key, {
        ...known,
        version: known.version + 1,
        failures: 0,
        isUnignore: known.isUnignore || isUnignore,
        isDoneOnce: false,
        nextAttemptAt: now(),
      });
      return;
    }
    lastJobId = Math.max(lastJobId, ...[...jobs.values()].map((job) => job.id)) + 1;
    jobs.set(key, {
      id: lastJobId,
      version: 1,
      attempts: 0,
      failures: 0,
      actorLocalpart,
      otherLocalpart,
      matrixDeviceId: randomUUID().replaceAll('-', ''),
      isUnignore,
      isDoneOnce: false,
      nextAttemptAt: now(),
    });
  };
  const jobAs = (id: string, version: string): readonly [string, JobRow] | null =>
    [...jobs].find(([, job]) => String(job.id) === id && String(job.version) === version) ?? null;

  const peopleAccess = (accountId: string): PeopleAccess => {
    if (activeBand(accountId) !== '18+') return 'refused';
    return listings.has(accountId) ? 'listed' : 'notice';
  };

  return {
    peopleAccess: async (accountId) => peopleAccess(accountId),
    joinPeople: async (accountId) => {
      if (activeBand(accountId) !== '18+') return false;
      if (!listings.has(accountId)) listings.set(accountId, randomUUID());
      return true;
    },
    leavePeople: async (accountId) => {
      listings.delete(accountId);
    },
    listPeople: async (accountId) => {
      if (peopleAccess(accountId) !== 'listed') return [];
      return [...listings].flatMap(([other, listingId]): readonly ListedPerson[] => {
        const profile = profiles.get(other);
        if (other === accountId || !profile || activeBand(other) !== '18+') return [];
        if (blocks.has(directed(accountId, other)) || blocks.has(directed(other, accountId))) {
          return [];
        }
        const known = contacts.get(keyOf(accountId, other));
        const contact =
          known?.status === 'requested' || known?.status === 'accepted'
            ? {
                id: known.id,
                status: known.status,
                isMineToAnswer: known.status === 'requested' && known.requestedBy !== accountId,
                localpart: known.status === 'accepted' ? (localparts.get(other) ?? null) : null,
              }
            : null;
        return [{ accountId: other, listingId, displayName: profile.displayName, contact }];
      });
    },
    requestPerson: async (accountId, listingId) => {
      const account = relay.accounts.get(accountId);
      const other = [...listings].find(([, id]) => id === listingId)?.[0];
      if (!account || other === undefined || other === accountId) return null;
      if (peopleAccess(accountId) !== 'listed' || activeBand(other) !== '18+') return null;
      if (!allows(accountId, other, 'link')) return null;
      const at = now();
      const known = contacts.get(keyOf(accountId, other));
      if (known?.status === 'requested' || known?.status === 'accepted') return null;
      const isDeclined = known?.status === 'declined' && known.requestedBy === accountId;
      if (isDeclined && known.updatedAt > at - 30 * DAY) return null;
      const isNew = Date.parse(account.createdAt) > at - settings.newAccountDays * DAY;
      const limit = isNew
        ? Math.min(settings.newAccountInvitesPerDay, settings.invitesPerDay)
        : settings.invitesPerDay;
      const today = (peopleRequests.get(accountId) ?? []).filter((asked) => asked >= at - DAY);
      if (today.length >= limit) return null;
      const isFull = [accountId, other].some(
        (who) => pendingCount(who) >= settings.pendingRequestsMax,
      );
      if (isFull) return null;
      peopleRequests.set(accountId, [...today, at]);
      const id = randomUUID();
      contacts.set(keyOf(accountId, other), {
        id,
        pair: pairOf(accountId, other),
        status: 'requested',
        requestedBy: accountId,
        method: 'link',
        updatedAt: at,
      });
      return id;
    },
    getProfile: async (accountId) => {
      const profile = exists(accountId) ? profiles.get(accountId) : undefined;
      if (!profile) return null;
      return {
        ageBand: profile.ageBand,
        displayName: profile.displayName,
        isReviewPending: profile.reviewSince !== null,
        isAvailable: activeBand(accountId) !== null,
      };
    },
    setProfile: async (accountId, { ageBand, displayName }) => {
      if (!isOpen(accountId)) return 'refused';
      const old = profiles.get(accountId);
      if (old?.ageBand === ageBand) {
        assertName(displayName);
        profiles.set(accountId, { ...old, displayName });
        return 'unchanged';
      }
      if (
        old &&
        (old.isBandLocked ||
          old.reviewSince !== null ||
          (old.selfChangedAt !== null && old.selfChangedAt > now() - 365 * DAY))
      ) {
        return 'refused';
      }
      assertName(displayName);
      if (!localparts.has(accountId)) {
        localparts.set(accountId, newMatrixIdentifiers().localpart);
      }
      const isReview = old !== undefined && [old.ageBand, ageBand].includes('18+');
      profiles.set(accountId, {
        ageBand,
        displayName,
        reviewSince: isReview ? now() : null,
        selfChangedAt: old ? now() : null,
        isBandLocked: false,
      });
      if (isReview) messenger.endAccountSessions(accountId);
      bandChanges.push({
        accountId,
        oldBand: old?.ageBand ?? null,
        newBand: ageBand,
        adminUsername: null,
      });
      return isReview ? 'review' : 'set';
    },
    requireReview: async (accountId) => {
      const profile = exists(accountId) ? profiles.get(accountId) : undefined;
      if (!profile) return false;
      profiles.set(accountId, { ...profile, reviewSince: profile.reviewSince ?? now() });
      messenger.endAccountSessions(accountId);
      return true;
    },
    adminSetAgeBand: async (accountId, band, adminUsername) => {
      if (adminUsername === '') throw new Error('admin name required');
      const old = exists(accountId) ? profiles.get(accountId) : undefined;
      if (!old) return false;
      profiles.set(accountId, { ...old, ageBand: band, reviewSince: null, isBandLocked: true });
      bandChanges.push({ accountId, oldBand: old.ageBand, newBand: band, adminUsername });
      if (rules[band] === undefined) messenger.endAccountSessions(accountId);
      return true;
    },
    listBandReviews: async (limit) =>
      [...profiles]
        .flatMap(([accountId, p]) =>
          p.reviewSince !== null && exists(accountId)
            ? [{ accountId, profile: p, since: p.reviewSince }]
            : [],
        )
        .sort((a, b) => a.since - b.since || (a.accountId < b.accountId ? -1 : 1))
        .slice(0, Math.min(Math.max(limit, 1), MAX_REVIEWS))
        .map(
          ({ accountId, profile, since }): BandReview => ({
            accountId,
            displayName: profile.displayName,
            ageBand: profile.ageBand,
            previousBand:
              bandChanges.filter((c) => c.accountId === accountId).at(-1)?.oldBand ?? null,
            reviewSince: iso(since),
          }),
        ),
    endDisallowedSessions: async () => {
      const accounts = new Set([...messenger.mappings.values()].map((m) => m.accountId));
      return [...accounts]
        .filter((accountId) => activeBand(accountId) === null)
        .reduce((count, accountId) => count + messenger.endAccountSessions(accountId), 0);
    },

    createInvite: async (accountId, kind, tokenHmac) => {
      const account = relay.accounts.get(accountId);
      if (!account || activeBand(accountId) === null) return null;
      const at = now();
      const isNew = Date.parse(account.createdAt) > at - settings.newAccountDays * DAY;
      const limit = isNew
        ? Math.min(settings.newAccountInvitesPerDay, settings.invitesPerDay)
        : settings.invitesPerDay;
      const today = [...invites.values()].filter(
        (i) => i.inviter === accountId && i.createdAt > at - DAY,
      );
      if (today.length >= limit) return null;
      if ([...invites.values()].some((i) => i.tokenHmac === tokenHmac)) {
        throw new Error('Invite token used twice');
      }
      const id = newUlid();
      const expiresAt = at + INVITE_TTL_SECONDS[kind] * 1000;
      invites.set(id, {
        id,
        inviter: accountId,
        kind,
        tokenHmac,
        createdAt: at,
        expiresAt,
        isUsed: false,
        isRevoked: false,
      });
      return { id, expiresAt: iso(expiresAt) };
    },
    listInvites: async (accountId) =>
      [...invites.values()]
        .filter(
          (i) =>
            i.inviter === accountId &&
            exists(accountId) &&
            !i.isUsed &&
            !i.isRevoked &&
            i.expiresAt > now(),
        )
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
        .map(
          ({ id, kind, createdAt, expiresAt }): Invite => ({
            id,
            kind,
            createdAt: iso(createdAt),
            expiresAt: iso(expiresAt),
          }),
        ),
    revokeInvite: async (accountId, inviteId) => {
      const invite = invites.get(inviteId);
      if (invite?.inviter !== accountId || invite.isUsed || invite.isRevoked) return false;
      invites.set(inviteId, { ...invite, isRevoked: true });
      return true;
    },
    redeemInvite: async (accountId, tokenHmac) => {
      const at = now();
      const recent = (attempts.get(accountId) ?? []).filter((tried) => tried >= at - HOUR);
      if (recent.length >= settings.wrongCodesPerHour) return null;
      // Counts as wrong until the end shows otherwise.
      attempts.set(accountId, [...recent, at]);

      const invite = [...invites.values()].find((i) => i.tokenHmac === tokenHmac);
      if (!invite || invite.inviter === accountId || !exists(invite.inviter)) return null;
      const { inviter, kind } = invite;
      if (invite.isUsed || invite.isRevoked || invite.expiresAt <= at) return null;
      if (!allows(accountId, inviter, kind)) return null;
      const known = contacts.get(keyOf(accountId, inviter));
      if (known?.status === 'requested') return null;
      if (known?.status === 'accepted' && allows(accountId, inviter, known.method)) return null;
      const isFull = [accountId, inviter].some(
        (who) => pendingCount(who) >= settings.pendingRequestsMax,
      );
      if (isFull) return null;

      invites.set(invite.id, { ...invite, isUsed: true });
      const id = randomUUID();
      contacts.set(keyOf(accountId, inviter), {
        id,
        pair: pairOf(accountId, inviter),
        status: 'requested',
        requestedBy: accountId,
        method: kind,
        updatedAt: at,
      });
      attempts.set(accountId, recent);
      return id;
    },

    listContacts: async (accountId) =>
      [...contacts.values()]
        .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? -1 : 1))
        .flatMap((c): readonly Contact[] => {
          if (c.status !== 'requested' && c.status !== 'accepted') return [];
          if (!c.pair.includes(accountId) || !c.pair.every(exists)) return [];
          const other = otherIn(c.pair, accountId);
          const profile = profiles.get(other);
          if (!profile) return [];
          return [
            {
              id: c.id,
              status: c.status,
              isMineToAnswer: c.status === 'requested' && c.requestedBy !== accountId,
              displayName: profile.displayName,
              localpart: c.status === 'accepted' ? (localparts.get(other) ?? null) : null,
              updatedAt: iso(c.updatedAt),
            },
          ];
        }),
    answerRequest: async (accountId, contactId, accept) => {
      const contact = contactOf(accountId, contactId);
      if (contact?.status !== 'requested' || contact.requestedBy === accountId) return false;
      if (accept && !allows(...contact.pair, contact.method)) return false;
      setStatus(contact, accept ? 'accepted' : 'declined');
      return true;
    },
    removeContact: async (accountId, contactId) => {
      const contact = contactOf(accountId, contactId);
      if (contact?.status !== 'requested' && contact?.status !== 'accepted') return false;
      setStatus(contact, 'removed');
      enqueueJob(accountId, otherIn(contact.pair, accountId), false);
      return true;
    },
    block: async (accountId, target) => {
      const isByLocalpart = 'localpart' in target;
      const contact = isByLocalpart ? null : contactOf(accountId, target.contactId);
      const other = isByLocalpart
        ? accountOf(target.localpart)
        : contact && otherIn(contact.pair, accountId);
      if (other === null || other === accountId) return;
      const key = directed(accountId, other);
      if (!blocks.has(key)) {
        blocks.set(key, {
          id: randomUUID(),
          blocker: accountId,
          blocked: other,
          isByLocalpart,
          createdAt: now(),
        });
      }
      const known = contacts.get(keyOf(accountId, other));
      if (known?.status === 'requested' || known?.status === 'accepted') {
        setStatus(known, 'removed');
      }
      enqueueJob(accountId, other, false);
    },
    unblock: async (accountId, blockId) => {
      const found = [...blocks].find(([, b]) => b.id === blockId && b.blocker === accountId);
      if (!found || !exists(found[1].blocked)) return false;
      blocks.delete(found[0]);
      enqueueJob(accountId, found[1].blocked, true);
      return true;
    },
    listBlocks: async (accountId) =>
      [...blocks.values()]
        .filter((b) => b.blocker === accountId && exists(b.blocker) && exists(b.blocked))
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? -1 : 1))
        .map(
          (b): Block => ({
            id: b.id,
            displayName: b.isByLocalpart ? null : (profiles.get(b.blocked)?.displayName ?? null),
            localpart: b.isByLocalpart ? (localparts.get(b.blocked) ?? null) : null,
            createdAt: iso(b.createdAt),
          }),
        ),

    localpartOf: async (accountId) => localparts.get(accountId) ?? null,
    messagingNames: async (asked) =>
      [...new Set(asked)].flatMap((localpart) => {
        const displayName = profiles.get(accountOf(localpart) ?? '')?.displayName;
        return displayName === undefined ? [] : [{ localpart, displayName }];
      }),
    policyFacts: async (asked) => {
      const names = [...new Set(asked)];
      const who = names.flatMap((localpart) => {
        const accountId = accountOf(localpart);
        return accountId === null ? [] : [{ localpart, accountId }];
      });
      const known = new Set(who.map((person) => person.localpart));
      const pairs = who.flatMap((p) => who.map((q) => [p, q] as const));
      return {
        people: who.map(({ localpart, accountId }) => ({
          localpart,
          band: profiles.get(accountId)?.ageBand ?? null,
          isActive: isActive(accountId),
        })),
        contacts: pairs.flatMap(([p, q]) => {
          if (p.accountId >= q.accountId) return [];
          const contact = contacts.get(directed(p.accountId, q.accountId));
          return contact?.status === 'accepted'
            ? [{ a: p.localpart, b: q.localpart, method: contact.method }]
            : [];
        }),
        blocks: pairs.flatMap(([p, q]) =>
          blocks.has(directed(p.accountId, q.accountId))
            ? [{ blocker: p.localpart, blocked: q.localpart }]
            : [],
        ),
        leaving: pairs.flatMap(([p, q]) =>
          jobs.has(directed(p.localpart, q.localpart))
            ? [{ who: p.localpart, from: q.localpart }]
            : [],
        ),
        deleted: names.filter((name) => !known.has(name)),
      };
    },
    claimRoomJobs: async (limit, leaseMs, busy = []) => {
      const at = now();
      const candidates = [...jobs]
        .filter(([, job]) => job.nextAttemptAt <= at && !busy.includes(job.actorLocalpart))
        .sort(
          ([, a], [, b]) =>
            a.failures - b.failures || a.nextAttemptAt - b.nextAttemptAt || a.id - b.id,
        );
      const actors = candidates.map(([, job]) => job.actorLocalpart);
      const due = candidates
        .filter(([, job], i) => actors.indexOf(job.actorLocalpart) === i)
        .sort(([, a], [, b]) => a.nextAttemptAt - b.nextAttemptAt || a.id - b.id)
        .slice(0, limit)
        .sort(([, a], [, b]) => a.id - b.id);
      return due.map(([key, job]): RoomJob => {
        const attemptsNow = job.attempts + 1;
        jobs.set(key, { ...job, attempts: attemptsNow, nextAttemptAt: at + leaseMs });
        const [actor, other] = [accountOf(job.actorLocalpart), accountOf(job.otherLocalpart)];
        const isPair = actor !== null && other !== null;
        return {
          id: String(job.id),
          version: String(job.version),
          attempts: attemptsNow,
          failures: job.failures,
          actorLocalpart: job.actorLocalpart,
          otherLocalpart: job.otherLocalpart,
          matrixDeviceId: job.matrixDeviceId,
          isBlocked: isPair && blocks.has(directed(actor, other)),
          isContact: isPair && contacts.get(keyOf(actor, other))?.status === 'accepted',
          isUnignore: job.isUnignore,
        };
      });
    },
    completeRoomJob: async (id, version) => {
      const found = jobAs(id, version);
      if (!found) return;
      const [key, job] = found;
      if (job.isDoneOnce) jobs.delete(key);
      else jobs.set(key, { ...job, isDoneOnce: true, nextAttemptAt: now() + SECOND_RUN_AFTER });
    },
    rescheduleRoomJob: async (id, version, delayMs, isOwnFailure) => {
      const found = jobAs(id, version);
      if (!found) return;
      const [key, job] = found;
      const failures = job.failures + (isOwnFailure ? 1 : 0);
      jobs.set(key, { ...job, failures, nextAttemptAt: now() + delayMs });
    },
  };
}
