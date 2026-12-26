import { fileView } from '../chat/files.js';
import type { Delivery, Quote, TimelineBody, TimelineItem } from '../contract.js';
import { REACTIONS, type ReadContent } from './content.js';

/**
 * Puts edits, reactions, replies and deletions to their messages. Whoever is in a chat can send any
 * relation, so each is checked here: only the author of a message can change it.
 */

type Unread = {
  readonly kind: 'waiting_for_key' | 'unreadable' | 'unprotected' | 'removed';
};
type Membership = { readonly kind: 'joined' | 'left'; readonly userId: string };

type MissedCall = { readonly kind: 'missed_call'; readonly video: boolean };

/** One event, or one message that waits on this device. */
export interface Received {
  /** Null while the server does not have it. */
  readonly eventId: string | null;
  readonly senderId: string;
  readonly at: number;
  /** Its place in the server's order. What waits here comes after everything else. */
  readonly position: number;
  /** `removed`: the server has emptied it, and nothing tells what it was. */
  readonly content: ReadContent | Unread | Membership | MissedCall;
  readonly delivery: Delivery | null;
}

export interface JoinUpOptions {
  readonly me: string;
  /** How far others have read. Empty while read marks are off. */
  readonly reads?: readonly { readonly userId: string; readonly position: number }[];
  /** Who wrote messages that are not loaded, by event ID, as far as the server has said. */
  readonly senders?: ReadonlyMap<string, string>;
}

export interface GroupName {
  readonly name: string;
  readonly setAt: number;
}

export interface Joined {
  readonly items: readonly TimelineItem[];
  readonly name: GroupName | null;
}

const idOf = ({ content }: Received): string | null => ('id' in content ? content.id : null);
const isRemoved = ({ content }: Received): boolean => content.kind === 'removed';

/** One entry for each message, and under which other event IDs it arrived. */
interface Sorted {
  readonly all: readonly Received[];
  /** By event ID. A copy leads to the message that stays. */
  readonly byEventId: ReadonlyMap<string, Received>;
}

function sort(received: readonly Received[]): Sorted {
  const all: Received[] = [];
  const firsts = new Map<string, Received>();
  const byEventId = new Map<string, Received>();
  for (const event of [...received].sort((a, b) => a.position - b.position)) {
    const id = idOf(event);
    const first = id === null ? undefined : firsts.get(`${event.senderId} ${id}`);
    if (first === undefined) {
      all.push(event);
      if (id !== null) firsts.set(`${event.senderId} ${id}`, event);
    }
    if (event.eventId !== null) byEventId.set(event.eventId, first ?? event);
  }
  return { all, byEventId };
}

/** The newest name. A time that lies ahead of the server's counts as the server's. */
export function newestName(received: readonly Received[]): GroupName | null {
  const names = received.flatMap(({ content, at, position }) =>
    content.kind === 'group_name'
      ? [{ name: content.name, setAt: Math.min(content.setAt, at), position }]
      : [],
  );
  const newest = names.reduce<(typeof names)[number] | null>(
    (best, next) =>
      best === null ||
      next.setAt > best.setAt ||
      (next.setAt === best.setAt && next.position > best.position)
        ? next
        : best,
    null,
  );
  return newest === null ? null : { name: newest.name, setAt: newest.setAt };
}

/** Which events say that a name changed. The first name, and repeats of one, say nothing. */
function renames(all: readonly Received[]): ReadonlyMap<Received, string> {
  const lines = new Map<Received, string>();
  let current: GroupName | null = null;
  for (const event of all) {
    if (event.content.kind !== 'group_name') continue;
    const { name } = event.content;
    const setAt = Math.min(event.content.setAt, event.at);
    // Of two names of the same moment the later one counts, as in `newestName`.
    if (current !== null && setAt < current.setAt) continue;
    if (current !== null && current.name !== name) lines.set(event, name);
    current = { name, setAt };
  }
  return lines;
}

export function joinUp(
  received: readonly Received[],
  { me, reads = [], senders }: JoinUpOptions,
): Joined {
  const { all, byEventId } = sort(received);
  const targetOf = (event: Received): Received | undefined =>
    'target' in event.content ? byEventId.get(event.content.target) : undefined;

  const edits = new Map<Received, Received>();
  const reactions = new Map<Received, Map<string, Set<string>>>();
  const announced = new Set<Received>();
  for (const event of all) {
    const target = targetOf(event);
    if (target === undefined) continue;
    const isAuthor = target.senderId === event.senderId;
    if (event.content.kind === 'edit' && isAuthor && target.content.kind === 'text') {
      edits.set(target, event); // in the server's order, so the last one stays
    } else if (event.content.kind === 'deletion' && isAuthor) {
      announced.add(target);
    } else if (event.content.kind === 'reaction') {
      const ofTarget = reactions.get(target) ?? new Map<string, Set<string>>();
      const people = ofTarget.get(event.content.reaction) ?? new Set<string>();
      reactions.set(target, ofTarget.set(event.content.reaction, people.add(event.senderId)));
    }
  }

  const textOf = (event: Received): string | null => {
    const { content } = edits.get(event) ?? event;
    return content.kind === 'text' || content.kind === 'edit' ? content.text : null;
  };
  const renamed = renames(all);
  const bodyOf = (event: Received): TimelineBody | null => {
    const { content } = event;
    switch (content.kind) {
      case 'text':
        return { kind: 'text', text: textOf(event) ?? '' };
      case 'file': {
        const { name, size, text, type } = content;
        const view = fileView({ name, statedType: type, sentAt: event.at });
        return { kind: 'file', name, size, ...view, text };
      }
      case 'removed':
        return announced.has(event) ? { kind: 'deleted' } : null;
      case 'group_name': {
        const name = renamed.get(event);
        return name === undefined ? null : { kind: 'renamed', name };
      }
      case 'missed_call':
        return { kind: 'missed_call', video: content.video };
      case 'joined':
      case 'left':
        return { kind: content.kind, userId: content.userId };
      case 'waiting_for_key':
      case 'unreadable':
      case 'unprotected':
      case 'unsupported':
        return { kind: content.kind };
      default:
        return null;
    }
  };
  const quoteOf = ({ content }: Received): Quote | null => {
    if (content.kind !== 'text' && content.kind !== 'file') return null;
    if (content.replyTo === undefined) return null;
    const target = byEventId.get(content.replyTo);
    return {
      eventId: content.replyTo,
      senderId: target?.senderId ?? senders?.get(content.replyTo) ?? null,
      text: target === undefined ? null : textOf(target),
      ...(target?.content.kind === 'file' ? { fileName: target.content.name } : {}),
    };
  };
  const itemOf = (event: Received, body: TimelineBody): TimelineItem => {
    const { eventId, senderId, at, position } = event;
    const isMine = senderId === me;
    const canHaveMore = body.kind !== 'deleted' && !('userId' in body);
    const people = canHaveMore ? reactions.get(event) : undefined;
    return {
      key: (isMine ? idOf(event) : null) ?? eventId ?? '',
      eventId,
      senderId,
      isMine,
      sentAt: at,
      body,
      delivery: isMine && canHaveMore ? (edits.get(event) ?? event).delivery : null,
      replyTo: quoteOf(event),
      isEdited: edits.has(event),
      readBy:
        isMine && canHaveMore
          ? reads.filter((r) => r.position >= position && r.userId !== me).map((r) => r.userId)
          : [],
      reactions: REACTIONS.flatMap((reaction) => {
        const userIds = [...(people?.get(reaction) ?? [])];
        return userIds.length === 0 ? [] : [{ reaction, userIds }];
      }),
    };
  };

  return {
    items: all.flatMap((event) => {
      const body = bodyOf(event);
      return body === null ? [] : [itemOf(event, body)];
    }),
    name: newestName(all),
  };
}

/** Everything of mine that hangs on one message. */
export interface Trail {
  /** Copies of a message that arrived twice, and its edits. The message itself is not among them. */
  readonly rest: readonly string[];
  readonly isMine: boolean;
  readonly isRemoved: boolean;
  readonly isAnnounced: boolean;
  readonly reactions: readonly { readonly reaction: string; readonly eventId: string }[];
}

/** Null: the message is not loaded. */
export function trailOf(received: readonly Received[], me: string, eventId: string): Trail | null {
  const { byEventId } = sort(received);
  const target = byEventId.get(eventId);
  if (target === undefined) return null;
  const own = received.filter((event) => event.senderId === me && !isRemoved(event));
  const id = idOf(target);
  const related = own.filter(
    ({ content }) => 'target' in content && byEventId.get(content.target) === target,
  );
  const isCopy = (event: Received): boolean => id !== null && idOf(event) === id;
  const rest = [...own.filter(isCopy), ...related.filter((e) => e.content.kind === 'edit')];
  return {
    rest: rest.flatMap((e) => (e.eventId === null || e.eventId === eventId ? [] : [e.eventId])),
    isMine: target.senderId === me,
    isRemoved: isRemoved(target),
    isAnnounced: related.some((e) => e.content.kind === 'deletion'),
    reactions: related.flatMap(({ content, eventId: own }) =>
      content.kind === 'reaction' && own !== null
        ? [{ reaction: content.reaction, eventId: own }]
        : [],
    ),
  };
}
