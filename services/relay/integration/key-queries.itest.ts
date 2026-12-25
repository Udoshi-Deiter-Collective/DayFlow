import { setTimeout as sleep } from 'node:timers/promises';
import {
  createClient,
  EventType,
  KnownMembership,
  type MatrixClient,
  MatrixScheduler,
  MsgType,
  Preset,
  Visibility,
} from 'matrix-js-sdk';
import type { Logger } from 'matrix-js-sdk/lib/logger.js';
import { afterEach, describe, expect, it } from 'vitest';
import { type Member, useRealRelay } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { MATRIX_PROXY_URL, object } from './support.js';

/**
 * How often the real SDK asks for keys. It takes someone who is missing in the answer for not yet
 * answered and asks again at once, hundreds of times a second (S1). So the module gives everyone
 * whose keys are hidden an empty entry (D-02).
 */

const { connect, newMember, openSession } = useRealRelay();

const WINDOW_MS = 20_000;
const MOST_QUERIES = 5;
const KEY_QUERY = '/_matrix/client/v3/keys/query';

const silent = (): void => undefined;
const logger: Logger = {
  trace: silent,
  debug: silent,
  info: silent,
  warn: silent,
  error: silent,
  getChild: () => logger,
};

interface Counted {
  readonly client: MatrixClient;
  /** Requests for keys since the client was made, each with the people it asks about. */
  readonly keyQueries: readonly (readonly string[])[];
  /** As on a slow connection: no such request leaves before the returned function is called. */
  readonly holdKeyQueries: () => () => void;
}

const open: MatrixClient[] = [];
afterEach(() => {
  for (const client of open.splice(0)) client.stopClient();
});

async function startClient(who: Member): Promise<Counted> {
  const keyQueries: (readonly string[])[] = [];
  let mayLeave: Promise<void> = Promise.resolve();
  const holdKeyQueries = (): (() => void) => {
    let release = (): void => undefined;
    mayLeave = new Promise((resolve) => {
      release = resolve;
    });
    return release;
  };
  const counting: typeof fetch = async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname === KEY_QUERY) {
      const body: unknown = JSON.parse(String(init?.body));
      keyQueries.push(Object.keys(object(object(body)['device_keys'])));
      await mayLeave;
    }
    return fetch(input, init);
  };
  const client = createClient({
    baseUrl: MATRIX_PROXY_URL,
    userId: who.userId,
    deviceId: who.deviceId,
    accessToken: who.token,
    fetchFn: counting,
    logger,
    disableVoip: true,
    scheduler: new MatrixScheduler(),
  });
  open.push(client);
  await client.initRustCrypto({ useIndexedDB: false });
  await client.startClient({ initialSyncLimit: 20 });
  // Everyone first asks about their own devices, so the counter is known to work.
  await eventually(async () => client.isInitialSyncComplete() && keyQueries.length > 0);
  return { client, keyQueries, holdKeyQueries };
}

const membershipOf = ({ client }: Counted, roomId: string, { userId }: Member) =>
  client.getRoom(roomId)?.getMember(userId)?.membership;

type History = 'joined' | 'shared';

/** The body that the module accepts, with encryption from the start. */
async function createDirectRoom(
  { client }: Counted,
  whom: Member,
  history: History,
): Promise<string> {
  const { room_id: roomId } = await client.createRoom({
    preset: Preset.PrivateChat,
    visibility: Visibility.Private,
    is_direct: true,
    invite: [whom.userId],
    creation_content: { 'my.dayflow.room_kind': 'direct' },
    initial_state: [
      { type: 'm.room.guest_access', state_key: '', content: { guest_access: 'forbidden' } },
      { type: 'm.room.encryption', state_key: '', content: { algorithm: 'm.megolm.v1.aes-sha2' } },
      {
        type: 'm.room.history_visibility',
        state_key: '',
        content: { history_visibility: history },
      },
    ],
  });
  return roomId;
}

/** One writes, and the other can read it, which needs the keys of both. */
async function expectReadable(from: Counted, to: Counted, roomId: string): Promise<void> {
  const body = `A message at ${performance.now()}`;
  await from.client.sendMessage(roomId, { msgtype: MsgType.Text, body });
  await eventually(async () =>
    (to.client.getRoom(roomId)?.getLiveTimeline().getEvents() ?? []).some(
      (event) =>
        event.getWireType() === EventType.RoomMessageEncrypted &&
        event.getContent()['body'] === body,
    ),
  );
}

const asksAbout = (queries: Counted['keyQueries'], { userId }: Member): boolean =>
  queries.some((asked) => asked.includes(userId));

/** An endless client sends thousands in this time. */
async function expectFewQueries({ keyQueries }: Counted, since: number): Promise<void> {
  await sleep(WINDOW_MS);
  expect(keyQueries.length - since).toBeLessThanOrEqual(MOST_QUERIES);
}

/** Two people in contact. */
async function annAndBen(): Promise<{ readonly ann: Member; readonly ben: Member }> {
  const [ann, ben] = [await newMember(), await newMember()];
  await connect(ann, ben);
  return { ann, ben };
}

describe('a client asks for keys only a few times', () => {
  // With `joined`, the setting of our own client, the SDK does not ask about someone who is only
  // invited. The module also allows `shared`, and then it does.
  it.each(['shared', 'joined'] as const)(
    'while an invitation is open, history %s',
    async (history) => {
      const { ann, ben } = await annAndBen();
      const client = await startClient(ann);
      const before = client.keyQueries.length;
      const roomId = await createDirectRoom(client, ben, history);
      await eventually(async () => membershipOf(client, roomId, ben) === KnownMembership.Invite);
      await expectFewQueries(client, before);
      expect(asksAbout(client.keyQueries, ben)).toBe(history === 'shared');
    },
  );

  it('about someone who has a new device and leaves before the answer', async () => {
    const { ann, ben } = await annAndBen();
    const [annClient, benClient] = [await startClient(ann), await startClient(ben)];
    const roomId = await createDirectRoom(annClient, ben, 'joined');
    await eventually(async () => membershipOf(benClient, roomId, ben) === KnownMembership.Invite);
    await benClient.client.joinRoom(roomId);
    await eventually(async () => membershipOf(annClient, roomId, ben) === KnownMembership.Join);
    await expectReadable(annClient, benClient, roomId);
    await expectReadable(benClient, annClient, roomId);

    // Without the new device, her client already knows his keys and has nothing to ask.
    const before = annClient.keyQueries.length;
    const release = annClient.holdKeyQueries();
    benClient.client.stopClient();
    const benAgain = await startClient(await openSession(ben.person));
    await eventually(async () => asksAbout(annClient.keyQueries.slice(before), ben));
    await benAgain.client.leave(roomId);
    await eventually(async () => membershipOf(annClient, roomId, ben) === KnownMembership.Leave);
    release();
    await expectFewQueries(annClient, before);
  });
});
