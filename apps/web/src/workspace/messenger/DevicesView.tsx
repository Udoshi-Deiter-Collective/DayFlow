import type { BackupState, NewKeyConditions, NewKeyReason, Readable } from '@dayflow/messenger';
import {
  type JSX,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { type CompareTarget, CompareView } from './CompareView';
import { type AppKeys, type AppTrust, comparingOf } from './clientHolder';
import type { DevicesSource, MessagingDevice } from './devices';
import {
  type DeviceResult,
  DevicesAndKey,
  SignOutDevice,
  UnconfirmedDevice,
} from './screens/DeviceScreens';
import { Loading } from './screens/GeneralScreens';
import { type HelpHandlers, type NewKeyNotice, WhyNewKey } from './screens/NewKeyScreen';
import { TrustNotice } from './TrustNotice';

/** Where the place of devices opens. */
export type DevicesStart =
  | { readonly at: 'D1' }
  /** After a new key that the last check stopped. */
  | { readonly at: 'N1'; readonly notice: NewKeyNotice | null }
  | { readonly at: 'compare'; readonly target: CompareTarget };

type View =
  | { readonly at: 'D1' }
  | { readonly at: 'asking' }
  | {
      readonly at: 'N1';
      readonly conditions: NewKeyConditions;
      readonly notice: NewKeyNotice | null;
    }
  | { readonly at: 'D2'; readonly device: MessagingDevice }
  | { readonly at: 'D3'; readonly device: MessagingDevice; readonly isNotMine: boolean }
  | { readonly at: 'compare'; readonly target: CompareTarget };

/** Row 9: before comparing with a contact, the person sees that it has an unconfirmed device. */
function UnconfirmedNotice({
  trust,
  person: { userId, name },
  masked,
}: {
  readonly trust: Pick<AppTrust, 'person'>;
  readonly person: { readonly userId: string; readonly name: string };
  readonly masked: boolean;
}): JSX.Element | null {
  const known = useMemo(() => trust.person(userId), [trust, userId]);
  const { hasUnconfirmedDevice } = useSyncExternalStore(known.subscribe, known.getSnapshot);
  return hasUnconfirmedDevice ? (
    <TrustNotice notice={{ kind: 'unconfirmed_device' }} name={name} masked={masked} />
  ) : null;
}

export interface DevicesViewProps extends HelpHandlers {
  readonly keys: Pick<AppKeys, 'newKeyConditions'>;
  readonly trust: AppTrust;
  readonly backup: Readable<BackupState>;
  readonly source: DevicesSource;
  /** Another device, by the relay's ID. Rejects if it is still signed in. */
  readonly signOutOther: (relayDeviceId: string) => Promise<void>;
  readonly start: DevicesStart;
  /** The Privacy Curtain. */
  readonly masked: boolean;
  /** This device is not signed by its owner, and signing got no answer. */
  readonly isThisUnsigned?: boolean;
  /** The key storage on the server is incomplete, and this device can repair it. */
  readonly isKeyBroken?: boolean;
  /** K1 to K4 take over. */
  readonly onNewKey: (reason: NewKeyReason) => void;
  readonly onDone: () => void;
}

/**
 * D1 to D3, N1 and the comparison of emoji. Whether a new key is possible is the package's answer,
 * asked when D1 opens and again when N1 does; nothing here judges it.
 */
export function DevicesView(props: DevicesViewProps): JSX.Element {
  const { keys, trust, source, signOutOther, start, onNewKey, onDone } = props;
  const { isThisUnsigned = false, isKeyBroken = false } = props;
  const help: HelpHandlers = {
    onEnterKey: props.onEnterKey,
    onOtherDevice: props.onOtherDevice,
    onContinueRestore: props.onContinueRestore,
  };
  const backup = useSyncExternalStore(props.backup.subscribe, props.backup.getSnapshot);
  const [view, setView] = useState<View>(start.at === 'N1' ? { at: 'asking' } : start);
  const [devices, setDevices] = useState<readonly MessagingDevice[] | null>(null);
  const [hasLoadFailed, setHasLoadFailed] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [conditions, setConditions] = useState<NewKeyConditions | null>(null);
  const [result, setResult] = useState<DeviceResult>(null);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    return () => {
      isHere.current = false;
    };
  }, []);

  const askConditions = useCallback(async (): Promise<NewKeyConditions | null> => {
    const answer = (await keys.newKeyConditions?.().catch(() => null)) ?? null;
    if (isHere.current) setConditions(answer);
    return answer;
  }, [keys]);
  /** Answers with the conditions it asked for: a second question at the same time counts as busy. */
  const load = useCallback(async (): Promise<NewKeyConditions | null> => {
    setIsLoading(true);
    const conditionsAsked = askConditions();
    const loaded = await source.load().catch(() => null);
    if (isHere.current) {
      setIsLoading(false);
      setHasLoadFailed(loaded === null);
      // The last known list stays.
      if (loaded !== null) setDevices(loaded);
    }
    return conditionsAsked;
  }, [source, askConditions]);

  const isBegun = useRef(false);
  useEffect(() => {
    if (isBegun.current) return;
    isBegun.current = true;
    const loading = load();
    if (start.at !== 'N1') return;
    const { notice } = start;
    void loading.then((answer) => {
      if (isHere.current)
        setView(answer === null ? { at: 'D1' } : { at: 'N1', conditions: answer, notice });
    });
  }, [start, load]);

  // What N1 names as the reason may end while it is open: the backup gets done. Without this the
  // person reads "Wait until your backup is done." for as long as the screen stays.
  const isAskingWhy = view.at === 'N1';
  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of the backup asks again.
  useEffect(() => {
    if (!isAskingWhy) return;
    let isCurrent = true;
    void askConditions().then((answer) => {
      // "Offline" is also the answer while something else is being asked: what is shown stays.
      if (!isCurrent || !isHere.current || answer === null || answer.lost === 'offline') return;
      setView((now) => (now.at === 'N1' ? { ...now, conditions: answer } : now));
    });
    return () => {
      isCurrent = false;
    };
  }, [backup, isAskingWhy, askConditions]);

  const makeNewKey = async (): Promise<void> => {
    setView({ at: 'asking' });
    const answer = await askConditions();
    if (!isHere.current) return;
    // Closed meanwhile: D1 says why.
    if (answer === null || answer.lost !== null) return setView({ at: 'D1' });
    // Nothing is there to lose, so the question makes no sense.
    if (!answer.hasBackup) return onNewKey('no_backup');
    setView({ at: 'N1', conditions: answer, notice: null });
  };
  const signDeviceOut = async (device: MessagingDevice): Promise<void> => {
    // This device leaves through O1, which asks about its messages first.
    if (device.relayDeviceId === null || device.isThisDevice || isSigningOut) return;
    setIsSigningOut(true);
    const isOut = await signOutOther(device.relayDeviceId).then(
      () => true,
      () => false,
    );
    if (!isHere.current) return;
    setIsSigningOut(false);
    setResult({ kind: isOut ? 'signed_out' : 'still_signed_in', name: device.name });
    setView({ at: 'D1' });
    // What the relay says now, not what was hoped for.
    await load();
  };
  const comparing = comparingOf(trust);

  switch (view.at) {
    case 'asking':
      return <Loading key="asking" step={null} onClose={() => setView({ at: 'D1' })} />;
    case 'N1':
      return (
        <WhyNewKey
          key="N1"
          conditions={view.conditions}
          notice={view.notice}
          onLost={() => onNewKey('lost')}
          onSeen={() => onNewKey('seen')}
          onBack={() => setView({ at: 'D1' })}
          {...help}
        />
      );
    case 'D2':
      return (
        <UnconfirmedDevice
          key="D2"
          device={view.device}
          onCompare={
            comparing !== null
              ? () =>
                  setView({
                    at: 'compare',
                    target: {
                      kind: 'device',
                      matrixDeviceId: view.device.matrixDeviceId,
                      name: view.device.name,
                    },
                  })
              : undefined
          }
          onNotMine={
            view.device.relayDeviceId === null
              ? undefined
              : () => setView({ at: 'D3', device: view.device, isNotMine: true })
          }
          onLater={() => setView({ at: 'D1' })}
        />
      );
    case 'D3':
      return (
        <SignOutDevice
          key="D3"
          device={view.device}
          isNotMine={view.isNotMine}
          isWorking={isSigningOut}
          onKeep={() => setView({ at: 'D1' })}
          onSignOut={() => void signDeviceOut(view.device)}
        />
      );
    case 'compare':
      return comparing === null ? (
        <Loading key="none" step={null} onClose={onDone} />
      ) : (
        <CompareView
          trust={comparing}
          masked={props.masked}
          target={view.target}
          notice={
            view.target.kind === 'person' ? (
              <UnconfirmedNotice trust={trust} person={view.target} masked={props.masked} />
            ) : undefined
          }
          onEnd={() => {
            // Begun from the list: back to it, with what is true now. Otherwise this was all.
            if (start.at === 'compare') return onDone();
            setView({ at: 'D1' });
            void load();
          }}
        />
      );
    case 'D1':
      return (
        <DevicesAndKey
          key="D1"
          devices={
            devices?.map((device) =>
              device.isThisDevice && isThisUnsigned
                ? { ...device, trust: 'not_confirmed' as const }
                : device,
            ) ?? null
          }
          hasLoadFailed={hasLoadFailed}
          isLoading={isLoading}
          backup={backup}
          conditions={conditions}
          isKeyBroken={isKeyBroken}
          result={result}
          now={Date.now()}
          onCheck={(device) => setView({ at: 'D2', device })}
          onSignOut={(device) => setView({ at: 'D3', device, isNotMine: false })}
          onNewKey={() => void makeNewKey()}
          onTryAgain={() => void load()}
          onDone={onDone}
          {...help}
        />
      );
  }
}
