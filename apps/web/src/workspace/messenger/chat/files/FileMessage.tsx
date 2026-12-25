import type { TimelineBody } from '@dayflow/messenger';
import { type JSX, useEffect, useRef, useState } from 'react';
import { MaskedText } from '../../../privacy/MaskedText';
import { Icon } from '../../../ui/Icon';
import {
  COVERED,
  EXPIRED,
  fileLabel,
  isExpired,
  NO_PICTURE,
  NO_SOUND,
  PROBLEMS,
  runWarning,
  sizeText,
  untilText,
} from './fileText';
import { type OpenFile, useOpenedFile } from './useOpenedFile';
import './files.css';

export interface FileMessageProps {
  readonly body: Extract<TimelineBody, { readonly kind: 'file' }>;
  /** Null while the message has not arrived at the server: there is nothing to open yet. */
  readonly open: OpenFile | null;
  readonly sender: string;
  readonly isMine: boolean;
  readonly masked: boolean;
  readonly tabIndex: number;
}

const clock = (seconds: number): string =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const never: OpenFile = () => Promise.reject(new Error('not there'));

/**
 * M3, "In the chat". A picture is an `<img>` with a `blob:` address of a type that was read from
 * the content, and only after a press. Everything else is saved, never shown.
 */
export function FileMessage(props: FileMessageProps): JSX.Element {
  const { body, open, sender, isMine, masked, tabIndex } = props;
  const { name, shows, text } = body;
  const file = useOpenedFile(open ?? never, name);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [isHidden, setIsHidden] = useState(false);
  const download = useRef<HTMLButtonElement>(null);
  const now = Date.now();
  const who = masked ? 'this person' : sender;
  const label = fileLabel(shows, isMine ? 'you' : who, masked ? 'file' : name);
  const isLoading = file.percent !== null;
  /** They stay where they are while a file loads, so that the focus is never lost. */
  const button = (words: string, onPress: () => void, isOff = isLoading): JSX.Element => (
    <button
      type="button"
      className="df-auth-btn df-auth-btn--soft"
      tabIndex={tabIndex}
      aria-disabled={isOff || undefined}
      onClick={() => (isOff ? undefined : onPress())}
    >
      {words}
    </button>
  );
  const shown = isHidden ? null : file.shown;
  const toggle = (kind: 'image' | 'audio') => (): void => {
    if (file.shown === null) void file.show(kind);
    setIsHidden(file.shown !== null && !isHidden);
  };
  const { isOther } = file;
  useEffect(() => {
    // Its button is gone, and what is left to do is to save it.
    if (isOther) download.current?.focus();
  }, [isOther]);

  return (
    <div className="df-file">
      {shown === null || masked ? null : shown.type.startsWith('image/') ? (
        <img className="df-file__picture" src={shown.url} alt={text.trim() === '' ? label : text} />
      ) : (
        // biome-ignore lint/a11y/useMediaCaption: a voice note of a person has no captions.
        <audio
          className="df-file__sound"
          controls
          autoPlay
          src={shown.url}
          tabIndex={tabIndex}
          aria-label={seconds === null ? label : `${label}, ${clock(seconds)}`}
          onLoadedMetadata={({ currentTarget: { duration } }) =>
            setSeconds(Number.isFinite(duration) ? duration : null)
          }
        />
      )}
      <p className="df-file__name">
        <Icon name={shows === 'audio' ? 'mic' : 'paperclip'} size={16} />
        <span>
          <span className="df-visually-hidden">{label.slice(0, label.lastIndexOf(',') + 1)} </span>
          <MaskedText text={name} masked={masked} /> · {sizeText(body.size)}
        </span>
      </p>
      {isExpired(body.until, now) ? (
        <p className="df-file__note">{EXPIRED}</p>
      ) : (
        <>
          <p className="df-file__note">{untilText(body.until, now)}</p>
          {body.mayRun && !isMine ? <p className="df-file__warning">{runWarning(who)}</p> : null}
          {masked ? (
            <p className="df-file__note">{COVERED}</p>
          ) : open === null ? null : (
            <div className="df-file__actions">
              {shows === 'picture' && !isOther
                ? button(shown === null ? 'Show picture' : 'Hide picture', toggle('image'))
                : null}
              {shows === 'audio' && !isOther
                ? button(shown === null ? 'Play voice note' : 'Close voice note', toggle('audio'))
                : null}
              <button
                ref={download}
                type="button"
                className="df-auth-btn df-auth-btn--soft"
                tabIndex={tabIndex}
                aria-disabled={isLoading || undefined}
                onClick={() => (isLoading ? undefined : void file.download())}
              >
                Download
              </button>
            </div>
          )}
          {isLoading && !masked ? (
            <div className="df-file__progress">
              <progress max={100} value={file.percent ?? 0} aria-label="Getting the file" />
              <span role="status">Getting the file…</span>
              {button('Stop', file.stop, false)}
            </div>
          ) : null}
          {file.isOther ? (
            <p role="status" className="df-file__note">
              {shows === 'audio' ? NO_SOUND : NO_PICTURE}
            </p>
          ) : null}
          {file.problem === null ? null : (
            <p role="alert" className="df-file__problem">
              <Icon name="triangle-alert" size={16} /> {PROBLEMS[file.problem]}
            </p>
          )}
        </>
      )}
      {text.trim() === '' ? null : (
        <span className="df-chat__text">
          <MaskedText text={text} masked={masked} />
        </span>
      )}
    </div>
  );
}
