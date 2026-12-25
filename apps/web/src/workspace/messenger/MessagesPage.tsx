import { type JSX, type KeyboardEvent, Suspense, useState, useSyncExternalStore } from 'react';
import { lazyPart } from '../../version/lazyPart';
import { relayClient } from '../api/relayClient';
import type { WorkspaceRoute } from '../router';
import { Dialog } from '../ui/Dialog';
import { createContactsApi } from './contacts/contactsApi';
import type { MessengerStart } from './devicesPlace';
import { MessengerBoundary } from './MessengerBoundary';
import { MessengerDialog } from './MessengerDialog';
import { readyMessenger, showReady } from './messengerHost';
import { Unavailable } from './screens/GeneralScreens';
import { useSignIn } from './useMessenger';

const ChatsPage = lazyPart(() => import('./ChatsPage').then((m) => m.ChatsPage));
const contactsApi = createContactsApi(relayClient);

export interface MessagesPageProps {
  /** The Privacy Curtain. */
  readonly masked: boolean;
  readonly onNavigate: (route: WorkspaceRoute) => void;
  readonly onOpenAccount: () => void;
}

/** `/messages`: the chats on a device that is ready, and until then the dialog that leads there. */
function Page({ masked, onNavigate, onOpenAccount }: MessagesPageProps): JSX.Element {
  const signIn = useSignIn();
  const ready = useSyncExternalStore(readyMessenger.subscribe, readyMessenger.getSnapshot);
  // The client may have closed between the look and this, so the dialog looks again.
  const [looks, setLooks] = useState(0);
  /** The devices or a comparison, over the chats. */
  const [place, setPlace] = useState<MessengerStart | null>(null);
  const isMine = signIn.accountId === null || signIn.accountId === ready?.scope;
  const toAccount = (): void => {
    onNavigate('overview');
    onOpenAccount();
  };
  if (ready !== null && isMine && signIn.kind !== 'none') {
    const closePlace = (): void => setPlace(null);
    return (
      <>
        <Suspense fallback={null}>
          <ChatsPage
            key={ready.scope}
            scope={ready.scope}
            client={ready.client}
            api={contactsApi}
            masked={masked}
            // One at a time: what is open stays until it is closed.
            onPlace={(next) => setPlace((now) => now ?? next)}
          />
        </Suspense>
        {place === null ? null : (
          <MessengerDialog
            masked={masked}
            startAt={place}
            onClose={closePlace}
            onReady={closePlace}
            onSignIn={() => onNavigate('login')}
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
      onClose={() => onNavigate('overview')}
      onReady={(scope) => {
        void showReady(scope).then((isOpen) => {
          if (!isOpen) setLooks((n) => n + 1);
        });
      }}
      onSignIn={() => onNavigate('login')}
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
  const leave = (): void => props.onNavigate('overview');
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only keeps keys from going further.
    <div className="df-chats-page" onKeyDown={keepKeys}>
      <h1 className="df-visually-hidden">DayFlow Messenger</h1>
      <MessengerBoundary
        fallback={(retry) => (
          <Dialog open onClose={leave} title="DayFlow Messenger" className="df-msg-dialog">
            <Unavailable onTryAgain={async () => retry()} onClose={leave} />
          </Dialog>
        )}
      >
        <Page {...props} />
      </MessengerBoundary>
    </div>
  );
}
