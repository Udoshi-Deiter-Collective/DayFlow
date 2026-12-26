/** The running call, docked above the chat: voice, video, or folded to a strip. */

import { type JSX, useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../ui/Icon';
import { chatApi } from './api';
import type { Call, CallState, Tile } from './call';
import { Avatar, Timer } from './parts';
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
        <Avatar name={tile.name} />
      )}
      <figcaption>
        {tile.name}
        {tile.isMuted ? ' (muted)' : ''}
      </figcaption>
    </figure>
  );
}

function Person({ tile }: { readonly tile: Tile }): JSX.Element {
  return (
    <li className={`df-chat-voice${tile.isSpeaking ? ' is-speaking' : ''}`}>
      <Avatar name={tile.name} />
      <span className="df-chat-grow">
        <strong className="df-chat-clip">{tile.name}</strong>
        <span className="df-chat-muted">
          {tile.isMuted ? 'Muted' : tile.isSpeaking ? 'Speaking' : 'Listening'}
        </span>
      </span>
    </li>
  );
}

function Control({
  icon,
  label,
  end,
  onClick,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly end?: boolean;
  readonly onClick: () => void;
}): JSX.Element {
  return (
    <button
      type="button"
      className={`df-chat-btn df-chat-btn--small${end ? ' df-chat-btn--end' : ''}`}
      onClick={onClick}
    >
      <Icon name={icon} size={14} /> {label}
    </button>
  );
}

export function CallStage({
  call,
  state,
  chat,
  title,
  isFolded,
  onFold,
}: {
  readonly call: Call;
  readonly state: CallState;
  readonly chat: ChatState;
  readonly title: string;
  readonly isFolded: boolean;
  readonly onFold: (folded: boolean) => void;
}): JSX.Element {
  const [isAdding, setAdding] = useState(false);
  const [isSpotlight, setSpotlight] = useState(false);
  const { roomId, tiles, status } = state;
  const people = tiles.filter((t) => !t.isScreen);
  const isVideo = state.camera || tiles.some((t) => t.video !== null);
  const inCall = new Set(tiles.map((t) => t.key.split(':')[0]));
  inCall.add(chat.directory?.me ?? '');
  const addable = (chat.directory?.people ?? []).filter(
    (p) => chat.online.has(p.id) && !inCall.has(p.id),
  );
  const canShare = typeof navigator.mediaDevices?.getDisplayMedia === 'function';
  const mute = (
    <Control
      icon={state.mic ? 'mic' : 'mic-off'}
      label={state.mic ? 'Mute' : 'Unmute'}
      onClick={call.toggleMic}
    />
  );
  const leave = <Control icon="x" label="Leave call" end onClick={call.hangUp} />;
  const status_line =
    status === 'joining' ? 'Connecting…' : people.length < 2 ? 'Waiting for others…' : null;

  return (
    <section className={`df-chat-call${isFolded ? ' is-folded' : ''}`} aria-label="Call">
      <div className="df-chat-call__head">
        <span className="df-chat-live">{isVideo ? 'Video call' : 'Voice call'}</span>
        <Timer from={state.since} />
        <span className="df-chat-muted df-chat-clip df-chat-grow">
          {title} · {people.length} in call
        </span>
        {isFolded ? (
          <>
            {mute}
            <Control icon="maximize-2" label="Expand call" onClick={() => onFold(false)} />
            {leave}
          </>
        ) : (
          <>
            {isVideo ? (
              <Control
                icon="layout-grid"
                label={isSpotlight ? 'Layout: spotlight' : 'Layout: grid'}
                onClick={() => setSpotlight((v) => !v)}
              />
            ) : null}
            <Control icon="minimize-2" label="Minimize call" onClick={() => onFold(true)} />
          </>
        )}
      </div>
      {isFolded ? null : (
        <>
          {status_line ? (
            <p className="df-chat-muted" role="status">
              {status_line}
            </p>
          ) : null}
          {isVideo ? (
            <div className={`df-chat-tiles${isSpotlight ? ' is-spotlight' : ''}`}>
              {tiles.map((tile) => (
                <Video key={tile.key} tile={tile} />
              ))}
            </div>
          ) : (
            <ul className="df-chat-voices">
              {tiles.map((tile) => (
                <Person key={tile.key} tile={tile} />
              ))}
            </ul>
          )}
          {isAdding ? (
            <ul className="df-chat-add" aria-label="Ring someone into this call">
              {addable.length === 0 ? <li>Nobody else is online.</li> : null}
              {addable.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="df-chat-btn df-chat-btn--small"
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
          <div className="df-chat-call__controls">
            {state.isSilenced ? (
              <Control icon="volume-2" label="Turn on sound" onClick={call.allowSound} />
            ) : null}
            {mute}
            <Control
              icon="video"
              label={state.camera ? 'Stop video' : 'Start video'}
              onClick={call.toggleCamera}
            />
            {canShare ? (
              <Control
                icon="monitor"
                label={state.screen ? 'Stop sharing' : 'Share screen'}
                onClick={call.toggleScreen}
              />
            ) : null}
            <Control icon="plus" label="Ring someone" onClick={() => setAdding((v) => !v)} />
            {leave}
          </div>
        </>
      )}
    </section>
  );
}
