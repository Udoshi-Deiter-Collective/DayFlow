import {
  type FormEvent,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useId,
  useRef,
} from 'react';
import { Icon } from '../../ui/Icon';
import { MAX_TEXT } from './chatModel';

/** On phones Enter makes a new line, because there is no other way to make one. */
const isTouch = (): boolean => window.matchMedia('(hover: none) and (pointer: coarse)').matches;

export interface ComposerProps {
  /** "Write to Maria" or "Your message". */
  readonly label: string;
  readonly text: string;
  readonly onText: (text: string) => void;
  /** Above the field: what is answered or edited. */
  readonly about: ReactNode;
  readonly isEditing: boolean;
  /** Writing is off, for example during a sign-out. The text stays. */
  readonly isOff: boolean;
  readonly isBusy: boolean;
  readonly masked: boolean;
  readonly onSend: () => void;
  readonly onCancel: () => void;
  readonly field: RefObject<HTMLTextAreaElement | null>;
  /** Files can go with a message here. Without it there is no button. */
  readonly attach?: {
    /** The chosen file, its progress, or why it was not taken. */
    readonly draft: ReactNode;
    readonly hasFile: boolean;
    readonly onFile: (file: File) => void;
    /** Without it this browser cannot record, and there is no button. */
    readonly voice?: { readonly isOn: boolean; readonly onRecord: () => void };
  };
}

export function Composer(props: ComposerProps): JSX.Element {
  const { label, text, onText, about, isEditing, isOff, isBusy, masked, onSend, field } = props;
  const { attach } = props;
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const isRecording = attach?.voice?.isOn === true;
  const canAttach = attach !== undefined && !isEditing && !isOff && !isBusy && !isRecording;
  const canRecord = canAttach && !attach.hasFile;
  const take = (files: FileList | null): void => {
    // One file for each message.
    const [file] = files ?? [];
    if (file !== undefined && canAttach) attach.onFile(file);
  };
  if (masked) {
    return <p className="df-chat__covered">Turn off Privacy Curtain to write.</p>;
  }
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!isOff && !isBusy) onSend();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    // 229: some browsers end a composition before this event (IME).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape' && isEditing) {
      event.preventDefault();
      event.stopPropagation();
      props.onCancel();
    } else if (event.key === 'Enter' && !event.shiftKey && !isTouch()) {
      event.preventDefault();
      if (!isOff && !isBusy) onSend();
    }
  };
  const isFull = text.length >= MAX_TEXT;
  return (
    <form
      className="df-chat__write"
      onSubmit={submit}
      onDragOver={(event) => {
        if (canAttach && event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!canAttach || event.dataTransfer.files.length === 0) return;
        event.preventDefault();
        take(event.dataTransfer.files);
      }}
    >
      {about}
      {isEditing ? null : attach?.draft}
      {attach === undefined || isEditing ? null : (
        <>
          <input
            ref={picker}
            type="file"
            hidden
            tabIndex={-1}
            onChange={(event) => {
              take(event.target.files);
              // So that the same file can be chosen again after "Remove".
              event.target.value = '';
            }}
          />
          <button
            type="button"
            className="df-msg-more df-chat__attach"
            aria-label="Attach file"
            aria-disabled={!canAttach || undefined}
            onClick={() => (canAttach ? picker.current?.click() : undefined)}
          >
            <Icon name="paperclip" size={16} />
          </button>
          {attach.voice === undefined ? null : (
            <button
              type="button"
              className="df-msg-more df-chat__attach"
              aria-label="Record voice note"
              aria-disabled={!canRecord || undefined}
              onClick={() => (canRecord ? attach.voice?.onRecord() : undefined)}
            >
              <Icon name="mic" size={16} />
            </button>
          )}
        </>
      )}
      <label htmlFor={id} className="df-visually-hidden">
        {label}
      </label>
      <textarea
        id={id}
        ref={field}
        className="df-tasks__input"
        rows={1}
        placeholder={attach?.hasFile === true && !isEditing ? 'Text to go with it' : label}
        maxLength={MAX_TEXT}
        autoComplete="off"
        disabled={isOff}
        readOnly={isBusy}
        value={text}
        aria-describedby={isFull ? `${id}-full` : undefined}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <button
        type="submit"
        className="df-auth-btn df-auth-btn--primary"
        aria-disabled={isOff || isBusy || undefined}
      >
        {isEditing ? 'Save' : 'Send'}
      </button>
      {isEditing ? (
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={props.onCancel}>
          Cancel
        </button>
      ) : null}
      {isFull ? (
        <p id={`${id}-full`} role="status" className="df-chat__full">
          A message can have up to {MAX_TEXT.toLocaleString()} characters.
        </p>
      ) : null}
    </form>
  );
}
