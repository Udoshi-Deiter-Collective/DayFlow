import type { RelayClient } from '../../api/relayClient';
import { type Answer, asking, codeOf, field } from '../messengerApi';

/**
 * Everything the relay offers for people: contacts, invites, blocks and reports. An answer that does
 * not look as agreed counts as none.
 */

export type InviteKind = 'link' | 'code';
export interface Invite {
  readonly id: string;
  readonly kind: InviteKind;
  readonly expiresAt: string;
}
export interface Contact {
  readonly id: string;
  readonly status: 'requested' | 'accepted';
  readonly isMineToAnswer: boolean;
  readonly displayName: string;
  /** Null until both have agreed. */
  readonly userId: string | null;
  readonly updatedAt: string;
}
export interface Block {
  readonly id: string;
  readonly displayName: string | null;
  readonly userId: string | null;
  readonly createdAt: string;
}
export type BlockTarget = { readonly contactId: string } | { readonly userId: string };
export type MadeInvite =
  | { readonly kind: 'made'; readonly invite: Invite; readonly token: string }
  | { readonly kind: 'refused' | 'failed' };
/** `refused` never says why: the screen could not keep it to itself (T-04-14). */
export type Redeemed =
  { readonly kind: 'sent'; readonly contactId: string } | { readonly kind: 'refused' | 'failed' };
export type SentReport = 'sent' | 'too_large' | 'limit' | 'failed';

export interface ContactsApi {
  /** Null: no answer. The same for the other lists. */
  contacts(): Promise<readonly Contact[] | null>;
  invites(): Promise<readonly Invite[] | null>;
  /** The name that others see. */
  myName(): Promise<string | null>;
  makeInvite(kind: InviteKind): Promise<MadeInvite>;
  cancelInvite(id: string): Promise<boolean>;
  redeem(token: string): Promise<Redeemed>;
  accept(id: string): Promise<boolean>;
  decline(id: string): Promise<boolean>;
  /** Also withdraws a request of one's own. */
  remove(id: string): Promise<boolean>;
  blocks(): Promise<readonly Block[] | null>;
  block(target: BlockTarget): Promise<boolean>;
  unblock(id: string): Promise<boolean>;
  /** Exactly these bytes. */
  sendReport(bytes: Uint8Array): Promise<SentReport>;
}

const BASE = '/v1/messenger';
const isText = (value: unknown): value is string => typeof value === 'string';
const isTextOrNull = (value: unknown): value is string | null => value === null || isText(value);

function isInvite(value: unknown): value is Invite {
  const kind = field(value, 'kind');
  return (
    isText(field(value, 'id')) &&
    (kind === 'link' || kind === 'code') &&
    isText(field(value, 'expiresAt'))
  );
}
function isContact(value: unknown): value is Contact {
  const status = field(value, 'status');
  return (
    isText(field(value, 'id')) &&
    (status === 'requested' || status === 'accepted') &&
    typeof field(value, 'isMineToAnswer') === 'boolean' &&
    isText(field(value, 'displayName')) &&
    isTextOrNull(field(value, 'userId')) &&
    isText(field(value, 'updatedAt'))
  );
}
const isBlock = (value: unknown): value is Block =>
  isText(field(value, 'id')) &&
  isTextOrNull(field(value, 'displayName')) &&
  isTextOrNull(field(value, 'userId')) &&
  isText(field(value, 'createdAt'));

function listIn<T>(
  answer: Answer | null,
  name: string,
  isOne: (value: unknown) => value is T,
): readonly T[] | null {
  const list = answer?.status === 200 ? field(answer.body, name) : undefined;
  return Array.isArray(list) && list.every(isOne) ? list : null;
}
/** The relay has said no. Anything else is an outage. */
const isRefusal = (answer: Answer | null): boolean =>
  answer !== null && [400, 403, 429].includes(answer.status);

export function createContactsApi(client: RelayClient): ContactsApi {
  const ask = asking(client);
  const did = async (method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<boolean> =>
    (await ask(`${BASE}${path}`, { method, ...(body === undefined ? {} : { body }) }))?.status ===
    200;
  return {
    contacts: async () => listIn(await ask(`${BASE}/contacts`), 'contacts', isContact),
    invites: async () => listIn(await ask(`${BASE}/invites`), 'invites', isInvite),
    myName: async () => {
      const name = field((await ask(`${BASE}/profile`))?.body, 'displayName');
      return isText(name) ? name : null;
    },
    makeInvite: async (kind) => {
      const answer = await ask(`${BASE}/invites`, { method: 'POST', body: { kind } });
      const token = field(answer?.body, 'token');
      if (answer?.status === 200 && isInvite(answer.body) && isText(token)) {
        const { id, expiresAt } = answer.body;
        return { kind: 'made', invite: { id, kind, expiresAt }, token };
      }
      return { kind: isRefusal(answer) ? 'refused' : 'failed' };
    },
    cancelInvite: (id) => did('DELETE', `/invites/${encodeURIComponent(id)}`),
    redeem: async (token) => {
      const answer = await ask(`${BASE}/invites/redeem`, { method: 'POST', body: { token } });
      const contactId = field(answer?.body, 'contactId');
      if (answer?.status === 200 && isText(contactId)) return { kind: 'sent', contactId };
      return { kind: isRefusal(answer) ? 'refused' : 'failed' };
    },
    accept: (id) => did('POST', `/contacts/${encodeURIComponent(id)}/accept`),
    decline: (id) => did('POST', `/contacts/${encodeURIComponent(id)}/decline`),
    remove: (id) => did('DELETE', `/contacts/${encodeURIComponent(id)}`),
    blocks: async () => listIn(await ask(`${BASE}/blocks`), 'blocks', isBlock),
    block: (target) => did('POST', '/blocks', target),
    unblock: (id) => did('DELETE', `/blocks/${encodeURIComponent(id)}`),
    sendReport: async (bytes) => {
      const answer = await ask(`${BASE}/reports`, { method: 'POST', body: bytes });
      if (answer?.status === 200) return 'sent';
      if (codeOf(answer?.body) === 'MESSENGER_REPORT_TOO_LARGE') return 'too_large';
      return answer?.status === 429 ? 'limit' : 'failed';
    },
  };
}
