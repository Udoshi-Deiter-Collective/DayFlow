/**
 * Chat, presence, files and calls for every signed-in account. There are no requests to accept and
 * no lists to join: an approved session is enough. A room is open to its members only.
 */

import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { type Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import { type PushFetch, sendEmptyPush, vapidPublicKey } from '../messenger/web-push.js';
import type { ChatConfig } from './config.js';
import { createHub } from './hub.js';
import { createLiveKit, type LiveKit } from './livekit.js';
import { fetchPreview, type LinkPreview, refuseOwn } from './preview.js';
import type { ChatStore, NewMessage, Person, Room, StoredMessage } from './store.js';

export const MAX_FILE_BYTES = 200 * 1024 * 1024;
/** Sealing adds 16 bytes to each part of a file. */
const MAX_SEALED_BYTES = MAX_FILE_BYTES + 1024 * 1024;
const FILE_LINK_SECONDS = 24 * 3600;
const HEARTBEAT_MS = 15_000;
/** Then the browser connects again, and signs in again: an ended session does not stay connected. */
const STREAM_MS = 10 * 60_000;
/** Time for the first person to reach LiveKit before an empty call counts as over. */
const CONNECT_GRACE_MS = 30_000;
/** Nobody answered. */
const RING_MS = 45_000;
const SWEEP_MS = 5000;

/** Shown in the browser; everything else is downloaded. Never anything that can run a script. */
const INLINE =
  /^(image\/(png|jpe?g|gif|webp|avif)|video\/(mp4|webm|ogg|quicktime)|audio\/[\w.+-]+|application\/pdf)$/;

interface Call {
  readonly roomId: string;
  readonly video: boolean;
  readonly by: string;
  readonly startedAt: number;
  answeredAt: number | null;
  /** Who was asked into this call from outside its room. */
  readonly guests: Set<string>;
}

const id = z.string().regex(/^[0-9A-Za-z_-]{1,64}$/);
const roomParams = z.object({ roomId: id });
const roomBody = z.strictObject({
  members: z.array(id).min(1).max(100),
  title: z.string().trim().min(1).max(80).optional(),
});
const textBody = z.strictObject({
  text: z.string().trim().min(1).max(8000),
  clientId: z.string().min(8).max(64),
  noPreview: z.boolean().optional(),
});
export const REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '🔥'] as const;
const reactionBody = z.strictObject({ emoji: z.enum(REACTIONS) });
const inviteCardBody = z.strictObject({
  title: z.string().trim().min(1).max(120),
  video: z.boolean(),
  clientId: z.string().min(8).max(64),
});
const previewQuery = z.object({ url: z.string().min(1).max(2000) });
const PREVIEW_CACHE = 500;
const fileQuery = z.object({
  name: z.string().min(1).max(300),
  clientId: z.string().min(8).max(64),
});
const matrixRoomBody = z.strictObject({
  encrypted: z.boolean().optional(),
  matrixRoomId: z
    .string()
    .max(255)
    .regex(/^![^\s:]+(:[^\s]+)?$/),
});
const readBody = z.strictObject({ id: z.number().int().nonnegative() });
const membersBody = z.strictObject({ members: z.array(id).min(1).max(100) });
const callBody = z.strictObject({ video: z.boolean() });
const inviteBody = z.strictObject({ accountId: id });
const pushBody = z.strictObject({ endpoint: z.string().url().max(1000) });

export interface ChatDeps {
  readonly config: ChatConfig;
  readonly store: ChatStore;
  /** For the links to files, which a browser opens without its sign-in. */
  readonly linkKey: Buffer;
  readonly fetch?: typeof fetch;
  readonly pushFetch?: PushFetch;
  readonly preview?: typeof fetchPreview;
  /** Accepts the invitations of these accounts to the Matrix room of their chat. */
  readonly joinMatrixRoom?: (matrixRoomId: string, accountIds: readonly string[]) => Promise<void>;
  /** The name the app is reached by, which previews must not fetch. */
  readonly siteHost?: string;
}

const refuse = (reply: FastifyReply, status: number, code: string, message: string) =>
  reply.code(status).send({ error: { code, message } });
const invalid = (reply: FastifyReply) =>
  refuse(reply, 400, 'INVALID_REQUEST', 'The request is not valid.');
const notFound = (reply: FastifyReply) => refuse(reply, 404, 'NOT_FOUND', 'Not found.');

const cleanName = (name: string): string =>
  [...name]
    .filter((c) => c.charCodeAt(0) >= 32 && c !== '/' && c !== '\\' && c !== '\u007f')
    .join('')
    .slice(-200) || 'file';

export function registerChatRoutes(app: FastifyInstance, ctx: AuthContext, deps: ChatDeps): void {
  const { config, store } = deps;
  const hub = createHub();
  const calls = new Map<string, Call>();
  const livekit: LiveKit | null = config.calls
    ? createLiveKit(config.calls, deps.fetch ?? fetch)
    : null;

  // Addresses carry the names of files and the keys of links, so requests are not logged.
  const options = (max: number) => ({
    logLevel: 'error' as const,
    config: { rateLimit: { max, timeWindow: '1 minute' }, isUnrecorded: true },
  });

  const signedIn = async (request: FastifyRequest, reply: FastifyReply): Promise<string | null> => {
    reply.header('cache-control', 'no-store');
    const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
    return principal?.accountId ?? null;
  };

  const mac = (fileId: string, expires: number): string =>
    createHmac('sha256', deps.linkKey).update(`${fileId}.${expires}`).digest('base64url');

  const fileLink = (fileId: string): string => {
    const expires = Math.floor(Date.now() / 1000) + FILE_LINK_SECONDS;
    return `/v1/chat/files/${fileId}?e=${expires}&s=${mac(fileId, expires)}`;
  };
  const present = (message: StoredMessage) =>
    message.file
      ? { ...message, file: { ...message.file, url: fileLink(message.file.id) } }
      : message;
  const presentRoom = (room: Room) => ({
    ...room,
    last: room.last ? present(room.last) : null,
  });

  const peopleById = async (): Promise<Map<string, Person>> =>
    new Map((await store.people()).map((p) => [p.id, p]));

  /** Wakes devices that are not connected. The message says nothing; see web-push.ts. */
  const alert = async (accountIds: readonly string[]): Promise<void> => {
    const push = config.push;
    const away = accountIds.filter((a) => !hub.isOnline(a));
    if (!push || away.length === 0) return;
    for (const endpoint of await store.pushEndpoints(away)) {
      const outcome = await sendEmptyPush({
        endpoint,
        privateKey: push.vapidKey,
        subject: push.subject,
        now: Date.now(),
        fetch: deps.pushFetch ?? fetch,
      });
      if (outcome === 'gone') await store.removePush(endpoint);
    }
  };
  const alertQuietly = (accountIds: readonly string[]): void => {
    void alert(accountIds).catch(() => app.log.warn('Chat alert failed'));
  };

  const post = async (input: NewMessage) => {
    const { message, isNew } = await store.addMessage(input);
    const shown = present(message);
    if (isNew) {
      const members = await store.members(input.roomId);
      hub.send(members, { type: 'message', message: shown });
      alertQuietly(members.filter((m) => m !== input.senderId));
    }
    return shown;
  };

  /* ---------------------------------- calls --------------------------------- */

  const audience = async (call: Call): Promise<string[]> => [
    ...new Set([...(await store.members(call.roomId)), ...call.guests]),
  ];

  const describe = (call: Call, people: Map<string, Person>) => ({
    roomId: call.roomId,
    video: call.video,
    by: call.by,
    byName: people.get(call.by)?.name ?? 'Someone',
    answered: call.answeredAt !== null,
  });

  const endCall = async (call: Call, declined = false): Promise<void> => {
    if (calls.get(call.roomId) !== call) return;
    calls.delete(call.roomId);
    hub.send(await audience(call), { type: 'call-ended', roomId: call.roomId, declined });
    const seconds = call.answeredAt ? Math.round((Date.now() - call.answeredAt) / 1000) : 0;
    await post({
      roomId: call.roomId,
      senderId: call.by,
      kind: 'call',
      text: JSON.stringify({
        video: call.video,
        answered: call.answeredAt !== null,
        declined,
        seconds,
      }),
      clientId: `call-${call.startedAt}-${call.roomId}`,
    });
  };

  const roomName = (roomId: string): string => `chat-${roomId}`;

  /** Ends calls that nobody is in, and calls that nobody answered. */
  const sweep = async (): Promise<void> => {
    if (!livekit) return;
    for (const call of calls.values()) {
      const age = Date.now() - call.startedAt;
      if (age < CONNECT_GRACE_MS) continue;
      const inside = await livekit.participants(roomName(call.roomId));
      if (inside.length === 0 || (call.answeredAt === null && age > RING_MS)) await endCall(call);
    }
  };
  const sweeper = setInterval(() => {
    sweep().catch(() => app.log.warn('Call sweep failed'));
  }, SWEEP_MS);
  sweeper.unref();

  // Open streams would otherwise keep a restart waiting.
  app.addHook('preClose', async () => {
    clearInterval(sweeper);
    hub.close();
  });

  /* --------------------------------- people --------------------------------- */

  app.get('/v1/chat/people', options(120), async (request, reply) => {
    const me = await signedIn(request, reply);
    if (!me) return reply;
    const people = await store.people();
    return {
      me,
      people: people.map((p) => ({ ...p, online: hub.isOnline(p.id) })),
      calls: livekit !== null,
      pushKey: config.push ? vapidPublicKey(config.push.vapidKey) : null,
      maxFileBytes: MAX_FILE_BYTES,
      ...(config.transport === 'matrix' ? { transport: config.transport } : {}),
      ...(config.encryption ? { encryption: true } : {}),
    };
  });

  app.get('/v1/chat/stream', options(60), async (request, reply) => {
    const me = await signedIn(request, reply);
    if (!me) return reply;
    reply.hijack();
    const res = reply.raw;
    // What hijacking skips: the headers that hooks had already set, such as for CORS.
    for (const [name, value] of Object.entries(reply.getHeaders())) {
      if (value !== undefined) res.setHeader(name, value);
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
    });
    const remove = hub.add(me, res);
    const heartbeat = setInterval(() => res.write(': \n\n'), HEARTBEAT_MS);
    const lifetime = setTimeout(() => res.end(), STREAM_MS);
    res.on('close', () => {
      clearInterval(heartbeat);
      clearTimeout(lifetime);
      remove();
    });
    const people = await peopleById();
    const mine: ReturnType<typeof describe>[] = [];
    for (const call of calls.values()) {
      if ((await audience(call)).includes(me)) mine.push(describe(call, people));
    }
    const online = [...people.keys()].filter((p) => hub.isOnline(p));
    res.write(`data: ${JSON.stringify({ type: 'hello', online, calls: mine })}\n\n`);
    return reply;
  });

  /* ---------------------------------- rooms --------------------------------- */

  app.get('/v1/chat/rooms', options(600), async (request, reply) => {
    const me = await signedIn(request, reply);
    if (!me) return reply;
    return { rooms: (await store.rooms(me)).map(presentRoom) };
  });

  app.post('/v1/chat/rooms', options(60), async (request, reply) => {
    const me = await signedIn(request, reply);
    if (!me) return reply;
    const body = roomBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    const others = [...new Set(body.data.members)].filter((m) => m !== me);
    const people = await peopleById();
    if (others.length === 0 || !others.every((o) => people.has(o))) return notFound(reply);
    const roomId = await store.createRoom(me, others, body.data.title ?? null);
    const [room] = await store.rooms(me, roomId);
    hub.send([me, ...others], { type: 'rooms' });
    return { room: room ? presentRoom(room) : null };
  });

  /** The caller and the room, when the caller is a member. */
  const member = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ me: string; roomId: string; members: string[] } | null> => {
    const me = await signedIn(request, reply);
    if (!me) return null;
    const params = roomParams.safeParse(request.params);
    const members = params.success ? await store.members(params.data.roomId) : [];
    if (!params.success || !members.includes(me)) {
      notFound(reply);
      return null;
    }
    return { me, roomId: params.data.roomId, members };
  };

  /** Nothing that the server can read goes into an encrypted chat, whatever a browser does. */
  const refuseReadable = async (reply: FastifyReply, roomId: string): Promise<boolean> => {
    if (!(await store.isEncrypted(roomId))) return false;
    refuse(reply, 409, 'ENCRYPTED_CHAT', 'This chat is encrypted. That cannot be sent to it yet.');
    return true;
  };

  app.post('/v1/chat/rooms/:roomId/members', options(30), async (request, reply) => {
    const found = await member(request, reply);
    if (!found) return reply;
    const body = membersBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    const people = await peopleById();
    await store.addMembers(
      found.roomId,
      body.data.members.filter((m) => people.has(m)),
    );
    hub.send(await store.members(found.roomId), { type: 'rooms' });
    return { ok: true };
  });

  if (config.transport === 'matrix') {
    app.put('/v1/chat/rooms/:roomId/matrix', options(120), async (request, reply) => {
      const found = await member(request, reply);
      if (!found) return reply;
      const body = matrixRoomBody.safeParse(request.body);
      if (!body.success) return invalid(reply);
      const matrixRoomId = await store.setMatrixRoom(
        found.roomId,
        body.data.matrixRoomId,
        config.encryption && body.data.encrypted === true,
      );
      if (matrixRoomId === null) {
        return refuse(reply, 409, 'MATRIX_ROOM_TAKEN', 'That room belongs to another chat.');
      }
      // Nothing can be sealed for someone who has not joined.
      if (config.encryption) await deps.joinMatrixRoom?.(matrixRoomId, found.members);
      // The others learn where to look, and join.
      hub.send(found.members, { type: 'rooms' });
      return { matrixRoomId };
    });

    /** Said after writing over Matrix, which the relay does not see: wakes those who are away. */
    app.post('/v1/chat/rooms/:roomId/notify', options(300), async (request, reply) => {
      const found = await member(request, reply);
      if (!found) return reply;
      alertQuietly(found.members.filter((m) => m !== found.me));
      return { ok: true };
    });
  }

  app.get('/v1/chat/rooms/:roomId/messages', options(600), async (request, reply) => {
    const found = await member(request, reply);
    if (!found) return reply;
    const before = Number((request.query as { before?: string }).before);
    const messages = await store.messages(
      found.roomId,
      Number.isSafeInteger(before) && before > 0 ? before : null,
    );
    return { messages: messages.map(present) };
  });

  app.post('/v1/chat/rooms/:roomId/messages', options(300), async (request, reply) => {
    const found = await member(request, reply);
    if (!found) return reply;
    const body = textBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    if (await refuseReadable(reply, found.roomId)) return reply;
    return {
      message: await post({
        roomId: found.roomId,
        senderId: found.me,
        kind: 'text',
        ...body.data,
      }),
    };
  });

  app.post('/v1/chat/rooms/:roomId/read', options(600), async (request, reply) => {
    const found = await member(request, reply);
    if (!found) return reply;
    const body = readBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    await store.markRead(found.roomId, found.me, body.data.id);
    // The other tabs of the same person drop their badge.
    hub.send([found.me], { type: 'read', roomId: found.roomId });
    return { ok: true };
  });

  app.get('/v1/chat/rooms/:roomId/shared', options(600), async (request, reply) => {
    const found = await member(request, reply);
    if (!found) return reply;
    const { files, links } = await store.shared(found.roomId);
    return { files: files.map(present), links: links.map(present) };
  });

  app.post(
    '/v1/chat/rooms/:roomId/messages/:messageId/reactions',
    options(300),
    async (request, reply) => {
      const found = await member(request, reply);
      if (!found) return reply;
      const body = reactionBody.safeParse(request.body);
      const messageId = Number((request.params as { messageId: string }).messageId);
      if (!body.success || !Number.isSafeInteger(messageId)) return invalid(reply);
      const message = await store.react(found.roomId, messageId, found.me, body.data.emoji);
      if (!message) return notFound(reply);
      const shown = present(message);
      hub.send(found.members, { type: 'reaction', message: shown });
      return { message: shown };
    },
  );

  /** A card in the chat that people join a meeting from. */
  app.post('/v1/chat/rooms/:roomId/invite-card', options(30), async (request, reply) => {
    const found = await member(request, reply);
    if (!found) return reply;
    const body = inviteCardBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    const { title, video, clientId } = body.data;
    return {
      message: await post({
        roomId: found.roomId,
        senderId: found.me,
        kind: 'invite',
        text: JSON.stringify({ title, video }),
        clientId,
      }),
    };
  });

  const previews = new Map<string, LinkPreview | null>();
  const ownRefused = deps.siteHost ? refuseOwn(deps.siteHost) : Promise.resolve();
  app.get('/v1/chat/preview', options(60), async (request, reply) => {
    const me = await signedIn(request, reply);
    if (!me) return reply;
    const query = previewQuery.safeParse(request.query);
    if (!query.success) return invalid(reply);
    const { url } = query.data;
    let preview = previews.get(url);
    if (preview === undefined) {
      await ownRefused;
      preview = await (deps.preview ?? fetchPreview)(url).catch(() => null);
      const oldest = previews.size >= PREVIEW_CACHE ? previews.keys().next().value : undefined;
      if (oldest !== undefined) previews.delete(oldest);
      previews.set(url, preview);
    }
    return { preview };
  });

  /* ---------------------------------- files --------------------------------- */

  // Its own scope: here a body is a stream of any type, not JSON.
  /** Writes a body to disk. Null when it is too large, which has then been answered. */
  const keep = async (
    request: FastifyRequest,
    reply: FastifyReply,
    max: number,
  ): Promise<{ fileId: string; path: string; size: number } | null> => {
    const tooLarge = (): null => {
      refuse(reply, 413, 'FILE_TOO_LARGE', 'Files can be up to 200 MB each.');
      return null;
    };
    if (Number(request.headers['content-length']) > max) return tooLarge();

    const fileId = randomBytes(18).toString('base64url');
    const path = join(config.filesDir, fileId);
    await mkdir(config.filesDir, { recursive: true, mode: 0o700 });
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        done(size > max ? new Error('too large') : null, chunk);
      },
    });
    try {
      await pipeline(request.body as Readable, limit, createWriteStream(path, { mode: 0o600 }));
    } catch (error) {
      await rm(path, { force: true });
      if (size > max) return tooLarge();
      throw error;
    }
    return { fileId, path, size };
  };

  app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', (_request, payload, done) => done(null, payload));

    // Sealed in the browser: no name, no type, and no message of the relay's own.
    scope.post('/v1/chat/rooms/:roomId/sealed', options(120), async (request, reply) => {
      const found = await member(request, reply);
      if (!found) return reply;
      if (!(await store.isEncrypted(found.roomId))) {
        return refuse(reply, 409, 'NOT_ENCRYPTED', 'This chat is not encrypted.');
      }
      const stored = await keep(request, reply, MAX_SEALED_BYTES);
      if (!stored) return reply;
      try {
        await store.addSealedFile(found.roomId, found.me, { id: stored.fileId, size: stored.size });
      } catch (error) {
        await rm(stored.path, { force: true });
        throw error;
      }
      return { id: stored.fileId };
    });

    scope.post('/v1/chat/rooms/:roomId/files', options(120), async (request, reply) => {
      const found = await member(request, reply);
      if (!found) return reply;
      const query = fileQuery.safeParse(request.query);
      if (!query.success) return invalid(reply);
      if (await refuseReadable(reply, found.roomId)) return reply;
      const stored = await keep(request, reply, MAX_FILE_BYTES);
      if (!stored) return reply;
      const { fileId, path, size } = stored;
      const declared = String(request.headers['content-type'] ?? '')
        .split(';')[0]
        ?.trim()
        .toLowerCase();
      const mime = /^[\w.+-]+\/[\w.+-]+$/.test(declared ?? '')
        ? (declared as string)
        : 'application/octet-stream';
      const message = await post({
        roomId: found.roomId,
        senderId: found.me,
        kind: 'file',
        text: '',
        file: { id: fileId, name: cleanName(query.data.name), mime, size },
        clientId: query.data.clientId,
      });
      // A retry of a send that had arrived keeps the first copy.
      if (message.file?.id !== fileId) await rm(path, { force: true });
      return { message };
    });
  });

  /** Where a member of the chat can fetch a sealed file from. */
  app.get('/v1/chat/rooms/:roomId/sealed/:fileId', options(600), async (request, reply) => {
    const found = await member(request, reply);
    if (!found) return reply;
    const { fileId } = request.params as { fileId: string };
    if (!id.safeParse(fileId).success || !(await store.hasSealedFile(found.roomId, fileId))) {
      return notFound(reply);
    }
    return { url: fileLink(fileId) };
  });

  app.get('/v1/chat/files/:fileId', options(600), async (request, reply) => {
    const { fileId } = request.params as { fileId: string };
    const { e, s } = request.query as { e?: string; s?: string };
    const expires = Number(e);
    if (!id.safeParse(fileId).success || !(expires > Date.now() / 1000)) return notFound(reply);
    const given = Buffer.from(String(s));
    const wanted = Buffer.from(mac(fileId, expires));
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return notFound(reply);
    const file = await store.file(fileId);
    const path = join(config.filesDir, fileId);
    const info = file ? await stat(path).catch(() => null) : null;
    if (!file || !info) return notFound(reply);

    const inline = INLINE.test(file.mime);
    reply
      .header('content-type', inline ? file.mime : 'application/octet-stream')
      .header(
        'content-disposition',
        `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.name).replace(/'/g, '%27')}`,
      )
      .header('cache-control', 'private, max-age=86400')
      .header(
        'content-security-policy',
        "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
      )
      .header('accept-ranges', 'bytes');

    // Audio and video are sought by ranges, which Safari insists on.
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(info.size - Number(range[2]), 0);
      const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1;
      if (start > end) {
        return reply.code(416).header('content-range', `bytes */${info.size}`).send();
      }
      return reply
        .code(206)
        .header('content-range', `bytes ${start}-${end}/${info.size}`)
        .header('content-length', end - start + 1)
        .send(createReadStream(path, { start, end }));
    }
    return reply.header('content-length', info.size).send(createReadStream(path));
  });

  /* ---------------------------------- calls --------------------------------- */

  /** The caller, when they may be in the call of this room. */
  const callParty = async (
    request: FastifyRequest,
    reply: FastifyReply,
  ): Promise<{ me: string; roomId: string; call: Call | undefined } | null> => {
    const me = await signedIn(request, reply);
    if (!me) return null;
    const params = roomParams.safeParse(request.params);
    if (params.success) {
      const call = calls.get(params.data.roomId);
      if (call?.guests.has(me) || (await store.members(params.data.roomId)).includes(me)) {
        return { me, roomId: params.data.roomId, call };
      }
    }
    notFound(reply);
    return null;
  };

  /** Starts the call of a room, or joins the one that is running. */
  app.post('/v1/chat/rooms/:roomId/call', options(60), async (request, reply) => {
    const found = await callParty(request, reply);
    if (!found) return reply;
    const body = callBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    if (!livekit) return refuse(reply, 503, 'CALLS_UNAVAILABLE', 'Calls are not available.');
    const people = await peopleById();
    let call = calls.get(found.roomId);
    if (!call) {
      call = {
        roomId: found.roomId,
        video: body.data.video,
        by: found.me,
        startedAt: Date.now(),
        answeredAt: null,
        guests: new Set(),
      };
      calls.set(found.roomId, call);
      const members = await store.members(found.roomId);
      hub.send(members, { type: 'call', call: describe(call, people), ring: true });
      alertQuietly(members.filter((m) => m !== found.me));
    } else if (found.me !== call.by) {
      call.answeredAt ??= Date.now();
      hub.send(await audience(call), { type: 'call', call: describe(call, people), ring: false });
    }
    // Each device is its own participant: the same person can be on two.
    const identity = `${found.me}:${randomUUID().slice(0, 8)}`;
    const token = await livekit.joinToken(
      roomName(found.roomId),
      identity,
      people.get(found.me)?.name ?? 'Someone',
    );
    return { url: livekit.url, token, video: call.video };
  });

  /** Rings someone who is not in the room into its running call. */
  app.post('/v1/chat/rooms/:roomId/call/invite', options(30), async (request, reply) => {
    const found = await callParty(request, reply);
    if (!found) return reply;
    const body = inviteBody.safeParse(request.body);
    const people = await peopleById();
    if (!body.success || !people.has(body.data.accountId)) return invalid(reply);
    if (!found.call) return notFound(reply);
    found.call.guests.add(body.data.accountId);
    hub.send([body.data.accountId], {
      type: 'call',
      call: describe(found.call, people),
      ring: true,
    });
    alertQuietly([body.data.accountId]);
    return { ok: true };
  });

  app.post('/v1/chat/rooms/:roomId/call/decline', options(60), async (request, reply) => {
    const found = await callParty(request, reply);
    if (!found) return reply;
    // In a direct chat a "no" ends the call. In a group the others carry on.
    const [room] = await store.rooms(found.me, found.roomId);
    if (found.call && room && !room.isGroup && found.call.answeredAt === null) {
      await endCall(found.call, true);
    }
    // Stops the ringing on the other devices of the same person.
    hub.send([found.me], { type: 'call-dismissed', roomId: found.roomId });
    return { ok: true };
  });

  /** Said on hanging up, so the call does not linger until the next look. */
  app.post('/v1/chat/rooms/:roomId/call/leave', options(60), async (request, reply) => {
    const found = await callParty(request, reply);
    if (!found) return reply;
    const call = found.call;
    if (call && livekit) {
      if (call.answeredAt === null && call.by === found.me) await endCall(call);
      else {
        const inside = await livekit.participants(roomName(call.roomId)).catch(() => null);
        if (inside && inside.every((i) => i.startsWith(`${found.me}:`))) await endCall(call);
      }
    }
    return { ok: true };
  });

  /* ---------------------------------- alerts -------------------------------- */

  app.put('/v1/chat/push', options(30), async (request, reply) => {
    const me = await signedIn(request, reply);
    if (!me) return reply;
    const body = pushBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    await store.savePush(me, body.data.endpoint);
    return { ok: true };
  });

  app.delete('/v1/chat/push', options(30), async (request, reply) => {
    const me = await signedIn(request, reply);
    if (!me) return reply;
    const body = pushBody.safeParse(request.body);
    if (!body.success) return invalid(reply);
    await store.removePush(body.data.endpoint, me);
    return { ok: true };
  });
}
