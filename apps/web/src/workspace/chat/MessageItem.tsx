/** One message: its words, and the card of what it carries. */

import { type JSX, useState } from 'react';
import { Icon } from '../ui/Icon';
import { type Message, REACTIONS } from './api';
import { callText, fileSize, firstLink, invite } from './names';
import { Avatar, host, useLinkPreview } from './parts';
import { SealedFileCard } from './SealedFile';

export const fileType = (name: string): string =>
  (/\.([a-z0-9]{1,5})$/i.exec(name)?.[1] ?? 'file').toUpperCase();

function FileCard({ message }: { readonly message: Message }): JSX.Element | null {
  const { file } = message;
  if (!file) return null;
  const [kind] = file.mime.split('/');
  return (
    <div className="df-chat-card df-chat-file">
      {kind === 'image' && file.mime !== 'image/svg+xml' ? (
        <a href={file.url} target="_blank" rel="noreferrer">
          <img src={file.url} alt={file.name} loading="lazy" />
        </a>
      ) : null}
      {kind === 'video' ? (
        // biome-ignore lint/a11y/useMediaCaption: what a person sends has no captions.
        <video src={file.url} controls preload="metadata" playsInline />
      ) : null}
      {kind === 'audio' ? (
        // biome-ignore lint/a11y/useMediaCaption: what a person sends has no captions.
        <audio src={file.url} controls preload="metadata" />
      ) : null}
      <div className="df-chat-file__row">
        <span className="df-chat-type">{fileType(file.name)}</span>
        <span className="df-chat-grow">
          <span className="df-chat-clip">{file.name}</span>
          <span className="df-chat-muted">{fileSize(file.size)}</span>
        </span>
        <a
          className="df-chat-btn df-chat-btn--small"
          href={file.url}
          download={file.name}
          target="_blank"
          rel="noreferrer"
          aria-label={`Download ${file.name}, ${fileSize(file.size)}`}
        >
          <Icon name="download" size={16} />
        </a>
      </div>
    </div>
  );
}

function LinkCard({ url }: { readonly url: string }): JSX.Element {
  const preview = useLinkPreview(url);
  return (
    <a className="df-chat-card df-chat-link" href={url} target="_blank" rel="noreferrer">
      <span className="df-chat-link__domain">
        <Icon name="link-2" size={14} /> {preview?.domain ?? host(url)}
      </span>
      {preview?.title ? <strong>{preview.title}</strong> : null}
      {preview?.description ? (
        <span className="df-chat-muted">{preview.description}</span>
      ) : (
        <span className="df-chat-muted df-chat-clip">{url}</span>
      )}
    </a>
  );
}

function InviteCard({
  message,
  isLive,
  onJoin,
}: {
  readonly message: Message;
  readonly isLive: boolean;
  readonly onJoin: ((video: boolean) => void) | null;
}): JSX.Element {
  const { title, video } = invite(message);
  return (
    <div className="df-chat-card df-chat-invite">
      {isLive ? <span className="df-chat-live">Live now</span> : null}
      <strong>{title}</strong>
      <span className="df-chat-muted">{video ? 'Video meeting' : 'Voice meeting'}</span>
      {onJoin ? (
        <div className="df-chat-inline">
          <button
            type="button"
            className="df-chat-btn df-chat-btn--fill"
            onClick={() => onJoin(video)}
          >
            {video ? 'Join video' : 'Join audio'}
          </button>
          {video ? (
            <button type="button" className="df-chat-btn" onClick={() => onJoin(false)}>
              Join audio only
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The words, with their addresses clickable. */
function Words({ text }: { readonly text: string }): JSX.Element {
  const parts = text.split(/(https?:\/\/[^\s<>"']+)/);
  return (
    <p className="df-chat-msg__text">
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text never move.
          <a key={i} href={part} target="_blank" rel="noreferrer">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  );
}

export function MessageItem({
  message,
  author,
  me,
  masked,
  isLive,
  isSealed = false,
  onJoin,
  onReact,
}: {
  readonly message: Message;
  readonly author: string;
  readonly me: string | undefined;
  readonly masked: boolean;
  readonly isLive: boolean;
  /** An encrypted chat asks the server about no address. */
  readonly isSealed?: boolean;
  readonly onJoin: ((video: boolean) => void) | null;
  readonly onReact: (emoji: string) => void;
}): JSX.Element {
  const [isPicking, setPicking] = useState(false);
  const link =
    message.kind === 'text' && !message.noPreview && !isSealed ? firstLink(message.text) : null;
  return (
    <li className="df-chat-msg" data-own={message.senderId === me}>
      {message.senderId !== me ? <Avatar name={author} /> : null}
      <div className="df-chat-grow">
        <div className="df-chat-msg__head">
          <strong>{message.senderId === me ? 'You' : author}</strong>
          <time className="df-chat-muted" dateTime={message.at}>
            {new Date(message.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </time>
          {isSealed && !message.isEncrypted && message.kind !== 'call' ? (
            <span className="df-chat-chip">Not encrypted</span>
          ) : null}
        </div>
        {masked ? (
          <p className="df-chat-msg__text">Hidden</p>
        ) : (
          <>
            {message.kind === 'text' ? <Words text={message.text} /> : null}
            {message.kind === 'call' ? (
              <p className="df-chat-msg__text df-chat-muted">{callText(message)}</p>
            ) : null}
            {message.kind === 'file' ? (
              message.file?.sealed ? (
                <SealedFileCard
                  roomId={message.roomId}
                  file={{ ...message.file, sealed: message.file.sealed }}
                />
              ) : (
                <FileCard message={message} />
              )
            ) : null}
            {message.kind === 'invite' ? (
              <InviteCard message={message} isLive={isLive} onJoin={onJoin} />
            ) : null}
            {link ? <LinkCard url={link} /> : null}
          </>
        )}
        <div className="df-chat-reactions">
          {message.reactions.map((r) => (
            <button
              key={r.emoji}
              type="button"
              className="df-chat-reaction"
              aria-pressed={me !== undefined && r.by.includes(me)}
              aria-label={`${r.emoji} ${r.by.length}`}
              onClick={() => onReact(r.emoji)}
            >
              {r.emoji} {r.by.length}
            </button>
          ))}
          {isPicking ? (
            <>
              <button
                type="button"
                className="df-chat-reaction"
                aria-label="Close reactions"
                onClick={() => setPicking(false)}
              >
                <Icon name="x" size={12} />
              </button>
              {REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="df-chat-reaction"
                  aria-label={`React with ${emoji}`}
                  onClick={() => {
                    setPicking(false);
                    onReact(emoji);
                  }}
                >
                  {emoji}
                </button>
              ))}
            </>
          ) : (
            <button
              type="button"
              className="df-chat-reaction df-chat-reaction--add"
              aria-label="Add a reaction"
              onClick={() => setPicking(true)}
            >
              <Icon name="plus" size={12} />
            </button>
          )}
        </div>
      </div>
    </li>
  );
}
