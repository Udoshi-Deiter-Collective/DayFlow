import type { MatrixClient } from 'matrix-js-sdk';
import {
  type CryptoApi,
  CryptoEvent,
  type ShowSasCallbacks,
  VerificationPhase,
  type VerificationRequest,
  VerificationRequestEvent,
  type Verifier,
  VerifierEvent,
} from 'matrix-js-sdk/lib/crypto-api/index.js';
import type { ActiveComparison, Comparison, MessengerTrust } from '../contract.js';
import { MessengerError } from '../errors.js';
import { createObservable } from '../observable.js';

/** The only way to compare (D-21). The client offers and accepts nothing else. */
export const EMOJI_METHOD = 'm.sas.v1';
const EMOJI_COUNT = 7;
/** Without an answer for this long, a comparison ends. */
export const ENDS_AFTER_MS = 10 * 60 * 1000;
/** How long the signature may take to show up on the server after both agreed. */
const SIGNATURE_WAIT_MS = 10_000;
const LOOK_EVERY_MS = 500;
const DIFFERENT = 'm.mismatched_sas';

export type Comparisons = Pick<
  MessengerTrust,
  | 'compareWithPerson'
  | 'compareWithDevice'
  | 'comparison'
  | 'accept'
  | 'same'
  | 'different'
  | 'stop'
>;

export interface ComparisonsOptions {
  readonly matrix: Pick<
    MatrixClient,
    'on' | 'getSafeUserId' | 'getDeviceId' | 'getRooms' | 'downloadKeysForUsers'
  >;
  readonly crypto: CryptoApi;
  readonly stopped: AbortSignal;
  /** Both sides are confirmed: what depends on that looks again. */
  readonly onConfirmed: () => void;
}

interface Run {
  readonly id: string;
  readonly withUserId: string;
  readonly withDeviceId: string | null;
  /** Every device that was asked. Of a contact the first one that accepts counts. */
  readonly asked: readonly VerificationRequest[];
  request: VerificationRequest | null;
  verifier: Verifier | null;
  shown: ShowSasCallbacks | null;
  kind: Comparison['kind'];
  iAgreed: boolean;
  isStarting: boolean;
  isOver: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  unwatch: readonly (() => void)[];
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The SDK throws for a phase that it cannot name yet. */
const phaseOf = (request: VerificationRequest): VerificationPhase | null => {
  try {
    return request.phase;
  } catch {
    return null;
  }
};

/**
 * One comparison of seven emoji at a time, with a device of one's own or with a contact (E1 to E5).
 * Somebody counts as confirmed only after both sides said "the same" and a fresh answer of the
 * server shows the signature. The emoji go to the screen and nowhere else.
 */
export function createComparisons(options: ComparisonsOptions): Comparisons {
  const { matrix, crypto, stopped, onConfirmed } = options;
  const comparison = createObservable<ActiveComparison | null>(null);
  const me = matrix.getSafeUserId();
  let current: Run | null = null;
  let count = 0;

  const publish = (run: Run): void => {
    if (current !== run) return;
    const { id, withUserId, withDeviceId, shown } = run;
    const emoji = (shown?.sas.emoji ?? []).map(([symbol, name]) => ({ symbol, name }));
    comparison.set(
      run.kind === 'compare'
        ? { id, kind: 'compare', emoji, iAgreed: run.iAgreed, withUserId, withDeviceId }
        : { id, kind: run.kind, withUserId, withDeviceId },
    );
  };
  const move = (run: Run, kind: Comparison['kind']): void => {
    if (run.isOver) return;
    run.kind = kind;
    publish(run);
  };
  /** The result stays on the screen until `stop` or the next comparison. Nothing changes it. */
  const end = (run: Run, kind: 'confirmed' | 'different' | 'ended'): void => {
    if (run.isOver) return;
    move(run, kind);
    run.isOver = true;
    run.shown = null;
    clearTimeout(run.timer);
    for (const unwatch of run.unwatch) unwatch();
  };
  const cancel = (requests: readonly VerificationRequest[]): void => {
    for (const request of requests) {
      const phase = phaseOf(request);
      if (phase === VerificationPhase.Cancelled || phase === VerificationPhase.Done) continue;
      void request.cancel().catch(() => undefined);
    }
  };

  /** People whose chat with me both of us have joined. Nobody else may ask or be asked. */
  const isContact = (userId: string): boolean =>
    matrix
      .getRooms()
      .some(
        (room) =>
          room.getMyMembership() === 'join' && room.getMember(userId)?.membership === 'join',
      );

  const isSigned = async (userId: string, deviceId: string): Promise<boolean> => {
    const status = await crypto.getDeviceVerificationStatus(userId, deviceId);
    return status !== null && status.signedByOwner && status.crossSigningVerified;
  };
  /** From a fresh answer of the server, not from what the comparison left in memory. */
  const isConfirmed = async ({ withUserId, withDeviceId }: Run): Promise<boolean> => {
    if (withDeviceId !== null) {
      await crypto.userHasCrossSigningKeys(me, true);
      return (await isSigned(me, withDeviceId)) && (await isSigned(me, matrix.getDeviceId() ?? ''));
    }
    // The identity that the server names now must be the one that was compared.
    const answer = await matrix.downloadKeysForUsers([withUserId]);
    const fresh = Object.values(answer.master_keys?.[withUserId]?.keys ?? {})[0];
    const held = await crypto.getUserCrossSigningKeys(withUserId);
    const compared = Object.values(held?.master_key?.keys ?? {})[0];
    if (fresh === undefined || fresh !== compared) return false;
    return (await crypto.getUserVerificationStatus(withUserId)).isCrossSigningVerified();
  };
  const conclude = async (run: Run): Promise<void> => {
    for (let waited = 0; waited <= SIGNATURE_WAIT_MS; waited += LOOK_EVERY_MS) {
      if (run.isOver || stopped.aborted) return;
      if (await isConfirmed(run).catch(() => false)) {
        end(run, 'confirmed');
        onConfirmed();
        return;
      }
      await pause(LOOK_EVERY_MS);
    }
    end(run, 'ended');
  };

  const show = (run: Run, shown: ShowSasCallbacks): void => {
    if (run.isOver || run.shown !== null) return;
    // Numbers in place of emoji are another method, which nobody was told how to compare.
    if (shown.sas.emoji?.length !== EMOJI_COUNT) {
      shown.cancel();
      end(run, 'ended');
      return;
    }
    run.shown = shown;
    move(run, 'compare');
  };
  const adopt = (run: Run, verifier: Verifier): void => {
    run.verifier = verifier;
    const onShow = (shown: ShowSasCallbacks): void => show(run, shown);
    verifier.on(VerifierEvent.ShowSas, onShow);
    run.unwatch = [...run.unwatch, () => verifier.off(VerifierEvent.ShowSas, onShow)];
    // How it ends is read from the request, so that one place decides.
    void verifier.verify().catch(() => undefined);
    const shown = verifier.getShowSasCallbacks();
    if (shown !== null) show(run, shown);
  };

  const step = async (run: Run, request: VerificationRequest): Promise<void> => {
    if (run.isOver || (run.request !== null && run.request !== request)) return;
    const phase = phaseOf(request);
    if (phase === VerificationPhase.Cancelled) {
      const others = run.asked.filter((other) => other !== request);
      const isLast = others.every((other) => phaseOf(other) === VerificationPhase.Cancelled);
      if (run.request === request || isLast) {
        end(run, request.cancellationCode === DIFFERENT ? 'different' : 'ended');
      }
      return;
    }
    if (phase === null || phase === VerificationPhase.Requested) return;
    if (run.request === null) {
      // The first device that accepted. The others are told that it is over.
      run.request = request;
      cancel(run.asked.filter((other) => other !== request));
    }
    if (phase === VerificationPhase.Done) {
      if (run.kind !== 'compare' || !run.iAgreed) return end(run, 'ended');
      return conclude(run);
    }
    if (run.verifier !== null) return;
    if (request.verifier !== undefined) return adopt(run, request.verifier);
    if (phase !== VerificationPhase.Ready || !request.initiatedByMe || run.isStarting) return;
    run.isStarting = true;
    adopt(run, await request.startVerification(EMOJI_METHOD));
  };

  const begin = (
    withUserId: string,
    withDeviceId: string | null,
    asked: readonly VerificationRequest[],
    kind: 'waiting' | 'incoming',
  ): Run => {
    count += 1;
    const run: Run = {
      ...{ id: String(count), withUserId, withDeviceId, asked, kind },
      request: kind === 'incoming' ? (asked[0] ?? null) : null,
      ...{ verifier: null, shown: null, iAgreed: false, isStarting: false, isOver: false },
      ...{ timer: undefined, unwatch: [] },
    };
    current = run;
    run.timer = setTimeout(() => {
      cancel(run.asked);
      end(run, 'ended');
    }, ENDS_AFTER_MS);
    for (const request of asked) {
      const onChange = (): void => {
        step(run, request).catch(() => {
          cancel(run.asked);
          end(run, 'ended');
        });
      };
      request.on(VerificationRequestEvent.Change, onChange);
      run.unwatch = [...run.unwatch, () => request.off(VerificationRequestEvent.Change, onChange)];
      onChange();
    }
    publish(run);
    return run;
  };

  const isBusy = (): boolean => current !== null && !current.isOver;
  /** One reason for everything, so that a refusal tells nothing (D-18). */
  const refuse = (): never => {
    throw new MessengerError('not_possible');
  };
  /** Rejects as `refuse` does, whatever went wrong. */
  const ask = async (
    withUserId: string,
    withDeviceId: string | null,
    deviceIds: readonly string[],
  ): Promise<string> => {
    if (isBusy() || deviceIds.length === 0) return refuse();
    // Taken before the first request leaves, so that a second call cannot start beside it.
    count += 1;
    const placeholder: Run = {
      ...{ id: String(count), withUserId, withDeviceId, asked: [], kind: 'starting' },
      ...{ request: null, verifier: null, shown: null, iAgreed: false, isStarting: false },
      ...{ isOver: false, timer: undefined, unwatch: [] },
    };
    current = placeholder;
    publish(placeholder);
    const sent = await Promise.allSettled(
      deviceIds.map((deviceId) => crypto.requestDeviceVerification(withUserId, deviceId)),
    );
    const asked = sent.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
    if (placeholder.isOver || asked.length === 0) {
      cancel(asked);
      end(placeholder, 'ended');
      if (current === placeholder) {
        current = null;
        comparison.set(null);
      }
      return refuse();
    }
    count -= 1;
    return begin(withUserId, withDeviceId, asked, 'waiting').id;
  };

  matrix.on(CryptoEvent.VerificationRequestReceived, (request) => {
    const from = request.otherUserId;
    // From anybody else it never shows up, and gets no answer that would tell them so.
    if (from !== me && !isContact(from)) return;
    if (isBusy() || request.initiatedByMe || phaseOf(request) !== VerificationPhase.Requested) {
      // Politely: "the person declined", as for any other reason.
      if (!request.initiatedByMe) cancel([request]);
      return;
    }
    const deviceId = request.otherDeviceId ?? null;
    begin(from, from === me ? deviceId : null, [request], 'incoming');
  });
  stopped.addEventListener('abort', () => {
    if (current !== null) end(current, 'ended');
  });

  const running = (): Run => (current !== null && !current.isOver ? current : refuse());
  return {
    comparison,
    compareWithDevice: async (deviceId) => {
      if (deviceId === matrix.getDeviceId()) return refuse();
      return ask(me, deviceId, [deviceId]).catch(refuse);
    },
    compareWithPerson: async (userId) => {
      if (userId === me || !isContact(userId)) return refuse();
      const devices = (await crypto.getUserDeviceInfo([userId], true).catch(() => null))?.get(
        userId,
      );
      const ids = [...(devices?.keys() ?? [])];
      const statuses = await Promise.all(
        ids.map((id) => crypto.getDeviceVerificationStatus(userId, id).catch(() => null)),
      );
      // Only devices that their owner confirmed: another one could be anybody's.
      const confirmed = ids.filter((_id, index) => statuses[index]?.signedByOwner === true);
      return ask(userId, null, confirmed).catch(refuse);
    },
    accept: async () => {
      const run = running();
      if (run.kind !== 'incoming' || run.request === null) return refuse();
      move(run, 'waiting');
      await run.request.accept().catch(() => {
        cancel(run.asked);
        end(run, 'ended');
      });
    },
    same: async () => {
      const run = running();
      if (run.kind !== 'compare' || run.shown === null) return refuse();
      if (run.iAgreed) return;
      run.iAgreed = true;
      publish(run);
      await run.shown.confirm().catch(() => {
        cancel(run.asked);
        end(run, 'ended');
      });
    },
    different: async () => {
      const run = running();
      if (run.kind !== 'compare' || run.shown === null) return refuse();
      run.shown.mismatch();
      end(run, 'different');
    },
    stop: async () => {
      const run = current;
      if (run === null) return;
      if (run.isOver) {
        current = null;
        comparison.set(null);
        return;
      }
      cancel(run.asked);
      end(run, 'ended');
    },
  };
}
