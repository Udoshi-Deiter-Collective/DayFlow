import { type ChangeEvent, type JSX, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Message, Room } from './api';
import { callText, fileSize, personName, roomName } from './names';
import type { ChatState, ChatStore } from './store';
import { useVoiceNote } from './useVoiceNote';

function FileBody({ message }: { readonly message: Message }): JSX.Element | null {
  const { file } = message;
  if (!file) return null;
  const [kind] = file.mime.split('/');
  return (
    <div className="df-chat-file">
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
      <a href={file.url} download={file.name} target="_blank" rel="noreferrer">
        {file.name} <span className="df-chat-muted">({fileSize(file.size)})</span>
      </a>
    </div>
  );
}

export function Conversation({
  room,
  store,
  chat,
  masked,
  onCall,
}: {
  readonly room: Room;
  readonly store: ChatStore;
  readonly chat: ChatState;
  readonly masked: boolean;
  readonly onCall: (roomId: string, video: boolean) => void;
}): JSX.Element {
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isDropping, setDropping] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const me = chat.directory?.me;
  const messages = chat.messages[room.id] ?? [];
  const uploads = chat.uploads.filter((u) => u.roomId === room.id);
  const running = chat.calls[room.id];
  const last = messages.at(-1)?.id;

  const sendFiles = (files: Iterable<File>): void => {
    const max = chat.directory?.maxFileBytes ?? Number.POSITIVE_INFINITY;
    setError(null);
    for (const file of files) {
      if (file.size > max) setError(`${file.name} is larger than ${fileSize(max)}.`);
      else store.sendFile(room.id, file);
    }
  };
  const voice = useVoiceNote((file) => sendFiles([file]), setError);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new last message scrolls down.
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last, uploads.length]);

  useEffect(() => field.current?.focus(), []);

  const send = (): void => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    setError(null);
    store.send(room.id, text).catch(() => {
      setDraft((now) => now || text);
      setError('Your message was not sent.');
    });
  };

  const name = masked ? 'Chat' : roomName(room, chat.directory);

  return (
    <section
      className={`df-chat-main${isDropping ? ' is-dropping' : ''}`}
      aria-label={name}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        sendFiles(e.dataTransfer.files);
      }}
    >
      <header className="df-chat-main__head">
        <button
          type="button"
          className="df-chat-btn df-chat-back"
          onClick={() => store.openRoom(null)}
        >
          Back
        </button>
        <h3>{name}</h3>
        {chat.directory?.calls ? (
          running ? (
            <button
              type="button"
              className="df-chat-btn df-chat-btn--main"
              onClick={() => onCall(room.id, running.video)}
            >
              Join call
            </button>
          ) : (
            <>
              <button type="button" className="df-chat-btn" onClick={() => onCall(room.id, false)}>
                Voice call
              </button>
              <button type="button" className="df-chat-btn" onClick={() => onCall(room.id, true)}>
                Video call
              </button>
            </>
          )
        ) : null}
      </header>

      <ol className="df-chat-messages" ref={list} aria-live="polite">
        {chat.hasMore[room.id] ? (
          <li className="df-chat-older">
            <button
              type="button"
              className="df-chat-btn df-chat-btn--small"
              onClick={() => void store.older(room.id).catch(() => undefined)}
            >
              Earlier messages
            </button>
          </li>
        ) : null}
        {messages.map((m) => (
          <li
            key={m.id}
            className={`df-chat-msg${m.senderId === me ? ' is-mine' : ''}${m.kind === 'call' ? ' is-call' : ''}`}
          >
            {room.isGroup && m.senderId !== me && !masked ? (
              <span className="df-chat-msg__from">{personName(m.senderId, chat.directory)}</span>
            ) : null}
            {masked ? (
              <span>Hidden</span>
            ) : m.kind === 'file' ? (
              <FileBody message={m} />
            ) : (
              <span className="df-chat-msg__text">{m.kind === 'call' ? callText(m) : m.text}</span>
            )}
            <time className="df-chat-muted" dateTime={m.at}>
              {new Date(m.at).toLocaleString([], {
                month: 'short',
                day: 'numeric',
                hour: 'numeric',
                minute: '2-digit',
              })}
            </time>
          </li>
        ))}
        {uploads.map((u) => (
          <li key={u.key} className="df-chat-msg is-mine">
            <span>{u.name}</span>
            {u.error ? (
              <>
                <span role="alert">{u.error}</span>
                <button
                  type="button"
                  className="df-chat-btn df-chat-btn--small"
                  onClick={() => store.dismissUpload(u.key)}
                >
                  Remove
                </button>
              </>
            ) : (
              <progress aria-label={`Sending ${u.name}`} value={u.share} max={1} />
            )}
          </li>
        ))}
      </ol>

      {error ? <p role="alert">{error}</p> : null}
      <form
        className="df-chat-composer"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="Files to send"
          onChange={(e: ChangeEvent<HTMLInputElement>) => {
            sendFiles(e.target.files ?? []);
            e.target.value = '';
          }}
        />
        <button type="button" className="df-chat-btn" onClick={() => picker.current?.click()}>
          Attach
        </button>
        {voice.canRecord ? (
          <button
            type="button"
            className={`df-chat-btn${voice.isRecording ? ' df-chat-btn--end' : ''}`}
            onClick={voice.toggle}
          >
            {voice.isRecording ? 'Send recording' : 'Record'}
          </button>
        ) : null}
        <textarea
          ref={field}
          rows={1}
          aria-label="Message"
          placeholder="Message"
          maxLength={8000}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => {
            if (e.clipboardData.files.length === 0) return;
            e.preventDefault();
            sendFiles(e.clipboardData.files);
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
        <button type="submit" className="df-chat-btn df-chat-btn--main" disabled={!draft.trim()}>
          Send
        </button>
      </form>
    </section>
  );
}
