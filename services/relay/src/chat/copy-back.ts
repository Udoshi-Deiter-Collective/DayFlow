/**
 * Copies what was written over Matrix into the relay's history, so that turning Matrix off hides
 * nothing. Reads the events as deploy/synapse/copy-back.sql prints them, one JSON object a line.
 * Meant to run once for each time Matrix is switched off.
 */

import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { createDbPool } from '../db/pool.js';

export interface MatrixEvent {
  readonly eventId: string;
  readonly type: string;
  readonly roomId: string;
  readonly sender: string;
  readonly ts: number;
  readonly content: {
    readonly msgtype?: string;
    readonly body?: string;
    readonly 'my.dayflow.no_preview'?: boolean;
    readonly 'm.relates_to'?: { readonly event_id?: string; readonly key?: string };
  };
}

/** A line as copy-back.sql prints it: the event's own JSON is still text. */
export function parseLine(line: string): MatrixEvent {
  const { json, ...event } = JSON.parse(line) as Omit<MatrixEvent, 'content'> & { json: string };
  const { content } = JSON.parse(json) as { content?: MatrixEvent['content'] };
  return { ...event, content: content ?? {} };
}

export interface CopyResult {
  readonly messages: number;
  readonly reactions: number;
  /** Of a room that is no chat's, or by someone who is not an active account. */
  readonly skipped: number;
}

/** One odd event must not stop the run: Postgres takes no NUL. */
const clean = (text: string): string => text.replaceAll('\u0000', '');

/** `@name:server` to `name`. */
const localpartOf = (userId: string): string => userId.slice(1).split(':')[0] ?? '';

export async function copyBack(pool: Pool, events: readonly MatrixEvent[]): Promise<CopyResult> {
  const rooms = new Map(
    (
      await pool.query<{ id: string; matrix_room_id: string }>(
        'SELECT id, matrix_room_id FROM chat_rooms WHERE matrix_room_id IS NOT NULL',
      )
    ).rows.map((r) => [r.matrix_room_id, r.id]),
  );
  const accounts = new Map(
    (
      await pool.query<{ account_id: string; localpart: string }>(
        'SELECT account_id, localpart FROM messenger_open_directory()',
      )
    ).rows.map((r) => [r.localpart, r.account_id]),
  );
  let messages = 0;
  let reactions = 0;
  let skipped = 0;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Messages first, so that every reaction finds what it is about.
    for (const type of ['m.room.message', 'm.reaction']) {
      for (const event of events.filter((e) => e.type === type)) {
        const roomId = rooms.get(event.roomId);
        const sender = accounts.get(localpartOf(event.sender));
        if (!roomId || !sender) {
          skipped += 1;
          continue;
        }
        if (type === 'm.room.message') {
          if (event.content.msgtype !== 'm.text' || typeof event.content.body !== 'string')
            continue;
          const res = await client.query(
            `INSERT INTO chat_messages
               (room_id, sender_id, kind, body, no_preview, created_at, matrix_event_id)
             VALUES ($1, $2, 'text', $3, $4, to_timestamp($5::double precision / 1000), $6)
             ON CONFLICT (matrix_event_id) DO NOTHING`,
            [
              roomId,
              sender,
              clean(event.content.body),
              event.content['my.dayflow.no_preview'] === true,
              event.ts,
              event.eventId,
            ],
          );
          messages += res.rowCount ?? 0;
        } else {
          const { event_id: about, key } = event.content['m.relates_to'] ?? {};
          if (typeof key !== 'string' || typeof about !== 'string') continue;
          const res = await client.query(
            `INSERT INTO chat_reactions (message_id, account_id, emoji)
             SELECT id, $2, $3 FROM chat_messages WHERE matrix_event_id = $1 AND room_id = $4
             ON CONFLICT DO NOTHING`,
            [about, sender, clean(key), roomId],
          );
          reactions += res.rowCount ?? 0;
        }
      }
    }
    await client.query(
      `UPDATE chat_rooms r SET last_message_at = GREATEST(r.last_message_at,
         (SELECT max(created_at) FROM chat_messages m WHERE m.room_id = r.id))
       WHERE r.matrix_room_id IS NOT NULL`,
    );
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return { messages, reactions, skipped };
}

async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL is not set');
  const events: MatrixEvent[] = [];
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.trim()) events.push(parseLine(line));
  }
  const pool = createDbPool(url);
  try {
    const result = await copyBack(pool, events);
    process.stdout.write(`${JSON.stringify({ read: events.length, ...result })}\n`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
