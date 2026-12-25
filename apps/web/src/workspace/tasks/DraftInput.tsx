import { type JSX, useEffect, useId, useRef, useState } from 'react';

export interface DraftInputProps {
  readonly label: string;
  readonly value: string;
  /** Save the text, or return a message saying why it cannot be saved. */
  readonly onCommit: (text: string) => string | null;
  /**
   * When to save besides on blur: `idle` shortly after typing stops, `change` on each complete
   * value (date and time pickers), `blur` for text that is reformatted once saved.
   */
  readonly saveOn: 'idle' | 'change' | 'blur';
  readonly type?: 'text' | 'date' | 'time' | 'textarea';
  readonly maxLength?: number;
  readonly suggestions?: readonly string[];
  readonly autoFocus?: boolean;
}

const IDLE_MS = 800;

/**
 * A field that keeps what the user is typing to itself until it is saved. A change from another tab
 * is taken over only when nothing unsaved would be lost, and closing the field saves it.
 */
export function DraftInput({
  label,
  value,
  onCommit,
  saveOn,
  type = 'text',
  maxLength,
  suggestions,
  autoFocus = false,
}: DraftInputProps): JSX.Element {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const [error, setError] = useState<string | null>(null);
  const dirty = useRef(false);
  const field = useRef<(HTMLInputElement & HTMLTextAreaElement) | null>(null);

  const commit = (text: string): void => {
    if (!dirty.current) return;
    const problem = text === value ? null : onCommit(text);
    setError(problem);
    if (problem === null) dirty.current = false;
  };
  const commitLatest = useRef(() => {});
  commitLatest.current = () => commit(draft);

  useEffect(() => {
    if (!dirty.current) setDraft(value);
  }, [value]);

  useEffect(() => {
    if (saveOn !== 'idle' || !dirty.current || draft === '') return;
    const timer = setTimeout(() => commitLatest.current(), IDLE_MS);
    return () => clearTimeout(timer);
  }, [draft, saveOn]);

  useEffect(() => () => commitLatest.current(), []);

  // Closing or leaving the browser tab does not unmount the field, so save then too.
  const unsaved = draft !== value && error === null;
  useEffect(() => {
    if (!unsaved) return;
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') commitLatest.current();
    };
    const onLeave = (event: BeforeUnloadEvent): void => {
      if (!dirty.current) return;
      commitLatest.current();
      event.preventDefault();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, [unsaved]);

  useEffect(() => {
    if (autoFocus) field.current?.focus();
  }, [autoFocus]);

  const shared = {
    id,
    ref: field,
    className: 'df-tasks__input',
    value: draft,
    maxLength,
    'aria-invalid': error !== null,
    // Text that was refused stays a draft, so a reload has to ask first.
    'data-self-saving': error === null ? '' : undefined,
    ...(error === null ? {} : { 'aria-describedby': `${id}-error` }),
    onBlur: () => commit(draft),
    onChange: (e: { readonly target: { readonly value: string } }): void => {
      dirty.current = true;
      setDraft(e.target.value);
      if (saveOn === 'change' && e.target.value !== '') commit(e.target.value);
    },
  };

  return (
    <div className="df-tasks__field">
      <label htmlFor={id}>{label}</label>
      {type === 'textarea' ? (
        <textarea rows={5} {...shared} />
      ) : (
        <input type={type} {...shared} {...(suggestions ? { list: `${id}-list` } : {})} />
      )}
      {suggestions ? (
        <datalist id={`${id}-list`}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      ) : null}
      {error !== null ? (
        <p id={`${id}-error`} className="df-tasks__error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
