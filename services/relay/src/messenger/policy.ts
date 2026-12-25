import { type AgeBand, type ContactMethod, isMinorBand, type RuleTable } from './pair-rules.js';

export type RoomKind = 'direct' | 'group';

export interface Member {
  readonly localpart: string;
  readonly membership: 'join' | 'invite';
}

/** `members` holds everyone with membership join or invite before the event. */
export type PolicyRequest =
  | {
      readonly action: 'create_room';
      readonly user: string;
      readonly roomKind: RoomKind;
      readonly invitees: readonly string[];
    }
  | { readonly action: 'invite'; readonly user: string; readonly target: string }
  | { readonly action: 'join_room'; readonly user: string; readonly invited: boolean }
  | {
      readonly action: 'send';
      readonly user: string;
      readonly roomKind: RoomKind;
      readonly members: readonly Member[];
    }
  | {
      readonly action: 'member_invite';
      readonly user: string;
      readonly target: string;
      readonly roomKind: RoomKind;
      readonly members: readonly Member[];
    }
  | {
      readonly action: 'member_join';
      readonly user: string;
      readonly inviter: string;
      readonly roomKind: RoomKind;
      readonly members: readonly Member[];
    };

/** Must account for everyone the request names, in `people` or in `deleted` (D-48). */
export interface PolicyFacts {
  readonly people: readonly {
    readonly localpart: string;
    readonly band: AgeBand | null;
    /** A band is set, no review is pending, and the account is neither suspended nor leaving. */
    readonly isActive: boolean;
  }[];
  /** Accepted contacts only. */
  readonly contacts: readonly {
    readonly a: string;
    readonly b: string;
    readonly method: ContactMethod;
  }[];
  readonly blocks: readonly { readonly blocker: string; readonly blocked: string }[];
  /** `who` has ended things with `from`, and the relay still has to take them out of shared rooms. */
  readonly leaving: readonly { readonly who: string; readonly from: string }[];
  /**
   * Names without an account. Only these may be passed over in a group. Someone in neither list
   * means that the lookup was faulty, and it must not loosen a rule.
   */
  readonly deleted: readonly string[];
}

/** People in a group, open invitations included. */
export const GROUP_LIMIT = 50;

/** Questions about people. Every answer about someone who is not in the facts is the refusing one. */
interface Relations {
  isKnown(p: string): boolean;
  /** Said to be deleted, and not also said to exist. */
  isDeleted(p: string): boolean;
  isActive(p: string): boolean;
  /** Contacts, by a method that the rules allow for their bands today. */
  isConnected(p: string, q: string): boolean;
  hasBlocked(blocker: string, blocked: string): boolean;
  isBlockedEitherWay(p: string, q: string): boolean;
  isLeaving(who: string, from: string): boolean;
  /** One adult and one minor. A missing band could make any pair mixed, so it does. */
  isMixed(p: string, q: string): boolean;
}

const areMixed = (p: AgeBand | null, q: AgeBand | null): boolean =>
  p === null || q === null || isMinorBand(p) !== isMinorBand(q);

/** One adult and one minor, who need a contact to share a group. Not without an account: then nobody writes. */
export function isMixedPair({ people }: PolicyFacts, p: string, q: string): boolean {
  const [first, second] = [p, q].map((name) => people.find(({ localpart }) => localpart === name));
  return first !== undefined && second !== undefined && areMixed(first.band, second.band);
}

const directed = (from: string, to: string): string => JSON.stringify([from, to]);

function relate(facts: PolicyFacts, rules: RuleTable): Relations {
  const people = new Map(facts.people.map((person) => [person.localpart, person]));
  const methods = new Map(
    facts.contacts.flatMap(({ a, b, method }) => [
      [directed(a, b), method],
      [directed(b, a), method],
    ]),
  );
  const deleted = new Set(facts.deleted);
  const blocks = new Set(facts.blocks.map(({ blocker, blocked }) => directed(blocker, blocked)));
  const leaving = new Set(facts.leaving.map(({ who, from }) => directed(who, from)));

  const bandOf = (p: string): AgeBand | null => people.get(p)?.band ?? null;
  const hasBlocked = (blocker: string, blocked: string): boolean =>
    blocks.has(directed(blocker, blocked));

  return {
    isKnown: (p) => people.has(p),
    isDeleted: (p) => deleted.has(p) && !people.has(p),
    isActive: (p) => {
      const band = bandOf(p);
      return people.get(p)?.isActive === true && band !== null && rules[band] !== undefined;
    },
    isConnected: (p, q) => {
      const [bandP, bandQ, method] = [bandOf(p), bandOf(q), methods.get(directed(p, q))];
      if (bandP === null || bandQ === null || method === undefined) return false;
      return rules[bandP]?.[bandQ]?.includes(method) ?? false;
    },
    hasBlocked,
    isBlockedEitherWay: (p, q) => hasBlocked(p, q) || hasBlocked(q, p),
    isLeaving: (who, from) => leaving.has(directed(who, from)),
    isMixed: (p, q) => areMixed(bandOf(p), bandOf(q)),
  };
}

/** Both may message, know each other, and neither blocked the other. */
const mayContact = (who: Relations, p: string, q: string): boolean =>
  who.isActive(p) && who.isActive(q) && who.isConnected(p, q) && !who.isBlockedEitherWay(p, q);

/**
 * May these two be put into one group? Not after a block (D-62), and an adult and a minor only as
 * contacts (D-25). Otherwise yes, even strangers.
 */
const mayShareGroup = (who: Relations, p: string, q: string): boolean =>
  !who.isBlockedEitherWay(p, q) && (!who.isMixed(p, q) || who.isConnected(p, q));

/**
 * May `sender` write in a group of three or more that `other` has joined too?
 *
 * Whoever blocks somebody, or ends the contact between an adult and a minor, leaves their shared
 * groups (D-62). Until the relay has done that, they may not write there. The other one may: a
 * refusal would show what happened.
 *
 * An adult and a minor can also lack a contact because of a change of age band. Then nobody is
 * leaving, and neither writes to the other. Only the sender's own pairs are checked, or two people
 * could silence a whole group (D-38).
 */
const mayWrite = (who: Relations, sender: string, other: string): boolean =>
  !who.hasBlocked(sender, other) &&
  (!who.isMixed(sender, other) || who.isConnected(sender, other) || who.isLeaving(other, sender));

const isUnique = (names: readonly string[]): boolean => new Set(names).size === names.length;

const membershipOf = (
  members: readonly Member[],
  localpart: string,
): Member['membership'] | undefined =>
  members.find((member) => member.localpart === localpart)?.membership;

/**
 * The one other person in a room, or undefined when there are none or several. Such a room is a
 * conversation of two whatever its kind (D-56). `others` leaves out oneself and deleted accounts.
 *
 * Once somebody else has joined, open invitations do not count: one that nobody accepts would
 * otherwise keep the line open for two people of whom one has ended the contact.
 */
export function onlyOther<T extends { readonly membership: string }>(
  others: readonly T[],
): T | undefined {
  const joined = others.filter(({ membership }) => membership === 'join');
  const present =
    joined.length > 0 ? joined : others.filter(({ membership }) => membership === 'invite');
  return present.length === 1 ? present[0] : undefined;
}

const othersOf = (members: readonly Member[], self: string): readonly string[] =>
  members.map((member) => member.localpart).filter((localpart) => localpart !== self);

type RequestOf<A extends PolicyRequest['action']> = Extract<PolicyRequest, { readonly action: A }>;

function mayCreate(who: Relations, { user, roomKind, invitees }: RequestOf<'create_room'>) {
  if (!who.isActive(user) || invitees.includes(user) || !isUnique(invitees)) return false;
  if (!invitees.every((invitee) => mayContact(who, user, invitee))) return false;
  if (roomKind === 'direct') return invitees.length === 1;
  return (
    roomKind === 'group' &&
    invitees.length < GROUP_LIMIT &&
    invitees.every((p, i) => invitees.slice(i + 1).every((q) => mayShareGroup(who, p, q)))
  );
}

function maySend(who: Relations, { user, roomKind, members }: RequestOf<'send'>): boolean {
  if (!who.isActive(user) || membershipOf(members, user) !== 'join') return false;
  const others = othersOf(members, user);
  if (roomKind === 'direct') {
    return members.length === 2 && others.every((p) => mayContact(who, user, p));
  }
  // An account that no longer exists reads nothing, and must not freeze the group.
  const living = members.filter(({ localpart }) => localpart !== user && !who.isDeleted(localpart));
  const partner = onlyOther(living);
  return (
    roomKind === 'group' &&
    members.length <= GROUP_LIMIT &&
    (partner === undefined || mayContact(who, user, partner.localpart)) &&
    // Someone who is only invited reads nothing, and is not let in while they may not share a group.
    living.every(
      ({ localpart, membership }) => membership !== 'join' || mayWrite(who, user, localpart),
    )
  );
}

/**
 * Is this a group of two people whose contact has ended (D-60)? Nobody may enter it any more: a
 * third person, perhaps a second account of one of them, would make it a larger group, in which
 * both could go on. The relay leaves such a room soon, but no rule may wait for that.
 *
 * Someone who is only invited does not count. A suspension or a review is a pause, not an end.
 */
function hasEnded(who: Relations, members: readonly Member[]): boolean {
  const [p, q, ...more] = members.filter(
    ({ localpart, membership }) => membership === 'join' && !who.isDeleted(localpart),
  );
  if (p === undefined || q === undefined || more.length > 0) return false;
  return (
    !who.isConnected(p.localpart, q.localpart) || who.isBlockedEitherWay(p.localpart, q.localpart)
  );
}

/** The rules for a newcomer, the same when they are invited and when they join. */
function mayEnter(
  who: Relations,
  newcomer: string,
  inviter: string,
  roomKind: RoomKind,
  members: readonly Member[],
): boolean {
  if (membershipOf(members, inviter) !== 'join' || !mayContact(who, inviter, newcomer))
    return false;
  const present = othersOf(members, newcomer);
  if (roomKind === 'direct') return present.length === 1;
  return (
    roomKind === 'group' &&
    !hasEnded(who, members) &&
    present.length < GROUP_LIMIT &&
    present.every((member) => who.isDeleted(member) || mayShareGroup(who, newcomer, member))
  );
}

/**
 * Decides one question about people. The answer carries no reason, so that nobody can learn from it
 * that they were blocked or that an account belongs to a minor (D-12). Anything unknown is refused.
 */
export function decide(request: PolicyRequest, facts: PolicyFacts, rules: RuleTable): boolean {
  const who = relate(facts, rules);
  if ('members' in request) {
    const names = request.members.map((member) => member.localpart);
    // A member list that names someone twice is not a state Matrix can have.
    if (!isUnique(names)) return false;
    if (!names.every((name) => who.isKnown(name) || who.isDeleted(name))) return false;
  }

  switch (request.action) {
    case 'create_room':
      return mayCreate(who, request);
    case 'invite':
      return request.user !== request.target && mayContact(who, request.user, request.target);
    case 'join_room':
      return request.invited === true && who.isActive(request.user);
    case 'send':
      return maySend(who, request);
    case 'member_invite': {
      const { user, target, roomKind, members } = request;
      return (
        membershipOf(members, target) === undefined &&
        mayEnter(who, target, user, roomKind, members)
      );
    }
    case 'member_join': {
      const { user, inviter, roomKind, members } = request;
      return (
        membershipOf(members, user) === 'invite' && mayEnter(who, user, inviter, roomKind, members)
      );
    }
    default:
      request satisfies never;
      return false;
  }
}

/** Who of `targets` may get a to-device message from `user` (D-42). The module has checked for a shared room. */
export function deviceTargets(
  user: string,
  targets: readonly string[],
  facts: PolicyFacts,
  rules: RuleTable,
): readonly string[] {
  const who = relate(facts, rules);
  if (!who.isActive(user)) return [];
  return targets.filter((target) => who.isKnown(target) && mayShareGroup(who, user, target));
}
