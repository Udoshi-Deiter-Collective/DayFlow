import type { PathResult, RealState } from '@dayflow/messenger';
import { type JSX, useEffect, useState, useSyncExternalStore } from 'react';
import { keySession, startAgainSession } from '../../src/workspace/messenger/clientHolder';
import type {
  Choice,
  IdentityCheck,
  IdentityFacts,
  Wait,
} from '../../src/workspace/messenger/identityCheck';
import type { CloseGuard } from '../../src/workspace/messenger/MessengerDialog';
import { KeyFlow } from '../../src/workspace/messenger/MessengerFlow';
import { createObservable } from '../../src/workspace/messenger/observable';
import { StartAgainView } from '../../src/workspace/messenger/StartAgainView';
import {
  createStartAgainSession,
  type OtherDevice,
  type StartAgainEntry,
  type StartAgainExit,
  type StartAgainSession,
} from '../../src/workspace/messenger/startAgainSession';

/**
 * Starting again as the app runs it, with a pretended relay and package. `?way=` is what the relay
 * names, `?prove=` and `?mail=` what its answers are, `?end=` what the work ends with.
 */

const ask = new URLSearchParams(location.search);
/** Not a real key. */
const KEY = 'EsT7 k2Pq 9aBc dW4x 7hJm N3rt YuZ8 pLq2 bVc6 Xw5e Rt9K mNb4';
const MARKS = { storageKeyId: null, identityKey: null, backupVersion: null };
export const AT = Date.UTC(2026, 11, 25, 15, 40);
const DAY = 86_400_000;

export const WAIT: Wait = {
  id: 'wait-1',
  state: 'waiting',
  method: 'email',
  lost: [],
  step: { at: 1, of: 1 },
  endsAt: AT,
  usableUntil: AT + 7 * DAY,
  earliestAt: AT,
  startedHere: true,
  used: false,
};
export const DEVICES: readonly OtherDevice[] = [
  { id: 'd2', name: 'Firefox on Linux', lastUsedAt: AT - DAY, matrixDeviceId: 'DEVICETWO' },
  {
    id: 'd3',
    name: 'A_very_long_device_name_without_any_space_in_it_at_all',
    lastUsedAt: null,
    matrixDeviceId: 'DEVICETHREE',
  },
];

const CHOICES: Readonly<Record<string, Choice>> = {
  passkey: { kind: 'now', method: 'passkey' },
  totp: { kind: 'now', method: 'totp' },
  email: { kind: 'after_wait', method: 'email', why: 'only_email' },
  settling: { kind: 'settling', until: AT },
  'sign-in': { kind: 'sign_in_again', method: 'passkey' },
  'no-way': { kind: 'none' },
};
const TOTP_NEXT: Choice = { kind: 'after_wait', method: 'totp', why: 'lost' };
const EMAIL_NEXT: Choice = { kind: 'after_wait', method: 'email', why: 'lost' };

export function pretendFacts(): IdentityFacts | null {
  const way = ask.get('way') ?? 'passkey';
  const choice = CHOICES[way];
  if (choice === undefined) return null;
  const left = Number(ask.get('left') ?? 3);
  const wait = ask.get('wait');
  return {
    choice,
    maskedEmail: 'p•••@example.test',
    afterLoss: ask.has('weaker')
      ? [
          { lost: ['passkey'], choice: TOTP_NEXT },
          { lost: ['passkey', 'totp'], choice: EMAIL_NEXT },
          { lost: ['totp'], choice: EMAIL_NEXT },
        ]
      : [],
    firstSetupRefused: false,
    starts: { left, oneFrom: left > 0 ? null : AT + 9 * DAY, twoFrom: AT + 12 * DAY },
    wait: wait === null ? null : { ...WAIT, state: wait === 'ready' ? 'ready' : 'waiting' },
  };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, 150));

function pretendCheck(): IdentityCheck {
  const prove = ask.get('prove');
  const mail = ask.get('mail');
  let tries = 0;
  let wait: Wait | null = null;
  return {
    choiceNow: async () => {
      await pause();
      const facts = pretendFacts();
      return facts === null || wait === null ? facts : { ...facts, wait };
    },
    begin: async () => ({ kind: 'check', checkId: 'check-1', method: null }),
    sendCode: async () => true,
    prove: async ({ proof }) => {
      await pause();
      tries += 1;
      if (prove === 'refused') return { kind: 'problem', problem: 'refused' };
      if (prove === 'wrong' && tries === 1) {
        const problem = proof.method === 'passkey' ? 'passkey_failed' : 'wrong_code';
        return { kind: 'problem', problem };
      }
      return { kind: 'permission', permissionId: 'permission-1' };
    },
    bind: async () => true,
    beginWait: async () => ({ kind: 'check', checkId: 'check-w', method: null }),
    startWait: async () => {
      await pause();
      tries += 1;
      if (tries === 1 && mail === 'failed') {
        return { kind: 'not_started', reason: 'email', possibleAt: null };
      }
      if (tries === 1 && mail === 'unclear') return { kind: 'unclear' };
      if (tries === 1 && mail === 'wrong') return { kind: 'wrong_code' };
      wait = WAIT;
      return { kind: 'started', wait };
    },
    waitShown: async () => undefined,
  };
}

const pretendKeys = () => {
  const end = ask.get('end');
  const real: RealState =
    ask.has('interrupted') || end === 'interrupted'
      ? { kind: 'no_usable_setup', holdsKeys: false, marks: MARKS }
      : { kind: 'complete', thisDevice: 'lacks_keys', marks: MARKS };
  const done: PathResult = { kind: 'done', variant: 'start_again', rescue: 'nothing_to_do' };
  return {
    inspect: async () => real,
    prepare: async () => ({
      text: KEY,
      prepared: { kind: 'prepared_key' } as const,
      confirms: (typed: string) => typed.replace(/\s/g, '') === KEY.replace(/\s/g, '').slice(-8),
    }),
    run: async (): Promise<PathResult> => {
      await pause();
      return end === 'refused' ? { kind: 'refused' } : done;
    },
    settleKeptStores: async () => undefined,
    hasKeptStore: createObservable(ask.has('old-store')),
  };
};

/** The course, and after it the place where it led. */
export function WholeStartAgain({
  entry,
  close,
  guard,
  onExit,
}: {
  readonly entry: StartAgainEntry;
  readonly close: () => void;
  readonly guard: (g: CloseGuard | null) => void;
  /** Missing: the place is named on the page. */
  readonly onExit?: (exit: StartAgainExit) => void;
}): JSX.Element | null {
  const [session, setSession] = useState<StartAgainSession | null>(null);
  const [isOver, setIsOver] = useState(false);
  const [led, setLed] = useState<string | null>(null);
  const keys = useSyncExternalStore(keySession.subscribe, keySession.getSnapshot);
  useEffect(() => {
    const made = createStartAgainSession(
      {
        check: pretendCheck(),
        keys: pretendKeys(),
        shown: keySession,
        devices: async () => (ask.has('devices') ? DEVICES : []),
        onExit: (exit) => {
          if (onExit !== undefined) return onExit(exit);
          if (exit.to === 'closed') {
            document.title = `stopped: ${exit.stopped}`;
            return close();
          }
          setLed(exit.to);
        },
        onOver: () => setIsOver(true),
      },
      entry,
    );
    setSession(made);
    // As `beginStartAgain` does: the key screens look here to know that their key is kept.
    startAgainSession.set(made);
    return () => {
      startAgainSession.set(null);
      made.stop();
    };
  }, [entry, close, onExit]);
  if (keys !== null) {
    return (
      <KeyFlow
        session={keys}
        masked={false}
        isLed={!isOver}
        onClose={close}
        onGuard={guard}
        onRoute={async () => close()}
      />
    );
  }
  if (led !== null) return <p>Led to {led}</p>;
  if (session === null || isOver) return null;
  return <StartAgainView session={session} onOpenAccount={close} onGuard={guard} />;
}
