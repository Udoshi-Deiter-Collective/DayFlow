import 'fake-indexeddb/auto';
import { createClient, type MatrixClient, MatrixScheduler, MemoryStore } from 'matrix-js-sdk';
import { silentLogger } from '../session/silent-loggers.js';

/** A homeserver as far as conversations need one, with the real SDK and its real encryption. */

export const ANN = '@ann:test';
export const BEN = '@ben:test';

interface ServerEvent {
  readonly type: string;
  readonly sender: string;
  readonly content: object;
  readonly state_key?: string;
  readonly unsigned?: object;
}
export type Answer = Response | 'lost' | 'offline' | null;

export interface FakeHomeserver {
  readonly matrix: MatrixClient;
  /** Every write: method, path after `/v3/`, body. */
  readonly writes: { readonly path: string; readonly body: unknown }[];
  /** Decides the answer to a write. `lost`: it is done, but nobody hears of it. */
  answer: (path: string) => Answer;
  /** Puts an event into a room. Answers with its ID. */
  add(roomId: string, event: ServerEvent): string;
  addRoom(roomId: string, kind: 'direct' | 'group', members: readonly string[]): void;
  member(roomId: string, userId: string, membership: string, by: string): void;
  /** Ends every waiting `/sync`, and refuses all others until `isOnline` is true again. */
  isOnline: boolean;
}

export async function startHomeserver(): Promise<FakeHomeserver> {
  const rooms = new Map<string, object[]>();
  let news = new Map<string, object[]>();
  let accountData = new Map<string, object[]>();
  const memberships = new Map<string, { readonly membership: string; readonly by: string }>();
  let count = 0;
  const wake = new Set<() => void>();
  const writes: FakeHomeserver['writes'] = [];
  const done = new Map<string, string>();

  const fetchFn = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/_matrix/client/', '').replace('v3/', '');
    const method = init?.method ?? 'GET';
    if (!server.isOnline) throw new TypeError('offline');
    if (path === 'versions') return Response.json({ versions: ['v1.11'] });
    if (path === 'sync') {
      if (news.size + accountData.size === 0) {
        await new Promise<void>((resolve, reject) => {
          wake.add(resolve);
          setTimeout(resolve, 50);
          init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
        });
      }
      if (!server.isOnline) throw new TypeError('offline');
      const [events, data] = [news, accountData];
      [news, accountData] = [new Map(), new Map()];
      const join = Object.fromEntries(
        [...new Set([...events.keys(), ...data.keys()])].map((id) => [
          id,
          {
            timeline: { events: events.get(id) ?? [], limited: false },
            account_data: { events: data.get(id) ?? [] },
          },
        ]),
      );
      return Response.json({ next_batch: `s${++count}`, rooms: { join } });
    }
    if (path === 'keys/upload') {
      return Response.json({ one_time_key_counts: { signed_curve25519: 50 } });
    }
    if (path === 'keys/query') {
      const asked = JSON.parse(String(init?.body)) as { readonly device_keys: object };
      const none = Object.keys(asked.device_keys).map((userId) => [userId, {}]);
      return Response.json({ device_keys: Object.fromEntries(none) });
    }
    if (path === 'keys/claim') return Response.json({ one_time_keys: {} });
    if (path.startsWith('pushrules')) return Response.json({ global: {} });
    if (path.endsWith('/filter')) return Response.json({ filter_id: '1' });
    if (path === 'capabilities') return Response.json({ capabilities: {} });
    if (method === 'GET') return Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });

    const parts = path.split('/').map(decodeURIComponent);
    const body: unknown = JSON.parse(String(init?.body ?? '{}'));
    writes.push({ path: parts.slice(0, 4).join('/'), body });
    const answer = server.answer(path);
    if (answer === 'offline') throw new TypeError('offline');
    if (answer instanceof Response) return answer;
    const [, roomId = '', action, target = '', txn = ''] = parts;
    let id = done.get(txn);
    if (id === undefined && parts[0] === 'rooms' && (action === 'send' || action === 'redact')) {
      const isRedaction = action === 'redact';
      id = server.add(roomId, {
        type: isRedaction ? 'm.room.redaction' : target,
        sender: ANN,
        content: isRedaction ? { redacts: target } : (body as object),
        unsigned: { transaction_id: txn },
        ...(isRedaction ? { redacts: target } : {}),
      });
      done.set(txn, id);
    }
    if (action === 'rooms' && parts[4] === 'account_data') {
      accountData.set(target, [{ type: parts[5], content: body }]);
    }
    if (answer === 'lost') throw new TypeError('lost');
    return Response.json({ event_id: id, room_id: '!new:test' });
  };

  const matrix = createClient({
    ...{ baseUrl: 'https://matrix.test', userId: ANN, deviceId: 'D1', accessToken: 'token' },
    ...{ fetchFn, logger: silentLogger, disableVoip: true },
    ...{ scheduler: new MatrixScheduler(), store: new MemoryStore() },
  });
  await matrix.initRustCrypto({ useIndexedDB: false });

  const server: FakeHomeserver = {
    ...{ matrix, writes, answer: () => null, isOnline: true },
    add: (roomId, event) => {
      const event_id = `$e${++count}`;
      const full = { ...event, event_id, room_id: roomId, origin_server_ts: Date.now() };
      rooms.set(roomId, [...(rooms.get(roomId) ?? []), full]);
      news.set(roomId, [...(news.get(roomId) ?? []), full]);
      for (const resolve of [...wake]) resolve();
      wake.clear();
      return event_id;
    },
    member: (roomId, userId, membership, by) => {
      const key = `${roomId} ${userId}`;
      const before = memberships.get(key);
      memberships.set(key, { membership, by });
      const unsigned =
        before === undefined
          ? {}
          : { prev_content: { membership: before.membership }, prev_sender: before.by };
      const event = { type: 'm.room.member', state_key: userId, sender: by };
      server.add(roomId, { ...event, content: { membership }, unsigned });
    },
    addRoom: (roomId, kind, members) => {
      const [creator = ANN] = members;
      const state = (type: string, state_key: string, content: object, sender = creator) =>
        void server.add(roomId, { type, state_key, sender, content });
      state('m.room.create', '', { 'my.dayflow.room_kind': kind, room_version: '12' });
      for (const id of members) server.member(roomId, id, 'join', id);
      state('m.room.encryption', '', { algorithm: 'm.megolm.v1.aes-sha2' });
      state('m.room.history_visibility', '', { history_visibility: 'joined' });
    },
  };
  return server;
}
