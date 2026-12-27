/** What a chat holds: its files, its links and its people. */

import { type JSX, useEffect, useState } from 'react';
import { Icon } from '../ui/Icon';
import type { Message, Room } from './api';
import { fileType } from './MessageItem';
import { fileSize, firstLink, personName } from './names';
import { Avatar, host } from './parts';
import { SealedDownload } from './SealedFile';
import type { ChatState, ChatStore } from './store';

type Tab = 'files' | 'links' | 'people';

export function SharedHub({
  room,
  store,
  chat,
  masked,
  onCall,
  onClose,
}: {
  readonly room: Room;
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly masked: boolean;
  readonly onCall: (personId: string, video: boolean) => void;
  readonly onClose: () => void;
}): JSX.Element {
  const [tab, setTab] = useState<Tab>('files');
  const [shared, setShared] = useState<{ files: Message[]; links: Message[] }>({
    files: [],
    links: [],
  });
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const last = chat.messages[room.id]?.at(-1)?.id;

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new message may carry something.
  useEffect(() => {
    let isWanted = true;
    store.shared(room.id).then(
      (found) => {
        if (isWanted) {
          setShared(found);
          setStatus('ready');
        }
      },
      () => isWanted && setStatus('error'),
    );
    return () => {
      isWanted = false;
    };
  }, [store, room.id, last]);

  const who = (id: string): string => (masked ? 'Someone' : personName(id, chat.directory));
  const tabs: readonly [Tab, string][] = [
    ['files', `Files (${shared.files.length})`],
    ['links', `Links (${shared.links.length})`],
    ['people', `People (${room.members.length})`],
  ];

  return (
    <aside className="df-chat-hub" aria-label="Shared files, links and people">
      <div className="df-chat-inline">
        <strong className="df-chat-grow">Shared</strong>
        <button type="button" className="df-chat-icon" aria-label="Close shared" onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div className="df-chat-filters" role="tablist">
        {tabs.map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className="df-chat-filter"
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <ul className="df-chat-hub__list">
        {tab !== 'people' && (masked || shared[tab].length === 0) ? (
          <li className="df-chat-empty df-chat-muted">
            <Icon name={tab === 'files' ? 'file-text' : 'link-2'} size={26} />
            {masked
              ? 'Hidden'
              : status === 'loading'
                ? 'Loading…'
                : status === 'error'
                  ? 'Couldn’t load shared items.'
                  : `No shared ${tab} yet`}
          </li>
        ) : null}
        {tab === 'files' && !masked
          ? shared.files.map((m) =>
              m.file ? (
                <li key={m.id} className="df-chat-card df-chat-file__row">
                  <span className="df-chat-type">{fileType(m.file.name)}</span>
                  <span className="df-chat-grow">
                    <span className="df-chat-clip">{m.file.name}</span>
                    <span className="df-chat-muted">
                      {fileSize(m.file.size)} · {who(m.senderId)}
                    </span>
                  </span>
                  {m.file.sealed ? (
                    <SealedDownload
                      roomId={m.roomId}
                      file={{ ...m.file, sealed: m.file.sealed }}
                      className="df-chat-icon"
                      size={14}
                    />
                  ) : (
                    <a
                      className="df-chat-icon"
                      href={m.file.url}
                      download={m.file.name}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Download ${m.file.name}`}
                    >
                      <Icon name="download" size={14} />
                    </a>
                  )}
                </li>
              ) : null,
            )
          : null}
        {tab === 'links' && !masked
          ? shared.links.map((m) => {
              const url = firstLink(m.text);
              return url ? (
                <li key={m.id} className="df-chat-card">
                  <a href={url} target="_blank" rel="noreferrer" className="df-chat-clip">
                    {url}
                  </a>
                  <span className="df-chat-muted">
                    {host(url)} · {who(m.senderId)}
                  </span>
                </li>
              ) : null;
            })
          : null}
        {tab === 'people'
          ? room.members.map((id) => (
              <li key={id} className="df-chat-card df-chat-file__row">
                <Avatar name={who(id)} online={chat.online.has(id)} />
                <span className="df-chat-grow">
                  <span className="df-chat-clip">{who(id)}</span>
                  <span className="df-chat-muted">
                    {id === chat.directory?.me ? 'You' : chat.online.has(id) ? 'online' : 'offline'}
                  </span>
                </span>
                {id !== chat.directory?.me && chat.directory?.calls ? (
                  <button
                    type="button"
                    className="df-chat-icon"
                    aria-label={`Call ${who(id)} directly`}
                    onClick={() => onCall(id, false)}
                  >
                    <Icon name="phone" size={14} />
                  </button>
                ) : null}
              </li>
            ))
          : null}
      </ul>
    </aside>
  );
}
