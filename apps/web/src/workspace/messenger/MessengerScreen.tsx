import { type FormEvent, type JSX, type ReactNode, useEffect, useRef } from 'react';
import '../auth/auth.css';
import { Icon, type IconName } from '../ui/Icon';
import './messenger.css';

export interface ScreenAction {
  readonly label: string;
  readonly onPress: () => void;
  readonly style?: 'primary' | 'danger';
  /** It stays focusable, so that the focus is not lost while it works. */
  readonly isBusy?: boolean;
  /** The ID of the text that says why it can't be used. It stays focusable, so that this is read. */
  readonly unavailableBy?: string;
}

export interface MessengerScreenProps {
  readonly heading: string;
  /** Above the heading, such as "Step 1 of 3". */
  readonly step?: string;
  readonly icon?: IconName;
  /** In the DOM's order. The first is what Enter does if the screen is a form. */
  readonly actions: readonly ScreenAction[];
  /** Read out when it changes, and shown above the buttons. */
  readonly status?: string;
  readonly isForm?: boolean;
  /** Below the buttons, so that nothing moves when it appears. */
  readonly footer?: ReactNode;
  readonly children?: ReactNode;
}

function ActionButton({
  action: { label, onPress, style, isBusy = false, unavailableBy },
  isSubmit,
}: {
  readonly action: ScreenAction;
  readonly isSubmit: boolean;
}): JSX.Element {
  return (
    <button
      type={isSubmit ? 'submit' : 'button'}
      className={`df-auth-btn df-auth-btn--${style ?? 'soft'}`}
      aria-disabled={isBusy || unavailableBy !== undefined || undefined}
      aria-describedby={unavailableBy}
      onClick={isSubmit || isBusy || unavailableBy !== undefined ? undefined : onPress}
    >
      {label}
    </button>
  );
}

/** The common shape of every screen. Give each screen its own `key`, so that its heading gets focus. */
export function MessengerScreen({
  heading,
  step,
  icon,
  actions,
  status = '',
  isForm = false,
  footer,
  children,
}: MessengerScreenProps): JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Never on a button, so that Enter cannot trigger anything by accident.
  useEffect(() => headingRef.current?.focus(), []);

  const [first] = actions;
  const content = (
    <>
      {step === undefined ? null : <p className="df-msg__step">{step}</p>}
      <h3 ref={headingRef} tabIndex={-1} className="df-msg__heading">
        {icon === undefined ? null : <Icon name={icon} size={20} />}
        {heading}
      </h3>
      {children}
      <p role="status" className="df-msg__status">
        {status}
      </p>
      <div className="df-msg__actions">
        {actions.map((action, index) => (
          <ActionButton key={action.label} action={action} isSubmit={isForm && index === 0} />
        ))}
      </div>
      {footer}
    </>
  );
  if (!isForm) return <div className="df-msg">{content}</div>;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (first?.isBusy !== true && first?.unavailableBy === undefined) first?.onPress();
  };
  return (
    <form className="df-msg" noValidate onSubmit={submit}>
      {content}
    </form>
  );
}

/** A box with a warning in words and with an icon. `danger`: for a loss that lasts. */
export const Warning = ({
  isDanger = false,
  children,
}: {
  readonly isDanger?: boolean;
  readonly children: ReactNode;
}): JSX.Element => (
  <div className={isDanger ? 'df-msg__warning df-msg__warning--danger' : 'df-msg__warning'}>
    <Icon name="triangle-alert" size={20} />
    <p>{children}</p>
  </div>
);
