import type {
  ActiveComparison,
  BackupState,
  NewKeyConditions,
  NewKeyObstacle,
  NewKeyReason,
  PersonTrust,
} from '@dayflow/messenger';
import { type JSX, type ReactNode, useCallback, useState } from 'react';
import { ChangedContactQuestion } from '../../../src/workspace/messenger/ChangedContactQuestion';
import type { CompareTarget } from '../../../src/workspace/messenger/CompareView';
import type { AppTrust } from '../../../src/workspace/messenger/clientHolder';
import { type DevicesStart, DevicesView } from '../../../src/workspace/messenger/DevicesView';
import type { MessagingDevice } from '../../../src/workspace/messenger/devices';
import { createObservable } from '../../../src/workspace/messenger/observable';
import {
  CompareConfirmed,
  CompareDifferent,
  CompareEmoji,
  CompareEnded,
  CompareIncoming,
  CompareIntro,
  CompareWaiting,
} from '../../../src/workspace/messenger/screens/CompareScreens';
import {
  DevicesAndKey,
  SignOutDevice,
  UnconfirmedDevice,
} from '../../../src/workspace/messenger/screens/DeviceScreens';
import {
  type NewKeyNotice,
  WhyNewKey,
} from '../../../src/workspace/messenger/screens/NewKeyScreen';
import { TrustNotice } from '../../../src/workspace/messenger/TrustNotice';
import { Dialog } from '../../../src/workspace/ui/Dialog';

/**
 * D1 to D3, N1 and E1 to E5 (plan 25). `?lost=` and `?seen=` are the package's obstacles,
 * `?backup=` its state, `?no-backup` a server without one, `?no-key` a place where no key works.
 * In the flows `window.compare` acts as the other side.
 */

const ask = new URLSearchParams(location.search);
const nothing = (): void => undefined;
const NOW = Date.UTC(2026, 11, 25, 15, 40);
const HOUR = 3_600_000;

const obstacle = (name: string): NewKeyObstacle | null =>
  (ask.get(name) as NewKeyObstacle | null) ?? null;
const CONDITIONS: NewKeyConditions = {
  lost: obstacle('lost'),
  seen: obstacle('seen'),
  hasBackup: !ask.has('no-backup'),
};
const BACKUP = (ask.get('backup') as BackupState | null) ?? 'complete';
const masked = ask.has('masked');
const help = ask.has('no-key')
  ? { onOtherDevice: nothing, onContinueRestore: nothing }
  : { onEnterKey: nothing, onContinueRestore: nothing };

const device = (
  n: number,
  name: string,
  trust: MessagingDevice['trust'],
  more: Partial<MessagingDevice> = {},
): MessagingDevice => ({
  id: `d${n}`,
  name,
  isThisDevice: false,
  lastUsedAt: NOW - n * HOUR,
  matrixDeviceId: `M${n}`,
  trust,
  signed: trust === 'confirmed',
  relayDeviceId: `d${n}`,
  ...more,
});
const HERE = device(0, 'Firefox on Linux', 'confirmed', { isThisDevice: true });
const PHONE = device(72, 'Chrome on Android', 'confirmed');
const EDGE = device(1, 'Edge on Windows', 'not_confirmed');
const STRANGER = device(9, 'Unknown device', 'not_confirmed', {
  relayDeviceId: null,
  lastUsedAt: null,
});
const LIST = [HERE, PHONE, EDGE];

const EMOJI = [
  ['🐶', 'Dog'],
  ['🔑', 'Key'],
  ['🌳', 'Tree'],
  ['🌙', 'Moon'],
  ['🎩', 'Hat'],
  ['🐟', 'Fish'],
  ['🔔', 'Bell'],
].map(([symbol = '', name = '']) => ({ symbol, name }));

function InDialog({ children }: { readonly children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(true);
  const close = useCallback(() => setOpen(false), []);
  return (
    <main>
      <h1>Messenger states</h1>
      <p>{open ? 'Open' : 'Closed'}</p>
      <Dialog open={open} onClose={close} title="DayFlow Messenger" className="df-msg-dialog">
        {children(close)}
      </Dialog>
    </main>
  );
}
const still = (screen: (close: () => void) => JSX.Element) => (): JSX.Element => (
  <InDialog>{screen}</InDialog>
);

const d1 = (
  devices: readonly MessagingDevice[] | null,
  more: Partial<Parameters<typeof DevicesAndKey>[0]> = {},
) =>
  still((close) => (
    <DevicesAndKey
      devices={devices}
      hasLoadFailed={false}
      isLoading={false}
      backup={BACKUP}
      conditions={ask.has('no-answer') ? null : CONDITIONS}
      isKeyBroken={false}
      result={null}
      now={NOW}
      onCheck={nothing}
      onSignOut={nothing}
      onNewKey={nothing}
      onTryAgain={nothing}
      onDone={close}
      {...help}
      {...more}
    />
  ));
const n1 = (notice: NewKeyNotice | null) =>
  still((close) => (
    <WhyNewKey
      conditions={CONDITIONS}
      notice={notice}
      onLost={nothing}
      onSeen={nothing}
      onBack={close}
      {...help}
    />
  ));

const OWN = { other: EDGE.name, isOwnDevice: true };
const BEN = { other: masked ? 'this person' : 'Ben', isOwnDevice: false };

/** The other side of a comparison, moved by the test. */
interface OtherSide {
  accept(): void;
  same(): void;
  different(): void;
  end(): void;
  ask(fromDevice: boolean): void;
}
declare global {
  interface Window {
    compare?: OtherSide;
  }
}

const PERSON: PersonTrust = {
  userId: '@ben:x.test',
  confirmed: false,
  changedAfterConfirmed: false,
  changedAt: null,
  hasUnconfirmedDevice: ask.has('unconfirmed'),
};

function pretendTrust(): AppTrust {
  const comparison = createObservable<ActiveComparison | null>(null);
  let withDeviceId: string | null = null;
  const set = (more: Parameters<typeof Object.assign>[1] | null): void =>
    comparison.set(
      more === null ? null : { id: 'c1', withUserId: PERSON.userId, withDeviceId, ...more },
    );
  const begin = async (deviceId: string | null): Promise<string> => {
    if (ask.has('cannot')) throw new Error('none can begin');
    withDeviceId = deviceId;
    set({ kind: 'starting' });
    setTimeout(() => {
      if (comparison.getSnapshot()?.kind === 'starting') set({ kind: 'waiting' });
    }, 50);
    return 'c1';
  };
  const show = (): void => set({ kind: 'compare', emoji: EMOJI, iAgreed: false });
  window.compare = {
    accept: show,
    same: () => set({ kind: 'confirmed' }),
    different: () => set({ kind: 'different' }),
    end: () => set({ kind: 'ended' }),
    ask: (fromDevice) => {
      withDeviceId = fromDevice ? EDGE.matrixDeviceId : null;
      set({ kind: 'incoming' });
    },
  };
  const person = createObservable(PERSON);
  return {
    person: () => person,
    sendWithoutChecking: async () => undefined,
    compareWithPerson: () => begin(null),
    compareWithDevice: (deviceId) => begin(deviceId),
    comparison,
    accept: async () => show(),
    same: async () => set({ kind: 'compare', emoji: EMOJI, iAgreed: true }),
    different: async () => set({ kind: 'different' }),
    stop: async () => set(null),
  };
}

/** The whole place, with a pretended relay and package. */
function Whole({ start, close }: { readonly start: DevicesStart; readonly close: () => void }) {
  const [trust] = useState(pretendTrust);
  const [backup] = useState(() => createObservable(BACKUP));
  const [source] = useState(() => {
    let list: readonly MessagingDevice[] = ask.has('alone') ? [HERE] : LIST;
    let loads = 0;
    return {
      load: async () => {
        loads += 1;
        // The second look fails, so that the last list has to stay.
        if (ask.has('load-fails') && loads > 1) return null;
        return list;
      },
      remove: (id: string) => {
        list = list.filter((entry) => entry.relayDeviceId !== id);
      },
    };
  });
  const [began, setBegan] = useState<NewKeyReason | null>(null);
  const [went, setWent] = useState<string | null>(null);
  if (began !== null) return <p>New key: {began}</p>;
  if (went !== null) return <p>Went to: {went}</p>;
  return (
    <DevicesView
      keys={{ newKeyConditions: async () => CONDITIONS }}
      trust={trust}
      backup={backup}
      source={source}
      signOutOther={async (id) => {
        if (ask.has('sign-out-fails')) throw new Error('still signed in');
        source.remove(id);
      }}
      start={start}
      masked={masked}
      onNewKey={setBegan}
      onEnterKey={ask.has('no-key') ? undefined : () => setWent('R1')}
      onOtherDevice={ask.has('no-key') ? () => setWent('L1') : undefined}
      onContinueRestore={() => setWent('R2')}
      onDone={close}
    />
  );
}
const whole = (start: DevicesStart) => (): JSX.Element => (
  <InDialog>{(close) => <Whole start={start} close={close} />}</InDialog>
);
const BEN_TARGET: CompareTarget = { kind: 'person', userId: PERSON.userId, name: 'Ben' };

export const STATES: Readonly<Record<string, () => JSX.Element>> = {
  'devices-flow': whole({ at: 'D1' }),
  'devices-flow-N1': whole({ at: 'N1', notice: 'nothing_changed' }),
  'compare-flow': whole({ at: 'compare', target: BEN_TARGET }),
  'compare-flow-incoming': whole({
    at: 'compare',
    target: { kind: 'incoming', nameOf: () => 'Ben' },
  }),
  D1: d1(LIST),
  'D1-alone': d1([HERE]),
  'D1-stranger': d1([...LIST, STRANGER]),
  'D1-unknown-trust': d1(LIST.map((entry) => ({ ...entry, trust: 'unknown' as const }))),
  'D1-unsigned': d1([{ ...HERE, trust: 'not_confirmed' }, PHONE]),
  'D1-failed': d1(LIST, { hasLoadFailed: true }),
  'D1-failed-first': d1(null, { hasLoadFailed: true }),
  'D1-loading': d1(null, { isLoading: true }),
  'D1-key-broken': d1([HERE], { isKeyBroken: true }),
  'D1-signed-out': d1([HERE, EDGE], { result: { kind: 'signed_out', name: PHONE.name } }),
  'D1-still-signed-in': d1(LIST, { result: { kind: 'still_signed_in', name: PHONE.name } }),
  N1: n1(null),
  'N1-nothing-changed': n1('nothing_changed'),
  'N1-backup-kept': n1('backup_kept'),
  D2: still((close) => (
    <UnconfirmedDevice device={EDGE} onCompare={nothing} onNotMine={nothing} onLater={close} />
  )),
  D3: still((close) => (
    <SignOutDevice
      device={EDGE}
      isNotMine={false}
      isWorking={false}
      onKeep={close}
      onSignOut={nothing}
    />
  )),
  'D3-not-mine': still((close) => (
    <SignOutDevice device={EDGE} isNotMine isWorking={false} onKeep={close} onSignOut={nothing} />
  )),
  'D3-working': still((close) => (
    <SignOutDevice device={EDGE} isNotMine={false} isWorking onKeep={close} onSignOut={nothing} />
  )),
  'E1-device': still((close) => (
    <CompareIntro
      {...OWN}
      hasFailed={false}
      isStarting={false}
      onStart={nothing}
      onNotNow={close}
    />
  )),
  'E1-contact': still((close) => (
    <CompareIntro
      {...BEN}
      hasFailed={false}
      isStarting={false}
      onStart={nothing}
      onNotNow={close}
    />
  )),
  C1: still((close) => (
    <ChangedContactQuestion
      name="Ben"
      masked={masked}
      onNotYet={close}
      onCompare={nothing}
      onSendAnyway={close}
    />
  )),
  C2: () => (
    <main>
      <h1>Messenger states</h1>
      <section aria-label="Notices about Ben">
        <TrustNotice notice={{ kind: 'unconfirmed_device' }} name="Ben" masked={masked} />
        <TrustNotice notice={{ kind: 'unprotected' }} name="Ben" masked={masked} />
        <TrustNotice notice={{ kind: 'changed', at: NOW - HOUR }} name="Ben" masked={masked} />
      </section>
    </main>
  ),
  'E1-contact-unconfirmed': still((close) => (
    <CompareIntro
      {...BEN}
      notice={<TrustNotice notice={{ kind: 'unconfirmed_device' }} name="Ben" masked={masked} />}
      hasFailed={false}
      isStarting={false}
      onStart={nothing}
      onNotNow={close}
    />
  )),
  'E1-failed': still((close) => (
    <CompareIntro {...BEN} hasFailed isStarting={false} onStart={nothing} onNotNow={close} />
  )),
  E2: still((close) => <CompareWaiting {...OWN} onStop={close} />),
  E3: still((close) => (
    <CompareEmoji
      emoji={EMOJI}
      iAgreed={false}
      onSame={nothing}
      onDifferent={nothing}
      onStop={close}
    />
  )),
  'E3-agreed': still((close) => (
    <CompareEmoji emoji={EMOJI} iAgreed onSame={nothing} onDifferent={nothing} onStop={close} />
  )),
  'E4-device': still((close) => <CompareConfirmed {...OWN} onDone={close} />),
  'E4-contact': still((close) => <CompareConfirmed {...BEN} onDone={close} />),
  'E5-device': still((close) => <CompareDifferent {...OWN} onAgain={nothing} onClose={close} />),
  'E5-contact': still((close) => <CompareDifferent {...BEN} onAgain={nothing} onClose={close} />),
  'E-ended': still((close) => <CompareEnded onAgain={nothing} onClose={close} />),
  'E-incoming': still((close) => <CompareIncoming {...BEN} onCompare={nothing} onNotNow={close} />),
};
