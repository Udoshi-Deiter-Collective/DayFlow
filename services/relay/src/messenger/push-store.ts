/** Who wants to be told of new messages, and for which chats. No message, name or text is kept. */

import type { Pool } from 'pg';
import { withAccountTx } from '../db/pool.js';
import { type AlertDecision, type AlertPrefs, decideAlert, WEEK_MS } from './alerts.js';

export interface PushSubscription extends AlertPrefs {
  readonly pushkey: string;
  readonly accountId: string;
  readonly deviceId: string;
  readonly endpoint: string;
}

/** The pushkey is Synapse's only handle; the endpoint is where the empty push goes. */
export interface PushStore {
  /** One per device. */
  save(subscription: PushSubscription): Promise<void>;
  /** The pushkey of this device, or null. */
  remove(accountId: string, deviceId: string): Promise<void>;
  forget(accountId: string, pushkey: string): Promise<void>;
  raisedRooms(accountId: string): Promise<readonly string[]>;
  /** False: the limit of raised chats is reached. */
  setRaised(accountId: string, roomId: string, raised: boolean): Promise<boolean>;
  /** Null: unknown, or the device's messaging session has ended. */
  target(pushkey: string): Promise<PushSubscription | null>;
  /**
   * Decides, and records a push in the same step, so that two reports at once can't both count as
   * the first one.
   */
  claim(target: PushSubscription, roomId: string, now: number): Promise<AlertDecision>;
}

export const RAISED_MAX = 50;

export function createMemoryPushStore(
  isLive: (accountId: string, deviceId: string) => boolean = () => true,
): PushStore {
  let subscriptions: readonly PushSubscription[] = [];
  const raised = new Map<string, ReadonlySet<string>>();
  const sent = new Map<string, readonly number[]>();
  return {
    save: async (next) => {
      subscriptions = [
        ...subscriptions.filter(
          (s) => s.accountId !== next.accountId || s.deviceId !== next.deviceId,
        ),
        next,
      ];
    },
    remove: async (accountId, deviceId) => {
      subscriptions = subscriptions.filter(
        (s) => s.accountId !== accountId || s.deviceId !== deviceId,
      );
    },
    forget: async (accountId, pushkey) => {
      subscriptions = subscriptions.filter(
        (s) => s.accountId !== accountId || s.pushkey !== pushkey,
      );
    },
    raisedRooms: async (accountId) => [...(raised.get(accountId) ?? [])],
    setRaised: async (accountId, roomId, isRaised) => {
      const rooms = new Set(raised.get(accountId));
      if (isRaised && !rooms.has(roomId) && rooms.size >= RAISED_MAX) return false;
      if (isRaised) rooms.add(roomId);
      else rooms.delete(roomId);
      raised.set(accountId, rooms);
      return true;
    },
    target: async (pushkey) => {
      const found = subscriptions.find((s) => s.pushkey === pushkey);
      return found && isLive(found.accountId, found.deviceId) ? found : null;
    },
    claim: async (target, roomId, now) => {
      const before = (sent.get(target.accountId) ?? []).filter((at) => now - at < WEEK_MS);
      const decision = decideAlert({
        now,
        isRaised: raised.get(target.accountId)?.has(roomId) === true,
        prefs: target,
        sent: before,
      });
      sent.set(target.accountId, decision === 'push' ? [...before, now] : before);
      return decision;
    },
  };
}

interface TargetRow {
  account_id: string;
  device_id: string;
  endpoint: string;
  quiet_start: number;
  quiet_end: number;
  time_zone: string;
}

export function createPostgresPushStore(pool: Pool): PushStore {
  return {
    save: (s) =>
      withAccountTx(pool, s.accountId, async (client) => {
        await client.query(
          `INSERT INTO messenger_push_subscriptions
             (device_id, account_id, pushkey, endpoint, quiet_start, quiet_end, time_zone)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (device_id) DO UPDATE SET pushkey = $3, endpoint = $4, quiet_start = $5,
             quiet_end = $6, time_zone = $7`,
          [s.deviceId, s.accountId, s.pushkey, s.endpoint, s.quietStart, s.quietEnd, s.timeZone],
        );
      }),
    remove: (accountId, deviceId) =>
      withAccountTx(pool, accountId, async (client) => {
        await client.query('DELETE FROM messenger_push_subscriptions WHERE device_id = $1', [
          deviceId,
        ]);
      }),
    forget: (accountId, pushkey) =>
      withAccountTx(pool, accountId, async (client) => {
        await client.query('DELETE FROM messenger_push_subscriptions WHERE pushkey = $1', [
          pushkey,
        ]);
      }),
    raisedRooms: (accountId) =>
      withAccountTx(pool, accountId, async (client) => {
        const { rows } = await client.query<{ room_id: string }>(
          'SELECT room_id FROM messenger_raised_rooms WHERE account_id = $1',
          [accountId],
        );
        return rows.map((r) => r.room_id);
      }),
    setRaised: (accountId, roomId, raised) =>
      withAccountTx(pool, accountId, async (client) => {
        if (!raised) {
          await client.query(
            'DELETE FROM messenger_raised_rooms WHERE account_id = $1 AND room_id = $2',
            [accountId, roomId],
          );
          return true;
        }
        const { rows } = await client.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM messenger_raised_rooms WHERE account_id = $1 AND room_id <> $2',
          [accountId, roomId],
        );
        if ((rows[0]?.n ?? 0) >= RAISED_MAX) return false;
        await client.query(
          `INSERT INTO messenger_raised_rooms (account_id, room_id) VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [accountId, roomId],
        );
        return true;
      }),
    target: async (pushkey) => {
      const { rows } = await pool.query<TargetRow>('SELECT * FROM messenger_push_target($1)', [
        pushkey,
      ]);
      const row = rows[0];
      return row
        ? {
            pushkey,
            accountId: row.account_id,
            deviceId: row.device_id,
            endpoint: row.endpoint,
            quietStart: row.quiet_start,
            quietEnd: row.quiet_end,
            timeZone: row.time_zone,
          }
        : null;
    },
    claim: (target, roomId, now) =>
      withAccountTx(pool, target.accountId, async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [target.accountId]);
        await client.query(
          'DELETE FROM messenger_push_log WHERE account_id = $1 AND sent_at < $2',
          [target.accountId, new Date(now - WEEK_MS)],
        );
        const raised = await client.query(
          'SELECT 1 FROM messenger_raised_rooms WHERE account_id = $1 AND room_id = $2',
          [target.accountId, roomId],
        );
        const log = await client.query<{ sent_at: Date }>(
          'SELECT sent_at FROM messenger_push_log WHERE account_id = $1',
          [target.accountId],
        );
        const decision = decideAlert({
          now,
          isRaised: (raised.rowCount ?? 0) > 0,
          prefs: target,
          sent: log.rows.map((r) => r.sent_at.getTime()),
        });
        if (decision === 'push') {
          await client.query(
            'INSERT INTO messenger_push_log (account_id, sent_at) VALUES ($1, $2)',
            [target.accountId, new Date(now)],
          );
        }
        return decision;
      }),
  };
}
