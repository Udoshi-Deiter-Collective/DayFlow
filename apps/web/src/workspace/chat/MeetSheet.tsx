/** Starting something with several people: a group, an invite card, or a call right away. */

import { type JSX, useState } from 'react';
import { Dialog } from '../ui/Dialog';
import type { Room } from './api';
import { roomName } from './names';
import type { ChatState, ChatStore } from './store';

export function MeetSheet({
  room,
  store,
  chat,
  onCall,
  onClose,
  onError,
}: {
  /** The chat it was opened from. Null: a new one. */
  readonly room: Room | null;
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly onCall: (roomId: string, video: boolean) => void;
  readonly onClose: () => void;
  readonly onError: (message: string) => void;
}): JSX.Element {
  const me = chat.directory?.me ?? '';
  const [title, setTitle] = useState(room?.isGroup ? (room.title ?? '') : '');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [isBusy, setBusy] = useState(false);
  const members = new Set(room?.members ?? []);
  const others = (chat.directory?.people ?? []).filter((p) => p.id !== me && !members.has(p.id));
  // A direct chat stays between its two people; more of them make a group of their own.
  const needsNew = room === null || (!room.isGroup && picked.size > 0);
  const canStart = !isBusy && (room !== null || picked.size > 0);

  const toggle = (id: string): void => {
    const next = new Set(picked);
    if (!next.delete(id)) next.add(id);
    setPicked(next);
  };

  const target = async (): Promise<string> => {
    const name = title.trim() || 'Meeting';
    if (needsNew) {
      const everyone = [...(room?.members ?? []), ...picked].filter((m) => m !== me);
      return store.openWith(everyone, name);
    }
    if (picked.size > 0) await store.addMembers(room.id, [...picked]);
    store.openRoom(room.id);
    return room.id;
  };

  const go = (then: (roomId: string) => unknown): void => {
    setBusy(true);
    target()
      .then(then)
      .then(onClose, () => {
        setBusy(false);
        onError('That did not work. Try again.');
      });
  };

  const name = title.trim() || (room ? roomName(room, chat.directory) : 'Meeting');

  return (
    <Dialog open onClose={onClose} title="Conference and invite" className="df-chat-sheet">
      <label className="df-chat-label">
        Title
        <input value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <fieldset className="df-chat-people">
        <legend>Invite people</legend>
        {others.length === 0 ? <p className="df-chat-muted">Everyone is here already.</p> : null}
        {others.map((p) => (
          <label key={p.id} className="df-chat-pick">
            <input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} />
            {p.name}
            <span className="df-chat-muted">{chat.online.has(p.id) ? 'online' : 'offline'}</span>
          </label>
        ))}
      </fieldset>
      <div className="df-chat-call__controls">
        {needsNew ? (
          <button
            type="button"
            className="df-chat-btn"
            disabled={!canStart}
            onClick={() => go(() => undefined)}
          >
            Create group
          </button>
        ) : null}
        <button
          type="button"
          className="df-chat-btn"
          disabled={!canStart}
          onClick={() => go((id) => store.postInvite(id, name, true))}
        >
          Post invite card
        </button>
        {chat.directory?.calls ? (
          <button
            type="button"
            className="df-chat-btn df-chat-btn--fill"
            disabled={!canStart}
            onClick={() =>
              go(async (id) => {
                await store.postInvite(id, name, true);
                onCall(id, true);
              })
            }
          >
            Launch and post invite
          </button>
        ) : null}
      </div>
    </Dialog>
  );
}
