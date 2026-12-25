import { type JSX, type ReactNode, useCallback, useState } from 'react';
import { type ConsequenceFacts, consequences } from '../../../src/workspace/messenger/consequences';
import type { Choice, Starts, Wait } from '../../../src/workspace/messenger/identityCheck';
import type { CloseGuard } from '../../../src/workspace/messenger/MessengerDialog';
import { BeforeWait } from '../../../src/workspace/messenger/screens/BeforeWaitScreen';
import {
  ConfirmIdentity,
  LookForKey,
  NoWay,
  StartAgain,
} from '../../../src/workspace/messenger/screens/StartAgainScreens';
import {
  ProtectAccount,
  StartedAgain,
} from '../../../src/workspace/messenger/screens/StartedAgainScreens';
import { TheWait, type TheWaitProps } from '../../../src/workspace/messenger/screens/WaitScreen';
import { dayAndTime } from '../../../src/workspace/messenger/screens/when';
import type { Origin, WaitPlan } from '../../../src/workspace/messenger/startAgainFlow';
import type {
  StartAgainEntry,
  StartAgainExit,
  StartAgainView,
} from '../../../src/workspace/messenger/startAgainSession';
import { type AskWait, openWait, type WaitState } from '../../../src/workspace/messenger/waitFlow';
import { waitView } from '../../../src/workspace/messenger/waitView';
import { Dialog } from '../../../src/workspace/ui/Dialog';
import { AT, DEVICES, pretendFacts, WAIT, WholeStartAgain } from '../startAgainFlow';

/**
 * L1, L2, P1, P2, W0 and W1 (plans 24, 27 and 28). `?said=` is what may be said: `used` after a wait was
 * used, `no-key` where no key works, `first` after I1, `refused` after its refusal.
 */

const ask = new URLSearchParams(location.search);
const nothing = (): void => undefined;
const MARKS = { storageKeyId: null, identityKey: null, backupVersion: null };

const SAID: Readonly<Record<string, Partial<ConsequenceFacts>>> = {
  used: { used: true },
  unknown: { used: 'unknown' },
  'no-key': { real: { kind: 'no_usable_setup', holdsKeys: false, marks: MARKS } },
  first: { origin: 'I1', real: { kind: 'no_usable_setup', holdsKeys: false, marks: MARKS } },
  refused: {
    origin: 'I1',
    refusedAfterI1: true,
    real: { kind: 'no_usable_setup', holdsKeys: false, marks: MARKS },
  },
  a2: { origin: 'A2' },
};
const hasOldStore = ask.has('old-store');
const said = consequences({
  used: false,
  origin: 'other',
  real: { kind: 'complete', thisDevice: 'lacks_keys', marks: MARKS },
  oldStoreHere: hasOldStore,
  refusedAfterI1: false,
  ...SAID[ask.get('said') ?? ''],
});
const isFirstSetup = ask.get('said') === 'first';
const afterA2 = ask.get('said') === 'a2' ? nothing : undefined;

function InDialog({
  children,
}: {
  readonly children: (close: () => void, guard: (g: CloseGuard | null) => void) => ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(true);
  const [guard, setGuard] = useState<CloseGuard | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const keep = useCallback((next: CloseGuard | null) => setGuard(() => next), []);
  return (
    <main>
      <h1>Messenger states</h1>
      <p>{open ? 'Open' : 'Closed'}</p>
      <Dialog
        open={open}
        onClose={guard ?? close}
        closeOnBackdrop={guard === null}
        title="DayFlow Messenger"
        className="df-msg-dialog"
      >
        {children(close, keep)}
      </Dialog>
    </main>
  );
}
const still = (screen: (close: () => void) => JSX.Element) => (): JSX.Element => (
  <InDialog>{(close) => screen(close)}</InDialog>
);
const whole = (entry: StartAgainEntry) => (): JSX.Element => (
  <InDialog>
    {(close, guard) => <WholeStartAgain entry={entry} close={close} guard={guard} />}
  </InDialog>
);

type View<S extends StartAgainView['screen']> = Extract<StartAgainView, { readonly screen: S }>;

const l1 = (devices: boolean, noKeyWorks: boolean) =>
  still(() => (
    <LookForKey
      devices={devices ? DEVICES : []}
      noKeyWorks={noKeyWorks}
      isChecking={ask.has('checking')}
      onEnterKey={nothing}
      onUseDevice={nothing}
      onNothingLeft={nothing}
    />
  ));
const l2 = (view: Partial<View<'L2'>>) =>
  still(() => (
    <StartAgain
      view={{
        screen: 'L2',
        answer: 'now',
        method: 'passkey',
        isChecking: false,
        notice: null,
        ...view,
      }}
      said={said}
      hasOldStore={hasOldStore}
      onBack={nothing}
      onContinue={nothing}
      onTryAgain={nothing}
    />
  ));
const p1 = (view: Partial<View<'P1'>>) =>
  still((close) => (
    <ConfirmIdentity
      view={{
        screen: 'P1',
        method: 'passkey',
        maskedEmail: 'p•••@example.test',
        isWorking: false,
        problem: null,
        problems: 0,
        isCodeNew: false,
        ...view,
      }}
      said={said}
      isFirstSetup={isFirstSetup}
      onConfirm={nothing}
      onStop={close}
      onCantUse={nothing}
      onSendNewCode={nothing}
    />
  ));
const p2 = (reason: View<'P2'>['reason'], more: Partial<View<'P2'>> = {}) =>
  still((close) => (
    <NoWay
      view={{
        screen: 'P2',
        reason,
        throwAwayKey: ask.has('key-saved'),
        notFirst: false,
        lostPasskey: false,
        ...more,
      }}
      said={said}
      hasOldStore={hasOldStore}
      onEnterKey={nothing}
      onSignOut={nothing}
      onBack={afterA2}
      onClose={close}
    />
  ));

const ONLY_EMAIL: WaitPlan = { why: 'only_email', lost: [], method: 'email' };
const LOST_PASSKEY: WaitPlan = { why: 'lost', lost: ['passkey'], method: 'totp' };
const LOST_TOTP: WaitPlan = { why: 'lost', lost: ['totp'], method: 'email' };
const LOST_BOTH: WaitPlan = { why: 'lost', lost: ['passkey', 'totp'], method: 'email' };
const facts = pretendFacts();
const w0 = (
  plan: WaitPlan & { readonly isSecond?: boolean },
  more: Partial<AskWait> = {},
): (() => JSX.Element) =>
  still((close) => {
    if (facts === null) return <p>No facts</p>;
    const opened = openWait(facts, {
      ...plan,
      usableUntil: AT,
      throwAwayKey: ask.has('key-saved'),
    });
    const wait: WaitState = opened.kind === 'ask' ? { ...opened, ...more } : opened;
    return (
      <BeforeWait
        wait={wait}
        isCodeNew={false}
        said={said}
        onStart={nothing}
        onLook={nothing}
        onCantUse={nothing}
        onSendNewCode={nothing}
        onCheckAgain={nothing}
        onOpenAccount={nothing}
        onBack={plan.isSecond === true ? nothing : afterA2}
        onClose={close}
      />
    );
  });
const DAY = 86_400_000;
const PASSKEY_NOW: Choice = { kind: 'now', method: 'passkey' };
const TWO: Partial<Wait> = {
  step: { at: 1, of: 2 },
  method: 'totp',
  lost: ['passkey', 'totp'],
  earliestAt: AT + DAY,
};
/** `?left=`: how many starts are free. */
const starts: Starts = {
  left: Number(ask.get('left') ?? 3),
  oneFrom: AT + 29 * DAY,
  twoFrom: AT + 29 * DAY,
};
const w1 = (
  wait: Partial<Wait> | 'starting',
  more: { readonly choice?: Choice; readonly canGoWeaker?: boolean } & Partial<TheWaitProps> = {},
) =>
  still((close) => {
    const { choice = null, canGoWeaker = false, ...props } = more;
    const shown = wait === 'starting' ? wait : { ...WAIT, ...wait };
    // What may be said follows the wait, as in the app.
    const says =
      shown !== 'starting' && shown.used && !ask.has('said')
        ? consequences({
            used: true,
            origin: 'other',
            real: ask.has('complete')
              ? { kind: 'complete', thisDevice: 'lacks_keys', marks: MARKS }
              : null,
            oldStoreHere: hasOldStore,
            refusedAfterI1: false,
          })
        : said;
    return (
      <TheWait
        view={waitView({ wait: shown, said: says, choice, starts, canGoWeaker, when: dayAndTime })}
        notice={null}
        isStopping={false}
        unclearStops={0}
        isChecking={false}
        later={null}
        onPress={(does) => (does === 'close' ? close() : undefined)}
        onContinue={nothing}
        {...props}
      />
    );
  });
const ORIGINS: Readonly<Record<string, Origin>> = { first: 'I1', a2: 'A2' };

const MARK_AT = Date.UTC(2026, 11, 24, 14, 10);
const holdsEarlier = ask.has('copy');
const a1 = (more: { readonly isSaving?: boolean; readonly isNotSaved?: boolean } = {}) =>
  still(() => (
    <StartedAgain
      at={MARK_AT}
      holdsEarlier={holdsEarlier}
      isSaving={false}
      isNotSaved={false}
      onNo={nothing}
      onYes={nothing}
      {...more}
    />
  ));

const FROM_A2: StartAgainEntry = { at: 'L2', origin: 'A2', notice: null };

/** A2 and the course that "Start again" opens from it, as the app ties them together. */
function AfterNo({
  close,
  guard,
  isNotSaved = false,
}: {
  readonly close: () => void;
  readonly guard: (g: CloseGuard | null) => void;
  readonly isNotSaved?: boolean;
}): JSX.Element {
  const [at, setAt] = useState('A2');
  // The same from one render to the next, or the course would begin anew each time.
  const onExit = useCallback(
    (exit: StartAgainExit): void => {
      if (exit.to === 'closed') return close();
      setAt(exit.to === 'back' ? 'A2' : `Led to ${exit.to}`);
    },
    [close],
  );
  if (at === 'course') {
    return <WholeStartAgain entry={FROM_A2} close={close} guard={guard} onExit={onExit} />;
  }
  if (at !== 'A2') return <p>{at}</p>;
  return (
    <ProtectAccount
      holdsEarlier={holdsEarlier}
      isSaving={false}
      isNotSaved={isNotSaved}
      onOpenAccount={() => setAt('Opened Account & devices')}
      onStartAgain={() => setAt('course')}
      onWasMe={() => setAt('Led to R1')}
    />
  );
}
const a2 = (isNotSaved: boolean) => (): JSX.Element => (
  <InDialog>
    {(close, guard) => <AfterNo close={close} guard={guard} isNotSaved={isNotSaved} />}
  </InDialog>
);

export const STATES: Readonly<Record<string, () => JSX.Element>> = {
  A1: a1(),
  'A1-saving': a1({ isSaving: true }),
  'A1-not-saved': a1({ isNotSaved: true }),
  A2: a2(false),
  'A2-not-saved': a2(true),
  'start-again-flow': whole({ at: 'L1', origin: 'R1' }),
  'start-again-flow-I1': whole({ at: 'I1' }),
  L1: l1(false, false),
  'L1-devices': l1(true, false),
  'L1-row12': l1(true, true),
  'L1-row12-alone': l1(false, true),
  L2: l2({}),
  'L2-totp': l2({ method: 'totp' }),
  'L2-wait': l2({ answer: 'after_wait', method: null }),
  'L2-none': l2({ answer: 'none', method: null }),
  'L2-undone': l2({ notice: 'undone' }),
  'L2-not-first': l2({ notice: 'not_first' }),
  P1: p1({}),
  'P1-totp': p1({ method: 'totp' }),
  'P1-email': p1({ method: 'email' }),
  'P1-working': p1({ isWorking: true }),
  'P1-opening': p1({ method: null, isWorking: true }),
  'P1-passkey-failed': p1({ problem: 'passkey_failed', problems: 1 }),
  'P1-wrong-code': p1({ method: 'totp', problem: 'wrong_code', problems: 1 }),
  'P1-wrong-email': p1({ method: 'email', problem: 'wrong_code', problems: 1 }),
  'P1-refused': p1({ method: 'totp', problem: 'refused', problems: 1 }),
  'P2-settling': p2({ kind: 'settling', until: AT }),
  'P2-sign-in': p2({ kind: 'sign_in_again', method: 'totp' }),
  'P2-no-next': p2({ kind: 'no_next_way', method: 'passkey' }, { lostPasskey: true }),
  'P2-none': p2({ kind: 'none' }),
  'P2-not-first': p2({ kind: 'none' }, { notFirst: true, throwAwayKey: true }),
  W0: w0(ONLY_EMAIL),
  'W0-lost-passkey': w0(LOST_PASSKEY),
  'W0-lost-totp': w0(LOST_TOTP),
  'W0-first-refused': w0({ ...ONLY_EMAIL, why: 'first_setup_refused' }),
  'W0-two': w0(LOST_BOTH),
  'W0-second': w0({ ...LOST_BOTH, isSecond: true }),
  'W0-working': w0(ONLY_EMAIL, { isWorking: true }),
  'W0-wrong-code': w0(LOST_PASSKEY, { problem: 'wrong_code', problems: 1 }),
  'W0-email-failed': w0(ONLY_EMAIL, { problem: 'email_failed', problems: 1 }),
  'W0-app-email-failed': w0(LOST_PASSKEY, { problem: 'email_failed', problems: 1 }),
  'W0-refused': w0(ONLY_EMAIL, { problem: 'refused', problems: 1 }),
  'W0-unclear': w0(ONLY_EMAIL, { problem: 'unclear', problems: 1 }),
  'W0-not-begun': w0(ONLY_EMAIL, { problem: 'not_begun', problems: 2 }),
  'wait-flow': whole({
    at: 'W1',
    origin: ORIGINS[ask.get('said') ?? ''] ?? 'R1',
    notice: ask.has('undone') ? 'undone' : null,
  }),
  'W1-waiting': w1({}),
  'W1-lost-passkey': w1({ method: 'totp', lost: ['passkey'] }, { choice: PASSKEY_NOW }),
  'W1-waiting-elsewhere': w1({ startedHere: false }),
  'W1-step1': w1(TWO),
  'W1-step1-ready': w1({ ...TWO, state: 'ready' }),
  'W1-step1-used': w1({ ...TWO, state: 'ready', used: true }),
  'W1-step2': w1({ step: { at: 2, of: 2 }, lost: ['passkey', 'totp'] }),
  'W1-ready': w1({ state: 'ready' }),
  'W1-app-ready': w1(
    { state: 'ready', method: 'totp', lost: ['passkey'] },
    { choice: PASSKEY_NOW, canGoWeaker: true },
  ),
  'W1-used': w1({ state: 'ready', used: true }),
  'W1-elsewhere': w1({ state: 'ready', startedHere: false }),
  'W1-over-stopped': w1({ state: 'over', reason: 'stopped' }),
  'W1-over-factor': w1({ state: 'over', reason: 'factor_changed' }),
  'W1-over-expired': w1({ state: 'over', reason: 'expired' }),
  'W1-over-other': w1({ state: 'over', reason: 'other' }),
  'W1-over-used': w1({ state: 'over', reason: 'stopped', used: true }),
  'W1-starting': w1('starting'),
  'W1-stopping': w1({}, { isStopping: true }),
  'W1-stop-unclear': w1({}, { unclearStops: 1 }),
  'W1-later-ready': w1({}, { later: 'ready' }),
  'W1-later-ended': w1({}, { later: 'ended' }),
  'W1-undone': w1(
    { state: 'ready' },
    {
      notice:
        'Starting again didn’t go through. Nothing was deleted. Throw away the new key you saved.',
    },
  ),
};
