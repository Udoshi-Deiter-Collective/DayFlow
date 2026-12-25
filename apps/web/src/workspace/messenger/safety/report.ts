import type { TimelineItem } from '@dayflow/messenger';
import { reportText } from '../chat/files/fileText';

/**
 * A report as the relay takes it: exactly what `JSON.stringify` writes. The preview is read from
 * those bytes and from nothing else, so that it cannot show less than is sent (T-04-20).
 */

export const CATEGORIES = {
  child_safety: 'A child is in danger or being harmed',
  threat: 'A threat or violence',
  sexual: 'Sexual messages that aren’t wanted',
  harassment: 'Insults or harassment',
  spam: 'Spam or fraud',
  other: 'Something else',
} as const;
export type ReportCategory = keyof typeof CATEGORIES;

export const MOST_MESSAGES = 50;
export const LONGEST_REASON = 1000;
const LONGEST_TEXT = 8192;

export interface ReportableMessage {
  readonly eventId: string;
  readonly senderId: string;
  readonly sentAt: number;
  readonly text: string;
}
export interface ReportDraft {
  readonly reportedUserId: string;
  readonly category: ReportCategory | null;
  readonly reason: string;
  readonly messages: readonly ReportableMessage[];
}
export type ReportProblem = 'no_topic' | 'no_reason' | 'no_messages' | 'too_many';

/** What goes over the wire. */
interface Wire {
  readonly reportedUserId: string;
  readonly category: ReportCategory;
  readonly reason: string;
  readonly messages: readonly {
    readonly eventId: string;
    readonly senderId: string;
    readonly sentAt: string;
    readonly text: string;
    readonly isShortened?: true;
  }[];
}

/** Never through the middle of a character. */
export function cutText(text: string, most: number): string {
  if (text.length <= most) return text;
  const splitsPair = /[\uD800-\uDBFF]/.test(text.charAt(most - 1));
  const hasOtherHalf = /[\uDC00-\uDFFF]/.test(text.charAt(most));
  return text.slice(0, splitsPair && hasOtherHalf ? most - 1 : most);
}

export function writeReport(
  draft: ReportDraft,
): { readonly bytes: Uint8Array } | { readonly problem: ReportProblem } {
  const { reportedUserId, category, messages } = draft;
  const reason = cutText(draft.reason.trim(), LONGEST_REASON);
  if (category === null) return { problem: 'no_topic' };
  if (reason === '') return { problem: 'no_reason' };
  if (messages.length === 0) return { problem: 'no_messages' };
  if (messages.length > MOST_MESSAGES) return { problem: 'too_many' };
  const wire: Wire = {
    ...{ reportedUserId, category, reason },
    messages: messages.map(({ eventId, senderId, sentAt, text }) => ({
      ...{ eventId, senderId },
      sentAt: new Date(sentAt).toISOString(),
      text: cutText(text, LONGEST_TEXT),
      ...(text.length > LONGEST_TEXT ? { isShortened: true as const } : {}),
    })),
  };
  return { bytes: new TextEncoder().encode(JSON.stringify(wire)) };
}

export interface Preview {
  readonly about: string;
  readonly topic: string;
  readonly reason: string;
  readonly messages: readonly {
    readonly id: string;
    readonly sender: string;
    /** ISO, as sent. */
    readonly sentAt: string;
    readonly text: string;
    readonly isShortened: boolean;
  }[];
}

export function readPreview(bytes: Uint8Array, nameOf: (userId: string) => string): Preview {
  const wire = JSON.parse(new TextDecoder().decode(bytes)) as Wire;
  return {
    about: nameOf(wire.reportedUserId),
    topic: CATEGORIES[wire.category],
    reason: wire.reason,
    messages: wire.messages.map(({ eventId, senderId, sentAt, text, isShortened }) => ({
      ...{ id: eventId, sender: nameOf(senderId), sentAt, text },
      isShortened: isShortened === true,
    })),
  };
}

/** Readable, on the server, and as the others have it: not an own edit that has not gone out. */
export const reportable = (items: readonly TimelineItem[]): readonly ReportableMessage[] =>
  items.flatMap(({ eventId, senderId, sentAt, body, isMine, delivery }) => {
    if (eventId === null || (isMine && delivery !== 'sent')) return [];
    if (body.kind === 'text') return [{ eventId, senderId, sentAt, text: body.text }];
    // A file is named. Neither the file nor anything that opens it goes into a report.
    return body.kind === 'file'
      ? [{ eventId, senderId, sentAt, text: reportText(body.name, body.text) }]
      : [];
  });

/**
 * Adds what is new and keeps the rest as it was first seen here. Whoever is being reported must not
 * be able to delete or change the evidence while the report is written.
 */
export function keepSeen(
  seen: readonly ReportableMessage[],
  now: readonly ReportableMessage[],
): readonly ReportableMessage[] {
  const known = new Set(seen.map(({ eventId }) => eventId));
  const added = now.filter(({ eventId }) => !known.has(eventId));
  return added.length === 0 ? seen : [...seen, ...added].sort((a, b) => a.sentAt - b.sentAt);
}
