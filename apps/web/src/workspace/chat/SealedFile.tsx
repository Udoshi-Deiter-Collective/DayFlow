/** A file of an encrypted chat: opened in this browser, since the server cannot. */

import { type JSX, useCallback, useEffect, useState } from 'react';
import { Icon } from '../ui/Icon';
import { download, openFile, type Sealed, streamUrl } from './crypto/open';
import { fileType } from './MessageItem';
import { fileSize } from './names';

/** A picture larger than this is opened when asked for, not on sight. */
const PICTURE_ON_SIGHT = 15 * 1024 * 1024;

export function SealedDownload({
  roomId,
  file,
  className,
  size,
}: {
  readonly roomId: string;
  readonly file: Sealed;
  readonly className: string;
  readonly size: number;
}): JSX.Element {
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  return (
    <button
      type="button"
      className={className}
      disabled={state === 'busy'}
      aria-label={`Download ${file.name}, ${fileSize(file.size)}`}
      onClick={() => {
        setState('busy');
        download(roomId, file).then(
          () => setState('ready'),
          () => setState('failed'),
        );
      }}
    >
      <Icon name={state === 'failed' ? 'x' : 'download'} size={size} />
    </button>
  );
}

/** The whole file as an address in this page, once it is wanted. */
function useOpened(roomId: string, file: Sealed, isWanted: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [hasFailed, setFailed] = useState(false);
  // By what makes the file: the message's object is made anew whenever the chat is read.
  const { id, size, mime } = file;
  const { key, chunk } = file.sealed;
  useEffect(() => {
    if (!isWanted) return;
    let made: string | null = null;
    let isGone = false;
    setFailed(false);
    openFile(roomId, { id, size, mime, name: '', url: '', sealed: { key, chunk } }).then(
      (blob) => {
        if (isGone) return;
        made = URL.createObjectURL(blob);
        setUrl(made);
      },
      () => !isGone && setFailed(true),
    );
    return () => {
      isGone = true;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [roomId, id, size, mime, key, chunk, isWanted]);
  return { url, hasFailed };
}

export function SealedFileCard({
  roomId,
  file,
}: {
  readonly roomId: string;
  readonly file: Sealed;
}): JSX.Element {
  const [kind] = file.mime.split('/');
  const isPicture = kind === 'image';
  const isMedia = kind === 'video' || kind === 'audio';
  // Streamed where the service worker is there to do it. Once it fails, opened whole.
  const [hasNoStream, setNoStream] = useState(false);
  const stream = isMedia && !hasNoStream ? streamUrl(roomId, file) : null;
  const [isAsked, setAsked] = useState(false);
  const ask = useCallback(() => setAsked(true), []);
  const isWanted = isAsked || (isPicture && file.size <= PICTURE_ON_SIGHT);
  const { url, hasFailed } = useOpened(roomId, file, isWanted && (isPicture || isMedia));
  const source = stream ?? url;

  return (
    <div className="df-chat-card df-chat-file">
      {isPicture && url ? (
        <a href={url} target="_blank" rel="noreferrer">
          <img src={url} alt={file.name} />
        </a>
      ) : null}
      {kind === 'video' && source ? (
        // biome-ignore lint/a11y/useMediaCaption: what a person sends has no captions.
        <video
          src={source}
          controls
          preload="metadata"
          playsInline
          onError={() => setNoStream(true)}
        />
      ) : null}
      {kind === 'audio' && source ? (
        // biome-ignore lint/a11y/useMediaCaption: what a person sends has no captions.
        <audio src={source} controls preload="metadata" onError={() => setNoStream(true)} />
      ) : null}
      {(isPicture || isMedia) && !source ? (
        hasFailed ? (
          <span role="alert">This file could not be opened.</span>
        ) : isWanted ? (
          <span className="df-chat-muted">Opening…</span>
        ) : (
          <button type="button" className="df-chat-btn df-chat-btn--small" onClick={ask}>
            Open
          </button>
        )
      ) : null}
      <div className="df-chat-file__row">
        <span className="df-chat-type">{fileType(file.name)}</span>
        <span className="df-chat-grow">
          <span className="df-chat-clip">{file.name}</span>
          <span className="df-chat-muted">{fileSize(file.size)}</span>
        </span>
        <SealedDownload
          roomId={roomId}
          file={file}
          className="df-chat-btn df-chat-btn--small"
          size={16}
        />
      </div>
    </div>
  );
}
