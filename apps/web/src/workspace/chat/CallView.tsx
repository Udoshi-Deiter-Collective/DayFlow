import { type JSX, useEffect, useRef, useState } from 'react';
import { Dialog } from '../ui/Dialog';
import { chatApi } from './api';
import type { Call, CallState, Tile } from './call';
import type { ChatState } from './store';

function Video({ tile }: { readonly tile: Tile }): JSX.Element {
  const ref = useRef<HTMLVideoElement>(null);
  const { video } = tile;
  useEffect(() => {
    const element = ref.current;
    if (!element || !video) return;
    video.attach(element);
    return () => {
      video.detach(element);
    };
  }, [video]);
  return (
    <figure
      className={[
        'df-chat-tile',
        tile.isSpeaking ? 'is-speaking' : '',
        tile.isScreen ? 'is-screen' : '',
        tile.isMe && !tile.isScreen ? 'is-me' : '',
      ].join(' ')}
    >
      {video ? (
        // biome-ignore lint/a11y/useMediaCaption: a live call has no captions to give.
        <video ref={ref} autoPlay playsInline muted />
      ) : (
        <span className="df-chat-tile__initial" aria-hidden="true">
          {tile.name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <figcaption>
        {tile.name}
        {tile.isMuted ? ' (muted)' : ''}
      </figcaption>
    </figure>
  );
}

export function CallView({
  call,
  state,
  chat,
  onMinimize,
}: {
  readonly call: Call;
  readonly state: CallState;
  readonly chat: ChatState;
  readonly onMinimize: () => void;
}): JSX.Element {
  const [isAdding, setAdding] = useState(false);
  const { roomId, tiles, status } = state;
  const inCall = new Set(tiles.map((t) => t.key.split(':')[0]));
  inCall.add(chat.directory?.me ?? '');
  const addable = (chat.directory?.people ?? []).filter(
    (p) => chat.online.has(p.id) && !inCall.has(p.id),
  );
  const canShare = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  const alone = status === 'in' && tiles.filter((t) => !t.isScreen).length < 2;

  return (
    <Dialog
      open
      onClose={onMinimize}
      closeAs="minimize"
      closeOnBackdrop={false}
      title="Call"
      className="df-chat-call"
    >
      <p className="df-chat-muted" role="status">
        {status === 'joining' ? 'Connecting…' : alone ? 'Waiting for others to join…' : ''}
      </p>
      <div className="df-chat-tiles" data-count={tiles.length}>
        {tiles.map((tile) => (
          <Video key={tile.key} tile={tile} />
        ))}
      </div>
      {isAdding ? (
        <ul className="df-chat-add" aria-label="Ring someone into this call">
          {addable.length === 0 ? <li>Nobody else is online.</li> : null}
          {addable.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                className="df-chat-btn"
                onClick={() => {
                  setAdding(false);
                  if (roomId) void chatApi.inviteToCall(roomId, p.id).catch(() => undefined);
                }}
              >
                Ring {p.name}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="df-chat-actions">
        {state.isSilenced ? (
          <button type="button" className="df-chat-btn df-chat-btn--main" onClick={call.allowSound}>
            Turn on sound
          </button>
        ) : null}
        <button type="button" className="df-chat-btn" onClick={call.toggleMic}>
          {state.mic ? 'Mute' : 'Unmute'}
        </button>
        <button type="button" className="df-chat-btn" onClick={call.toggleCamera}>
          {state.camera ? 'Stop video' : 'Start video'}
        </button>
        {canShare ? (
          <button type="button" className="df-chat-btn" onClick={call.toggleScreen}>
            {state.screen ? 'Stop sharing' : 'Share screen'}
          </button>
        ) : null}
        <button
          type="button"
          className="df-chat-btn"
          aria-expanded={isAdding}
          onClick={() => setAdding((v) => !v)}
        >
          Add people
        </button>
        <button type="button" className="df-chat-btn" onClick={onMinimize}>
          Back to chat
        </button>
        <button type="button" className="df-chat-btn df-chat-btn--end" onClick={call.hangUp}>
          Hang up
        </button>
      </div>
    </Dialog>
  );
}
