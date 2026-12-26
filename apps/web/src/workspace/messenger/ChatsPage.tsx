import type { Conversation as Chat } from '@dayflow/messenger';
import {
  type JSX,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { lazyPart } from '../../version/lazyPart';
import { ActionMenu } from './ActionMenu';
import { useRaised } from './alerts/useRaised';
import { PersonCallButtons } from './calls/CallButtons';
import { callWish } from './calls/callStore';
import { ChatList } from './chat/ChatList';
import { Conversation, type MessageActions } from './chat/Conversation';
import { partnerOf, titleOf, UNKNOWN_NAME } from './chat/chatModel';
import { chatNamed } from './chatNamed';
import { type AppClient, comparingOf } from './clientHolder';
import { ContactsDialog, type ContactsView } from './contacts/ContactsDialog';
import type { Contact, ContactsApi } from './contacts/contactsApi';
import { FAILED } from './contacts/InviteDialogs';
import { heldInvite } from './contacts/inviteLink';
import { usePeople } from './contacts/usePeople';
import type { MessengerStart } from './devicesPlace';
import { lastChat } from './lastChat';
import type { PageDialog } from './messagesDialogs';
import { openRequest } from './openRequest';
import { PeopleList } from './people/PeopleList';
import type { PeopleApi } from './people/peopleApi';
import { type ReportSource, sourceFor, sourceFrom } from './safety/reportSource';
import '../auth/auth.css';
import '../tasks/tasks.css';
import './messenger.css';
import './chat/chat.css';

const NO_COMPARISON = { getSnapshot: () => null, subscribe: () => () => undefined };

const MessagesDialogs = lazyPart(() => import('./messagesDialogs').then((m) => m.MessagesDialogs));

export interface ChatsPageProps {
  readonly scope: string;
  readonly client: Pick<AppClient, 'conversations' | 'push' | 'trust' | 'userId'>;
  readonly api: ContactsApi;
  readonly peopleApi: PeopleApi;
  readonly masked: boolean;
  /** Opens the devices or a comparison of emoji over the chats. Missing: neither can open. */
  readonly onPlace?: ((start: MessengerStart) => void) | undefined;
}

/** The list and the chat side by side. Up to 760px wide, one at a time. */
export function ChatsPage(props: ChatsPageProps): JSX.Element {
  const { scope, client, api, peopleApi, masked, onPlace } = props;
  const { conversations, trust, userId: me } = client;
  const chats = useSyncExternalStore(conversations.list.subscribe, conversations.list.getSnapshot);
  const names = useSyncExternalStore(
    conversations.names.subscribe,
    conversations.names.getSnapshot,
  );
  const people = usePeople(api);
  const [openId, setOpenId] = useState<string | null>(() => {
    const was = lastChat.get(scope);
    return conversations.list.getSnapshot().some(({ roomId }) => roomId === was) ? was : null;
  });
  useEffect(() => lastChat.set(scope, openId), [scope, openId]);
  const [isStarting, setIsStarting] = useState(false);
  /** The People list takes the place of the chat list. */
  const [isPeople, setIsPeople] = useState(false);
  const [status, setStatus] = useState('');
  const [view, setView] = useState<ContactsView | null>(() => {
    const secret = heldInvite(scope);
    return secret === null ? null : { kind: 'use', secret };
  });
  const [dialog, setDialog] = useState<PageDialog | null>(null);
  /** One dialog at a time. */
  const show = (next: PageDialog): void => {
    setView(null);
    setDialog(next);
  };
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
  /** Opens the chat of two, a new one if there is none. Answers with a chat that was there before. */
  const write = async (userId: string): Promise<string | null> => {
    setView(null);
    const there = conversations.list
      .getSnapshot()
      .find(
        (c) => c.kind === 'direct' && c.blockedBy !== 'left_alone' && partnerOf(c, me) === userId,
      );
    if (there !== undefined) {
      open(there.roomId);
      return there.roomId;
    }
    if (isStarting) return null;
    setIsStarting(true);
    setStatus('Opening the chat…');
    try {
      open(await conversations.createDirect(userId));
    } catch {
      setStatus(FAILED);
    }
    setIsStarting(false);
    return null;
  };
  const call = async (userId: string, video: boolean): Promise<void> => {
    const roomId = await write(userId);
    // Nobody can be rung in a chat that they have not opened yet.
    if (roomId === null) {
      setStatus('You can call once they have opened this chat.');
      return;
    }
    const chat = conversations.list.getSnapshot().find((c) => c.roomId === roomId);
    if (chat?.isInvitation === true) await conversations.join(roomId).catch(() => undefined);
    callWish.set({ roomId, video, ring: true });
  };
  // Asked for by the board or by Glance. A name is matched here, against the titles on this device.
  const wanted = useSyncExternalStore(openRequest.subscribe, openRequest.getSnapshot);
  const openWanted = useRef(open);
  openWanted.current = open;
  useEffect(() => {
    if (wanted === null || chats.length === 0) return;
    openRequest.set(null);
    if (wanted.name === null) return;
    const titles = chats.map((c) => ({ roomId: c.roomId, title: titleOf(c, me, nameOf) }));
    const roomId = chatNamed(titles, wanted.name);
    if (roomId !== null) openWanted.current(roomId);
  }, [wanted, chats, me, nameOf]);
  const alerts = useRaised();
  const back = (): void => {
    const row = [...(box.current?.querySelectorAll<HTMLElement>('.df-chats__row') ?? [])].find(
      (el) => el.dataset['roving'] === openId,
    );
    setOpenId(null);
    // On a phone the list is only there after this.
    requestAnimationFrame(() => row?.focus());
  };

  const chat = chats.find(({ roomId }) => roomId === openId) ?? null;
  const isThere = chat !== null;
  const lastThere = useRef<string | null>(null);
  useEffect(() => {
    if (isThere) lastThere.current = openId;
    // Left, blocked, or taken out of the group.
    else if (openId !== null && lastThere.current === openId) setOpenId(null);
  }, [isThere, openId]);

  // A dialog gives the focus back to where it came from. If that is gone too, the list gets it.
  const wasUsed = useRef(false);
  useEffect(() => {
    if (dialog !== null || view !== null || openId !== null) wasUsed.current = true;
    if (dialog !== null || view !== null || !wasUsed.current) return;
    const timer = setTimeout(() => {
      const now = document.activeElement;
      if (now !== null && now !== document.body) return;
      (
        box.current?.querySelector<HTMLElement>('.df-chats__row[tabindex="0"]') ??
        box.current?.querySelector<HTMLElement>('.df-chats__list button')
      )?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [dialog, view, openId]);

  const contacts = people.contacts;
  const contactIds = useMemo(
    () => (contacts === null ? null : new Set(known.keys())),
    [contacts, known],
  );
  const canCompare = onPlace !== undefined && comparingOf(trust) !== null;
  const compare = canCompare
    ? (person: { readonly userId: string; readonly name: string }): void =>
        onPlace({ at: 'compare', target: { kind: 'person', ...person } })
    : undefined;
  // Somebody asks to compare: the question opens while the chats are open, and only then.
  const asking = comparingOf(trust)?.comparison ?? NO_COMPARISON;
  const isAsked = useSyncExternalStore(asking.subscribe, asking.getSnapshot)?.kind === 'incoming';
  const now = useRef({ nameOf, onPlace });
  now.current = { nameOf, onPlace };
  useEffect(() => {
    // Once for each request: one that was answered with "Not now" does not come back.
    if (!isAsked) return;
    now.current.onPlace?.({
      at: 'compare',
      target: { kind: 'incoming', nameOf: (userId) => now.current.nameOf(userId) },
    });
  }, [isAsked]);
  const sourceOf = (userId: string, roomId: string | null): ReportSource | null =>
    sourceFor(chats, (id) => conversations.timeline(id).getSnapshot(), userId, roomId);
  const messageActions = (of: Chat): MessageActions => ({
    onReport: (item) =>
      show({ kind: 'report', userId: item.senderId, source: sourceFrom(of.roomId, item) }),
    onBlock: (item) => {
      const { senderId: userId } = item;
      const target = { name: nameOf(userId), userId, contactId: null };
      show({ kind: 'block', target, source: sourceFrom(of.roomId, item) });
    },
    onLeave: () => show({ kind: 'leave', chat: of }),
    onPeople: () => show({ kind: of.kind === 'group' ? 'group' : 'person', chat: of }),
    ...(alerts.rooms === null
      ? {}
      : {
          isAlerting: alerts.rooms.includes(of.roomId),
          onAlerts: () => void alerts.toggle(of.roomId).catch(() => setStatus(FAILED)),
        }),
    ...(compare === undefined
      ? {}
      : { onCompare: (userId: string) => compare({ userId, name: nameOf(userId) }) }),
  });
  const sourceOfContact = ({ userId }: Contact): ReportSource | null =>
    userId === null ? null : sourceOf(userId, null);
  return (
    <div ref={box} className="df-chats" data-open={openId === null ? undefined : ''}>
      {isPeople ? (
        <PeopleList
          api={peopleApi}
          contacts={api}
          masked={masked}
          onBack={() => setIsPeople(false)}
          onChanged={() => void people.refresh()}
          onMessage={(userId) => {
            setIsPeople(false);
            void write(userId);
          }}
          callActions={({ userId, name }) => (
            <PersonCallButtons
              name={masked ? null : name}
              onCall={(video) => {
                setIsPeople(false);
                void call(userId, video);
              }}
            />
          )}
        />
      ) : (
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
          onInvitation={(of) => show({ kind: 'invitation', chat: of })}
          onNewChat={() => setView({ kind: 'new_chat' })}
          onContacts={() => setView({ kind: 'list' })}
          onPeople={() => setIsPeople(true)}
          onInvite={() => setView({ kind: 'invite' })}
          onUseInvite={() => setView({ kind: 'use', secret: '' })}
          menu={
            <ActionMenu
              name="Messages menu"
              title="Messages"
              entries={[{ label: 'Message settings', onSelect: () => show({ kind: 'settings' }) }]}
            />
          }
        />
      )}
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
          contactIds={contactIds}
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
            onWrite: ({ userId }) => {
              if (userId !== null) void write(userId);
            },
            onNewGroup: () => show({ kind: 'new_group' }),
            canReport: (contact) => sourceOfContact(contact) !== null,
            onReport: (contact) => {
              const source = sourceOfContact(contact);
              const { userId } = contact;
              if (userId !== null && source !== null) show({ kind: 'report', userId, source });
            },
            onRemove: (contact) => show({ kind: 'remove', contact }),
            ...(compare === undefined
              ? {}
              : {
                  onCompare: ({ userId, displayName }: Contact) => {
                    if (userId === null) return;
                    setView(null);
                    compare({ userId, name: displayName });
                  },
                }),
            onBlock: (contact) =>
              show({
                kind: 'block',
                target: {
                  name: contact.displayName,
                  userId: contact.userId,
                  contactId: contact.id,
                },
                source: sourceOfContact(contact),
              }),
          }}
          masked={masked}
          first={view}
          onClose={() => setView(null)}
        />
      )}
      {dialog === null ? null : (
        <Suspense fallback={null}>
          <MessagesDialogs
            dialog={dialog}
            conversations={conversations}
            chats={chats}
            push={client.push}
            people={people}
            api={api}
            me={me}
            nameOf={(userId) => known.get(userId) ?? names[userId] ?? null}
            masked={masked}
            sourceOf={sourceOf}
            onShow={show}
            onOpenChat={setOpenId}
            onWrite={(userId) => void write(userId)}
            onDevices={
              onPlace === undefined
                ? null
                : () => {
                    setDialog(null);
                    onPlace({ at: 'D1' });
                  }
            }
            onClose={() => setDialog(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
