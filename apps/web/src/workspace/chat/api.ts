import { RelayApiError, relayClient } from '../api/relayClient';

export interface Person {
  readonly id: string;
  readonly name: string;
  readonly online: boolean;
}

export interface ChatFile {
  readonly id: string;
  readonly name: string;
  readonly mime: string;
  readonly size: number;
  readonly url: string;
  /** Sealed before it was sent: there is no address to open, only bytes and this key to them. */
  readonly sealed?: { readonly key: string; readonly chunk: number };
}

export interface Message {
  readonly id: number;
  readonly roomId: string;
  readonly senderId: string;
  readonly kind: 'text' | 'file' | 'call' | 'invite';
  readonly text: string;
  readonly noPreview: boolean;
  readonly reactions: readonly { readonly emoji: string; readonly by: readonly string[] }[];
  readonly file: ChatFile | null;
  readonly clientId: string | null;
  readonly at: string;
  /** Set only here, for what this browser saw arrive encrypted. */
  readonly isEncrypted?: boolean;
}

/** A message from the relay was not encrypted, whatever it says of itself. */
export function unproven({ isEncrypted: _claimed, ...message }: Message): Message {
  return message;
}

export const REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '🔥'] as const;

export interface LinkPreview {
  readonly url: string;
  readonly domain: string;
  readonly title: string | null;
  readonly description: string | null;
}

export interface Room {
  readonly id: string;
  readonly isGroup: boolean;
  readonly title: string | null;
  readonly members: readonly string[];
  readonly unread: number;
  readonly lastAt: string;
  readonly last: Message | null;
  /** The Matrix room that carries its words, once there is one. */
  readonly matrixRoomId?: string;
  readonly encrypted?: boolean;
}

export interface CallInfo {
  readonly roomId: string;
  readonly video: boolean;
  readonly by: string;
  readonly byName: string;
  readonly answered: boolean;
}

export interface Directory {
  readonly me: string;
  readonly people: readonly Person[];
  readonly calls: boolean;
  readonly pushKey: string | null;
  readonly maxFileBytes: number;
  /** Words and reactions go over Matrix. Absent: over the relay. */
  readonly transport?: 'matrix';
  readonly encryption?: boolean;
}

export type ServerEvent =
  | { type: 'hello'; online: string[]; calls: CallInfo[] }
  | { type: 'presence'; id: string; online: boolean }
  | { type: 'message'; message: Message }
  | { type: 'reaction'; message: Message }
  | { type: 'rooms' }
  | { type: 'read'; roomId: string }
  | { type: 'call'; call: CallInfo; ring: boolean }
  | { type: 'call-ended'; roomId: string; declined: boolean }
  | { type: 'call-dismissed'; roomId: string };

const room = (id: string): string => `/v1/chat/rooms/${encodeURIComponent(id)}`;

export const chatApi = {
  directory: () => relayClient.get<Directory>('/v1/chat/people'),
  rooms: () => relayClient.get<{ rooms: Room[] }>('/v1/chat/rooms'),
  createRoom: (members: readonly string[], title?: string) =>
    relayClient.post<{ room: Room }>('/v1/chat/rooms', { members, ...(title ? { title } : {}) }),
  addMembers: (roomId: string, members: readonly string[]) =>
    relayClient.post(`${room(roomId)}/members`, { members }),
  messages: (roomId: string, before?: number) =>
    relayClient.get<{ messages: Message[] }>(
      `${room(roomId)}/messages${before ? `?before=${before}` : ''}`,
    ),
  send: (roomId: string, text: string, clientId: string, noPreview = false) =>
    relayClient.post<{ message: Message }>(`${room(roomId)}/messages`, {
      text,
      clientId,
      ...(noPreview ? { noPreview } : {}),
    }),
  react: (roomId: string, messageId: number, emoji: string) =>
    relayClient.post<{ message: Message }>(`${room(roomId)}/messages/${messageId}/reactions`, {
      emoji,
    }),
  inviteCard: (roomId: string, title: string, video: boolean, clientId: string) =>
    relayClient.post<{ message: Message }>(`${room(roomId)}/invite-card`, {
      title,
      video,
      clientId,
    }),
  shared: (roomId: string) =>
    relayClient.get<{ files: Message[]; links: Message[] }>(`${room(roomId)}/shared`),
  preview: (url: string) =>
    relayClient.get<{ preview: LinkPreview | null }>(
      `/v1/chat/preview?${new URLSearchParams({ url })}`,
    ),
  read: (roomId: string, id: number) => relayClient.post(`${room(roomId)}/read`, { id }),
  joinCall: (roomId: string, video: boolean) =>
    relayClient.post<{ url: string; token: string; video: boolean }>(`${room(roomId)}/call`, {
      video,
    }),
  leaveCall: (roomId: string) => relayClient.post(`${room(roomId)}/call/leave`, {}),
  declineCall: (roomId: string) => relayClient.post(`${room(roomId)}/call/decline`, {}),
  inviteToCall: (roomId: string, accountId: string) =>
    relayClient.post(`${room(roomId)}/call/invite`, { accountId }),
  savePush: (endpoint: string) => relayClient.put('/v1/chat/push', { endpoint }),
  setMatrixRoom: (roomId: string, matrixRoomId: string, encrypted = false) =>
    relayClient.put<{ matrixRoomId: string }>(`${room(roomId)}/matrix`, {
      matrixRoomId,
      ...(encrypted && { encrypted }),
    }),
  notify: (roomId: string) => relayClient.post(`${room(roomId)}/notify`, {}),
};

/** An upload says how far it is, which `fetch` cannot. */
function send<T>(
  url: string,
  body: Blob,
  type: string,
  token: () => string | null,
  onProgress: (share: number) => void,
): Promise<T> {
  const attempt = (): Promise<T> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.setRequestHeader('Authorization', `Bearer ${token() ?? ''}`);
      xhr.setRequestHeader('Content-Type', type);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded / e.total);
      };
      xhr.onload = () => {
        if (xhr.status === 200) return resolve(JSON.parse(xhr.responseText) as T);
        const code = xhr.status === 401 ? 'UNAUTHORIZED' : 'UPLOAD_FAILED';
        const why =
          xhr.status === 413
            ? 'That file is too large.'
            : xhr.status === 409
              ? 'This chat has just been encrypted. Send the file again.'
              : 'The file was not sent.';
        reject(new RelayApiError(xhr.status, code, why));
      };
      xhr.onerror = () => reject(new RelayApiError(0, 'OFFLINE', 'The file was not sent.'));
      xhr.send(body);
    });
  return attempt().catch(async (error: unknown) => {
    if (!(error instanceof RelayApiError) || error.status !== 401) throw error;
    // Any call through the client renews the sign-in.
    await chatApi.rooms();
    return attempt();
  });
}

export async function upload(
  roomId: string,
  file: File,
  clientId: string,
  token: () => string | null,
  onProgress: (share: number) => void,
): Promise<Message> {
  const query = new URLSearchParams({ name: file.name || 'file', clientId });
  const { message } = await send<{ message: Message }>(
    `${room(roomId)}/files?${query}`,
    file,
    file.type || 'application/octet-stream',
    token,
    onProgress,
  );
  return message;
}

/** Bytes that were sealed here. The relay is told nothing else about them. */
export const uploadSealed = (
  roomId: string,
  sealed: Blob,
  token: () => string | null,
  onProgress: (share: number) => void,
): Promise<{ id: string }> =>
  send(`${room(roomId)}/sealed`, sealed, 'application/octet-stream', token, onProgress);
