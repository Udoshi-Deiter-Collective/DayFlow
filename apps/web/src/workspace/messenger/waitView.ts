import { type Consequences, SO_FAR } from './consequences';
import type { Choice, IdentityFacts, LostFactor, Starts, Wait } from './identityCheck';

/**
 * W1, the wait itself: every state of its tables in 03-UI-SPEC as data. No React, no clock: the
 * state is the relay's, and a time is only ever written out. What may be said about earlier
 * messages comes from `consequences`.
 */

export type WaitButton =
  | 'close'
  | 'enter_key'
  | 'use_stronger'
  | 'stop'
  | 'go_on'
  | 'cant_use_app'
  | 'look_for_key'
  | 'start_again'
  | 'check_again';

export interface WaitAction {
  readonly does: WaitButton;
  readonly label: string;
  readonly style?: 'primary' | 'danger';
}

export interface WaitView {
  readonly state: 'starting' | 'waiting' | 'ready' | 'over';
  readonly heading: string;
  readonly text: readonly string[];
  readonly actions: readonly WaitAction[];
}

export interface WaitFacts {
  readonly wait: Wait | 'starting';
  readonly said: Consequences;
  /** What the relay offers now. Null: it did not say. */
  readonly choice: Choice | null;
  readonly starts: Starts | null;
  /** The relay knows a way after the authenticator app, so a second wait can follow. */
  readonly canGoWeaker: boolean;
  /** How a time of the relay is written. */
  readonly when: (at: number) => string;
}

const NEEDED = { totp: 'your authenticator app', email: 'a code sent to your email' } as const;
const NAMES = { passkey: 'passkey', totp: 'authenticator app' } as const;
const RANK = { email: 0, totp: 1, passkey: 2 } as const;

const NOT_HERE = 'This was not started in this sign-in. If that wasn’t you, stop it now.';
const TRIED = SO_FAR.may_be_gone ?? '';
const KEY_STILL_OPENS =
  'There is a complete setup on the server. If you have its newest recovery key, use it. If you go on, the messages it opens are gone for good.';
const PROTECT =
  'If that wasn’t you: Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know.';

const join = (...parts: readonly (string | null)[]): string =>
  parts.filter((part) => part !== null && part !== '').join(' ');

/** A way that counts at once and is stronger than the one this wait is for. */
export const strongerWay = (wait: Wait, choice: Choice | null): LostFactor | null =>
  choice?.kind === 'now' && RANK[choice.method] > RANK[wait.method] ? choice.method : null;

/** Whether the relay lists a wait after the authenticator app is reported lost too. */
export const canGoWeaker = (facts: IdentityFacts | null, wait: Wait): boolean => {
  const lost = [...wait.lost.filter((factor) => factor !== 'totp'), 'totp'];
  return (
    facts?.afterLoss.some(
      (entry) =>
        entry.choice.kind === 'after_wait' &&
        entry.lost.length === lost.length &&
        entry.lost.every((factor, index) => factor === lost[index]),
    ) === true
  );
};

/** What works at once if it turns up: the key, and the way whose loss led to this wait. */
const ifFound = (wait: Wait, said: Consequences): string | null => {
  const factor = wait.method === 'totp' ? 'passkey' : wait.lost.at(-1);
  const parts = [
    ...(said.offerKey ? ['your recovery key'] : []),
    ...(factor === undefined || wait.lost.length === 0 ? [] : [`your ${NAMES[factor]}`]),
  ];
  return parts.length === 0
    ? null
    : `If you find ${parts.join(' or ')}, use it now. You don’t have to wait.`;
};

/** A new beginning needs as many free starts as it has steps. Null: the relay did not say. */
const aboutStopping = ({ wait, starts, when }: WaitFacts & { readonly wait: Wait }) => {
  if (starts === null) return null;
  const { at, of } = wait.step;
  if (starts.left < of) {
    const from = of === 2 ? starts.twoFrom : starts.oneFrom;
    return from === null
      ? null
      : `If you stop, you may not be able to start again until ${when(from)}.`;
  }
  return at === 2
    ? 'If you stop, you begin again with the first wait.'
    : 'If you stop, you have to begin again with a new wait.';
};

const readySoFar = ({ soFar }: Consequences): string | null =>
  soFar === 'nothing_deleted' ? 'Nothing has been deleted yet.' : SO_FAR[soFar];

/** On a device that did not start it, stopping comes first and is the only main button. */
const ordered = (wait: Wait, actions: readonly (WaitAction | null)[]): readonly WaitAction[] => {
  const all = actions.filter((action): action is WaitAction => action !== null);
  if (wait.startedHere) return all;
  return [
    { does: 'stop', label: 'Stop it', style: 'primary' },
    ...all.filter(({ does }) => does !== 'stop').map(({ does, label }) => ({ does, label })),
  ];
};

const key = (said: Consequences): WaitAction | null =>
  said.offerKey ? { does: 'enter_key', label: 'Enter my key' } : null;
const stronger = ({ wait, choice }: WaitFacts & { readonly wait: Wait }): WaitAction | null => {
  const way = strongerWay(wait, choice);
  return way === null ? null : { does: 'use_stronger', label: `Use my ${NAMES[way]} after all` };
};

function waiting(facts: WaitFacts & { readonly wait: Wait }): WaitView {
  const { wait, said, when } = facts;
  const { at, of } = wait.step;
  const isFirstOfTwo = of === 2 && at === 1;
  const soFar = wait.used ? TRIED : SO_FAR[said.soFar];
  const comeBack = isFirstOfTwo
    ? `Come back after that time and before ${when(wait.usableUntil)} to start the second wait. It doesn’t start by itself. The earliest you can start again is ${when(wait.earliestAt)}.`
    : `Come back after that time and before ${when(wait.usableUntil)}. You will need ${NEEDED[wait.method]}.`;
  return {
    state: 'waiting',
    heading:
      of === 2
        ? `Step ${at} of 2: wait until ${when(wait.endsAt)}`
        : `You can start again after ${when(wait.endsAt)}`,
    text: [
      wait.startedHere ? null : NOT_HERE,
      join(soFar, 'We sent an email about this. You don’t have to keep DayFlow open.'),
      comeBack,
      ifFound(wait, said),
      aboutStopping(facts),
    ].filter((part): part is string => part !== null),
    actions: ordered(wait, [
      { does: 'close', label: 'Close', style: 'primary' },
      key(said),
      stronger(facts),
      { does: 'stop', label: 'Stop waiting', style: 'danger' },
    ]),
  };
}

/** The first of two waits is done: the second has to be started, or the app turned up. */
function firstDone(facts: WaitFacts & { readonly wait: Wait }): WaitView {
  const { wait, said, when } = facts;
  return {
    state: 'ready',
    heading: 'Step 1 of 2 is done',
    text: [
      wait.startedHere ? null : NOT_HERE,
      join(
        wait.used ? TRIED : readySoFar(said),
        `Until ${when(wait.usableUntil)} you can start the second wait. It takes about 24 hours. If you found your authenticator app, you can go on with it now.`,
      ),
      aboutStopping(facts),
    ].filter((part): part is string => part !== null),
    actions: ordered(wait, [
      { does: 'cant_use_app', label: 'I can’t use my authenticator app', style: 'primary' },
      { does: 'go_on', label: 'Use my authenticator app' },
      key(said),
      stronger(facts),
      { does: 'close', label: 'Not now' },
      { does: 'stop', label: 'Stop, change nothing', style: 'danger' },
    ]),
  };
}

function ready(facts: WaitFacts & { readonly wait: Wait }): WaitView {
  const { wait, said, when } = facts;
  if (wait.step.of === 2 && wait.step.at === 1) return firstDone(facts);
  const steps = `You save a new recovery key first. Then you confirm that it’s you with ${NEEDED[wait.method]}.`;
  // Someone who learns only now that the app is lost can still report it.
  const cantUse: WaitAction | null =
    wait.method === 'totp' && facts.canGoWeaker
      ? { does: 'cant_use_app', label: 'I can’t use my authenticator app' }
      : null;
  if (wait.used) {
    return {
      state: 'ready',
      heading: 'You can finish starting again',
      text: [
        wait.startedHere ? null : NOT_HERE,
        `${TRIED} You can finish until ${when(wait.usableUntil)}.`,
        steps,
        said.mentionCompleteSetup ? KEY_STILL_OPENS : null,
      ].filter((part): part is string => part !== null),
      actions: ordered(wait, [
        { does: 'go_on', label: 'Go on', style: 'primary' },
        cantUse,
        key(said),
        { does: 'close', label: 'Not now' },
        { does: 'stop', label: 'Stop', style: 'danger' },
      ]),
    };
  }
  const after = {
    gone: 'Only after that are your earlier messages gone for good.',
    may_be_gone: 'Only after that may your earlier messages be gone for good.',
    no_warning: null,
  }[said.afterThis];
  return {
    state: 'ready',
    heading: 'You can start again now',
    text: [
      wait.startedHere ? null : NOT_HERE,
      join('The wait is over.', readySoFar(said), `You can go on until ${when(wait.usableUntil)}.`),
      join(steps, after),
      aboutStopping(facts),
    ].filter((part): part is string => part !== null),
    actions: ordered(wait, [
      { does: 'go_on', label: 'Go on', style: 'primary' },
      cantUse,
      key(said),
      stronger(facts),
      { does: 'close', label: 'Not now' },
      { does: 'stop', label: 'Stop, change nothing', style: 'danger' },
    ]),
  };
}

/** Once starting again was tried with the wait, nothing here says that nothing was changed. */
const whyOver = (wait: Wait, when: (at: number) => string): string => {
  const { used } = wait;
  switch (wait.reason) {
    case 'stopped':
      return join(
        'Someone stopped it, on a signed-in device or with the link in the email.',
        used ? TRIED : 'Nothing was changed.',
        PROTECT,
      );
    case 'factor_changed':
      return join(
        'A passkey, an authenticator app or the email address of this account was added, removed or changed. For safety, that ends the wait.',
        used ? TRIED : 'Nothing was changed in your messages.',
      );
    case 'expired':
      return join(`The time to use it ended on ${when(wait.usableUntil)}.`, used ? TRIED : null);
    default:
      return used ? TRIED : 'Nothing was changed.';
  }
};

function over({ wait, said, when }: WaitFacts & { readonly wait: Wait }): WaitView {
  const look: WaitAction = { does: 'look_for_key', label: 'Look for my key', style: 'primary' };
  return {
    state: 'over',
    heading: 'The wait has ended',
    text: [whyOver(wait, when)],
    actions: [
      ...(said.noKeyWorks ? [] : [look]),
      {
        does: 'start_again',
        label: 'Start again',
        ...(said.noKeyWorks ? { style: 'primary' as const } : {}),
      },
      { does: 'close', label: 'Close' },
    ],
  };
}

export function waitView(facts: WaitFacts): WaitView {
  const { wait } = facts;
  if (wait === 'starting') {
    return {
      state: 'starting',
      heading: 'We don’t know yet if the wait has begun',
      text: [],
      actions: [
        { does: 'check_again', label: 'Check again', style: 'primary' },
        { does: 'close', label: 'Close' },
      ],
    };
  }
  const given = { ...facts, wait };
  switch (wait.state) {
    case 'waiting':
      return waiting(given);
    case 'ready':
      return ready(given);
    case 'over':
      return over(given);
  }
}

/** A wait that is over without a screen: the routing goes on. */
export const endsSilently = (wait: Wait): boolean =>
  wait.state === 'over' && (wait.reason === 'stronger_used' || wait.reason === 'continued');

/** What the next screen says once after a wait was stopped. */
export const STOPPED_WAIT = {
  unused: 'The wait was stopped. Nothing was changed.',
  used: `The wait was stopped. ${TRIED}`,
} as const;
export type StoppedWait = keyof typeof STOPPED_WAIT;

/** What the table "Which screen opens" knows of a wait. */
export type WaitFact =
  | { readonly state: 'waiting' | 'ready' | 'over'; readonly startedHere: boolean }
  | null
  | 'unknown';

/** The wait as the table "Which screen opens" needs it. No answer: nobody knows. */
export const waitFact = (answer: IdentityFacts | null): WaitFact => {
  if (answer === null) return 'unknown';
  const { wait } = answer;
  if (wait === null) return null;
  // For 30 seconds it can still become a wait; W1 says so.
  if (wait === 'starting') return { state: 'waiting', startedHere: true };
  // Its end is shown once, in the browser that started it; some ends have no screen at all.
  if (wait.state === 'over' && (!wait.startedHere || endsSilently(wait))) return null;
  return { state: wait.state, startedHere: wait.startedHere };
};
