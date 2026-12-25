import {
  type FormEvent,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useId,
} from 'react';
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
}

export function Composer(props: ComposerProps): JSX.Element {
  const { label, text, onText, about, isEditing, isOff, isBusy, masked, onSend, field } = props;
  const id = useId();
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
    <form className="df-chat__write" onSubmit={submit}>
      {about}
      <label htmlFor={id} className="df-visually-hidden">
        {label}
      </label>
      <textarea
        id={id}
        ref={field}
        className="df-tasks__input"
        rows={1}
        placeholder={label}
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
