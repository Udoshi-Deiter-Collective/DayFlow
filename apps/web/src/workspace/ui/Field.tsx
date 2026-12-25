import { type JSX, type ReactNode, useId } from 'react';
import '../tasks/tasks.css';

export interface FieldProps {
  readonly label: string;
  readonly hint?: string;
  /** What is wrong with the value. Marks the field, and is read out with it. */
  readonly error?: string | null;
  /** A text area with this many lines. */
  readonly multiline?: number;
  readonly type?: 'text' | 'password';
  readonly autoComplete: string;
  readonly autoCapitalize?: 'none';
  readonly value: string;
  readonly onChange: (value: string) => void;
}

export function Field(props: FieldProps): JSX.Element {
  const id = useId();
  const { label, hint, error = null, multiline, type = 'text', autoComplete, value } = props;
  const describedBy = [
    ...(hint === undefined ? [] : [`${id}-hint`]),
    ...(error === null ? [] : [`${id}-error`]),
  ];
  const shared = {
    id,
    className: 'df-tasks__input',
    autoComplete,
    autoCapitalize: props.autoCapitalize,
    spellCheck: false,
    'aria-invalid': error === null ? undefined : true,
    'aria-describedby': describedBy.length === 0 ? undefined : describedBy.join(' '),
    value,
    onChange: (e: { readonly target: { readonly value: string } }) =>
      props.onChange(e.target.value),
  };
  return (
    <div className="df-tasks__field">
      <label htmlFor={id}>{label}</label>
      {multiline === undefined ? (
        <input {...shared} type={type} />
      ) : (
        <textarea {...shared} rows={multiline} />
      )}
      {hint === undefined ? null : (
        <p id={`${id}-hint`} className="df-tasks__hint">
          {hint}
        </p>
      )}
      <ErrorLine id={`${id}-error`}>{error}</ErrorLine>
    </div>
  );
}

export const ErrorLine = ({
  id,
  children,
}: {
  readonly id?: string;
  readonly children: ReactNode;
}): JSX.Element | null =>
  children === null ? null : (
    <p id={id} className="df-tasks__error" role="alert">
      {children}
    </p>
  );
