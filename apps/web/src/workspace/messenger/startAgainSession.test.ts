import type { KeyPath, PathResult, RealState } from '@dayflow/messenger';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  Begun,
  Choice,
  IdentityCheck,
  IdentityFacts,
  Proved,
  Wait,
  WaitBegun,
  WaitStarted,
  WaitStopped,
  Way,
} from './identityCheck';
import type { KeySession } from './keySession';
import { createObservable } from './observable';
import {
  createStartAgainSession,
  type StartAgainEntry,
  type StartAgainExit,
  type StartAgainView,
} from './startAgainSession';

const KEY = 'EsT7 k2Pq 9aBc dW4x EsT7 k2Pq 9aBc dW4x EsT7 k2Pq 9aBc dW4x';
const MARKS = { storageKeyId: null, identityKey: null, backupVersion: null };
const COMPLETE: RealState = { kind: 'complete', thisDevice: 'lacks_keys', marks: MARKS };
const INTERRUPTED: RealState = { kind: 'no_usable_setup', holdsKeys: false, marks: MARKS };
const DONE: PathResult = { kind: 'done', variant: 'start_again', rescue: 'nothing_to_do' };
const PASSKEY: Choice = { kind: 'now', method: 'passkey' };
const ONLY_EMAIL: Choice = { kind: 'after_wait', method: 'email', why: 'only_email' };
const WAIT: Wait = {
  id: 'w1',
  state: 'waiting',
  method: 'email',
  lost: [],
  step: { at: 1, of: 1 },
  endsAt: 2,
  usableUntil: 3,
  earliestAt: 2,
  startedHere: true,
  used: false,
  reason: null,
};
const facts = (choice: Choice, more: Partial<IdentityFacts> = {}): IdentityFacts => ({
  choice,
  maskedEmail: 'p•••@example.test',
  afterLoss: [],
  firstSetupRefused: false,
  starts: { left: 3, oneFrom: null, twoFrom: null },
  wait: null,
  ...more,
});

interface World {
  /** In this order; the last repeats. */
  answers: readonly (IdentityFacts | null)[];
  begun: Begun;
  proved: readonly Proved[];
  waitBegun: readonly WaitBegun[];
  waitStarted: readonly WaitStarted[];
  stopped: readonly WaitStopped[];
  results: readonly PathResult[];
  real: RealState;
  /** The work waits for this. */
  hold: Promise<void>;
}

const start = (entry: StartAgainEntry, given: Partial<World> = {}) => {
  const world: World = {
    answers: [facts(PASSKEY)],
    begun: { kind: 'check', checkId: 'c1', method: null },
    proved: [{ kind: 'permission', permissionId: 'p1' }],
    waitBegun: [{ kind: 'check', checkId: 'w-c1', method: null }],
    waitStarted: [{ kind: 'started', wait: WAIT }],
    stopped: [{ kind: 'stopped', used: false, starts: null }],
    results: [DONE],
    real: entry.at === 'I1' ? INTERRUPTED : COMPLETE,
    hold: Promise.resolve(),
    ...given,
  };
  const calls: string[] = [];
  const ways: Way[] = [];
  const paths: KeyPath[] = [];
  const exits: StartAgainExit[] = [];
  const counts = {
    asked: 0,
    proved: 0,
    waitBegun: 0,
    waitStarted: 0,
    stopped: 0,
    made: 0,
    over: 0,
  };
  const at = <T>(list: readonly T[], index: number): T => {
    const value = list[Math.min(index, list.length - 1)];
    if (value === undefined) throw new Error('nothing prepared');
    return value;
  };
  const check: IdentityCheck = {
    choiceNow: async () => at(world.answers, counts.asked++),
    begin: async (way) => {
      ways.push(way);
      calls.push('begin');
      return world.begun;
    },
    sendCode: async (checkId) => {
      calls.push(`code ${checkId}`);
      return true;
    },
    prove: async ({ way, checkId, proof }) => {
      ways.push(way);
      calls.push(`prove ${checkId} ${proof.method}`);
      return at(world.proved, counts.proved++);
    },
    bind: async () => true,
    beginWait: async (lost) => {
      calls.push(`beginWait ${lost.join('+')}`);
      const begun = at(world.waitBegun, counts.waitBegun++);
      return begun.kind === 'check' ? { ...begun, checkId: `w-c${counts.waitBegun}` } : begun;
    },
    startWait: async ({ lost, checkId, proof }) => {
      calls.push(`startWait ${lost.join('+')} ${checkId} ${proof.code}`);
      return at(world.waitStarted, counts.waitStarted++);
    },
    waitShown: async (waitId) => {
      calls.push(`shown ${waitId}`);
    },
    stopWait: async (waitId) => {
      calls.push(`stop ${waitId}`);
      return at(world.stopped, counts.stopped++);
    },
  };
  const shown = createObservable<KeySession | null>(null);
  const session = createStartAgainSession(
    {
      check,
      keys: {
        inspect: async () => world.real,
        prepare: async () => {
          counts.made += 1;
          return {
            text: KEY,
            prepared: { kind: 'prepared_key' },
            confirms: (typed) => typed.replace(/\s/g, '') === '9aBcdW4x',
          };
        },
        run: async (path) => {
          paths.push(path);
          await world.hold;
          return at(world.results, paths.length - 1);
        },
        settleKeptStores: async () => undefined,
        hasKeptStore: createObservable(false),
      },
      shown,
      devices: async () => [],
      onExit: (exit) => exits.push(exit),
      onOver: () => {
        counts.over += 1;
      },
    },
    entry,
  );
  const view = (): StartAgainView => session.state.getSnapshot().view;
  const on = async <S extends StartAgainView['screen']>(screen: S) => {
    await vi.waitFor(() => expect(view().screen).toBe(screen));
    const now = view();
    if (now.screen !== screen) throw new Error('moved on');
    return now as Extract<StartAgainView, { readonly screen: S }>;
  };
  /** K1 and K2 with the right answers. */
  const saveKey = async (): Promise<KeySession> => {
    await on('keys');
    const key = shown.getSnapshot();
    if (key === null) throw new Error('no key session');
    await vi.waitFor(() => expect(key.text.getSnapshot()).toBe(KEY));
    key.send({ type: 'saved' });
    expect(key.confirm('9aBc dW4x')).toBeNull();
    return key;
  };
  return { world, session, shown, view, on, saveKey, calls, ways, paths, exits, counts };
};

beforeEach(() => {
  vi.stubGlobal('window', {
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
});
afterEach(() => vi.unstubAllGlobals());

const FROM_R1 = { at: 'L1', origin: 'R1' } as const;

describe('from L1 to the work', () => {
  it('asks the relay first, makes the key, checks that it’s the person, and only then works', async () => {
    const run = start(FROM_R1);
    expect(await run.on('L1')).toMatchObject({ isChecking: false, devices: [] });
    run.session.ask();
    expect(await run.on('L2')).toMatchObject({ answer: 'now', method: 'passkey', notice: null });
    // Nothing was made or asked of the check so far.
    expect([run.counts.made, run.calls]).toEqual([0, []]);
    run.session.goOn();
    const key = await run.saveKey();
    expect(await run.on('P1')).toMatchObject({ method: 'passkey', problem: null });
    await vi.waitFor(() => expect(run.view()).toMatchObject({ isWorking: false }));
    // The key waits, hidden, and nothing has run.
    expect([run.shown.getSnapshot(), run.paths]).toEqual([null, []]);
    run.session.confirm('');
    await vi.waitFor(() =>
      expect(run.paths).toEqual([{ kind: 'start_again', permissionId: 'p1' }]),
    );
    expect(run.shown.getSnapshot()).toBe(key);
    expect(run.ways).toEqual([{ way: 'now' }, { way: 'now' }]);
    expect(run.calls).toEqual(['begin', 'prove c1 passkey']);
    await vi.waitFor(() => expect(key.state.getSnapshot().screen).toBe('K4'));
    expect(run.counts.over).toBe(1);
    expect(key.text.getSnapshot()).toBeNull();
  });

  it.each([[null], [facts(PASSKEY, { wait: 'starting' })]])(
    'a missing answer never opens P2, and nothing can go on: %j',
    async (answer) => {
      const run = start(FROM_R1, { answers: [answer] });
      await run.on('L1');
      run.session.ask();
      expect(await run.on('L2')).toMatchObject({ answer: 'none', method: null });
      run.session.goOn();
      expect(run.view().screen).toBe('L2');
      expect(run.counts.made).toBe(0);
    },
  );

  it.each([
    [{ kind: 'settling', until: 9 }],
    [{ kind: 'sign_in_again', method: 'totp' }],
    [{ kind: 'none' }],
  ] as const)('%j leads to P2 before any key is made', async (choice) => {
    const run = start(FROM_R1, { answers: [facts(choice)] });
    await run.on('L1');
    run.session.ask();
    expect(await run.on('P2')).toMatchObject({ reason: choice, throwAwayKey: false });
    expect(run.counts.made).toBe(0);
  });

  it('a wait that runs takes the place of L2', async () => {
    const run = start(FROM_R1, { answers: [facts(PASSKEY, { wait: WAIT })] });
    await run.on('L1');
    run.session.ask();
    expect(await run.on('W1')).toMatchObject({ wait: WAIT });
  });

  it('stopping before the key is confirmed closes, and nothing was asked of the check', async () => {
    const run = start(FROM_R1);
    await run.on('L1');
    run.session.ask();
    await run.on('L2');
    run.session.goOn();
    await run.on('keys');
    const key = run.shown.getSnapshot();
    key?.send({ type: 'close' });
    expect(key?.state.getSnapshot()).toMatchObject({
      screen: 'X1',
      path: { soFar: 'nothing_deleted' },
    });
    key?.send({ type: 'stop' });
    expect(run.exits).toEqual([{ to: 'closed', stopped: null }]);
    expect([run.shown.getSnapshot(), run.counts.over, run.calls]).toEqual([null, 1, []]);
  });

  it('“Keep looking for my key” leads back to L1, and the key from there to R1', async () => {
    const run = start({ at: 'L2', origin: 'R1', notice: 'undone' });
    expect(await run.on('L2')).toMatchObject({ notice: 'undone' });
    run.session.back();
    await run.on('L1');
    run.session.enterKey();
    expect(run.exits).toEqual([{ to: 'R1' }]);
    expect(run.counts.over).toBe(1);
  });
});

describe('P1', () => {
  const atP1 = async (given: Partial<World> = {}, entry: StartAgainEntry = FROM_R1) => {
    const run = start(entry, given);
    if (entry.at === 'L1') {
      await run.on('L1');
      run.session.ask();
      await run.on('L2');
      run.session.goOn();
    }
    const key = await run.saveKey();
    await run.on('P1');
    await vi.waitFor(() => expect(run.view()).toMatchObject({ isWorking: false }));
    return { ...run, key };
  };

  it('sends a code by email when it opens, and a new one when asked', async () => {
    const run = await atP1(
      { begun: { kind: 'check', checkId: 'c1', method: 'email' } },
      { at: 'I1' },
    );
    expect(run.view()).toMatchObject({ method: 'email', maskedEmail: 'p•••@example.test' });
    run.session.sendNewCode();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ isCodeNew: true }));
    expect(run.calls).toEqual(['begin', 'code c1', 'code c1']);
  });

  it.each([['passkey_failed'], ['wrong_code']] as const)(
    'a %s keeps the key and the check',
    async (problem) => {
      const run = await atP1({
        proved: [
          { kind: 'problem', problem },
          { kind: 'permission', permissionId: 'p2' },
        ],
      });
      run.session.confirm('');
      await vi.waitFor(() => expect(run.view()).toMatchObject({ problem, problems: 1 }));
      expect(run.key.text.getSnapshot()).toBe(KEY);
      run.session.confirm('');
      await vi.waitFor(() => expect(run.paths).toHaveLength(1));
      expect(run.calls).toEqual(['begin', 'prove c1 passkey', 'prove c1 passkey']);
    },
  );

  it('a refusal is told, and the relay is asked again', async () => {
    const run = await atP1({ proved: [{ kind: 'problem', problem: 'refused' }] });
    const before = run.counts.asked;
    run.session.confirm('');
    await vi.waitFor(() => expect(run.view()).toMatchObject({ problem: 'refused' }));
    expect(run.counts.asked).toBeGreaterThan(before);
    // The proof went with the try, so the next one opens a new check.
    run.session.confirm('');
    await vi.waitFor(() => expect(run.calls.filter((call) => call === 'begin')).toHaveLength(2));
  });

  it('if the choice has become another one, P2 says to throw the new key away', async () => {
    const settling: Choice = { kind: 'settling', until: 9 };
    const run = await atP1({
      // L2, P1 as it opens, then after the refusal.
      answers: [facts(PASSKEY), facts(PASSKEY), facts(settling)],
      proved: [{ kind: 'problem', problem: 'refused' }],
    });
    run.session.confirm('');
    expect(await run.on('P2')).toMatchObject({ reason: settling, throwAwayKey: true });
    expect(run.key.text.getSnapshot()).toBeNull();
  });

  it('a way that is not open leads where the new choice leads, and to no other way', async () => {
    const run = start(FROM_R1, {
      answers: [facts(PASSKEY), facts(PASSKEY), facts({ kind: 'none' })],
      begun: { kind: 'way_not_open' },
    });
    await run.on('L1');
    run.session.ask();
    await run.on('L2');
    run.session.goOn();
    await run.saveKey();
    expect(await run.on('P2')).toMatchObject({ reason: { kind: 'none' }, throwAwayKey: true });
    expect(run.calls).toEqual(['begin']);
  });

  it('stopping forgets the key and says what this try changed', async () => {
    const run = await atP1();
    run.session.close();
    expect(run.exits).toEqual([{ to: 'closed', stopped: 'nothing_changed' }]);
    expect(run.key.text.getSnapshot()).toBeNull();
    expect(run.paths).toEqual([]);
  });

  it('“I can’t use this any more” leads to the wait with the next way, without the key', async () => {
    const next: Choice = { kind: 'after_wait', method: 'totp', why: 'lost' };
    const run = await atP1({
      answers: [facts(PASSKEY, { afterLoss: [{ lost: ['passkey'], choice: next }] })],
    });
    run.session.cantUse();
    const w0 = await run.on('W0');
    expect(w0.wait).toMatchObject({
      kind: 'ask',
      why: 'lost',
      lost: ['passkey'],
      method: 'totp',
      throwAwayKey: true,
    });
    expect(run.key.text.getSnapshot()).toBeNull();
  });

  it('without a next way, P2 names the one that is lost', async () => {
    const run = await atP1();
    run.session.cantUse();
    expect(await run.on('P2')).toMatchObject({
      reason: { kind: 'no_next_way', method: 'passkey' },
      throwAwayKey: true,
      lostPasskey: true,
    });
  });

  it('after I1 the next way counts at once, and the new key stays valid', async () => {
    const next: Choice = { kind: 'settling', until: 9 };
    const run = await atP1(
      {
        answers: [facts(PASSKEY, { afterLoss: [{ lost: ['passkey'], choice: next }] })],
        begun: { kind: 'check', checkId: 'c1', method: 'passkey' },
      },
      { at: 'I1' },
    );
    expect(run.ways).toEqual([{ way: 'first_setup', lost: [] }]);
    run.world.begun = { kind: 'check', checkId: 'c2', method: 'totp' };
    run.session.cantUse();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ screen: 'P1', method: 'totp' }));
    expect(run.ways.at(-1)).toEqual({ way: 'first_setup', lost: ['passkey'] });
    expect([run.key.text.getSnapshot(), run.counts.made]).toEqual([KEY, 1]);
  });

  it('a wait is never used while it is still waiting', async () => {
    const run = start(
      { at: 'after_wait', origin: 'R1', wait: { ...WAIT, state: 'ready' } },
      {
        answers: [facts({ kind: 'none' }, { wait: WAIT })],
      },
    );
    await run.saveKey();
    expect(await run.on('W1')).toMatchObject({ wait: WAIT });
    expect(run.calls).toEqual([]);
  });

  it('after a wait, both requests name it', async () => {
    const ready: Wait = { ...WAIT, state: 'ready' };
    const run = await atP1(
      { answers: [facts({ kind: 'none' }, { wait: ready })] },
      { at: 'after_wait', origin: 'R1', wait: ready },
    );
    expect(run.view()).toMatchObject({ method: 'email' });
    run.session.confirm('123456');
    await vi.waitFor(() => expect(run.paths).toHaveLength(1));
    expect(run.ways).toEqual([
      { way: 'after_wait', waitId: 'w1' },
      { way: 'after_wait', waitId: 'w1' },
    ]);
  });
});

describe('after I1', () => {
  it('a refusal because of an earlier setup leads to the normal way, with its sentence', async () => {
    const run = start(
      { at: 'I1' },
      {
        answers: [facts(PASSKEY), facts(PASSKEY), facts(PASSKEY, { firstSetupRefused: true })],
        results: [{ kind: 'refused' }],
      },
    );
    await run.saveKey();
    await run.on('P1');
    await vi.waitFor(() => expect(run.view()).toMatchObject({ isWorking: false }));
    expect(run.session.state.getSnapshot().said.afterThis).toBe('no_warning');
    run.session.confirm('');
    expect(await run.on('L2')).toMatchObject({ answer: 'now', notice: 'not_first' });
    expect(run.session.state.getSnapshot().said.afterThis).toBe('may_be_gone');
    expect(run.shown.getSnapshot()).toBeNull();
  });

  it('any other refusal stays on I1 with its notice, and a new key can be made', async () => {
    const run = start({ at: 'I1' }, { results: [{ kind: 'refused' }, DONE] });
    const key = await run.saveKey();
    await run.on('P1');
    await vi.waitFor(() => expect(run.view()).toMatchObject({ isWorking: false }));
    run.session.confirm('');
    await vi.waitFor(() =>
      expect(key.state.getSnapshot()).toMatchObject({
        screen: 'I1',
        notice: 'set_up_again_refused',
      }),
    );
    expect(run.shown.getSnapshot()).toBe(key);
    key.send({ type: 'set_up_again' });
    await vi.waitFor(() => expect(key.text.getSnapshot()).toBe(KEY));
    key.send({ type: 'saved' });
    expect(key.confirm('9aBc dW4x')).toBeNull();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ screen: 'P1', isWorking: false }));
    run.session.confirm('');
    await vi.waitFor(() => expect(key.state.getSnapshot().screen).toBe('K4'));
  });

  it('without any way, P2 comes before a key', async () => {
    const run = start({ at: 'I1' }, { answers: [facts({ kind: 'none' })] });
    expect(await run.on('P2')).toMatchObject({ reason: { kind: 'none' } });
    expect(run.counts.made).toBe(0);
    run.session.back();
    expect(run.exits).toEqual([{ to: 'back' }]);
  });
});

describe('W0', () => {
  const atW0 = async (given: Partial<World> = {}) => {
    const run = start(
      { at: 'L2', origin: 'R1', notice: null },
      {
        answers: [facts(ONLY_EMAIL)],
        ...given,
      },
    );
    await run.on('L2');
    run.session.goOn();
    await run.on('W0');
    await vi.waitFor(() => expect(run.calls).toContain('code w-c1'));
    return run;
  };
  const problem = (run: Awaited<ReturnType<typeof atW0>>) => {
    const now = run.view();
    return now.screen === 'W0' && now.wait.kind === 'ask' ? now.wait.problem : now.screen;
  };

  it('sends the code when it opens, and begins the wait with it', async () => {
    const run = await atW0();
    expect(run.calls).toEqual(['beginWait ', 'code w-c1']);
    run.session.confirm('123456');
    expect(await run.on('W1')).toMatchObject({ wait: WAIT });
    expect(run.calls.at(-1)).toBe('startWait  w-c1 123456');
    expect(run.counts.made).toBe(0);
  });

  it('sends nothing while no wait can be started', async () => {
    const starts = { left: 0, oneFrom: 30, twoFrom: 40 };
    const run = start(
      { at: 'L2', origin: 'R1', notice: null },
      {
        answers: [facts(ONLY_EMAIL, { starts })],
      },
    );
    await run.on('L2');
    run.session.goOn();
    expect((await run.on('W0')).wait).toMatchObject({ kind: 'no_start', possibleAt: 30 });
    expect(run.calls).toEqual([]);
  });

  it('after a failed email the old proof is never sent again', async () => {
    const run = await atW0({
      waitStarted: [
        { kind: 'not_started', reason: 'email', possibleAt: null },
        { kind: 'started', wait: WAIT },
      ],
    });
    run.session.confirm('111111');
    await vi.waitFor(() => expect(problem(run)).toBe('email_failed'));
    // The next press sends a new code and starts nothing.
    run.session.confirm('111111');
    await vi.waitFor(() => expect(run.view()).toMatchObject({ isCodeNew: true }));
    expect(run.calls).toEqual([
      'beginWait ',
      'code w-c1',
      'startWait  w-c1 111111',
      'beginWait ',
      'code w-c2',
    ]);
    run.session.confirm('222222');
    await run.on('W1');
    expect(run.calls.at(-1)).toBe('startWait  w-c2 222222');
  });

  it('no clear answer asks the relay before a word about the wait', async () => {
    const found = await atW0({
      answers: [facts(ONLY_EMAIL), facts(ONLY_EMAIL), facts(ONLY_EMAIL, { wait: WAIT })],
      waitStarted: [{ kind: 'unclear' }],
    });
    found.session.confirm('123456');
    expect(await found.on('W1')).toMatchObject({ wait: WAIT });

    const none = await atW0({ waitStarted: [{ kind: 'unclear' }] });
    none.session.confirm('123456');
    await vi.waitFor(() => expect(problem(none)).toBe('unclear'));
    none.session.checkAgain();
    await vi.waitFor(() => expect(problem(none)).toBe('not_begun'));
  });

  it('“Check again” without an answer still does not say that it has not begun', async () => {
    const run = await atW0({
      answers: [facts(ONLY_EMAIL), facts(ONLY_EMAIL), null],
      waitStarted: [{ kind: 'unclear' }],
    });
    run.session.confirm('123456');
    await vi.waitFor(() => expect(problem(run)).toBe('unclear'));
    run.session.checkAgain();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ wait: { problems: 2 } }));
    expect(problem(run)).toBe('unclear');
  });

  it('a wait that runs already is shown, and no second email goes out', async () => {
    const run = start(
      { at: 'L2', origin: 'R1', notice: null },
      {
        answers: [facts(ONLY_EMAIL)],
        waitBegun: [{ kind: 'wait', wait: WAIT }],
      },
    );
    await run.on('L2');
    run.session.goOn();
    expect(await run.on('W1')).toMatchObject({ wait: WAIT });
    expect(run.calls).toEqual(['beginWait ']);
  });
});

it('the dialog going away ends everything before the work, and nothing after it began', async () => {
  const before = start(FROM_R1);
  await before.on('L1');
  before.session.ask();
  await before.on('L2');
  before.session.goOn();
  const key = await before.saveKey();
  await before.on('P1');
  before.session.dialogClosed();
  expect([before.counts.over, key.text.getSnapshot()]).toEqual([1, null]);

  let finish = (): void => undefined;
  const hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const working = start(FROM_R1, { hold });
  await working.on('L1');
  working.session.ask();
  await working.on('L2');
  working.session.goOn();
  const second = await working.saveKey();
  await working.on('P1');
  await vi.waitFor(() => expect(working.view()).toMatchObject({ isWorking: false }));
  working.session.confirm('');
  await vi.waitFor(() => expect(second.state.getSnapshot().screen).toBe('K3'));
  working.session.dialogClosed();
  expect([working.shown.getSnapshot(), working.counts.over]).toEqual([second, 0]);
  finish();
  await vi.waitFor(() => expect(second.state.getSnapshot().screen).toBe('K4'));
  expect(working.counts.over).toBe(1);
});

describe('W1, the wait itself', () => {
  const AT_W1 = { at: 'W1', origin: 'R1', notice: null } as const;
  const READY: Wait = { ...WAIT, state: 'ready' };
  const waits = (wait: IdentityFacts['wait'], more: Partial<IdentityFacts> = {}) =>
    facts(ONLY_EMAIL, { wait, ...more });

  it('opens with what the relay says, and with what it offers beside the wait', async () => {
    const starts = { left: 0, oneFrom: 9, twoFrom: 9 };
    const run = start(AT_W1, { answers: [waits(WAIT, { choice: PASSKEY, starts })] });
    expect(await run.on('W1')).toMatchObject({
      wait: WAIT,
      choice: PASSKEY,
      starts,
      isStopping: false,
      later: null,
      notice: null,
    });
    expect(run.session.state.getSnapshot().said).toMatchObject({ soFar: 'nothing_deleted' });
  });

  it('without a wait, goes where the relay’s answer leads', async () => {
    const run = start({ ...AT_W1, notice: 'undone' }, { answers: [facts(PASSKEY)] });
    expect(await run.on('L2')).toMatchObject({ answer: 'now', notice: 'undone' });
  });

  it('keeps the notice of an interrupted try on W1', async () => {
    const run = start({ ...AT_W1, notice: 'undone' }, { answers: [waits(READY)] });
    expect(await run.on('W1')).toMatchObject({ notice: 'undone' });
  });

  it('a used wait changes what may be said', async () => {
    const run = start(AT_W1, { answers: [waits({ ...READY, used: true })] });
    await run.on('W1');
    expect(run.session.state.getSnapshot().said).toMatchObject({
      soFar: 'may_be_gone',
      offerKey: true,
      mentionCompleteSetup: true,
    });
  });

  it('after A2 no key is offered on a used wait, though a complete setup is there', async () => {
    const run = start(
      { at: 'W1', origin: 'A2', notice: null },
      { answers: [waits({ ...READY, used: true })], real: COMPLETE },
    );
    await run.on('W1');
    expect(run.session.state.getSnapshot().said).toMatchObject({
      offerKey: false,
      mentionCompleteSetup: false,
      noKeyWorks: true,
    });
  });

  it('"Go on" leads through K1 and K2 to P1 with this wait, and to the work', async () => {
    const run = start(AT_W1, { answers: [waits(READY)] });
    await run.on('W1');
    run.session.useWait();
    await run.saveKey();
    expect(await run.on('P1')).toMatchObject({ method: 'email' });
    await vi.waitFor(() => expect(run.view()).toMatchObject({ isWorking: false }));
    run.session.confirm('123456');
    await vi.waitFor(() => expect(run.paths).toHaveLength(1));
    const way = { way: 'after_wait', waitId: 'w1' };
    expect(run.ways).toEqual([way, way]);
  });

  it('a wait that still runs cannot be used', async () => {
    const run = start(AT_W1, { answers: [waits(WAIT)] });
    await run.on('W1');
    run.session.useWait();
    expect(run.view().screen).toBe('W1');
    expect(run.counts.made).toBe(0);
  });

  it('"Use my passkey after all" asks with the way that counts now', async () => {
    const lost: Wait = { ...WAIT, method: 'totp', lost: ['passkey'] };
    const run = start(AT_W1, { answers: [waits(lost, { choice: PASSKEY })] });
    await run.on('W1');
    run.session.useStronger();
    await run.saveKey();
    expect(await run.on('P1')).toMatchObject({ method: 'passkey' });
    await vi.waitFor(() => expect(run.ways).toEqual([{ way: 'now' }]));
  });

  it('offers no stronger way that the relay does not name', async () => {
    const run = start(AT_W1, { answers: [waits(WAIT)] });
    await run.on('W1');
    run.session.useStronger();
    expect(run.view().screen).toBe('W1');
  });

  it('"Enter my key" leads to R1, from where closing comes back', async () => {
    const run = start(AT_W1, { answers: [waits(WAIT)] });
    await run.on('W1');
    run.session.enterKey();
    expect(run.exits).toEqual([{ to: 'R1', fromWait: true }]);
  });

  it('stopped for certain and unused: L1 says that nothing was changed', async () => {
    const run = start(AT_W1, { answers: [waits(WAIT)] });
    await run.on('W1');
    run.session.stopWait();
    expect(run.view()).toMatchObject({ screen: 'W1', isStopping: true });
    expect(await run.on('L1')).toMatchObject({ notice: 'unused' });
    expect(run.calls).toEqual(['stop w1']);
    expect(run.exits).toEqual([]);
  });

  it.each([
    ['the wait was used', { ...READY, used: true }, { kind: 'stopped', used: true, starts: null }],
    ['the answer says so', READY, { kind: 'stopped', used: true, starts: null }],
    ['the answer does not say', READY, { kind: 'stopped', used: 'unknown', starts: null }],
  ] as const)(
    'stopped, and %s: the routing decides, and nothing says "nothing was changed"',
    async (_name, wait, stopped) => {
      const run = start(AT_W1, { answers: [waits(wait)], stopped: [stopped] });
      await run.on('W1');
      run.session.stopWait();
      await vi.waitFor(() => expect(run.exits).toEqual([{ to: 'back', stoppedWait: 'used' }]));
    },
  );

  it.each(['I1', 'A2'] as const)(
    'stopped after %s: back to that screen, with the notice',
    async (origin) => {
      const run = start({ at: 'W1', origin, notice: null }, { answers: [waits(WAIT)] });
      await run.on('W1');
      run.session.stopWait();
      await vi.waitFor(() => expect(run.exits).toEqual([{ to: 'back', stoppedWait: 'unused' }]));
    },
  );

  it('no clear answer to "Stop": stays, says so, and can be tried again', async () => {
    const run = start(AT_W1, {
      answers: [waits(WAIT)],
      stopped: [
        { kind: 'unclear' },
        { kind: 'unclear' },
        { kind: 'stopped', used: false, starts: null },
      ],
    });
    await run.on('W1');
    run.session.stopWait();
    await vi.waitFor(() =>
      expect(run.view()).toMatchObject({ unclearStops: 1, isStopping: false }),
    );
    run.session.stopWait();
    await vi.waitFor(() =>
      expect(run.view()).toMatchObject({ unclearStops: 2, isStopping: false }),
    );
    run.session.stopWait();
    await run.on('L1');
    expect(run.calls).toEqual(['stop w1', 'stop w1', 'stop w1']);
  });

  it('a second press while it stops sends nothing', async () => {
    const run = start(AT_W1, { answers: [waits(WAIT)] });
    await run.on('W1');
    run.session.stopWait();
    run.session.stopWait();
    await run.on('L1');
    expect(run.calls).toEqual(['stop w1']);
  });

  it('nothing left to stop: shows how the relay says it ended', async () => {
    const over: Wait = { ...WAIT, state: 'over', reason: 'expired' };
    const run = start(AT_W1, {
      answers: [waits(READY), waits(over)],
      stopped: [{ kind: 'nothing', starts: null }],
    });
    await run.on('W1');
    run.session.stopWait();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ screen: 'W1', wait: over }));
    expect(run.calls).toEqual(['stop w1', 'shown w1']);
  });

  it('the wait ends while W1 is open: nothing changes until "Continue"', async () => {
    const run = start(AT_W1, { answers: [waits(WAIT), waits(READY)] });
    await run.on('W1');
    run.session.checkWait();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ wait: WAIT, later: READY }));
    // Asking again changes nothing while the line stands.
    run.session.checkWait();
    expect(run.counts.asked).toBe(2);
    run.session.continueWait();
    expect(run.view()).toMatchObject({ screen: 'W1', wait: READY, later: null });
  });

  it('stopped elsewhere while W1 is open: "Continue" shows why it ended', async () => {
    const over: Wait = { ...WAIT, state: 'over', reason: 'stopped' };
    const run = start(AT_W1, { answers: [waits(WAIT), waits(over)] });
    await run.on('W1');
    run.session.checkWait();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ later: over }));
    expect(run.calls).toEqual([]);
    run.session.continueWait();
    expect(run.view()).toMatchObject({ wait: over, later: null });
    expect(run.calls).toEqual(['shown w1']);
  });

  it('no wait any more while W1 is open: "Continue" lets the routing decide', async () => {
    const run = start(AT_W1, { answers: [waits({ ...WAIT, startedHere: false }), waits(null)] });
    await run.on('W1');
    run.session.checkWait();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ later: 'gone' }));
    run.session.continueWait();
    expect(run.exits).toEqual([{ to: 'back' }]);
  });

  it('asking again with the same state moves nothing, and no answer changes nothing', async () => {
    const starts = { left: 1, oneFrom: null, twoFrom: 5 };
    const run = start(AT_W1, { answers: [waits(WAIT), null, waits(WAIT, { starts })] });
    await run.on('W1');
    run.session.checkWait();
    await vi.waitFor(() => expect(run.counts.asked).toBe(2));
    await vi.waitFor(() => expect(run.view()).toMatchObject({ isChecking: false, later: null }));
    run.session.checkWait();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ starts, later: null }));
  });

  it('a wait that is over is shown once, and the relay is told', async () => {
    const over: Wait = { ...WAIT, state: 'over', reason: 'stopped' };
    const run = start(AT_W1, { answers: [waits(over), facts(ONLY_EMAIL)] });
    await run.on('W1');
    expect(run.calls).toEqual(['shown w1']);
    // It is not asked about again.
    run.session.checkWait();
    expect(run.counts.asked).toBe(1);
    run.session.startAfterWait();
    expect(await run.on('L2')).toMatchObject({ answer: 'after_wait' });
  });

  it('over: "Look for my key" opens L1, but not where no key works', async () => {
    const over: Wait = { ...WAIT, state: 'over', reason: 'expired' };
    const run = start(AT_W1, { answers: [waits(over)] });
    await run.on('W1');
    run.session.lookForKey();
    expect(run.view()).toMatchObject({ screen: 'L1', notice: null });

    const broken = start(AT_W1, { answers: [waits(over)], real: INTERRUPTED });
    await broken.on('W1');
    broken.session.lookForKey();
    expect(broken.view().screen).toBe('W1');
  });

  it('over after I1: "Start again" leads back to I1', async () => {
    const over: Wait = { ...WAIT, state: 'over', reason: 'stopped' };
    const run = start({ at: 'W1', origin: 'I1', notice: null }, { answers: [waits(over)] });
    await run.on('W1');
    run.session.startAfterWait();
    await vi.waitFor(() => expect(run.exits).toEqual([{ to: 'back' }]));
  });

  it.each(['stronger_used', 'continued'] as const)('over by "%s" has no screen', async (reason) => {
    const run = start(AT_W1, { answers: [waits({ ...WAIT, state: 'over', reason })] });
    await vi.waitFor(() => expect(run.exits).toEqual([{ to: 'back' }]));
    expect(run.calls).toEqual([]);
  });

  it('"I can’t use my authenticator app" on a ready wait opens W0 for the second wait', async () => {
    const app: Wait = { ...READY, method: 'totp', lost: ['passkey'], usableUntil: 77 };
    const run = start(AT_W1, { answers: [waits(app)] });
    await run.on('W1');
    run.session.cantUse();
    expect(await run.on('W0')).toMatchObject({
      wait: { kind: 'ask', isSecond: true, method: 'email', lost: ['passkey', 'totp'] },
    });
    await vi.waitFor(() => expect(run.calls).toEqual(['beginWait passkey+totp', 'code w-c1']));
    // "Go back" returns to the wait.
    run.session.back();
    expect(await run.on('W1')).toMatchObject({ wait: app });
  });

  it('the second wait without a free start names the date, and leads back to W1', async () => {
    const app: Wait = { ...READY, method: 'totp', lost: ['passkey'], usableUntil: 77 };
    const starts = { left: 0, oneFrom: 99, twoFrom: 99 };
    const run = start(AT_W1, { answers: [waits(app, { starts })] });
    await run.on('W1');
    run.session.cantUse();
    expect(await run.on('W0')).toMatchObject({
      wait: { kind: 'no_start', reason: 'second_none_left', possibleAt: 99, usableUntil: 77 },
    });
    expect(run.calls).toEqual([]);
    run.session.back();
    await run.on('W1');
  });

  it('a wait that still runs cannot be followed by a second one', async () => {
    const app: Wait = { ...WAIT, method: 'totp', lost: ['passkey'] };
    const run = start(AT_W1, { answers: [waits(app)] });
    await run.on('W1');
    run.session.cantUse();
    expect(run.view().screen).toBe('W1');
  });

  it('before anybody knows whether it began: "Check again" shows what the relay knows then', async () => {
    const run = start(AT_W1, { answers: [waits('starting'), waits('starting'), waits(WAIT)] });
    expect(await run.on('W1')).toMatchObject({ wait: 'starting' });
    run.session.stopWait();
    expect(run.calls).toEqual([]);
    run.session.checkWait();
    await vi.waitFor(() => expect(run.counts.asked).toBe(2));
    await vi.waitFor(() =>
      expect(run.view()).toMatchObject({ wait: 'starting', isChecking: false }),
    );
    run.session.checkWait();
    await vi.waitFor(() => expect(run.view()).toMatchObject({ wait: WAIT }));
  });

  it('closing leaves the wait as it is', async () => {
    const run = start(AT_W1, { answers: [waits(WAIT)] });
    await run.on('W1');
    run.session.close();
    expect(run.exits).toEqual([{ to: 'closed', stopped: null }]);
    expect(run.calls).toEqual([]);
  });
});
