import { randomBytes, randomUUID } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import type { BrowserContext, Page } from '@playwright/test';
import { PAGE_ORIGIN, type TestBrowser } from './browser.js';
import { mailsFor } from './mail-sink.js';
import type { Member, RealRelay } from './real-relay.js';
import { synapseLog, synapseSql } from './real-relay.js';
import { eventually } from './relay-harness.js';
import { send, sharedRoom, V3 } from './rooms.js';
import {
  compose,
  composeBytes,
  encryptedEvent,
  MATRIX_PROXY_URL,
  required,
  SYNAPSE_URL,
  text,
} from './support.js';

/**
 * Every place that a server, a log or a browser holds, one search for all of them, and for each
 * place a control: a text that is put there the way real data gets there. A search that cannot find
 * its control finds nothing wrong either (D-09, D-23).
 *
 * Only the Compose project of the tests is read, always through its own command (T-03-81).
 */

const RELAY_URL = required('MESSENGER_IT_BUILT_RELAY_URL');
const MAIL_URL = required('MESSENGER_IT_MAIL_URL');

// ---- The search ----

/** Shorter forms would be found by chance. */
const SHORTEST = 8;
const unique = (forms: readonly string[]): readonly string[] => [...new Set(forms)];
/** Bytes as text, one character each: how a place that is not text is searched. */
const asBytes = (bytes: Uint8Array): string => Buffer.from(bytes).toString('latin1');

/** In base64 at each of three offsets, without the characters that depend on the neighbors. */
const inBase64 = (bytes: Buffer, alphabet: 'base64' | 'base64url'): readonly string[] =>
  [0, 1, 2].map((offset) =>
    Buffer.concat([Buffer.alloc(offset), bytes])
      .toString(alphabet)
      .replace(/=+$/, '')
      .slice(offset === 0 ? 0 : 4, -4),
  );

/**
 * As written, JSON-escaped, URL-encoded, as hex, which is how a dump shows bytes, as base64 and
 * base64url at three offsets, and as UTF-16.
 */
export const formsOf = (value: string): readonly string[] => {
  const bytes = Buffer.from(value);
  const derived = [
    JSON.stringify(value).slice(1, -1),
    encodeURIComponent(value),
    asBytes(bytes),
    bytes.toString('hex'),
    ...inBase64(bytes, 'base64'),
    ...inBase64(bytes, 'base64url'),
    asBytes(Buffer.from(value, 'utf16le')),
    asBytes(Buffer.from(value, 'utf16le').swap16()),
  ];
  return unique([value, ...derived.filter((form) => form.length >= SHORTEST)]);
};

/** Also without spaces, and each run of two neighboring groups, with and without the space. */
export const formsOfRecoveryKey = (key: string): readonly string[] => {
  const groups = key.split(' ');
  const pairs = groups.slice(1).flatMap((group, at) => {
    const before = groups[at] ?? '';
    return [`${before} ${group}`, `${before}${group}`];
  });
  return unique([...formsOf(key), ...formsOf(groups.join('')), ...pairs]);
};

/** A key that the SDK hands out as base64: also the bytes it stands for, in every form of bytes. */
export const formsOfKey = (base64: string): readonly string[] => {
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length < SHORTEST) return formsOf(base64);
  return unique([
    ...formsOf(base64),
    asBytes(bytes),
    bytes.toString('hex'),
    ...inBase64(bytes, 'base64'),
    ...inBase64(bytes, 'base64url'),
    [...bytes].join(','),
    [...bytes].join(', '),
  ]);
};

export type SecretKind = 'text' | 'recovery_key' | 'key' | 'short';
export interface Secret {
  readonly name: string;
  readonly value: string;
  /** `short`: only as written and standing alone, because its other forms would be found by chance. */
  readonly kind: SecretKind;
}

const escaped = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Not inside a word or a number, and not the fraction of a second in a time. */
const standsAlone = (place: string, value: string): boolean =>
  new RegExp(`(?<![\\w.])${escaped(value)}(?!\\w)`).test(place);

const FORMS: Readonly<Record<Exclude<SecretKind, 'short'>, (value: string) => readonly string[]>> =
  { text: formsOf, recovery_key: formsOfRecoveryKey, key: formsOfKey };

/** `lowered`: the place in lower case, made once for many searches. */
function formsIn(place: string, lowered: string, { value, kind }: Secret): readonly string[] {
  if (kind === 'short') return standsAlone(place, value) ? [value] : [];
  return FORMS[kind](value).filter((form) => lowered.includes(form.toLowerCase()));
}

/** The forms of `value` that this place holds. Upper and lower case are the same. */
export const foundIn = (
  place: string,
  value: string,
  kind: SecretKind = 'text',
): readonly string[] => formsIn(place, place.toLowerCase(), { name: '', value, kind });

// ---- The places ----

/** A browser of the run, and the Matrix devices that its local records name or named. */
export interface Watched {
  readonly browser: TestBrowser;
  /** Storage as it was at earlier moments, for example before a sign-out removed it. */
  readonly kept: readonly string[];
}

export interface World {
  readonly relay: RealRelay;
  readonly browsers: readonly Watched[];
  /**
   * The Matrix device of a browser that is still signed in and has sent a message: what its local
   * records name, and whose ciphertext its requests carried.
   */
  readonly deviceInRecords: string;
}

export interface Place {
  readonly name: string;
  /** Everything there, as text. Throws if the place is empty or cannot be read. */
  read(world: World): Promise<string>;
  /** Puts a control there the way real data gets there. Returns what the search must then find. */
  putControl(world: World): Promise<string>;
}

export const newControl = (): string => `control-${randomBytes(9).toString('hex')}`;

const TAR_BLOCK = 512;
/** The archive as it is, and what every gzip file in it holds once unpacked. */
function unpacked(tar: Buffer): string {
  const parts = [asBytes(tar)];
  for (let at = 0; at + TAR_BLOCK <= tar.length; ) {
    const size = Number.parseInt(tar.toString('latin1', at + 124, at + 136).trim() || '0', 8);
    const start = at + TAR_BLOCK;
    if (tar[start] === 0x1f && tar[start + 1] === 0x8b) {
      try {
        parts.push(asBytes(gunzipSync(tar.subarray(start, start + size))));
      } catch {
        // Not gzip after all. The bytes as they are were searched above.
      }
    }
    at = start + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK;
  }
  return parts.join('\n');
}
const filesOf = async (service: string, folder: string, name: string): Promise<string> =>
  unpacked(await composeBytes('exec', '-T', service, 'tar', '-cf', '-', '-C', folder, name));

const dumpOf = (service: string, user: string): Promise<string> =>
  compose('exec', '-T', service, 'pg_dump', '-U', user, '-d', user);
const logOf = (...services: readonly string[]): Promise<string> =>
  compose('logs', '--no-color', ...services);
/** A statement that fails, as a fault in the code or a broken request would make one. */
const failingStatement = (service: string, user: string, control: string): Promise<unknown> =>
  compose(
    ...['exec', '-T', service, 'psql', '-U', user, '-d', user],
    ...['-c', `SELECT '${control}' FROM a_table_that_does_not_exist`],
  ).catch(() => undefined);

const REDIS_VALUES = `for key in $(redis-cli --scan); do
  echo "key $key"
  case "$(redis-cli type "$key")" in
    string) redis-cli get "$key" ;;
    hash) redis-cli hgetall "$key" ;;
    list) redis-cli lrange "$key" 0 -1 ;;
    set) redis-cli smembers "$key" ;;
    zset) redis-cli zrange "$key" 0 -1 withscores ;;
    stream) redis-cli xrange "$key" - + ;;
  esac
done`;
/** Unpacked, so that the file can be searched: Redis would compress the longer values in it. */
const REDIS_DUMP =
  'redis-cli config set rdbcompression no >/dev/null && redis-cli save >/dev/null && cat "$(redis-cli config get dir | tail -n 1)/dump.rdb"';

async function people(relay: RealRelay): Promise<readonly [Member, Member, string]> {
  const [first, second] = [await relay.newMember(), await relay.newMember()];
  await relay.connect(first, second);
  return [first, second, await sharedRoom('direct', first, second)];
}

async function mails(): Promise<string> {
  const read = async (path: string): Promise<Response> =>
    fetch(`${MAIL_URL}/api/v1/${path}`, { signal: AbortSignal.timeout(10_000) });
  const ids: string[] = [];
  for (;;) {
    const page = (await (await read(`messages?limit=200&start=${ids.length}`)).json()) as {
      readonly messages?: readonly { readonly ID: string }[];
    };
    const more = page.messages ?? [];
    ids.push(...more.map((mail) => mail.ID));
    if (more.length === 0) break;
  }
  const raw = await Promise.all(ids.map(async (id) => (await read(`message/${id}/raw`)).text()));
  // As sent, and with the soft line breaks of quoted-printable taken out.
  return raw.flatMap((mail) => [mail, mail.replace(/=\r?\n/g, '')]).join('\n');
}

/** As text, because the types of this folder know no IndexedDB. */
const STORED = `(async () => {
  const settled = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const bytes = (all) => Array.from(all, (byte) => String.fromCharCode(byte)).join('');
  const asText = (value) => {
    if (value instanceof ArrayBuffer) return bytes(new Uint8Array(value));
    if (ArrayBuffer.isView(value)) {
      return bytes(new Uint8Array(value.buffer, value.byteOffset, value.byteLength));
    }
    if (Array.isArray(value)) {
      const isBytes = value.length > 0 &&
        value.every((item) => typeof item === 'number' && item >= 0 && item < 256);
      return isBytes ? bytes(value) + '\\n' + value.join(',') : value.map(asText).join('\\n');
    }
    if (value instanceof Map || value instanceof Set) return asText([...value]);
    if (typeof value === 'object' && value !== null) {
      return Object.entries(value).map(([name, inner]) => name + '=' + asText(inner)).join('\\n');
    }
    return String(value);
  };
  const found = [location.href, document.cookie, asText({ ...localStorage }), asText({ ...sessionStorage })];
  for (const { name } of await indexedDB.databases()) {
    if (!name) continue;
    const db = await settled(indexedDB.open(name));
    for (const store of db.objectStoreNames) {
      const all = db.transaction(store).objectStore(store);
      found.push(name, store, asText(await settled(all.getAll())), asText(await settled(all.getAllKeys())));
    }
    db.close();
  }
  for (const name of await caches.keys()) {
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const answer = await cache.match(request);
      found.push(name, request.url, answer ? bytes(new Uint8Array(await answer.arrayBuffer())) : '');
    }
  }
  return found.join('\\n');
})()`;

const BLANK = `${PAGE_ORIGIN}/a-page-without-a-script`;
/** A page of the origin that runs nothing, so that reading changes nothing. */
async function blankPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.route(BLANK, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Stored</title>' }),
  );
  await page.goto(BLANK);
  return page;
}

/** localStorage, IndexedDB, caches and cookies of the origin, and sessionStorage of every open tab. */
export async function storedIn({ context }: TestBrowser): Promise<string> {
  const blank = await blankPage(context);
  const found = [await blank.evaluate<string>(STORED)];
  await blank.close();
  for (const page of context.pages()) {
    if (!page.url().startsWith(PAGE_ORIGIN)) continue;
    const session = await page
      .evaluate<string>('JSON.stringify({ ...sessionStorage }) + location.href')
      .catch(() => '');
    found.push(session);
  }
  const cookies = await context.cookies();
  found.push(...cookies.map((cookie) => `${cookie.name}=${cookie.value}`));
  return found.join('\n');
}

async function requestsOf({ requests }: TestBrowser): Promise<string> {
  const all = await Promise.all(
    requests().map(async (request) => {
      const headers = await request.allHeaders().catch(() => request.headers());
      const body = request.postDataBuffer();
      return [
        `${request.method()} ${request.url()}`,
        ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
        body === null ? '' : `${asBytes(body)}\n${body.toString('utf8')}`,
      ].join('\n');
    }),
  );
  return all.join('\n');
}

const first = ({ browsers }: World): TestBrowser => {
  const [watched] = browsers;
  if (watched === undefined) throw new Error('No browser to look at');
  return watched.browser;
};
/** A page on the origin: one that is open, or a new one in the first browser. */
async function aPage(world: World): Promise<Page> {
  const open = world.browsers
    .flatMap(({ browser }) => browser.context.pages())
    .find((candidate) => candidate.url().startsWith(PAGE_ORIGIN));
  return open ?? blankPage(first(world).context);
}

/** The ciphertext of the newest message that the browser with this Matrix device sent. */
async function ciphertextFrom(deviceId: string): Promise<string> {
  if (!/^[\w-]+$/.test(deviceId)) throw new Error('Not the ID of a device');
  const found = await synapseSql(
    `SELECT json::json->'content'->>'ciphertext' FROM event_json
     WHERE json::json->>'type' = 'm.room.encrypted'
       AND json::json->'content'->>'device_id' = '${deviceId}'
     ORDER BY (json::json->>'origin_server_ts')::bigint DESC LIMIT 1`,
  );
  if (found.trim() === '') throw new Error('That browser has sent no message');
  return found.trim();
}

export const PLACES: readonly Place[] = [
  {
    name: 'relay database',
    read: () => dumpOf('postgres', 'dayflow'),
    // The name for messages, as T2 sends it.
    putControl: async ({ relay }) => {
      const control = newControl();
      await relay.newPerson({ name: control });
      return control;
    },
  },
  {
    name: 'Synapse database',
    read: () => dumpOf('synapse-postgres', 'synapse'),
    putControl: async ({ relay }) => {
      const control = newControl();
      const [from, , roomId] = await people(relay);
      const sent = await send(from, roomId, 'm.room.encrypted', {
        ...encryptedEvent(),
        ciphertext: control,
      });
      if (sent.status !== 200) throw new Error(`The control was not sent: ${sent.status}`);
      return control;
    },
  },
  {
    name: 'Redis',
    read: async () =>
      [
        await compose('exec', '-T', 'redis', 'sh', '-c', REDIS_VALUES),
        asBytes(await composeBytes('exec', '-T', 'redis', 'sh', '-c', REDIS_DUMP)),
      ].join('\n'),
    // An identity check that is running: its ID is what the relay keeps there until it is answered.
    putControl: async ({ relay }) => {
      const person = await relay.newPerson();
      const check = await relay.api(person, 'POST', 'messenger/reset-waits/check', { lost: [] });
      if (check.status !== 200) throw new Error(`No identity check: ${check.status}`);
      return text(check.json['checkId']);
    },
  },
  {
    name: 'media storage of Synapse',
    read: () => filesOf('synapse', '/data', 'media_store'),
    // A file as a client uploads one: over the proxy, with a Matrix token.
    putControl: async ({ relay }) => {
      const control = newControl();
      const member = await relay.newMember();
      const answer = await fetch(`${MATRIX_PROXY_URL}/_matrix/media/v3/upload`, {
        method: 'POST',
        signal: AbortSignal.timeout(30_000),
        headers: {
          authorization: `Bearer ${member.token}`,
          'content-type': 'application/octet-stream',
        },
        body: `${randomUUID()}${control}${randomUUID()}`,
      });
      if (answer.status !== 200) throw new Error(`The control was not uploaded: ${answer.status}`);
      return control;
    },
  },
  {
    name: 'relay log',
    read: ({ relay }) => relay.log(),
    putControl: async () => {
      const control = newControl();
      await fetch(`${RELAY_URL}/v1/health?${control}=1`, { signal: AbortSignal.timeout(10_000) });
      return control;
    },
  },
  {
    name: 'Synapse log',
    read: () => synapseLog(),
    // At the shipped level Synapse writes no request line. It does write the body of a request
    // that is not JSON: a room lookup that a broken client could send.
    putControl: async ({ relay }) => {
      const control = newControl();
      const member = await relay.newMember();
      await fetch(`${SYNAPSE_URL}${V3}/publicRooms`, {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: { authorization: `Bearer ${member.token}`, 'content-type': 'application/json' },
        body: `{"${control}`,
      });
      return control;
    },
  },
  {
    name: 'proxy log',
    read: async () =>
      [
        await logOf('matrix-proxy'),
        await filesOf('matrix-proxy', '/usr/local/apache2', 'logs'),
      ].join('\n'),
    // The shipped format leaves out path, query and address on purpose. Of what a request brings
    // along, it writes the method.
    putControl: async () => {
      const control = `CONTROL${randomBytes(9).toString('hex').toUpperCase()}`;
      await fetch(`${MATRIX_PROXY_URL}/_matrix/client/versions`, {
        method: control,
        signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined);
      return control;
    },
  },
  {
    name: 'both Postgres logs',
    read: () => logOf('postgres', 'synapse-postgres'),
    putControl: async () => {
      const control = newControl();
      await failingStatement('postgres', 'dayflow', control);
      await failingStatement('synapse-postgres', 'synapse', control);
      return control;
    },
  },
  {
    name: 'browser console',
    read: async ({ browsers }) => browsers.map(({ browser }) => browser.everyLine()).join('\n'),
    putControl: async (world) => {
      const control = newControl();
      const page = await aPage(world);
      await page.evaluate((line: string) => console.debug(line), control);
      const isThere = async (): Promise<boolean> =>
        world.browsers.some(({ browser }) => browser.everyLine().includes(control));
      await eventually(isThere, { timeoutMs: 10_000 });
      return control;
    },
  },
  {
    name: 'requests of the browsers',
    read: async ({ browsers }) =>
      (await Promise.all(browsers.map(({ browser }) => requestsOf(browser)))).join('\n'),
    putControl: ({ deviceInRecords }) => ciphertextFrom(deviceInRecords),
  },
  {
    name: 'mail sink',
    read: () => mails(),
    // The code of an identity check, as the relay sends it.
    putControl: async ({ relay }) => {
      const person = await relay.newPerson();
      const check = await relay.api(person, 'POST', 'messenger/reset-waits/check', { lost: [] });
      const started = await relay.api(person, 'POST', 'auth/step-up/email/start', {
        checkId: check.json['checkId'],
      });
      if (started.status !== 202) throw new Error(`No code was sent: ${started.status}`);
      let code = '';
      await eventually(
        async () => {
          const mail = (await mailsFor(person.email)).find(({ subject }) =>
            subject.includes('Confirm it is you'),
          );
          code = mail?.text.split(/\r?\n/)[2]?.trim() ?? '';
          return code !== '';
        },
        { timeoutMs: 20_000 },
      );
      return code;
    },
  },
  {
    name: 'browser storage',
    read: async ({ browsers }) =>
      (
        await Promise.all(
          browsers.map(async ({ browser, kept }) => [...kept, await storedIn(browser)].join('\n')),
        )
      ).join('\n'),
    putControl: async ({ deviceInRecords }) => deviceInRecords,
  },
];

export interface Examined {
  readonly name: string;
  readonly text: string;
  readonly control: string;
  /** The forms of the control that the place holds. Empty: the search does not work there. */
  readonly controlFound: readonly string[];
}

/** Each place gets its control, then each is read once. Logs last, because reading the rest writes to them. */
export async function examine(world: World): Promise<readonly Examined[]> {
  const controls = new Map<string, string>();
  for (const place of PLACES) controls.set(place.name, await place.putControl(world));
  const isLog = ({ name }: Place): boolean => name.includes('log');
  const examined = new Map<string, Examined>();
  for (const place of [...PLACES.filter((p) => !isLog(p)), ...PLACES.filter(isLog)]) {
    const control = controls.get(place.name) ?? '';
    if (control === '') throw new Error(`No control for: ${place.name}`);
    const found = await place.read(world);
    if (found.trim() === '') throw new Error(`Nothing could be read: ${place.name}`);
    examined.set(place.name, {
      name: place.name,
      text: found,
      control,
      controlFound: foundIn(found, control),
    });
  }
  return PLACES.flatMap(({ name }) => examined.get(name) ?? []);
}

export interface Exception {
  /** The name of the secret, or the start of it. */
  readonly secret: string;
  readonly place: string;
  readonly reason: string;
}
export interface Finding {
  readonly secret: string;
  readonly place: string;
  readonly forms: number;
}

/** Where a secret is although no exception names that place. Never the secret itself. */
export function findings(
  examined: readonly Examined[],
  secrets: readonly Secret[],
  exceptions: readonly Exception[],
): readonly Finding[] {
  return examined.flatMap(({ name: place, text: found }) => {
    const lowered = found.toLowerCase();
    return secrets.flatMap((secret) => {
      const excepted = exceptions.some(
        (exception) => exception.place === place && secret.name.startsWith(exception.secret),
      );
      const forms = excepted ? [] : formsIn(found, lowered, secret);
      return forms.length === 0 ? [] : [{ secret: secret.name, place, forms: forms.length }];
    });
  });
}
