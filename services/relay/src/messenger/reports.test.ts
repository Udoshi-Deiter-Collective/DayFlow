import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SAFETY } from './config.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createMemoryMessengerState } from './memory-store.js';
import {
  createMemoryReportData,
  createMemoryReportStore,
  createPostgresReportStore,
} from './report-store.js';
import { describeReportStore, newReport } from './report-store-cases.js';
import { openReport, readReport, sealReport } from './reports.js';

const SERVER = 'matrix.example.test';
const user = (server = SERVER): string => `@${newMatrixIdentifiers().localpart}:${server}`;
const message = (changes: object = {}) => ({
  eventId: `$${'a'.repeat(43)}`,
  senderId: user(),
  sentAt: '2026-12-01T10:00:00.000Z',
  text: 'An invented message',
  ...changes,
});
const report = (changes: object = {}) => ({
  reportedUserId: user(),
  category: 'harassment',
  reason: 'An invented reason',
  messages: [message()],
  ...changes,
});
const read = (body: unknown) => readReport(Buffer.from(JSON.stringify(body)), SERVER);

describe('reading a report', () => {
  it('accepts the largest one, and any order of keys', () => {
    const largest = report({
      reason: 'r'.repeat(1000),
      messages: Array.from({ length: 50 }, () => message({ text: 't'.repeat(100) })),
    });
    expect(read(largest)).toEqual(largest);
    expect(read(report({ messages: [message({ text: 't'.repeat(8192) })] }))).not.toBeNull();
    const reversed = Object.fromEntries(Object.entries(report()).reverse());
    expect(read(reversed)).toEqual(reversed);
    const written = report({ reason: 'Zeile 1\n"Zeile 2" \u2028 é 🙂 \0' });
    expect(read(written)).toEqual(written);
  });

  it.each<readonly [string, unknown]>([
    ['no object', []],
    ['null', null],
    ['an extra key', report({ url: 'https://example.test' })],
    ['an extra key in a message', report({ messages: [message({ file: 'x' })] })],
    ['a key of an attachment', report({ messages: [message({ key: { k: 'x' } })] })],
    ['a missing key', { ...report(), reason: undefined }],
    ['no messages', report({ messages: [] })],
    ['too many messages', report({ messages: Array(51).fill(message()) })],
    ['an empty reason', report({ reason: '' })],
    ['too long a reason', report({ reason: 'r'.repeat(1001) })],
    ['too long a text', report({ messages: [message({ text: 't'.repeat(8193) })] })],
    ['another category', report({ category: 'rude' })],
    ['a person of another server', report({ reportedUserId: user('other.test') })],
    ['a person with a readable name', report({ reportedUserId: `@pat:${SERVER}` })],
    [
      'a sender of another server',
      report({ messages: [message({ senderId: user('other.test') })] }),
    ],
    ['a shortening mark that is no boolean', report({ messages: [message({ isShortened: 1 })] })],
    ['an event ID that holds text', report({ messages: [message({ eventId: '$see my text' })] })],
    [
      'a time that holds more',
      report({ messages: [message({ sentAt: `2026-12-01T10:00:00.${'1'.repeat(40)}Z` })] }),
    ],
    ['a time that is none', report({ messages: [message({ sentAt: 'yesterday' })] })],
  ])('refuses %s', (_name, body) => {
    expect(read(body)).toBeNull();
  });

  it.each<readonly [string, string]>([
    ['a link to a file on our server', `see mxc://${SERVER}/abc`],
    ['such a link in capitals', 'MXC://a/b'],
    ['nothing', ''],
    ['only spaces', ' \n '],
    ['markup and control characters', '<script>alert(1)</script>\0\u001b[31m\u202e'],
    ['half a character, as after a careless cut', '\ud83d'],
    ['8192 characters of three bytes', '\u6f22'.repeat(8192)],
  ])('takes a message that says %s (D-57)', (_name, text) => {
    const sent = report({ reason: text.slice(0, 1000) || 'r', messages: [message({ text })] });
    expect(read(sent)).toEqual(sent);
  });

  it('keeps the mark of a shortened message', () => {
    const sent = report({
      messages: [message({ text: 't'.repeat(8192), isShortened: true }), message()],
    });
    expect(read(sent)).toEqual(sent);
  });

  it('refuses bytes that JSON.stringify would not write', () => {
    const text = JSON.stringify(report({ reason: 'xy' }));
    const bytes = (changed: string): Buffer => Buffer.from(changed);
    expect(readReport(bytes(text), SERVER)).not.toBeNull();
    for (const raw of [
      bytes(` ${text}`),
      bytes(`${text}\n`),
      bytes(`\ufeff${text}`),
      bytes(text.replace('{', '{ ')),
      bytes(text.replace('{', '{"reason":"a hidden text",')), // a duplicate key
      bytes(text.replace('{', '{"__proto__":{"file":"x"},')),
      bytes(text.replace('"xy"', '"\\u0078y"')),
      Buffer.from(text.replace('"xy"', '"x\xff"'), 'latin1'), // not UTF-8
      bytes(text.slice(0, -1)),
      bytes(''),
    ]) {
      expect(readReport(raw, SERVER)).toBeNull();
    }
  });
});

describe('a sealed report', () => {
  const key = randomBytes(32);
  const raw = Buffer.from(JSON.stringify(report()));

  it('opens to the same bytes, and shows none of the text', () => {
    const sealed = sealReport(key, 'one', raw);
    expect(openReport(key, 'one', sealed).equals(raw)).toBe(true);
    for (const form of ['utf8', 'latin1'] as const) {
      expect(sealed.toString(form)).not.toContain('invented');
    }
    expect(sealReport(key, 'one', raw).equals(sealed)).toBe(false);
  });

  it('does not open as another report, with another key or after a change', () => {
    const sealed = sealReport(key, 'one', raw);
    const changed = Buffer.from(sealed);
    changed[40] = (changed[40] ?? 0) ^ 1;
    expect(() => openReport(key, 'two', sealed)).toThrow();
    expect(() => openReport(randomBytes(32), 'one', sealed)).toThrow();
    expect(() => openReport(key, 'one', changed)).toThrow();
  });
});

describeReportStore('Memory report store', async () => {
  let skewMs = 0;
  const state = createMemoryMessengerState(() => Date.now() + skewMs);
  const data = createMemoryReportData();
  let people = 0;
  return {
    storeWith: (reportsPerDay) =>
      createMemoryReportStore({ state, settings: { reportsPerDay }, data }),
    newPerson: async () => {
      people += 1;
      const accountId = `acct_${people}`;
      const { localpart } = newMatrixIdentifiers();
      state.localparts.set(accountId, localpart);
      return { accountId, localpart };
    },
    advance: async (days) => {
      skewMs += days * 86_400_000;
    },
    inDays: (days) => new Date(state.now() + days * 86_400_000).toISOString(),
    accesses: async () => [...data.accesses],
  };
});

describe('Postgres report store', () => {
  it('sends a report as the account, in a transaction of its own', async () => {
    const log: { readonly sql: string; readonly values: readonly unknown[] }[] = [];
    const query = async (sql: string, values: readonly unknown[] = []) => {
      log.push({ sql, values });
      return { rows: [] };
    };
    const pool = { query, connect: async () => ({ query, release: () => {} }) };
    const store = createPostgresReportStore(pool as unknown as Pool, DEFAULT_SAFETY);
    // No answer is not a yes.
    expect(await store.submit('acct', newReport())).toBe(false);
    expect(log.map(({ sql }) => sql.split(/[\s(]/)[0])).toEqual([
      ...['BEGIN', 'SELECT', 'SELECT', 'COMMIT'],
    ]);
    expect(log[1]?.values).toEqual(['acct']);
    expect(log[2]?.values).not.toContain('acct');
    expect(log[2]?.values.at(-1)).toBe(10);
  });
});

const DIR = fileURLToPath(new URL('../db/migrations', import.meta.url));
const FILE = '009_messenger_reports.sql';

describe(FILE, () => {
  const code = readFileSync(`${DIR}/${FILE}`, 'utf8').replace(/--.*$/gm, '');
  const functions = code
    .split('CREATE OR REPLACE FUNCTION ')
    .slice(1)
    .map((text) => ({ name: text.slice(0, text.indexOf('(')), text: text.split('$$;')[0] ?? '' }));
  const NAMES = ['submit', 'list', 'read', 'update', 'purge'].map((verb) =>
    verb === 'list' || verb === 'purge' ? `messenger_${verb}_reports` : `messenger_${verb}_report`,
  );
  const TABLES = ['messenger_reports', 'messenger_report_access'];

  it('is the only migration numbered 009, and waits only briefly for a lock', () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith('009'))).toEqual([FILE]);
    expect(code.trim().startsWith("SET LOCAL lock_timeout = '5s';")).toBe(true);
  });

  it('creates two tables with RLS that depend on no account', () => {
    const created = [...code.matchAll(/CREATE TABLE IF NOT EXISTS (\w+)/g)].map((m) => m[1]);
    const secured = [...code.matchAll(/ALTER TABLE (\w+) ENABLE ROW LEVEL SECURITY;/g)];
    expect(created).toEqual(TABLES);
    expect(secured.map((m) => m[1])).toEqual(TABLES);
    expect(code).not.toMatch(/REFERENCES/);
  });

  it('pins the search path of every function, and makes it fail where RLS would hide rows', () => {
    expect(functions.map((f) => f.name)).toEqual(NAMES);
    for (const { text } of functions) {
      expect(text).toMatch(/^SECURITY DEFINER$/m);
      expect(text).toMatch(/^SET search_path = public, pg_temp$/m);
      expect(text).toMatch(/^SET row_security = off$/m);
    }
  });

  it('grants the five functions and no table', () => {
    const grants = code.slice(code.lastIndexOf('DO $$'));
    expect([...grants.matchAll(/'(messenger_\w+)'/g)].map((m) => m[1])).toEqual(NAMES);
    expect(grants).toContain("format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.signature)");
    expect([...code.matchAll(/GRANT [^;]*/g)].map((m) => m[0])).toEqual([
      "GRANT EXECUTE ON FUNCTION %s TO dayflow_app', f.signature)",
    ]);
    expect(code).not.toMatch(/CREATE POLICY/);
  });

  it('deletes only reports, and shows the content in one place', () => {
    expect([...code.matchAll(/\bDELETE\b[^\n]*/g)].map((m) => m[0])).toEqual([
      'DELETE FROM messenger_reports',
    ]);
    expect(code).not.toMatch(/\bDROP\b|\bTRUNCATE\b|\bCASCADE\b/i);
    const answers = functions.map(({ name, text }) => ({
      name,
      answer: text.slice(text.indexOf('RETURNS'), text.indexOf('LANGUAGE')),
    }));
    expect(answers.filter((f) => /BYTEA|ciphertext/i.test(f.answer))).toEqual([
      { name: 'messenger_read_report', answer: 'RETURNS BYTEA\n' },
    ]);
  });

  it('takes the reporter from the transaction, never from an argument (D-46)', () => {
    const submit = functions[0]?.text ?? '';
    expect(submit).toContain('v_me TEXT := messenger_me()');
    expect(submit.slice(0, submit.indexOf('RETURNS'))).not.toMatch(/account|reporter|person/i);
  });
});
