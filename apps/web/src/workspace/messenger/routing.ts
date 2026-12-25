import type { NewKeyReason, PathVariant, RealState } from '@dayflow/messenger';

/**
 * Which screen of the messenger opens: the table "Which screen opens" of 03-UI-SPEC, as code. No
 * React, no SDK, no clock.
 */

/** What an interrupted change of the recovery setup has left behind. Plan 03-12 reads it. */
export type Resume = {
  readonly path: 'setup' | 'new_key' | 'start_again';
  readonly reason: NewKeyReason | null;
} & (
  | { readonly kind: 'done'; readonly variant: PathVariant }
  | { readonly kind: 'unchanged' | 'finish' | 'needs_reset' | 'obsolete' | 'no_answer' }
);

export interface RoutingFacts {
  /** `GET /v1/messenger/status`. */
  readonly offered: boolean | 'unknown';
  /** `out`: by choice, or never signed in. `ended`: the refresh answered 401. `unknown`: no answer. */
  readonly signIn: 'in' | 'ended' | 'unknown' | 'out';
  /** "Messages were on here". */
  readonly hasNote: boolean;
  /** What is left of an ended sign-in (D-33). */
  readonly localCopy: 'kept' | 'deleted' | 'none' | 'unknown';
  /** Only for the text of G4. */
  readonly keptUntil: number | null;
  readonly canRun: boolean;
  readonly online: boolean;
  readonly isLoaded: boolean;
  readonly deletionScheduled: boolean;
  readonly otherTab: boolean;
  readonly mark: {
    readonly mustAnswer: boolean;
    readonly answer: 'me' | 'not_me' | null;
  } | null;
  /** Null: there is none. */
  readonly wait:
    | { readonly state: 'waiting' | 'ready' | 'over'; readonly startedHere: boolean }
    | null
    | 'unknown';
  readonly hasRecord: boolean;
  /** Null until the package has looked. If it cannot, `no_answer`. */
  readonly resume: Resume | null;
  readonly profile: 'none' | 'allowed' | 'not_allowed' | 'unknown';
  /** Null until the package has looked. If it cannot, `no_answer`. */
  readonly real: RealState | null;
  readonly hasOtherConfirmedDevice: boolean | 'unknown';
  /** The relay gave this device a new messaging session. */
  readonly mismatch: boolean;
  readonly storeWasCleared: boolean;
}

export type ScreenId =
  | 'today'
  | 'G1'
  | 'G2'
  | 'G3'
  | 'G4'
  | 'G5'
  | 'G6'
  | 'A1'
  | 'A2'
  | 'T1'
  | 'U1'
  | 'I1'
  | 'L1'
  | 'L2'
  | 'R1'
  | 'K1'
  | 'K4'
  | 'K5'
  | 'K6'
  | 'N1'
  | 'D1'
  | 'W1';

/** Which of its texts a screen shows. */
export type ScreenReason =
  | 'deleted'
  | 'kept'
  | 'no_key_works'
  | 'set_up_again'
  | 'mismatch'
  | 'store_cleared'
  | 'new_device'
  | 'no_recovery_key'
  | 'unsigned'
  | 'waiting'
  | 'ready'
  | 'over'
  | PathVariant;

/** What a screen says about a change that was interrupted. */
export type ScreenNotice =
  'setup_unfinished' | 'key_change_undone' | 'key_change_unfinished' | 'start_again_undone';

/** `load`: the package has to be opened first, to answer what is missing. G1 shows meanwhile. */
export type Screen =
  | { readonly id: ScreenId; readonly reason?: ScreenReason; readonly notice?: ScreenNotice }
  | { readonly id: 'load' };

interface Row {
  /** The number in UI-SPEC. */
  readonly row: string;
  readonly matches: (facts: RoutingFacts) => boolean;
  readonly screen: (facts: RoutingFacts) => Screen;
}

const LOAD: Screen = { id: 'load' };
const U1: Screen = { id: 'U1' };

/** Null while nobody knows. */
const holdsKeys = (real: RealState | null): boolean | null => {
  if (real === null || real.kind === 'no_answer') return null;
  if (real.kind === 'no_keys') return false;
  if (real.kind === 'no_usable_setup') return real.holdsKeys;
  return real.thisDevice === 'ready' || real.thisDevice === 'unsigned';
};
/** The relay has said yes to everything that comes before the package. */
const isAdmitted = ({ offered, signIn, profile }: RoutingFacts): boolean =>
  offered === true && signIn === 'in' && profile === 'allowed';
/** Nothing that destroys or begins anew may open on such facts. */
const isUncertain = ({ offered, signIn, profile }: RoutingFacts): boolean =>
  offered !== true || signIn !== 'in' || profile === 'unknown';

/**
 * W1 takes the place of L2 and I1 while a wait runs, whoever started it. When that is unknown,
 * neither may open.
 */
const orWait = (
  { wait }: RoutingFacts,
  next: Screen & { readonly id: ScreenId },
  unknown: Screen,
): Screen => {
  if (wait === 'unknown') return unknown;
  if (wait === null || wait.state === 'over') return next;
  return {
    id: 'W1',
    reason: wait.state,
    ...(next.notice === undefined ? {} : { notice: next.notice }),
  };
};

/** Never U1 for a change that may have deleted something, because U1 says that nothing was. */
const UNRESOLVED: Readonly<Record<Resume['path'], Screen>> = {
  setup: U1,
  new_key: { id: 'K5' },
  start_again: { id: 'K6' },
};

/** The table "Real state found". Null: the record is void, so the rows after it decide. */
const resumed = (facts: RoutingFacts, resume: Resume): Screen | null => {
  const { path, kind } = resume;
  const unresolved = UNRESOLVED[path];
  if (kind === 'done') return { id: 'K4', reason: resume.variant };
  if (kind === 'obsolete' || (kind === 'needs_reset' && path === 'new_key')) return null;
  if (kind === 'no_answer' || isUncertain(facts)) return unresolved;
  if (kind === 'needs_reset') return orWait(facts, { id: 'I1' }, unresolved);
  if (path === 'setup') return { id: 'K1', notice: 'setup_unfinished' };
  if (kind === 'finish') return { id: 'K1', notice: 'key_change_unfinished' };
  return path === 'new_key'
    ? { id: 'K1', notice: 'key_change_undone' }
    : orWait(facts, { id: 'L2', notice: 'start_again_undone' }, unresolved);
};

const keyReason = ({ mismatch, storeWasCleared }: RoutingFacts): ScreenReason => {
  if (mismatch) return 'mismatch';
  return storeWasCleared ? 'store_cleared' : 'new_device';
};

/** From top to bottom; the first match wins. */
const ROWS: readonly Row[] = [
  {
    row: '1',
    matches: ({ offered, signIn, hasNote }) =>
      offered === false || signIn === 'out' || (signIn !== 'in' && !hasNote),
    screen: () => ({ id: 'today' }),
  },
  {
    // Without a certain answer about the copy, row 11 applies.
    row: '2',
    matches: ({ signIn, localCopy }) =>
      signIn === 'ended' && (localCopy === 'deleted' || localCopy === 'kept'),
    screen: ({ localCopy }) => ({ id: 'G4', reason: localCopy === 'kept' ? 'kept' : 'deleted' }),
  },
  { row: '3', matches: ({ canRun }) => !canRun, screen: () => ({ id: 'G3' }) },
  {
    row: '4',
    matches: ({ online, isLoaded }) => !online && !isLoaded,
    screen: () => ({ id: 'G2' }),
  },
  { row: '5', matches: (facts) => facts.deletionScheduled, screen: () => ({ id: 'G6' }) },
  { row: '6', matches: (facts) => facts.otherTab, screen: () => ({ id: 'G5' }) },
  { row: '7', matches: ({ mark }) => mark?.mustAnswer === true, screen: () => ({ id: 'A1' }) },
  {
    row: '8',
    matches: (facts) =>
      facts.hasRecord && (facts.resume === null || resumed(facts, facts.resume) !== null),
    screen: (facts) => (facts.resume && resumed(facts, facts.resume)) ?? LOAD,
  },
  {
    // Whoever may not use messages never downloads the package for this.
    row: '8a',
    matches: (facts) =>
      facts.wait !== null &&
      facts.wait !== 'unknown' &&
      facts.wait.startedHere &&
      (facts.real === null ? isAdmitted(facts) : holdsKeys(facts.real) === false),
    screen: ({ real, wait }) =>
      real === null || wait === null || wait === 'unknown'
        ? LOAD
        : { id: 'W1', reason: wait.state },
  },
  { row: '9', matches: ({ mark }) => mark?.answer === 'not_me', screen: () => ({ id: 'A2' }) },
  {
    row: '10',
    matches: ({ profile, ...facts }) =>
      profile === 'none' && facts.offered === true && facts.signIn === 'in',
    screen: () => ({ id: 'T1' }),
  },
  {
    row: '11',
    matches: (facts) =>
      !isAdmitted(facts) ||
      facts.real?.kind === 'no_answer' ||
      (facts.wait === 'unknown' && holdsKeys(facts.real) === false),
    screen: () => U1,
  },
  // From here on the package must have looked.
  { row: '12 to 16', matches: ({ real }) => real === null, screen: () => LOAD },
  {
    row: '12',
    matches: ({ real }) => real?.kind === 'no_usable_setup' && !real.holdsKeys,
    screen: (facts) => {
      if (facts.hasOtherConfirmedDevice === 'unknown') return U1;
      return facts.hasOtherConfirmedDevice
        ? { id: 'L1', reason: 'no_key_works' }
        : orWait(facts, { id: 'I1' }, U1);
    },
  },
  {
    row: '13',
    matches: ({ real }) => real?.kind === 'complete' && real.thisDevice === 'other_identity',
    screen: () => ({ id: 'R1', reason: 'set_up_again' }),
  },
  {
    row: '14',
    matches: ({ real }) => real?.kind === 'complete' && real.thisDevice === 'lacks_keys',
    screen: (facts) => ({ id: 'R1', reason: keyReason(facts) }),
  },
  { row: '15', matches: ({ real }) => real?.kind === 'no_keys', screen: () => ({ id: 'K1' }) },
];

/** Row 16: this device holds its keys. */
const ready = ({ real }: RoutingFacts): Screen => {
  if (real?.kind === 'no_usable_setup') return { id: 'D1', reason: 'no_recovery_key' };
  return real?.kind === 'complete' && real.thisDevice === 'unsigned'
    ? { id: 'D1', reason: 'unsigned' }
    : { id: 'D1' };
};

export function screenFor(facts: RoutingFacts): Screen {
  return (ROWS.find(({ matches }) => matches(facts))?.screen ?? ready)(facts);
}
