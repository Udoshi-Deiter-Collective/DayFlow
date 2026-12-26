/** The chats and everyone there is to write to, and the chat that is open. */

import { type JSX, type ReactNode, useState } from 'react';
import { Dialog } from '../ui/Dialog';
import { canAlert, turnOnAlerts } from './alerts';
import type { Person, Room } from './api';
import { Conversation } from './Conversation';
import { preview, roomName } from './names';
import type { ChatState, ChatStore } from './store';

export interface ChatWindowProps {
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly masked: boolean;
  readonly onClose: () => void;
  readonly onCall: (roomId: string, video: boolean) => void;
  readonly banner: ReactNode;
}

export function ChatWindow({
  store,
  chat,
  masked,
  onClose,
  onCall,
  banner,
}: ChatWindowProps): JSX.Element {
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [title, setTitle] = useState('');
  const [alerts, setAlerts] = useState(() =>
    canAlert() ? Notification.permission : ('denied' as const),
  );
  const [error, setError] = useState<string | null>(null);
  const me = chat.directory?.me ?? '';
  const people = (chat.directory?.people ?? []).filter((p) => p.id !== me);
  const sorted = [...people].sort(
    (a, b) =>
      Number(chat.online.has(b.id)) - Number(chat.online.has(a.id)) || a.name.localeCompare(b.name),
  );
  const online = sorted.filter((p) => chat.online.has(p.id)).length;
  const active = chat.rooms.find((r) => r.id === chat.activeRoom) ?? null;
  // A direct chat with no message yet is in the list of people already.
  const rooms = chat.rooms.filter((r) => r.isGroup || r.last !== null || r.id === chat.activeRoom);

  const open = (members: readonly string[], name?: string): void => {
    setError(null);
    store.openWith(members, name).catch(() => setError('That chat could not be opened.'));
  };

  const call = (personId: string, video: boolean): void => {
    store.openWith([personId]).then(
      (roomId) => onCall(roomId, video),
      () => setError('The call could not be started.'),
    );
  };

  const toggle = (id: string): void => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  const roomRow = (room: Room): JSX.Element => (
    <li key={room.id}>
      <button
        type="button"
        className={`df-chat-row${room.id === chat.activeRoom ? ' is-active' : ''}`}
        onClick={() => store.openRoom(room.id)}
      >
        <span className="df-chat-row__name">
          {masked ? 'Chat' : roomName(room, chat.directory)}
          {!room.isGroup && room.members.some((m) => m !== me && chat.online.has(m)) ? (
            <span className="df-chat-dot" role="img" aria-label="online" />
          ) : null}
        </span>
        <span className="df-chat-muted df-chat-row__preview">
          {masked ? '' : preview(room.last)}
        </span>
        {chat.calls[room.id] ? <span className="df-chat-badge">Call</span> : null}
        {room.unread > 0 ? <span className="df-chat-badge">{room.unread}</span> : null}
      </button>
    </li>
  );

  const personRow = (person: Person): JSX.Element => {
    const isOnline = chat.online.has(person.id);
    const status = (
      <>
        <span className={`df-chat-dot${isOnline ? '' : ' is-off'}`} aria-hidden="true" />
        <span className="df-chat-row__name">{masked ? 'Someone' : person.name}</span>
        <span className="df-chat-muted">{isOnline ? 'online' : 'offline'}</span>
      </>
    );
    if (picked) {
      return (
        <li key={person.id}>
          <label className="df-chat-row df-chat-row--pick">
            <input
              type="checkbox"
              checked={picked.has(person.id)}
              onChange={() => toggle(person.id)}
            />
            {status}
          </label>
        </li>
      );
    }
    return (
      <li key={person.id} className="df-chat-person">
        <button
          type="button"
          className="df-chat-row"
          aria-label={`Message ${person.name}, ${isOnline ? 'online' : 'offline'}`}
          onClick={() => open([person.id])}
        >
          {status}
        </button>
        {chat.directory?.calls ? (
          <>
            <button
              type="button"
              className="df-chat-btn df-chat-btn--small"
              aria-label={`Voice call ${person.name}`}
              onClick={() => call(person.id, false)}
            >
              Call
            </button>
            <button
              type="button"
              className="df-chat-btn df-chat-btn--small"
              aria-label={`Video call ${person.name}`}
              onClick={() => call(person.id, true)}
            >
              Video
            </button>
          </>
        ) : null}
      </li>
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      closeAs="minimize"
      closeOnBackdrop={false}
      title="Messenger"
      className="df-chat-window"
    >
      {banner}
      {error ? <p role="alert">{error}</p> : null}
      {!chat.connected ? (
        <p className="df-chat-muted" role="status">
          Connecting…
        </p>
      ) : null}
      <div className={`df-chat-columns${active ? ' has-room' : ''}`}>
        <nav className="df-chat-side" aria-label="Chats and people">
          {rooms.length > 0 ? (
            <>
              <h3>Chats</h3>
              <ul>{rooms.map(roomRow)}</ul>
            </>
          ) : null}
          <div className="df-chat-side__head">
            <h3>People ({online} online)</h3>
            <button
              type="button"
              className="df-chat-btn df-chat-btn--small"
              onClick={() => setPicked(picked ? null : new Set())}
            >
              {picked ? 'Cancel' : 'New group'}
            </button>
          </div>
          {picked ? (
            <div className="df-chat-group">
              <input
                aria-label="Group name"
                placeholder="Group name"
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <button
                type="button"
                className="df-chat-btn df-chat-btn--main"
                disabled={picked.size === 0}
                onClick={() => {
                  open([...picked], title.trim() || 'Group');
                  setPicked(null);
                  setTitle('');
                }}
              >
                Create group
              </button>
            </div>
          ) : null}
          <ul>{sorted.map(personRow)}</ul>
          {chat.directory && people.length === 0 ? (
            <p className="df-chat-muted">Nobody else has an account yet.</p>
          ) : null}
          {alerts === 'default' && chat.directory?.pushKey ? (
            <button
              type="button"
              className="df-chat-btn"
              onClick={() => {
                turnOnAlerts(chat.directory?.pushKey ?? '').then(
                  () => setAlerts(Notification.permission),
                  () => setError('Notifications could not be turned on.'),
                );
              }}
            >
              Notify me when DayFlow is closed
            </button>
          ) : null}
        </nav>
        {active ? (
          <Conversation
            key={active.id}
            room={active}
            store={store}
            chat={chat}
            masked={masked}
            onCall={onCall}
          />
        ) : (
          <p className="df-chat-empty df-chat-muted">Choose a person to message or call.</p>
        )}
      </div>
    </Dialog>
  );
}
