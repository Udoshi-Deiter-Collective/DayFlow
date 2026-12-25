import { afterAll, beforeAll, expect } from 'vitest';
import { ADMIN_SESSION_COOKIE } from '../src/admin/auth.js';
import { createLiveRelay, eventually, type LiveRelay, type Person } from './relay-harness.js';
import {
  type Answer,
  compose,
  composeWith,
  type Json,
  login,
  matrix,
  object,
  REQUEST_TIMEOUT_MS,
  required,
  restartProxy,
  type Session,
  text,
} from './support.js';

/**
 * Synapse, the policy and the workers as shipped: the relay's image, started by its own command.
 * People do everything through its HTTP interface. Only sign-in by mail goes through a relay in the
 * test process, because no mail arrives here.
 */

const RELAY_URL = required('MESSENGER_IT_BUILT_RELAY_URL');
const POLICY_URL = 'http://relay:8787/v1/internal/messenger/policy';
const HOOK_TIMEOUT_MS = 300_000;

export type Settings = Readonly<Record<string, string>>;
export const MINORS_ON: Settings = { DAYFLOW_MESSENGER_MINORS_ENABLED: '1' };

type AgeBand = '13-15' | '16-17' | '18+';
type ContactMethod = 'link' | 'code';

/** Someone with an account, a band, a name for messaging and a Matrix session. */
export interface Member extends Session {
  readonly person: Person;
}

export interface MemberOptions {
  readonly ageBand?: AgeBand;
  readonly name?: string;
}

type Method = 'GET' | 'PUT' | 'POST' | 'PATCH' | 'DELETE';

export interface RealRelay {
  /** In the test process, on the same database. It takes no jobs. */
  readonly live: () => LiveRelay;
  /** Ask the container as this person. `path` starts after `/v1/`. */
  api(who: Person, method: Method, path: string, body?: unknown): Promise<Answer>;
  /** Ask the container as an administrator. */
  asAdmin(method: Method, path: string, body?: unknown): Promise<Answer>;
  /** An account with a band and a name, but no Matrix session. */
  newPerson(options?: MemberOptions): Promise<Person>;
  openSession(person: Person): Promise<Member>;
  newMember(options?: MemberOptions): Promise<Member>;
  invite(from: Person, kind: ContactMethod): Promise<string>;
  redeem(who: Person, token: string): Promise<Answer>;
  /** Invite, redeem and confirm. Returns the ID of the contact. */
  connect(from: Member, to: Member, kind?: ContactMethod): Promise<string>;
  /** With other settings, this is a new container. */
  start(settings?: Settings): Promise<void>;
  stop(): Promise<void>;
  /** As a crash or the kernel would, without a chance to tidy up. */
  kill(): Promise<void>;
  /** Of every container since the file began. */
  log(): Promise<string>;
}

async function ask(
  method: Method,
  path: string,
  headers: Readonly<Record<string, string>>,
  body: unknown,
): Promise<Answer & { readonly cookies: readonly string[] }> {
  const res = await fetch(`${RELAY_URL}/v1/${path}`, {
    method,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    headers: { ...headers, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const parsed: unknown = await res.json().catch(() => null);
  return { status: res.status, json: object(parsed), cookies: res.headers.getSetCookie() };
}

const isUp = (): Promise<boolean> =>
  fetch(`${RELAY_URL}/v1/health`, { signal: AbortSignal.timeout(1_000) }).then(
    async (res) => {
      await res.body?.cancel();
      return res.status === 200;
    },
    () => false,
  );

const containerLog = () => compose('logs', '--no-color', '--no-log-prefix', 'relay');

/** Registers `beforeAll` and `afterAll` for a whole file. Afterwards Synapse asks the stub again. */
export function useRealRelay(settings: Settings = {}): RealRelay {
  let relay: LiveRelay | null = null;
  let inForce: Settings = settings;
  let earlierLogs = '';
  let adminCookie: string | null = null;

  const live = (): LiveRelay => {
    if (!relay) throw new Error('The relay has not started');
    return relay;
  };

  const start = async (next: Settings = inForce): Promise<void> => {
    earlierLogs += next === inForce ? '' : await containerLog();
    inForce = next;
    // Each person has an address, as behind the real proxy, and so their own limits.
    await composeWith(
      { DAYFLOW_TRUST_PROXY: '1', ...next },
      ...['up', '-d', '--no-build', 'relay'],
    );
    await eventually(isUp);
  };
  const stop = async (): Promise<void> => {
    await compose('stop', 'relay');
  };

  beforeAll(async () => {
    const before = await login();
    relay = await createLiveRelay(
      { ...settings, DAYFLOW_JWT_PRIVATE_KEY: required('DAYFLOW_JWT_PRIVATE_KEY') },
      { claimsJobs: false },
    );
    // Another file may have left one, with its log.
    await compose('rm', '-s', '-f', 'relay');
    await start();
    await composeWith(
      { SYNAPSE_POLICY_URL: POLICY_URL },
      ...['up', '-d', '--wait', '--no-deps', '--force-recreate', 'synapse'],
    );
    await restartProxy();
    const { status } = await matrix('GET', '/_matrix/client/v3/account/whoami', {
      token: before.token,
    });
    if (status !== 200) throw new Error('Synapse lost its data when it was created anew');
  }, HOOK_TIMEOUT_MS);

  afterAll(async () => {
    // Each step also after a failure of another, because the other files share Synapse.
    const results = [
      ...(await Promise.allSettled([
        compose('rm', '-s', '-f', 'relay'),
        compose('up', '-d', '--wait', '--no-deps', '--force-recreate', 'synapse'),
        relay?.close(),
      ])),
      ...(await Promise.allSettled([restartProxy()])),
    ];
    const failed = results.find((result) => result.status === 'rejected');
    if (failed) throw failed.reason;
  }, HOOK_TIMEOUT_MS);

  const api: RealRelay['api'] = async (who, method, path, body) => {
    const headers = {
      authorization: `Bearer ${who.accessToken}`,
      'x-forwarded-for': who.remoteAddress,
    };
    const { status, json } = await ask(method, path, headers, body);
    return { status, json };
  };

  const asAdmin: RealRelay['asAdmin'] = async (method, path, body) => {
    if (adminCookie === null) {
      const credentials = { username: 'admin', password: 'sysadmin' };
      const { status, cookies } = await ask('POST', 'admin/auth/login', {}, credentials);
      const cookie = cookies.find((value) => value.startsWith(`${ADMIN_SESSION_COOKIE}=`));
      if (status !== 200 || !cookie) throw new Error(`Admin sign-in failed: ${status}`);
      adminCookie = cookie.split(';')[0] ?? '';
    }
    const { status, json } = await ask(method, `admin/${path}`, { cookie: adminCookie }, body);
    return { status, json };
  };

  const newPerson: RealRelay['newPerson'] = async ({ ageBand = '18+', name = 'Someone' } = {}) => {
    const person = await live().signIn(undefined, { ageBand: null });
    const answer = await api(person, 'PUT', 'messenger/profile', { ageBand, displayName: name });
    expect(answer.status).toBe(200);
    return person;
  };
  const openSession: RealRelay['openSession'] = async (person) => {
    const { status, json } = await api(person, 'POST', 'messenger/session');
    if (status !== 200) throw new Error(`No session: ${status}`);
    const userId = text(json['userId']);
    return {
      person,
      userId,
      localpart: userId.slice(1).split(':')[0] ?? '',
      deviceId: text(json['deviceId']),
      token: text(json['accessToken']),
      refreshToken: text(json['refreshToken']),
      expiresInMs: Date.parse(text(json['expiresAt'])) - Date.now(),
    };
  };
  const invite: RealRelay['invite'] = async (from, kind) => {
    const { status, json } = await api(from, 'POST', 'messenger/invites', { kind });
    expect(status).toBe(201);
    return text(json['token']);
  };
  const redeem: RealRelay['redeem'] = (who, token) =>
    api(who, 'POST', 'messenger/invites/redeem', { token });

  return {
    live,
    api,
    asAdmin,
    newPerson,
    openSession,
    newMember: async (options) => openSession(await newPerson(options)),
    invite,
    redeem,
    connect: async (from, to, kind = 'link') => {
      const redeemed = await redeem(to.person, await invite(from.person, kind));
      expect(redeemed.status).toBe(201);
      const contactId = text(redeemed.json['contactId']);
      const path = `messenger/contacts/${contactId}/accept`;
      expect((await api(from.person, 'POST', path)).status).toBe(200);
      return contactId;
    },
    start,
    stop,
    kill: async () => {
      await compose('kill', '-s', 'SIGKILL', 'relay');
      const state: unknown = JSON.parse(await compose('ps', '-a', '--format', 'json', 'relay'));
      expect(state).toMatchObject({ State: 'exited', ExitCode: 137 });
    },
    log: async () => earlierLogs + (await containerLog()),
  };
}

/** How many questions of the module the relay has begun to answer. */
export const questionsIn = (log: string): number =>
  log.split('\n').filter((line) => {
    if (!line.startsWith('{')) return false;
    const { req } = JSON.parse(line) as { readonly req?: { readonly url?: string } };
    return req?.url === new URL(POLICY_URL).pathname;
  }).length;

export const synapseLog = (): Promise<string> =>
  compose('logs', '--no-color', '--no-log-prefix', 'synapse');

const RELEASE = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
  WHERE pid <> pg_backend_pid() AND query LIKE '%pg_sleep(100)%'`;
type HeldTable = 'events' | 'account_data' | 'e2e_cross_signing_keys';
/** Synapse can read this table, and every write to it waits. Returns the way to end that. */
export async function holdWrites(table: HeldTable): Promise<() => Promise<void>> {
  const held = synapseSql(
    `BEGIN; LOCK TABLE ${table} IN EXCLUSIVE MODE; SELECT pg_sleep(100); ROLLBACK`,
  ).catch(() => undefined);
  await eventually(
    async () =>
      (
        await synapseSql(
          `SELECT count(*) FROM pg_locks WHERE granted AND mode = 'ExclusiveLock'
           AND relation = '${table}'::regclass`,
        )
      ).trim() === '1',
  );
  return async () => {
    await synapseSql(RELEASE);
    await held;
  };
}
/** Whether a write to the table that `holdWrites` holds is waiting. */
export const isWriteWaiting = async (table: HeldTable): Promise<boolean> =>
  (
    await synapseSql(
      `SELECT count(*) FROM pg_locks WHERE NOT granted AND relation = '${table}'::regclass`,
    )
  ).trim() !== '0';

/** Runs SQL in Synapse's own database. */
export const synapseSql = (sql: string): Promise<string> =>
  compose(
    ...['exec', '-T', 'synapse-postgres'],
    ...['psql', '-U', 'synapse', '-d', 'synapse', '-tA', '-v', 'ON_ERROR_STOP=1', '-c', sql],
  );

/** Room jobs of this person that have not succeeded yet. Each runs once more after that. */
export const jobsOf = async (live: LiveRelay, who: Session): Promise<number> =>
  countJobs(live, who, 'AND NOT done_once');
/** Also those that wait for their second run. */
export const allJobsOf = (live: LiveRelay, who: Session): Promise<number> =>
  countJobs(live, who, '');
const countJobs = async (live: LiveRelay, who: Session, more: string): Promise<number> =>
  (
    await live.owner.query(`SELECT 1 FROM messenger_room_jobs WHERE actor_localpart = $1 ${more}`, [
      who.localpart,
    ])
  ).rows.length;

/**
 * Blocks or removes a contact while the room job is held back. All in one transaction, so that no worker can
 * see the job before. Returns the function that lets the job run.
 */
export async function endWithoutJob(
  live: LiveRelay,
  by: Member,
  contactId: string,
  end: 'block' | 'removal' = 'block',
): Promise<() => Promise<void>> {
  const client = await live.owner.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.current_account_id', $1, true)", [
      by.person.accountId,
    ]);
    const sql =
      end === 'block' ? 'SELECT messenger_block($1, NULL)' : 'SELECT messenger_remove_contact($1)';
    await client.query(sql, [contactId]);
    const held = await client.query(
      `UPDATE messenger_room_jobs SET next_attempt_at = NOW() + INTERVAL '1 hour'
       WHERE actor_localpart = $1`,
      [by.localpart],
    );
    expect(held.rowCount).toBe(1);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return async () => {
    await live.owner.query(
      'UPDATE messenger_room_jobs SET next_attempt_at = NOW() WHERE actor_localpart = $1',
      [by.localpart],
    );
  };
}

export const memberContent = async (
  seenBy: Session,
  roomId: string,
  whom: Session,
): Promise<Json> => {
  const at = encodeURIComponent;
  const path = `/_matrix/client/v3/rooms/${at(roomId)}/state/m.room.member/${at(whom.userId)}`;
  const { status, json } = await matrix('GET', path, { token: seenBy.token });
  expect(status).toBe(200);
  return json;
};
