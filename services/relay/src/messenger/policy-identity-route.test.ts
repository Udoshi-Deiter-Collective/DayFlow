import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newUlid } from '../crypto/ulid.js';
import type { ResetStore } from './reset-store.js';
import { newMasterKey } from './reset-store-cases.js';
import { createMessengerHarness, type MessengerHarness, type SignedIn } from './test-harness.js';

/**
 * The two questions of Synapse about identity keys: may this person replace theirs with this key,
 * and what became of it. The states behind them are tested with the store (reset-store-cases.ts).
 */

type Body = Readonly<Record<string, unknown>> & { readonly action: string };

/** Also read by the tests of the Python module, so both sides agree on the shapes. */
const readContract = (name: string): unknown =>
  JSON.parse(
    readFileSync(new URL(`../../../../deploy/synapse/contract/${name}`, import.meta.url), 'utf8'),
  );
const ALL = readContract('policy-requests.json') as readonly Body[];
const ANSWERS = readContract('policy-answers.json') as Readonly<Record<string, object>>;
const ACTIONS = ['replace_identity', 'identity_outcome'];
const CASES = ALL.filter(({ action }) => ACTIONS.includes(action)).map(
  (body) => [body.action, body] as const,
);

const SERVER = 'matrix.example.test';

describe('policy route, for identity keys', () => {
  let h: MessengerHarness;
  let reset: ResetStore;
  let secret: string;
  let asked: string[];
  let isStoreDown: boolean;
  let log: string[];

  const start = async (options: { readonly hasWorker?: boolean } = {}): Promise<void> => {
    [asked, isStoreDown, log] = [[], false, []];
    h = await createMessengerHarness({
      env: { DAYFLOW_MATRIX_SERVER_NAME: SERVER, LOG_LEVEL: 'trace' },
      wrapReset: (store) => {
        reset = store;
        const guarded =
          <Args extends readonly unknown[], Result>(
            name: string,
            run: (...args: Args) => Promise<Result>,
          ) =>
          async (...args: Args): Promise<Result> => {
            asked.push(name);
            if (isStoreDown) throw new Error('postgres is down');
            return run(...args);
          };
        return {
          ...store,
          usePermission: guarded('usePermission', store.usePermission),
          reportOutcome: guarded('reportOutcome', store.reportOutcome),
        };
      },
      options: {
        ...(options.hasWorker ? { enableMessengerWorker: true } : {}),
        logDestination: new Writable({
          write(chunk, _encoding, done) {
            log.push(String(chunk));
            done();
          },
        }),
      },
    });
    secret = h.config.messenger?.policySecret ?? '';
  };
  beforeEach(() => start());
  afterEach(() => h.app.close());

  const ask = (payload: object | string, authorization: string | null = `Bearer ${secret}`) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/internal/messenger/policy',
      headers: {
        'content-type': 'application/json',
        ...(authorization === null ? {} : { authorization }),
      },
      payload,
    });
  const answer = async (body: object): Promise<unknown> => {
    const res = await ask(body);
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };

  let mails = 0;
  /** Someone with a Matrix name and a permission that is tied to a new key. */
  const ready = async () => {
    mails += 1;
    const who: SignedIn = await h.signIn(`person-${mails}@example.test`, { ageBand: '18+' });
    const { userId } = await h.openSession(who);
    const masterKey = newMasterKey();
    const id = newUlid();
    const { accountId, deviceId } = who;
    expect(
      await reset.grantPermission(accountId, { id, deviceId, method: 'passkey' }),
    ).not.toBeNull();
    expect(
      await reset.tiePermission(accountId, { permissionId: id, deviceId, masterKey }),
    ).not.toBeNull();
    const question = { action: 'replace_identity', userId, masterKey };
    const outcome = (said: 'replaced' | 'refused') => ({
      action: 'identity_outcome',
      userId,
      masterKey,
      outcome: said,
    });
    return { who, userId, masterKey, id, question, outcome };
  };
  const stateOf = (id: string): string | undefined => h.resetData.permissions.get(id)?.state;
  const events = async (who: SignedIn): Promise<readonly string[]> =>
    (await h.repo.listAuditEvents(who.accountId, 100))
      .map((event) => event.eventType)
      .filter((type) => type.startsWith('messenger.restart'))
      .reverse();

  describe('the contract', () => {
    it('has these two requests beside the eight about rooms and messages', () => {
      expect(CASES.map(([action]) => action)).toEqual(ACTIONS);
      expect(ALL).toHaveLength(10);
      expect(Object.keys(ANSWERS).sort()).toEqual(
        ['decision', 'identity_outcome', 'replace_identity', 'send_to_device'].sort(),
      );
    });

    it.each(CASES)('accepts %s, and says no for a name that is not ours', async (action, body) => {
      const key = action === 'replace_identity' ? 'allow' : 'recorded';
      expect(await answer(body)).toEqual({ [key]: false });
      expect(Object.keys(ANSWERS[action] ?? {})).toEqual([key]);
      expect(asked).toEqual([]);
    });

    it('gives the answers that the module expects', async () => {
      const { question, outcome } = await ready();
      expect(await answer(question)).toEqual(ANSWERS['replace_identity']);
      expect(await answer(outcome('replaced'))).toEqual(ANSWERS['identity_outcome']);
    });

    it.each(CASES)(
      'refuses %s with a field missing, added or of another type',
      async (_a, body) => {
        const broken = Object.keys(body).flatMap((key) => {
          const { [key]: _gone, ...rest } = body;
          const others = [
            { ...body, [key]: 7 },
            { ...body, [key]: null },
            { ...body, [key]: {} },
          ];
          // The one field that may be missing: an older module does not send it (see below).
          return key === 'recoverySetup'
            ? [...others, { ...body, [key]: 'maybe' }]
            : [rest, ...others];
        });
        const key = String(body['masterKey']);
        const badKeys = [`${key}=`, key.slice(1), `${key}A`, key.replace(/.$/, '-'), '', ` ${key}`];
        const bad = [
          { ...body, extra: true },
          { ...body, outcome: 'maybe' },
          { ...body, permissionId: newUlid() },
          ...broken,
          ...badKeys.map((masterKey) => ({ ...body, masterKey })),
        ];
        for (const request of bad) {
          if (JSON.stringify(request) === JSON.stringify(body)) continue;
          const res = await ask(request);
          expect(res.statusCode, JSON.stringify(request)).toBe(400);
          expect(res.json().error.code).toBe('INVALID_REQUEST');
          expect(res.body).not.toMatch(/allow|recorded|@a/);
        }
        expect(asked).toEqual([]);
      },
    );

    it('takes a question without recoverySetup as one that says unknown', async () => {
      const [, contract] = CASES.find(([action]) => action === 'replace_identity') ?? [];
      const { recoverySetup, ...older } = contract ?? { action: 'replace_identity' };
      expect(recoverySetup).toBe('never');
      expect(await answer(older)).toEqual({ allow: false });
      const { who, question, id } = await ready();
      // A normal permission does not depend on it.
      expect(await answer(question)).toEqual({ allow: true });
      expect(stateOf(id)).toBe('used');
      expect(await events(who)).toEqual(['messenger.restarted']);
    });

    it('takes an outcome with the question for a key, and the reverse, for nothing', async () => {
      const { question, outcome, id } = await ready();
      expect((await ask({ ...question, outcome: 'replaced' })).statusCode).toBe(400);
      const { outcome: _gone, ...withoutOutcome } = outcome('refused');
      expect((await ask(withoutOutcome)).statusCode).toBe(400);
      expect(stateOf(id)).toBe('granted');
    });
  });

  describe('replace_identity', () => {
    it('says yes once, and has stored the audit entry and the mark by then', async () => {
      const { who, question, id } = await ready();
      expect(await answer(question)).toEqual({ allow: true });
      expect(stateOf(id)).toBe('used');
      expect(await events(who)).toEqual(['messenger.restarted']);
      expect([...h.resetData.marks.keys()]).toEqual([id]);
      expect(await answer(question)).toEqual({ allow: false });
      expect(await events(who)).toEqual(['messenger.restarted']);
    });

    it('says no for another key, another person and another server', async () => {
      const ann = await ready();
      const ben = await ready();
      const refused = [
        { ...ann.question, masterKey: newMasterKey() },
        { ...ann.question, masterKey: ben.masterKey },
        { ...ann.question, userId: ben.userId },
        { ...ann.question, userId: ann.userId.replace(SERVER, 'elsewhere.example.test') },
        { ...ann.question, userId: ann.userId.slice(1) },
        { ...ann.question, userId: `${ann.userId} ` },
      ];
      for (const request of refused) {
        expect(await answer(request), JSON.stringify(request)).toEqual({ allow: false });
      }
      expect([stateOf(ann.id), stateOf(ben.id)]).toEqual(['granted', 'granted']);
      expect(h.resetData.marks.size).toBe(0);
      expect(await answer(ann.question)).toEqual({ allow: true });
    });

    it('says no after a refusal was reported, whichever came first', async () => {
      const first = await ready();
      expect(await answer(first.outcome('refused'))).toEqual({ recorded: true });
      expect(await answer(first.question)).toEqual({ allow: false });

      const second = await ready();
      expect(await answer(second.question)).toEqual({ allow: true });
      expect(await answer(second.outcome('refused'))).toEqual({ recorded: true });
      for (const { id, who } of [first, second]) {
        expect(stateOf(id)).toBe('voided');
        expect((await events(who)).at(-1)).toBe('messenger.restart_refused');
      }
      expect(h.resetData.marks.size).toBe(0);
    });
  });

  describe('identity_outcome', () => {
    it('records each outcome, and says so', async () => {
      const replaced = await ready();
      await answer(replaced.question);
      expect(await answer(replaced.outcome('replaced'))).toEqual({ recorded: true });
      expect(stateOf(replaced.id)).toBe('replaced');
      // Again, and the other way round: taken, and nothing changes.
      expect(await answer(replaced.outcome('replaced'))).toEqual({ recorded: true });
      expect(await answer(replaced.outcome('refused'))).toEqual({ recorded: true });
      expect(stateOf(replaced.id)).toBe('replaced');
      expect([...h.resetData.marks.keys()]).toEqual([replaced.id]);
    });

    it('says that nothing was recorded for a key or a person it does not know', async () => {
      const { outcome, userId, id } = await ready();
      for (const said of ['replaced', 'refused'] as const) {
        const requests = [
          { ...outcome(said), masterKey: newMasterKey() },
          { ...outcome(said), userId: userId.replace(SERVER, 'elsewhere.example.test') },
          { ...outcome(said), userId: `@u${'0'.repeat(32)}:${SERVER}` },
        ];
        for (const request of requests) expect(await answer(request)).toEqual({ recorded: false });
      }
      expect(stateOf(id)).toBe('granted');
    });
  });

  it('refuses callers without the exact secret, before reading the body', async () => {
    const { question, outcome, id } = await ready();
    for (const authorization of [null, '', secret, `Bearer ${secret}x`, `Basic ${secret}`]) {
      for (const body of [question, outcome('refused'), '{']) {
        const res = await ask(body, authorization);
        expect(res.statusCode).toBe(401);
        expect(res.body).not.toMatch(/allow|recorded/);
      }
    }
    expect(asked).toEqual([]);
    expect(stateOf(id)).toBe('granted');
  });

  it('gives neither a yes nor "recorded" when the store fails', async () => {
    const { question, outcome, id } = await ready();
    isStoreDown = true;
    for (const body of [question, outcome('replaced'), outcome('refused')]) {
      const res = await ask(body);
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({
        error: { code: 'INTERNAL_ERROR', message: expect.any(String) },
      });
      expect(res.body).not.toMatch(/allow|recorded|postgres/);
    }
    expect(asked).toHaveLength(3);
    isStoreDown = false;
    expect(stateOf(id)).toBe('granted');
    expect(await answer(question)).toEqual({ allow: true });
  });

  describe('the email', () => {
    const alerts = () => h.mailer.sent.filter((mail) => mail.kind === 'security_alert');

    it('is not sent inside the request', async () => {
      const { question, outcome } = await ready();
      const before = alerts().length;
      await answer(question);
      await answer(outcome('replaced'));
      expect(alerts()).toHaveLength(before);
      expect([...h.resetData.notices.values()]).toMatchObject([
        { outcome: 'replaced', sentAs: null },
      ]);
    });

    it('follows the report at once where the workers run, and says what is certain', async () => {
      await h.app.close();
      await start({ hasWorker: true });
      const replaced = await ready();
      const refused = await ready();
      const before = alerts().length;
      await answer(replaced.question);
      await answer(refused.outcome('refused'));
      await vi.waitFor(() => expect(alerts()).toHaveLength(before + 1));
      await answer(replaced.outcome('replaced'));
      await vi.waitFor(() => expect(alerts()).toHaveLength(before + 2));
      expect(alerts().slice(before)).toMatchObject([
        {
          to: 'person-' + String(mails) + '@example.test',
          subject: 'someone tried to start your messages again',
        },
        {
          to: 'person-' + String(mails - 1) + '@example.test',
          subject: 'your messages were started again',
        },
      ]);
      expect(alerts().at(-1)?.summary).toMatch(
        /^On \d+ [A-Z][a-z]+ at \d\d:\d\d UTC, your DayFlow/,
      );
      // Nothing more follows a later report.
      await answer(replaced.outcome('refused'));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(alerts()).toHaveLength(before + 2);
    });
  });

  it('leaves no user ID, name or key in the logs, whatever the answer', async () => {
    const { question, outcome, userId, masterKey } = await ready();
    const other = newMasterKey();
    await answer(question);
    await answer(outcome('replaced'));
    await answer({ ...question, masterKey: other });
    await ask({ ...question, masterKey: `${other}=` });
    await ask(question, 'Bearer wrong');
    isStoreDown = true;
    await ask(question);
    await h.app.close(); // writes the request records
    const { items } = await h.adminRepo.queryHttpLogs({ limit: 500 });
    const localpart = userId.slice(1).split(':')[0] ?? '';
    for (const text of [log.join(''), JSON.stringify(items)]) {
      for (const secretPart of [userId, localpart, masterKey, other]) {
        expect(text.includes(secretPart), secretPart).toBe(false);
      }
    }
    // The administrators' request log holds no row for a question at all.
    expect(JSON.stringify(items)).not.toContain('internal/messenger/policy');
    expect(log.join('')).toContain('/v1/messenger/session');
  });
});
