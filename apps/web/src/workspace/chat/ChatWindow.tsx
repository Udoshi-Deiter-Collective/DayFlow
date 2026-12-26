/** The messenger: conversations, the open chat with its call, and what the chat holds. */

import { type JSX, type ReactNode, useEffect, useState } from 'react';
import { LoginSwirl } from '../auth/LoginSwirl';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { ApprovalSheet } from './Approval';
import { canAlert, turnOnAlerts } from './alerts';
import type { Room } from './api';
import { Conversation, RoomHeader } from './Conversation';
import { KeySheet } from './KeySheet';
import { MeetSheet } from './MeetSheet';
import { Rail } from './Rail';
import { SharedHub } from './SharedHub';
import type { ChatState, ChatStore } from './store';

export interface ChatWindowProps {
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly masked: boolean;
  readonly stillMotion?: boolean;
  readonly onClose: () => void;
  readonly onCall: (roomId: string, video: boolean) => void;
  readonly banner: ReactNode;
  /** The running call, docked above the chat. */
  readonly stage: ReactNode;
  readonly callRoom: string | null;
}

/** Wide enough for three columns: what the chat holds is then shown from the start. */
const isWide = (): boolean => globalThis.matchMedia?.('(min-width: 1100px)').matches ?? false;

export function ChatWindow({
  store,
  chat,
  masked,
  stillMotion = false,
  onClose,
  onCall,
  banner,
  stage,
  callRoom,
}: ChatWindowProps): JSX.Element {
  const [isExpanded, setExpanded] = useState(false);
  const [isHubOpen, setHubOpen] = useState(isWide);
  const [meet, setMeet] = useState<{ readonly room: Room | null } | null>(null);
  const [isKeyOpen, setKeyOpen] = useState(false);
  const [alerts, setAlerts] = useState(() =>
    canAlert() ? Notification.permission : ('denied' as const),
  );
  const [error, setError] = useState<string | null>(null);
  const active = chat.rooms.find((r) => r.id === chat.activeRoom) ?? null;

  /** Back to the list, with the cursor in its search. */
  const jump = (): void => {
    if (matchMedia('(max-width: 760px)').matches) store.openRoom(null);
    setTimeout(() => document.querySelector<HTMLInputElement>('.df-chat-search input')?.focus());
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: `jump` only reads what never changes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key.toLowerCase() !== 'k' || !(e.metaKey || e.ctrlKey)) return;
      // Ahead of the app's own command palette, which lies under this window.
      e.preventDefault();
      e.stopPropagation();
      jump();
    };
    addEventListener('keydown', onKey, true);
    return () => removeEventListener('keydown', onKey, true);
  }, []);

  const openPerson = (personId: string): void => {
    setError(null);
    store.openWith([personId]).catch(() => setError('That chat could not be opened.'));
  };
  const callPerson = (personId: string, video: boolean): void => {
    store.openWith([personId]).then(
      (roomId) => onCall(roomId, video),
      () => setError('The call could not be started.'),
    );
  };

  const notify =
    alerts === 'default' && chat.directory?.pushKey ? (
      <button
        type="button"
        className="df-chat-btn df-chat-btn--small"
        onClick={() => {
          turnOnAlerts(chat.directory?.pushKey ?? '').then(
            () => setAlerts(Notification.permission),
            () => setError('Notifications could not be turned on.'),
          );
        }}
      >
        Notify me when DayFlow is closed
      </button>
    ) : null;

  return (
    <Dialog
      open
      onClose={onClose}
      closeAs="minimize"
      closeOnBackdrop={false}
      title="Messenger"
      className={`df-chat-window${isExpanded ? ' is-expanded' : ''}`}
      headBackdrop={<LoginSwirl variant="banner" paused={stillMotion} />}
      actions={
        <>
          <button type="button" className="df-chat-btn df-chat-jump" onClick={jump}>
            <Icon name="search" size={14} /> Jump to a chat or person <kbd>Ctrl K</kbd>
          </button>
          <button
            type="button"
            className="df-ws-icon-btn df-chat-expand"
            aria-label={isExpanded ? 'Restore size' : 'Expand'}
            onClick={() => setExpanded((v) => !v)}
          >
            <Icon name={isExpanded ? 'minimize-2' : 'maximize-2'} size={16} />
          </button>
        </>
      }
    >
      {banner}
      {error ? <p role="alert">{error}</p> : null}
      <div
        className={`df-chat-panes${active || stage ? ' has-room' : ''}${active && isHubOpen ? ' has-hub' : ''}`}
      >
        <Rail
          store={store}
          chat={chat}
          masked={masked}
          onOpenPerson={openPerson}
          onCallPerson={callPerson}
          onMeet={() => setMeet({ room: null })}
          footer={notify}
          onKeys={
            chat.keys === null
              ? null
              : () => {
                  store.refreshKeys();
                  setKeyOpen(true);
                }
          }
        />
        <div className="df-chat-centre">
          {active ? (
            <RoomHeader
              room={active}
              store={store}
              chat={chat}
              masked={masked}
              onCall={onCall}
              onInvite={() => setMeet({ room: active })}
              isHubOpen={isHubOpen}
              isInCall={callRoom === active.id}
              onToggleHub={() => setHubOpen((v) => !v)}
            />
          ) : null}
          {stage}
          {active ? (
            <Conversation
              key={active.id}
              room={active}
              store={store}
              chat={chat}
              masked={masked}
              onCall={onCall}
              onInvite={() => setMeet({ room: active })}
            />
          ) : (
            !stage && (
              <div className="df-chat-empty">
                <Icon name="messages-square" size={40} />
                <h3>Start a conversation</h3>
                <p className="df-chat-muted">Choose a chat or find someone to message or call.</p>
                <button type="button" className="df-chat-btn df-chat-btn--fill" onClick={jump}>
                  <Icon name="search" size={16} />
                  Find someone
                </button>
              </div>
            )
          )}
        </div>
        {active && isHubOpen ? (
          <SharedHub
            store={store}
            key={active.id}
            room={active}
            chat={chat}
            masked={masked}
            onCall={callPerson}
            onClose={() => setHubOpen(false)}
          />
        ) : null}
      </div>
      {chat.approval ? <ApprovalSheet store={store} approval={chat.approval} /> : null}
      {isKeyOpen ? <KeySheet store={store} chat={chat} onClose={() => setKeyOpen(false)} /> : null}
      {meet ? (
        <MeetSheet
          room={meet.room}
          store={store}
          chat={chat}
          onCall={onCall}
          onClose={() => setMeet(null)}
          onError={setError}
        />
      ) : null}
    </Dialog>
  );
}
