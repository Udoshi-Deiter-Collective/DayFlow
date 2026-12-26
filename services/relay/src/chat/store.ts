/** Chat in Postgres. Who may see a room is decided here: only its members. */

import type { Pool } from 'pg';

export interface Person {
  readonly id: string;
  readonly name: string;
}

export interface StoredMessage {
  readonly id: number;
  readonly roomId: string;
  readonly senderId: string;
  readonly kind: 'text' | 'file' | 'call' | 'invite';
  readonly text: string;
  readonly noPreview: boolean;
  readonly reactions: readonly Reaction[];
  readonly file: { id: string; name: string; mime: string; size: number } | null;
  readonly clientId: string | null;
  readonly at: string;
}

export interface Reaction {
  readonly emoji: string;
  readonly by: readonly string[];
}

export interface Room {
  readonly id: string;
  readonly isGroup: boolean;
  readonly title: string | null;
  readonly members: readonly string[];
  readonly unread: number;
  readonly lastAt: string;
  readonly last: StoredMessage | null;
  readonly matrixRoomId?: string;
  /** Nothing readable from a person goes into it. */
  readonly encrypted?: boolean;
}

export interface NewMessage {
  readonly roomId: string;
  readonly senderId: string;
  readonly kind: StoredMessage['kind'];
  readonly text: string;
  readonly file?: NonNullable<StoredMessage['file']>;
  readonly clientId?: string;
  readonly noPreview?: boolean | undefined;
}

interface MessageRow {
  id: string;
  room_id: string;
  sender_id: string;
  kind: StoredMessage['kind'];
  body: string;
  file_id: string | null;
  file_name: string | null;
  file_mime: string | null;
  file_size: string | null;
  client_id: string | null;
  created_at: Date;
  no_preview: boolean;
}

const toMessage = (r: MessageRow): StoredMessage => ({
  id: Number(r.id),
  roomId: r.room_id,
  senderId: r.sender_id,
  kind: r.kind,
  text: r.body,
  noPreview: r.no_preview,
  reactions: [],
  file:
    r.file_id === null
      ? null
      : {
          id: r.file_id,
          name: r.file_name ?? 'file',
          mime: r.file_mime ?? 'application/octet-stream',
          size: Number(r.file_size),
        },
  clientId: r.client_id,
  at: r.created_at.toISOString(),
});

export function createChatStore(pool: Pool, { isMatrixOn = false } = {}) {
  /** What may be shown: with Matrix on, the copies of its own messages stay out. */
  const shown = isMatrixOn ? 'matrix_event_id IS NULL' : 'TRUE';

  /** The messages with what people said about them by emoji. */
  const withReactions = async (list: StoredMessage[]): Promise<StoredMessage[]> => {
    if (list.length === 0) return list;
    const res = await pool.query<{ message_id: string; emoji: string; by: string[] }>(
      `SELECT message_id, emoji, array_agg(account_id ORDER BY account_id) AS by
         FROM chat_reactions WHERE message_id = ANY($1::bigint[])
        GROUP BY message_id, emoji ORDER BY emoji`,
      [list.map((m) => m.id)],
    );
    return list.map((m) => ({
      ...m,
      reactions: res.rows
        .filter((r) => Number(r.message_id) === m.id)
        .map((r) => ({ emoji: r.emoji, by: r.by })),
    }));
  };

  const members = async (roomId: string): Promise<string[]> => {
    const res = await pool.query<{ account_id: string }>(
      'SELECT account_id FROM chat_members WHERE room_id = $1',
      [roomId],
    );
    return res.rows.map((r) => r.account_id);
  };

  const rooms = async (accountId: string, only?: string): Promise<Room[]> => {
    const res = await pool.query<{
      id: string;
      is_group: boolean;
      title: string | null;
      last_message_at: Date;
      members: string[];
      unread: string;
      last: MessageRow | null;
      matrix_room_id: string | null;
      encrypted: boolean;
    }>(
      `SELECT r.id, r.is_group, r.title, r.last_message_at, r.matrix_room_id, r.encrypted,
              (SELECT array_agg(account_id) FROM chat_members WHERE room_id = r.id) AS members,
              (SELECT count(*) FROM chat_messages
                WHERE room_id = r.id AND id > me.read_id AND sender_id <> me.account_id
                  AND matrix_event_id IS NULL) AS unread,
              (SELECT to_jsonb(m) FROM chat_messages m
                WHERE m.room_id = r.id AND ${shown}
                ORDER BY m.created_at DESC, m.id DESC LIMIT 1) AS last
         FROM chat_members me JOIN chat_rooms r ON r.id = me.room_id
        WHERE me.account_id = $1 AND ($2::text IS NULL OR r.id = $2)
        ORDER BY r.last_message_at DESC`,
      [accountId, only ?? null],
    );
    return res.rows.map((r) => ({
      id: r.id,
      isGroup: r.is_group,
      title: r.title,
      members: r.members,
      unread: Number(r.unread),
      lastAt: r.last_message_at.toISOString(),
      // In JSON the time is a string.
      last: r.last ? toMessage({ ...r.last, created_at: new Date(r.last.created_at) }) : null,
      ...(r.matrix_room_id ? { matrixRoomId: r.matrix_room_id } : {}),
      ...(r.encrypted ? { encrypted: true } : {}),
    }));
  };

  return {
    members,
    rooms,

    /** Who is in the chat that this Matrix room carries, or null when it carries none. */
    async matrixRoomMembers(matrixRoomId: string): Promise<string[] | null> {
      const res = await pool.query<{ account_id: string }>(
        `SELECT m.account_id FROM chat_rooms r JOIN chat_members m ON m.room_id = r.id
          WHERE r.matrix_room_id = $1`,
        [matrixRoomId],
      );
      return res.rows.length > 0 ? res.rows.map((r) => r.account_id) : null;
    },

    /**
     * Records the Matrix room of a chat and returns the one that counts: the first to be recorded
     * stays. Null when that Matrix room belongs to another chat.
     */
    async setMatrixRoom(
      roomId: string,
      matrixRoomId: string,
      isEncrypted = false,
    ): Promise<string | null> {
      try {
        const res = await pool.query<{ matrix_room_id: string }>(
          // Marked only by whoever's room counts, and never unmarked.
          `UPDATE chat_rooms SET matrix_room_id = COALESCE(matrix_room_id, $2),
                  encrypted = encrypted OR ($3 AND COALESCE(matrix_room_id, $2) = $2)
            WHERE id = $1 RETURNING matrix_room_id`,
          [roomId, matrixRoomId, isEncrypted],
        );
        return res.rows[0]?.matrix_room_id ?? null;
      } catch (error) {
        if ((error as { code?: string }).code === '23505') return null;
        throw error;
      }
    },

    async isEncrypted(roomId: string): Promise<boolean> {
      const res = await pool.query<{ encrypted: boolean }>(
        'SELECT encrypted FROM chat_rooms WHERE id = $1',
        [roomId],
      );
      return res.rows[0]?.encrypted === true;
    },

    async people(): Promise<Person[]> {
      return (await pool.query<Person>('SELECT id, name FROM chat_people()')).rows;
    },

    /** The direct chat of a pair, or a new group. `others` are accounts that exist. */
    async createRoom(me: string, others: readonly string[], title: string | null): Promise<string> {
      const [first] = others;
      const isGroup = others.length > 1 || title !== null;
      const dmKey = isGroup || !first ? null : [me, first].sort().join(' ');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // The no-op update makes the row of an existing direct chat come back.
        const res = await client.query<{ id: string }>(
          `INSERT INTO chat_rooms (is_group, title, dm_key) VALUES ($1, $2, $3)
           ON CONFLICT (dm_key) DO UPDATE SET dm_key = EXCLUDED.dm_key RETURNING id`,
          [isGroup, title, dmKey],
        );
        const id = (res.rows[0] as { id: string }).id;
        await client.query(
          `INSERT INTO chat_members (room_id, account_id) SELECT $1, unnest($2::text[])
           ON CONFLICT DO NOTHING`,
          [id, [me, ...others]],
        );
        await client.query('COMMIT');
        return id;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    },

    async addMembers(roomId: string, ids: readonly string[]): Promise<void> {
      await pool.query(
        `INSERT INTO chat_members (room_id, account_id)
         SELECT r.id, unnest($2::text[]) FROM chat_rooms r WHERE r.id = $1 AND r.is_group
         ON CONFLICT DO NOTHING`,
        [roomId, ids],
      );
    },

    async messages(roomId: string, before: number | null): Promise<StoredMessage[]> {
      const res = await pool.query<MessageRow>(
        `SELECT * FROM chat_messages
          WHERE room_id = $1 AND ${shown} AND ($2::bigint IS NULL OR
                (created_at, id) < (SELECT created_at, id FROM chat_messages WHERE id = $2))
          ORDER BY created_at DESC, id DESC LIMIT 50`,
        [roomId, before],
      );
      return withReactions(res.rows.reverse().map(toMessage));
    },

    /** The files and the messages with a link, newest first. */
    async shared(roomId: string): Promise<{ files: StoredMessage[]; links: StoredMessage[] }> {
      const pick = async (condition: string): Promise<StoredMessage[]> => {
        const res = await pool.query<MessageRow>(
          `SELECT * FROM chat_messages WHERE room_id = $1 AND ${shown} AND ${condition}
            ORDER BY created_at DESC, id DESC LIMIT 100`,
          [roomId],
        );
        return res.rows.map(toMessage);
      };
      return {
        files: await pick("kind = 'file'"),
        links: await pick("kind = 'text' AND body ~* 'https?://'"),
      };
    },

    /** Adds the reaction, or takes it back. Null when the room has no such message. */
    async react(
      roomId: string,
      messageId: number,
      accountId: string,
      emoji: string,
    ): Promise<StoredMessage | null> {
      const res = await pool.query<MessageRow>(
        'SELECT * FROM chat_messages WHERE id = $1 AND room_id = $2',
        [messageId, roomId],
      );
      const row = res.rows[0];
      if (!row) return null;
      const removed = await pool.query(
        'DELETE FROM chat_reactions WHERE message_id = $1 AND account_id = $2 AND emoji = $3',
        [messageId, accountId, emoji],
      );
      if (removed.rowCount === 0) {
        await pool.query(
          `INSERT INTO chat_reactions (message_id, account_id, emoji) VALUES ($1, $2, $3)
           ON CONFLICT DO NOTHING`,
          [messageId, accountId, emoji],
        );
      }
      return (await withReactions([toMessage(row)]))[0] ?? null;
    },

    async addMessage(input: NewMessage): Promise<{ message: StoredMessage; isNew: boolean }> {
      const res = await pool.query<MessageRow>(
        `INSERT INTO chat_messages
           (room_id, sender_id, kind, body, file_id, file_name, file_mime, file_size, client_id,
            no_preview)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (sender_id, client_id) DO NOTHING RETURNING *`,
        [
          input.roomId,
          input.senderId,
          input.kind,
          input.text,
          input.file?.id ?? null,
          input.file?.name ?? null,
          input.file?.mime ?? null,
          input.file?.size ?? null,
          input.clientId ?? null,
          input.noPreview ?? false,
        ],
      );
      const row = res.rows[0];
      if (!row) {
        const old = await pool.query<MessageRow>(
          'SELECT * FROM chat_messages WHERE sender_id = $1 AND client_id = $2',
          [input.senderId, input.clientId],
        );
        return { message: toMessage(old.rows[0] as MessageRow), isNew: false };
      }
      await pool.query('UPDATE chat_rooms SET last_message_at = $2 WHERE id = $1', [
        input.roomId,
        row.created_at,
      ]);
      await pool.query(
        'UPDATE chat_members SET read_id = $3 WHERE room_id = $1 AND account_id = $2',
        [input.roomId, input.senderId, row.id],
      );
      return { message: toMessage(row), isNew: true };
    },

    async markRead(roomId: string, accountId: string, id: number): Promise<void> {
      await pool.query(
        `UPDATE chat_members SET read_id = GREATEST(read_id, $3)
          WHERE room_id = $1 AND account_id = $2`,
        [roomId, accountId, id],
      );
    },

    async file(fileId: string): Promise<StoredMessage['file']> {
      const res = await pool.query<MessageRow>(
        'SELECT * FROM chat_messages WHERE file_id = $1 LIMIT 1',
        [fileId],
      );
      if (res.rows[0]) return toMessage(res.rows[0]).file;
      const sealed = await pool.query<{ size: string }>(
        'SELECT size FROM chat_sealed_files WHERE id = $1',
        [fileId],
      );
      return sealed.rows[0]
        ? {
            id: fileId,
            name: 'file',
            mime: 'application/octet-stream',
            size: Number(sealed.rows[0].size),
          }
        : null;
    },

    async addSealedFile(
      roomId: string,
      uploaderId: string,
      file: { id: string; size: number },
    ): Promise<void> {
      await pool.query(
        'INSERT INTO chat_sealed_files (id, room_id, uploader_id, size) VALUES ($1, $2, $3, $4)',
        [file.id, roomId, uploaderId, file.size],
      );
    },

    async hasSealedFile(roomId: string, fileId: string): Promise<boolean> {
      const res = await pool.query(
        'SELECT 1 FROM chat_sealed_files WHERE id = $1 AND room_id = $2',
        [fileId, roomId],
      );
      return res.rows.length > 0;
    },

    async savePush(accountId: string, endpoint: string): Promise<void> {
      await pool.query(
        `INSERT INTO chat_push (endpoint, account_id) VALUES ($1, $2)
         ON CONFLICT (endpoint) DO UPDATE SET account_id = EXCLUDED.account_id`,
        [endpoint, accountId],
      );
    },

    async removePush(endpoint: string, accountId?: string): Promise<void> {
      await pool.query(
        'DELETE FROM chat_push WHERE endpoint = $1 AND ($2::text IS NULL OR account_id = $2)',
        [endpoint, accountId ?? null],
      );
    },

    async pushEndpoints(accountIds: readonly string[]): Promise<string[]> {
      const res = await pool.query<{ endpoint: string }>(
        'SELECT endpoint FROM chat_push WHERE account_id = ANY($1)',
        [accountIds],
      );
      return res.rows.map((r) => r.endpoint);
    },
  };
}

export type ChatStore = ReturnType<typeof createChatStore>;
