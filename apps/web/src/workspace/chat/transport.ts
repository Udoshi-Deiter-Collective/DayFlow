/** Where messages are kept and sent: the relay, or Matrix with the relay beside it. */

import { chatApi, type Message, type Room } from './api';

export const PAGE = 50;

export interface Page {
  readonly messages: readonly Message[];
  readonly hasMore: boolean;
}

export interface MessageTransport {
  rooms(): Promise<Room[]>;
  createRoom(members: readonly string[], title?: string): Promise<Room>;
  /** The newest messages, or those before `before`. */
  messages(roomId: string, before?: number): Promise<Page>;
  send(roomId: string, text: string, clientId: string, noPreview: boolean): Promise<Message>;
  react(roomId: string, messageId: number, emoji: string): Promise<Message>;
  /** Everything up to `upTo` has been seen. */
  read(roomId: string, upTo: number): Promise<void>;
  shared(roomId: string): Promise<{ files: Message[]; links: Message[] }>;
  membersAdded(roomId: string): Promise<void>;
  /** A message that the relay told of, numbered as this transport numbers. */
  fromRelay(message: Message): Message;
  dispose(): void;
}

export const relayTransport: MessageTransport = {
  rooms: async () => (await chatApi.rooms()).rooms,
  createRoom: async (members, title) => (await chatApi.createRoom(members, title)).room,
  async messages(roomId, before) {
    const { messages } = await chatApi.messages(roomId, before);
    return { messages, hasMore: messages.length === PAGE };
  },
  send: async (roomId, text, clientId, noPreview) =>
    (await chatApi.send(roomId, text, clientId, noPreview)).message,
  react: async (roomId, messageId, emoji) =>
    (await chatApi.react(roomId, messageId, emoji)).message,
  async read(roomId, upTo) {
    await chatApi.read(roomId, upTo);
  },
  shared: (roomId) => chatApi.shared(roomId),
  membersAdded: async () => undefined,
  fromRelay: (message) => message,
  dispose: () => undefined,
};

const SESSION_PREFIX = 'df.chat.matrix.';

export const sessionKey = (accountId: string): string => `${SESSION_PREFIX}${accountId}`;

/** On signing out: no Matrix token stays in the browser. The relay ends the session itself. */
export function forgetMatrixSessions(): void {
  for (const key of Object.keys(globalThis.localStorage ?? {})) {
    if (key.startsWith(SESSION_PREFIX)) localStorage.removeItem(key);
  }
}
