import {
  type JSX,
  type KeyboardEvent,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
} from 'react';
import { lazyPart } from '../../version/lazyPart';
import { relayClient } from '../api/relayClient';
import { Dialog } from '../ui/Dialog';
import { restartMark } from './clientHolder';
import { createContactsApi } from './contacts/contactsApi';
import type { MessengerStart } from './devicesPlace';
import { MessagesWindow } from './MessagesWindow';
import { MessengerBoundary } from './MessengerBoundary';
import { MessengerDialog } from './MessengerDialog';
import { readyMessenger, showReady } from './messengerHost';
import { createPeopleApi } from './people/peopleApi';
import { placeRequest } from './placeRequest';
import { Unavailable } from './screens/GeneralScreens';
import { needsMarkAnswer } from './startedAgain';
import { marks, useSignIn } from './useMessenger';

const ChatsPage = lazyPart(() => import('./ChatsPage').then((m) => m.ChatsPage));
const contactsApi = createContactsApi(relayClient);
const peopleApi = createPeopleApi(relayClient);

export interface MessagesPageProps {
  /** The Privacy Curtain. */
  readonly masked: boolean;
  /** Closed or minimized: the button in the top bar opens it again. */
  readonly onClose: () => void;
  readonly onSignIn: () => void;
  readonly onOpenAccount: () => void;
}

/** The chats on a device that is ready, and until then the dialog that leads there. */
function Page({ masked, onClose, onSignIn, onOpenAccount }: MessagesPageProps): JSX.Element {
  const signIn = useSignIn();
  const ready = useSyncExternalStore(readyMessenger.subscribe, readyMessenger.getSnapshot);
  // The client may have closed between the look and this, so the dialog looks again.
  const [looks, setLooks] = useState(0);
  /** The devices or a comparison, over the chats. */
  const [place, setPlace] = useState<MessengerStart | null>(null);
  const asked = useSyncExternalStore(placeRequest.subscribe, placeRequest.getSnapshot);
  const isMine = signIn.accountId === null || signIn.accountId === ready?.scope;
  // "Was that you?" comes before the chats, also on a device that is ready (routing rows 7 and 9).
  const mark = useSyncExternalStore(restartMark.subscribe, restartMark.getSnapshot);
  const { accountId, kind } = signIn;
  // Only a device that is ready asks here. Everywhere else the dialog asks as it looks, and with
  // the messenger off nobody does.
  const isReady = ready !== null;
  useEffect(() => {
    if (kind !== 'in' || accountId === null) return restartMark.set(null);
    if (!isReady) return;
    let isCurrent = true;
    void marks.mark().then((told) => {
      if (isCurrent && told !== 'unknown') restartMark.set(told);
    });
    return () => {
      isCurrent = false;
    };
  }, [accountId, kind, isReady]);
  // Asked for from outside, by O1. Only a device that is ready has such a place.
  useEffect(() => {
    if (asked === null || !isReady) return;
    placeRequest.set(null);
    setPlace((now) => now ?? asked);
  }, [asked, isReady]);
  useEffect(() => () => placeRequest.set(null), []);
  const toAccount = (): void => {
    onClose();
    onOpenAccount();
  };
  if (ready !== null && isMine && signIn.kind !== 'none' && !needsMarkAnswer(mark)) {
    const closePlace = (): void => setPlace(null);
    return (
      <>
        <MessagesWindow onMinimize={onClose}>
          <Suspense fallback={null}>
            <ChatsPage
              key={ready.scope}
              scope={ready.scope}
              client={ready.client}
              api={contactsApi}
              peopleApi={peopleApi}
              masked={masked}
              // One at a time: what is open stays until it is closed.
              onPlace={(next) => setPlace((now) => now ?? next)}
            />
          </Suspense>
        </MessagesWindow>
        {place === null ? null : (
          <MessengerDialog
            masked={masked}
            startAt={place}
            onClose={closePlace}
            onReady={closePlace}
            onSignIn={onSignIn}
            onOpenAccount={toAccount}
          />
        )}
      </>
    );
  }
  return (
    <MessengerDialog
      key={looks}
      masked={masked}
      onClose={onClose}
      onReady={(scope) => {
        void showReady(scope).then((isOpen) => {
          if (!isOpen) setLooks((n) => n + 1);
        });
      }}
      onSignIn={onSignIn}
      onOpenAccount={toAccount}
    />
  );
}

/** The workspace's Ctrl K must not open something over one of the messenger's dialogs. */
const keepKeys = (event: KeyboardEvent): void => {
  if (event.target instanceof Element && event.target.closest('dialog') !== null) {
    event.stopPropagation();
  }
};

export function MessagesPage(props: MessagesPageProps): JSX.Element {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps keys from going further.
    <div onKeyDown={keepKeys}>
      <MessengerBoundary
        fallback={(retry) => (
          <Dialog open onClose={props.onClose} title="DayFlow Messenger" className="df-msg-dialog">
            <Unavailable onTryAgain={async () => retry()} onClose={props.onClose} />
          </Dialog>
        )}
      >
        <Page {...props} />
      </MessengerBoundary>
    </div>
  );
}
