import type { Conversation as Chat, TimelineItem } from '@dayflow/messenger';
import {
  type JSX,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { ActionMenu, type MenuEntry } from './ActionMenu';
import { ChatList } from './chat/ChatList';
import { Conversation, type MessageActions } from './chat/Conversation';
import { partnerOf, UNKNOWN_NAME } from './chat/chatModel';
import type { AppClient } from './clientHolder';
import { type ContactActions, ContactsDialog, type ContactsView } from './contacts/ContactsDialog';
import type { ContactsApi } from './contacts/contactsApi';
import { FAILED } from './contacts/InviteDialogs';
import { heldInvite } from './contacts/inviteLink';
import { usePeople } from './contacts/usePeople';
import '../auth/auth.css';
import '../tasks/tasks.css';
import './messenger.css';
import './chat/chat.css';

/** What opens the dialogs of plan 04-06. Plan 04-07 connects them; a missing one hides its entry. */
export interface PageActions {
  readonly onReport?: (chat: Chat, item: TimelineItem) => void;
  readonly onBlock?: (userId: string, chat: Chat) => void;
  readonly onLeave?: (chat: Chat) => void;
  readonly onPeople?: (chat: Chat) => void;
  readonly onCompare?: (userId: string) => void;
  readonly onInvitation?: (chat: Chat) => void;
  readonly onSettings?: () => void;
  readonly contact?: Omit<ContactActions, 'onWrite'>;
}

export interface ChatsPageProps {
  readonly scope: string;
  readonly client: Pick<AppClient, 'conversations' | 'trust' | 'userId'>;
  readonly api: ContactsApi;
  readonly masked: boolean;
  readonly actions?: PageActions;
}

const NO_ACTIONS: PageActions = {};

/** The list and the chat side by side. Up to 760px wide, one at a time. */
export function ChatsPage({
  scope,
  client,
  api,
  masked,
  actions = NO_ACTIONS,
}: ChatsPageProps): JSX.Element {
  const { conversations, trust, userId: me } = client;
  const chats = useSyncExternalStore(conversations.list.subscribe, conversations.list.getSnapshot);
  const names = useSyncExternalStore(
    conversations.names.subscribe,
    conversations.names.getSnapshot,
  );
  const people = usePeople(api);
  const [openId, setOpenId] = useState<string | null>(null);
  const [isStarting, setIsStarting] = useState(false);
  const [status, setStatus] = useState('');
  const [view, setView] = useState<ContactsView | null>(() => {
    const secret = heldInvite(scope);
    return secret === null ? null : { kind: 'use', secret };
  });
  const box = useRef<HTMLDivElement>(null);

  // The same link again, or another one, while the page is open.
  useEffect(() => {
    const look = (): void => {
      const secret = heldInvite(scope);
      if (secret !== null) setView({ kind: 'use', secret });
    };
    window.addEventListener('hashchange', look);
    return () => window.removeEventListener('hashchange', look);
  }, [scope]);

  const known = useMemo(
    () =>
      new Map(
        (people.contacts ?? []).flatMap(({ userId, displayName }) =>
          userId === null ? [] : [[userId, displayName] as const],
        ),
      ),
    [people.contacts],
  );
  useEffect(() => {
    if (known.size === 0) return;
    const list = [...known].map(([userId, displayName]) => ({ userId, displayName }));
    void conversations.rememberNames(list).catch(() => undefined);
  }, [known, conversations]);
  const nameOf = useCallback(
    (userId: string): string => known.get(userId) ?? names[userId] ?? UNKNOWN_NAME,
    [known, names],
  );

  const open = (roomId: string): void => {
    setStatus('');
    setOpenId(roomId);
    const chat = conversations.list.getSnapshot().find((c) => c.roomId === roomId);
    // Both are contacts already, so opening is all it takes. A group asks first.
    if (chat?.isInvitation !== true) return;
    conversations.join(roomId).catch(() => {
      setOpenId(null);
      setStatus(FAILED);
    });
  };
  const write = async (userId: string): Promise<void> => {
    setView(null);
    const there = conversations.list
      .getSnapshot()
      .find(
        (c) => c.kind === 'direct' && c.blockedBy !== 'left_alone' && partnerOf(c, me) === userId,
      );
    if (there !== undefined) return open(there.roomId);
    if (isStarting) return;
    setIsStarting(true);
    setStatus('Opening the chat…');
    try {
      open(await conversations.createDirect(userId));
    } catch {
      setStatus(FAILED);
    }
    setIsStarting(false);
  };
  const back = (): void => {
    const row = [...(box.current?.querySelectorAll<HTMLElement>('.df-chats__row') ?? [])].find(
      (el) => el.dataset['roving'] === openId,
    );
    setOpenId(null);
    // On a phone the list is only there after this.
    requestAnimationFrame(() => row?.focus());
  };

  const chat = chats.find(({ roomId }) => roomId === openId) ?? null;
  const contacts = people.contacts;
  const messageActions = (of: Chat): MessageActions => ({
    ...(actions.onReport && { onReport: (item) => actions.onReport?.(of, item) }),
    ...(actions.onBlock && { onBlock: (userId) => actions.onBlock?.(userId, of) }),
    ...(actions.onLeave && { onLeave: () => actions.onLeave?.(of) }),
    ...(actions.onPeople && { onPeople: () => actions.onPeople?.(of) }),
    ...(actions.onCompare && { onCompare: actions.onCompare }),
  });
  const pageEntries: readonly MenuEntry[] =
    actions.onSettings === undefined
      ? []
      : [{ label: 'Message settings', onSelect: actions.onSettings }];
  return (
    <div ref={box} className="df-chats" data-open={openId === null ? undefined : ''}>
      <ChatList
        chats={chats}
        openId={openId}
        me={me}
        nameOf={nameOf}
        masked={masked}
        requests={(contacts ?? []).filter((c) => c.status === 'requested' && c.isMineToAnswer)}
        hasContacts={contacts === null ? null : contacts.some((c) => c.status === 'accepted')}
        onOpen={open}
        onRequest={(contact) => setView({ kind: 'request', contact })}
        onInvitation={actions.onInvitation}
        onNewChat={() => setView({ kind: 'new_chat' })}
        onContacts={() => setView({ kind: 'list' })}
        onInvite={() => setView({ kind: 'invite' })}
        onUseInvite={() => setView({ kind: 'use', secret: '' })}
        menu={<ActionMenu name="Messages menu" title="Messages" entries={pageEntries} />}
      />
      {chat === null ? (
        <div className="df-chats__nothing">
          {openId === null ? (
            chats.length === 0 ? null : (
              <p>Choose a chat on the left.</p>
            )
          ) : (
            <p>Opening the chat…</p>
          )}
        </div>
      ) : (
        <Conversation
          key={chat.roomId}
          chat={chat}
          conversations={conversations}
          trust={trust}
          me={me}
          nameOf={nameOf}
          masked={masked}
          actions={messageActions(chat)}
          onBack={back}
        />
      )}
      <p role="status" className="df-chats__status">
        {status}
      </p>
      {view === null ? null : (
        <ContactsDialog
          key={view.kind === 'use' ? view.secret : view.kind}
          api={api}
          people={people}
          actions={{
            ...actions.contact,
            onWrite: ({ userId }) => {
              if (userId !== null) void write(userId);
            },
          }}
          masked={masked}
          first={view}
          onClose={() => setView(null)}
        />
      )}
    </div>
  );
}
