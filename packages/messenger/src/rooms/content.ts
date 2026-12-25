import type { OutgoingContent, Reaction } from '../contract.js';

/**
 * What lies inside the encryption. A relation stands only here, under a name of our own: the SDK
 * copies `m.relates_to` into the part that the server can read.
 */

const ID = 'my.dayflow.id';
const RELATION = 'my.dayflow.relation';
export const MESSAGE_TYPE = 'm.room.message';

export const REACTIONS: readonly Reaction[] = [
  ...(['thumbs_up', 'heart', 'laughing', 'surprised', 'sad', 'thank_you'] as const),
];

export type SentContent =
  | OutgoingContent
  | { readonly kind: 'reaction'; readonly target: string; readonly reaction: Reaction }
  /**
   * Goes out before a deletion. The server empties whatever is deleted, so without this nobody could
   * tell a deleted message from a reaction that was taken back.
   */
  | { readonly kind: 'deletion'; readonly target: string }
  | { readonly kind: 'group_name'; readonly name: string; readonly setAt: number };

/** `id` is null in what came from a client without IDs. */
export type ReadContent =
  | (SentContent & { readonly id: string | null })
  | { readonly kind: 'unsupported' | 'nothing'; readonly id: string | null };

export interface WireContent {
  readonly msgtype: string;
  readonly body: string;
  readonly [key: string]: unknown;
}

/** The ID of a message, which is also its transaction ID. */
export const newMessageId = (): string => crypto.randomUUID().replaceAll('-', '');

export function writeContent(id: string, content: SentContent): WireContent {
  const relation = (value: object) => ({ [RELATION]: value });
  switch (content.kind) {
    case 'text':
      return {
        ...{ msgtype: 'm.text', body: content.text, [ID]: id },
        ...(content.replyTo === undefined
          ? {}
          : relation({ kind: 'reply', event_id: content.replyTo })),
      };
    case 'edit':
      return {
        ...{ msgtype: 'm.text', body: content.text, [ID]: id },
        ...relation({ kind: 'edit', event_id: content.target }),
      };
    case 'reaction':
      return {
        ...{ msgtype: 'my.dayflow.reaction', body: '', [ID]: id },
        ...relation({ kind: 'reaction', event_id: content.target, reaction: content.reaction }),
      };
    case 'deletion':
      return {
        ...{ msgtype: 'my.dayflow.deletion', body: '', [ID]: id },
        ...relation({ kind: 'deletion', event_id: content.target }),
      };
    case 'group_name':
      return {
        ...{ msgtype: 'my.dayflow.group_name', body: '', [ID]: id },
        ...{ name: content.name, set_at: content.setAt },
      };
  }
}

type Fields = Readonly<Record<string, unknown>>;
const fieldsOf = (value: unknown): Fields | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Fields) : null;
const isEventId = (value: unknown): value is string =>
  typeof value === 'string' && /^\$[\x21-\x7e]{1,254}$/.test(value);
const isReaction = (value: unknown): value is Reaction =>
  REACTIONS.some((reaction) => reaction === value);

const GROUP_NAME_MAX = 100;

/** Never throws: whoever is in the chat can send anything. */
export function readContent(type: string, content: unknown): ReadContent {
  const fields = fieldsOf(content);
  const given = fields?.[ID];
  const id = typeof given === 'string' && /^[0-9a-f]{32}$/.test(given) ? given : null;
  const unsupported = { kind: 'unsupported', id } as const;
  const nothing = { kind: 'nothing', id } as const;
  if (type !== MESSAGE_TYPE || fields === null) return unsupported;

  const relation = fieldsOf(fields[RELATION]);
  const target = isEventId(relation?.['event_id']) ? relation['event_id'] : null;
  const isRelated = (kind: string): boolean => relation?.['kind'] === kind;

  switch (fields['msgtype']) {
    case 'm.text': {
      const text = fields['body'];
      if (typeof text !== 'string' || 'm.relates_to' in fields) return unsupported;
      if (!(RELATION in fields)) return { kind: 'text', id, text };
      if (target === null) return unsupported;
      if (isRelated('reply')) return { kind: 'text', id, text, replyTo: target };
      return isRelated('edit') ? { kind: 'edit', id, text, target } : unsupported;
    }
    case 'my.dayflow.reaction': {
      const reaction = relation?.['reaction'];
      if (target === null || !isRelated('reaction') || !isReaction(reaction)) return nothing;
      return { kind: 'reaction', id, target, reaction };
    }
    case 'my.dayflow.deletion':
      return target === null || !isRelated('deletion') ? nothing : { kind: 'deletion', id, target };
    case 'my.dayflow.group_name': {
      const { name, set_at: setAt } = fields;
      if (typeof name !== 'string' || typeof setAt !== 'number' || !Number.isFinite(setAt)) {
        return nothing;
      }
      const shown = [...name.trim()].slice(0, GROUP_NAME_MAX).join('');
      return shown === '' ? nothing : { kind: 'group_name', id, name: shown, setAt };
    }
    default:
      return unsupported;
  }
}
