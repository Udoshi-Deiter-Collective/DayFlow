/** Where messages are kept and sent: the relay, or Matrix with the relay beside it. */

import { chatApi, type Message, type Room, unproven } from './api';
import type { SealedRef } from './crypto/sealed';
import { forgetMatrixKeys } from './matrix/storage';

export const PAGE = 50;

export interface Page {
  readonly messages: readonly Message[];
  readonly hasMore: boolean;
}

/**
 * Where this browser stands with encrypted messages from before: it holds them and a recovery key is
 * saved or not, or it needs that key, or only another browser holds them.
 */
export type KeyStatus = 'saved' | 'unsaved' | 'locked' | 'elsewhere';

export interface Approval {
  readonly stage: 'waiting' | 'asked' | 'compare' | 'approved' | 'failed';
  /** This browser is the one that asks to be approved. */
  readonly isMine: boolean;
  readonly emojis?: readonly (readonly [string, string])[];
}

export type ApprovalStep = 'ask' | 'accept' | 'match' | 'differ' | 'cancel';

export interface MessageTransport {
  /** Approving one browser of an account from another. */
  approve(step: ApprovalStep): Promise<void>;
  /** Null where nothing is encrypted. */
  keyStatus(): Promise<KeyStatus | null>;
  saveRecoveryKey(): Promise<string>;
  /** A new backup, when neither the keys nor the recovery key are left. */
  startAgain(): Promise<void>;
  /** False: that is not the recovery key. */
  unlock(recoveryKey: string): Promise<boolean>;
  rooms(): Promise<Room[]>;
  createRoom(members: readonly string[], title?: string): Promise<Room>;
  /** The newest messages, or those before `before`. */
  messages(roomId: string, before?: number): Promise<Page>;
  send(roomId: string, text: string, clientId: string, noPreview: boolean): Promise<Message>;
  react(roomId: string, messageId: number, emoji: string): Promise<Message>;
  /** Whether a file for this chat has to be sealed before it is uploaded. */
  seals(roomId: string): Promise<boolean>;
  /** Tells an encrypted chat of a file whose sealed bytes are uploaded. */
  sendSealed(roomId: string, file: SealedRef, clientId: string): Promise<Message>;
  /** Everything up to `upTo` has been seen. */
  read(roomId: string, upTo: number): Promise<void>;
  shared(roomId: string): Promise<{ files: Message[]; links: Message[] }>;
  membersAdded(roomId: string): Promise<void>;
  /** A message that the relay told of, numbered as this transport numbers. */
  fromRelay(message: Message): Message;
  dispose(): void;
}

export const relayTransport: MessageTransport = {
  keyStatus: async () => null,
  approve: () => Promise.reject(new Error('Nothing is encrypted')),
  seals: async () => false,
  sendSealed: () => Promise.reject(new Error('This chat is encrypted and can’t be reached.')),
  saveRecoveryKey: () => Promise.reject(new Error('Nothing is encrypted')),
  unlock: async () => false,
  startAgain: () => Promise.reject(new Error('Nothing is encrypted')),
  rooms: async () => (await chatApi.rooms()).rooms,
  createRoom: async (members, title) => (await chatApi.createRoom(members, title)).room,
  async messages(roomId, before) {
    const messages = (await chatApi.messages(roomId, before)).messages.map(unproven);
    return { messages, hasMore: messages.length === PAGE };
  },
  send: async (roomId, text, clientId, noPreview) =>
    unproven((await chatApi.send(roomId, text, clientId, noPreview)).message),
  react: async (roomId, messageId, emoji) =>
    unproven((await chatApi.react(roomId, messageId, emoji)).message),
  async read(roomId, upTo) {
    await chatApi.read(roomId, upTo);
  },
  async shared(roomId) {
    const { files, links } = await chatApi.shared(roomId);
    return { files: files.map(unproven), links: links.map(unproven) };
  },
  membersAdded: async () => undefined,
  fromRelay: unproven,
  dispose: () => undefined,
};

const SESSION_PREFIX = 'df.chat.matrix.';

export const sessionKey = (accountId: string): string => `${SESSION_PREFIX}${accountId}`;

/** On signing out: no Matrix token stays in the browser. The relay ends the session itself. */
export function forgetMatrixSessions(): void {
  void forgetMatrixKeys().catch(() => undefined);
  for (const key of Object.keys(globalThis.localStorage ?? {})) {
    if (key.startsWith(SESSION_PREFIX)) localStorage.removeItem(key);
  }
}
