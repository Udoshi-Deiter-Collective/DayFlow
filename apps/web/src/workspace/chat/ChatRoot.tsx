/**
 * Chat for whoever is signed in: connected for as long as they are, so they show as online and can
 * be rung on any page. The window, the ringing and the call are all drawn from here.
 */

import { type JSX, useEffect, useState, useSyncExternalStore } from 'react';
import { LoginSwirl } from '../auth/LoginSwirl';
import { useAuth } from '../state/authStore';
import { Dialog } from '../ui/Dialog';
import { turnOffAlerts } from './alerts';
import { chatApi } from './api';
import { CallStage } from './CallStage';
import { ChatWindow } from './ChatWindow';
import { type Call, type CallState, createCall } from './call';
import { roomName } from './names';
import { Timer } from './parts';
import { ringTone } from './ringTone';
import { type ChatStore, createChatStore } from './store';
import { forgetMatrixSessions } from './transport';
import './chat.css';

export interface ChatRootProps {
  /** The Privacy Curtain. */
  readonly masked: boolean;
  readonly stillMotion?: boolean;
  readonly isOpen: boolean;
  readonly onOpen: () => void;
  readonly onClose: () => void;
  readonly onSignIn: () => void;
}

interface Running {
  readonly store: ChatStore;
  readonly call: Call;
}

export function ChatRoot(props: ChatRootProps): JSX.Element | null {
  const { accountId, hasLiveSession, getAccessToken } = useAuth();
  const [running, setRunning] = useState<Running | null>(null);

  useEffect(() => {
    if (!hasLiveSession || accountId === null) return;
    const store = createChatStore(getAccessToken);
    const call = createCall();
    const stopListening = store.onCallEnded(call.ended);
    setRunning({ store, call });
    return () => {
      stopListening();
      call.hangUp();
      store.dispose();
      setRunning(null);
    };
  }, [accountId, hasLiveSession, getAccessToken]);

  // Signing out, not merely a page closing.
  useEffect(() => {
    if (accountId !== null) return;
    forgetMatrixSessions();
    void turnOffAlerts().catch(() => undefined);
  }, [accountId]);

  if (running) return <Chat {...running} {...props} />;
  if (!props.isOpen || hasLiveSession) return null;
  return (
    <Dialog
      open
      onClose={props.onClose}
      title="Messenger"
      className="df-chat-signin"
      headBackdrop={<LoginSwirl variant="banner" paused={props.stillMotion ?? false} />}
    >
      <p>Sign in to your DayFlow account to message and call people.</p>
      <button type="button" className="df-chat-btn df-chat-btn--main" onClick={props.onSignIn}>
        Sign in
      </button>
    </Dialog>
  );
}

function Chat({
  store,
  call,
  masked,
  stillMotion = false,
  isOpen,
  onOpen,
  onClose,
}: Running & ChatRootProps) {
  const chat = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const active: CallState = useSyncExternalStore(call.subscribe, call.getSnapshot);
  const [isFolded, setFolded] = useState(false);
  /** It has been open: it then waits as a pill in the corner. */
  const [wasOpened, setOpened] = useState(false);
  const ringing = chat.ringing.map((id) => chat.calls[id]).find((c) => c !== undefined);
  const isRinging = ringing !== undefined && ringing.roomId !== active.roomId;

  useEffect(() => {
    store.setShown(isOpen);
    if (isOpen) setOpened(true);
  }, [store, isOpen]);

  useEffect(() => (isRinging ? ringTone() : undefined), [isRinging]);

  // Closing the page is hanging up.
  useEffect(() => {
    const leave = (): void => call.hangUp();
    addEventListener('pagehide', leave);
    return () => removeEventListener('pagehide', leave);
  }, [call]);

  const roomIsDirect = (roomId: string): boolean =>
    !(store.getSnapshot().rooms.find((r) => r.id === roomId)?.isGroup ?? false);

  const startCall = (roomId: string, video: boolean): void => {
    setFolded(false);
    store.silence(roomId);
    if (store.getSnapshot().rooms.some((r) => r.id === roomId)) store.openRoom(roomId);
    onOpen();
    void call.join(roomId, video, roomIsDirect(roomId));
  };

  const inCall = active.status !== 'idle';
  const titleOf = (roomId: string | null): string => {
    const room = chat.rooms.find((r) => r.id === roomId);
    return room && !masked ? roomName(room, chat.directory) : 'Call';
  };
  const notice = active.error ? (
    <div className="df-chat-banner" role="alert">
      <span>{active.error}</span>
      <button type="button" className="df-chat-btn df-chat-btn--small" onClick={call.clearError}>
        OK
      </button>
    </div>
  ) : chat.isLimited ? (
    <div className="df-chat-banner" role="status">
      <span>Some messages may not be arriving. Reconnecting…</span>
    </div>
  ) : null;
  const open = chat.rooms.find((r) => r.id === chat.activeRoom);
  const unread = chat.rooms.reduce((sum, r) => sum + r.unread, 0);

  return (
    <>
      {isOpen ? (
        <ChatWindow
          store={store}
          chat={chat}
          masked={masked}
          stillMotion={stillMotion}
          onClose={onClose}
          onCall={startCall}
          banner={notice}
          callRoom={active.roomId}
          stage={
            inCall ? (
              <CallStage
                call={call}
                state={active}
                chat={chat}
                title={titleOf(active.roomId)}
                isFolded={isFolded}
                onFold={setFolded}
              />
            ) : null
          }
        />
      ) : inCall || wasOpened || notice ? (
        <div className="df-chat-dock">
          {notice}
          <div className="df-chat-pill">
            <button type="button" className="df-chat-pill__open" onClick={onOpen}>
              Messenger{open && !masked ? ` · ${roomName(open, chat.directory)}` : ''}
              {unread > 0 ? <span className="df-chat-unread">{unread}</span> : null}
              <span className="df-chat-pill__go">Open</span>
            </button>
            {inCall ? (
              <>
                <Timer from={active.since} />
                <button
                  type="button"
                  className="df-chat-btn df-chat-btn--small"
                  onClick={call.toggleMic}
                >
                  {active.mic ? 'Mute' : 'Unmute'}
                </button>
                <button
                  type="button"
                  className="df-chat-btn df-chat-btn--small df-chat-btn--end"
                  onClick={call.hangUp}
                >
                  Leave call
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
      {isRinging ? (
        <Dialog
          open
          closeOnBackdrop={false}
          title={ringing.video ? 'Incoming video call' : 'Incoming call'}
          className="df-chat-ring"
          onClose={() => store.silence(ringing.roomId)}
        >
          <p className="df-chat-ring__who">{masked ? 'Someone' : ringing.byName}</p>
          <div className="df-chat-actions">
            <button
              type="button"
              className="df-chat-btn df-chat-btn--main"
              onClick={() => startCall(ringing.roomId, false)}
            >
              Answer
            </button>
            {ringing.video ? (
              <button
                type="button"
                className="df-chat-btn df-chat-btn--main"
                onClick={() => startCall(ringing.roomId, true)}
              >
                Answer with video
              </button>
            ) : null}
            <button
              type="button"
              className="df-chat-btn df-chat-btn--end"
              onClick={() => {
                store.silence(ringing.roomId);
                void chatApi.declineCall(ringing.roomId).catch(() => undefined);
              }}
            >
              Decline
            </button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
