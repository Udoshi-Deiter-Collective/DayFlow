import type { RealState } from '@dayflow/messenger';
import { openLocalState } from '@dayflow/messenger/local';
import { useCallback, useEffect, useRef, useState } from 'react';
import { relayClient } from '../api/relayClient';
import { useAuth } from '../state/authStore';
import { STORAGE_KEYS, workspaceStorage } from '../state/storage';
import {
  type AppClient,
  type AppKeys,
  type AppTrust,
  openClient,
  restartMark,
} from './clientHolder';
import { type LocalFacts, type SignIn, settleLocalData } from './localData';
import { type AgeBand, createMessengerApi, type SavedProfile } from './messengerApi';
import { createNoticeApi, type Mark } from './notices';
import { holdsKeys, isAdmitted, type RoutingFacts, type Screen, screenFor } from './routing';
import type { WaitFact } from './waitView';

const LOCAL_RETRY_MS = 5000;

const api = createMessengerApi(relayClient);
export const marks = createNoticeApi(relayClient);

/** Only a device without keys asks, so the screens of starting again load only for it. */
const askWait = async (): Promise<WaitFact> => {
  const [{ identityCheck }, { waitFact }] = await Promise.all([
    import('./startAgain'),
    import('./waitView'),
  ]);
  return waitFact(await identityCheck.choiceNow().catch(() => null));
};

/** Row 12 alone needs it, so only a device that no key helps loads the list. */
const askOtherDevice = async (trust: AppTrust): Promise<boolean | 'unknown'> => {
  const [{ devicesOf }, { hasDeviceToAsk }] = await Promise.all([
    import('./devicesPlace'),
    import('./devices'),
  ]);
  return hasDeviceToAsk(
    await devicesOf(trust)
      .load()
      .catch(() => null),
  );
};

export const openMessengerClient = (scope: string) =>
  openClient(
    scope,
    api.sessionPort(() => undefined),
  );
export const isMessengerOffered = (): Promise<boolean | 'unknown'> => api.isOffered();

/** Without the list of databases, no deletion could be proved (D-07). */
const canRun = (): boolean =>
  navigator.locks !== undefined &&
  typeof globalThis.indexedDB?.databases === 'function' &&
  globalThis.WebAssembly !== undefined;

export interface SignInState extends SignIn {
  /** `settling`: the app has just started and still waits for the relay's answer. */
  readonly kind: 'in' | 'none' | 'no_answer' | 'settling';
}

/** The account's ID names its data: it never changes, and unlike an address it says nothing. */
export function useSignIn(): SignInState {
  const { accountId, hasLiveSession, failedRefresh, relay } = useAuth();
  const base = { accountId, failedRefresh };
  if (accountId !== null) return { ...base, kind: hasLiveSession ? 'in' : 'none' };
  if (failedRefresh !== null) {
    return { ...base, kind: failedRefresh.kind === 'ended' ? 'none' : 'no_answer' };
  }
  // The app keeps this ID until the sign-in is certainly over.
  const mayBeSignedIn =
    workspaceStorage.getItem(STORAGE_KEYS.liveAccount, { scoped: false }) !== null;
  if (!mayBeSignedIn) return { ...base, kind: 'none' };
  return { ...base, kind: relay.probed && !relay.reachable ? 'no_answer' : 'settling' };
}

const UNKNOWN_LOCALLY: LocalFacts = { hasNote: true, localCopy: 'unknown', keptUntil: null };

const factsFrom = (
  signIn: SignInState,
  local: LocalFacts,
  offered: boolean | 'unknown',
): RoutingFacts => {
  // Kept or deleted copies are only here after an end that nobody chose.
  const hasEnded = local.localCopy === 'kept' || local.localCopy === 'deleted';
  const signedOut = hasEnded ? 'ended' : 'out';
  const kinds = { in: 'in', none: signedOut, no_answer: 'unknown', settling: 'unknown' } as const;
  return {
    ...local,
    offered,
    signIn: kinds[signIn.kind],
    canRun: canRun(),
    online: navigator.onLine,
    isLoaded: false,
    deletionScheduled: false,
    otherTab: false,
    // Both are asked for later: the mark with the profile, the wait once the package has looked.
    mark: null,
    wait: null,
    hasRecord: false,
    resume: null,
    profile: 'unknown',
    real: null,
    // Asked for once the package has looked, and only where row 12 needs it.
    hasOtherConfirmedDevice: 'unknown',
    mismatch: false,
    storeWasCleared: false,
  };
};

export interface Look {
  readonly facts: RoutingFacts;
  readonly screen: Screen;
  /** A first setup was begun here and has not ended well. */
  readonly isSetupUnfinished: boolean;
  /** This device is confirmed, but its earlier messages or those of an old store are not all here. */
  readonly isRestoreUnfinished: boolean;
  /** Resolves when the other tab has let go. */
  readonly whenFree: Promise<void> | null;
  /** Of the open client. */
  readonly keys: AppKeys | null;
  /** Of the open client: whom it trusts, and what its backup does. */
  readonly inside: Pick<AppClient, 'trust' | 'backup'> | null;
  /** Resolves when the open client has stopped by itself. */
  readonly whenClosed: Promise<unknown> | null;
  /** The mark that messages were started again elsewhere, with its time and ID. */
  readonly mark: Mark | null;
}

const lookOf = (facts: RoutingFacts, more: Partial<Look> = {}): Look => ({
  facts,
  screen: screenFor(facts),
  isSetupUnfinished: false,
  isRestoreUnfinished: false,
  whenFree: null,
  keys: null,
  inside: null,
  whenClosed: null,
  mark: null,
  ...more,
});

/** Opens the package, and only here: whoever may not use messages never gets this far (D-25). */
async function lookInside(scope: string, facts: RoutingFacts): Promise<Look> {
  const failed = (more: Partial<RoutingFacts> = {}): Look =>
    lookOf({ ...facts, real: { kind: 'no_answer' }, ...more });
  const local = openLocalState();
  const storeWasCleared = (await local.current(scope)) !== null && !(await local.holdsStore(scope));

  let deletionScheduled = false;
  const port = api.sessionPort(() => {
    deletionScheduled = true;
  });
  const opened = await openClient(scope, port);
  switch (opened.kind) {
    case 'other_tab':
      return lookOf({ ...facts, otherTab: true }, { whenFree: opened.whenFree });
    case 'unsupported':
      return lookOf({ ...facts, canRun: false });
    case 'unavailable':
      return failed({ deletionScheduled });
    case 'ended':
    case 'signed_out': {
      const nobody = { accountId: null, failedRefresh: null };
      const left = await settleLocalData(nobody);
      return lookOf({ ...facts, ...left, hasNote: true, signIn: 'ended' });
    }
    case 'open': {
      const { keys, closed, trust, backup } = opened.client;
      const noAnswer: RealState = { kind: 'no_answer' };
      const real = await keys.inspect().catch(() => noAnswer);
      // A wait matters only where this device lacks its keys, so only then is the relay asked.
      const wait = holdsKeys(real) === false ? await askWait() : null;
      const [kept, record, isRestoring] = await Promise.all([
        local.kept(scope),
        local.record(scope),
        local.isRestoring(scope),
      ]);
      const hasOtherConfirmedDevice =
        real.kind === 'no_usable_setup' && !real.holdsKeys
          ? await askOtherDevice(trust)
          : facts.hasOtherConfirmedDevice;
      return lookOf(
        {
          ...facts,
          real,
          wait,
          hasOtherConfirmedDevice,
          mismatch: kept.length > 0,
          storeWasCleared,
        },
        {
          isSetupUnfinished: record?.path === 'setup',
          isRestoreUnfinished: isRestoring || kept.length > 0,
          keys,
          inside: { trust, backup },
          whenClosed: closed,
        },
      );
    }
  }
}

/** Null: something here has to be deleted first and is not gone yet, so nothing can be said. */
async function lookAround(
  signIn: SignInState,
  known: boolean | 'unknown',
  onOpening: () => void,
): Promise<Look | null> {
  const { accountId } = signIn;
  const local = await settleLocalData(signIn).catch(() => null);
  if (local === null) {
    return accountId === null ? null : lookOf(factsFrom(signIn, UNKNOWN_LOCALLY, 'unknown'));
  }
  const first = factsFrom(signIn, local, known);
  if (signIn.kind !== 'in' || accountId === null || !first.canRun || !first.online) {
    return lookOf(first);
  }
  const offered = known === true ? true : await api.isOffered();
  if (offered !== true) return lookOf({ ...first, offered });
  const [profile, deletionScheduled, told] = await Promise.all([
    api.profile(),
    api.isDeletionScheduled(),
    marks.mark(),
  ]);
  // Without an answer nothing is asked about a mark. The notice and the email do not depend on it.
  const mark = told === 'unknown' ? null : told;
  restartMark.set(mark);
  const facts: RoutingFacts = { ...first, offered, profile, deletionScheduled, mark };
  const { id } = screenFor(facts);
  // After "No" the way on is to start again, and that needs the package where it may be used.
  const opens = id === 'load' || (id === 'A2' && isAdmitted(facts));
  if (!opens) return lookOf(facts, { mark });
  onOpening();
  return { ...(await lookInside(accountId, facts)), mark };
}

export interface Messenger {
  /** Null while the first look runs. */
  readonly look: Look | null;
  /** The package is being opened or has been. */
  readonly isOpening: boolean;
  readonly lookAgain: () => Promise<void>;
  readonly saveProfile: (ageBand: AgeBand, name: string) => Promise<SavedProfile>;
}

/** Gathers the facts for the table "Which screen opens", and looks again when one changes. */
export function useMessenger(signIn: SignInState, offered: boolean | 'unknown'): Messenger {
  const [look, setLook] = useState<Look | null>(null);
  const [isOpening, setIsOpening] = useState(false);
  const [isDue, setIsDue] = useState(false);
  const latest = useRef(0);
  const { kind, accountId, failedRefresh } = signIn;

  const lookAgain = useCallback(async (): Promise<void> => {
    if (kind === 'settling') return;
    latest.current += 1;
    const mine = latest.current;
    const now = { kind, accountId, failedRefresh };
    const found = await lookAround(now, offered, () => {
      if (mine === latest.current) setIsOpening(true);
    }).catch(
      // A local record that cannot be read counts as unknown, never as absent.
      () => lookOf(factsFrom(now, UNKNOWN_LOCALLY, 'unknown')),
    );
    if (mine !== latest.current) return;
    setLook(found);
    setIsDue(found === null);
  }, [kind, accountId, failedRefresh, offered]);

  useEffect(() => {
    setLook(null);
    setIsOpening(false);
    void lookAgain();
    return () => {
      latest.current += 1;
    };
  }, [lookAgain]);

  const screen = look?.screen.id;
  useEffect(() => {
    if (look === null) return;
    let isCurrent = true;
    const again = (): void => {
      if (isCurrent) void lookAgain();
    };
    look.whenFree?.then(again, () => undefined);
    look.whenClosed?.then(again, () => undefined);
    if (screen === 'G2') window.addEventListener('online', again);
    return () => {
      isCurrent = false;
      window.removeEventListener('online', again);
    };
  }, [look, screen, lookAgain]);

  // What has to be deleted first is tried again until it is gone.
  useEffect(() => {
    if (!isDue) return;
    const timer = setInterval(() => void lookAgain(), LOCAL_RETRY_MS);
    return () => clearInterval(timer);
  }, [isDue, lookAgain]);

  return {
    look,
    isOpening,
    lookAgain,
    saveProfile: (ageBand, name) => api.saveProfile(ageBand, name),
  };
}
