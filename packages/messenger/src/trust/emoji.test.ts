import type { MatrixClient } from 'matrix-js-sdk';
import {
  type CryptoApi,
  CryptoEvent,
  type ShowSasCallbacks,
  VerificationPhase,
  type VerificationRequest,
} from 'matrix-js-sdk/lib/crypto-api/index.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Comparisons, createComparisons, ENDS_AFTER_MS } from './emoji.js';

const ME = '@ann:test';
const BEN = '@ben:test';
const EVE = '@eve:test';
const SEVEN = ['Dog', 'Key', 'Tree', 'Moon', 'Hat', 'Fish', 'Bell'];
const EMOJI = SEVEN.map((name) => ({ symbol: `<${name}>`, name }));

class Emitter {
  readonly #listeners = new Map<string, Set<(...args: never[]) => void>>();
  on(name: string, listener: (...args: never[]) => void): this {
    this.#listeners.set(name, new Set([...(this.#listeners.get(name) ?? []), listener]));
    return this;
  }
  off(name: string, listener: (...args: never[]) => void): this {
    this.#listeners.get(name)?.delete(listener);
    return this;
  }
  emit(name: string, ...args: unknown[]): void {
    for (const listener of [...(this.#listeners.get(name) ?? [])]) {
      (listener as (...all: unknown[]) => void)(...args);
    }
  }
}

class FakeVerifier extends Emitter {
  shown: ShowSasCallbacks | null = null;
  readonly verify = vi.fn(() => new Promise<void>(() => undefined));
  readonly confirm = vi.fn(async (): Promise<void> => undefined);
  readonly mismatch = vi.fn();
  readonly cancel = vi.fn();
  getShowSasCallbacks(): ShowSasCallbacks | null {
    return this.shown;
  }
  show(sas: ShowSasCallbacks['sas']): void {
    const { confirm, mismatch, cancel } = this;
    this.shown = { sas, confirm, mismatch, cancel };
    this.emit('show_sas', this.shown);
  }
  showEmoji(): void {
    this.show({ emoji: SEVEN.map((name) => [`<${name}>`, name]) });
  }
}

class FakeRequest extends Emitter {
  phase = VerificationPhase.Requested;
  verifier: FakeVerifier | undefined;
  cancellationCode: string | null = null;
  constructor(
    readonly otherUserId: string,
    readonly otherDeviceId: string | undefined,
    readonly initiatedByMe: boolean,
  ) {
    super();
  }
  to(phase: VerificationPhase, code: string | null = null): void {
    this.phase = phase;
    this.cancellationCode = code;
    this.emit('change');
  }
  readonly accept = vi.fn(async (): Promise<void> => this.to(VerificationPhase.Ready));
  readonly cancel = vi.fn(
    async (): Promise<void> => this.to(VerificationPhase.Cancelled, 'm.user'),
  );
  readonly startVerification = vi.fn(async (_method: string): Promise<FakeVerifier> => {
    this.verifier = new FakeVerifier();
    this.phase = VerificationPhase.Started;
    return this.verifier;
  });
  /** The other side began with the emoji. */
  started(): FakeVerifier {
    this.verifier = new FakeVerifier();
    this.to(VerificationPhase.Started);
    return this.verifier;
  }
}

interface Setup {
  readonly trust: Comparisons;
  readonly sent: FakeRequest[];
  readonly onConfirmed: ReturnType<typeof vi.fn<() => void>>;
  readonly stopping: AbortController;
  /** What a fresh answer of the server says. */
  signed: Set<string>;
  confirmedPeople: Set<string>;
  /** The identity of Ben that the server names, and the one that this device compared. */
  identityOnServer: string | null;
  devices: Map<string, readonly [deviceId: string, signedByOwner: boolean][]>;
  failToSend: boolean;
  receive(request: FakeRequest): void;
  kind(): string | undefined;
}

function setup(): Setup {
  const matrix = new Emitter();
  const sent: FakeRequest[] = [];
  const onConfirmed = vi.fn((): void => undefined);
  const stopping = new AbortController();
  const state: Pick<
    Setup,
    'signed' | 'confirmedPeople' | 'devices' | 'failToSend' | 'identityOnServer'
  > = {
    signed: new Set(),
    confirmedPeople: new Set(),
    identityOnServer: 'identity-1',
    devices: new Map([[BEN, [['B1', true]]]]),
    failToSend: false,
  };
  const room = {
    getMyMembership: () => 'join',
    getMember: (userId: string) => (userId === BEN ? { membership: 'join' } : null),
  };
  const refreshed: string[] = [];
  const crypto = {
    requestDeviceVerification: async (userId: string, deviceId: string) => {
      if (state.failToSend) throw new Error('offline');
      const request = new FakeRequest(userId, deviceId, true);
      sent.push(request);
      return request;
    },
    userHasCrossSigningKeys: async (userId: string) => {
      refreshed.push(userId);
      return true;
    },
    getUserVerificationStatus: async (userId: string) => ({
      isCrossSigningVerified: () => state.confirmedPeople.has(userId),
    }),
    getUserCrossSigningKeys: async () => ({ master_key: { keys: { 'ed25519:x': 'identity-1' } } }),
    getDeviceVerificationStatus: async (userId: string, deviceId: string) => {
      const own = state.devices.get(userId)?.find(([id]) => id === deviceId);
      const isOwnSigned = refreshed.includes(ME) && state.signed.has(deviceId);
      const isSigned = userId === ME ? isOwnSigned : own?.[1] === true;
      return { signedByOwner: isSigned, crossSigningVerified: isSigned };
    },
    getUserDeviceInfo: async ([userId]: readonly string[]) =>
      new Map([[userId, new Map((state.devices.get(userId ?? '') ?? []).map(([id]) => [id, {}]))]]),
  } as unknown as CryptoApi;
  const trust = createComparisons({
    matrix: Object.assign(matrix, {
      getSafeUserId: () => ME,
      getDeviceId: () => 'A1',
      getRooms: () => [room],
      downloadKeysForUsers: async ([userId]: readonly string[]) => ({
        master_keys:
          state.identityOnServer === null
            ? {}
            : { [userId ?? '']: { keys: { 'ed25519:x': state.identityOnServer } } },
      }),
    }) as unknown as MatrixClient,
    crypto,
    stopped: stopping.signal,
    onConfirmed,
  });
  return Object.assign(state, {
    ...{ trust, sent, onConfirmed, stopping },
    receive: (request: FakeRequest) =>
      matrix.emit(
        CryptoEvent.VerificationRequestReceived,
        request as unknown as VerificationRequest,
      ),
    kind: () => trust.comparison.getSnapshot()?.kind,
  });
}

/** Lets what was started in the background go on. */
const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('a comparison with a device of my own', () => {
  it('asks, shows the same seven in order, and confirms after both agreed and the server shows it', async () => {
    const s = setup();
    const id = await s.trust.compareWithDevice('A2');
    expect(s.trust.comparison.getSnapshot()).toEqual({
      ...{ id, kind: 'waiting' },
      ...{ withUserId: ME, withDeviceId: 'A2' },
    });
    const [request] = s.sent;
    request?.to(VerificationPhase.Ready);
    await settle();
    expect(request?.startVerification).toHaveBeenCalledWith('m.sas.v1');
    expect(request?.verifier?.verify).toHaveBeenCalled();

    request?.verifier?.showEmoji();
    expect(s.trust.comparison.getSnapshot()).toMatchObject({
      ...{ id, kind: 'compare', iAgreed: false },
      emoji: EMOJI,
    });
    await s.trust.same();
    expect(s.trust.comparison.getSnapshot()).toMatchObject({ kind: 'compare', iAgreed: true });
    expect(request?.verifier?.confirm).toHaveBeenCalledTimes(1);
    expect(s.onConfirmed).not.toHaveBeenCalled();

    s.signed = new Set(['A1', 'A2']);
    request?.to(VerificationPhase.Done);
    await settle();
    expect(s.trust.comparison.getSnapshot()).toEqual({
      ...{ id, kind: 'confirmed' },
      ...{ withUserId: ME, withDeviceId: 'A2' },
    });
    expect(s.onConfirmed).toHaveBeenCalledTimes(1);
  });

  it('on the side that is asked: incoming, accept, compare, confirmed', async () => {
    const s = setup();
    const request = new FakeRequest(ME, 'A2', false);
    s.receive(request);
    expect(s.trust.comparison.getSnapshot()).toMatchObject({
      ...{ kind: 'incoming', withUserId: ME },
      withDeviceId: 'A2',
    });
    await s.trust.accept();
    expect(request.accept).toHaveBeenCalled();
    expect(s.kind()).toBe('waiting');
    expect(request.startVerification).not.toHaveBeenCalled();

    const verifier = request.started();
    expect(verifier.verify).toHaveBeenCalled();
    verifier.showEmoji();
    await s.trust.same();
    s.signed = new Set(['A1', 'A2']);
    request.to(VerificationPhase.Done);
    await settle();
    expect(s.kind()).toBe('confirmed');
  });

  it.each([
    ['only the other device', ['A2']],
    ['only this device', ['A1']],
    ['neither', []],
  ])('is not confirmed if the server shows the signature of %s', async (_name, signed) => {
    const s = setup();
    await s.trust.compareWithDevice('A2');
    s.sent[0]?.to(VerificationPhase.Ready);
    await settle();
    s.sent[0]?.verifier?.showEmoji();
    await s.trust.same();
    s.signed = new Set(signed);
    s.sent[0]?.to(VerificationPhase.Done);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(s.kind()).toBe('compare');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(s.kind()).toBe('ended');
    expect(s.onConfirmed).not.toHaveBeenCalled();
  });

  it('waits for a signature that arrives a moment later', async () => {
    const s = setup();
    await s.trust.compareWithDevice('A2');
    s.sent[0]?.to(VerificationPhase.Ready);
    await settle();
    s.sent[0]?.verifier?.showEmoji();
    await s.trust.same();
    s.sent[0]?.to(VerificationPhase.Done);
    await vi.advanceTimersByTimeAsync(3_000);
    s.signed = new Set(['A1', 'A2']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(s.kind()).toBe('confirmed');
  });

  it('cannot be with this device itself', async () => {
    const s = setup();
    await expect(s.trust.compareWithDevice('A1')).rejects.toThrow('not_possible');
    expect(s.sent).toEqual([]);
  });
});

describe('a comparison that does not confirm', () => {
  const comparing = async (): Promise<{ s: Setup; request: FakeRequest }> => {
    const s = setup();
    await s.trust.compareWithDevice('A2');
    const request = s.sent[0] as FakeRequest;
    request.to(VerificationPhase.Ready);
    await settle();
    request.verifier?.showEmoji();
    return { s, request };
  };

  it('"different" tells the other side and ends as different', async () => {
    const { s, request } = await comparing();
    await s.trust.different();
    expect(request.verifier?.mismatch).toHaveBeenCalled();
    expect(request.verifier?.confirm).not.toHaveBeenCalled();
    expect(s.kind()).toBe('different');
    // Nothing that follows can turn it into a confirmation.
    s.signed = new Set(['A1', 'A2']);
    request.to(VerificationPhase.Done);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(s.kind()).toBe('different');
    expect(s.onConfirmed).not.toHaveBeenCalled();
  });

  it('the other side said "different": different here too', async () => {
    const { s, request } = await comparing();
    await s.trust.same();
    request.to(VerificationPhase.Cancelled, 'm.mismatched_sas');
    expect(s.kind()).toBe('different');
  });

  it.each([
    ['stopped on the other side', 'm.user'],
    ['no answer in time', 'm.timeout'],
    ['an unknown reason', null],
  ])('%s: ended', async (_name, code) => {
    const { s, request } = await comparing();
    await s.trust.same();
    request.to(VerificationPhase.Cancelled, code);
    expect(s.kind()).toBe('ended');
    expect(s.onConfirmed).not.toHaveBeenCalled();
  });

  it('stopped here: the other side is told, and it has ended', async () => {
    const { s, request } = await comparing();
    await s.trust.stop();
    expect(request.cancel).toHaveBeenCalled();
    expect(s.kind()).toBe('ended');
    await s.trust.stop();
    expect(s.trust.comparison.getSnapshot()).toBeNull();
  });

  it('ten minutes without an end: ended, and the other side is told', async () => {
    const s = setup();
    await s.trust.compareWithDevice('A2');
    await vi.advanceTimersByTimeAsync(ENDS_AFTER_MS - 1);
    expect(s.kind()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(1);
    expect(s.kind()).toBe('ended');
    expect(s.sent[0]?.cancel).toHaveBeenCalled();
  });

  it('numbers in place of emoji are refused', async () => {
    const s = setup();
    await s.trust.compareWithDevice('A2');
    s.sent[0]?.to(VerificationPhase.Ready);
    await settle();
    s.sent[0]?.verifier?.show({ decimal: [1, 2, 3] });
    expect(s.sent[0]?.verifier?.cancel).toHaveBeenCalled();
    expect(s.kind()).toBe('ended');
  });

  it('done without my "the same" is never a confirmation', async () => {
    const { s, request } = await comparing();
    s.signed = new Set(['A1', 'A2']);
    request.to(VerificationPhase.Done);
    await settle();
    expect(s.kind()).toBe('ended');
  });

  it('the connection is lost while agreeing: ended', async () => {
    const { s, request } = await comparing();
    request.verifier?.confirm.mockRejectedValue(new Error('offline'));
    await s.trust.same();
    expect(s.kind()).toBe('ended');
  });

  it('the client closes: ended', async () => {
    const { s } = await comparing();
    s.stopping.abort();
    expect(s.kind()).toBe('ended');
  });

  it('the answers of this screen need a comparison that shows emoji', async () => {
    const s = setup();
    await expect(s.trust.same()).rejects.toThrow('not_possible');
    await expect(s.trust.accept()).rejects.toThrow('not_possible');
    await s.trust.compareWithDevice('A2');
    await expect(s.trust.same()).rejects.toThrow('not_possible');
    await expect(s.trust.different()).rejects.toThrow('not_possible');
    await expect(s.trust.accept()).rejects.toThrow('not_possible');
    await s.trust.stop();
    await s.trust.stop();
    await s.trust.stop();
  });
});

describe('one comparison at a time', () => {
  it('refuses a second one of mine', async () => {
    const s = setup();
    await s.trust.compareWithDevice('A2');
    await expect(s.trust.compareWithDevice('A3')).rejects.toThrow('not_possible');
    await expect(s.trust.compareWithPerson(BEN)).rejects.toThrow('not_possible');
    expect(s.sent).toHaveLength(1);
    expect(s.trust.comparison.getSnapshot()?.withDeviceId).toBe('A2');
  });

  it('declines one that comes in meanwhile, politely, and does not show it', async () => {
    const s = setup();
    await s.trust.compareWithDevice('A2');
    const incoming = new FakeRequest(BEN, 'B1', false);
    s.receive(incoming);
    expect(incoming.cancel).toHaveBeenCalled();
    expect(s.trust.comparison.getSnapshot()?.withDeviceId).toBe('A2');
  });

  it('both ask each other at the same moment: both end, nobody is confirmed', async () => {
    const s = setup();
    await s.trust.compareWithPerson(BEN);
    const theirs = new FakeRequest(BEN, 'B1', false);
    s.receive(theirs);
    expect(theirs.cancel).toHaveBeenCalled();
    // Ben's client did the same with ours.
    s.sent[0]?.to(VerificationPhase.Cancelled, 'm.user');
    expect(s.kind()).toBe('ended');
  });

  it('allows a new one after the last has ended', async () => {
    const s = setup();
    const first = await s.trust.compareWithDevice('A2');
    await s.trust.stop();
    const second = await s.trust.compareWithDevice('A2');
    expect(second).not.toBe(first);
    expect(s.kind()).toBe('waiting');
  });
});

describe('who may compare', () => {
  it('shows nothing of a request from somebody I share no chat with, and answers nothing', async () => {
    const s = setup();
    const request = new FakeRequest(EVE, 'E1', false);
    s.receive(request);
    expect(s.trust.comparison.getSnapshot()).toBeNull();
    expect(request.cancel).not.toHaveBeenCalled();
    expect(request.accept).not.toHaveBeenCalled();
  });

  it('shows a request of a contact, without a device', async () => {
    const s = setup();
    s.receive(new FakeRequest(BEN, 'B1', false));
    expect(s.trust.comparison.getSnapshot()).toMatchObject({
      ...{ kind: 'incoming', withUserId: BEN },
      withDeviceId: null,
    });
  });

  it.each([
    ['somebody I share no chat with', EVE],
    ['myself', ME],
  ])('cannot start one with %s, and nothing tells why', async (_name, userId) => {
    const s = setup();
    s.devices = new Map([[userId, [['X1', true]]]]);
    await expect(s.trust.compareWithPerson(userId)).rejects.toThrow('not_possible');
    expect(s.sent).toEqual([]);
    expect(s.trust.comparison.getSnapshot()).toBeNull();
  });

  it('cannot start one with a contact who has no confirmed device', async () => {
    const s = setup();
    s.devices = new Map([[BEN, [['B1', false]]]]);
    await expect(s.trust.compareWithPerson(BEN)).rejects.toThrow('not_possible');
    expect(s.sent).toEqual([]);
  });

  it('fails the same way when the request cannot be sent', async () => {
    const s = setup();
    s.failToSend = true;
    await expect(s.trust.compareWithPerson(BEN)).rejects.toThrow('not_possible');
    expect(s.trust.comparison.getSnapshot()).toBeNull();
    s.failToSend = false;
    await s.trust.compareWithPerson(BEN);
    expect(s.kind()).toBe('waiting');
  });
});

describe('a comparison with a contact', () => {
  it('asks every confirmed device, keeps the first that accepts, and tells the others', async () => {
    const s = setup();
    s.devices = new Map([
      [
        BEN,
        [
          ['B1', true],
          ['B2', false],
          ['B3', true],
        ],
      ],
    ]);
    await s.trust.compareWithPerson(BEN);
    expect(s.sent.map((r) => r.otherDeviceId)).toEqual(['B1', 'B3']);
    const [first, second] = s.sent;
    second?.to(VerificationPhase.Ready);
    await settle();
    expect(first?.cancel).toHaveBeenCalled();
    expect(second?.startVerification).toHaveBeenCalled();
    expect(s.kind()).toBe('waiting');

    second?.verifier?.showEmoji();
    await s.trust.same();
    s.confirmedPeople = new Set([BEN]);
    second?.to(VerificationPhase.Done);
    await settle();
    expect(s.trust.comparison.getSnapshot()).toMatchObject({
      ...{ kind: 'confirmed', withUserId: BEN },
      withDeviceId: null,
    });
  });

  it('one device declines: goes on waiting for the other; all decline: ended', async () => {
    const s = setup();
    s.devices = new Map([
      [
        BEN,
        [
          ['B1', true],
          ['B3', true],
        ],
      ],
    ]);
    await s.trust.compareWithPerson(BEN);
    s.sent[0]?.to(VerificationPhase.Cancelled, 'm.user');
    expect(s.kind()).toBe('waiting');
    s.sent[1]?.to(VerificationPhase.Cancelled, 'm.user');
    expect(s.kind()).toBe('ended');
  });

  it.each([
    ['the server names another identity when it is done', 'identity-2', true],
    ['the server names no identity when it is done', null, true],
    ['this device did not sign the identity', 'identity-1', false],
  ])('is not confirmed if %s', async (_name, onServer, isSignedHere) => {
    const s = setup();
    await s.trust.compareWithPerson(BEN);
    s.sent[0]?.to(VerificationPhase.Ready);
    await settle();
    s.sent[0]?.verifier?.showEmoji();
    await s.trust.same();
    s.identityOnServer = onServer;
    s.confirmedPeople = new Set(isSignedHere ? [BEN] : []);
    s.sent[0]?.to(VerificationPhase.Done);
    await vi.advanceTimersByTimeAsync(11_000);
    expect(s.kind()).toBe('ended');
    expect(s.onConfirmed).not.toHaveBeenCalled();
  });
});
