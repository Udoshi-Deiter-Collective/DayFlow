/** The open chat: its header and calls, its messages, and the field to write in. */

import { type JSX, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import type { Room } from './api';
import { Composer } from './Composer';
import { MessageItem } from './MessageItem';
import { fileSize, personName, roomName } from './names';
import { Avatar } from './parts';
import { mayBeSealed } from './sealedRooms';
import type { ChatState, ChatStore } from './store';

const day = (at: string): string => {
  const date = new Date(at);
  return date.toDateString() === new Date().toDateString()
    ? 'Today'
    : date.toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' });
};

export function RoomHeader({
  room,
  store,
  chat,
  masked,
  onCall,
  onInvite,
  isHubOpen,
  onToggleHub,
  isInCall,
}: {
  readonly isInCall: boolean;
  readonly room: Room;
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly masked: boolean;
  readonly onCall: (roomId: string, video: boolean) => void;
  readonly onInvite: () => void;
  readonly isHubOpen: boolean;
  readonly onToggleHub: () => void;
}): JSX.Element {
  const me = chat.directory?.me;
  const others = room.members.filter((m) => m !== me);
  const online = others.filter((m) => chat.online.has(m)).length;
  const name = masked ? 'Chat' : roomName(room, chat.directory);
  const running = chat.calls[room.id];
  const subtitle = room.isGroup
    ? `${masked ? '' : `${others.map((m) => personName(m, chat.directory)).join(', ')}, you · `}${online} online`
    : online
      ? 'Online now'
      : 'Offline';

  return (
    <div className="df-chat-head">
      <button
        type="button"
        className="df-chat-icon df-chat-back"
        aria-label="Back to conversations"
        onClick={() => store.openRoom(null)}
      >
        <Icon name="chevron-left" />
      </button>
      <Avatar name={name} online={!room.isGroup && online > 0} />
      <div className="df-chat-grow">
        <div className="df-chat-inline">
          <h3 className="df-chat-clip">{name}</h3>
          <span className="df-chat-chip df-chat-muted">
            {room.isGroup ? `${room.members.length} members` : 'Direct'}
          </span>
        </div>
        <p className="df-chat-muted df-chat-clip">
          {room.encrypted ? 'Encrypted · ' : ''}
          {subtitle}
        </p>
      </div>
      {chat.directory?.calls && !isInCall ? (
        running ? (
          <button
            type="button"
            className="df-chat-btn df-chat-btn--fill"
            onClick={() => onCall(room.id, running.video)}
          >
            <Icon name="phone" size={14} /> Join call
          </button>
        ) : (
          <>
            <button
              type="button"
              className="df-chat-btn"
              aria-label="Voice call"
              onClick={() => onCall(room.id, false)}
            >
              <Icon name="phone" size={14} /> <span className="df-chat-wide">Voice</span>
            </button>
            <button
              type="button"
              className="df-chat-btn"
              aria-label="Video call"
              onClick={() => onCall(room.id, true)}
            >
              <Icon name="video" size={14} /> <span className="df-chat-wide">Video</span>
            </button>
          </>
        )
      ) : null}
      <button
        type="button"
        className="df-chat-btn df-chat-btn--fill"
        aria-label="Conf / Invite"
        onClick={onInvite}
      >
        <Icon name="users" size={14} /> <span className="df-chat-wide">Invite</span>
      </button>
      <button
        type="button"
        className="df-chat-icon"
        aria-label="Shared files, links and people"
        aria-pressed={isHubOpen}
        onClick={onToggleHub}
      >
        <Icon name="layers" />
      </button>
    </div>
  );
}

export function Conversation({
  room,
  store,
  chat,
  masked,
  onCall,
  onInvite,
}: {
  readonly room: Room;
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly masked: boolean;
  readonly onCall: (roomId: string, video: boolean) => void;
  readonly onInvite: () => void;
}): JSX.Element {
  const [staged, setStaged] = useState<readonly File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [isDropping, setDropping] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const me = chat.directory?.me;
  const messages = chat.messages[room.id] ?? [];
  const uploads = chat.uploads.filter((u) => u.roomId === room.id);
  const running = chat.calls[room.id];
  const latest = messages.at(-1);
  const last = latest?.id;
  const own = latest?.senderId === me;
  const following = useRef(true);
  const [away, setAway] = useState(false);
  const [hasNew, setHasNew] = useState(false);

  const toLatest = (): void => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
    following.current = true;
    setAway(false);
    setHasNew(false);
  };
  const name = masked ? 'Chat' : roomName(room, chat.directory);

  const stage = (files: Iterable<File>): void => {
    const max = chat.directory?.maxFileBytes ?? Number.POSITIVE_INFINITY;
    setError(null);
    const fitting = [...files].filter((file) => {
      if (file.size <= max) return true;
      setError(`${file.name} is larger than ${fileSize(max)}.`);
      return false;
    });
    setStaged((now) => [...now, ...fitting]);
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: only follow new messages.
  useLayoutEffect(() => {
    if (following.current || own) toLatest();
    else setHasNew(true);
  }, [last, own]);

  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const resize = new ResizeObserver(() => {
      if (following.current) el.scrollTop = el.scrollHeight;
    });
    resize.observe(el);
    return () => resize.disconnect();
  }, []);

  return (
    <section
      className="df-chat-talk"
      aria-label={name}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        stage(e.dataTransfer.files);
      }}
    >
      <ol
        className="df-chat-messages"
        ref={list}
        onScroll={({ currentTarget: el }) => {
          following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
          setAway(!following.current);
          if (following.current) setHasNew(false);
        }}
        onLoadCapture={() => {
          if (following.current) toLatest();
        }}
        aria-live="polite"
      >
        {chat.hasMore[room.id] ? (
          <li className="df-chat-older">
            <button
              type="button"
              className="df-chat-btn df-chat-btn--small"
              onClick={() => void store.older(room.id).catch(() => undefined)}
            >
              Earlier messages
            </button>
          </li>
        ) : null}
        {messages.flatMap((m, i) => {
          const previous = messages[i - 1];
          const divider =
            !previous || day(previous.at) !== day(m.at) ? (
              <li key={`day-${m.id}`} className="df-chat-day df-chat-muted">
                {day(m.at)}
              </li>
            ) : null;
          return [
            divider,
            <MessageItem
              isSealed={room.encrypted === true}
              key={m.id}
              message={m}
              author={masked ? 'Someone' : personName(m.senderId, chat.directory)}
              me={me}
              masked={masked}
              isLive={running !== undefined}
              onJoin={chat.directory?.calls ? (video) => onCall(room.id, video) : null}
              onReact={(emoji) => {
                store.react(room.id, m.id, emoji).catch(() => setError('That did not work.'));
              }}
            />,
          ];
        })}
        {uploads.map((u) => (
          <li key={u.key} className="df-chat-card df-chat-upload">
            <span className="df-chat-clip">{u.name}</span>
            {u.error ? (
              <>
                <span role="alert">{u.error}</span>
                <button
                  type="button"
                  className="df-chat-btn df-chat-btn--small"
                  onClick={() => store.dismissUpload(u.key)}
                >
                  Remove
                </button>
              </>
            ) : (
              <progress aria-label={`Sending ${u.name}`} value={u.share} max={1} />
            )}
          </li>
        ))}
      </ol>

      {away ? (
        <div className="df-chat-catchup">
          <button type="button" className="df-chat-btn" onClick={toLatest}>
            {hasNew ? 'New messages ↓' : 'Latest ↓'}
          </button>
        </div>
      ) : null}
      {isDropping ? (
        <div className="df-chat-drop">
          <strong>Drop files to send into {name}</strong>
          <span className="df-chat-muted">
            Several at once, up to {fileSize(chat.directory?.maxFileBytes ?? 0)} each
          </span>
        </div>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      <Composer
        isSealed={mayBeSealed(room, chat.directory?.encryption === true)}
        name={name}
        staged={staged}
        onUnstage={(index) => setStaged((now) => now.filter((_, i) => i !== index))}
        onFiles={stage}
        onSendStaged={(files) => {
          toLatest();
          for (const file of files) store.sendFile(room.id, file);
          setStaged((now) => now.filter((f) => !files.includes(f)));
        }}
        onSendText={(text, noPreview) => {
          setError(null);
          return store.send(room.id, text, noPreview);
        }}
        onInvite={onInvite}
        onError={setError}
      />
    </section>
  );
}
