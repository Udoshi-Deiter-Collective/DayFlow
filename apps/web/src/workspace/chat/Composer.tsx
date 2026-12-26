/** Writing: words, files that wait to be sent, a voice note, and the preview of a link. */

import { type ChangeEvent, type JSX, useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { fileType } from './MessageItem';
import { fileSize, firstLink } from './names';
import { host, useLinkPreview } from './parts';
import { useVoiceNote } from './useVoiceNote';

export function Composer({
  name,
  isSealed,
  staged,
  onUnstage,
  onFiles,
  onSendStaged,
  onSendText,
  onInvite,
  onError,
}: {
  readonly name: string;
  /** The server is then asked about no address. */
  readonly isSealed: boolean;
  readonly staged: readonly File[];
  readonly onUnstage: (index: number) => void;
  /** Puts files with the message being written. */
  readonly onFiles: (files: Iterable<File>) => void;
  readonly onSendStaged: (files: readonly File[]) => void;
  readonly onSendText: (text: string, noPreview: boolean) => Promise<void>;
  readonly onInvite: () => void;
  readonly onError: (message: string) => void;
}): JSX.Element {
  const [draft, setDraft] = useState('');
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [settled, setSettled] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const voice = useVoiceNote((file) => onSendStaged([file]), onError);

  const link = firstLink(draft);
  // Fetched when the address has been left alone, not at every key.
  useEffect(() => {
    const wait = setTimeout(() => setSettled(link), 500);
    return () => clearTimeout(wait);
  }, [link]);
  const shown = !isSealed && link !== null && link !== dismissed ? link : null;
  const preview = useLinkPreview(shown === settled ? shown : null);

  useEffect(() => field.current?.focus(), []);

  const canSend = draft.trim() !== '' || staged.length > 0;
  const send = (): void => {
    if (!canSend) return;
    if (staged.length > 0) onSendStaged(staged);
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    setDismissed(null);
    onSendText(text, link !== null && link === dismissed).catch(() => {
      setDraft((now) => now || text);
      onError('Your message was not sent.');
    });
  };

  return (
    <form
      className="df-chat-composer"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      {staged.length > 0 ? (
        <ul className="df-chat-staged" aria-label="Files to be sent">
          {staged.map((file, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two files can have one name.
            <li key={`${i}-${file.name}`} className="df-chat-chip">
              <span className="df-chat-type">{fileType(file.name)}</span>
              <span className="df-chat-clip">{file.name}</span>
              <span className="df-chat-muted">{fileSize(file.size)}</span>
              <button
                type="button"
                className="df-chat-icon"
                aria-label={`Remove ${file.name}`}
                onClick={() => onUnstage(i)}
              >
                <Icon name="x" size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {shown ? (
        <div className="df-chat-draftlink">
          <Icon name="link-2" size={16} />
          <span className="df-chat-grow">
            <span className="df-chat-clip">{preview?.title ?? host(shown)}</span>
            <span className="df-chat-muted df-chat-clip">{shown}</span>
          </span>
          <button
            type="button"
            className="df-chat-icon"
            aria-label="Remove link preview"
            onClick={() => setDismissed(shown)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}
      <div className="df-chat-composer__row">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="Files to send"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            onFiles(e.target.files ?? []);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          className="df-chat-icon"
          aria-label="Attach files"
          onClick={() => picker.current?.click()}
        >
          <Icon name="paperclip" />
        </button>
        <button
          type="button"
          className="df-chat-icon"
          aria-label="Insert a meeting invite"
          onClick={onInvite}
        >
          <Icon name="calendar-days" />
        </button>
        <div className="df-chat-field">
          <textarea
            ref={field}
            rows={1}
            aria-label="Message"
            placeholder={
              matchMedia('(max-width: 760px)').matches
                ? `Message ${name}…`
                : `Message ${name}, paste a link, or drag files…`
            }
            maxLength={8000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={(e) => {
              if (e.clipboardData.files.length === 0) return;
              e.preventDefault();
              onFiles(e.clipboardData.files);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              send();
            }}
          />
          {voice.canRecord ? (
            <button
              type="button"
              className={`df-chat-icon${voice.isRecording ? ' is-recording' : ''}`}
              aria-label={voice.isRecording ? 'Send recording' : 'Record a voice note'}
              onClick={voice.toggle}
            >
              <Icon name={voice.isRecording ? 'send' : 'mic'} />
            </button>
          ) : null}
        </div>
        <button type="submit" className="df-chat-btn df-chat-btn--fill" disabled={!canSend}>
          Send <Icon name="send" size={14} />
        </button>
      </div>
    </form>
  );
}
