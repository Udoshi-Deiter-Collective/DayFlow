/**
 * Chat for whoever is signed in: connected for as long as they are, so they show as online and can
 * be rung on any page. The window, the ringing and the call are all drawn from here.
 */

import { type JSX, useEffect, useState, useSyncExternalStore } from 'react';
import { useAuth } from '../state/authStore';
import { Dialog } from '../ui/Dialog';
import { turnOffAlerts } from './alerts';
import { chatApi } from './api';
import { CallView } from './CallView';
import { ChatWindow } from './ChatWindow';
import { type Call, type CallState, createCall } from './call';
import { ringTone } from './ringTone';
import { type ChatStore, createChatStore } from './store';
import './chat.css';

export interface ChatRootProps {
  /** The Privacy Curtain. */
  readonly masked: boolean;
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
    if (accountId === null) void turnOffAlerts().catch(() => undefined);
  }, [accountId]);

  if (running) return <Chat {...running} {...props} />;
  if (!props.isOpen || hasLiveSession) return null;
  return (
    <Dialog open onClose={props.onClose} title="Messenger">
      <p>Sign in to your DayFlow account to message and call people.</p>
      <button type="button" className="df-chat-btn df-chat-btn--main" onClick={props.onSignIn}>
        Sign in
      </button>
    </Dialog>
  );
}

function Chat({ store, call, masked, isOpen, onOpen, onClose }: Running & ChatRootProps) {
  const chat = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const active: CallState = useSyncExternalStore(call.subscribe, call.getSnapshot);
  const [isMinimized, setMinimized] = useState(false);
  const ringing = chat.ringing.map((id) => chat.calls[id]).find((c) => c !== undefined);
  const isRinging = ringing !== undefined && ringing.roomId !== active.roomId;

  useEffect(() => {
    store.setShown(isOpen);
  }, [store, isOpen]);

  useEffect(() => (isRinging ? ringTone() : undefined), [isRinging]);

  // Closing the page is hanging up.
  useEffect(() => {
    const leave = (): void => call.hangUp();
    addEventListener('pagehide', leave);
    return () => removeEventListener('pagehide', leave);
  }, [call]);

  const roomIsDirect = (roomId: string): boolean =>
    !(chat.rooms.find((r) => r.id === roomId)?.isGroup ?? false);

  const startCall = (roomId: string, video: boolean): void => {
    setMinimized(false);
    store.silence(roomId);
    void call.join(roomId, video, roomIsDirect(roomId));
  };

  const inCall = active.status !== 'idle';
  const callBar = inCall && isMinimized && (
    <div className="df-chat-callbar" role="status">
      <span>In a call</span>
      <button type="button" className="df-chat-btn" onClick={() => setMinimized(false)}>
        Return to call
      </button>
      <button type="button" className="df-chat-btn df-chat-btn--end" onClick={call.hangUp}>
        Hang up
      </button>
    </div>
  );
  const notice = active.error && (
    <div className="df-chat-callbar df-chat-callbar--error" role="alert">
      <span>{active.error}</span>
      <button type="button" className="df-chat-btn" onClick={call.clearError}>
        OK
      </button>
    </div>
  );

  return (
    <>
      {isOpen ? (
        <ChatWindow
          store={store}
          chat={chat}
          masked={masked}
          onClose={onClose}
          onCall={startCall}
          banner={
            <>
              {callBar}
              {notice}
            </>
          }
        />
      ) : (
        <div className="df-chat-floating">
          {callBar}
          {notice}
        </div>
      )}
      {inCall && !isMinimized ? (
        <CallView
          call={call}
          state={active}
          chat={chat}
          onMinimize={() => {
            setMinimized(true);
            if (active.roomId) store.openRoom(active.roomId);
            onOpen();
          }}
        />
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
