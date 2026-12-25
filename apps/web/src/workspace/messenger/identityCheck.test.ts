import { describe, expect, it } from 'vitest';
import { RelayApiError, RelayClient } from '../api/relayClient';
import { createIdentityCheck, readFacts, type StepUpPort } from './identityCheck';

interface Sent {
  readonly name: string;
  readonly body: unknown;
}
type Reply = readonly [status: number, body: unknown] | null;

const refusal = (code: string, details?: unknown): unknown => ({
  error: { code, message: 'No.' },
  ...(details === undefined ? {} : { details }),
});

/** Answers by `METHOD path`. Null: the connection breaks. Anything unknown is a 503. */
const relay = (answers: Readonly<Record<string, Reply>>, stepUp: Partial<StepUpPort> = {}) => {
  const sent: Sent[] = [];
  const proofs: unknown[] = [];
  const client = new RelayClient({
    fetchImpl: async (path, init) => {
      const name = `${init?.method} ${String(path)}`;
      sent.push({ name, body: typeof init?.body === 'string' ? JSON.parse(init.body) : null });
      const reply = name in answers ? answers[name] : ([503, refusal('UNAVAILABLE')] as const);
      if (reply === null || reply === undefined) throw new TypeError('failed');
      return new Response(JSON.stringify(reply[1]), {
        status: reply[0],
        headers: { 'content-type': 'application/json' },
      });
    },
  });
  const check = createIdentityCheck(client, {
    passkeyProof: async () => 'proof-passkey',
    sendStepUpEmail: async () => undefined,
    verifyStepUp: async (_checkId, answer) => {
      proofs.push(answer);
      return { proof: 'proof-code' };
    },
    ...stepUp,
  });
  return { check, sent, proofs };
};

const WAIT = {
  id: 'w1',
  state: 'waiting',
  method: 'email',
  lost: [],
  step: { at: 1, of: 1 },
  startedAt: '2026-12-24T15:40:00.000Z',
  endsAt: '2026-12-25T15:40:00.000Z',
  usableUntil: '2027-01-01T15:40:00.000Z',
  earliestAt: '2026-12-25T15:40:00.000Z',
  startedHere: true,
  used: false,
};
const NOW = { kind: 'now', method: 'passkey' };
const FACTS = { choice: NOW, maskedEmail: 'p•••@example.test', afterLoss: [] };

describe('what the relay says about the ways', () => {
  it.each([
    [NOW],
    [{ kind: 'now', method: 'totp' }],
    [{ kind: 'after_wait', method: 'email', why: 'only_email' }],
    [{ kind: 'after_wait', method: 'totp', why: 'lost' }],
    [{ kind: 'sign_in_again', method: 'email' }],
    [{ kind: 'none' }],
  ])('reads the choice %j', (choice) => {
    expect(readFacts({ ...FACTS, choice })?.choice).toEqual(choice);
  });

  it('reads a time as text or as a number', () => {
    const until = Date.UTC(2026, 11, 25, 15, 40);
    for (const given of [until, new Date(until).toISOString()]) {
      expect(readFacts({ ...FACTS, choice: { kind: 'settling', until: given } })?.choice).toEqual({
        kind: 'settling',
        until,
      });
    }
  });

  it.each([
    [{ kind: 'now', method: 'email' }],
    [{ kind: 'now' }],
    [{ kind: 'after_wait', method: 'passkey', why: 'lost' }],
    [{ kind: 'after_wait', method: 'email' }],
    [{ kind: 'settling', until: 'soon' }],
    [{ kind: 'sign_in_again' }],
    [{ kind: 'later' }],
    [null],
  ])('takes the choice %j for no answer', (choice) => {
    expect(readFacts({ ...FACTS, choice })).toBeNull();
  });

  it('reads what follows a loss, the wait and the starts', () => {
    const facts = readFacts({
      ...FACTS,
      afterLoss: [
        { lost: ['passkey'], choice: { kind: 'after_wait', method: 'totp', why: 'lost' } },
        { lost: ['key'], choice: NOW },
        { lost: ['passkey', 'totp'], choice: { kind: 'soon' } },
      ],
      firstSetupRefused: true,
      starts: { left: 1, oneFrom: null, twoFrom: '2027-01-03T15:40:00.000Z' },
      wait: WAIT,
    });
    expect(facts).toMatchObject({
      maskedEmail: 'p•••@example.test',
      afterLoss: [
        { lost: ['passkey'], choice: { kind: 'after_wait', method: 'totp', why: 'lost' } },
      ],
      firstSetupRefused: true,
      starts: { left: 1, oneFrom: null, twoFrom: Date.UTC(2027, 0, 3, 15, 40) },
      wait: { id: 'w1', state: 'waiting', endsAt: Date.UTC(2026, 11, 25, 15, 40), used: false },
    });
  });

  it('knows no wait, a starting one, and one that does not look as agreed', () => {
    expect(readFacts(FACTS)).toMatchObject({ wait: null, starts: null, firstSetupRefused: false });
    expect(readFacts({ ...FACTS, wait: { state: 'starting' } })?.wait).toBe('starting');
    expect(readFacts({ ...FACTS, wait: { ...WAIT, used: 'no' } })).toBeNull();
    expect(readFacts({ ...FACTS, wait: { ...WAIT, state: 'paused' } })).toBeNull();
    expect(readFacts({ ...FACTS, wait: { ...WAIT, endsAt: null } })).toBeNull();
  });

  it.each([
    [[200, FACTS] as const, true],
    [[200, { choice: 'now' }] as const, false],
    [[404, refusal('NOT_FOUND')] as const, false],
    [[503, refusal('UNAVAILABLE')] as const, false],
    [null, false],
  ])('asks the relay: %j', async (reply, isKnown) => {
    const { check, sent } = relay({ 'GET /v1/messenger/identity-check': reply });
    expect((await check.choiceNow()) !== null).toBe(isKnown);
    expect(sent).toEqual([{ name: 'GET /v1/messenger/identity-check', body: null }]);
  });
});

describe('the check and the permission', () => {
  const CHECK = 'POST /v1/messenger/identity-check';
  const PERMISSION = 'POST /v1/messenger/reset-permissions';

  it.each([
    [{ way: 'now' } as const],
    [{ way: 'after_wait', waitId: 'w1' } as const],
    [{ way: 'first_setup', lost: ['passkey'] } as const],
  ])('names the way of the screen in both requests: %j', async (way) => {
    const { check, sent } = relay({
      [CHECK]: [200, { checkId: 'c1', method: 'totp' }],
      [PERMISSION]: [200, { permissionId: 'p1', expiresAt: '2026-12-25T15:50:00.000Z' }],
    });
    expect(await check.begin(way)).toEqual({ kind: 'check', checkId: 'c1', method: 'totp' });
    const proof = { method: 'totp', code: ' 123456 ' } as const;
    expect(await check.prove({ way, checkId: 'c1', proof })).toEqual({
      kind: 'permission',
      permissionId: 'p1',
    });
    expect(sent).toEqual([
      { name: CHECK, body: way },
      { name: PERMISSION, body: { ...way, stepUpProof: 'proof-code' } },
    ]);
  });

  it.each([
    [[409, refusal('WAY_NOT_OPEN')] as const, 'way_not_open'],
    [[403, refusal('STEP_UP_REQUIRED')] as const, 'refused'],
    [[429, refusal('RATE_LIMITED')] as const, 'refused'],
    [[200, {}] as const, 'refused'],
    [null, 'refused'],
  ])('a check that does not open: %j is %s', async (reply, kind) => {
    const { check } = relay({ [CHECK]: reply });
    expect(await check.begin({ way: 'now' })).toEqual({ kind });
  });

  it('takes a code of six digits for the app, and anything else for a recovery code', async () => {
    const { check, proofs } = relay({ [PERMISSION]: [200, { permissionId: 'p1' }] });
    const way = { way: 'now' } as const;
    await check.prove({ way, checkId: 'c1', proof: { method: 'totp', code: '123456' } });
    await check.prove({ way, checkId: 'c1', proof: { method: 'totp', code: 'abcd-efgh' } });
    await check.prove({ way, checkId: 'c1', proof: { method: 'email', code: '654321' } });
    expect(proofs).toEqual([
      { method: 'totp', code: '123456' },
      { method: 'recovery_code', code: 'abcd-efgh' },
      { method: 'email', code: '654321' },
    ]);
  });

  const failing = (error: unknown) => async (): Promise<never> => {
    throw error;
  };
  it.each([
    ['passkey', new Error('Passkey prompt was cancelled.'), 'passkey_failed'],
    ['passkey', new RelayApiError(400, 'STEP_UP_FAILED', 'No.'), 'passkey_failed'],
    ['passkey', new RelayApiError(429, 'RATE_LIMITED', 'No.'), 'refused'],
    ['totp', new RelayApiError(400, 'STEP_UP_FAILED', 'No.'), 'wrong_code'],
    ['email', new RelayApiError(400, 'STEP_UP_EXPIRED', 'No.'), 'wrong_code'],
    ['totp', new RelayApiError(429, 'RATE_LIMITED', 'No.'), 'refused'],
    ['email', new TypeError('failed'), 'refused'],
  ] as const)('a proof by %s that fails with %s is %s', async (method, error, problem) => {
    const { check, sent } = relay(
      {},
      { passkeyProof: failing(error), verifyStepUp: failing(error) },
    );
    const proof = method === 'passkey' ? { method } : { method, code: '123456' };
    expect(await check.prove({ way: { way: 'now' }, checkId: 'c1', proof })).toEqual({
      kind: 'problem',
      problem,
    });
    // Without a proof nothing is asked of the messenger's routes.
    expect(sent).toEqual([]);
  });

  it.each([[[403, refusal('STEP_UP_REQUIRED')] as const], [[200, {}] as const], [null]])(
    'a permission that is not given is one refusal: %j',
    async (reply) => {
      const { check } = relay({ [PERMISSION]: reply });
      const proof = { method: 'passkey' } as const;
      expect(await check.prove({ way: { way: 'now' }, checkId: 'c1', proof })).toEqual({
        kind: 'problem',
        problem: 'refused',
      });
    },
  );

  it('ties a permission to the new key', async () => {
    const path = 'PUT /v1/messenger/reset-permissions/p%2F1/key';
    const { check, sent } = relay({ [path]: [200, {}] });
    expect(await check.bind('p/1', 'key')).toBe(true);
    expect(sent).toEqual([{ name: path, body: { masterKey: 'key' } }]);
    expect(await relay({}).check.bind('p1', 'key')).toBe(false);
  });

  it('says whether the email was sent', async () => {
    expect(await relay({}).check.sendCode('c1')).toBe(true);
    const failed = relay({}, { sendStepUpEmail: failing(new TypeError('failed')) });
    expect(await failed.check.sendCode('c1')).toBe(false);
  });
});

describe('the wait', () => {
  const CHECK = 'POST /v1/messenger/reset-waits/check';
  const START = 'POST /v1/messenger/reset-waits';
  const code = { method: 'email', code: '123456' } as const;

  it.each([
    [
      [200, { checkId: 'c1', method: 'email' }] as const,
      { kind: 'check', checkId: 'c1', method: 'email' },
    ],
    [[200, { checkId: 'c1' }] as const, { kind: 'check', checkId: 'c1', method: null }],
    [[200, { wait: { state: 'starting' } }] as const, { kind: 'wait', wait: 'starting' }],
    [
      [429, refusal('WAIT_LIMIT', { possibleAt: '2027-01-03T15:40:00.000Z' })] as const,
      { kind: 'limit', possibleAt: Date.UTC(2027, 0, 3, 15, 40) },
    ],
    [
      [409, refusal('WAIT_LIMIT', { reason: 'limit' })] as const,
      { kind: 'limit', possibleAt: null },
    ],
    [[403, refusal('STEP_UP_REQUIRED')] as const, { kind: 'refused' }],
    [null, { kind: 'refused' }],
  ])('before the proof: %j', async (reply, expected) => {
    const { check, sent } = relay({ [CHECK]: reply });
    expect(await check.beginWait(['passkey'])).toEqual(expected);
    expect(sent).toEqual([{ name: CHECK, body: { lost: ['passkey'] } }]);
  });

  it('returns a wait that runs already', async () => {
    const { check } = relay({ [CHECK]: [200, { wait: WAIT }] });
    expect(await check.beginWait([])).toMatchObject({ kind: 'wait', wait: { id: 'w1' } });
  });

  it.each([
    [[200, { wait: WAIT }] as const, 'started'],
    [[200, WAIT] as const, 'started'],
    [[200, { wait: { state: 'starting' } }] as const, 'started'],
    [[409, refusal('WAIT_NOT_STARTED', { reason: 'email' })] as const, 'not_started'],
    [[403, refusal('STEP_UP_REQUIRED')] as const, 'not_started'],
    [[503, refusal('UNAVAILABLE')] as const, 'unclear'],
    [[500, refusal('INTERNAL_ERROR')] as const, 'unclear'],
    [[200, {}] as const, 'unclear'],
    [null, 'unclear'],
  ])('the start: %j is %s', async (reply, kind) => {
    const { check, sent } = relay({ [START]: reply });
    const result = await check.startWait({ lost: ['totp'], checkId: 'c1', proof: code });
    expect(result.kind).toBe(kind);
    expect(sent).toEqual([{ name: START, body: { lost: ['totp'], stepUpProof: 'proof-code' } }]);
  });

  it.each([
    [{ reason: 'email' }, 'email', null],
    [
      { reason: 'limit', possibleAt: '2027-01-03T15:40:00.000Z' },
      'limit',
      Date.UTC(2027, 0, 3, 15, 40),
    ],
    [{ reason: 'refused' }, 'refused', null],
    [undefined, 'refused', null],
  ])('"has not begun" with the reason of %j', async (details, reason, possibleAt) => {
    const { check } = relay({ [START]: [409, refusal('WAIT_NOT_STARTED', details)] });
    expect(await check.startWait({ lost: [], checkId: 'c1', proof: code })).toEqual({
      kind: 'not_started',
      reason,
      possibleAt,
    });
  });

  it('a wrong code reaches no route of the wait', async () => {
    const wrong = async (): Promise<never> => {
      throw new RelayApiError(400, 'STEP_UP_FAILED', 'No.');
    };
    const { check, sent } = relay({}, { verifyStepUp: wrong });
    expect(await check.startWait({ lost: [], checkId: 'c1', proof: code })).toEqual({
      kind: 'wrong_code',
    });
    expect(sent).toEqual([]);
  });

  it('tells the relay that a wait that is over was shown', async () => {
    const { check, sent } = relay({});
    await check.waitShown('w1');
    expect(sent).toEqual([{ name: 'PUT /v1/messenger/reset-waits/w1/shown', body: null }]);
  });

  const STOP = 'DELETE /v1/messenger/reset-waits/w1';
  const STARTS = { left: 1, oneFrom: null, twoFrom: '2027-01-03T15:40:00.000Z' };
  const starts = { left: 1, oneFrom: null, twoFrom: Date.UTC(2027, 0, 3, 15, 40) };
  it.each([
    [
      [200, { result: 'stopped', used: false, starts: STARTS }],
      { kind: 'stopped', used: false, starts },
    ],
    [[200, { result: 'stopped', used: true }], { kind: 'stopped', used: true, starts: null }],
    // Without the field nobody may say that nothing was changed.
    [[200, { result: 'stopped' }], { kind: 'stopped', used: 'unknown', starts: null }],
    [[200, { result: 'nothing', starts: STARTS }], { kind: 'nothing', starts }],
    [[200, {}], { kind: 'unclear' }],
    [[404, refusal('NOT_FOUND')], { kind: 'unclear' }],
    [[503, refusal('UNAVAILABLE')], { kind: 'unclear' }],
    [null, { kind: 'unclear' }],
  ] as const)('stopping: %j', async (reply, expected) => {
    const { check, sent } = relay({ [STOP]: reply });
    expect(await check.stopWait('w1')).toEqual(expected);
    expect(sent).toEqual([{ name: STOP, body: null }]);
  });

  it.each([
    ['stopped', 'stopped'],
    ['factor_changed', 'factor_changed'],
    ['expired', 'expired'],
    ['stronger_used', 'stronger_used'],
    ['continued', 'continued'],
    ['account', 'other'],
    [undefined, 'other'],
  ])('a wait that is over for %s reads as %s', (reason, expected) => {
    const wait = { ...WAIT, state: 'over', ...(reason === undefined ? {} : { reason }) };
    expect(readFacts({ ...FACTS, wait })?.wait).toMatchObject({ state: 'over', reason: expected });
  });

  it('a wait that runs has no reason', () => {
    expect(readFacts({ ...FACTS, wait: { ...WAIT, reason: 'stopped' } })?.wait).toMatchObject({
      reason: null,
    });
  });
});
