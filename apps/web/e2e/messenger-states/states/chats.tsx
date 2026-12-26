import { type JSX, useState } from 'react';
import { ChatsPage } from '../../../src/workspace/messenger/ChatsPage';
import {
  ContactsDialog,
  type ContactsView,
} from '../../../src/workspace/messenger/contacts/ContactsDialog';
import { usePeople } from '../../../src/workspace/messenger/contacts/usePeople';
import type { MessengerStart } from '../../../src/workspace/messenger/devicesPlace';
import { MessagesWindow } from '../../../src/workspace/messenger/MessagesWindow';
import { type FakeControls, fakeClient, fakeContacts, fakePeople } from '../fakes';

/** M1, M2 and M4. The query says what is different: `masked`, `offline`, `more`, `refuses`. */

const ask = new URLSearchParams(location.search);
const say = (what: string) => (): void => {
  document.title = what;
};
const placeName = (start: MessengerStart): string => {
  if (start.at !== 'compare') return start.at;
  const { target } = start;
  if (target.kind === 'incoming') return `asked by ${target.nameOf('@ben:x.test')}`;
  return `compare with ${target.name}`;
};
/** The dialog of the contacts alone: its ways out only say that they were called. */
const actions = { onReport: say('report'), onRemove: say('remove'), onBlock: say('block') };
const answer = ask.get('answer');
const contactsAnswer = answer === 'refused' || answer === 'failed' ? answer : 'yes';

const page = (isEmpty: boolean, hasContacts: boolean) => (): JSX.Element => {
  const [client] = useState(() => {
    const fake = fakeClient({
      isEmpty,
      hasMore: ask.has('more'),
      isOffline: ask.has('offline'),
      refuses: ask.has('refuses'),
      compares: ask.has('place'),
    });
    (window as unknown as { fake: FakeControls }).fake = fake.controls;
    return fake;
  });
  const [api] = useState(() => fakeContacts(!hasContacts, contactsAnswer));
  const [place, setPlace] = useState<string | null>(null);
  return (
    <main style={{ padding: 'min(16px, 2vw)' }}>
      <h1 className="df-visually-hidden">Messenger states</h1>
      <ChatsPage
        scope="states"
        client={client}
        api={api}
        peopleApi={fakePeople()}
        masked={ask.has('masked')}
        onPlace={ask.has('place') ? (start) => setPlace(placeName(start)) : undefined}
      />
      {/* The dialog that opens over the chats in the app. Here only where it would begin. */}
      {place === null ? null : <p>Place: {place}</p>}
    </main>
  );
};

/** The chats as the app shows them: in a window that is opened from a button and goes back to it. */
const windowed = (): JSX.Element => {
  const [client] = useState(() => {
    const fake = fakeClient({
      isEmpty: false,
      hasMore: ask.has('more'),
      isOffline: false,
      refuses: false,
    });
    (window as unknown as { fake: FakeControls }).fake = fake.controls;
    return fake;
  });
  const [api] = useState(() => fakeContacts(false, contactsAnswer));
  const [isOpen, setIsOpen] = useState(true);
  return (
    <main>
      <h1>Messenger states</h1>
      <button type="button" onClick={() => setIsOpen(true)}>
        Open the window
      </button>
      {isOpen ? (
        <MessagesWindow onMinimize={() => setIsOpen(false)}>
          <ChatsPage
            scope="states"
            client={client}
            api={api}
            peopleApi={fakePeople()}
            masked={ask.has('masked')}
          />
        </MessagesWindow>
      ) : null}
    </main>
  );
};

const contacts =
  (first: ContactsView, isEmpty = false) =>
  (): JSX.Element => {
    const [api] = useState(() => fakeContacts(isEmpty, contactsAnswer));
    const people = usePeople(api);
    const [isOpen, setIsOpen] = useState(true);
    return (
      <main>
        <h1>Messenger states</h1>
        <p>{isOpen ? 'Open' : 'Closed'}</p>
        {isOpen ? (
          <ContactsDialog
            api={api}
            people={people}
            actions={{ onWrite: say('write'), ...actions }}
            masked={ask.has('masked')}
            first={first}
            onClose={() => setIsOpen(false)}
          />
        ) : null}
      </main>
    );
  };

const LINK = { id: 'i1', kind: 'link', expiresAt: '2026-12-26T14:30:00.000Z' } as const;
export const STATES: Readonly<Record<string, () => JSX.Element>> = {
  M1: page(false, true),
  'M1-no-contacts': page(true, false),
  'M1-no-chats': page(true, true),
  'M1-window': windowed,
  M4: contacts({ kind: 'list' }),
  'M4-empty': contacts({ kind: 'list' }, true),
  'M4-new-chat': contacts({ kind: 'new_chat' }),
  'M4-invite': contacts({ kind: 'invite' }),
  'M4-link': contacts({ kind: 'made', made: { invite: LINK, token: 'x'.repeat(43) } }),
  'M4-code': contacts({
    kind: 'made',
    made: { invite: { ...LINK, kind: 'code' }, token: '7K2QF-M9XR4' },
  }),
  'M4-use': contacts({ kind: 'use', secret: '' }),
  'M4-request': contacts({
    kind: 'request',
    contact: {
      id: 'c-Ben',
      status: 'requested',
      isMineToAnswer: true,
      displayName: 'Ben',
      userId: null,
      updatedAt: '2026-12-23T10:00:00.000Z',
    },
  }),
};
