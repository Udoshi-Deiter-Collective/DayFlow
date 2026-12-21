/**
 * One store and engine owner per origin (research Pitfall 5, T-05-12-03). The opfs-sahpool SQLite
 * VFS takes an exclusive handle, so a second tab that opened the store would fail; instead the tabs
 * elect a leader with the Web Lock `'dayflow-store'`. Only the leader boots the store host and the
 * engine worker. Followers mirror the leader's snapshots over the BroadcastChannel
 * `'dayflow-engine'` and forward their user's intents, interactions, feeds, locale, profile, layout
 * restores and candidates to it. When the leader's tab closes, the browser frees the lock and the
 * longest-waiting follower is promoted (`onPromote`).
 *
 * The leader holds its lock with a promise that only `release()` resolves. A follower queues a
 * second, blocking request (no `ifAvailable`) so the browser hands it the lock on promotion; the
 * request carries an AbortSignal so `release()` withdraws it.
 *
 * Channel traffic is same-origin but untrusted input (T-05-12-01): every inbound message is checked
 * by a type guard, and anything malformed or unknown is dropped. Without `navigator.locks` the tab
 * runs as a degraded leader (`degraded: true`): there is nothing to coordinate with, and a second
 * degraded tab fails its own store open and falls back to the stub.
 */

import type { InteractionKind, SizeTier, TuningLedgerEntry, TuningProfile } from '@dayflow/core';
import { HORIZON_WINDOWS } from '@dayflow/core';
import type { BoardActionEntry, MutedTopic } from '@dayflow/store';
import type { LocaleTarget } from '../../store-host/locale-sync';
import { type EngineCandidate, isInteractionKind } from './inputs';
import type { EngineReason, EngineSnapshot } from './protocol';

export const LOCK_NAME = 'dayflow-store';
export const CHANNEL_NAME = 'dayflow-engine';
/** Boards whose last snapshot the leader replays to a late follower. */
const MAX_REPLAY_BOARDS = 16;
/** Bound on ids/candidates accepted in one forwarded message. */
const MAX_FORWARDED_ITEMS = 1000;

export type LeaderRole = 'leader' | 'follower';

export type ForwardedMessage =
  | { readonly type: 'intent'; readonly ids: readonly string[] }
  | {
      readonly type: 'interaction';
      readonly widgetId: string;
      readonly kind: InteractionKind;
      readonly dwellMs?: number;
    }
  | { readonly type: 'feeds'; readonly groups: unknown }
  | { readonly type: 'locale'; readonly locale: LocaleTarget }
  | { readonly type: 'profile'; readonly profile: TuningProfile }
  | {
      readonly type: 'restore';
      readonly boardKey: string;
      readonly order: readonly string[];
      readonly tiers: Readonly<Record<string, SizeTier>>;
    }
  | {
      readonly type: 'candidates';
      readonly candidates: readonly EngineCandidate[];
      readonly boardKey: string;
    }
  /** 05-14: a board-ledger row the follower's user caused; the leader owns the store. */
  | { readonly type: 'board-action'; readonly entry: BoardActionEntry }
  /** 05-14: a per-topic mute (or an expired one, for unmute) to upsert. */
  | { readonly type: 'mute'; readonly mute: MutedTopic }
  /** 05-23: the follower's core tuning profile, for the store's `tuning_profile`. */
  | { readonly type: 'tuning-profile'; readonly profile: TuningProfile }
  /** 05-23: one core tuning ledger entry, appended once (the leader skips known ids). */
  | { readonly type: 'tuning-ledger'; readonly entry: TuningLedgerEntry };

export type LockRequester = Pick<LockManager, 'request'>;

export type ChannelLike = Pick<BroadcastChannel, 'postMessage' | 'close'> & {
  onmessage: ((e: MessageEvent) => void) | null;
};

export interface LeaderDeps {
  readonly locks?: LockRequester;
  readonly channelFactory: (name: string) => ChannelLike;
}

export interface Leadership {
  role(): LeaderRole;
  readonly degraded: boolean;
  /** Leader only: broadcast a board's snapshot to every follower. */
  publish(snapshot: EngineSnapshot, boardKey: string): void;
  /** Follower only: send a message to the leader. */
  forward(message: ForwardedMessage): void;
  /** Follower: snapshots from the leader. The first subscription asks the leader to replay. */
  onSnapshot(fn: (snapshot: EngineSnapshot, boardKey: string) => void): () => void;
  /** Leader: validated messages from followers. */
  onForward(fn: (message: ForwardedMessage) => void): () => void;
  /** Follower: this tab just became the leader. */
  onPromote(fn: () => void): () => void;
  release(): void;
}

/** A channel that goes nowhere, for browsers without BroadcastChannel. */
export const createNullChannel = (): ChannelLike => ({
  onmessage: null,
  postMessage: () => {},
  close: () => {},
});

// --- Inbound type guards (T-05-12-01) ---------------------------------------------------------

type Rec = Readonly<Record<string, unknown>>;

const isRecord = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const isString = (v: unknown): v is string => typeof v === 'string';
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';

const isStringArray = (v: unknown): v is readonly string[] =>
  Array.isArray(v) && v.length <= MAX_FORWARDED_ITEMS && v.every(isString);

const SIZE_TIERS: ReadonlySet<string> = new Set<SizeTier>([
  'hero',
  'primary',
  'standard',
  'compact',
  'shelved',
]);
const ENGINE_REASONS: ReadonlySet<string> = new Set<EngineReason>([
  'cold-start',
  'tick',
  'intent',
  'focus-lock',
  'profile',
]);
const BREAKPOINT_COLS: ReadonlySet<number> = new Set([12, 8, 4, 2, 1]);

const isTier = (v: unknown): v is SizeTier => isString(v) && SIZE_TIERS.has(v);

const isTierRecord = (v: unknown): v is Readonly<Record<string, SizeTier>> =>
  isRecord(v) && Object.values(v).every(isTier);

const isRecordOfRecords = (v: unknown): boolean => isRecord(v) && Object.values(v).every(isRecord);

const isPlacement = (v: unknown): boolean =>
  isRecord(v) &&
  isString(v['widgetId']) &&
  isTier(v['tier']) &&
  isFiniteNumber(v['col']) &&
  isFiniteNumber(v['row']) &&
  isFiniteNumber(v['colSpan']) &&
  isFiniteNumber(v['rowSpan']);

const isBreakpointLayout = (v: unknown): boolean =>
  isRecord(v) &&
  typeof v['cols'] === 'number' &&
  BREAKPOINT_COLS.has(v['cols']) &&
  Array.isArray(v['placements']) &&
  v['placements'].every(isPlacement);

const isDecompositions = (v: unknown): boolean =>
  isRecord(v) &&
  Object.values(v).every(
    (d) =>
      isRecord(d) &&
      isString(d['widgetId']) &&
      isFiniteNumber(d['score']) &&
      Array.isArray(d['decomposition']) &&
      Array.isArray(d['firedRecipes']),
  );

export const isEngineSnapshot = (v: unknown): v is EngineSnapshot =>
  isRecord(v) &&
  isFiniteNumber(v['version']) &&
  isFiniteNumber(v['computedAt']) &&
  isString(v['reason']) &&
  ENGINE_REASONS.has(v['reason']) &&
  isStringArray(v['order']) &&
  (v['heroId'] === null || isString(v['heroId'])) &&
  isTierRecord(v['tiers']) &&
  isStringArray(v['shelvedIds']) &&
  Array.isArray(v['byBreakpoint']) &&
  v['byBreakpoint'].every(isBreakpointLayout) &&
  isDecompositions(v['decompositions']) &&
  isRecordOfRecords(v['evidence']) &&
  isStringArray(v['movedIds']) &&
  isBoolean(v['pendingReflow']) &&
  isFiniteNumber(v['coldStartDay']);

const isLocaleTarget = (v: unknown): v is LocaleTarget =>
  isRecord(v) &&
  isFiniteNumber(v['latitude']) &&
  isFiniteNumber(v['longitude']) &&
  (v['country'] === undefined || isString(v['country'])) &&
  (v['name'] === undefined || isString(v['name']));

/**
 * Shape check only: offsets are clamped by `resolveSalienceWeights` (the sole clamp authority), so
 * the guard confirms the fields the engine reads exist with the right types.
 */
const isTuningProfile = (v: unknown): v is TuningProfile => {
  if (!isRecord(v) || v['schemaVersion'] !== 1 || !isString(v['profileId'])) return false;
  const offsets = v['salienceOffsets'];
  const intake = v['intake'];
  const attention = v['attention'];
  if (!isRecord(offsets) || !Object.values(offsets).every(isFiniteNumber)) return false;
  if (!isRecord(intake) || !isFiniteNumber(intake['halfLifeHours'])) return false;
  const gate = intake['intentionalGate'];
  if (!isRecord(gate) || !isStringArray(gate['gatedSourceIds'])) return false;
  if (!isRecord(attention) || !isString(attention['sensory'])) return false;
  const lens = attention['horizonLens'];
  return isString(lens) && Object.hasOwn(HORIZON_WINDOWS, lens);
};

const isEngineCandidate = (v: unknown): v is EngineCandidate =>
  isRecord(v) &&
  isString(v['id']) &&
  isBoolean(v['pinned']) &&
  isBoolean(v['muted']) &&
  isBoolean(v['shelved']) &&
  isBoolean(v['hasDeepLink']) &&
  (v['snoozedUntil'] === undefined || isFiniteNumber(v['snoozedUntil'])) &&
  (v['horizon'] === undefined || isFiniteNumber(v['horizon'])) &&
  (v['lastNewAt'] === undefined || isFiniteNumber(v['lastNewAt']));

/**
 * Shape checks for forwarded store writes. The DB worker's board-ops guard re-validates every field
 * (length caps, op/actor allowlists, JSON size) before it writes, so this only drops junk early.
 */
const isBoardActionEntry = (v: unknown): v is BoardActionEntry =>
  isRecord(v) &&
  isString(v['id']) &&
  isString(v['createdAt']) &&
  (v['actor'] === 'user' || v['actor'] === 'system') &&
  isString(v['reason']) &&
  isString(v['widgetId']) &&
  isString(v['op']) &&
  isString(v['scope']) &&
  (v['revertedByEntryId'] === undefined || isString(v['revertedByEntryId']));

const isMutedTopic = (v: unknown): v is MutedTopic =>
  isRecord(v) &&
  isString(v['topic']) &&
  isString(v['scope']) &&
  isString(v['createdAt']) &&
  (v['expiresAt'] === null || isString(v['expiresAt']));

/** Shape check only: the DB worker's tuning guard re-validates every field before it writes. */
const isTuningLedgerEntry = (v: unknown): v is TuningLedgerEntry =>
  isRecord(v) &&
  isString(v['id']) &&
  isString(v['createdAt']) &&
  isString(v['actor']) &&
  isString(v['reason']) &&
  Array.isArray(v['diffs']) &&
  v['diffs'].length <= MAX_FORWARDED_ITEMS &&
  (v['revertedByEntryId'] === undefined || isString(v['revertedByEntryId']));

export const isForwardedMessage = (v: unknown): v is ForwardedMessage => {
  if (!isRecord(v)) return false;
  switch (v['type']) {
    case 'intent':
      return isStringArray(v['ids']);
    case 'interaction':
      return (
        isString(v['widgetId']) &&
        isString(v['kind']) &&
        isInteractionKind(v['kind']) &&
        (v['dwellMs'] === undefined || isFiniteNumber(v['dwellMs']))
      );
    case 'feeds':
      // The payload is validated and capped by the news normalizer on ingest.
      return 'groups' in v;
    case 'locale':
      return isLocaleTarget(v['locale']);
    case 'profile':
      return isTuningProfile(v['profile']);
    case 'restore':
      return isString(v['boardKey']) && isStringArray(v['order']) && isTierRecord(v['tiers']);
    case 'candidates':
      return (
        isString(v['boardKey']) &&
        Array.isArray(v['candidates']) &&
        v['candidates'].length <= MAX_FORWARDED_ITEMS &&
        v['candidates'].every(isEngineCandidate)
      );
    case 'board-action':
      return isBoardActionEntry(v['entry']);
    case 'mute':
      return isMutedTopic(v['mute']);
    case 'tuning-profile':
      return isTuningProfile(v['profile']);
    case 'tuning-ledger':
      return isTuningLedgerEntry(v['entry']);
    default:
      return false;
  }
};

// --- Election ---------------------------------------------------------------------------------

type Envelope =
  | { readonly kind: 'snapshot'; readonly boardKey: string; readonly snapshot: EngineSnapshot }
  | { readonly kind: 'forward'; readonly message: ForwardedMessage }
  | { readonly kind: 'hello' };

const parseEnvelope = (data: unknown): Envelope | null => {
  if (!isRecord(data)) return null;
  switch (data['kind']) {
    case 'snapshot':
      return isString(data['boardKey']) && isEngineSnapshot(data['snapshot'])
        ? { kind: 'snapshot', boardKey: data['boardKey'], snapshot: data['snapshot'] }
        : null;
    case 'forward':
      return isForwardedMessage(data['message'])
        ? { kind: 'forward', message: data['message'] }
        : null;
    case 'hello':
      return { kind: 'hello' };
    default:
      return null;
  }
};

export const electLeader = async (deps: LeaderDeps): Promise<Leadership> => {
  const channel = deps.channelFactory(CHANNEL_NAME);
  const snapshotListeners = new Set<(s: EngineSnapshot, boardKey: string) => void>();
  const forwardListeners = new Set<(m: ForwardedMessage) => void>();
  const promoteListeners = new Set<() => void>();
  const lastByBoard = new Map<string, EngineSnapshot>();
  const seenVersionByBoard = new Map<string, number>();
  const abort = typeof AbortController === 'function' ? new AbortController() : null;
  let role: LeaderRole = 'follower';
  let released = false;
  let releaseHold: (() => void) | null = null;

  /** The lock stays held until `release()` resolves this promise. */
  const hold = (): Promise<void> =>
    new Promise<void>((resolve) => {
      releaseHold = resolve;
    });

  const post = (envelope: Envelope): void => {
    if (!released) channel.postMessage(envelope);
  };

  const closeChannel = (): void => {
    channel.onmessage = null;
    channel.close();
  };

  channel.onmessage = (event: MessageEvent): void => {
    if (released) return;
    const envelope = parseEnvelope(event.data);
    if (envelope === null) return;
    if (role === 'follower' && envelope.kind === 'snapshot') {
      // Versions are monotonic; a replay of a snapshot already delivered is dropped.
      const seen = seenVersionByBoard.get(envelope.boardKey) ?? Number.NEGATIVE_INFINITY;
      if (envelope.snapshot.version <= seen) return;
      seenVersionByBoard.set(envelope.boardKey, envelope.snapshot.version);
      for (const fn of [...snapshotListeners]) fn(envelope.snapshot, envelope.boardKey);
    } else if (role === 'leader' && envelope.kind === 'forward') {
      for (const fn of [...forwardListeners]) fn(envelope.message);
    } else if (role === 'leader' && envelope.kind === 'hello') {
      for (const [boardKey, snapshot] of lastByBoard)
        post({ kind: 'snapshot', boardKey, snapshot });
    }
  };

  let degraded = false;
  if (deps.locks === undefined) {
    role = 'leader';
    degraded = true;
  } else {
    const locks = deps.locks;
    let acquired: boolean;
    try {
      acquired = await new Promise<boolean>((resolve, reject) => {
        locks
          .request(LOCK_NAME, { ifAvailable: true }, (lock) => {
            if (lock === null) {
              resolve(false);
              return undefined;
            }
            resolve(true);
            return hold();
          })
          .catch(reject);
      });
    } catch (err) {
      released = true;
      closeChannel();
      throw err;
    }
    if (acquired) {
      role = 'leader';
    } else {
      locks
        .request(LOCK_NAME, abort === null ? {} : { signal: abort.signal }, (lock) => {
          if (released || lock === null) return undefined;
          role = 'leader';
          for (const fn of [...promoteListeners]) fn();
          return hold();
        })
        .catch(() => {
          // Withdrawn by release() (AbortError), or the lock manager went away with the page:
          // this tab simply stays a follower.
        });
    }
  }

  return {
    role: () => role,
    degraded,
    publish: (snapshot, boardKey) => {
      if (role !== 'leader' || released) return;
      lastByBoard.delete(boardKey);
      lastByBoard.set(boardKey, snapshot);
      if (lastByBoard.size > MAX_REPLAY_BOARDS) {
        const oldest = lastByBoard.keys().next().value;
        if (oldest !== undefined) lastByBoard.delete(oldest);
      }
      post({ kind: 'snapshot', boardKey, snapshot });
    },
    forward: (message) => {
      if (role !== 'follower') return;
      post({ kind: 'forward', message });
    },
    onSnapshot: (fn) => {
      const first = snapshotListeners.size === 0;
      snapshotListeners.add(fn);
      if (first && role === 'follower') post({ kind: 'hello' });
      return () => {
        snapshotListeners.delete(fn);
      };
    },
    onForward: (fn) => {
      forwardListeners.add(fn);
      return () => {
        forwardListeners.delete(fn);
      };
    },
    onPromote: (fn) => {
      promoteListeners.add(fn);
      return () => {
        promoteListeners.delete(fn);
      };
    },
    release: () => {
      if (released) return;
      released = true;
      snapshotListeners.clear();
      forwardListeners.clear();
      promoteListeners.clear();
      abort?.abort();
      const resolveHold = releaseHold;
      releaseHold = null;
      resolveHold?.();
      closeChannel();
    },
  };
};
