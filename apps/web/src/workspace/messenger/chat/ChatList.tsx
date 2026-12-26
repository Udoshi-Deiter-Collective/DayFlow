import type { Conversation } from '@dayflow/messenger';
import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react';
import { MaskedText } from '../../privacy/MaskedText';
import type { Contact } from '../contacts/contactsApi';
import {
  agoOf,
  frozenOrder,
  invitationsIn,
  type ListOrder,
  orderOf,
  PAGE,
  titleOf,
} from './chatModel';
import { useRovingFocus } from './useRovingFocus';

export interface ChatListProps {
  readonly chats: readonly Conversation[];
  readonly openId: string | null;
  readonly me: string;
  readonly nameOf: (userId: string) => string;
  readonly masked: boolean;
  /** People who want to be a contact. */
  readonly requests: readonly Contact[];
  /** Null until the first answer. */
  readonly hasContacts: boolean | null;
  readonly onOpen: (roomId: string) => void;
  readonly onRequest: (contact: Contact) => void;
  readonly onInvitation: (chat: Conversation) => void;
  readonly onNewChat: () => void;
  readonly onContacts: () => void;
  readonly onPeople: () => void;
  readonly onInvite: () => void;
  readonly onUseInvite: () => void;
  readonly menu: ReactNode;
}

const MINUTE = 60_000;
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function ChatList(props: ChatListProps): JSX.Element {
  const { chats, openId, me, nameOf, masked, requests, hasContacts, onOpen } = props;
  const now = useNow();
  const box = useRef<HTMLDivElement>(null);
  const [isTouched, setIsTouched] = useState({ focus: false, pointer: false });
  const [limit, setLimit] = useState(PAGE);
  const lastOrder = useRef<ListOrder>({ waiting: [], others: [] });
  const isFrozen = isTouched.focus || isTouched.pointer;
  const next = orderOf(chats);
  const order = isFrozen ? frozenOrder(lastOrder.current, next) : next;
  useEffect(() => {
    lastOrder.current = order;
  });

  const byId = new Map(chats.map((chat) => [chat.roomId, chat]));
  const all = [...order.waiting, ...order.others];
  const visible = new Set(all.slice(0, limit));
  const keys = all.filter((id) => visible.has(id));
  const roving = useRovingFocus(box, keys, openId);

  const row = (roomId: string): JSX.Element | null => {
    const chat = byId.get(roomId);
    if (chat === undefined || !visible.has(roomId)) return null;
    const { last, isWaitingForMe, hasNew, isInvitation } = chat;
    const isNew = !isWaitingForMe && (hasNew || isInvitation);
    const said =
      last === null
        ? isInvitation
          ? 'New chat'
          : 'Nothing written yet'
        : (last.text ?? 'A message that can’t be shown here');
    const speaker =
      last === null
        ? null
        : last.senderId === me
          ? 'You'
          : chat.kind === 'group'
            ? nameOf(last.senderId)
            : null;
    return (
      <li key={roomId}>
        <button
          type="button"
          className="df-chats__row"
          data-roving={roomId}
          tabIndex={roving.current === roomId ? 0 : -1}
          aria-current={roomId === openId ? 'true' : undefined}
          onClick={() => onOpen(roomId)}
        >
          <span
            className={
              isWaitingForMe || isNew ? 'df-chats__name df-chats__name--marked' : 'df-chats__name'
            }
          >
            <MaskedText text={titleOf(chat, me, nameOf)} masked={masked} />
          </span>
          {last === null ? null : <small>{agoOf(last.at, now)}</small>}
          <span className="df-chats__last">
            {masked || speaker === null ? null : `${speaker}: `}
            <MaskedText text={said} masked={masked} />
          </span>
          {isWaitingForMe ? <em>Waiting for you</em> : isNew ? <em>New</em> : null}
        </button>
      </li>
    );
  };
  const part = (title: string, ids: readonly string[]): JSX.Element | null =>
    ids.some((id) => visible.has(id)) ? (
      <section>
        <h3>{title}</h3>
        <ul>{ids.map(row)}</ul>
      </section>
    ) : null;

  const invitations = invitationsIn(chats);
  return (
    <nav className="df-chats__list" aria-label="Chats">
      <header>
        <h2>Messages</h2>
        <button
          type="button"
          className="df-auth-btn df-auth-btn--soft"
          aria-label="New chat"
          onClick={props.onNewChat}
        >
          + New
        </button>
        {props.menu}
      </header>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only notices where the hand is. */}
      <div
        ref={box}
        className="df-chats__scroll"
        onKeyDown={roving.onKeyDown}
        onFocus={(event) => {
          roving.onFocus(event);
          setIsTouched((was) => ({ ...was, focus: true }));
        }}
        onBlur={(event) => {
          if (event.currentTarget.contains(event.relatedTarget)) return;
          setIsTouched((was) => ({ ...was, focus: false }));
        }}
        onPointerEnter={() => setIsTouched((was) => ({ ...was, pointer: true }))}
        onPointerLeave={() => setIsTouched((was) => ({ ...was, pointer: false }))}
      >
        {all.length > 0 || hasContacts === null ? null : hasContacts ? (
          <div className="df-chats__none">
            <p>
              <strong>No chats yet.</strong> Choose a contact to start.
            </p>
            <button
              type="button"
              className="df-auth-btn df-auth-btn--primary"
              onClick={props.onNewChat}
            >
              New chat
            </button>
          </div>
        ) : (
          <div className="df-chats__none">
            <p>
              <strong>No chats yet.</strong> Messages only work with people you both agreed on. Make
              an invite and send it to someone you know.
            </p>
            <button
              type="button"
              className="df-auth-btn df-auth-btn--primary"
              onClick={props.onInvite}
            >
              Invite someone
            </button>
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              onClick={props.onUseInvite}
            >
              I have an invite
            </button>
          </div>
        )}
        {part('Waiting for you', order.waiting)}
        {part('Other chats', order.others)}
        {all.length > limit ? (
          <button
            type="button"
            className="df-auth-btn df-auth-btn--soft"
            onClick={() => setLimit(limit + PAGE)}
          >
            Show more chats
          </button>
        ) : null}
        {requests.length + invitations.length === 0 ? null : (
          <section>
            <h3>Invitations and requests</h3>
            <ul>
              {invitations.map((chat) => {
                const who = chat.inviterId === null ? 'Someone' : nameOf(chat.inviterId);
                return (
                  <li key={chat.roomId} className="df-chats__request">
                    <span>
                      <MaskedText text={who} masked={masked} /> invites you to a group
                    </span>
                    <button
                      type="button"
                      className="df-auth-btn df-auth-btn--soft"
                      aria-label={
                        masked ? 'Look at the invitation' : `Look at the invitation from ${who}`
                      }
                      onClick={() => props.onInvitation(chat)}
                    >
                      Look
                    </button>
                  </li>
                );
              })}
              {requests.map((contact) => (
                <li key={contact.id} className="df-chats__request">
                  <span>
                    <MaskedText text={contact.displayName} masked={masked} /> wants to be your
                    contact
                  </span>
                  <button
                    type="button"
                    className="df-auth-btn df-auth-btn--soft"
                    aria-label={
                      masked
                        ? 'Look at the request'
                        : `Look at the request from ${contact.displayName}`
                    }
                    onClick={() => props.onRequest(contact)}
                  >
                    Look
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <footer>
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={props.onContacts}>
          Contacts
        </button>
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={props.onPeople}>
          People
        </button>
      </footer>
    </nav>
  );
}
