/** Every conversation and every person there is, with who is online. */

import { type JSX, useState } from 'react';
import { Icon } from '../ui/Icon';
import type { Person, Room } from './api';
import { preview, roomName } from './names';
import { Avatar } from './parts';
import type { ChatState, ChatStore } from './store';

type Filter = 'all' | 'unread' | 'live';

const when = (at: string): string => {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
};

export function Rail({
  store,
  chat,
  masked,
  onOpenPerson,
  onCallPerson,
  onMeet,
  footer,
  onKeys,
}: {
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly masked: boolean;
  readonly onOpenPerson: (personId: string) => void;
  readonly onCallPerson: (personId: string, video: boolean) => void;
  readonly onMeet: () => void;
  readonly footer: JSX.Element | null;
  /** Null where nothing is encrypted. */
  readonly onKeys: (() => void) | null;
}): JSX.Element {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const me = chat.directory?.me ?? '';
  const q = query.trim().toLowerCase();
  const others = (chat.directory?.people ?? []).filter((p) => p.id !== me);
  const online = others.filter((p) => chat.online.has(p.id)).length;
  const people = others
    .filter((p) => p.name.toLowerCase().includes(q))
    .sort(
      (a, b) =>
        Number(chat.online.has(b.id)) - Number(chat.online.has(a.id)) ||
        a.name.localeCompare(b.name),
    );
  const rooms = chat.rooms.filter(
    (r) =>
      // A direct chat with no message yet is in the list of people already.
      (r.isGroup || r.last !== null || r.id === chat.activeRoom) &&
      (filter !== 'unread' || r.unread > 0) &&
      (filter !== 'live' || chat.calls[r.id] !== undefined) &&
      `${roomName(r, chat.directory)} ${preview(r.last)}`.toLowerCase().includes(q),
  );
  const myName = chat.directory?.people.find((p) => p.id === me)?.name ?? 'You';

  const roomRow = (room: Room): JSX.Element => {
    const name = masked ? 'Chat' : roomName(room, chat.directory);
    const isOnline = !room.isGroup && room.members.some((m) => m !== me && chat.online.has(m));
    return (
      <li key={room.id}>
        <button
          type="button"
          className="df-chat-row"
          aria-current={room.id === chat.activeRoom}
          onClick={() => store.openRoom(room.id)}
        >
          <Avatar name={name} online={isOnline} />
          <span className="df-chat-grow">
            <span className="df-chat-inline">
              <strong className="df-chat-clip df-chat-grow">{name}</strong>
              <span className="df-chat-muted df-chat-time">{when(room.lastAt)}</span>
            </span>
            <span className="df-chat-inline">
              <span className="df-chat-muted df-chat-clip df-chat-grow">
                {masked ? '' : preview(room.last)}
              </span>
              {room.unread > 0 ? <span className="df-chat-unread">{room.unread}</span> : null}
            </span>
            {chat.calls[room.id] ? <span className="df-chat-live">Live call</span> : null}
          </span>
        </button>
      </li>
    );
  };

  const personRow = (person: Person): JSX.Element => {
    const isOnline = chat.online.has(person.id);
    const name = masked ? 'Someone' : person.name;
    return (
      <li key={person.id} className="df-chat-person">
        <button
          type="button"
          className="df-chat-row"
          aria-label={`Message ${name}, ${isOnline ? 'online' : 'offline'}`}
          onClick={() => onOpenPerson(person.id)}
        >
          <Avatar name={name} online={isOnline} />
          <span className="df-chat-grow">
            <span className="df-chat-clip">{name}</span>{' '}
            <span className="df-chat-muted">{isOnline ? 'online' : 'offline'}</span>
          </span>
        </button>
        {chat.directory?.calls ? (
          <>
            <button
              type="button"
              className="df-chat-icon"
              aria-label={`Voice call ${name}`}
              onClick={() => onCallPerson(person.id, false)}
            >
              <Icon name="phone" size={16} />
            </button>
            <button
              type="button"
              className="df-chat-icon"
              aria-label={`Video call ${name}`}
              onClick={() => onCallPerson(person.id, true)}
            >
              <Icon name="video" size={16} />
            </button>
          </>
        ) : null}
      </li>
    );
  };

  return (
    <nav className="df-chat-rail" aria-label="Conversations and people">
      <div className="df-chat-inline">
        <h3 className="df-chat-grow">Conversations</h3>
        <button
          type="button"
          className="df-chat-btn df-chat-btn--small"
          aria-label="Meet: new meeting or group"
          onClick={onMeet}
        >
          <Icon name="video" size={14} /> Meet
        </button>
      </div>
      <label className="df-chat-search">
        <Icon name="search" size={14} />
        <input
          type="search"
          aria-label="Find people or chats"
          placeholder="Search chats and people"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="df-chat-filters">
        {(['all', 'unread', 'live'] as const).map((key) => (
          <button
            key={key}
            type="button"
            className="df-chat-filter"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {key === 'all' ? 'All' : key === 'unread' ? 'Unread' : 'Live calls'}
          </button>
        ))}
      </div>
      <div className="df-chat-rail__list">
        <ul>{rooms.map(roomRow)}</ul>
        {rooms.length === 0 && (filter !== 'all' || (q && people.length === 0)) ? (
          <div className="df-chat-empty" role="status">
            <p>{q ? 'No matches' : filter === 'live' ? 'No live calls' : 'You’re all caught up'}</p>
            <button
              type="button"
              className="df-chat-btn"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              Show all chats
            </button>
          </div>
        ) : null}
        {filter === 'all' && (!q || people.length > 0) ? (
          <>
            <h4>People · {online} online</h4>
            <ul>{people.map(personRow)}</ul>
            {chat.directory && others.length === 0 ? (
              <p className="df-chat-muted">Nobody else has an account yet.</p>
            ) : null}
          </>
        ) : null}
      </div>
      {footer}
      {onKeys ? (
        <button type="button" className="df-chat-btn df-chat-btn--small" onClick={onKeys}>
          {chat.keys === 'locked' ? 'Read earlier messages' : 'Recovery key'}
        </button>
      ) : null}
      <div className="df-chat-self">
        <Avatar name={masked ? 'You' : myName} online={chat.connected} />
        <span className="df-chat-grow">
          <strong className="df-chat-clip">{masked ? 'You' : myName}</strong>
          <span className="df-chat-muted">{chat.connected ? 'Available' : 'Connecting…'}</span>
        </span>
      </div>
    </nav>
  );
}
