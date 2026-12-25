import type { Conversation } from '@dayflow/messenger';

/** Who is in a group, and what one may do there (04-UI-SPEC M5). */

export const MOST_AT_ONCE = 10;
export const MOST_IN_GROUP = 50;
export const NAME_MAX = 100;

/** Why a group cannot get this name, or null. The name it has now is no new name. */
export function nameProblem(name: string, current: string | null): string | null {
  const given = name.trim();
  if (given === '') return 'Give the group a name.';
  if ([...given].length > NAME_MAX) return `A name can have up to ${NAME_MAX} characters.`;
  return given === current ? 'The group has this name already.' : null;
}

export interface GroupPerson {
  readonly userId: string;
  /** Null: this device does not know it yet. */
  readonly name: string | null;
  readonly isContact: boolean;
  readonly isInvited: boolean;
}

export interface GroupPeople {
  /** Without me. The maker first, then by name. */
  readonly others: readonly GroupPerson[];
  /** Invited people whose name nobody has told this device. */
  readonly unnamedInvited: number;
  /** Everyone, also me and those who were invited. */
  readonly count: number;
  readonly isMadeByMe: boolean;
  readonly makerName: string | null;
  readonly hasMakerLeft: boolean;
}

type Members = Pick<Conversation, 'creatorId' | 'joinedIds' | 'invitedIds'>;
export type NameOf = (userId: string) => string | null;

export function peopleIn(
  { creatorId, joinedIds, invitedIds }: Members,
  me: string,
  nameOf: NameOf,
  contactIds: ReadonlySet<string>,
): GroupPeople {
  const person = (userId: string, isInvited: boolean): GroupPerson => ({
    ...{ userId, isInvited },
    name: nameOf(userId),
    isContact: contactIds.has(userId),
  });
  const rank = (p: GroupPerson): number => (p.userId === creatorId ? 0 : p.name === null ? 2 : 1);
  const all = [
    ...joinedIds.filter((id) => id !== me).map((id) => person(id, false)),
    ...invitedIds.map((id) => person(id, true)),
  ];
  const others = all
    .filter((p) => !p.isInvited || p.name !== null)
    .sort((a, b) => rank(a) - rank(b) || (a.name ?? '').localeCompare(b.name ?? ''));
  return {
    others,
    unnamedInvited: all.length - others.length,
    count: joinedIds.length + invitedIds.length,
    isMadeByMe: creatorId === me,
    makerName: nameOf(creatorId),
    hasMakerLeft: !joinedIds.includes(creatorId),
  };
}

/**
 * Nobody else is there, or only one person who is no contact: the server then refuses every message.
 * `contactIds` is null while the contacts are not known.
 */
export function cannotWrite(
  {
    kind,
    isInvitation,
    joinedIds,
    invitedIds,
  }: Members & Pick<Conversation, 'kind' | 'isInvitation'>,
  me: string,
  contactIds: ReadonlySet<string> | null,
): boolean {
  if (kind !== 'group' || isInvitation) return false;
  const others = joinedIds.filter((id) => id !== me);
  if (others.length === 0) return invitedIds.length === 0;
  const [last] = others;
  return contactIds !== null && others.length === 1 && last !== undefined && !contactIds.has(last);
}

/** One text for every cause, so that it gives no reason. */
export const CANNOT_WRITE =
  'You can’t write in this group right now. You can still read it or leave.';

export const peopleChosen = (count: number): string =>
  count === 0 ? '' : count === 1 ? '1 person chosen' : `${count} people chosen`;

export const invitedMore = (count: number): string =>
  count === 1 ? '1 more person is invited' : `${count} more people are invited`;

export function madeBy({ isMadeByMe, makerName, count }: GroupPeople): string {
  const people = count === 1 ? '1 person' : `${count} people`;
  if (isMadeByMe) return `Made by you · ${people}`;
  return makerName === null ? people : `Made by ${makerName} · ${people}`;
}

export const makerHasLeft = (makerName: string | null): string =>
  `${makerName ?? 'Someone'} made this group and has left. Nobody can remove people now. You can leave, or make a new group.`;
